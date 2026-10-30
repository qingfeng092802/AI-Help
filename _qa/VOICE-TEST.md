# 语音端到端测试

用**合成语音**走一遍真实面试：音频 → 火山 ASR → 服务端 VAD 断句 → 转写 →
内容门槛 → 聚合器 → `ai.ask` → 提示板。

和 `real-output-main.js` 的区别：那个直接把题干字符串交给 `ai.ask`，绕过了整条语音链。
这个从音频开始，只有它才能验证「识别得准不准、断句对不对、识别出来的字到底有没有触发提问」。

## 跑之前

音频夹具要先生成（离线，用 Windows 自带的 SAPI 中文女声，不联网、不装包）：

```bash
python _qa/tts/make_questions.py
```

产物在 `_qa/fixtures/voice/`：`q1.pcm`…`q5.pcm`（16k/mono/PCM16 裸流）+ `questions.json`。

然后跑测试。**两道闸门，都会真花钱**：

```bash
IA_ALLOW_VOICE=1 IA_ALLOW_REAL_API=1 node _qa/e2e/run.cjs voice-interview-main.js
```

| 闸门 | 含义 | 本次消耗 |
| --- | --- | --- |
| `IA_ALLOW_VOICE` | 真实火山 ASR，**按时长计费** | 23.1 秒音频 |
| `IA_ALLOW_REAL_API` | 真实模型，按 token 计费 | 5 次请求，约 1 万 token |

调试时只跑前 N 题，省额度：`IA_VOICE_LIMIT=1`。

## 断言（10 项）

- 火山连接成功
- 5 段语音全部转写成功，平均相似度 ≥ 0.75（实测 5/5 全为 **1.00**）
- 每句都识别成独立提问，没有被服务端 VAD 合并成一句
- 5 条提问都拿到回答，且字数都在题型预算内
- 没有把正常提问误判成语气词丢掉
- 端到端（说完到出答案）平均 < 8s（实测 **7.2s**，含 1.5s 尾部静音等待）
- 提示板上能看到每一题的题干
- 识别过程没有 `[asr_error]`

## 两个坑（都是踩过的）

### 1. 探针不能用 `window.api.on` 监听事件

`preload` 的 `on()` 第一行是 `ipcRenderer.removeAllListeners(channel)`——**单订阅语义，后注册者清掉先注册者**：

```ts
on: (channel, callback) => {
  ipcRenderer.removeAllListeners(channel)   // ← 探针一注册，应用的监听器就没了
  ipcRenderer.on(channel, (_event, ...args) => callback(...args))
}
```

第一次实现时我在提示板里注册了 `asr:utterance` 探针，结果**转写全部识别正确、但应用从不提问**——因为探针把应用自己的监听器清掉了。排查了很久，看起来像应用的 bug，其实是测试写法的问题。

所以这个测试**不碰任何事件通道**，全部走 `invoke` + 轮询数据库：

```js
window.api.session.list()   // 读轮次，question 就是转写文本，answer 就是回答
```

同理，想观测 `asr:dropped` / `asr:status` 也不能挂监听，只能读 `userData/diag.log`。

### 2. 音频节奏必须是实时的

`pushAudio` 按 200ms 切块，服务端 VAD 靠 `end_window_size: 900` 判断句尾。把整段音频一次性灌进去，
服务端会把它当成一句连续的语音；太快也不行。所以推送循环里每 200ms 睡一次，末尾再补 1.5s 静音收尾。

## 覆盖不到的部分

- **真实采集**：`getUserMedia` / 系统音频 loopback 这一段没走，音频是直接注入 `asr:pushAudio` 的。
  麦克风权限、设备选择、采样率协商这些只能靠人手动点一次验证。
- **真实人声**：SAPI 合成音吐字比真人清楚，真实场景的识别率会更低（口音、语速、噪声）。
- **并发**：一次只问一题，没有测「上一题还在生成时又插一句」。
