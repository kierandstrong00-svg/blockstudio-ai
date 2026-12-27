# BLOCKSTUDIO AI

A private, browser-based studio that turns a story idea into a polished, cinematic **vertical 9:16 3D animated video** — blocky characters, consistent cast, narration with lip-sync, subtitles, score — **rendered entirely on an Android phone, in the browser, at £0 operating cost.**

**Status: architecture phase.** No application code yet, by design. This repository holds the architecture, the licence and platform audits, the six-repository evaluation, and the milestone plan. The next step is **M1 "Device Proof"** — a benchmark that answers, on the real device, whether a phone can render a 90-second video without crashing.

---

## The product loop

```
idea ──▶ story grammar ──▶ SHOW COMPILER ──▶ narration ──▶ render ──▶ QA ──▶ MP4
(you)    (offline, or        (pure, frame-      (HeadTTS,     (WebGL2 +    (device)
          optional LLM)        exact timeline)    visemes)      WebCodecs)
```

**The load-bearing idea:** language models are fuzzy; frame-accurate video is unforgiving. So story generation only ever produces *intent* — a validated `StoryPlan` of scenes, shots and dialogue drawn from closed vocabularies. A pure TypeScript **show compiler** turns that into a frame-exact `Timeline`. On a phone this matters more than on a server, because a render that must survive a discarded tab has to be restartable from an exact frame index.

---

## The constraint that shapes everything

There is **no computer** — only an Android phone. No Termux, no local server, no VPS, no self-hosted runner, no payment card, no subscriptions, no credits. `ADR-0006` records the pivot and what it invalidated.

That rules out headless Chromium, native FFmpeg, Rhubarb lip-sync, Ollama and Tailscale. What replaces them:

| Need | Solution |
|---|---|
| Render 3D | three.js + WebGL2 in a Worker on `OffscreenCanvas` |
| Encode video | **WebCodecs** `VideoEncoder` (hardware H.264) — no WASM payload |
| Mux MP4 | **`mp4-muxer`** (MIT) streaming chunks to IndexedDB |
| Narration **and** visemes | **HeadTTS** (MIT) — Kokoro ONNX in a Worker, emits phoneme timestamps + 15 Oculus visemes |
| Music & SFX | Procedural via `OfflineAudioContext` — our own waveform, so Content ID claims are impossible |
| Story | Procedural grammar (offline, default) + optional BYO-key LLM |
| Storage | IndexedDB on the device |
| Hosting | Cloudflare Pages (private repo, no card) — GitHub Pages needs a paid plan for private repos |

---

## Does a phone actually manage this?

**Yes — at 720×1280, if the renderer is resumable.** Measured arithmetic is in [08 §1](docs/08-phone-first-architecture.md#1-the-feasibility-question-answered-with-arithmetic):

| Duration | 720p realistic | 1080p realistic | Output |
|---|---|---|---|
| 15 s | 15–30 s | 35–60 s | ~6 / 12 MB |
| 30 s | 25–50 s | 1–2 min | ~11 / 23 MB |
| 60 s | 50–95 s | 2–4 min | ~23 / 45 MB |
| 90 s | **1.5–3 min** | **3.5–6 min** | ~34 / 68 MB |

Plus one-time narration synthesis (1–5 min, cached forever). These are estimates until M1 measures them — which is exactly why M1 is a **gate**, not a milestone.

---

## The six repositories, evaluated

Full inspection — licences read from the files, dependency lists read from `package.json`, maintenance read from `pushed_at` — in [09](docs/09-github-project-evaluation.md).

| Project | Licence | Verdict |
|---|---|---|
| **met4citizen/HeadTTS** | **MIT** | 🟢 **Adopt** — TTS *with* visemes and timings, in-browser. Replaces two subsystems that were impossible on a phone. |
| **walterlow/freecut** | **MIT** | 🟢 **Reference** — its dependency stack is proof ours ships in a real browser app (2.4k ★). |
| **ffmpegwasm/ffmpeg.wasm** | **MIT** | 🟡 **Escape hatch only** — WebCodecs is faster, smaller and already on the device. |
| **ekza-space/ekza-studio** | **MIT** (+ Apache-2.0 subdir, non-free fixtures) | 🟡 **Reference** — VRM/realistic-first, desktop-shaped, 2 months old. |
| **buicongnguyen/human-studio-community** | **MPL-2.0** code; assets are a four-way attribution thicket; music unlicensed | 🟥 **Reject** — `EXPORT_LICENSE.md` grants no extra commercial/redistribution rights. |
| **faridktx/MotionForge** | **NONE — no licence file** | 🟥 **Reject** — no licence means all rights reserved. Not one line is reusable. |

---

## Documentation

Current: **08**, **09**, **07**, **02**, ADR-0002/0003/0004/0006, and `third-party/policy.json`.

| Document | Status | What's in it |
|---|---|---|
| **[08 · Phone-First Architecture](docs/08-phone-first-architecture.md)** | **current** | Feasibility arithmetic, exact stack, pipeline, memory/interruption/thermal design, hosting, M1 gate |
| **[09 · GitHub Project Evaluation](docs/09-github-project-evaluation.md)** | **current** | The six repositories, inspected and verified |
| **[07 · Commercial-Use Assets](docs/07-commercial-use-assets.md)** | **current** | Publication-grade asset policy, fonts, Content ID, procedural audio |
| **[02 · Open-Source Audit](docs/02-open-source-audit.md)** | **current** | Verified licences for every dependency and service |
| **[01 · Architecture](docs/01-architecture.md)** | partial | Contracts, compiler, character system, determinism, QA — §8 etc. superseded |
| **[05 · Licence Policy](docs/05-licensing-policy.md)** | **current** | The rulebook enforced in CI |
| [03 · Roadmap](docs/03-roadmap.md) · [04 · Costs](docs/04-costs-and-limits.md) · [06 · Zero-Cost](docs/06-zero-cost-architecture.md) | superseded | Kept for the reasoning: the five-test filter, the card-status investigation, the GitHub Actions terms analysis |
| [ADR-0006](docs/adr/0006-phone-first-browser-rendering.md) | **current** | Phone-first browser rendering |
| [ADR-0001](docs/adr/0001-headless-chromium-frame-stepping.md) … [0005](docs/adr/0005-zero-cost-home-first-infrastructure.md) | historical | Superseded decisions, with the reasoning that led here |
| [`third-party/policy.json`](third-party/policy.json) | **current** | Machine-readable licence + zero-cost + platform policy |

---

## Principles

1. **No placeholders.** A stubbed feature is labelled a stub. Nothing pretends to work.
2. **Measure before building on an assumption.** M1 exists to prove the phone can render, on the phone, before any product work.
3. **Resumable over atomic.** Every render checkpoints; losing a tab costs one second of work, never the video.
4. **Closed vocabularies beat open-ended generation.** Curated locations, gestures and outfits look designed and keep the problem solvable.
5. **Licences are checked at the artefact** — and a component that needs a card or a native binary fails the build.
6. **The constraints are product requirements.** If a feature can't be built within them, it goes on the deferred list with a stated trigger — not on paid infrastructure.

---

## Decisions needed before M1

1. **Which phone?** Model, Android version, RAM, and Chrome vs Samsung Internet.
2. **Optional LLM?** Default is fully offline grammar; the alternative sends prompts to Google/Groq/OpenRouter using your own free key.
3. **720p as the default export**, with 1080p on demand?
4. **Cloudflare Pages + Access** (private URL), or simpler public hosting with a private repo?

Defaults until answered: **Chrome on your phone · offline grammar only · 720p default · Cloudflare Pages + Access.**
