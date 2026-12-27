# 09 · GitHub Project Evaluation

**Date:** 2026-12-27 · **Method:** every claim below comes from the GitHub REST API (`license.spdx_id`, `pushed_at`, `stargazers_count`, `size`), the actual licence files, the `package.json` dependency lists, and the READMEs — fetched and read on this date. **Nothing is inferred from a repository's name or description.**

Reproduce:
```bash
gh api repos/<owner>/<repo> --jq '.license.spdx_id, .archived, .pushed_at, .size'
gh api repos/<owner>/<repo>/contents/LICENSE --jq '.content' | base64 -d
gh api repos/<owner>/<repo>/contents/package.json --jq '.content' | base64 -d
```

---

## Summary verdicts

| Project | Licence (verified) | Verdict | One-line reason |
|---|---|---|---|
| **met4citizen/HeadTTS** | **MIT** | 🟢 **ADOPT** | Kokoro TTS with phoneme timestamps **and visemes**, in-browser. Replaces two subsystems that were unbuildable on a phone. |
| **walterlow/freecut** | **MIT** | 🟢 **ADOPT AS REFERENCE** | Not a base, but its dependency list is proof our export stack ships in a real browser app. |
| **ffmpegwasm/ffmpeg.wasm** | **MIT** | 🟡 **OPTIONAL ONLY** | Keep out of the critical path; native WebCodecs is faster and smaller. |
| **ekza-space/ekza-studio** | **MIT** (+ Apache-2.0 subdir, non-free fixtures, reserved trademark) | 🟡 **REFERENCE** | Serious browser 3D studio, but VRM/realistic-first, desktop-shaped, 2 months old. |
| **buicongnguyen/human-studio-community** | **MPL-2.0** code — but assets carry a stack of overlapping third-party terms | 🟥 **REJECT** | A licensing thicket, wrong aesthetic, six days old. |
| **faridktx/MotionForge** | **NONE — no licence file at all** | 🟥 **REJECT (legally unusable)** | No licence means all rights reserved. Cannot copy a line of it. |

---

## 1. met4citizen/HeadTTS — 🟢 adopt

**What it actually is.** "Free neural text-to-speech (Kokoro) with timestamps and visemes for lip-sync. Runs in-browser (WebGPU/WASM) or on local Node.js WebSocket/REST server."

**Verified facts**
- Licence: **MIT** (`LICENSE`, read in full: "MIT License, Copyright (c) 2025 Mika Suominen").
- 195 ★, created 2025-04-21, **pushed 2026-12-21** — actively maintained. Repo 7.9 MB. 1 open issue.
- Dependencies: `@huggingface/transformers ^4.3.2` (Apache-2.0), `ws ^8.22.0`, dev: jest. That's it — a small, auditable tree.
- Modules: `headtts.mjs` (33 KB), **`worker-tts.mjs`** (12 KB — runs in a Web Worker), `language-en-us.mjs` (25 KB G2P/dictionaries), `utils.mjs`, plus `dictionaries/` and `voices/`.
- Model: `onnx-community/met4citizen/Kokoro-82M-v1.0-ONNX-HeadTTS` (a **timestamped** Kokoro variant).

**The capability that matters**

HeadTTS returns, per utterance:

```
visemes:  ['TH','I','SS','I','SS','aa','nn','I','kk','SS','aa','PP','PP','E','RR']
vtimes:   [...start times in ms...]
vdurations: [...durations in ms...]
phonemes: [...]
```

That is the **15-viseme Oculus set with per-viseme start times and durations** — exactly the data Rhubarb Lip Sync produced in the previous architecture, but generated in the browser with no native binary. HeadTTS also emits word-level timestamps, which drives the karaoke subtitles.

**Performance, as documented**
- WebGPU, `fp32` or `q8f16`: **≈ 5× real-time** in Chrome (desktop; author's measurement).
- WASM fallback: "**much slower**" in the author's words.
- Model sizes: `q8f16` for WebGPU = **86 MB**; `uint8` for WASM = **178 MB**; `fp32` = 326 MB. Plus a ~2.8 MB dictionary.

**Why this is the single most important find**

The previous architecture needed TTS *and* Rhubarb *and* a native FFmpeg mix. On a phone with no termux and no server, all three were dead ends. HeadTTS collapses TTS + lip-sync timing into one MIT package that runs in a Worker. Without it, the phone-only plan would have had to drop narration — a core requirement.

**Caveats, stated plainly**
1. The **model card licence on Hugging Face is not verifiable from this sandbox** (huggingface.co is not reachable here). Kokoro-82M itself is Apache-2.0; the timestamped derivative must be confirmed before shipping. Tracked as a pre-M2 gate.
2. On a phone, expect **well below** the desktop 5× figure. Plan for 1–2× real-time on WebGPU and 0.3–0.5× on WASM. TTS is therefore a *separate, cached, one-time* step — never in the render loop.
3. 86–178 MB download. Must be a deliberate, user-confirmed, Wi-Fi-preferred action, cached in IndexedDB afterwards.

**How we use it:** `packages/tts` wraps HeadTTS as a Worker. Input: sentence text + voice id. Output: PCM audio + viseme track + word timings. Cached per (text, voice, model) hash. The model is loaded, used, and **released before rendering begins** (§11 memory rules).

---

## 2. walterlow/freecut — 🟢 adopt as reference

**What it is.** "FreeCut is a professional-grade video editor that runs entirely in your browser."

**Verified facts**
- Licence: **MIT** (`LICENSE`, 1,064 bytes).
- **2,428 ★**, created 2025-11-16, **pushed 2026-10-29**, 17 open issues, 31 MB. Homepage freecut.net. Genuinely active and popular.

**Why it matters — and why it is not the base**

It is a *video editor*, not a generator: its input is existing footage. The brief explicitly says "not a basic video editor", so it is the wrong product shape. But its `package.json` is the most useful artifact in this whole list:

```
mediabunny 1.54.0            @mediabunny/aac-encoder 1.54.0
@mediabunny/mp3-encoder      @mediabunny/prores  @mediabunny/ac3
kokoro-js 1.2.1              onnxruntime-web 1.26.0
@huggingface/transformers 4.1.0    idb 8.0.3    fflate    gifuct-js
react 19.2.5    zustand 5.0.12    zod 4.3.6    @tanstack/react-router
```

That is **third-party evidence that our entire intended stack ships in a real browser app with 2.4k stars**: WebCodecs-based MP4 export (mediabunny), Kokoro TTS in-browser, ONNX Runtime Web, IndexedDB via `idb`, React 19. Someone else has already carried this load on real users' machines.

**What we take:** architectural patterns for the export worker and IndexedDB chunk store, and confidence in the dependency choices. MIT means module reuse is legally available if a specific piece is worth lifting — with attribution.

**What we do *not* take:** `mediabunny`. It is **MPL-2.0** (not MIT like its predecessor `mp4-muxer`), and `@mediabunny/aac-encoder` is described as "**based on libavcodec**" — an LGPL/GPL ancestry we do not want in a shipped bundle when the browser's own AAC encoder is available for free via WebCodecs. We use **`mp4-muxer` (MIT)** + native `AudioEncoder`.

---

## 3. ffmpegwasm/ffmpeg.wasm — 🟡 optional only

**Verified:** MIT, 18,125 ★, pushed 2026-12-23, healthy and well-maintained.

**Why it is not the core export path**

| Issue | Consequence |
|---|---|
| ~30 MB WASM payload | On top of an 86 MB TTS model, on a phone, over mobile data |
| Multithreaded build needs `SharedArrayBuffer` → **COOP/COEP headers** | Cloudflare Pages and GitHub Pages cannot set custom headers from a static repo; you need a service-worker header hack (`coi-serviceworker`) |
| 3–10× slower than native FFmpeg | On a phone, minutes of extra CPU for work the device does in hardware |
| Duplicates what WebCodecs already does | H.264 encode and AAC encode are **native** and hardware-accelerated via `VideoEncoder`/`AudioEncoder` |

**Verdict:** keep it, load it lazily, use it **only** for jobs WebCodecs genuinely cannot do — e.g. remux repair, or converting Opus→AAC on a device whose AAC encoder is missing. It must never be on the happy path, and the app must work fully without ever fetching it. This satisfies the brief's "FFmpeg.wasm only where necessary".

---

## 4. ekza-space/ekza-studio — 🟡 reference

**Verified:** **MIT** (`LICENSE` read; it explicitly scopes itself: source is MIT "unless a file or directory says otherwise"; `packages/anim-core/src/curve/animx/` is an **Apache-2.0** TypeScript port of Autodesk AnimX with notices; **`fixtures/` are NOT covered** — each under CC0 1.0 or the VRM Public License 1.0; the "Ekza" name and logo are reserved by `TRADEMARKS.md`). 10 ★, created 2026-10-18, 3 open issues, 35 MB.

**What it is:** "open-source 3D modeling, rigging and character animation in the browser (three.js + React Three Fiber, **VRM/VRMA-first**)". Substantial: a 51 KB `ARCHITECTURE.md`, an 18 KB `TODO.md`, REUSE-compliant, biome/oxlint tooling, turbo monorepo.

**Why not a dependency**
- **Wrong aesthetic:** VRM/VRMA-first means realistic/anime humanoid avatars, the opposite of blocky.
- **Wrong shape:** it is an authoring studio (model, rig, animate), not a deterministic batch renderer.
- **Immature for our purposes:** two months old, 10 stars, active TODO list.
- **Licence is fine but mixed** — adopting it means tracking a MIT/Apache-2.0/CC0/VRM split inside our tree for no real gain.

**What we might take:** its `anim-core` curve/easing code (Apache-2.0) *if* our own interpolation proves insufficient. Evaluate at M2, do not assume.

---

## 5. buicongnguyen/human-studio-community — 🟥 reject

This one looks ideal on the surface — "Open-source 3D character editor for **desktop and mobile browsers**… export GLB or VRM 1.0. Built with Three.js." It is precisely the kind of project that gets adopted and then poisons a monetised video pipeline. Read the licence files:

**Verified:** code **MPL-2.0** (16,725-byte `LICENSE`), 5 ★, created **2026-12-21 — six days old**, 163 MB, pushed 2026-12-26.

| Asset class | Terms (from `ASSET_LICENSE.md`) |
|---|---|
| Body/head meshes | MakeHuman system assets, **CC0** ✅ |
| "Natural face" morphs, teeth | **GNM Head v4, © 2026 Google LLC, Apache-2.0** — credit **must** be carried in the export |
| Some garments | **CC-BY** — "**If you share something that shows a CC-BY garment, name its author**" |
| Motion files | Ohio State adaptations require **CC BY 3.0 attribution** |
| Music | **Explicitly not licensed.** `MUSIC_LICENSE.md`: "No additional permission to republish, sell or distribute recordings containing this music is granted here." |
| Children presets | Additional use restrictions ("Do not use them… in sexual, violent or degrading content") |

And `EXPORT_LICENSE.md` is the killer:

> "Exporting a file does not transfer copyright… **This notice grants no additional commercial or redistribution rights to original Studio assets.**"

**Verdict: reject.** Three independent reasons:
1. **Licence surface.** An export can carry CC0 + Apache-2.0 + CC-BY + CC-BY 3.0 obligations simultaneously, with per-asset attribution lists, on a project whose stated position is that exports inherit no extra rights. For videos published on YouTube, that is an audit burden on every single render — and the generated attribution system we designed cannot reliably derive those credits from a binary GLB.
2. **Wrong aesthetic.** MakeHuman-derived realistic humans with a 112-joint skeleton. We need blocky, 11–15-joint characters. None of the mesh work transfers.
3. **Six days old, 5 stars.** No track record, no API stability.

Its *procedural* approach — generating characters from parameters rather than shipping finished models — is the same insight as ours, and worth noting as validation. But we build our own.

---

## 6. faridktx/MotionForge — 🟥 reject (no licence)

**Verified:** `license.spdx_id` → **`NONE`**. There is no `LICENSE` file in the repository root. 0 ★, created 2026-02-09, **pushed 2026-02-14** (five days of activity, then abandoned), 475 KB, 0 open issues. Code: TypeScript monorepo (`apps/`, `packages/`, `integrations/`), pnpm, React + Three.js + Vite, "Runtime target: Node.js >=20".

Its README claims real capability: scene layout, keyframing, model import, undo/redo, **"Export animations to MP4/GIF, with PNG-sequence fallback"**, live demo on GitHub Pages. The README also points at `github.com/faridabbasov/MotionForge`, suggesting an account rename.

**Verdict: legally unusable.** Under the Berne Convention, absence of a licence means **all rights reserved** — we may not copy, adapt, or reuse any part of it, and "it's on GitHub" grants nothing beyond viewing and forking within GitHub's own ToS. Combined with abandonment and zero traction, there is nothing here worth the risk.

**What it does contribute:** a data point that "Three.js scene graph + multi-lane keyframe timeline + in-browser MP4 export" is a tractable browser project for a single developer. That is architectural encouragement, not code.

---

## Consolidated decision

```
Adopt:      HeadTTS (MIT)                              ← TTS + visemes
Reference:  freecut (MIT)                              ← proven dependency stack
Optional:   ffmpeg.wasm (MIT)                          ← escape hatch only
Decline:    ekza-studio, human-studio-community, MotionForge
```

Net effect on the build: **HeadTTS removes two subsystems** (text-to-speech engine, lip-sync aligner) that the phone-only constraint would otherwise have made impossible. That is the difference between "narration is out of scope" and "narration works".
