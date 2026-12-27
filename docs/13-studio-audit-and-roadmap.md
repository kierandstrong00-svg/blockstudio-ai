# 13 · BLOCKSTUDIO AI — full audit and upgrade roadmap

Status: audit complete, plan decided, implementation not started.
Branch `arena/fe274760-blockstudio-ai`. M1 device gate still open (see §11).

---

## 1. Executive summary

**Verdict.** What exists is not a product, but it contains one genuinely rare asset:
a renderer whose output is a *pure function of (document, frame index)*. Almost every
browser video tool is a stateful editor wrapped around a media pipeline. BLOCKSTUDIO
is the opposite — it is a **compiler** that happens to have a UI bolted on. That is
worth more than the 3,533 lines it is currently attached to, and the entire roadmap
is designed to exploit it rather than paper over it.

**Five decisions taken here** (details in §5–§7):

1. **Adopt a document-and-compiler architecture.** Projects become versioned JSON
   documents; frames become reproducible build outputs. This is what makes
   incremental re-render, branching and cheap undo possible later. It is a refactor
   of `engine.ts` from a hard-coded scene into a data-driven scene graph.
2. **Build the timeline, compositor, document model and render scheduler ourselves.**
   Nothing suitable exists for touch-first editing; every candidate is pointer-driven,
   desktop-shaped, and would cost more to fork than to write.
3. **Adopt five external libraries, all permissively licensed**: `mp4box.js` (import
   and demux), `transformers.js`/`onnxruntime-web` (on-device speech and depth),
   `MediaPipe` (face and segmentation), `lottie-web` + `opentype.js` (motion graphics
   and caption typography). Everything else is ours.
4. **Refuse true generative text-to-video/image-to-video on device, and say so in the
   product.** Deliver "AI video" instead as (a) a deterministic narrative compiler,
   (b) 2.5D depth-driven camera moves over stills, (c) on-device transcription,
   segmentation and reframing. This is the honest version, and it ships on a phone.
5. **Introduce a capability-tier system with an honesty contract.** Features declare
   the hardware tier they need; unsupported features explain themselves instead of
   silently producing broken output. This is the single biggest UX differentiator
   available to a zero-cost, on-device product.

**Effort shape.** Roughly 7 phases, M2–M7. M2 is a refactor with a hard
behaviour-preservation gate; M3–M4 deliver the studio people will actually recognise;
M5–M7 deliver the parts competitors cannot copy without giving up their server bills.

---

## 2. What exists today, graded honestly

| Area | State | Lines | Grade |
|---|---|---|---|
| Frame engine | Deterministic, seeded, pure in frame index | 274 | **A** (keep, refactor) |
| Render worker | OffscreenCanvas + encode + resume + chunk store | 388 + 151 | **A−** |
| Muxing | Real MP4 via `mp4-muxer`, audio track, 16/16 Node tests | 145 | **A** |
| Capability probe | Codecs, worker GPU, storage, isolation | 327 + 52 | **A** (under-used) |
| Narration | HeadTTS + viseme frames + word timings | 236 | **A−** (G1 resolved: MIT code, Apache-2.0 weights) |
| Character rig | Box primitives, jaw/mouth/eyes, viseme hooks | 179 | **C+** (placeholder art) |
| Post-processing | One overlay pass, unused width/height args | 92 | **D** (stub) |
| Procedural audio | Ambient bed only | 133 | **C** |
| UI | 751-line single component, harness-shaped | 751 | **F** as product |
| Design system | 337 lines of CSS, no tokens, no components | 337 | **F** as product |
| Project model | **None.** No serialisation, no undo, no autosave | 0 | **F** |
| Timeline | **None.** Clip length is a slider | 0 | **F** |
| Media library | **None.** No import, no decode, no demux | 0 | **F** |
| Captions | **None** (viseme data only) | 0 | **F** |
| Layers/compositing | **None.** One three.js scene | 0 | **F** |
| PWA | **None.** No manifest, no service worker, not installable | 0 | **F** |
| Tests | `verify:mux` only (Node) | — | **D** |
| Accessibility | No focus management, no ARIA on custom controls | — | **F** |

Nineteen per cent of the codebase is one React component. That is the clearest
statement of the problem: everything structural is missing, and everything missing
has accumulated inside `App.tsx` as local state.

### Two findings that change the plan

**Finding A — the engine owns content it should not.** `createEngine()` calls
`buildRoom()`, constructs one character from `DEFAULT_PALETTE`, and positions a fixed
camera and lights. Nothing is parameterised. So the renderer can produce exactly one
film. Every future feature (a second character, a photo layer, a caption, a
transition) requires editing `engine.ts`. **The scene graph must become data before
any other feature is built**, or each phase compounds the debt.

**Finding B — the export path has no verified fallback.** `renderWorker.ts:187`
creates an `OffscreenCanvas` and builds a `THREE.WebGLRenderer` inside a worker. But
the capability probe reports `WebGL2 in worker: no` on desktop Chrome — the same
configuration the export path assumes. Either the probe is measuring something
narrower than the renderer needs, or the export path fails on device. M1's phone run
settles which; until it does, the worker renderer is a single point of failure with
no main-thread render + worker-encode fallback behind it. **This is the highest-risk
unknown in the codebase** and it is decided by evidence we have not yet collected.

---

## 3. Open-source landscape, licence-gated

Licence is a hard filter here, not a preference: this app is published publicly and
commercially, so NC/SA/AGPL/MPL and unlicensed code are excluded regardless of merit.

### Adopted

| Project | Licence | Stars | Role |
|---|---|---|---|
| `gpac/mp4box.js` | BSD-3 | 2,490 | Demux/repackage MP4 for import, waveform and scrub proxy |
| `huggingface/transformers.js` | Apache-2.0 | 16,534 | Whisper ASR, depth estimation, CLIP embeddings on device |
| `microsoft/onnxruntime` (`onnxruntime-web`) | MIT | — | WebGPU/WASM inference runtime behind the above |
| `google-ai-edge/mediapipe` | Apache-2.0 | 38,380 | Face landmarks, selfie segmentation, hand/pose |
| `airbnb/lottie-web` | MIT | 33,473 | Motion-graphics templates, transitions and stingers |
| `opentypejs/opentype.js` | MIT | 5,076 | Caption typography, kerning, per-glyph animation |
| `pmndrs/zustand` + `immerjs/immer` | MIT | 59,172 / 28,994 | Immutable document state with patch-based undo |
| `wavesurfer.js` | BSD-3 | 10,522 | Audio waveform rendering in the timeline |
| `chrisguttandin/web-audio-beat-detector` | MIT | 682 | Beat-synced auto-cut |
| `radix-ui/primitives` | MIT | 19,881 | Accessible primitives (dialog, slider, tabs, tooltip) |
| `emilkowalski/vaul` | MIT | 8,895 | Native-feeling bottom sheets (the mobile workhorse) |
| `pmndrs/use-gesture` | MIT | 9,637 | Pan/pinch/drag physics for the timeline |
| `motiondivision/motion` | MIT | 37,515 | Interface animation, honouring reduced-motion |
| `ThaUnknown/jassub` (+ `libass`, ISC) | MIT | 218 | Optional styled `.ass` subtitle burn-in |

Already in the project and retained: `mp4-muxer` (MIT), `idb` (ISC), `three` (MIT),
`@met4citizen/headtts` (**licence unverified — see gate G1**).

### Rejected, with the reason that matters

| Project | Licence | Why rejected |
|---|---|---|
| `remotion-dev/remotion` | NOASSERTION | Paid above a company-size threshold |
| `Vanilagy/mediabunny` | MPL-2.0 | File-level copyleft; also would replace a working muxer |
| `diffusionstudio/core` | MPL-2.0 | MPL. Popular and good, and still out |
| `x007xyz/flycut` | AGPL-3.0 | AGPL is disqualifying for distribution |
| `imgly/background-removal-js` | AGPL-3.0 | AGPL. MediaPipe segmentation covers the same ground permissively |
| `bbc/peaks.js` | LGPL-3.0 | LGPL in *bundled JS* is not worth the interpretive risk; wavesurfer is BSD |
| `greensock/GSAP` | NONE | Bespoke licence, not OSI-approved. `motion` replaces it |
| `essentia.js` | AGPL-3.0 | AGPL |
| `dequelabs/axe-core` | MPL-2.0 | Dev-only at most, never bundled |

**Correction to an earlier assumption.** `ffmpeg.wasm` was previously recorded as a
MIT fallback. The *wrapper* is MIT, but the shipped core is **`@ffmpeg/core`
`0.13.0`, licence `GPL-2.0-or-later`** — verified via the registry. Embedding it
would place the whole application under GPL obligations. It is **no longer a
fallback**, and the audit document that recommended it is wrong on this point. Our
muxing path (`mp4-muxer`, MIT) is unaffected, and this is a good outcome: it removes
a tempting 30 MB dependency.

**Gap this exposes in our tooling.** `scripts/audit-licences.mjs` inspects the
lockfile. It therefore cannot see binaries the app *fetches at runtime* — wasm cores,
ONNX weights, TTS model packs, voice packs. Adopting on-device inference makes that
the primary licence surface. The audit script must be extended to a
manifest-of-fetched-artefacts check with recorded licence and hash (§10).

### Notable, deliberately not adopted

`WebAV-Tech/WebAV` (MIT, 2,108★) is the closest existing WebCodecs editing SDK, and
is worth reading when we hit a codec edge case. It is not adopted because it is a
desktop-oriented composition API, not a renderer with reproducible output, and
adopting it would surrender the property that makes this project different.

`xzdarcy/react-timeline-editor` (MIT, 802★) was evaluated for the timeline and
rejected: DOM-per-clip, mouse-first interaction, no touch gesture model, no
virtualisation. Forking it would cost more than the ~2,500 lines of timeline we will
write.

---

## 4. The audit, area by area

Each area: what exists, what I decided, and the trade-off.

### 4.1 UI/UX redesign — replace entirely

The current screen is a diagnostic dashboard: a capability table, a render test with
a slider, a preview, a JSON report box. It is excellent at proving a point and wrong
as a product.

Decision: rebuild as a **three-surface app** with a persistent, gesture-driven editor
at its centre — **Home** (projects, recent, templates, import), **Editor** (stage on
top, tool rail, timeline at the bottom), **Studio** (narrate, caption, style, export).
Navigation is a bottom sheet stack, not tabs, so a phone never loses vertical space.
The capability panel survives as a hidden "Device" screen — the probe stays, the
dashboard goes.

Trade-off: a real design system costs 2–3 days before anything looks impressive. I
accept it, because retrofitting tokens and accessible primitives later is more
expensive than either.

### 4.2 Professional mobile-first editing — build

Non-negotiable behaviours: pinch to zoom the timeline (0.5 s to 60 s of screen
width), drag to scrub with frame-precision haptic ticks, long-press to lift a clip,
magnetic snapping with visible snap lines, ripple and roll trims, two-finger drag for
range selection, edge-drag for numeric handles. Every interaction must work
one-thumbed, in portrait, with a 44 px minimum touch target, and must never require
a hover state.

Trade-off: touch-first and desktop-first timelines have incompatible information
density. I resolve it by keeping *one* interaction model and scaling it — pointer
users get more visible tracks, not a different editor. Two editors is how products
die.

### 4.3 Advanced timeline and multi-layer editing — build

Layer types planned: video, image, text/caption, shape, Lottie graphic, character
(rigged avatar), audio (voice/music/SFX), adjustment (grade/effect), group. Blending
modes, per-layer opacity and transform, mask layers (MediaPipe segmentation or
alpha), nested sequences (a sequence is a layer source, which makes reuse and
templates possible).

Trade-off: nested sequences add compositor recursion and cache-key complexity. Worth
it: without nesting there are no reusable templates, and templates are how a phone
user gets professional output in under a minute.

### 4.4 AI video generation — reframed, honestly

True generative video (Wan2.1, LTX-Video — both Apache-2.0 and therefore
licence-fine) is **infeasible in a phone browser**: multi-gigabyte weights against a
browser memory budget of roughly 1–2 GB, minutes-to-hours per clip, thermal throttle
long before completion. Shipping it would be theatre.

What we ship instead, in ascending cost:

- **Deterministic narrative compiler.** A story IR (beats → shot list → scene graph)
  with rule-based shot selection, pacing and keyword-to-visual matching from the
  local asset library. Instant, offline, reproducible, no model. This is the
  "AI" most users actually want: *it decides the edit for me.*
- **Procedural motion** — kinetic typography, transitions, particle systems, camera
  rigs, beat-synced cutting.
- **2.5D image-to-video** — depth estimation (Depth-Anything-small via
  `transformers.js`) produces a displacement map; a WebGL vertex-displaced mesh gives
  a still photograph a real camera move with parallax and occlusion. This is the
  single most impressive "it turned my photo into a video" feature available on a
  phone, and it is deterministic and testable.
- **On-device LLM, optional and gated.** `mlc-ai/web-llm` (Apache-2.0) running a
  ~0.5B model over WebGPU can turn a paragraph into a structured shot list at a few
  tokens/second on an S24-class device. It is a *tier-C* enhancement: the deterministic
  compiler must produce a good result without it, or the feature is a lie on weaker
  hardware.

Trade-off: this reframing is less marketable than "type a prompt, get a video". It
is also the only version that works offline, costs nothing, and cannot disappoint on
the device in the user's hand.

### 4.5 Image-to-video — build (2.5D), refuse (diffusion)

See above. Layered on the same depth map: parallax, dolly, orbit, rack focus, tilt,
with edge-aware inpainting for the disocclusion holes. Plus "living photo" micro-motion
(breathing, light flicker) generated from noise fields, which reads as subtle life
rather than as a slideshow.

### 4.6 AI voice and narration studio — build on HeadTTS, gated on licence

Exists: `synthesizeNarration()` returns PCM, viseme frames and word timings. That is
already better than most browser TTS, which gives you audio and nothing else.

Planned: voice library with prosody presets, per-sentence regeneration, pacing and
pause control, emphasis marks, pronunciation dictionary, and a waveform-aware
narrator timeline. Alternatives held in reserve: `piper` (MIT) voices and
`sherpa-onnx` (Apache-2.0) if a second engine is needed.

**Gate G1 — resolved during this audit, by checking the artefacts rather than the
package metadata.**

- **Code**: `@met4citizen/headtts@2.0.0`, `license: MIT`, confirmed against the
  `LICENSE` file actually shipped in `node_modules` (Copyright © 2025 Mika Suominen).
- **Weights**: the package bundles **none**. It fetches voices at runtime from
  `huggingface.co/met4citizen/Kokoro-82M-v1.0-ONNX-HeadTTS/resolve/main/voices`. That
  model is a repack of `onnx-community/Kokoro-82M-v1.0-ONNX-timestamped`, itself a
  quantisation of `hexgrad/Kokoro-82M`, whose model card states plainly that these are
  **Apache-licensed weights**, that the model has already been deployed in commercial
  APIs, and that deployment in real use cases is welcome.
- **Verdict**: MIT code + Apache-2.0 weights. Permitted. M4 is unblocked.

Two obligations fall out of this, both cheap:

1. **Attribution is not optional.** Kokoro's training data includes CC BY audio —
   Koniwa (CC BY 3.0) and SIWIS (CC BY 4.0) — so a credits screen must name Kokoro,
   the ONNX repack, and those corpora, and retain the Apache-2.0 notice.
2. **The repack's card declares no licence tag.** Apache-2.0 permits derivative works,
   so this is a documentation gap rather than a conflict; we record the derivation
   chain here and prefer the upstream `onnx-community` artefact if it starts declaring
   a licence.

**A product consequence hides in that finding.** Because voices are pulled from
Hugging Face on first use rather than bundled, narration does **not** work offline
until that download finishes — which quietly contradicts the offline-first promise in
§5. Sizes: quantised 86–92 MB, fp16 163 MB, fp32 326 MB (never ship fp32). Decision:
ship the q8f16 variant (~86 MB), precache it with an explicit progress UI, and treat
narration as **tier B** — available offline *after* one download, stated as such in the
product rather than glossed over.

### 4.7 Lip-sync and character animation — build, and it is a moat

The rig exposes `applyViseme(open, wide)`; narration emits viseme frames. So lip-sync
here is not a machine-learning problem at all — it is a *skeletal animation* problem,
which means: frame-exact sync, zero inference cost, no model download, works offline,
identical on every device. Compare with Wav2Lip-style pipelines that need a GPU, a
model and an upload.

Planned: a proper rig (real jaw, lip corners, brows, blinks, saccades, breathing,
weight shifts), viseme co-articulation, procedural gestures keyed to speech energy,
and — ambitious but feasible — **head pose driven by MediaPipe face landmarks** so a
user's own head motion can drive the avatar.

Trade-off: procedural characters will never be photoreal. That is the point: they are
*graphics*, not a fake human, and nobody expects a rendered avatar to be uncanny.

### 4.8 Subtitles and captions — build, with on-device ASR as the tier-B path

Planned: caption layer with word-level timing, karaoke highlight, 9-point safe-area
positioning, auto line-breaking by measure (opentype.js), style presets, and import/
export of SRT/VTT/ASS.

Auto-generation runs Whisper (`whisper-base`, quantised, WebGPU via
`transformers.js`) with a worker, chunked over the audio, with VAD to skip silence. On
a device without WebGPU it degrades to "import a caption file" rather than pretending.

Trade-off: browser ASR will not match a cloud service on accented or noisy speech. We
compensate with an excellent *editing* experience — tap a word, fix it, timings stay.

### 4.9 Transitions, effects and motion graphics — build on a real compositor

Planned: a transition library implemented as GPU shader graphs (not video files),
LUT-based grading, blur/glow/grain/chromatic aberration/bloom, per-layer effect
stacks, and Lottie-based stingers. Beat detection supplies automatic cut points.

Trade-off: shader-based transitions cannot be previewed by anyone else's player, but
nothing is baked until export, which is exactly what makes re-rendering cheap.

### 4.10 Media library and asset management — build

Content-addressed store in OPFS with a metadata index in IndexedDB: hashes as
identity (so the same photo imported twice is stored once), thumbnails and proxies
generated at import, EXIF orientation respect, and semantic search via CLIP
embeddings (tier B). Import path uses `mp4box.js` + `VideoDecoder` for MP4/MOV and
`ImageDecoder` where available.

Trade-off: OPFS is not available in every context, so IndexedDB remains the fallback
and the store must abstract both. Cost: one storage interface, two implementations.

### 4.11 Project saving, autosave and recovery — build, this is the trust layer

Document is immutable JSON + a patch log. Autosave is debounced and journaled; a
crash mid-edit recovers to the last patch, not the last save. Explicit versioning in
the file, and a migration path from v1 onward. Projects export as a single
`.bsproj` (zip of `document.json` + content-hashed assets) — portable, inspectable,
diffable in git.

Trade-off: diffable JSON tempts you to store assets inline. We don't; assets stay
content-addressed, the document holds references.

### 4.12 Advanced export — build, and this is where the compiler pays off

Planned: 720p/1080p/1440p, 24/25/30/50/60 fps, bitrate ladder, hardware-encoder
preference, H.264 with VP9/AV1 alternatives by capability, audio-only export (M4A),
frame-accurate still export, and **incremental re-render**: only frames whose inputs
changed are re-encoded, with GOP reuse at the boundaries. Change one caption at
second 40 of a 90-second film and the export should take seconds, not a minute.

Trade-off: incremental export requires content-hashed cache keys per frame plus GOP
alignment discipline. It is the most complex single feature in this roadmap and the
one no consumer mobile editor has. Sequencing it late is deliberate.

### 4.13 Performance and reliability — measure, then budget

Budgets per phase, enforced in CI-adjacent checks where possible: preview ≤ 16.6 ms
per frame at 540p on the S24 FE; export ≥ 1.5× realtime for 720p30; import of a 60 s
1080p clip ≤ 10 s; cold start ≤ 2.5 s on 4G; memory ceiling 1 GB with a warning
before allocation, not after. Reliability: quota preflight before every export,
resumable renders (already present, extend to document-level), and never a silent
frame drop — a dropped frame is a hard error in the render log.

### 4.14 Mobile browser compatibility — tiering as a first-class system

Tiers from the existing probe: **A** WebCodecs + WebGPU + OPFS; **B** WebCodecs,
WASM inference; **C** MediaRecorder only. Every feature declares its tier; the UI
shows why something is unavailable, in plain language. No feature may fail at runtime
after passing the UI.

### 4.15 Accessibility and usability — treated as a build gate, not a cleanup

Non-negotiables: WCAG 2.2 AA contrast on all tokens; full keyboard operation; focus
traps in sheets and dialogs; `prefers-reduced-motion` honoured by all `motion`
animations; captions always available as a text track (not burned in by default);
timeline operable without gestures via an "edit by numbers" panel; screen-reader
labels on every custom control; 200% text zoom without clipping.

Trade-off: gesture-first and screen-reader-first pull in opposite directions. The
numeric panel is the reconciliation: the timeline is a *view* over a document that can
be edited entirely by accessible form controls.

---

## 5. What makes this different (the thesis, and what it costs)

**1. Video as a compiled artefact.** Reproducible frames → incremental re-render,
branching variants, diffable projects, bit-exact bug reports. *Cost: discipline about
purity — no `Date.now()`, no `Math.random()`, no hidden state in the engine.*

**2. On-device AI with an honesty contract.** No credits, no upload, and features that
declare their hardware needs. *Cost: some features are unavailable on weak phones, and
we must say so gracefully.*

**3. Character-native lip-sync as a moat.** Perfect sync at zero inference cost.
*Cost: we own the art direction, so the characters must look deliberate, not cheap.*

**4. The narrative compiler.** "It edits for you" without a model that cannot run.
*Cost: rule-based editing must actually be good, or it is a randomiser.*

**5. Projects are files you own.** No account, no lock-in, no cloud. *Cost: no
cross-device sync — explicitly out of scope, and stated as a feature, not a gap.*

---

## 6. Architecture v2

```
Document (immutable JSON)                     assets: content-addressed, OPFS
   │                                              │
   ├─ timeline: tracks[] → clips[] → layer refs   ├─ video  ├─ image  ├─ audio
   ├─ layers:  video|image|text|lottie|character|adjustment|group
   ├─ bindings: narration→visemes, captions→wordT(s), beats→cutT(s)
   └─ style: tokens, fonts, LUTs, transitions
                     │
              ┌──────▼───────┐   compile step (pure, cached)
              │  Scene IR    │   clip → evaluated layer graph per frame
              └──────┬───────┘
                     │
        ┌────────────▼────────────┐
        │  Frame scheduler        │  content-hash per (frame, inputs)
        │  dirty tracking + GOPs  │  → reuse, incremental export, resume
        └────────────┬────────────┘
                     │
        ┌────────────▼────────────┐        ┌──────────────────┐
        │  Compositor (GPU)       │───────▶│  VideoEncoder    │
        │  layers → canvas        │ frames │  + mp4-muxer     │
        └─────────────────────────┘        └──────────────────┘
                     ▲
        preview: same pipeline, lower res, dropped frames allowed
```

Key trade-offs, stated plainly:

- **Same pipeline for preview and export.** Preview is the export pipeline at lower
  resolution with frame-dropping permitted. Guarantees WYSIWYG; costs preview
  performance, which we buy back with proxies and a 540p working resolution.
- **Main thread vs worker.** If worker WebGL2 proves unavailable on device (Finding B),
  the compositor runs on the main thread with `OffscreenCanvas` transferred to a
  worker for encoding — the encode stays off the UI thread either way. This must be
  decided by evidence from M1, not by guesswork.
- **Three.js stays** for 3D scenes and the character; the 2D compositor is a
  separate WebGL2 path for video/text/graphics layers. Two renderers is a real cost,
  accepted because forcing video layers through three.js would be worse.

---

## 7. What we will not build, and why that is a feature

| Not building | Reason |
|---|---|
| Cloud rendering, accounts, sync | Zero cost, no servers, no accounts. Stated in-product |
| Real-time collaboration | Requires a server; CRDT without one is pointless |
| Diffusion text-to-video / image-to-video | Infeasible in a phone browser at usable quality |
| Voice cloning | Consent and safety, plus model size. Preset voices only |
| 4K/60 export on phone | Thermal and memory reality. 1080p60 is the ceiling, 1440p per capability |
| Desktop NLE parity | We are not rebuilding Premiere; we are making a phone studio |
| AI "magic" buttons that call a paid API | No credits, no keys, no exceptions |

---

## 8. Design direction

**Feel**: dark, quiet, high-contrast; one accent colour used only for state; motion
short and physical (120–220 ms, spring-eased, never decorative); type scale on a 4 px
grid; every control reachable by thumb.

**Tokens** (draft): `--bg #0b0d11`, `--surface #141821`, `--raised #1b2130`,
`--text #f2f5fa`, `--muted #9aa6b8`, `--accent #6ea8ff`, `--danger #ff5c6a`,
`--ok #35d29a`; radii 10/16/24; shadows minimal, depth by surface lightness.

**Motion vocabulary**: sheet-up (240 ms), clip-lift (scale 1.04 + shadow), snap
(60 ms), export-progress (determinate, never a spinner for long work).

**Component inventory** (first pass): Sheet, Dialog, ToolRail, StageCanvas,
TimeRuler, Track, Clip, TrimHandle, Playhead, Waveform, LayerChip, KeyframeDiamond,
Slider, Stepper, SegmentedControl, ColourWheel, TextStyleBar, ExportPanel,
DeviceScreen, Toast, EmptyState, ProgressRing.

**Screen map**: Home → (New | Template | Import) → Editor [Stage / Tools / Timeline]
→ Studio [Narrate | Captions | Style | Export] → Export progress → Result.

---

## 9. Performance and reliability budgets

| Metric | Target (S24 FE, 720p) | Measured by |
|---|---|---|
| Preview frame | ≤ 16.6 ms at 540p | rolling on-device stats |
| Export, 90 s film | ≤ 60 s | HUD timing, in report |
| Incremental export (1 caption) | ≤ 5 s | phase M7 gate |
| Import 60 s 1080p | ≤ 10 s | import timer |
| Cold start, 4G | ≤ 2.5 s | PWA metrics |
| Memory ceiling | 1 GB, preflight warning | `performance.memory` estimate |
| Dropped frames in export | 0 | hard error |

Reliability rules: quota preflight before every export; render resumes from the last
durable chunk (already implemented); document journal survives tab kill; every long
operation is cancellable and leaves no partial artefacts.

---

## 10. Testing strategy

- **Unit**: document transforms, undo/redo, patch log, snapping maths, caption
  line-breaking, time↔frame conversions (Vitest).
- **Determinism**: render frame *N* twice, hash the pixels, assert equality. Add a
  golden-hash file per scene so refactors cannot silently change output.
- **Compiler equivalence**: M2 must reproduce M1's output from the same seed —
  this is the anti-regression gate for the refactor.
- **Pipeline**: extend `verify:mux` to full export smoke tests in Node.
- **On device**: an in-app diagnostics screen producing a signed, exportable report —
  including the tiers, timings, dropped frames and worker-GL result.
- **Visual regression**: golden frames per component, compared by perceptual hash.
- **Accessibility**: keyboard-only pass, `axe-core` in dev only (MPL), contrast
  checks in CI, reduced-motion screenshots.
- **Licence**: extend `audit-licences.mjs` to a runtime-artefact manifest (wasm, ONNX,
  voice packs) with hashes, since that is now the main exposure.

---

## 11. Roadmap

Gate G0 is unchanged and precedes everything: **M1 must pass on the S24 FE.** The
audit assumes M1's findings but does not replace them.

**M2 — Foundation refactor** (the only phase allowed to touch the renderer)
Document model + patch log + undo + autosave; `engine.ts` → data-driven scene graph;
capability tiers; design tokens and component shell; PWA manifest. *Gate: M1 output
reproduced bit-exactly from the same seed; 540p preview ≥ 24 fps on device; project
round-trips through save/load; worker-GL question answered with a working fallback.*

**M3 — Timeline and compositor**
Touch timeline, multi-track, trim/snap/ripple, media import (`mp4box.js` +
`VideoDecoder`), OPFS content-addressed library, thumbnails and proxies, 2D
compositor for video/image/text layers, layer transforms. *Gate: import → arrange →
export a three-layer 30 s piece on device, with audio sync within one frame.*

**M4 — Audio and narration studio**
Voice library (G1 resolved), pacing and pauses, per-sentence regeneration, waveform
timeline, ducking, LUFS normalisation, captions with word timing, SRT/VTT import and
export. *Gate: one-tap narration plus captions in sync under 40 ms drift.*

**M5 — Motion, effects, character**
Transition library, effect stacks, LUT grading, Lottie overlay, upgraded rig with
blinks and saccades, viseme co-articulation, beat-synced cutting. *Gate: 10 transitions
and 3 effect presets at export parity with preview.*

**M6 — On-device intelligence**
Whisper captions, depth-based 2.5D moves, segmentation for background replacement and
masks, auto-reframe, CLIP semantic asset search, narrative compiler, optional WebGPU
LLM. *Gate: every AI feature degrades honestly on a tier-B device; none crashes.*

**M7 — Export, variants, polish**
Incremental re-render with GOP reuse, variant branching, `.bsproj` import/export,
frame-accurate stills, accessibility completion, performance pass against §9.
*Gate: full accessibility audit and all budgets met.*

Sequencing rationale: the refactor (M2) is unglamorous and must come first because
every later phase depends on the document; the compositor (M3) precedes audio because
narration is worthless without somewhere to put it; AI (M6) comes late because it is
the most likely to be disappointing and the least essential to a working studio.

---

## 12. Risks

| Risk | Severity | Mitigation |
|---|---|---|
| Worker WebGL2 unavailable on device (Finding B) | High | Decide in M1; main-thread compositor + worker encode fallback |
| HeadTTS licence (G1) | ~~High~~ **resolved** | MIT code + Apache-2.0 weights; attribution + ~86 MB precache to implement |
| OPFS quota on Android | Medium | Content-addressed dedupe, proxy downscaling, quota preflight |
| Whisper accuracy on accents | Medium | Editing-first UX; caption import path |
| Scope: 15 areas, one codebase | High | Phase gates; nothing in M3 starts until M2's gate passes |
| Thermal throttle during export | Medium | Chunked resume (exists); pause/resume surfaced honestly |
| Incremental render complexity | High | Deliberately last; guarded by golden hashes |

---

## 13. Immediate next actions

1. **Do not start M2 code until M1's device results are in.** Finding B makes the
   renderer's worker path unverified, and refactoring a renderer whose platform
   assumption is unproven means doing it twice.
2. While waiting: extend `audit-licences.mjs` to runtime artefacts (the gap that let
   the GPL ffmpeg core sit unnoticed), and add the Kokoro attribution screen that G1
   now requires.
3. Then begin M2 with the determinism harness first, so the refactor is provably
   behaviour-preserving before it is beautiful.

The single approval needed: **the M2 scope and the decision to refactor the renderer
before building any visible feature.** Everything downstream depends on it, and it is
the phase with the least to show and the most to gain.
