# 08 · Phone-First Architecture

**Status:** Proposed v3.0 — **supersedes** [01](01-architecture.md) §8, [03 Roadmap](03-roadmap.md) M0–M7, [04 Costs](04-costs-and-limits.md), [06 Zero-Cost Architecture](06-zero-cost-architecture.md), and ADR-0005.
**Date:** 2026-12-27 · **Hard constraint:** the only device is an **Android phone**. No desktop, no laptop, no VPS, no Termux, no local server, no self-hosted runner, £0.

Still in force: [07 Commercial-Use Assets](07-commercial-use-assets.md) (unchanged, and now more important), [02 Open-Source Audit](02-open-source-audit.md) for shared dependencies, [09 GitHub Evaluation](09-github-project-evaluation.md).

---

## 0. What this changes

The previous architecture put the renderer on a home computer. That computer does not exist. Everything upstream of the renderer — contracts, the show compiler, the determinism rules, the character-as-data design, the commercial asset policy — survives intact, because none of it assumed a host. What dies is the *deployment topology*, and with it four assumptions:

| Previous assumption | Now |
|---|---|
| Render on a home computer | **Render on the phone**, in the browser |
| Phone is a thin client | Phone is the **entire studio** |
| Narration via Kokoro on a server + Rhubarb for visemes | **HeadTTS in a Worker** — TTS *and* visemes, MIT ([09 §1](09-github-project-evaluation.md#1-met4citizenheadtts---adopt)) |
| Story via Ollama 7B locally | **Procedural story grammar**; LLM optional and remote |
| Media on local disk, served over a tailnet | **IndexedDB** on the phone; download the MP4 to the device |
| Object storage / CDN | None needed — the file is produced and kept on the device |

One thing does *not* change, and it is now the load-bearing decision: **the LLM (or grammar) emits intent; a pure compiler emits a frame-exact timeline; the renderer executes it.** On a phone this matters more, not less, because a render that must survive being interrupted and resumed has to be restartable from an exact frame index.

---

## 1. The feasibility question, answered with arithmetic

> Can an Android browser render a 90-second 3D storytelling video without crashing, overheating, or exhausting memory?

**Short answer: yes — at 720×1280, if the renderer is resumable and memory-disciplined. 1080×1920 is possible for shorter videos and fast devices. Unbounded quality is not.**

### 1.1 The work

| Duration | @30 fps | @24 fps |
|---|---|---|
| 15 s | 450 frames | 360 |
| 30 s | 900 | 720 |
| 60 s | 1,800 | 1,440 |
| 90 s | **2,700** | 2,160 |

### 1.2 The per-frame budget **[ESTIMATE — to be measured in M1]**

Mid-range 2023+ Android (Snapdragon 7-series / Exynos 1380 class), Chromium, blocky scene of ~25k triangles, 2 characters, 3-light rig, one 1024² shadow map:

| Configuration | Raster | Readback + `VideoFrame` | Total/frame |
|---|---|---|---|
| 720×1280, no post | ~15 ms | ~5 ms | **~20 ms** |
| 720×1280, bloom + grain + vignette | ~30 ms | ~7 ms | **~37 ms** |
| 1080×1920, bloom + grain + vignette | ~70 ms | ~12 ms | **~82 ms** |

Encoding is **not** the bottleneck: H.264 hardware encoding via WebCodecs runs asynchronously on the device's media block and overlaps rasterisation.

### 1.3 Extrapolated wall-clock

| Target | 15 s | 30 s | 60 s | 90 s |
|---|---|---|---|---|
| 720p30 | 9–17 s | 18–33 s | 36–67 s | **54–100 s** |
| 720p30 **with 40 % thermal throttle** | 13–24 s | 25–47 s | 50–94 s | **1.3–2.4 min** |
| 1080p30 with throttle | 30–55 s | 1–1.8 min | 2–3.7 min | **3–5.5 min** |

Add TTS (one-time, cached): ~1–2 min on WebGPU, 3–5 min on the WASM fallback for a 90 s script. Muxing: seconds.

**So: a 90-second video completes in roughly 4–7 minutes on a decent phone at 720p, and 6–11 minutes at 1080p.** That is *slower than real time but entirely usable for an async creative tool* — and dramatically better than the two-hours-plus figure the "render on a phone" intuition suggests, because blocky low-poly scenes are nearly free to rasterise compared with realistic ones.

### 1.4 The four things that could still break it

| Risk | Why | Mitigation |
|---|---|---|
| **Memory** | `VideoFrame` objects hold GPU textures; leaking them kills the tab. A 90 s 1080p file held in RAM is ~68 MB on top of scene memory. | Close every frame immediately; stream encoded chunks to IndexedDB; never hold the MP4 in memory (§10). |
| **Tab suspension** | Chrome Android stops `requestAnimationFrame` on hidden tabs, clamps timers, **freezes** a tab hidden ~5 min, and can **discard** it entirely (Memory Saver) — losing all in-memory state. | Checkpoint to IndexedDB every 30 frames; resume from the last keyframe; wake lock while rendering (§11). |
| **Thermal throttling** | 3–6 min of sustained GPU load *will* warm the phone; sustained clocks drop 20–40 %. | Chunked pacing; adaptive quality; honest, live ETA; explicit pause (§12). |
| **Codec availability** | H.264 encode is ~99.6 % available, but never guaranteed. Firefox Android has **no WebCodecs at all**. | Runtime `isConfigSupported()` negotiation with a documented fallback chain (§6). |

Everything in that table is a *known* engineering problem with a known answer. None of it is a reason not to build it. But M1 exists to measure, not to assume.

---

## 2. The stack, exactly

| Layer | Choice | Licence | Why this one |
|---|---|---|---|
| UI | **React 19 + TypeScript + Vite** | MIT / Apache-2.0 | Proven on mobile in freecut; Vite output is a static bundle |
| Styling | **Tailwind CSS + shadcn/ui (Radix)** | MIT | Mobile-first, vendored source |
| State | **Zustand + zod** | MIT | Small; zod doubles as the contract layer |
| 3D | **three.js** (pinned exact, `0.188.0`) | MIT | Direct, **not** React-Three-Fiber — the engine must run inside a Worker with no React |
| Post-FX | **pmndrs/postprocessing** | Zlib | Used sparingly; see the quality budget (§5.3) |
| Video encode | **WebCodecs `VideoEncoder`** (`avc1.*`) | native | Hardware-accelerated; no WASM, no payload |
| Audio encode | **WebCodecs `AudioEncoder`** (`mp4a.40.2`) | native | Avoids an LGPL-derived WASM AAC encoder |
| Muxing | **`mp4-muxer`** | **MIT** | Pure TS, `StreamTarget` for chunked writes, WebCodecs-native. Chosen over MediaBunny (**MPL-2.0**, libavcodec-based AAC) |
| Fallback container | **`webm-muxer`** + VP9/Opus | MIT | Only if H.264 is unavailable |
| Narration + visemes | **HeadTTS** (Kokoro ONNX) | **MIT** | TTS *with* phoneme timestamps and 15 Oculus visemes ([09](09-github-project-evaluation.md)) |
| Story | **Procedural grammar** (default) + optional BYO-key LLM | ours / n/a | No on-device LLM. See §9 |
| Music & SFX | **Procedural** via `OfflineAudioContext` | ours | Deterministic, Content-ID-proof ([07 §4](07-commercial-use-assets.md#4-procedural-audio-what-it-actually-is)) |
| Subtitles | **Canvas 2D overlay composited per frame** | n/a | No libass in a browser; fonts must be OFL/Apache ([07 §2.5](07-commercial-use-assets.md#25-fonts--the-class-everyone-forgets)) |
| Storage | **IndexedDB** via `idb` | ISC | Projects, cached audio, encoded chunks |
| Tests | **Vitest + Playwright (Chromium)** | MIT / Apache-2.0 | CI on GitHub Actions is legitimate for *testing the software* |
| Hosting | **Cloudflare Pages** (private repo) + optional **Access** | free | GitHub Pages needs a paid plan for private repos (§14) |
| FFmpeg | **`ffmpeg.wasm`, lazy, optional** | MIT | Escape hatch only — never on the happy path |

**Deliberately excluded:** React-Three-Fiber (adds a reconciler the offline renderer doesn't need and complicates Worker use), MediaBunny (MPL-2.0 + libavcodec-derived AAC), any on-device LLM, any server.

---

## 3. Pipeline

```
┌─────────────────────────────── PHONE BROWSER ───────────────────────────────┐
│                                                                             │
│  ① IDEA ────────────────────────────────────────────────────────────────┐   │
│     procedural story grammar  (offline, instant, deterministic)         │   │
│     └─ optional: BYO-key LLM (free tier) for richer prose               │   │
│                              ▼                                          │   │
│  ② StoryPlan ── zod validation ── SHOW COMPILER ──► Timeline (frames)   │   │
│     (pure, deterministic, unit-tested, no I/O)                          │   │
│                              ▼                                          │   │
│  ③ NARRATION  Worker: HeadTTS → PCM + viseme track + word timings      │   │
│     cached in IndexedDB by (text,voice,modelHash); model released       │   │
│                              ▼                                          │   │
│  ④ AUDIO      OfflineAudioContext: procedural score + SFX + ducking     │   │
│     → one AudioBuffer, −14 LUFS                                                  │
│                              ▼                                          │   │
│  ⑤ RENDER     Worker: OffscreenCanvas + WebGL2                          │   │
│     loop frame n:  engine.tick(n) → draw → subtitle overlay             │   │
│                    → new VideoFrame(canvas) → encoder.encode(frame)     │   │
│                    → chunk → muxer(StreamTarget) → IndexedDB            │   │
│                    checkpoint every 30 frames; resume from keyframe     │   │
│                              ▼                                          │   │
│  ⑥ ASSEMBLE   muxer.finalize() → Blob → download (MP4, H.264+AAC)       │   │
│     + QA report  + licence dossier                                      │   │
└─────────────────────────────────────────────────────────────────────────────┘
```

Stages ③–⑥ are **resumable and independently cached**. A discarded tab costs at most one checkpoint interval, not the whole video.

---

## 4. Rendering engine

### 4.1 Determinism on a device that throttles

The phone's clock is hostile: it varies with thermal state and background load. So the engine never reads wall time.

- `tick(frameIndex)` is a **pure function of the frame index**. Every animated value = `f(frame)`.
- Seeded PRNG only (`mulberry32(hash(sceneId, purpose))`); `Math.random` is banned by lint in `packages/engine`.
- No `requestAnimationFrame` in the render loop — rAF stops on hidden tabs. The loop is `await`-driven with encoder backpressure, so behaviour is identical whether frames paint or not.
- Fixed `pixelRatio(1)`, all textures preloaded before frame 0, `renderer.compile()` warm-up.

Consequence: a render split across three sessions, or performed after throttling, produces **the same frames** as a single uninterrupted pass.

### 4.2 Where it runs

Preferred: **a Web Worker with `OffscreenCanvas` + WebGL2**, so the main thread stays responsive and the UI can show live progress. Fallback if a device misbehaves with Worker WebGL: main-thread rendering with the same engine module (the abstraction allows either, and M1 decides which is default on the target device).

### 4.3 Resolution ladder

| Preset | Resolution | Default for | Rationale |
|---|---|---|---|
| Draft | 540×960 | Real-time preview | ~3× faster than 720p |
| **Standard** | **720×1280** | **All exports by default** | The sweet spot: YouTube-acceptable, ~2.5× cheaper than 1080p |
| High | 1080×1920 | ≤60 s, or any duration with a time warning | 2.25× the pixels of 720p |
| Custom | 360–1440 wide | — | No artificial cap |

Bitrate targets: 720p ≈ **3 Mbps**, 1080p ≈ **6 Mbps** → a 90 s export is **~34 MB** at 720p, **~68 MB** at 1080p.

### 4.4 Post-processing budget

Because rendering is offline, we can spend *time* but not *pixels*. The default stack is deliberately cheap: ACES tonemap → bloom (low sample count) → vignette → grain → LUT. **SSAO is off by default on phones** (it roughly doubles frame cost for a subtle gain at 720p). DOF is allowed only on close-ups, where the cost is amortised over few frames. Every effect has a measured cost recorded in M1's benchmark, and the UI shows the projected time before a render starts.

### 4.5 Characters

Unchanged from the previous architecture in principle, retuned for a phone: a **parametric builder** turns a `CharacterBible` into a rig + vertex-coloured boxes. Identity is a hash of the spec, so the same character is identical in every scene and every render. One shared 15-joint skeleton for all characters; four animation layers (base clip, locomotion with foot IK, additive gestures from a closed 24-action vocabulary, face). Target: **<8k triangles per character**, one material each, no textures on bodies.

---

## 5. Export path

### 5.1 Codec negotiation

```
1. VideoEncoder.isConfigSupported({ codec:'avc1.640028', 1080×1920, 30fps, 6Mbps })
       ↓ unsupported
2. avc1.42E01E (Baseline L3.0) → avc1.4D401F (Main)  → highest supported avc1 profile
       ↓ unsupported
3. vp09.00.10.08  → WebM container (VP9 + Opus)
       ↓ unsupported
4. MediaRecorder real-time capture  ← last resort: slow, stream-only, no frame control
```

Audio: `AudioEncoder` with `mp4a.40.2` (AAC-LC) → fallback `opus` (MP4 if the muxer allows, else WebM). **Never** ship an LGPL-derived AAC WASM encoder to dodge this.

Every configuration is probed **per device at runtime** — a codec that works in one phone's Chrome may fail on another's, and `isConfigSupported()` is the only honest test.

### 5.2 The muxing contract

`mp4-muxer` with a **`StreamTarget`**: encoded chunks are handed off as they arrive and appended to IndexedDB rather than accumulated in RAM. First chunk carries `decoderConfig.description` (avcC) — capture it once, it builds the sample entry. Request an explicit keyframe at each checkpoint boundary (`encode(frame, { keyFrame: true })`) so resumption always lands on a decodable boundary.

Final assembly reads the chunk list back out of IndexedDB, concatenates into a `Blob`, triggers a download. Peak memory is one chunk, not one video.

### 5.3 ffmpeg.wasm's actual role

Not needed for the happy path: WebCodecs encodes, mp4-muxer muxes, the browser's own AAC encoder handles audio. It is loaded lazily **only** for: remux repair after an interrupted finalize, or Opus→AAC conversion on a device with no AAC encoder. It requires `SharedArrayBuffer` → COOP/COEP headers, which static hosts cannot set from the repo; the workaround is a service worker header shim, which we would accept only for that optional path.

---

## 6. Narration and lip-sync without a native binary

The previous design used Rhubarb — a C++ CLI. Impossible on a phone. HeadTTS replaces it:

```
sentence ──▶ HeadTTS (Worker) ──▶ { audio: Float32Array (24 kHz),
                                    visemes: ['aa','PP',...],
                                    vtimes: [0,120,...],  (ms)
                                    vdurations: [...],
                                    phonemes: [...],
                                    words + word timings }
```

- **Audio** → `OfflineAudioContext` for resampling and mixing.
- **Visemes** → the 15 Oculus visemes map onto our 8 morph targets (`jawOpen, mouthWide, mouthRound, mouthPress, browUp, browDown, blinkL, blinkR`). Quantise to frames, then apply a 2-frame ease so mouths don't snap.
- **Word timings** → karaoke subtitles with per-word highlight, no forced-alignment model needed.

**Honest quality statement:** this is *viseme* animation driven by a real G2P front-end, which is materially better than amplitude-threshold guessing and materially worse than Rhubarb's phonetic analysis. For blocky characters at phone scale it reads correctly. It is not phoneme-perfect, and it will not be.

**Cost control:** TTS runs **once per script**, cached by hash. Re-rendering a video, changing a camera, or switching resolution must never re-synthesise speech.

---

## 7. Audio: everything generated on device

- **Score** — a rule-based composer in `packages/synth`: mood-keyed progression → bass → pads → percussion → recurring motif, rendered with `OfflineAudioContext` from first-principles oscillators and envelopes. Deterministic from a seed. Our own waveform means **no Content ID match is possible** ([07 §3](07-commercial-use-assets.md#3-content-id-the-specific-hazard-and-how-we-defeat-it)).
- **SFX** — procedural noise/FM/sweeps, seeded.
- **Mix** — dialogue + ducked music + SFX, summed and normalised to **−14 LUFS / −1 dBTP** in the same offline context. No FFmpeg filter graph; no WASM.
- **Output** — a single `AudioBuffer`, handed to `AudioEncoder` in ~1-second `AudioData` chunks. Memory stays flat regardless of duration.

---

## 8. Story generation without a large model

The phone cannot run a 7B model, and we will not pretend otherwise. Two backends behind one `StoryPlan` contract:

**A. Procedural story grammar (default, always available).**
A seeded grammar over the closed vocabularies: 12 locations × character archetypes × 5 beat structures × dialogue templates with slot-filling, constrained by the duration budget (2–3 scenes at 15 s, 10–13 at 90 s). Deterministic, instant, offline, no quota, no key. Quality target: a *coherent, formulaic* micro-story, not literature. It is honest about what it is, and it never fails at 2 a.m. with no network.

**B. Optional BYO-key LLM.**
The user pastes their own free-tier key (Gemini / Groq / OpenRouter all have card-free tiers) into a settings field; it is stored **only in IndexedDB on the device**. The browser calls the provider directly — no backend, no proxy, no key on any server we control. The same zod schema constrains the output.

Why this split is right: an LLM improves prose but is a dependency on a third party's goodwill and quota. The product must be fully functional without it. The grammar also keeps the duration budget exact, which the LLM cannot be trusted to do.

**Privacy note, stated plainly:** with option B, the user's story prompt leaves the device to a third party. That is an explicit, per-use choice surfaced in the UI, and it is the *only* network call the app ever makes other than its own asset loads.

---

## 9. Memory management — the rules that keep the tab alive

Chrome's own guidance is blunt: failing to `close()` frames can stall or kill the page. Non-negotiable:

1. **`frame.close()` immediately** after `encoder.encode()`. Never hold a `VideoFrame` across an `await`.
2. **`AudioData.close()`** likewise.
3. **Backpressure:** before encoding, wait while `encoder.encodeQueueSize > 4`.
4. **Stream, never accumulate:** encoded chunks go to IndexedDB; the muxer's target is chunked.
5. **One heavy stage at a time.** The TTS model (86–178 MB) is released before rendering starts. Never load TTS and render concurrently.
6. **Dispose per scene:** geometries, materials, textures, render targets are disposed when the timeline moves past a scene.
7. **Hard ceiling:** if `performance.memory.usedJSHeapSize` exceeds a device-derived watermark, pause, checkpoint, and tell the user — do not push on and get OOM-killed.
8. **Render in one tab, store in another?** No — single tab, resumable state. Two tabs doubles the memory for no gain.

---

## 10. Interruption and recovery

This is the single most likely cause of a "broken" first impression, so it is designed, not patched.

| Event | Browser behaviour | Our response |
|---|---|---|
| Screen dims / locks | rAF stops; timers clamp; tab may freeze after ~5 min | **Screen Wake Lock** held while rendering; on `visibilitychange → hidden`: finish current chunk, checkpoint, release lock, pause |
| User switches apps | Timers clamped to ~1/s | Same — pause cleanly; never rely on timers for correctness |
| Tab frozen (~5 min hidden) | JS paused outright, memory retained | Harmless: we already checkpointed; on return we resume from the checkpoint |
| Tab **discarded** (Memory Saver / OOM) | Full reload, all state gone | Reload reads the job from IndexedDB, shows "resume from frame 1,240 / 2,700", continues |
| Battery Saver active | Wake-lock requests may be **refused** | Detect refusal, warn: "Battery Saver may let the screen sleep — keep the app open" |
| Encoder error / context loss | `error` callback, or `webglcontextlost` | Classify, checkpoint, re-acquire context, resume from last keyframe |
| Phone restarted | — | Job persists in IndexedDB; resume offered on next open |

**Checkpoint design:** every 30 frames (= 1 s of video), persist `{ jobId, lastCompleteFrame, lastKeyframeIndex, chunks[], audioHash }`. Resume seeks to `lastKeyframeIndex` and re-encodes the ≤30 lost frames. Worst-case loss: **one second of work**.

The UI states this honestly: a progress bar with "frame 1,240 / 2,700 · ~2 min remaining", a **Pause** button, and a "Resumed after interruption" notice when it happens.

---

## 11. Thermal management

- **Pacing:** a short yield between chunks prevents the GPU queue from saturating for minutes at a stretch.
- **Adaptive quality:** if measured ms/frame degrades beyond 140 % of the session median, offer (not force) a drop to 540p, or a pause.
- **Honest ETA:** computed from the observed frame rate of *this* render, updated live — not from a table.
- **Practical guidance in the UI:** plugged in, screen on, not in a case on a duvet. A 6-minute GPU load on a phone in direct sun will throttle; saying so is better than pretending.
- **Never** silently lower quality. A user who chose 1080p gets 1080p or an explicit question.

---

## 12. Storage

- **IndexedDB** for: projects, storyboards, character bibles, cached TTS audio+visemes, encoded chunks, licence dossiers.
- **`navigator.storage.persist()`** requested up front. Without it, the origin is evictable under disk pressure — which would silently delete projects.
- **Quota:** report `navigator.storage.estimate()` in settings. Warn at 80 %.
- **Export/import:** a project is a single JSON (plus optional asset bundle). This is the real backup, because a phone *will* eventually be wiped. Auto-offer a project export after each successful render.
- **Cleanup:** cached TTS and intermediate chunks are GC'd after final assembly; finished MP4s and projects are kept until the user deletes them. **No invented retention limit.**

---

## 13. Hosting and deployment at £0 — and the phone-only workflow

**Constraint discovered:** **GitHub Pages requires a paid plan (Pro) to serve from a private repository.** On the Free plan, Pages is public-repo only. Since the application should be private, GitHub Pages alone does not satisfy the brief.

**Choice: Cloudflare Pages.** Verified free tier: unlimited sites and bandwidth, **500 builds/month**, automatic HTTPS, private GitHub repositories supported, **no card required** for Pages itself.

**Privacy, in two layers:**

1. **The URL is gated** with **Cloudflare Access** (Zero Trust Free covers up to 50 users, email one-time-PIN, no code, no backend). ⚠️ *Caveat verified from two independent reports: Cloudflare may present a payment-method prompt when enabling Zero Trust even on the free plan. If it does on our account, we fall back to layer 2 and document it rather than pretend.*
2. **There is no server, and no data on any server.** The bundle is static; every project, character and video lives only in the phone's IndexedDB. A leaked URL would expose the *software*, not the user's work. Privacy here is a property of the architecture, not of a login form.

**The developer loop, entirely from a phone:**

```
me: commit to the private repo
        │
        ├─► GitHub Actions: typecheck, tests, licence check  (legitimate: testing the software)
        │
        └─► Cloudflare Pages: builds Vite → deploys to <name>.pages.dev
                    │
                    └─► you open the URL on your phone → Add to Home Screen (PWA)
```

No terminal, no Termux, no local server, no card. The user's only recurring action is opening a URL. During development I will additionally serve the app from this sandbox so it can be reviewed on the phone before any deploy.

**PWA:** service worker caches the shell and the ~100 MB of model/asset payload after first load, so subsequent sessions work offline. `display: standalone`, portrait lock, safe-area insets for the punch-hole camera.

---

## 14. Android compatibility matrix

| Requirement | Minimum | Notes |
|---|---|---|
| Browser | **Chrome for Android 120+** or **Samsung Internet 21+** | Chromium 94+ has WebCodecs; 120+ is our support floor for stability of `VideoEncoder` on Android |
| **Firefox for Android** | ❌ **Unsupported** | No WebCodecs at all (no `VideoEncoder`, no `AudioEncoder`). Detected and explained, not silently broken |
| WebGL2 | Required | Absent → explicit error |
| `OffscreenCanvas` + WebGL in Worker | Required for the preferred path | If unavailable, fall back to main-thread rendering |
| WebGPU | **Optional** | Chrome Android 121+ on Android 12+ with Vulkan. Absent → HeadTTS WASM fallback (slower, bigger) |
| Screen Wake Lock | Chrome 84+ | Confirmed on Android |
| Web Locks (`navigator.locks`) | Optional | Held during render to discourage freezing |
| Storage | `navigator.storage.persist()` | Required to protect projects from eviction |
| Free disk | ~500 MB recommended | Model + chunks + outputs |

**Evidence base:** WebCodecs is present on Chrome Android (94+) and Samsung Internet (17+), absent on Firefox Android — corroborated by multiple 2026 sources and by `freecut`, a 2.4k-star browser editor shipping the same stack. **None of this replaces measuring on the actual device, which is what M1 does.**

---

## 15. Performance expectations, summarised

| Duration | 720p, realistic | 1080p, realistic | Output size (720p / 1080p) |
|---|---|---|---|
| 15 s | 15–30 s | 35–60 s | ~6 MB / ~12 MB |
| 30 s | 25–50 s | 1–2 min | ~11 MB / ~23 MB |
| 60 s | 50–95 s | 2–4 min | ~23 MB / ~45 MB |
| 90 s | **1.5–3 min** | **3.5–6 min** | ~34 MB / ~68 MB |

Plus one-time narration synthesis (1–5 min, cached forever) and a few seconds of muxing.

**Verdict on the brief's core question:** a 90-second 3D storytelling video on an Android browser is **achievable in single-digit minutes**, provided we render at 720p by default, stream frames to storage instead of RAM, and treat every render as resumable. The phone is not a thin client for this product; it is a slow but genuinely capable renderer.

---

## 16. Risks and limitations

| # | Risk | L | I | Mitigation |
|---|---|---|---|---|
| P1 | Tab discarded mid-render | **High** | High | 1-second checkpoints + resume ([§10](#10-interruption-and-recovery)) |
| P2 | Thermal throttling makes 90 s renders slow | **High** | Med | 720p default, pacing, adaptive offer, honest ETA |
| P3 | `VideoFrame` leak → OOM | Med | **Critical** | `close()` discipline, backpressure, heap watermark |
| P4 | H.264 encoder unavailable | Low | High | Runtime negotiation → VP9/WebM |
| P5 | WebGPU absent → TTS on WASM (178 MB, slow) | Med | Med | One-time cached synthesis; Wi-Fi warning; "captions-only" export path |
| P6 | HeadTTS model-card licence unverified from sandbox | **Med** | **Critical** | Verify on Hugging Face before M2; block merge until confirmed |
| P7 | Cloudflare Zero Trust asks for a card | Med | Low | Fall back to layer-2 privacy; document it |
| P8 | IndexedDB evicted → projects lost | Med | High | `persist()`, auto project export, explicit warning |
| P9 | Story grammar feels formulaic | **High** | Med | Optional LLM; grammar quality is a designed, testable metric ("does the beat structure hold?") |
| P10 | 720p ceiling disappoints | Med | Med | 1080p available; blocky art reads well at 720p on a 6" screen |
| P11 | Free-tier LLM quota changes | **High** | Low | Grammar is the default; LLM is a bonus |
| P12 | Procedural music sounds generic | Med | Med | Stems + motif recurrence; CC0 beds as an alternative |

---

## 17. Prototype milestone — M1 "Device Proof" (the gate)

**One page, one purpose: prove or disprove §1 on the actual phone.**

The deliverable is a URL the user opens on their Android device. It:

1. **Reports capabilities**: WebGL2, `OffscreenCanvas`-in-Worker, `VideoEncoder`/`AudioEncoder` `isConfigSupported()` for `avc1` and `mp4a.40.2`, WebGPU, `wakeLock`, `storage.estimate()`, `persist()` result, `deviceMemory`, UA.
2. **Renders a 150-frame (5 s) benchmark** at 720×1280: one procedural blocky character, one kit-bashed room, a camera push, a subtitle overlay — the real engine, not a spinning cube.
3. **Encodes and muxes to a real MP4** (H.264 + AAC) via WebCodecs + `mp4-muxer`, streamed to IndexedDB, then offers it for download.
4. **Measures and reports**: median/p95 ms/frame, encode queue depth, peak heap, and a **projected time for 15/30/60/90 s at 720p and 1080p**.
5. **Tests interruption**: a button that deliberately abandons mid-render; on return the app must resume from the checkpoint and produce a complete file.
6. **Tests narration**: synthesises one sentence with HeadTTS, plays it, and displays the viseme count and timings.

**Gate criteria — all must pass before any product work:**

| Check | Pass condition |
|---|---|
| Real MP4 produced on the phone | Plays in the phone's gallery, correct resolution and duration |
| Frame rate at 720p | ≤ 55 ms/frame median → 90 s ≤ 2.5 min |
| Frame rate at 1080p | Measured and reported (no gate — informs the default) |
| Memory | No OOM across a 300-frame run; heap stable, not climbing |
| Resume | Interrupted run completes correctly from checkpoint |
| Narration | Sentence synthesised; visemes align with audio |
| Thermal | Reported after 300 frames, with observed degradation |

**If the gate fails**, the fallback ladder is: drop to 540p → disable bloom → 24 fps → shorten the default duration → and only then revisit the whole premise. Each step is a documented product decision, not a silent quality regression.

---

## 18. Roadmap after M1

| # | Milestone | Ends with |
|---|---|---|
| M1 | **Device Proof** (above) | A measured verdict and a real MP4 from the phone |
| M2 | Engine + characters | 4 blocky characters, animated, consistent, in 3 sets |
| M3 | Narration + subtitles + score | Characters speak with synced visemes and karaoke captions |
| M4 | Story grammar + compiler | Idea → 15/30/60/90 s timeline, fully offline |
| M5 | Look development | It looks designed, not generated |
| M6 | Product surface | PWA on the home screen: idea → download, resumable |
| M7 | Hardening | Survives interruption, thermals, eviction; fails loudly |

[03 Roadmap](03-roadmap.md) M0–M7 is superseded; its acceptance-criteria discipline and Definition of Done carry over unchanged, and M0 (contracts, CI, licence guardrails) still applies as written.

---

## 19. Decisions needed

1. **Which phone?** Exact model, Android version, RAM, and whether Chrome or Samsung Internet. This sets M1's baseline.
2. **Is a third-party LLM acceptable as an optional enhancement?** Default is pure-offline grammar; the LLM would send prompts to Google/Groq/OpenRouter using your own free key.
3. **Is 720p acceptable as the default export**, with 1080p available on demand?
4. **Cloudflare Pages + Access**, or simpler-but-public hosting with the repo private?
5. **Confirm the rejections**: human-studio (asset licence thicket), MotionForge (no licence), ffmpeg.wasm (escape hatch only).

Defaults until answered: **Chrome on your phone · offline grammar only · 720p default · Cloudflare Pages + Access · rejections as documented.**
