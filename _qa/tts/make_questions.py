"""
把「面试官提问」合成为 16kHz / 单声道 / PCM16 原始音频，供语音端到端测试回放。

为什么不用麦克风现场录：
  - 测试要可重复，同一段音频每次跑的转写结果才有可比性；
  - 自动化跑不了「有人对着麦克风说话」。

为什么是 16k/mono/PCM16：`AsrManager.pushAudio()` 只吃这个格式（见 asr/index.ts）。

合成走 Windows 自带的 SAPI（微软慧慧·中文女声），**离线、不装包、不联网**。
一开始想用 edge-tts，但沙箱里 pip 装不下来；SAPI 反而更省事。

用法：
  python _qa/tts/make_questions.py

产物：
  _qa/fixtures/voice/q1.pcm ... q5.pcm   裸 PCM，无文件头
  _qa/fixtures/voice/questions.json      期望文本 + 音频时长，供 e2e 断言
"""

import array
import json
import sys
import wave
from pathlib import Path

import comtypes.client

# 面试官口吻的提问，覆盖四种题型（general / technical×2 / behavioral）
QUESTIONS = [
    "你先简单做个自我介绍吧。",
    "你这个调度算法是怎么设计的？",
    "如果仿真任务在 Linux 集群上跑失败了，你怎么排查？",
    "讲讲你最有代表性的一个项目。",
    "一阶 RC 模型的原理是什么？",
]

VOICE_KEYWORD = "Chinese"  # 优先选中文语音
SAMPLE_RATE = 16000
SILENCE_HEAD_MS = 300
SILENCE_TAIL_MS = 400

# SpeechAudioFormatType：SAFT16kHz16BitMono
SAFT_16K_16BIT_MONO = 18

OUT_DIR = Path(__file__).resolve().parent.parent / "fixtures" / "voice"


def pick_voice(voice):
    """挑一个中文语音；没有就退回第一个，并在 stderr 提示。"""
    for candidate in voice.GetVoices():
        if VOICE_KEYWORD in candidate.GetDescription():
            return candidate
    fallback = voice.GetVoices().Item(0)
    print(
        f"[警告] 没找到中文语音，退回 {fallback.GetDescription()}，识别结果会不准",
        file=sys.stderr,
    )
    return fallback


def synthesize(text: str, wav_path: Path) -> None:
    voice = comtypes.client.CreateObject("SAPI.SpVoice")
    voice.Voice = pick_voice(voice)

    stream = comtypes.client.CreateObject("SAPI.SpFileStream")
    stream.Open(str(wav_path), 3)  # 3 = SSFMCreateForWrite
    try:
        stream.Format.Type = SAFT_16K_16BIT_MONO
    except Exception as error:  # noqa: BLE001
        print(f"[警告] 无法设置 16k 格式（{error}），稍后重采样", file=sys.stderr)
    voice.AudioOutputStream = stream
    voice.Speak(text, 0)  # 0 = SVSFDefault，同步朗读
    stream.Close()


def read_pcm16(wav_path: Path) -> bytes:
    """读 WAV → 16k/mono/s16le 裸 PCM；格式不对就线性重采样。"""
    with wave.open(str(wav_path), "rb") as handle:
        channels = handle.getnchannels()
        width = handle.getsampwidth()
        rate = handle.getframerate()
        frames = handle.readframes(handle.getnframes())

    if width != 2:
        raise RuntimeError(f"期望 16 位采样，实际 {width * 8} 位")

    samples = array.array("h")
    samples.frombytes(frames)
    if sys.byteorder == "big":
        samples.byteswap()

    if channels > 1:
        samples = array.array("h", samples[::channels])

    if rate != SAMPLE_RATE:
        ratio = SAMPLE_RATE / rate
        count = int(len(samples) * ratio)
        resampled = array.array("h", bytes(2 * count))
        for i in range(count):
            pos = i / ratio
            left = int(pos)
            right = min(left + 1, len(samples) - 1)
            frac = pos - left
            resampled[i] = int(samples[left] * (1 - frac) + samples[right] * frac)
        samples = resampled

    if sys.byteorder == "big":
        samples.byteswap()
    return samples.tobytes()


def silence(ms: int) -> bytes:
    return b"\x00\x00" * int(SAMPLE_RATE * ms / 1000)


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    manifest = []

    for index, text in enumerate(QUESTIONS, start=1):
        wav_path = OUT_DIR / f"q{index}.wav"
        synthesize(text, wav_path)
        body = read_pcm16(wav_path)
        pcm = silence(SILENCE_HEAD_MS) + body + silence(SILENCE_TAIL_MS)
        (OUT_DIR / f"q{index}.pcm").write_bytes(pcm)

        seconds = len(pcm) / 2 / SAMPLE_RATE
        manifest.append(
            {
                "index": index,
                "file": f"q{index}.pcm",
                "text": text,
                "seconds": round(seconds, 2),
                "bytes": len(pcm),
            }
        )
        print(f"q{index}.pcm  {seconds:5.2f}s  {len(pcm):7d} bytes  {text}")

    (OUT_DIR / "questions.json").write_text(
        json.dumps(
            {"voice": "Microsoft Huihui (SAPI)", "sampleRate": SAMPLE_RATE, "questions": manifest},
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )
    total = sum(item["seconds"] for item in manifest)
    print(f"\n合计 {total:.1f}s 音频（火山 ASR 按时长计费，这就是本次测试的语音成本）")


if __name__ == "__main__":
    main()
