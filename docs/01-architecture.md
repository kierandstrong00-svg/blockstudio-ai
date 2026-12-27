# BLOCKSTUDIO AI — Technical Architecture

> ⚠️ **PARTIALLY SUPERSEDED (2026-12-27).** The operator has only an Android phone — no computer, no VPS, no local server. §8 (deployment), §7.9 (host rendering), §7.12 (auth/access) and §14 (decisions) are replaced by **[08 Phone-First Architecture](08-phone-first-architecture.md)**. Sections 1–7, 9, 10 remain in force: the intent/determinism split, the data contracts, the character system, the QA gate and the determinism rules are all unchanged and now load-bearing for resumable rendering.
**Status:** Proposed v1.0 · **Date:** 2026-12-27 · **Author:** Architecture review
**Scope:** Full system design for a private, browser-based, automated 3D storytelling video studio.
**Companions:** [02 Open-Source Audit](02-open-source-audit.md) · [03 Roadmap](03-roadmap.md) · [04 Costs & Limits](04-costs-and-limits.md) · [05 Licensing Policy](05-licensing-policy.md)

---

## 0. How to read this document

Section 1–4 establish the constraints and the single most important design decision. Sections 5–7 are the concrete build: repository layout, data contracts, subsystem design. Sections 8–12 cover deployment, determinism, throughput, and failure handling. Section 13 lists what we are explicitly **not** building. Section 14 lists the decisions I need from you before code starts.

Claims in this document are marked:
- **[VERIFIED]** — checked against the actual repository/licence file or official pricing page on 2026-12-27.
- **[ESTIMATE]** — an engineering estimate with reasoning shown. Treat as a hypothesis to be measured in M1.
- **[ASSUMPTION]** — depends on a decision or external service we do not control.

---

## 1. Constraints, and what they force

| Requirement | Architectural consequence |
|---|---|
| Mobile-friendly | The phone is a **control surface and reviewer**, never the renderer. Heavy work is server-side by default; on-device WebGL is a preview convenience only. |
| Private access | Single-tenant by design. No public signup, no shared asset/CDN cache keyed by strangers, signed-URL delivery, allowlist auth. |
| Cloud-first, minimise phone processing | Rendering is a **batch pipeline**, not a live service. Jobs must survive the browser being closed. |
| 15/30/60/90 s outputs | Fixed, finite budget space → the story compiler can be tuned per duration bucket rather than generically. |
| Character consistency | Characters must be **parametric data**, not downloaded art. Identity is a hash-addressable spec. |
| Free-tier practical | No GPU rental, no paid TTS/LLM APIs, zero-egress storage, no always-on render fleet. Rendering must be **CPU-only software GL**. |
| Production quality, not a demo | Every stage is inspectable and re-runnable; the pipeline is deterministic and verifiable. No stage may silently "succeed". |

Three of these are unusually constraining and drive the whole design:

1. **CPU-only rendering** rules out GPU-accelerated offline paths and sets a hard throughput ceiling (§10).
2. **No paid generative APIs** rules out most "AI video" tooling. Everything must be open weights or procedurally authored.
3. **Mobile-first control** rules out long-lived client-side sessions — the client must be able to disconnect mid-job.

---

## 2. The product in one sentence

> A user types a story idea; the system produces a **deterministic show timeline**, renders it as a 3D-animated vertical video on a server, verifies it against quality gates, and returns a downloadable MP4.

The difficult part is not any single stage. It is that **an LLM's output is fuzzy and a video render is unforgiving**. Nearly every failure mode in this class of product comes from letting probabilistic output leak into a frame-accurate pipeline.

---

## 3. Core design decision: separate *intent* from *determinism*

This is the load-bearing decision of the entire architecture.

```
        FUZZY                                DETERMINISTIC
   ┌─────────────┐      ┌──────────────┐      ┌──────────┐      ┌────────┐
   │  Story      │      │   SHOW       │      │  RENDER  │      │  QA    │
   │  Engine     │─────▶│   COMPILER   │─────▶│  ENGINE  │─────▶│  GATE  │
   │  (LLM)      │      │  (pure, TS)  │      │ (three)  │      │(ffprobe│
   └─────────────┘      └──────────────┘      └──────────┘      └────────┘
     StoryPlan    ──────▶   Timeline     ──────▶  frames   ──────▶   MP4
     (tokens)              (compiled)           (PNG/WebCodecs)     (+report)
```

- **Story Engine** (probabilistic): LLM turns an idea into a `StoryPlan` — logline, beats, scenes, dialogue, shot *intent*. It never emits coordinates, keyframes, or timings.
- **Show Compiler** (pure function): `StoryPlan` + `CharacterBible` + `StylePack` → `Timeline`. Resolves every duration, every camera keyframe, every foot position, every subtitle cue to an exact frame. Seeded. No I/O. Unit-testable. **This is where quality and consistency actually live.**
- **Render Engine** (deterministic): consumes `Timeline` only. Same code runs in the browser preview and the server renderer, so previews are truthful.
- **QA Gate**: measures the encoded output, not the intent.

**Consequences we get for free:**

| Property | Why |
|---|---|
| Character consistency | Identity is a spec + hash; the compiler cannot drift. |
| Reproducibility | Same `Timeline` + same seed + pinned three.js ⇒ bit-comparable frames. |
| Cheap, safe LLM use | A bad LLM reply can only produce a bad *edit*, never a corrupt render — the compiler rejects it (§6.3). |
| Re-render without re-writing | Tweak a camera angle, recompile, re-render — no LLM call, no cost. |
| Testability | The compiler is pure: golden-file tests with no rendering required. |
| Preview fidelity | One engine, two hosts. What you see is what encodes. |

**What this rules out (deliberately):** any architecture where the LLM emits React/three.js code, or where the "video" is a recorded browser session driven by a model. Those are unverifiable and unmaintainable.

---

## 4. System topology

```
┌──────────────────────────────────────────────────────────────────────────┐
│  CLIENT — browser, mobile-first (React 19 + Vite + R3F)                  │
│   Idea → Storyboard editor → Preview → Export → Library                  │
│   · live 3D preview via @blockstudio/engine (same module as renderer)    │
│   · job progress over SSE; safe to close the tab                         │
└───────────────────────────┬──────────────────────────────────────────────┘
                            │ HTTPS, session cookie
┌───────────────────────────▼──────────────────────────────────────────────┐
│  API SERVICE — Node 22 / Fastify (single process, stateless)             │
│   auth · projects · jobs · SSE · presigned upload/download · quotas      │
└───────┬─────────────────────────────────────────────┬────────────────────┘
        │ SQL (Drizzle)                               │ enqueue
┌───────▼──────────────┐                    ┌─────────▼──────────────────────┐
│  POSTGRES            │                    │  JOB QUEUE (pg-boss)           │
│  projects · jobs     │◀──────────────────▶│  Postgres-backed, no Redis     │
│  storyboards         │                    └─────────┬──────────────────────┘
│  renders · qa_reports│                              │
└──────────────────────┘                              │
        ┌─────────────────────────────────────────────┴───────────┐
        │                    WORKER POOL (N processes)            │
        │  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐    │
        │  │ story    │ │ audio    │ │ render   │ │ qa       │    │
        │  │ (LLM)    │ │ (TTS+    │ │(Chromium │ │(ffprobe/ │    │
        │  │          │ │  align)  │ │ + ffmpeg)│ │ metrics) │    │
        │  └──────────┘ └──────────┘ └──────────┘ └──────────┘    │
        └───────┬──────────────────────────────────────┬──────────┘
                │                                      │
        ┌───────▼──────────┐                  ┌────────▼─────────┐
        │ Ollama (local    │                  │ Local disk       │
        │ LLM, optional)   │                  │ assets, audio,   │
        │                  │                  │ MP4, proxies     │
        └──────────────────┘                  └──────────────────┘
```

**Why this shape:**
- **API is stateless; workers are separate processes.** Render is CPU-hungry and must never share an event loop with request handling.
- **One stateful dependency** (data + queue + media metadata). One backup story, one migration story. No Redis, no message broker, no vector DB, **no object storage** — every hosted object store requires a payment card, which the £0 constraint forbids ([06 §2](06-zero-cost-architecture.md#2-investigation-results)). Local disk holds bytes; the database holds truth.
- **The renderer is not bound to a host.** It is reached through a `RenderProvider` interface ([06 §5](06-zero-cost-architecture.md#5-renderprovider--the-modularity-requirement)), so this diagram describes the *default* deployment, not a permanently fixed one.

---

## 5. Repository layout

pnpm workspaces. Modular by *capability*, not by *file type*. No package may import from another package's internals — only its public entry.

```
blockstudio-ai/
├── apps/
│   ├── web/                  # React 19 + Vite + TS + Tailwind + shadcn/ui
│   │   ├── src/features/     # idea/, storyboard/, preview/, library/, auth/
│   │   └── src/lib/          # api client, sse, stores
│   ├── api/                  # Fastify: routes, auth, jobs, quota
│   └── worker/               # queue consumer; one deployable, four handlers
│       └── src/stages/       # story/ audio/ render/ qa/
├── packages/
│   ├── contracts/            # ⭐ Zod schemas = single source of truth (TS + JSON Schema)
│   ├── compiler/             # ⭐ pure: StoryPlan → Timeline  (zero I/O, zero three.js)
│   ├── engine/               # ⭐ host-agnostic three.js scene runtime (browser + node)
│   │   ├── scene/            # stage, lighting rig, set builder
│   │   ├── character/        # parametric rig builder, face, animation blending
│   │   ├── camera/           # shot solver, splines, handheld noise
│   │   └── post/             # EffectComposer stack, LUT, grain
│   ├── story/                # LLM prompting, schema-constrained decode, validation
│   ├── audio/                # TTS drivers, viseme alignment, mix graph builder
│   ├── synth/                # procedural SFX + score (see §7.7)
│   ├── render/               # Chromium driver, frame pump, ffmpeg encode
│   ├── qa/                   # ffprobe/metrics/pHash gates
│   ├── assets/               # ⭐ asset manifests + licence metadata (no binaries)
│   └── config/               # shared tsconfig/eslint/tailwind preset
├── assets-src/               # Blender sources, CC0 packs (Git LFS or external)
├── docs/                     # this document set + ADRs
├── third-party/              # policy.json, NOTICE, attributions
└── infra/                    # Dockerfiles, compose, deploy scripts
```

**Enforced rules** (lint + CI, not convention):
- `packages/compiler` may not import `three`, `fs`, or `fetch`. It is pure.
- `packages/engine` may not import `react`. The browser wraps it; the renderer drives it.
- `packages/contracts` may not import anything from the app.
- No package exceeds ~1,500 LOC without a documented split.
- Every file in `packages/engine/**` is deterministic — a custom ESLint rule bans `Math.random`, `Date.now`, `performance.now` (except behind the injected `Clock` interface).

---

## 6. Data contracts

Defined once in `packages/contracts` as Zod schemas, exported as TypeScript types *and* JSON Schema (the JSON Schema is what constrains the LLM). One definition, three consumers: app, worker, model.

### 6.1 `StoryRequest`
```ts
{
  idea: string,                  // free text, 1–600 chars
  durationSec: 15 | 30 | 60 | 90,
  tone: 'comedic' | 'heartfelt' | 'suspense' | 'adventurous' | 'wholesome',
  audience: 'kids' | 'teen' | 'general',
  stylePack: StylePackId,        // palette + light rig + LUT + subtitle skin
  cast: CharacterId[],           // 1–4 existing characters, or []
  autoCast: boolean,             // let the compiler generate supporting cast
  aspect: '9:16',                // reserved; only vertical ships in v1
  language: 'en-GB' | 'en-US',
}
```

### 6.2 `StoryPlan` — the only thing the LLM produces
```ts
{
  schemaVersion: 1,
  logline: string,
  theme: string,
  cast: { id: string, role: string, want: string }[],
  scenes: {
    id: string,                  // "s1"
    beat: 'setup'|'inciting'|'rising'|'climax'|'resolution',
    location: LocationId,        // from a closed vocabulary — see §7.5
    timeOfDay: 'dawn'|'day'|'dusk'|'night',
    intent: string,              // one sentence, for the editor UI only
    dialogue: {
      speaker: CharacterId,
      text: string,              // ≤ 140 chars — enforced
      emotion: 'neutral'|'happy'|'sad'|'angry'|'surprised'|'afraid'|'smug',
      action?: ActionId         // closed vocabulary of 24 verbs — see §7.3
    }[],
    shots: {
      size: 'est'|'wide'|'med'|'cu'|'ecu'|'ots',
      move: 'static'|'push'|'pull'|'orbit'|'crane'|'handheld'|'whip',
      subject: CharacterId | 'environment'
    }[],
    sfx: { cue: SfxId, at: 'start'|'impact'|'end' }[]
  }[]
}
```

Note what is **absent**: no seconds, no coordinates, no camera positions, no keyframes, no file paths. Every field is either an enum or a short string. That is what makes the output validatable, and why a 7B local model can do it reliably.

### 6.3 Validation & the repair loop
```
LLM ──▶ JSON Schema constrained decode ──▶ Zod parse ──▶ semantic checks ──▶ OK
                                   │                          │
                                   └──── repair prompt ◀──────┘   (max 2 retries)
                                                                    │
                                                              fail job (loud)
```
Semantic checks (beyond schema): every `speaker` is in `cast`; dialogue fits the duration budget (§6.4); every `location` exists in the asset manifest; shot count per scene ∈ [1,4]; no two consecutive identical shot sizes; content policy screen for `audience: 'kids'`.

A failure here is a **hard, visible job failure** — never a silent fallback to placeholder content.

### 6.4 Duration budgeting (deterministic, in the compiler)
Target: **speech occupies 65–80% of runtime**; the rest is establishing shots and beats.

| Duration | Scenes | Shots | Dialogue lines | Words (approx) |
|---|---|---|---|---|
| 15 s | 2–3 | 4–6 | 2–4 | 30–45 |
| 30 s | 4–5 | 8–11 | 5–8 | 65–95 |
| 60 s | 7–9 | 15–22 | 10–15 | 135–185 |
| 90 s | 10–13 | 22–32 | 15–22 | 200–280 |

**[ESTIMATE]** based on ~2.6 words/second of natural narration at 1.0× pace. The compiler measures real synthesised durations (§7.7) and re-fits — this table only seeds the LLM prompt.

### 6.5 `CharacterBible` — identity as data
```ts
{
  id: 'ch_7f3a',
  name: string,
  seed: number,                  // drives all variation, hash-derived, immutable
  build: {
    height: number,              // 0.85–1.15 scale
    limbScale: [number, number, number, number], // arms L/R, legs L/R
    torso: 'box'|'tapered'|'broad',
    head: 'cube'|'rounded'|'tall',
    hands: 'block'|'mitt'|'round'
  },
  palette: { skin, hair, top, bottoms, shoes, accent },   // hex, from style pack ramp
  face: {
    eyes: 'dot'|'oval'|'wide'|'sleepy',
    brows: 'flat'|'arched'|'thick'|'worried',
    mouth: 'line'|'smile'|'wide'|'small',
    freckles?: boolean, blush?: boolean
  },
  outfit: OutfitId,              // 12 archetypes; swappable, keeps identity
  accessories: AccessoryId[],    // max 3, slot-bound: head, face, back, hand
  rig: 'r15-lite',               // single shared skeleton — see §7.3
  voice: { voiceId: string, rate: number, pitch: number },
  gait: { stride: number, bounce: number, sway: number },
  hash: string                   // sha256 of the canonical spec — the identity anchor
}
```
`hash` is the consistency primitive: it appears in render metadata, in QA reports, and in the frame-sidecar. If two scenes disagree on hash, that is a bug the QA gate can detect mechanically.

### 6.6 `Timeline` — the compiled, frame-exact artifact
```ts
{
  schemaVersion: 1,
  seed: number, fps: 30, width: 1080, height: 1920,
  totalFrames: number,
  characterHashes: Record<CharacterId, string>,
  scenes: CompiledScene[],       // absolute frame ranges, camera tracks, blocking, morph tracks
  audio: { sampleRate: 48000, tracks: AudioTrack[] },
  subtitles: SubtitleCue[],
  assets: { id: string, version: string, hash: string }[]  // pinned asset set
}
```
Fully self-describing and `JSON.stringify`-stable. Two consequences:
- `sha256(timeline)` is the **idempotency key** for the whole render (§11).
- The timeline can be replayed years later without the LLM, as long as the pinned assets exist.

---

## 7. Subsystem design

### 7.1 Story Engine — `packages/story`

- **Default backend:** local **Ollama** [VERIFIED: MIT, `Ollama/ollama`] running a Qwen-family 7–14B model, driven with **structured outputs** (JSON Schema constrained decoding).
- **Fallback backend:** any hosted free-tier or paid API behind the same interface (`generateStory(plan, schema)`), so the studio is never locked in.
- **Prompt strategy:** two calls, not one.
  1. *Outline call* — logline, beats, cast (small output, easy to validate).
  2. *Scene call* — scenes/shots/dialogue, given the locked outline.
  Small, checkable outputs beat one giant one; it also allows retrying only the failing half.
- **Determinism:** `temperature 0.7, top_p 0.95, seed set`. Stories are allowed to vary; the *render* is not.
- Prompt templates live in `packages/story/prompts/*.md` as versioned files — prompts are source code and get reviewed like it.

**Honest limitation:** a 7B local model writes competent 30-second shorts and mediocre 90-second arcs. Mitigation is structural, not prompt-hackery: the outline call carries the dramatic structure, and the compiler enforces shape. If quality plateaus, the upgrade path is a larger local model or a hosted free tier — both are a config change, not a rewrite.

### 7.2 Character System — `packages/engine/character`

**Why procedural, not purchased art:** character consistency across scenes is the hardest requirement in the brief. Downloaded character models with baked materials make identity a per-asset accident. A parametric builder makes identity a *function*, which is what consistency actually is.

Pipeline:
```
CharacterBible ──▶ Bone rig (shared glTF skeleton, 15 joints) 
                ──▶ Mesh parts (box/sphere primitives, merged, vertex-coloured)
                ──▶ Face decal atlas (1 texture, 4 eye × 4 brow × 4 mouth variants)
                ──▶ Outfit geometry (12 archetypes, swapped per scene)
                ──▶ Material set (MeshStandardMaterial, palette from style pack)
                ──▶ GLB cached by hash  → identical bytes every time
```
- **One skeleton for every character** (`r15-lite`: hips, spine, chest, neck, head, 2×clavicle, 2×upperArm, 2×lowerArm, 2×hand, 2×thigh, 2×shin, 2×foot). One skeleton means one animation library, one retarget path, one IK setup — and no per-character animation bugs.
- **Vertex colours, not textures**, for the body: one material, cheap to render on software GL, trivially recolourable.
- **Face = decal atlas + 8 morph targets** (§7.4). Bilaterally symmetric so expressions read at small sizes — a real constraint for vertical video on a phone.
- **Deterministic build:** `buildCharacter(bible)` is a pure function of the hash. The resulting GLB is content-addressed on local disk (`char/{hash}.glb`), so the same character is byte-identical across projects.

**Continuity QA loop:** after render, crop the character's screen-space bounds per scene, compute perceptual hash + LPIPS against the project's reference render. Flag if drift exceeds threshold. This catches real bugs (wrong outfit swap, palette fallback, missing decal) that eyeballing a 60-second video would miss.

### 7.3 Animation & performance — `packages/engine/character/anim`

Four layers, composited per frame:

```
① BASE CLIP      idle | walk | run | sit | reach        (authored once, all characters)
② LOCOMOTION     foot IK plant, hip solve, root motion from BlockingTrack
③ GESTURE        additive clips: wave, point, shrug, nod, cross-arms, facepalm, laugh …
④ FACE           viseme + emotion morph weights
```

- **Locomotion:** `Timeline.blocking` gives start/end marks per character per shot; the compiler solves a 2D path in set space, and the engine plays a matching clip at a matched stride (no foot sliding — the classic tell of amateur 3D).
- **Gestures:** additive quaternion offsets on named bones, blended in over 6 frames, out over 8. The LLM picks from a **closed vocabulary of 24 `ActionId`s**; the compiler maps each to a gesture clip + which bones + timing. An unknown action is a validation error, not a silent no-op.
- **Two-bone IK** for feet and for eye-line/hand targets. ~80 lines of maths, no library needed.
- **Blink & idle life:** procedural, seeded, ~2.5–5 s intervals; plus micro idle-breathing. Cheap, and the single biggest "it looks alive" factor.
- **Pinning:** all clips authored at 30 fps against the shared skeleton; the engine steps at exactly 1/30 s.

### 7.4 Facial animation & lip-sync

```
dialogue text ──▶ TTS (per sentence) ──▶ WAV ──▶ Rhubarb Lip Sync ──▶ mouth cues A–H @ 30fps
                                                    │
                                             + emotion track ──▶ morph weights ──▶ 8 blendshapes
```
- **Rhubarb Lip Sync** [VERIFIED: MIT, `DanielSWolf/rhubarb-lip-sync`; its licence explicitly states output data belongs to the user] produces Preston-Blair mouth shapes at 30 fps plus per-shape timing. It is a C++ CLI — invoked as a subprocess. This is far more reliable than training our own viseme classifier, and MIT-licensed for commercial use.
- **Morph set:** `jawOpen, mouthWide, mouthRound, mouthPress, browUp, browDown, blinkL, blinkR`. Preston-Blair A–H maps to weight tables over these.
- **Emotion layer** modifies brow/eyelid/lip-corner weights; it does *not* fight the viseme layer — visemes own the mouth, emotion owns brow + eyelids + cheeks. Clean separation prevents the "uncanny fight" look.
- **Timing:** cues are frame-quantised, then smoothed with a 2-frame ease so mouths don't snap.

**On lip-sync quality, honestly:** this is *viseme animation*, not photoreal lip reconstruction. For blocky characters it reads as correct and charming at 9:16 phone scale. It is not, and will not be, frame-accurate phoneme reconstruction. Photoreal lip reconstruction (Wav2Lip-class) was rejected — see [02](02-open-source-audit.md#3-rejected--and-exactly-why) for the licence reason and the quality reason.

### 7.5 Environment & set dressing — `packages/assets`, `packages/engine/scene`

- **Closed vocabulary of locations** (`bedroom`, `street`, `cafe`, `school-hall`, `forest-clearing`, `rooftop`, `laboratory`, `space-station`, `beach-dawn`, …) — 12 at launch, 24 by v1.1. Each is a *kit-bashed set definition*: a JSON of prop placements + light rig + ambience + collision-free staging areas, assembled from CC0 modular kits (§02).
- **Why a closed vocabulary:** open-ended "generate any environment" is the single fastest way to lose a year. Curated, well-dressed sets look better than infinite mediocre ones, and make camera framing solvable.
- **Staging areas** are the key trick: each location declares 2–4 generous walkable zones and marks where a camera can be. The compiler places characters and cameras only in valid regions → no wall-clipping, no camera-inside-geometry, no impossible blocking. This is what separates "looks designed" from "looks generated".
- **Instancing:** repeated props use `InstancedMesh`; whole sets are `<150k` triangles to stay inside the software-GL budget.
- **Lighting rigs** are presets, not per-scene invention: `warm-interior`, `cool-night`, `golden-hour`, `neon-street`, `overcast`. Each is a 3-point rig + IBL + fog + exposure, tuned once by eye, reused forever. Consistency of look comes from *not* re-deciding every scene.

### 7.6 Cinematography engine — `packages/engine/camera`, `packages/compiler/shots`

- **Shot solver:** `ShotIntent` (size + move + subject) → concrete camera (position, target, FOV, roll, path). Rules encoded: 35 mm ≈ 50° FOV for medium, 85 mm ≈ 28° for close-ups (compression), eye-line at 1.55 m, no shooting through a character's shoulder into empty space.
- **Moves:** Catmull-Rom spline through 2–3 control points, eased with a custom cubic; `handheld` adds seeded Perlin noise on position + rotation; `whip` is a 6-frame accel/decel with motion blur.
- **Grammar enforcement in the compiler:** establishing shot first; never two identical consecutive sizes; maintain the 180° line between two characters in conversation; a cut within a scene must change size by ≥1 step or change subject.
- **Depth of field:** focal distance from subject distance, f-stop from shot size. Cheap `BokehPass`, used sparingly — software GL makes full-quality DOF expensive.
- **Post stack** (order matters): tonemap (ACES filmic) → SSAO (low sample count) → bloom (threshold 0.85) → DOF → vignette → grain (subtle, 0.02) → LUT (per style pack).
- **Why LUTs:** a single 3D LUT per style pack unifies the look across environments far more effectively than per-scene colour grading, at near-zero cost.

### 7.7 Audio engine — `packages/audio`

**Narration (TTS).** Primary: **kokoro-js** [VERIFIED: Apache-2.0, `npm kokoro-js@1.2.1`] running the 82M Kokoro model via ONNX Runtime — runs on CPU, no API key, no per-word cost. Fallback: **sherpa-onnx** [VERIFIED: Apache-2.0] with Piper-compatible VITS voices. Piper's own runtime repo is now **GPL-3.0** [VERIFIED: `OHF-Voice/piper1-gpl`], so we use the Apache-2.0 runtime instead and avoid a GPL binary in our container.

- Synthesise **per sentence**, not per scene. We then know exact sentence boundaries, so word-level subtitle timing only needs to resolve *within* a short span — which makes **faster-whisper** [VERIFIED: MIT] word timestamps accurate, and lets us snap them to known boundaries. No global forced-alignment model, no drift.
- **Voice consistency** per character: a fixed `voiceId` + rate + pitch in the `CharacterBible`. Multi-character scenes get distinct voices from the same model.

**Sound effects.** Two sources, both licence-clean: (a) a curated CC0 library (Kenney audio packs, CC0 Freesound items) with an attribution manifest; (b) **procedural synthesis** in `packages/synth` for transition whooshes, impact thuds, UI-style pops — generated deterministically from a seed. Procedural SFX scale infinitely at zero licence cost and are a genuine differentiator.

**Score — procedural first.** Because every video is published publicly, the score is **generated by our own rule-based composer** (`packages/synth/score`): mood-keyed chord progressions → bass → pads/arpeggios → percussion → a recurring motif, rendered from first-principles synthesis, deterministic from a seed. A waveform we generate at render time cannot appear in any rights-holder's catalogue, which makes YouTube Content ID claims **structurally impossible** rather than merely unlikely. CC0 library beds are a fallback; CC-BY music is avoided because attribution does not prevent a Content ID claim.

Fully generative *neural* music was rejected on licence grounds: the good open models carry **non-commercial weight licences** (see [02](02-open-source-audit.md#3-rejected--and-exactly-why)). Full policy and honest quality expectations: [07 §4](07-commercial-use-assets.md#4-procedural-audio-what-it-actually-is).

**Mixing** — one ffmpeg filter graph, built by `packages/audio/mixgraph.ts`:
```
dialogue ──▶ [speech chain: HPF 90Hz, de-ess, comp 3:1]
music    ──▶ [ducking via sidechaincompress keyed on dialogue, −14 dB]
sfx      ──▶ [per-cue gain, positioned in stereo field]
        ──▶ amix ──▶ loudnorm I=-14 TP=-1.0 LRA=11 ──▶ AAC 192k / 48 kHz
```
Loudness target **−14 LUFS integrated, −1 dBTP** is the pragmatic norm for social platforms; the QA gate measures and fails the render if it drifts more than ±1 LU.

### 7.8 Subtitle engine — `packages/audio/subs`, libass

- Generate **ASS** subtitles with `\k` karaoke tags from the word timings; **libass** [VERIFIED: ISC] burns them via ffmpeg (`-vf ass=`). This is the professional path: precise typography, per-word highlighting, no browser dependency, no re-render of 3D.
- Style packs define font, weight, stroke, shadow, safe-area placement. Vertical safe zones are enforced: captions sit in the **lower-third band 62–76% of height**, clear of platform UI (right rail, bottom caption, top progress bar).
- Auto-shrink: fit-to-box with a 2-line cap; if the line still overflows, the compiler re-splits the cue at a clause boundary. Overflow is measured *before* burn-in, not discovered after.

### 7.9 Render pipeline — `packages/render`

The decision that matters: **how do we turn a WebGL scene into frames on a CPU-only box?**

```mermaid
sequenceDiagram
  participant W as render worker
  participant C as Chromium (Playwright)
  participant E as @blockstudio/engine
  participant F as ffmpeg
  W->>C: launch (headless, SwiftShader ANGLE, deterministic flags)
  C->>E: load Timeline JSON + asset manifest
  E->>E: compile shaders, warm up, allocate
  loop every frame n in [0, totalFrames)
    W->>E: tick(n)  ← absolute frame index, not wall clock
    E-->>W: canvas → PNG (1080×1920)
    W->>F: write to stdin (image2pipe)
  end
  W->>F: close stdin → finalise
  F-->>W: intermediate.mp4 (video only, CRF 16, yuv420p)
  W->>F: mux audio + burn ASS + faststart
  F-->>W: final.mp4 → R2
```

**Chosen: headless Chromium + explicit frame stepping.** Rejected alternatives, with reasons:

| Option | Verdict |
|---|---|
| **headless-gl** (`gl` npm) | Native binary, no licence issue, but effectively unmaintained [VERIFIED: `stackgl/headless-gl` has no detected licence file], weak/no WebGL2 parity, and it would fork our renderer away from the browser preview. Rejected. |
| **CDP screencast** | Drops frames under load and is timing-dependent. Silently produces janky video. **Hard reject** — this is the classic trap in this space. |
| **Chromium + explicit `tick(n)`** | Identical engine to the browser preview, real WebGL2, deterministic. Costs one Chromium per job. **Chosen.** |
| **WebCodecs `VideoEncoder` in-page** | 5–15× less I/O than PNG. Adopted as the **M3 optimisation**, not the baseline (avcC/extradata handling adds risk early). |

**Determinism flags** (in `packages/render/launch.ts`):
```
--headless=new --disable-gpu-sandbox --use-gl=angle --use-angle=swiftshader
--disable-frame-rate-limit --disable-background-timer-throttling
--force-device-scale-factor=1 --hide-scrollbars --mute-audio
```
Plus in-engine: injected `Clock` returning `frame/fps` (never wall time), seeded PRNG only, `renderer.setPixelRatio(1)`, all textures preloaded and awaited before frame 0, and `renderer.compile(scene, camera)` warm-up to avoid first-frame shader-compile hitches.

**Frame transport:** PNG over stdin (`-f image2pipe -c:v png`). **[ESTIMATE]** ~60–120 ms/frame of PNG encode/decode at 1080×1920; ~1.5–2.5 MB/frame on the pipe. Baseline chosen for robustness; frames are **never written to disk or object storage** — the 22 GB-per-render intermediate problem simply does not exist.

**Encoding ladder:** intermediate CRF 16 (fast, high quality) → final `libx264 -preset slow -crf 21 -profile high -pix_fmt yuv420p -movflags +faststart`, 30 fps. **[ESTIMATE]** 6–9 Mbps at 1080×1920 → 15 s ≈ 12–18 MB, 90 s ≈ 70–100 MB.

**Where this runs is a separate question from how it works.** The frame pump above is the *inside* of a render job. What the application sees is a `RenderProvider` — submit a self-contained `RenderOrder` (timeline + content-addressed assets + output spec + engine image digest), poll, fetch artefacts. `local`, `actions-selfhosted` and any future `cloud-run`/`gpu` provider all sit behind that interface, so the pipeline is portable and the provider is a configuration choice ([06 §5](06-zero-cost-architecture.md#5-renderprovider--the-modularity-requirement)).

### 7.10 QA engine — `packages/qa`

Quality gates run on the **encoded output**, and produce a JSON report attached to the render. Gates are `critical` (block export) or `advisory` (surface in UI).

| Gate | Method | Threshold |
|---|---|---|
| Container/codec correct | `ffprobe` | h264/high, yuv420p, 1080×1920, 30 fps, faststart |
| Duration correct | `ffprobe` | ±1 frame of `totalFrames/30` |
| No dead video | `blackdetect` | no black run > 0.3 s |
| No frozen frames | `freezedetect` | no freeze > 0.4 s |
| Exposure sane | `signalstats` YAVG per scene | 16 ≤ YAVG ≤ 235 |
| Audio present throughout | `silencedetect` | no silence > 1.2 s inside dialogue scenes |
| Loudness | `ebur128` | −14 ±1 LUFS, TP ≤ −1 dBTP |
| Lip-sync plausibility | compare viseme activity vs speech VAD | mouth idle in silence > 95%; active during speech > 80% |
| Subtitle safe area | measured pre-burn | 0 overflow cues |
| Character continuity | crop pHash + LPIPS vs reference | drift < threshold, hash match |
| Frame integrity | sample 12 frames, decode fully | 0 corrupt frames |

**Explicit stance:** a QA failure blocks the "Download" button and shows *which* gate failed with a frame thumbnail. There is no "ship it anyway" toggle in v1 — that is how you end up shipping broken video.

### 7.11 Orchestration — pg-boss on Postgres

```
Job: produce_video
 ├─ 1. compile        (pure, ms)          → Timeline (sha256 = job phase key)
 ├─ 2. audio          (TTS + align, ~0.3–0.6× realtime)
 ├─ 3. render_frames  (the expensive one, N minutes)
 ├─ 4. encode_and_mux (ffmpeg, ~0.1× realtime)
 └─ 5. qa             (ffprobe + metrics, seconds)
```
- **Each stage is its own pg-boss job** with its own retry policy and timeout. Stage 3 retries without re-running TTS; stage 4 retries without re-rendering.
- **Idempotency:** every stage writes artifacts keyed by `sha256(timeline | stageInputs)`. Re-running is a no-op cache hit.
- **Cancellation:** a `cancelled` flag on the row, checked between frames. Render stops within ~1 frame.
- **Progress:** stage 3 reports `framesDone/totalFrames` every 30 frames → SSE → the phone's progress bar is real, not a spinner.
- **Concurrency:** render concurrency defaults to `max(1, floor(vCPU/4))`. This is CPU-bound; oversubscribing makes everything slower. Documented, configurable, not magic.

### 7.12 Auth & access — private by default

- **Better Auth** [VERIFIED: MIT] on Postgres: email OTP (magic code) + an `allowed_emails` table. No public signup route exists. Registration is an admin action (SQL insert or a one-shot CLI).
- Sessions: HTTP-only, `SameSite=Lax`, 30-day rolling.
- Media: served from the local node behind an authenticated route (or, in Shape Z2, a short-lived signed token). No public bucket, no public bucket key.
- **No application-imposed quotas.** Renders are bounded by the provider's declared capacity, not by an invented per-day count ([06 §7](06-zero-cost-architecture.md#7-no-artificial-limits-in-our-own-application)). A runaway loop is handled by a per-job deadline and a single-job-per-project rule, not by rationing the owner.
- Everything is single-tenant-per-user: `projects` and `renders` are owner-scoped at the query layer, enforced in a repository helper rather than ad-hoc `where` clauses.

### 7.13 Client app — `apps/web`

Five screens, mobile-first, thumb-reachable:
1. **Idea** — textarea + duration chips + tone picker + cast picker. One primary button.
2. **Storyboard** — scene cards with dialogue, shot chips, and a "regenerate this scene" action. *This is where a human stays in the loop* — cheap to do, and it is the difference between a toy and a tool.
3. **Preview** — real-time 3D preview at reduced pixel ratio, plus a scrubber driven by the same `Timeline`.
4. **Export** — job progress via SSE, then QA report, then download.
5. **Library** — past renders, re-render with edits, delete.

**Mobile performance posture:** preview runs at `pixelRatio = min(devicePixelRatio, 1.5)` and caps post-FX on small screens; if `WebGL2` is unavailable or the device is low-end, it degrades to **storyboard + last-rendered proxy video** rather than pretending. The authoritative artifact is always the server render.

---

## 8. Deployment topology

**Revised under the £0 constraint.** Full reasoning, investigation and the card-requirement analysis are in [06 Zero-Cost Architecture](06-zero-cost-architecture.md); v1's rented-VPS and Cloudflare-R2 plan is withdrawn because R2 requires a payment method on file even inside its free tier.

| Layer | Choice | Why |
|---|---|---|
| Everything (dev + prod) | **One machine you own** (4+ cores, 8 GB+ RAM) | The only compute that is genuinely free and within terms |
| Database | Local SQLite (default) or Postgres in Docker | No hosted DB needed; no card, no quota |
| Media | Local disk | Every hosted object store requires a card |
| Phone access | **Tailscale** private mesh (default) or Cloudflare Tunnel | No public ingress; nothing exposed; no card |
| Publishing | YouTube Data API v3 | 100 uploads/day free, no card [VERIFIED] |
| LLM | Ollama, same machine | No per-token cost, no data leaving the box |
| CI | GitHub Actions (tests + a 3 s fixture render only) | Tests are within the Actions terms; content rendering is not |

**Two shapes, both £0:**
- **Shape Z1 — home-first (default):** the whole stack on one machine, reachable over a private mesh. Zero third-party dependencies in the product loop, zero metering, zero terms exposure. Cost: the machine must be on.
- **Shape Z2 — cloud control plane (optional):** Cloudflare Pages + Workers + D1 (all card-free) host the app and API so the library stays browsable while the renderer is asleep; rendering still happens at home. More moving parts; adopt only if that browsing matters.

The provider abstraction ([06 §5](06-zero-cost-architecture.md#5-renderprovider--the-modularity-requirement)) is what keeps this a deployment decision rather than an architectural commitment.

---

## 9. Determinism guarantees

The render must be reproducible. Enforced by:

1. **Pinned dependency versions** (three.js exact, no `^`) + committed lockfile.
2. **Injected clock** — the engine never reads wall time.
3. **Seeded PRNG only** — `mulberry32(hash(sceneId, purpose))`; ESLint bans `Math.random` in `packages/engine`.
4. **Frame-indexed evaluation** — every animated value is a pure function of `frame`.
5. **Preloaded assets** — zero async work between frames; no texture popping.
6. **Fixed pixel ratio & anisotropy** — never derived from the host.
7. **Renderer SHA in metadata** — the render record stores the app commit, three.js version, and Chromium build, so a re-render is comparable.

**What is *not* bit-exact:** SwiftShader across Chromium majors can change rounding. So determinism is guaranteed **within a pinned toolchain**, and the QA gate compares against a re-render of the same toolchain. This is stated honestly rather than over-promised as universal determinism.

---

## 10. Throughput budget (the hard constraint)

CPU-only software rasterisation at 1080×1920 is the bottleneck. **[ESTIMATE]** on 4 vCPU with SwiftShader:

| Post stack | Per frame | 15 s (450f) | 30 s (900f) | 60 s (1800f) | 90 s (2700f) |
|---|---|---|---|---|---|
| Minimal (no SSAO/DOF) | ~140 ms | 1.1 min | 2.1 min | 4.2 min | 6.3 min |
| Standard (SSAO+bloom+grain) | ~260 ms | 2.0 min | 3.9 min | 7.8 min | 11.7 min |
| Full (+DOF, motion blur) | ~450 ms | 3.4 min | 6.8 min | 13.5 min | 20.3 min |

Plus audio (~20–40 s) and encode (~10–30 s).

**Design target:** a 90 s video in **≤ 10 minutes** on 4 vCPU. That implies the "Standard" stack plus selective DOF (only on close-ups), and is the acceptance criterion for M2. If we miss it, the levers are, in order: drop resolution to 720×1280 and upscale (visually acceptable on phones, 2.25× fewer pixels), reduce SSAO samples, WebCodecs transport, then more vCPU.

**This is the single number that determines product feel.** A 20-minute wait for a 15-second video is unusable; a 3-minute wait is fine. Everything in §10's lever list exists for that reason.

---

## 11. Failure handling & observability

- **Structured logs** (pino) with `jobId`, `stage`, `attempt`, `projectId`. One trace id per job across stages.
- **Artifact retention:** intermediates deleted after QA; **masters kept indefinitely by default** (no invented expiry — garbage collection runs only under disk pressure, and asks first, per [06 §7](06-zero-cost-architecture.md#7-no-artificial-limits-in-our-own-application)); the per-video licence dossier and provenance JSON are retained forever because they are tiny and legally load-bearing.
- **Render metadata** stored with every MP4: timeline hash, engine commit, three.js version, Chromium build, seed, asset hashes, QA report. Non-negotiable — without it, "why does this look different?" is unanswerable.
- **Failure taxonomy** so the UI can say something true: `llm_invalid`, `llm_timeout`, `tts_failed`, `render_timeout`, `render_oom`, `encode_failed`, `qa_failed`. Each maps to a specific user-facing message and a suggested action.
- **Timeouts:** story 120 s, audio 300 s, render `totalFrames × 1.5 s` (hard ceiling), encode 300 s. A hung render is killed, not left to burn CPU.

---

## 12. Security & privacy

- No third-party analytics; no story text or audio leaves our infrastructure **by default**. If a hosted LLM is configured, that is an explicit, documented setting — this is the one place privacy is a config decision, and it must be surfaced in the UI.
- Secrets via environment; never in the bundle. The client never holds a storage path, a YouTube token, or an API key.
- Story text is untrusted input → it reaches an LLM (prompt injection is not a security boundary here since the model only emits validated enums) and reaches ASS subtitle text (escape `{`, `}`, `\` — libass tag injection is a genuine risk) and reaches SQL (parameterised only).
- Uploads (custom characters, in a later phase) validated: glTF only, ≤10 MB, no external URI references, node count cap.

---

## 13. What we are deliberately NOT building

Being explicit here is the difference between shipping and not.

| Not building | Why |
|---|---|
| Photoreal / realistic humans | Out of scope, needs GPU + asset licences we cannot afford. Blocky is the product, not a compromise. |
| Arbitrary user-uploaded 3D characters | Explodes the rig/retarget/animation matrix. Later, gated. |
| Open-ended environment generation | Curated kits look better and keep framing solvable. |
| Real-time multi-user collaboration | Not needed, huge complexity. |
| In-browser video encoding as default | Phone would melt; server render is the product. |
| A visual node editor for shots | The LLM + storyboard editor already cover it. |
| Music *generation* beyond procedural layering | Open models are non-commercial-licensed (§02). |
| Horizontal/square aspect | Vertical is the brief. |
| Mobile native apps | PWA-quality responsive web is enough and far cheaper. |

---

## 14. Decisions needed from you

Revised 2026-12-27: the £0 constraint resolves the host question (§8) and the publication question (videos are published, so [07](07-commercial-use-assets.md) applies). What remains:

1. **Which machine is the home node?** Cores, RAM, free disk, and whether it can stay on. This is the only hard dependency in the entire plan.
2. **Shape Z1 or Z2?** Home-first (recommended) or a card-free Cloudflare control plane so the library stays browsable when the renderer sleeps.
3. **Tailscale or Cloudflare Tunnel?** Both free, both card-free; Tailscale exposes nothing publicly.
4. **Local LLM only, or is a hosted free tier acceptable?** Local = private and unquotad. Hosted = better prose, but stories leave the box and free tiers move.
5. **YouTube channel details** — Brand Account recommended for API uploads; unlisted-then-publish (recommended) or straight to public?

Until answered, the plan assumes: **home node = your desktop · Shape Z1 · Tailscale · local LLM · unlisted-then-publish.**
