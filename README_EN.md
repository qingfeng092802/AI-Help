<!-- README_SYNC: source=working-tree; updated=2026-10-31 -->

<p align="center">
  <a href="./README.md">简体中文</a> · English
</p>

<h1 align="center">InterviewAssistant</h1>

<p align="center"><b>The interviewer stops talking, and a speakable 30–45 second answer is already on screen.</b></p>

<p align="center">
  For engineers interviewing over video: live transcription, per-question-type answer budgets,<br>
  and data that stays local. It prompts; it never speaks for you.
</p>

<p align="center">
  <img alt="version" src="https://img.shields.io/badge/version-2.0.27-blue">
  <img alt="platform" src="https://img.shields.io/badge/platform-Windows%20x64-0078D6">
  <img alt="electron" src="https://img.shields.io/badge/Electron-45-47848F">
  <img alt="react" src="https://img.shields.io/badge/React-18-61DAFB">
  <img alt="typescript" src="https://img.shields.io/badge/TypeScript-5.9-3178C6">
  <img alt="tests" src="https://img.shields.io/badge/unit%20tests-1075%20passing-brightgreen">
</p>

![History: questions, answers and scores for every session](docs/images/history.png)

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#what-it-solves">What it solves</a> ·
  <a href="CHANGELOG.md">Changelog</a> ·
  <a href="docs/TROUBLESHOOTING.md">Troubleshooting</a>
</p>

## What it solves

The problem in an interview is rarely "I don't know". It is three more specific failures:

- **You can't hear it**: compressed meeting audio, accents, and domain terms decoded into gibberish;
- **You can't recall it**: you did the work, but under pressure all that comes out is "I did something similar";
- **You can't phrase it**: the ideas are there, the structure isn't.

This tool sits on your desktop, transcribes the interviewer live, decides whether a sentence is actually a question, and puts a **structured, specific, 30–45 second answer** in a floating panel above your screen.

**Built for** engineers with real project detail who lose it in the moment, interviewing over video where assistive tools are allowed.

**Not for** auto-answering on your behalf (it prompts; it never speaks), or interviews that explicitly forbid assistive tools.

## How it differs from opening a chat window

The usual workflow is: copy the question into another window, wait for a wall of text, then try to compress it into something speakable. An interview does not give you 40 seconds to read 800 words.

| Step | Manual | This project |
| --- | --- | --- |
| Hear the question | Ask them to repeat, or guess | Live transcription; domain terms corrected by a hotword list |
| Decide whether to answer | You judge every sentence | One content gate in the main process drops fillers and short lines with no intent |
| Structure the answer | Think while talking, drift | Per-question-type structure, conclusion first, a quantified detail up front |
| Recall specifics | Whatever surfaces under pressure | Your knowledge base holds the detail; a hit is answered from the entry |
| Control length | Too long and you get cut off; too short and there is nothing | Every question type has a ceiling and a floor |
| Review later | From memory | Every session is stored and exportable; weak questions can be imported in one click |

## How it works during an interview

```text
microphone / system loopback
        |
        v
streaming ASR  (Volcano V3  or  Whisper API)
        |
        v
content gate  -- filler / no intent -->  dropped (diagnostics only)
        |
        v
question type  -->  char budget  (ceiling + floor)
        |
        +-- knowledge-base hit?  -- yes -->  raise budget, answer from entry
        |
        v
model stream  -->  sentence-boundary trim  -->  overlay panel
```

## Five design decisions

### 1. Every question type has a ceiling and a floor

A ceiling alone is not enough: in testing the model stops at roughly half of it, producing answers that technically address the question but never develop it. So each tier also carries a floor — dropping below it means a required beat (usually the evidence) was skipped, and the prompt says so explicitly. Trimming cuts on sentence boundaries, never mid-phrase.

| Type | Ceiling | Spoken length |
| --- | --- | --- |
| Greeting / confirmation | 20 chars | one sentence |
| Fact check | 60 chars | a sentence or two |
| Repeated question | 80 chars | one incremental point |
| General / technical / behavioral / company | 200 chars | 30–45 s |
| Algorithm | 250 chars | 60 s |
| Self-introduction | 350 chars | 90 s |
| Project deep dive | 1000 chars | 4–5 min |

When a question matches a knowledge-base entry, the ceiling is raised according to the entry's length, capped at 800 chars, and the model is told to carry proper nouns over verbatim.

### 2. Fillers are dropped at a single exit

Every finalized transcript goes through one gate in the **main process**:

- greetings and sign-offs → social branch, output capped at 120 tokens;
- under 2 characters once punctuation is stripped → drop;
- nothing but fillers once leading and trailing fillers are removed → drop;
- 9 characters or fewer, with no interrogative, no question mark, no salary signal → drop.

Dropped lines emit a diagnostic and nothing else — no history entry, no context, no tokens. Only "mm/ah/oh/yeah" are stripped; sentence-final particles are never stripped, otherwise a legitimate short question gets killed with the filler.

### 3. A knowledge-base hit raises the budget

Each entry can carry up to 8 aliases, because the same question gets asked a dozen ways ("what does const do", "explain const", "const vs let"). If the title doesn't match, the entry may as well not exist.

2.0.0 uses the exact channel only by default; BM25 fallback can be enabled in settings. On 20 paraphrased questions, the miss rate dropped from 45% to 5%, with 0 false recalls on 10 unrelated questions. The trade-off is a possible irrelevant entry, so it stays off by default.

### 4. Follow-ups get shorter; challenges are capped at 140 characters

Follow-up depth 0 / 1 / ≥2 uses 100% / 50% / 30% of the original budget. A challenge signal ("that's not right", "are you sure", "get to the point") caps the answer at 140 chars: answer the challenged point only, do not re-recite the whole project.

### 5. The panel never steals focus, and stays out of screen shares

The overlay is shown with `showInactive()`: clicking it does not push the interview window behind it, and mouse events still reach it. The trade-off is that it receives no keyboard events, so regenerating, expanding, and switching audio sources are done with global hotkeys:

| Hotkey | Action |
| --- | --- |
| `Alt+Shift+R` | Regenerate from another angle (overwrites the previous answer, keeps it on record) |
| `Alt+Shift+D` | Expand technical detail |
| `Alt+Shift+M` / `S` / `X` | Microphone / system audio / mute |
| `Alt+1` ~ `Alt+3` / `Alt+5` | Static rescue cards: AI-dependency doubt / filler / frontend architecture / honest switch |
| `Alt+4` | Compress the current answer into 50 characters |
| `Alt+X` | Silent abort: stop generation and keep one safe closing line on the overlay |
| `Alt+E` | Correct the last spoken answer and regenerate the current question |

The overlay page has a "Hide the panel while screen sharing" switch (off by default). When enabled, both the main window and the overlay set content protection (on Windows this maps to `WDA_EXCLUDEFROMCAPTURE`). It works against OS-level capture in Zoom, Teams, Tencent Meeting and similar; a phone camera pointed at the screen is out of scope.

## New in 2.0.27 (chat flow + two font sizes)

- **History is back**: earlier Q&A stays above, new answers grow downward, old content scrolls out naturally.
- **No ghost text**: one data source, each turn rendered exactly once, no absolute stacking.
- **Current turn highlighted, history dimmed**: the last block uses an accent border and bright text;
  history answers sit at 60% opacity.
- **Auto-scroll to bottom**, paused while you scroll up, resumed when you scroll back down.
- **Two independent font sizes**: Settings → Overlay, question title (14px) and answer body (18px).

## New in 2.0.26 (teleprompter-grade typography)

- **One continuous paragraph**: answers are no longer chopped into 25-character cards; the whole
  answer lives in a single paragraph and wraps naturally to the panel width.
- **Headline first sentence**: the opening sentence is rendered 8px larger and bold.
- **Line height 1.9** so adjacent lines do not blur together on the translucent dark panel.
- **Higher-contrast pills** for numbers and English terms.
- **No ghost text**: the overlay renders only the current turn; history no longer enters the DOM.

## New in 2.0.25 (new question takes over immediately)

- **No queue, no hotkey**: when the interviewer asks the next question mid-answer, the panel switches
  to the new question and starts generating right away. `Alt+Shift+T` is gone, and the amber
  "queued follow-up" pill no longer appears.
- **The previous request is aborted, not wasted**: `beginAskRequest()` cancels the in-flight stream
  the moment a new one starts, so only one request ever runs.
- **`Alt+X` still force-stops**: aborts generation and leaves one safe closing line.
- Unit tests 1055 / 1055 (legacy) + 258 / 258 (Vitest), e2e 33 / 33.

## New in 2.0.24 (robustness / ASR tolerance / no giveaways)

- **Cross-over questions no longer sound like recitation**: a pure knowledge question
  ("RDB vs AOF") still sticks to the technology and leaves the resume out; when the question says
  "how did you use Redis in your project" or "based on your experience", the answer gives one
  sentence of objective mechanism first, then brings in the hands-on experience naturally.
- **Rapid-fire detection no longer needs punctuation**: sentence boundaries and intent are
  reconstructed from meaning, so "introduce yourself and then walk me through your project"
  still triggers triage even with no question mark or comma at all.
- **No catchphrase loop**: 「其实」 / 「说白了」 at most once per answer, never the same
  opener in two consecutive answers.
- **`Alt+X` is now a silent abort**: generation stops, but instead of a blank panel the overlay
  keeps one safe closing line — 「好的面试官，关于这块我先简单汇报到这里。」.
  The `Alt+5` rescue line is cut to 34 characters.
- **Softer length caps**: technical 280 → 330, system design 450 → 550. The cap is a soft
  reference; an unfinished thought closes naturally instead of being cut mid-sentence.
- **The overlay can no longer be dragged into a blank slab**: the panel is capped at 900×480 and the
  persisted size is validated on startup; **double-click the resize grip** to restore the default size.
  Body width is now driven by the window's real pixel size instead of `vw`, so text fills the panel
  instead of hugging the left edge.
- Unit tests 1055 / 1055 (legacy) + 258 / 258 (Vitest), e2e 32 / 32; KV static prefix unchanged.

## New in 2.0.23 (natural speech / resume unbinding / panic buttons)

> Note: the "ignore the resume entirely" rule below was relaxed in 2.0.24 — pure knowledge questions still ignore it, cross-over questions may draw on it. See the section above.

- **No more outline-like answers**: caps raised to 280 / 250 / 450 characters for technical / general /
  system-design questions, the length floor is gone, spoken transitions and mid-answer rhetorical
  questions are allowed, and the first sentence no longer has to carry a metric.
- **Knowledge questions no longer drag in the resume**: `technical` / `concept` questions ignore the
  resume entirely; project names such as Trinity and metrics such as nDCG are explicitly banned.
  Only project / behavioral / intro / fit answers draw on the resume.
- **Rapid-fire triage**: when three or more questions arrive at once, the first gets the highlight and
  every remaining one is capped at two sentences / 50 characters.
- **`Alt+X` clear screen**: aborts generation and blanks the overlay so a half-read answer never stays on screen.
- **`Alt+5` honest switch**: a rescue line for topics you have never shipped.
- Unit tests 1054 / 1054 (legacy) + 233 / 233 (Vitest), e2e 30 / 30. See CHANGELOG for the live-model runs.

## New in 2.0.18 (in-app updates)

- **Fully manual update flow**: the "Check for updates" button lives in Settings → About and in the tray menu. A new version opens a dialog with `vX.X.X` and the Release Notes; you choose **Remind me later** or **Update now**; a progress bar shows the download percentage; only after the download completes does **Restart now** appear. `autoDownload = false`, `autoInstallOnAppQuit = false` — no background check, no silent download, no silent restart.
- **Dev mode is a neutral notice**: when `app.isPackaged === false`, checking returns "current environment is development, skipping update" without a network call or a red error.
- **Feed**: `build.publish` points to `qingfeng092802/AI-Help`; packaging emits `resources/app-update.yml` and `dist/latest.yml`. `electron-updater` / `electron-log` live in `dependencies` so they actually land inside `app.asar`. Publishing uses `npm run publish:github` (requires `GH_TOKEN`); see [CHANGELOG.md](CHANGELOG.md).
- Unit tests 1052 / 1052 (legacy) + 223 / 223 (Vitest), e2e 30 / 30.

## Fixes in 2.0.17 (multi-part answers no longer drop the second question)

- **`[classifier]` trace**: every question now logs the current text, the previous question, the closest historical question, the similarity score and the decision reason, so the classifier chain can be replayed without calling the model.
- **Stricter duplicate detection**: threshold 0.75 → 0.88 plus a structured verdict. Only punctuation-normalised identical strings or near-verbatim repeats count; a new parallel clause, a new interrogative, or a different project name (Trinity vs AgentDeck) vetoes the match.
- **Multi-part questions no longer land on `fact`**: Q24 ("Any offers? Why not take them?") and Q26 were classified as `fact` (60 chars, one sentence), and `fact` is excluded from `MULTI_PART_TYPES` — so the user message contained **no** `REQUIRED PARTS` skeleton and the second question was always dropped. They now resolve to `fit` / `behavioral` and get the `1. 2.` skeleton; a missing numbered item triggers one completion attempt.
- Unit tests 982 / 982 (legacy) + 171 / 171 (Vitest), e2e 26 / 26. Full record in [CHANGELOG.md](CHANGELOG.md).

## Fixes in 2.0.16 (over-long answers no longer reach the panel)

- **Code fences no longer bypass the character budget unconditionally**: a real design answer (budget 500 chars) came out as 716 chars of prose plus **1,877 chars of Python**, 2,631 in total, and was passed through verbatim just because it contained a fence — still ending in a clause truncated by `max_tokens`. Anything past 3x the budget now drops the code block and keeps the speakable prose (`2631 → 706` chars); the code is kept only when there is less than 120 chars of prose, i.e. when the code really is the answer.
- **Two other ways the budget could be bypassed are closed**: the numbered-item protection lock and the "no punctuation at all" fallback could both pass through any multiple of the budget; both now share the same 2x ceiling. Normal multi-part answers (1.2–1.5x) are unaffected.
- Unit tests 974 / 974 (legacy) + 150 / 150 (Vitest), e2e 26 / 26. Full record in [CHANGELOG.md](CHANGELOG.md).

## Fixes in 2.0.15 (engineering debt)

- **Retry budget**: three independent retries per question (re-answer a clarifying question, re-angle a repeated follow-up, complete a short multi-part answer) each capped at one attempt and unaware of each other, so the worst case stacked to four model requests. They now share one global budget capped at two, bringing the worst case down to three; when the budget runs out the sacrifice order is "wrong answer > duplicate > too short", logged as `[retry_budget]`.
- **Single source for the BM25 switch**: the test helper hardcoded `enableBM25: true` while production defaults to `false`, so the two configs had diverged. The default now lives in `shared/kbLimits.ts` as `DEFAULT_ENABLE_BM25` and is shared by `settings.ts` and the tests; three assertions pin down the actual default-config behaviour, including the deliberate trade-off that paraphrases no longer match.
- **Cross-provider token usage**: only OpenAI/DeepSeek fields were parsed, so switching to Claude or Gemini produced no output at all. `shared/tokenUsage.ts` normalises all three vendors and emits a `[Token]` line; it also fixes the severe undercount caused by Anthropic's `input_tokens` excluding cached tokens.
- **Duplicate knowledge-base names**: a "同名" (duplicate) badge plus a creation timestamp down to the minute. Picking the wrong base silently retrieves another set of material.
- Unit tests 972 / 972 (legacy) + 134 / 134 (Vitest), e2e 26 / 26.

## Fixes in 2.0.14

- Driven by a real HR screen recording: short follow-up/prompt debounce (no longer clears the answer being read), three knowledge-base false positives short-circuited, broken review cues fixed, 100-char HR / 180-char technical length tiers, and six built-in rescue cards that bypass the model entirely.
- Removed four mutually conflicting rules from the system prompt; the self-introduction block no longer hardcodes the candidate's real name, school, company and metrics; the 60,000-character budget now counts the dynamic sections.
- `npm ci` no longer fails with ETARGET; package version, docs and the installer are aligned at 2.0.14.
- Unit tests 972 / 972 (legacy) + 103 / 103 (Vitest), e2e 26 / 26. Full record in [CHANGELOG.md](CHANGELOG.md).

## Fixes in 2.0.11

- Split "what does this mean for user experience and Agent form" into two numbered items so the Agent-form half is not dropped.
- Split "trigger mechanism, task priority, permission boundary respectively" into three numbered items; permission boundary is no longer merged away.
- Super-agent holdout: Q3 73→83, Q5 78→80; unit tests 923 / 923, e2e 24 / 24.
- Full 10-question single run 80.2, with Q4/Q10 run-to-run variance; full record in `docs/PROMPT-HOLDOUT-SUPER-AGENT-2.0.11.md`.

## Fixes in 2.0.10

- Questions with a process plus parenthesized dimensions now get an "end-to-end process" item before the dimensions (Q10).
- Design multi-part answers under 120 characters or with missing numbered items get one completion retry; normal answers do not pay for it.
- KV logs split into `PrefixHit` / `Dynamic` / `Total`, and an answer-temperature A/B kept the default (82.7 vs 82.4 at 0.3).
- Same 10 questions: 2.0.9 averaged 81.00, 2.0.10 averaged 82.70. Q5 +8, Q9 +13, Q10 +2, Q7 -5. Full comparison in `docs/PROMPT-COMPARISON-2.0.9-vs-2.0.10.md`.
- Unit tests 918 / 918, e2e 24 / 24.

## Fixes in 2.0.9

- Design answers now use one closing anchor after all numbered points, linking the design to a real project metric and the JD role requirement; resume examples are no longer attached inside every point.
- Numbered points use a sentence cap (1–2 short sentences each), and the trimmer protects the last numbered item from being cut off.
- Project answers start with a compound architecture + result sentence; questions about the candidate's own project/platform now route to project instead of concept.
- DeepSeek stream usage is logged as `[KV-Cache] Hit` with real cache tokens; mock evaluation calls `temperature: 0`.
- Same 10 questions, two runs: 2.0.8 averaged 80.05, 2.0.9 averaged 81.00. Q5 +10, Q7 +15.5, Q8 +9, Q10 flat; one early-stop Q9 run pulled its mean down.
- Unit tests 915 / 915, e2e 24 / 24; full comparison in `docs/PROMPT-COMPARISON-2.0.8-vs-2.0.9.md`.

## Fixes in 2.0.8

- Reordered the system prompt around a stable KV-cache prefix: `ROLE → background → knowledge bases → FOLLOW-UP` stays fixed; history, question type, length and answer-source sections move after it. Unit tests assert the prefix is byte-identical across question types and history.
- Removed the duplicate `SYSTEM DESIGN (HYBRID)` section and the hardcoded Trinity/LangGraph wording. All prompts now ban question marks, and multi-part questions no longer inherit the conflicting baguwen template.
- First-sentence rules are now type-aware: experience answers start with a real result metric, knowledge/design answers start with a definition or conclusion. Code language is inferred from the resume/JD; suggested answers use real-data placeholders; self-introduction is three sections.
- Same 10 hot-topic questions, two runs per version: 2.0.7 averaged 77.65, 2.0.8 averaged 80.05 (+2.40). Q4 improved 40→82 and Q1 70.5→89, while Q7/Q10 regressed and run-to-run variance is high.
- Unit tests 907 / 907, e2e 24 / 24; full comparison in `docs/PROMPT-COMPARISON-2.0.7-vs-2.0.8.md`.

## Fixes in 2.0.7

- Action-oriented questions no longer fall into the 200-character bucket: development, integration, packaging, deployment, release, checks and full-flow wording now route to design. Q7 no longer stops at "two test layers", and Q3 covers weights, framework, quantization and API packaging.
- Questions with three or more dimensions in parentheses route directly to design; the answer must name every dimension in its opening sentence, so Q9 now answers "lock-in risk".
- When a question names a concrete project such as Qwen3.8 or DeepSeek Harness, non-concept answers parse its core mechanism before giving the plan.
- Promises such as "three layers / two categories / three steps" must be fully enumerated; when the promised count is delivered, trimming gets an extra 180 characters so the last item is not cut.
- Closing confirmation questions ("您问的是不是……") are stripped before the answer is stored.
- Real smoke: Q7 47→83 (176→789 chars, interfaces plus three test layers complete), Q3 52→79 (194→548, four stages), Q9 73→84 (197→382, lock-in risk covered), Q8 88→88 (638 chars, no closing question).

## Fixes in 2.0.6

- Design/technical/concept answers now start from the general best practice for that class of system; the resume appears only as a final example. When the question names a new technology (Youtu-Agent, claude-plugins, etc.), that technology must be the subject — never an old project used as a shell.
- Multi-part coverage: when a question contains several question marks, slash-separated items or a parenthesized dimension list, the user message now carries an explicit `1. interface / 2. frontend / ...` skeleton, and every item gets its own numbered action plus acceptance check; multi-part design budgets scale with the item count (420 chars for 3 items, 460 for 5), so the last item is no longer trimmed away.
- No exclusive overclaims: "I did the whole thing alone", "there was no team" and similar claims are banned; the answer must follow the role stated in the resume.
- Nested new projects are parsed before the design: when details are unavailable, the answer says "my inference is that its core mechanism is ..." instead of dismissing it in one line.
- Fixed "students said they did not understand" being misread as an interviewer challenge, which had capped the design budget at 140 characters; reported or quoted feedback no longer triggers the challenge budget.
- Real smoke: Q1 76, Q5 83 (137→422 chars; points 1/2/3 cover did-not-understand / cannot-run / iteration basis), Q11 86 (478 chars, all five items), Q16 79, Q18 92 (no exclusive claims); five-question average 83.2.

## Fixes in 2.0.4

- For an unfamiliar open-source project such as OpenClaw, concept questions no longer open with "I haven't followed it / I don't know"; they use a three-step fallback: community awareness → class-level inference → GitHub/Star, source Demo, Benchmark evaluation path.
- Familiarity disclaimers are banned; the fallback must be 300-400 characters with all three beats.
- Real smoke: Q39 76→67 / 386 chars (three beats complete, but the Harness comparison is weak), Q47 84→85 / 394 chars (plugin architecture + Trinity transfer complete).

## Fixes in 2.0.3

- Prompt constraints are now bound by question type: experience questions (project/behavioral/intro/fit) are strongly resume-bound; technical/concept/general/algorithm/company questions answer directly from technical knowledge; design questions start with general best practice and then use the resume stack as a landing case.
- Added `concept` (400 chars) and `fit` (200 chars) types; the design lexicon now covers memory, long-running tasks, observability, weekly reports, demos and public-course cases; "how to design/build/evaluate" routes to design.
- Global multi-part coverage: every dimension listed in parentheses must be answered.
- Unknown-tech fallback: admit unfamiliarity → infer from similar frameworks (AutoGen/CrewAI) → compare with LangGraph; never invent features.
- Real smoke: Q39 62→76, Q47 63→84, Q28 76→80, Q30 72→78, Q46 62→88, Q63 78→88, Q71 68→74; 9-question average 71.4→82.2.

## Fixes in 2.0.2

- The resume filled on the prep page now enters `session.context` automatically and is read by live answers at the same level as the JD.
- Added a `design` question type (400 chars); `algorithm` is now 800 chars / 1800 tokens; fenced code is exempt from trimming.
- Global fact red line: numbers, parameters and configurations not in the resume must be marked as assumptions; behavioral answers must admit when there is no supporting experience.
- Real smoke: Q5 58 → 82 (complete code), Q11 52 → 80 (no longer invents 300/50), Q23 68 → 91 (complete code).

## New in 2.0.1

Built-in interview material and one-click self-intro:

- `resources/presets/` ships two read-only guides: self-introduction methodology and an interview pitfall guide. Both can be selected on the prep page.
- Resume + JD + selected methodology → a ~250-character self-intro covering education, relevant experience, role fit and personality; anything over 300 characters is retried once and compressed under 280.
- Behavioral questions inject the hamburger three-step playbook (stance → support → boundary) after the LENGTH line, without breaking the cache prefix.

## New in 2.0.0

2.0.0 is source-identical to 1.0.27 — only the version line changed. Capabilities added along this line:

| Capability | Behavior | Default |
| --- | --- | --- |
| One-click prep | Generates hotwords (≤30) and likely questions (≤12) from the JD and selected knowledge bases; the guesses go into a separate "Predicted questions (AI)" base, marked as guesses, without overwriting existing material | Manual |
| Review loop | Generates a review checklist from history; unmatched questions can be imported in one click; `kbMatched` / `kbImported` are included in Markdown / TXT / JSON exports | Manual |
| Follow-up decay | 100% / 50% / 30%; challenge signals cap at 140 chars | On |
| Knowledge-base cache | Caches normalization, character counts and title canonicalization; hot path at 1000 entries × 5000 chars went from 140.3 → 23.21 ms (local) | On |
| BM25 fallback | Used only when the exact channel is empty and the user enables it; 20 questions: 45% → 5% miss, 0/10 false recalls | Off |
| Shadow ASR correction | Records suspected misheard terms only; never changes the original text or the prompt | Always on (record only) |
| Speaker gating v0 | Binary decision from dual-channel energy; candidate text is stored silently; speakerphone degrades to unknown | Off (experimental) |
| Content protection | Main window + overlay excluded from OS-level capture; waived when `IA_SCREENSHOT_MODE=1` | Manual (off by default) |

## Quick start

### Install

The packaged installer is `dist/InterviewAssistant-2.0.27-win-x64.exe`; the portable build is `dist/InterviewAssistant-2.0.27-portable.exe`. `dist/` is not tracked, so build it locally.

The binary is unsigned (a personal project), so Windows SmartScreen may warn once: "More info" → "Run anyway".

Silent install: `InterviewAssistant-2.0.27-win-x64.exe /S`, run it from PowerShell or CMD. Git Bash converts `/S` into a path and drops you into the installer wizard instead.

### From source

Verified locally on Windows 11 x64 with Node.js 24.18.0.

```bash
npm install
npm run dev
```

### Package

```bash
npm run build:win
npm run dist
```

`build:win` runs the full electron-builder pipeline; `dist` is the fallback for locked-down machines (it skips exe signing and icon editing, then patches them back in). See [Troubleshooting](docs/TROUBLESHOOTING.md).

### Five steps to a working setup

1. **Settings → API**: pick a provider (DeepSeek, OpenAI, Claude, Gemini, Volcano Ark, or a local Ollama), paste the key, hit "Test connection".
2. **Settings → Speech**: choose Doubao streaming ASR or Whisper API, fill in credentials, test the connection.
3. **Settings → Glossary**: add the domain terms for this interview; or generate them in one-click prep first and edit.
4. **Knowledge base**: create one, import PDF / DOCX / Markdown / TXT, or paste a URL. Before importing Markdown, read the [Knowledge Base Markdown Spec](docs/知识库Markdown规范.md) — one file is one answer, the filename is the title, front matter is not parsed, and content beyond 1500 chars is silently cut.
5. **Prepare**: fill in the role and job description, tick the knowledge bases to use, press "Start".

## Screens

| Prepare | Settings |
| --- | --- |
| ![Prepare](docs/images/prepare.png) | ![Settings](docs/images/settings.png) |

The history view is the image at the top: every session's questions and answers, with scores. A review checklist can be generated, and sessions export as Markdown, plain text, or JSON.

## The glossary is worth the five minutes

Speech recognition is unreliable on proper nouns: `Kubernetes` comes back as "CubairNets", and Chinese technical phrases get mangled into homophones. A wrong term steers the model in the wrong direction.

Measured with Whisper `small` (int8) on the same audio under controlled degradation (8 kHz round-trip resampling to simulate meeting bandwidth, plus white noise). Term hit count out of 9, without → with hotwords:

| Condition | English only | Chinese with English terms |
| --- | --- | --- |
| Clean synthetic speech | 9 → 9 (+0) | 8 → 8 (+0) |
| 8 kHz resample | 9 → 9 (+0) | 7 → 8 (+1) |
| 8 kHz + 10 dB noise | 9 → 9 (+0) | **2 → 6 (+4)** |
| 8 kHz + 5 dB noise | **5 → 9 (+4)** | **0 → 5 (+5)** |

The pattern is unambiguous: **on clean audio hotwords change almost nothing; on bad audio they are the only thing that works.** Errors recovered:

```text
lane chain        -> LangChain
lane graph        -> LangGraph
MCT               -> MCP
chainer.com pins  -> chain-of-thought
NESER STORES      -> vector store
```

Two limits worth knowing:

1. **`RAG` never recovers.** In Chinese context it is consistently decoded as `react` / `Rat` — `react` is a real English word, and the decoder prefers a real word over a prompt hint.
2. **Hotwords fix terms, not sentences.** Adding English hotwords to clean audio can introduce new errors in the surrounding Chinese. Fill in the terms for this specific interview; don't pile on everything.

One term per line, `Chinese=English` or `Chinese | English`; the paired form registers both spellings as separate hotwords. A single term caps at 40 characters, and the UI lists exactly which terms were truncated.

## Tests and measurements

| Check | Scope / method | Reading | Date |
| --- | --- | --- | --- |
| Unit tests (legacy) | `node _qa/unit/run.cjs`, pure logic and the data layer | 1052 / 1052 | 2026-11-11 |
| Unit tests (Vitest) | `npm run test:unit`, shared pure functions | 223 / 223 | 2026-11-11 |
| UI e2e | Playwright driving real Electron, AI via a local stub | 30 / 30 | 2026-11-11 |
| Knowledge-base cache | 1000 entries × 5000 chars, hot path | 140.3 → 23.21 ms | 1.0.24 |
| BM25 fallback | 20 paraphrased questions + 10 unrelated negatives | miss 45% → 5%, false recalls 0 / 10 | 1.0.27 |
| DeepSeek prefix cache | Same multi-turn session, 3 rounds, length line moved after dynamic content | 0 → 128 tokens / turn | 1.0.26 |
| Content protection | Win32 affinity read-back | on `0x11` / off `0x0` / waived `0x0` | 1.0.24 |

These are single-machine readings meant to show the direction of a change, not universal results across machines or providers. Full methods, baselines and failures are in the [Changelog](CHANGELOG.md).

## Privacy and boundaries

- **Data stays local**: transcripts, knowledge bases and screenshots live in the data directory (default `Documents/InterviewAssistantData/`) as plain JSON plus PNG files. Back them up or delete them directly.
- **Credentials are encrypted at rest**: API keys are protected with OS-level encryption (DPAPI on Windows); the UI only shows a mask, and logs never contain plaintext.
- **No telemetry**: no usage reporting, no analytics.
- **Two outbound paths only**: audio goes to the speech provider you chose; question text and matched knowledge-base excerpts go to the model provider you chose. Nothing else leaves the machine.
- **Screen-share protection is best-effort**: it excludes OS-level capture. A phone camera pointed at the screen or an external capture card is out of scope.
- **It prompts, it does not answer for you**: there is no auto-speak, auto-click, or meeting participation.

Check your interview's rules, local law, and the terms of any third-party service before using live prompting, recording, system audio, or screen capture.

## Known limitations

- Windows x64 only.
- Screenshot Q&A needs a vision-capable model: DeepSeek's `deepseek-flash` **supports image input**, while `deepseek-v4-pro` is text-only. Selecting the latter surfaces a clear message asking you to switch models.
- **Screenshot Q&A in Chinese**: this build does not include local Chinese OCR. With a text-only model such as `deepseek-v4-pro`, paste the question text instead; if it cannot be copied, use the built-in text extraction in QQ / WeChat, or switch to a vision-capable model.
- System-audio capture requires the app producing sound to use the **default output device**.
- Speaker gating v0 is **experimental and off by default**: a binary decision from dual-channel energy peaks over the last 2 seconds; it does not tell multiple interviewers apart. Speakerphone degrades to unknown; headset validation is still pending. Turn it off if answers stop triggering.
- Audio is not captured by default; when starting recognition you normally choose "system audio" — only that path goes to ASR, and the other is used for level measurement only when gating is on.
- BM25 fallback is off by default and may introduce a few irrelevant entries when enabled.
- Shadow ASR correction only records suspected terms; it never changes the prompt text.
- Doubao hotwords cap at roughly 100 tokens; the rest is truncated in order.
- **Silent install**: run `/S` from PowerShell or CMD; Git Bash converts it into a path. If it fails, use the wizard by double-clicking, or switch to the portable build.
- **Launching from a terminal**: some IDEs and agent shells inject `ELECTRON_RUN_AS_NODE=1`, which makes the GUI boot in Node mode and exit silently. Double-clicking is unaffected; clear the variable before launching from a terminal.

More detail in [Troubleshooting](docs/TROUBLESHOOTING.md).

## Layout

```text
resources/presets/            # built-in read-only interview material
src/
├── main/                      # main process
│   ├── index.ts               # entry: single instance, permissions, global hotkeys, tray
│   ├── windows.ts             # main window / overlay / region picker
│   ├── ipc.ts                 # IPC handlers and high-level orchestration
│   ├── capture.ts             # screenshots and scaling
│   ├── ai/                    # provider adapters and prompt assembly
│   ├── asr/                   # Volcano V3 protocol / VAD state machine / Whisper segmentation
│   ├── knowledge/             # file, web and GitHub import
│   ├── search/                # web search for company research
│   └── store/                 # data, settings, credentials, screenshots
├── preload/                   # contextBridge allowlist
├── renderer/                  # three entries: main window / overlay / region
└── shared/                    # shared by both processes
    ├── promptTypes.ts         # question types, char budgets, trimming
    ├── kbMatch.ts             # knowledge-base matching
    ├── followupBudget.ts      # follow-up depth and challenge budget
    ├── phonemeCorrector.ts    # shadow ASR correction
    ├── speakerGate.ts         # dual-channel energy gating
    ├── prepPlan.ts            # one-click prep parsing
    ├── kbLimits.ts            # knowledge-base limits
    ├── stealth.ts             # content protection policy
    ├── mock.ts                # four-dimension mock-interview scoring
    ├── utterances.ts          # transcript classification and dedup
    ├── hotwords.ts            # glossary parsing and token budget
    └── export.ts              # export formats
```

## Stack

| Area | Choice |
| --- | --- |
| Client | Electron 45, React 18, TypeScript 5.9, TailwindCSS 3.4 |
| Audio | Web Audio API, Chromium loopback |
| Speech | Volcano Engine streaming ASR (V3), Whisper API |
| Screenshots | Electron desktopCapturer |
| Document parsing | pdfjs-dist, hand-written ZIP reader (DOCX) |
| Storage | JSON files (no native deps) + OS-level credential encryption |
| Models | Ollama, DeepSeek, OpenAI, Claude, Gemini, Volcano Ark |
| Build | electron-vite 2.3, electron-builder 25 |

## Development and tests

```bash
node _qa/unit/run.cjs
npm run build && npm run test:e2e
```

The unit runner bundles `tests.ts` and the real source modules with esbuild into CJS; the e2e suite drives a real Electron instance with all AI calls going to a local `127.0.0.1` stub, so it cannot hit a paid API by accident. Architecture detail is in the [project overview](docs/PROJECT-OVERVIEW.md).

Pre-release manual scripts (output goes to `_qa/data/`):

| Script | Purpose | Network |
| --- | --- | --- |
| `_qa/manual/kv-cache-ab.js` | Prefix-cache A/B (about 6 requests) | Needs a real key |
| `_qa/manual/real-api-smoke.js` | One-click prep + first-sentence metric + pills | Needs a real key |
| `_qa/manual/review-ui-smoke.js` | Review panel + one-click import (isolated data) | Needs a real key |
| `_qa/manual/kb-recall.js` | Miss rate on 20 paraphrased questions | None |
| `_qa/manual/real-preset-smoke.cjs` | Built-in presets: real self-intro + behavioral smoke (isolated data) | Needs a real key |
| `_qa/manual/build-asr-samples.js` + `phoneme-correct.js` | Offline correction evaluation | None |
| `_qa/manual/ocr-winrt.js` | WinRT OCR bridge, Chinese/English evaluation | None |

The screenshots in this README are produced by `node _qa/e2e/run.cjs screenshot-main.js` against throwaway temporary data, so real user data is never captured.

## License

[package.json](package.json) declares MIT, but the repository has no `LICENSE` file yet. Before distributing the source externally, add the MIT license text and align the README badge with it; internal use is unaffected.

## Next

Start with [Quick start](#quick-start); if something breaks, see [Troubleshooting](docs/TROUBLESHOOTING.md); version changes and measurements are in the [Changelog](CHANGELOG.md).
