# Open-Source Audit & Reuse Plan

**Date:** 2026-12-27 · **Method:** licence read from GitHub REST API (`license.spdx_id`) for every repository, and — where detection was `NONE`/`NOASSERTION` — the actual `LICENSE` file was fetched and read. Package versions from the npm registry. **Nothing in this table is from memory.**

Reproduce any row with:
```bash
gh api repos/<owner>/<repo> --jq '.license.spdx_id, .archived'
gh api repos/<owner>/<repo>/contents/LICENSE --jq '.content' | base64 -d | head -20
curl -s https://registry.npmjs.org/<pkg>/latest | jq -r '.version, .license'
```

**Verdict key:** ✅ **Adopt** (permissive, used as a dependency) · 🟡 **Evaluate** (real candidate, not in v1 critical path) · 🟥 **Reject** (licence or fitness blocks it)

---

## 1. Adopt — core stack

### 3D rendering & scene

| Project | Licence | Verdict | How we use it |
|---|---|---|---|
| [three.js](https://github.com/mrdoob/three.js) `0.188.0` | **MIT** | ✅ | The renderer. Pinned exactly, never `^`. |
| [@react-three/fiber](https://github.com/pmndrs/react-three-fiber) `9.8.2` | **MIT** | ✅ | React binding **in `apps/web` only** — never inside `packages/engine`. |
| [@react-three/drei](https://github.com/pmndrs/drei) `10.7.9` | **MIT** | ✅ | Helpers (OrbitControls, useGLTF, Environment). Tree-shaken. |
| [pmndrs/postprocessing](https://github.com/pmndrs/postprocessing) `3200★` | **Zlib** | ✅ | Post FX stack. Zlib is permissive and GPL-compatible. |
| [glTF-Transform](https://github.com/donmccurdy/glTF-Transform) | **MIT** | ✅ | Build-time GLB optimisation: Draco, KTX2, welding, dedupe. |
| [meshoptimizer](https://github.com/zeux/meshoptimizer) | **MIT** | ✅ | Decimation / LOD for props, via glTF-Transform. |
| [troika-three-text](https://github.com/protectwise/troika) | **MIT** | 🟡 | SDF text *if* we need in-scene signage. Subtitles are libass, not this. |
| [three-stdlib](https://github.com/pmndrs/three-stdlib) `2.36.1` | **MIT** | 🟡 | Only if drei pulls something missing. |

### Render pipeline & encoding

| Project | Licence | Verdict | Notes |
|---|---|---|---|
| [Playwright](https://github.com/microsoft/playwright) | **Apache-2.0** | ✅ | Drives headless Chromium for frame capture. Preferred over Puppeteer for its stability and `page.evaluate` ergonomics. |
| [Puppeteer](https://github.com/puppeteer/puppeteer) | **Apache-2.0** | 🟡 | Equivalent alternative; no reason to use both. |
| [FFmpeg](https://github.com/FFmpeg/FFmpeg) | **LGPL-2.1+** core, **GPL-2.0+** with `--enable-gpl` | ✅ | Invoked as a **separate process**. See §6 for the exact obligation. |
| [x264](https://github.com/mirror/x264) | **GPL-2.0** | ✅ *(inside ffmpeg)* | H.264 encoder. Only relevant if we distribute a GPL ffmpeg build — see §6. |
| [libass](https://github.com/libass/libass) | **ISC** | ✅ | Burns ASS subtitles via ffmpeg `-vf ass=`. |

### Speech, language, lip-sync

| Project | Licence | Verdict | Notes |
|---|---|---|---|
| [kokoro-js](https://www.npmjs.com/package/kokoro-js) `1.2.1` | **Apache-2.0** | ✅ | Primary TTS. 82M params, ONNX, CPU, no API key, no per-word cost. |
| [Kokoro-82M](https://github.com/hexgrad/kokoro) weights | **Apache-2.0** | ✅ | Model card Apache-2.0. **Per-voice provenance must be checked individually** before shipping a voice pack (§6.3). |
| [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) | **Apache-2.0** | ✅ | Fallback TTS runtime (Piper-compatible VITS models) + VAD. Chosen over Piper's own runtime precisely to avoid GPL (§3). |
| [onnxruntime](https://github.com/microsoft/onnxruntime) | **MIT** | ✅ | Inference runtime under kokoro-js / sherpa. |
| [faster-whisper](https://github.com/SYSTRAN/faster-whisper) | **MIT** | ✅ | Word-level timestamps for subtitle timing, per sentence chunk. |
| [whisper](https://github.com/openai/whisper) weights | **MIT** | ✅ | Underlying model; MIT weights are unusually permissive for ASR. |
| [whisper.cpp](https://github.com/ggml-org/whisper.cpp) | **MIT** | 🟡 | Drop-in if we want to drop the Python dependency entirely. |
| [Rhubarb Lip Sync](https://github.com/DanielSWolf/rhubarb-lip-sync) | **MIT** | ✅ | Viseme extraction (Preston-Blair A–H @ 30 fps). Licence **explicitly states the generated lip-sync data is yours**, and that all bundled third-party deps are MIT/BSD-like. Best licence-to-quality ratio in the whole stack. |

### LLM

| Project | Licence | Verdict | Notes |
|---|---|---|---|
| [Ollama](https://github.com/Ollama/ollama) | **MIT** | ✅ | Default story backend. Local, free, structured-output support. |
| [llama.cpp](https://github.com/ggml-org/llama.cpp) | **MIT** | ✅ | Underlying inference engine. |
| Qwen2.5 / Qwen3 **weights** | **Apache-2.0** (Hugging Face model cards) | ✅ | The model repos carry **no licence file** (`gh api` → `NONE`), so the licence lives on the weights' model card. Use the weights; do not vendor the repo's code. |
| [Outlines](https://github.com/dottxt-ai/outlines) | **Apache-2.0** | 🟡 | Constrained decoding. Ollama's native schema support likely makes this unnecessary. |
| [Instructor](https://github.com/567-labs/instructor) | **MIT** | 🟡 | Structured-output validation, if we move to a hosted provider. |
| [Vercel AI SDK](https://github.com/vercel/ai) | **Apache-2.0** (LICENSE file read; SPDX detection returned `NOASSERTION`) | 🟡 | Only if we need multi-provider abstraction. Adds weight for a one-provider default. |

### Backend & infrastructure

| Project | Licence | Verdict | Notes |
|---|---|---|---|
| [Fastify](https://github.com/fastify/fastify) `5.12.10` | **MIT** | ✅ | API server. |
| [Drizzle ORM](https://github.com/drizzle-team/drizzle-orm) `0.45.4` | **Apache-2.0** | ✅ | Schema + migrations, typed queries. |
| [pg-boss](https://github.com/timgit/pg-boss) `12.43.0` | **MIT** | ✅ | Queue on Postgres — removes Redis from the stack entirely. |
| [BullMQ](https://github.com/taskforcesh/bullmq) | **MIT** | 🟡 | Better queue, but requires Redis. One more service to run, back up and pay for. |
| [Better Auth](https://github.com/better-auth/better-auth) | **MIT** | ✅ | Email OTP + allowlist, self-hosted, no vendor. |
| [NextAuth](https://github.com/nextauthjs/next-auth) | **ISC** | 🟡 | Fine, but coupled to Next.js conventions we don't need. |
| [Supabase](https://github.com/supabase/supabase) | **Apache-2.0** | 🟡 | Use their *hosted Postgres + R2-alternative* if convenient; the self-host stack is far more than we need. |

### Frontend

| Project | Licence | Verdict |
|---|---|---|
| [React](https://github.com/facebook/react) | **MIT** | ✅ |
| [Vite](https://github.com/vitejs/vite) | **MIT** | ✅ |
| [Tailwind CSS](https://github.com/tailwindlabs/tailwindcss) | **MIT** | ✅ |
| [shadcn/ui](https://github.com/shadcn-ui/ui) + [Radix Primitives](https://github.com/radix-ui/primitives) | **MIT** | ✅ (source copied into our repo by design — MIT permits it; attribution kept) |
| [Zustand](https://github.com/pmndrs/zustand) | **MIT** | ✅ |
| [TanStack Query](https://github.com/TanStack/query) | **MIT** | ✅ |
| [Zod](https://github.com/colinhacks/zod) | **MIT** | ✅ — the contract layer (§6 of the architecture) |
| [maath](https://github.com/pmndrs/maath) | **MIT** | 🟡 |

### QA & measurement

| Project | Licence | Verdict | Notes |
|---|---|---|---|
| ffmpeg `ffprobe` / `ebur128` / `blackdetect` / `freezedetect` / `ssim` / `psnr` / `signalstats` | as FFmpeg | ✅ | **Most of the QA engine is ffmpeg filters we already ship.** No new dependency. |
| [VMAF](https://github.com/Netflix/vmaf) | **BSD-2-Clause-Patent** | 🟡 | Perceptual quality score. Permissive + patent grant, but heavy and arguably unnecessary when we have no reference encode. |
| [open_clip](https://github.com/mlfoundations/open_clip) | **MIT** (LICENSE read) | 🟡 | Only if we later want prompt-adherence scoring. |
| [PerceptualSimilarity (LPIPS)](https://github.com/richzhang/PerceptualSimilarity) | **BSD-2-Clause** | 🟡 | Better character-drift metric than pHash, but drags in PyTorch. Start with ffmpeg `ssim` + pHash. |

### Services and infrastructure — card status matters as much as licence

Not repositories, but they belong in the audit because a service that demands a card is as disqualifying as an AGPL dependency ([06 §1](06-zero-cost-architecture.md#1-the-five-tests-a-component-must-pass)).

| Service | Licence / terms | Card to start? | Verdict |
|---|---|---|---|
| **Tailscale** (private mesh access) | Proprietary service, free personal plan, WireGuard clients are open source (BSD-3) | **No** | ✅ Default access method — no public ingress at all |
| **Cloudflare Tunnel** (`cloudflared`) | `cloudflared` **Apache-2.0**; service free | **No** | ✅ Optional public HTTPS path |
| **Cloudflare Pages / Workers / D1** | Free tiers | **No** [VERIFIED] | ✅ Optional control plane (Shape Z2) |
| **Cloudflare R2** | Free tier 10 GB, zero egress | **Yes — card or PayPal required even for the free tier** [VERIFIED] | 🟥 Fails the card test; replaced by local disk |
| **Google Cloud Run** | Free vCPU-seconds | **Yes — billing account** | 🟥 |
| **Oracle Cloud Always Free** | 4 ARM cores free | **Yes — card for identity verification** | 🟥 |
| **Fly.io / Render / Railway** | No meaningful CPU-batch free tier | Yes | 🟥 |
| **YouTube Data API v3** | Free quota, 100 uploads/day [VERIFIED] | **No** | ✅ Publishing + permanent hosting |
| **GitHub Actions (hosted runners)** | Free allowance | No | 🟡 **Tests only** — content rendering is outside the terms ([06 §3](06-zero-cost-architecture.md#3-github-actions-the-honest-verdict)) |
| **GitHub Actions (self-hosted runner)** | Unmetered on your own hardware | No | ✅ Optional render provider; watch the postponed platform fee |

---

## 2. Evaluate — plausible, not in the v1 path

| Project | Licence | Why it's interesting | Why not v1 |
|---|---|---|---|
| [Revideo](https://github.com/redotvideo/revideo) | **MIT** | A real programmatic-video renderer: headless browser + deterministic frame stepping + ffmpeg. Architecturally the closest thing to what we're building. | Its scene model is Motion Canvas (2D DOM/canvas) with its own generator-based timing. Our timeline is frame-indexed and 3D. Wiring our engine into their `useScene` would fight both systems. **We adopt the pattern, not the code** — if we ever do copy code, MIT requires attribution (see [05](05-licensing-policy.md)). |
| [Motion Canvas](https://github.com/motion-canvas/motion-canvas) | **MIT** | Excellent 2D animation engine; could power kinetic-typography intros. | Would mean a second renderer and a second timing model. libass covers our subtitle needs. |
| [Theatre.js](https://github.com/theatre-js/theatre) | **Apache-2.0** | A proper keyframe editor with a runtime — the natural fit for a future "manually tweak the camera" UI. | v1 generates keyframes in the compiler. Adding an editor runtime before we have shot quality would be upside-down. Revisit at M6. |
| [Editly](https://github.com/mifi/editly) | **MIT** | Declarative video-clip assembly on ffmpeg. | Designed for clip/layer composition, not frame-accurate 3D. Our ffmpeg layer is ~300 lines and fully under our control. |
| [ffmpeg.wasm](https://github.com/ffmpegwasm/ffmpeg.wasm) | **MIT** | Client-side trim/thumbs without a round trip. | Too slow for our encode; possible later for a "download a 5-second teaser" feature. |
| [Chatterbox](https://github.com/resemble-ai/chatterbox) / [Zonos](https://github.com/Zyphra/Zonos) | **MIT** / **Apache-2.0** | Newer, more expressive TTS with emotion control. Both permissive — worth benchmarking against Kokoro at M2. | Larger, heavier, Torch-based. Kokoro wins on CPU cost today. |
| [whisper.cpp](https://github.com/ggml-org/whisper.cpp) | **MIT** | Removes Python from the stack. | faster-whisper is faster to integrate. Revisit if Python becomes a burden. |
| [VMAF](https://github.com/Netflix/vmaf) | **BSD-2-Clause-Patent** | Industry-standard quality metric. | No reference encode to compare against in our pipeline. |

---

## 3. Rejected — and exactly why

This section is the audit's real value. Each of these is something a reasonable team would otherwise reach for.

| Project | Licence | Why rejected |
|---|---|---|
| **[Remotion](https://github.com/remotion-dev/remotion)** | **Custom two-tier** (`NOASSERTION`; npm `"SEE LICENSE IN LICENSE.md"`) | Not open source. Free for individuals, non-profits and companies **≤ 3 employees**; a paid Company Licence is required above that. Also forbids repackaging it as your own product. Reading the actual licence: **we would currently be eligible for the free tier**, so this is a *business-model* rejection, not a legal one. We reject it because (a) a licence whose cost changes when the studio hires its 4th person is a trap in a "production-quality" product, (b) it renders React/2D, and our pipeline is frame-indexed WebGL. |
| **[Ultralytics YOLO](https://github.com/ultralytics/ultralytics)** | **AGPL-3.0** | The classic AGPL trap: AGPL's network clause would require publishing our entire service's source to anyone using it over a network. Would be tempting for "detect the character in the frame" QA. **Use ffmpeg `ssim`/pHash crops instead.** |
| **[Piper runtime](https://github.com/OHF-Voice/piper1-gpl)** | **GPL-3.0** | The project moved from MIT (`rhasspy/piper`, now archived) to GPL-3.0. Shipping a GPL binary inside our container creates a distribution obligation on the image. Same voices work under **sherpa-onnx (Apache-2.0)** — so we take the permissive runtime and drop the GPL one. |
| **[Coqui XTTS-v2](https://github.com/coqui-ai/TTS)** weights | Code **MPL-2.0**, weights **Coqui Public Model License** | The CPML is **non-commercial**. Beautiful voice cloning; unusable for a product. The MPL code alone doesn't help — the weights are the value. |
| **[Audiocraft / MusicGen](https://github.com/facebookresearch/audiocraft)** weights | Code **MIT**, weights **CC-BY-NC 4.0** | Non-commercial weights. This is why we do procedural SFX + a licensed music bed library instead of "AI music". |
| **Stable Audio / Riffusion / Fish-Speech** | Custom / CC-BY-NC / CC-BY-NC-SA | Same weights problem. Not a code problem — the *artefact* is restricted. |
| **Wav2Lip / SadTalker / video lip reconstruction** | Research/non-commercial | Two independent reasons: licence, and it is the wrong tool. Photoreal lip reconstruction on blocky characters is uncanny and unnecessary. Rhubarb visemes are better *and* MIT. |
| **[aeneas](https://github.com/readbeyond/aeneas)** forced aligner | **AGPL-3.0** | Would be a natural forced-alignment choice. Network-copyleft. We use faster-whisper (MIT) with per-sentence chunking instead, which avoids the need for a dedicated aligner. |
| **espeak-ng** | **GPL-3.0** | Only as an external subprocess would it be tolerable; we don't need it (Kokoro/sherpa cover TTS). |
| **[Llama 3.x](https://github.com/meta-llama/llama-models)** weights | **Llama Community Licence** (`NOASSERTION`) | Not OSI-approved: extra acceptable-use terms, 700M-MAU clause, naming requirements. Avoidable friction — Qwen's Apache-2.0 weights are equivalent in quality at our sizes. |
| **Mixamo** characters/animations | Adobe terms, account-bound | Free to use but **not redistributable as assets** and tied to Adobe's terms. Since our characters are procedural (§7.2 of the architecture), we don't need it. |
| **Roblox R6/R15 meshes, "Bacon Hair", Roblox CDN assets** | Proprietary | Never. See [ADR-0002](adr/0002-original-blocky-ip.md). |
| **[glTF Sample Assets](https://github.com/KhronosGroup/glTF-Sample-Assets)** | Per-asset (`NONE` at repo level) | Mixed individual licences; great for testing, not for shipping. Test fixtures only, never in a render. |
| **[headless-gl](https://github.com/stackgl/headless-gl)** | No licence file detected (`NONE`) | Two problems: **no detectable licence** (legally unusable until clarified) and effectively unmaintained, with weak WebGL2 parity. This is why the render pipeline uses Chromium. |
| **Detectron2 / MediaPipe** | Apache-2.0 | Permissive, but we have no detection task. Listed to show they were considered and correctly skipped. |

---

## 4. Asset licences (the half of licensing that bites later)

**Raised to commercial-use standard on 2026-12-27** because videos are published publicly on YouTube and may be monetised. Every asset must be usable in a monetised public video, permanently. CC0 is the target; CC-BY only where unavoidable and only with generated attribution; NC and SA are banned. Full policy: [07 Commercial-Use Asset Policy](07-commercial-use-assets.md).

Code licences are the easy half. The audio and 3D assets are where a project quietly becomes unsellable.

| Source | Licence | Terms that matter | Verdict |
|---|---|---|---|
| **Kenney** (kenney.nl) | **CC0** | Public domain dedication; no attribution required. | ✅ Primary prop/UI/audio source |
| **Quaternius** | **CC0** | Explicit CC0 on model packs. | ✅ Characters-adjacent props, foliage |
| **KayKit** (Kay Lousberg) | **CC0** | CC0 on the adventure/dungeon kits. | ✅ Modular environment kits |
| **Poly Haven** | **CC0** | HDRIs, PBR textures, some models. | ✅ Lighting & surface detail |
| **Our own procedural synthesis** | **Proprietary to us** | Nothing to license, nothing to attribute, and — critically — a waveform no Content ID database can match. | ✅ **Primary source of music and SFX** ([07 §4](07-commercial-use-assets.md#4-procedural-audio-what-it-actually-is)) |
| **Freesound** | Per-item: **CC0 / CC-BY / CC-BY-NC** | **CC0 filter only.** NC is banned outright; CC-BY is actively discouraged for audio because attribution does not prevent a Content ID claim. | 🟡 CC0 items with stored licence snapshots |
| **Incompetech** (Kevin MacLeod) | **CC-BY 4.0** | Commercially usable **with** attribution — but a CC-BY track can still be claimed by a distributor, diverting revenue on a monetised video. | 🟥 for music; not worth the claim risk |
| **Google Fonts** (Inter, Rubik, etc.) | **SIL OFL 1.1 / Apache-2.0** | Embedding in a rendered video is output, not redistribution — permitted. | ✅ The only font source we ship |
| **OS-bundled / "free for personal use" fonts** | Proprietary / non-commercial | Not licensed for embedding in monetised video. | 🟥 |
| **Mixamo** | Adobe terms | No asset redistribution. | 🟥 |
| **Sketchfab** | Per-model (mostly CC-BY) | Per-model attribution; many "free" models are NC or unlicensed. | 🟡 case-by-case, CC0 only by default |
| **Roblox** | Proprietary | No use outside the platform. | 🟥 |

**Rule enforced in code:** `packages/assets/manifest.ts` requires every asset entry to carry `{ source, licence, attribution?, retrieved }`. The build **fails** if any asset in a shipped set lacks a licence entry, and generates `third-party/ATTRIBUTIONS.md` from the manifest. Attribution is generated, never hand-maintained — hand-maintained attribution files are always wrong within a month.

---

## 5. What we are *not* reinventing (and what we are)

Honest ledger, because the brief asked us not to reinvent:

**Reusing wholesale:** rendering (three.js), post FX (pmndrs), GLB optimisation (glTF-Transform), headless browser automation (Playwright), encode/mux/subtitles (FFmpeg + libass), TTS (Kokoro/sherpa), ASR timing (faster-whisper), visemes (Rhubarb), LLM serving (Ollama), HTTP (Fastify), ORM (Drizzle), queueing (pg-boss), auth (Better Auth), UI primitives (Radix/shadcn), validation (Zod).

**Building in-house, because nothing suitable exists:**
1. **Story → frame-exact `Timeline` compiler** — this is the product. No OSS does "LLM intent → deterministic 3D show timeline".
2. **Parametric blocky character builder + consistency hashing** — bespoke by definition.
3. **Shot/camera solver with cinematic grammar rules** — nothing off-the-shelf encodes 180°-rule-aware coverage generation.
4. **Frame-pump renderer glue** (Playwright `tick(n)` → ffmpeg stdin) — ~400 lines; every existing option fights us (see §3).
5. **QA gate composition** — the filters exist; the *policy* (which failure blocks export) is ours.
6. **Procedural SFX synthesis** — chosen specifically to avoid NC-licensed generative audio.

**Estimated split:** ~80% reused, ~20% original — but the original 20% is the differentiating 20%.

---

## 6. Compliance obligations

### 6.1 Attribution (MIT / BSD / ISC / Apache-2.0)
Every adopted dependency requires its copyright notice and licence text to accompany distribution. Practical implementation:
- Auto-generate `third-party/NOTICE.md` from `node_modules` licences at build time (`license-checker`-style script, ~40 lines).
- Keep `third-party/ATTRIBUTIONS.md` for **assets** (CC-BY items, fonts) — generated from the asset manifest.
- If the app is only ever used privately by the owner, this is not strictly triggered; we comply anyway so that publishing later requires no retrofitting.

### 6.2 FFmpeg + x264 (the one that needs a decision)
- FFmpeg core is **LGPL-2.1+**. Built with `--enable-gpl` (needed for x264), the *binary* is **GPL-2.0+**.
- We invoke it as a **separate process** and do not link against it. Our source stays ours.
- **The obligation attaches to the FFmpeg binary, not to our application.** If we distribute the container/image, we must (a) include FFmpeg's licence text, and (b) offer the corresponding FFmpeg source — normally satisfied by pointing to the exact upstream release and build flags in `NOTICE.md`.
- **If we ever ship a desktop/on-device build**, that obligation travels with it. Tracked as a v2 concern, not a v1 blocker.

### 6.3 Model weights — check the *weights*, not the repo
Repeated lesson from §3: permissive code + restricted weights is the standard pattern. Before any model ships:
1. Read the **model card** licence, not the repo's `LICENSE`.
2. Confirm it permits **commercial** use with no MAU/revenue cap.
3. Record it in `third-party/policy.json` under `models`.
4. For Kokoro voice packs: verify **per voice**, not per model — this is the most likely place an unnoticed NC dataset enters the product.

### 6.4 H.264 patent licensing (unavoidable, usually overstated)
- The AVC patent pools (Access Advance / MPEG LA successors) license **codec implementations**, not content you create.
- **Private/own-content use: no practical exposure.** Publishing your own videos to social platforms: still no exposure — the platform handles its own decoding licences.
- Exposure appears only if we **distribute encoding software** at scale. If BLOCKSTUDIO ever ships as an app to third parties, revisit. Royalty-free alternatives exist (VP9, AV1 via `libsvtav1`) if that day comes.

### 6.5 Trademark — the "Roblox-inspired" question
Handled in [ADR-0002](adr/0002-original-blocky-ip.md). Summary: the *aesthetic* (blocky, low-poly, jointed figures) is not protectable; the *assets*, *names* and *marks* are. Consequence: no Roblox meshes, no "Roblox" in the product name or store listing, no Roblox logos in output videos or thumbnails.
