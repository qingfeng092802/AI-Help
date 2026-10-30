<!-- README_SYNC: source=working-tree; updated=2026-10-30 -->

<p align="center">
  <a href="./README.md">简体中文</a> · English
</p>

<h1 align="center">InterviewAssistant</h1>

<p align="center"><b>Hear the question, get an answer you can actually say out loud.</b></p>

<p align="center">
  <img alt="version" src="https://img.shields.io/badge/version-1.0.20-blue">
  <img alt="platform" src="https://img.shields.io/badge/platform-Windows%2010%2B-0078D6">
  <img alt="license" src="https://img.shields.io/badge/license-MIT-green">
  <img alt="electron" src="https://img.shields.io/badge/Electron-33-47848F">
  <img alt="react" src="https://img.shields.io/badge/React-18-61DAFB">
  <img alt="tests" src="https://img.shields.io/badge/tests-754%20passing-brightgreen">
</p>

![History](docs/images/history.png)

---

## What it is

A desktop sidekick that sits above your video call. While the interview runs, it transcribes what the
interviewer says, decides whether that sentence was actually a question, and puts a **30–45 second answer**
in a floating panel — specific, structured, and short enough to read once and say.

It is not a flashcard app and it does not write essays. It targets three concrete failures:

- **You can't hear it** — compressed meeting audio, accents, and domain terms mangled into gibberish;
- **You can't recall it** — you did the work, but under pressure all that comes out is "I did something similar";
- **You can't phrase it** — the ideas are there, the structure isn't.

**Built for** engineers preparing for interviews who have real project detail but lose it in the moment.

**Not for** auto-answering on your behalf (it only prompts; it never speaks), or interviews where
assistive tools are explicitly disallowed.

---

## Why not just ask a chatbot

The usual workflow is: copy the question into another window, wait for 800 words, then try to compress
them into something speakable. That doesn't survive an interview — you don't have 40 seconds to read.

| Step | Manual | With this tool |
| --- | --- | --- |
| Hear the question | Ask them to repeat, or guess | Live transcription; domain terms corrected by a hotword list |
| Structure the answer | Think while talking, drift | Per-question-type structure, conclusion first |
| Recall specifics | Whatever surfaces under pressure | Your knowledge base holds the detail; a hit is answered from the entry |
| Control length | Too long and you get cut off | Every question type has a ceiling, and a floor |
| Review later | From memory | Every session is stored and exportable |

---

## Four design decisions

### 1. A ceiling, and a floor

Each question type has its own character budget. "Be concise" is not a substitute for this:

| Type | Ceiling | Spoken length |
| --- | --- | --- |
| Greeting / confirmation | 20 chars | one sentence |
| Fact check | 60 chars | a sentence or two |
| Repeated question | 80 chars | one incremental point |
| General / technical / behavioral / company | 200 chars | 30–45 s |
| Algorithm | 250 chars | 60 s |
| Self-introduction | 350 chars | 90 s |
| Project deep dive | 1000 chars | 4–5 min |

A ceiling alone is not enough: in testing the model stops at roughly half of it, producing answers that
technically address the question but never develop it. So each tier also carries a **floor** — dropping
below it means a required beat (usually the evidence) was skipped, and the prompt says so explicitly.
Trimming cuts on sentence boundaries, never mid-phrase.

### 2. Fillers are dropped at the source

In one real session, 24 of 96 transcriptions were "mm", "yeah", "OK". The previous build triggered a full
answer for each one — wasted tokens, and a history log full of noise.

Now every finalized transcript goes through a single gate **in the main process**:

- greetings and sign-offs → social branch, output capped at 120 tokens;
- under 2 characters once punctuation is stripped → drop;
- nothing but fillers once leading/trailing fillers are removed → drop;
- 9 characters or fewer, with no interrogative, no question mark, no salary signal → drop.

Dropped lines emit a diagnostic and nothing else — no history entry, no context, no tokens. One subtle
rule: only strip "mm/ah/oh/yeah", **never** strip sentence-final particles — otherwise a legitimate
short question gets killed with the filler.

### 3. A knowledge-base hit raises the budget

When a question matches a stored entry, the character ceiling is raised according to the entry's length,
and the model is told to answer from that entry's points, carrying proper nouns over verbatim.

Without this you get the failure users actually reported: a 272-character answer sitting in the knowledge
base, the model summarising it into 140 characters, and the user concluding the tool never read their notes.

Each entry can carry up to 8 aliases, because the same question gets asked a dozen ways
("what does const do", "explain const", "const vs let"). If the title doesn't match, the entry may as
well not exist.

### 4. The panel never steals focus

The overlay is shown with `showInactive()`: clicking it does not push the interview window behind it,
and mouse events still reach it. The trade-off is that it receives no keyboard events, so switching audio
sources is done with global hotkeys (default `Alt+Shift+M` / `S` / `X`).

---

## How it works

```text
mic / system audio
        |
        v
  speech-to-text   (Doubao streaming ASR  or  Whisper API)
        |
        v
  content gate  --filler / no intent-->  dropped (diagnostics only)
        |
        v
  question type  (general / technical / behavioral / intro / project / company)
        |
        +-- knowledge-base hit?  --yes-->  raise char budget, answer from the entry
        |
        v
  model stream  -->  char-budget trim  -->  overlay panel
```

---

## Screens

| Prepare | Settings |
| --- | --- |
| ![Prepare](docs/images/prepare.png) | ![Settings](docs/images/settings.png) |

The history view is the image at the top: every session's questions, answers, screenshots and scores,
exportable as Markdown, plain text, or JSON.

---

## Quick start

### Install

Run `dist/InterviewAssistant-<version>-win-x64.exe`, or the portable build. The binary is unsigned
(a personal project), so Windows SmartScreen will warn once — "More info" → "Run anyway".

### From source

```bash
npm install
npm run dev
```

### Package

```bash
npm run build:win
npm run dist
```

`build:win` runs the full electron-builder pipeline; `dist` is the fallback for locked-down machines
(it skips exe signing and icon editing, then patches them back in). See
[Troubleshooting](docs/TROUBLESHOOTING.md).

### Five steps to a working setup

1. **Settings → API**: pick a provider (DeepSeek, or a local Ollama), paste the key, hit "Test connection".
2. **Settings → Speech**: choose Doubao streaming ASR or Whisper API, fill in credentials, test the connection.
3. **Settings → Glossary**: add the domain terms for this interview (see below).
4. **Knowledge base**: create one, import PDF / DOCX / Markdown / TXT, or paste a URL.
5. **Prepare**: fill in the role and job description, tick the knowledge bases to use, press "Start".

---

## The glossary is worth the five minutes

Speech recognition is unreliable on proper nouns — `Kubernetes` comes back as "CubairNets", and Chinese
technical phrases get mangled into homophones. A wrong term steers the model in the wrong direction.

Measured with Whisper `small` (int8) on the same audio under controlled degradation (8 kHz round-trip
resampling to simulate meeting bandwidth, plus white noise). Term hit count out of 9, without → with hotwords:

| Condition | English only | Chinese with English terms |
| --- | --- | --- |
| Clean synthetic speech | 9 → 9 (+0) | 8 → 8 (+0) |
| 8 kHz resample | 9 → 9 (+0) | 7 → 8 (+1) |
| 8 kHz + 10 dB noise | 9 → 9 (+0) | **2 → 6 (+4)** |
| 8 kHz + 5 dB noise | **5 → 9 (+4)** | **0 → 5 (+5)** |

The pattern is unambiguous: **on clean audio hotwords change almost nothing; on bad audio they are the
only thing that works.** Errors recovered:

```text
lane chain        -> LangChain
lane graph        -> LangGraph
MCT               -> MCP
chainer.com pins  -> chain-of-thought
NESER STORES      -> vector store
```

Two limits worth knowing:

1. **`RAG` never recovers.** In Chinese context it is consistently decoded as `react` / `Rat` — `react`
   is a real English word, and the decoder prefers a real word over a prompt hint.
2. **Hotwords fix terms, not sentences.** Adding English hotwords to clean audio can introduce new errors
   in the surrounding Chinese. Fill in the terms for this specific interview; don't pile on everything.

One term per line, `Chinese=English` or `Chinese | English`; the paired form registers both spellings as
separate hotwords since either may be misheard. A single term caps at 40 characters, and the UI lists
exactly which terms were truncated rather than silently dropping them.

---

## Privacy and boundaries

- **Data stays local**: transcripts, knowledge bases and screenshots live in the data directory
  (default `Documents/InterviewAssistantData/`) as plain JSON plus PNG files. Back them up or delete them directly.
- **Credentials are encrypted at rest** with OS-level protection; the UI only ever shows a mask, and logs
  never contain plaintext.
- **No telemetry**: no usage reporting, no analytics.
- **Two outbound paths only**: audio goes to the speech provider you chose; question text and matched
  knowledge-base excerpts go to the model provider you chose. Nothing else leaves the machine.
- **Screen-share protection is best-effort**: it excludes OS-level capture (works with Zoom, Teams, Tencent
  Meeting and similar). A phone camera pointed at the screen is out of scope.
- **It prompts, it does not answer for you**: there is no auto-speak, auto-click, or meeting participation.

Check your interview's rules, local law, and the terms of any third-party service before using live
prompting, recording, system audio, or screen capture.

---

## Known limitations

- Windows only.
- Screenshot Q&A needs a vision-capable model. DeepSeek has no public multimodal model; selecting it
  surfaces a clear message instead of failing silently.
- System-audio capture requires the app producing sound to use the **default output device**.
- No speaker diarization — the gate judges whether a sentence is worth answering, not who said it.
- Doubao hotwords cap at roughly 100 tokens; the rest is truncated in order.

More detail in [Troubleshooting](docs/TROUBLESHOOTING.md).

---

## Layout

```text
src/
├── main/                      # main process
│   ├── index.ts               # entry: single instance, permissions, global hotkeys, tray
│   ├── windows.ts             # main window / overlay / region picker
│   ├── ipc.ts                 # all IPC handlers and orchestration
│   ├── capture.ts             # screenshots and scaling
│   ├── ai/                    # six provider adapters and prompt assembly
│   ├── asr/                   # Volcano V3 protocol / VAD state machine / Whisper segmentation
│   ├── knowledge/             # file, web and GitHub import
│   ├── search/                # web search for company research
│   └── store/                 # data, settings, credentials, screenshots
├── preload/                   # contextBridge allowlist
├── renderer/                  # three entries: main window / overlay / region
└── shared/                    # shared by both processes
    ├── promptTypes.ts         # question types, char budgets, trimming
    ├── kbMatch.ts             # knowledge-base matching
    ├── mock.ts                # four-dimension mock-interview scoring
    ├── utterances.ts          # transcript classification and dedup
    ├── hotwords.ts            # glossary parsing and token budget
    └── export.ts              # export formats
```

---

## Stack

| Area | Choice |
| --- | --- |
| Client | Electron 33, React 18, TypeScript, TailwindCSS |
| Audio | Web Audio API, Chromium loopback |
| Speech | Volcano Engine streaming ASR (V3 binary protocol), Whisper API |
| Screenshots | Electron desktopCapturer |
| Document parsing | pdfjs-dist, hand-written ZIP reader (DOCX) |
| Storage | JSON files (no native deps) + OS-level credential encryption |
| Models | Ollama, DeepSeek, OpenAI, Claude, Gemini, Volcano Ark |

---

## Development and tests

```bash
node _qa/unit/run.cjs
node _qa/e2e/run.cjs main.js
node _qa/e2e/run.cjs filler-guard-main.js
node _qa/e2e/run.cjs mock-main.js
node _qa/e2e/run.cjs export-main.js
```

754 assertions today: 605 unit tests (pure logic and the data layer) and 149 end-to-end
(25 main acceptance, 34 filler gate, 63 mock interview, 27 export).

The e2e scripts spawn Electron with a cleaned environment so an injected `ELECTRON_RUN_AS_NODE`
cannot make the app boot in Node mode, and they syntax-check the entry first — a syntax error in the
main process pops a dialog and hangs instead of exiting like Node would. Cases that need a real model
and real quota are skipped unless you set `IA_ALLOW_REAL_API=1`.

The screenshots in this README are produced by `node _qa/e2e/run.cjs screenshot-main.js` against
throwaway temporary data, so real user data is never captured.

---

## License

MIT (see `package.json`).
