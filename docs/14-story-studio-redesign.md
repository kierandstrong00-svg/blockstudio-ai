# 14 · Next generation: BLOCKSTUDIO as a 3D story studio

Product redesign and technical plan. Investigation only — no feature has been
implemented. Supersedes the direction in `docs/13`.

---

## 1. Verdict up front

The current app renders **a scene**, deterministically and correctly. It does not
render **a story**. Everything that feels wrong — one man, one room, one angle, a
character that barely moves — follows from that single fact, not from tuning.

The fix is not more features bolted onto `engine.ts`. It is a change of unit: from
*one hard-coded scene* to *a cast, a set, a shot list and a timeline of actions*.

Three decisions shape this plan:

1. **Rigid-part avatars, procedurally generated.** This is what makes it look like
   Roblox, and it is also the cheapest thing a phone can render — no skinning, no
   asset downloads, no licence exposure. A character becomes data, which is what
   makes a character creator possible at all.
2. **Animation as authored data, not downloaded packs.** Clips are joint curves in
   JSON. Deterministic, tiny, offline, licence-free, and composable with the render
   compiler. CC0 packs remain importable later, but nothing depends on them.
3. **The AI Director is a deterministic story compiler first, an LLM second.** A
   prompt becomes a Story Graph; the graph becomes a timeline; the timeline renders.
   The LLM (on-device, optional) only writes the graph. This means the feature works
   on a phone with no model at all, and gets better — never different — with one.

---

## 2. Why the output looks static (diagnosed from the code)

Three independent causes, all real:

**2.1 There is exactly one animation: an idle.** `engine.renderFrame()` calls
`applyPose(character, t)`, and `applyPose` is a set of sines:

```ts
const breathe = Math.sin(t * 1.7) * 0.012 * energy;   // ±1.2% of height
const sway    = Math.sin(t * 0.9) * 0.05 * energy;    // ±1 degree
character.leftArm.rotation.x = Math.sin(t * 1.6) * 0.16; // ±9 degrees
character.head.rotation.y = Math.sin(t * 0.65) * 0.22;   // ±12 degrees
```

Those amplitudes are *correct for an idle* and are why it reads as a mannequin
breathing rather than a frozen model. But there is no walk, no gesture, no root
motion, no clip, no blend tree, and no way to say "at 2.4 s, sit down". The rig has
no leg animation path that moves the character anywhere: `group.position` only ever
moves ±1.2 cm vertically.

**2.2 The mouth was frozen in exports.** Until the previous commit, `JobSpec` carried
no viseme data and the worker never called `setViseme`, so every exported frame had a
closed mouth regardless of narration. That is now wired, but it was a real cause of
"static" in the artefact you watched.

**2.3 One set, one camera, no cuts.** `buildRoom()` builds a single hard-coded room;
the camera is one push-in curve:

```ts
camera.position.set(sin(t*0.32)*0.26 + 0.05, 1.66 + sin(t*0.55)*0.04, 4.45 - push*0.95 - ...)
```

There is no second angle, no cut, no wide/close variation, and nothing in the
architecture that could express one. A 90-second video of this would be a 90-second
push-in.

**Conclusion.** "Static" is not a bug to fix; it is the absence of a *story layer*.
The engine is a good renderer with nothing to render.

---

## 3. Why TTS fails (ranked hypotheses, and how to settle it)

I can prove four things from the code; I cannot prove which one is failing on your
phone without a stage-level report — and that is itself the finding.

| # | Hypothesis | Evidence | Confidence |
|---|---|---|---|
| 1 | **Runtime dependency on a third-party CDN.** HeadTTS loads transformers.js from `https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3` *inside the worker*, at synthesis time. | `grep` over `public/headtts/modules/*.mjs` | **High** — if that CDN is unreachable, slow, or blocked by the network, the worker dies and no audio is produced. This also contradicts our offline-first promise. |
| 2 | **WebGPU-first endpoint.** Our wrapper passes `endpoints: ['webgpu','wasm']`, and HeadTTS only skips WebGPU when `utils.isWebGPU()` is false. On Android, `navigator.gpu` can exist while ONNX Runtime's WebGPU execution provider still fails to create a device. If that throw is not caught and retried on wasm, the whole call fails. | `headtts.mjs:36,254` + our options | Medium-high |
| 3 | **Model + voice download at first use.** ~86–92 MB from `huggingface.co` at synthesis time, plus a voice file. On a flaky connection this is a timeout, not an error you can see. | model card + `voiceURL` default | Medium |
| 4 | **Duplicate worker ambiguity.** Vite emits a hashed `assets/worker-tts-*.mjs` (because HeadTTS itself does `new Worker(new URL('./worker-tts.mjs', import.meta.url))`), while we *also* pass an explicit `workerModule` URL. Both exist in the build; which one the library uses depends on internal precedence. | `dist/` contains both | Medium |

**The fix is not a guess.** A staged diagnostic — load worker → fetch transformers.js
→ create endpoint → download model → infer one sentence → decode audio → read
visemes — turns "it doesn't work" into "stage 4 failed with this message". That is
the first thing to build, and it is small.

**Strategic consequence regardless of the cause:** a product that cannot speak
without a CDN and a 90 MB fetch is not £0-operational and not offline. Stage 4 of this
plan vendors transformers.js locally and precaches the model with an explicit progress
UI. If the licence forbids vendoring, that is a blocking finding, not a detail.

---

## 4. What "Roblox-inspired" should mean — and what it must not

**Take:** the visual language (blocky, chunky, readable silhouettes, saturated
palette, expressive simple faces), the *idea* that users author characters and worlds,
and the social-share energy of the output.

**Do not take:** any Roblox mesh, texture, avatar, brand asset or rig. Roblox's R6/R15
models are their IP and the platform's terms do not permit redistribution. We
re-implement the *aesthetic* with our own geometry.

This is not a limitation, it is the reason the project can exist: procedural blocky
avatars are ~200 triangles each, need no skinning, no texture downloads, and look
identical on every device. Six characters cost less than the current room.

---

## 5. Core architecture: the story compiler

```
prompt / user edits
        │
        ▼
  ┌───────────────┐   Story Graph (JSON)            ← the AI Director writes this
  │ Story Compiler│   cast[], sets[], beats[], shots[],
  └───────────────┘   actions[], dialogue[], camera[]
        │
        ▼
  ┌───────────────┐   Timeline Document (JSON)      ← the editor mutates this
  │  Scheduler    │   tracks[] → clips[] → keyframes
  └───────────────┘   + bindings: visemes, captions, beats
        │
        ▼
  ┌───────────────┐   Scene IR (per frame)          ← pure, content-hashed
  │  Renderer     │   active set, actors+poses, camera, layers
  └───────────────┘
        │
        ▼
   frames → VideoEncoder → muxer → MP4 (OPFS-backed, unbounded length)
```

The property that survives from today: **frame N is a pure function of the document
and N**. Everything new must preserve it, or incremental re-render and resume die.

**Rig design (the keystone decision).** Characters are hierarchies of rigid meshes —
head, torso, two upper arms, two forearms, two thighs, two shins, hands, feet —
parented into a joint tree. No `SkinnedMesh`, no bone weights, no skinning cost.
This is exactly how Roblox characters work visually, and it means:

- Animation = rotate joints over time. Cheap, deterministic, trivially blendable.
- Exploded-prop physics, ragdolls and cutaway gags become possible without a solver.
- A character is ~200 tris and ~15 draw calls, or one draw call with instancing per part type.

| Option | Verdict |
|---|---|
| `SkinnedMesh` + glTF rigs (Mixamo, CC0 packs) | Rejected as the core: asset downloads, licence bookkeeping, skinning cost, and Mixamo needs an Adobe account (a signup we cannot require). Kept as an *optional import* later. |
| Rigid-part procedural rig (chosen) | Zero assets, zero licence risk, cheapest to render, and the correct aesthetic. |
| Babylon.js instead of three.js | Rejected: three.js is already in the tree and well within budget for this scene complexity. |

---

## 6. Feature-by-feature

For each: **experience**, **technically**, **existing/OSS help**, **Android
feasibility**, **limits**.

### 6.1 Character creator
**Experience.** Pick a body (chunky, tall, small), slide proportions, choose skin,
hair, eyes, clothing pieces and colours, paint decals onto parts, save the result to
"My Cast". Reuse any saved character in any project.
**Technically.** A character is a JSON parameter set → a mesh hierarchy built from
parametric boxes with bevels, plus decal quads. Everything derives from the parameter
set, so save/load is trivial and an avatar is a few hundred bytes.
**Help.** three.js `BoxGeometry`/`ExtrudeGeometry`, `CanvasTexture` for decals.
Customisable avatars are a solved *shape* problem; nothing off-the-shelf fits our
data model, so this is ours (~1,200 lines).
**Android.** Yes — it is a handful of boxes in a small render target.
**Limits.** No morph-based faces; expression is rig-driven (brows, eyelids, mouth).

### 6.2 Environments and locations
**Experience.** Ten to fifteen authored sets: bedroom, street, school corridor, cafe,
forest, rooftop, stadium, space station. Each is a place to put a story, with a mood
preset and 2–4 camera-friendly angles.
**Technically.** Sets are JSON scene graphs of parametric props + a palette + lights +
fog. Authored by us, stored in the asset library, composed from a shared kit of props
so 15 sets do not mean 15× the work.
**Help.** three.js; CC0 prop packs (Kenney/Poly Pizza) can seed the kit if we import
glTF — optional, not required.
**Android.** Yes. Budget ≤ 60 draw calls per set, ≤ 60k tris.
**Limits.** No open-world streaming; sets are bounded stages, which is also why they
are cheap and fast.

### 6.3 Animation library
**Experience.** A grid of clips: idle, walk, run, sit, stand, wave, shrug, point, nod,
shake, laugh, clap, dance ×3, fall, get up, pick up, open door, talk gestures ×4.
Drag a clip onto a character in the timeline.
**Technically.** Clips are joint-quaternion curves sampled at fixed rate, authored as
JSON. A clip player evaluates curves, blends two clips by weight, and adds additive
layers (breathing, look-at). Root motion for walk/run writes to the actor transform so
locomotion moves the character through the set.
**Help.** Ours. CC0 packs exist (`kayquer/low-poly-characters-rigged-animated`, CC0-1.0)
but their skeletons differ; converting is more work than authoring 25 clips against
our own rig.
**Android.** Yes — sampling 15 joints is arithmetic; the cost is draw calls, not maths.
**Limits.** Authoring quality is the real work: 25 clips is ~2 days of animation
authoring and cannot be faked. Procedural walk cycles look robotic without hand
tuning of the knee/elbow phase.

### 6.4 AI Director
**Experience.** "A kid finds a glowing door in the school corridor and shows a friend."
→ a storyboard of 5–8 shots, a cast of 2, two sets, actions, camera moves and dialogue
lines, all editable. Regenerate a single beat. Change the tone (funny, tense, warm).
**Technically.** A deterministic planner: parse the prompt for entities, intents and
locations; select a beat template (setup → discovery → reaction → escalation →
resolution); fill shots from a shot grammar; bind actions and camera moves from a
library; write dialogue from templates with slot filling. Optional on-device LLM
(`mlc-ai/web-llm`, Apache-2.0) writes the *graph* as JSON, validated by the same
schema. No LLM = still works.
**Help.** `web-llm` (Apache-2.0) for the optional tier; JSON-schema validation is ours.
**Android.** The deterministic planner runs everywhere. An LLM needs WebGPU and a
~0.5B quantised model (300–500 MB) — viable on an S24-class device, tier-gated,
never required.
**Limits.** Rule-based direction produces competent, slightly generic stories. The
honest ceiling: it is a very good assistant, not a writer. It must never invent an
asset or action that does not exist — that is a hard validation gate.

### 6.5 Multiple scenes, transitions, camera angles
**Experience.** Scenes as cards; a cut, fade, wipe or match-cut between them; several
angles per scene, selectable per shot.
**Technically.** A project is `scenes[]`; each scene has a set, actors, and a shot
list. Transitions are compositor passes applied across a boundary (two scene renders
blended for N frames) — evaluated per frame, so they are re-renderable, unlike a baked
transition clip.
**Help.** Ours (shader passes).
**Android.** Yes. A transition costs two renders in the overlap frames only.
**Limits.** Memory: two full scenes live during a transition. Cap scene complexity,
not transition count.

### 6.6 Cinematic camera system
**Experience.** Shot presets — wide, medium, close-up, over-the-shoulder, low angle,
Dutch tilt, dolly-in, crane down, orbit, handheld — attached to shots, with an
auto-framing button per shot.
**Technically.** A camera rig is a data-driven target: position, look-at, focal length,
and a curve over the shot's duration (ease in/out, smoothstep). Auto-framing solves
the camera from actor bounding boxes and a composition rule (rule of thirds, headroom).
**Help.** Ours; `three.js` `CatmullRomCurve3` for moves.
**Android.** Yes.
**Limits.** Auto-framing is geometry, not cinematography — good enough for one and two
actors, weak for crowds.

### 6.7 Voice studio
**Experience.** Multiple voices, dialogue lines per character, per-line speed and
pause, subtitles generated from word timings, lip-sync from visemes, preview a line
without rendering.
**Technically.** Each line is an audio clip on a voice track bound to an actor; the
existing `synthesizeNarration` already returns PCM + visemes + word timings. Voices
are Kokoro voice packs; extend to a voice library with prosody presets.
**Help.** HeadTTS (MIT) over Kokoro-82M (Apache-2.0 weights), `piper` (MIT) and
`sherpa-onnx` (Apache-2.0) as fallbacks.
**Android.** Yes, but this is the most fragile area — see §3. It needs local vendoring
and precaching to be dependable.
**Limits.** Voice quality is fixed by the model; no cloning (safety and size). English
first; other languages need dictionaries and voices.

### 6.8 Mobile timeline with layers
**Experience.** Pinch to zoom, drag to scrub, tracks per actor and per voice, clip
blocks you can trim and drag, snapping with visible guides, one-thumb operation.
**Technically.** A virtualised track renderer over the document; gestures via
`use-gesture`; the timeline edits the Timeline Document, never the renderer.
**Help.** `use-gesture` (MIT), `zustand`/`immer` (MIT). No existing timeline fits a
phone; ours (~2,500 lines).
**Android.** Yes; the risk is layout thrash, solved by virtualisation.
**Limits.** Desktop parity is out of scope — we scale one interaction model.

### 6.9 Props, lighting, weather, VFX
**Experience.** Drop a prop, change time of day, add rain, snow, sparks, confetti,
fireflies, lens flare, put a spotlight on an actor.
**Technically.** Props are parametric meshes; lighting is a preset (key/fill/rim, sky
colour, fog); weather is a particle system with a seeded PRNG; VFX are shader passes
and sprite systems.
**Help.** three.js.
**Android.** Yes with caps: ≤ 2,000 particles, one dynamic shadow map at 1024².
Weather is the most expensive item here and the first to be tier-gated.
**Limits.** No volumetric fog, no real global illumination; we fake with gradients.

### 6.10 Asset and project library
**Experience.** "My Cast", "My Worlds", "My Clips", "My Projects" — everything
reusable, everything local, everything exportable as a `.bsproj`.
**Technically.** Content-addressed JSON assets in OPFS with an IndexedDB index;
projects reference assets by hash; export zips document + referenced assets.
**Help.** `idb` (ISC, already used), OPFS.
**Android.** Yes; quota management matters and must be preflighted.

---

## 7. Data model (sketch)

```ts
type Character = { id, name, body: 'chunky'|'tall'|'small',
  palette: Record<string,string>, proportions: Record<string,number>,
  clothing: ClothingPiece[], decals: Decal[], face: FaceParams };

type Clip = { id, name, jointCurves: Record<Joint, Keyframe[]>, loop: boolean,
  rootMotion?: 'none'|'forward', durationMs };

type Actor = { id, characterId, transform, tracks: { clipId, startMs, blend }[] };

type Shot = { id, sceneId, startMs, durationMs, cameraId, actors[], dialogueIds[] };

type Scene = { id, setId, actors[], shots[], lighting, weather, transitions[] };

type Project = { schema: 1, seed: number, scenes: Scene[], cast[], voice[], assets[] };
```

Note what is *not* here: no pixels, no meshes, no audio blobs — only references. That
is what makes projects small, diffable and cheap to re-render.

---

## 8. Staged plan

Each stage ends in something watchable and independently shippable.

**Stage 0 — Fix what is broken (1–2 days).** TTS staged diagnostic and repair;
vendored transformers.js; precached model; remove the duplicate-worker ambiguity;
prove narration end-to-end in an export. *Gate: a phone produces an MP4 with working
speech and moving lips.*

**Stage 1 — The Cast & Camera update (the visible leap).** Rigid-part procedural
avatar + 6-set kit + 8 animation clips (idle, walk, run, wave, sit, talk, nod, point)
+ shot list with 5 camera presets + cut between 2 sets + 2 characters on screen.
*Gate: a 30-second, three-shot, two-character, two-location clip that looks
deliberately made rather than a test.* **This is the first upgrade that makes
BLOCKSTUDIO look like a different product**, because it simultaneously introduces a
cast, locomotion, cuts and a set — the four things whose absence reads as "static".

**Stage 2 — Timeline and document (3–5 days).** Document model, undo, autosave, touch
timeline, layers per actor/voice, trim and drag. *Gate: build the Stage 1 clip entirely
in the UI, without code.*

**Stage 3 — Character creator and library (3–4 days).** Parametric creator, saved cast,
set library, asset store in OPFS. *Gate: create an avatar, save it, reuse it in a
second project.*

**Stage 4 — Voice studio and dialogue (3–4 days).** Multi-voice dialogue, per-line
regeneration, subtitles from word timings, audio ducking. *Gate: two characters
converse with distinct voices and correct captions.*

**Stage 5 — The AI Director (4–6 days).** Story Graph schema, deterministic planner,
storyboard UI, regenerate a beat, optional on-device LLM. *Gate: one prompt produces an
editable 6-shot storyboard that renders without manual fixes.*

**Stage 6 — Cinema pass (4–6 days).** Transitions, 6 more camera moves, props, weather,
VFX, lighting presets, beat-synced cutting. *Gate: a 90-second story with 8 shots,
2 locations and a transition.*

**Stage 7 — Export at length (2–3 days).** OPFS-backed streaming mux, unbounded
duration, incremental re-render, variants. *Gate: a 5-minute export completes on a
phone without exhausting memory.*

Ordering rationale: Stage 1 buys the most visible change per day of risk, and it is
possible *before* the document model exists because the scene can be constructed in
code for the gate. Stage 2 then makes it editable. Doing the timeline first would mean
building an editor for a renderer that still only draws one man in a room.

---

## 9. Performance budget (S24 FE, 720p30)

| Metric | Budget | Why it is achievable |
|---|---|---|
| Draw calls per frame | ≤ 120 | rigid parts batched per material; instanced props |
| Triangles | ≤ 120k | blocky geometry is tiny |
| Skinned meshes | 0 | rigid hierarchy by design |
| Actors on screen | 6 | 6 × 15 joints, no skinning |
| Export, 90 s | ≤ 90 s | measured in M1; 3D cost is geometry, not pixels |
| Memory ceiling | 1 GB | assets are JSON; only textures are large |
| Cold start | ≤ 2.5 s | no model download for the core experience |

---

## 10. Licensing ledger

| Component | Licence | Use |
|---|---|---|
| three.js | MIT | renderer |
| rigid avatar geometry, all clips, all sets | ours | no third-party rights |
| Kokoro-82M weights (via HeadTTS) | Apache-2.0 | TTS; CC BY attribution for training corpora |
| HeadTTS | MIT | TTS plumbing |
| transformers.js | Apache-2.0 | **must vendor locally** — currently CDN-loaded |
| web-llm (optional) | Apache-2.0 | on-device LLM tier |
| piper / sherpa-onnx (reserve) | MIT / Apache-2.0 | TTS fallback |
| glTF import (optional) | three.js GLTFLoader, MIT | user's own assets |
| Roblox assets | **not used** | never |
| Mixamo | account required | rejected |
| Kenney / Poly Pizza props | CC0 | optional set kit |

---

## 11. Risks

| Risk | Severity | Mitigation |
|---|---|---|
| TTS root cause still unproven | High | Stage 0 diagnostic before anything else |
| Animation authoring quality | High | hand-tune 8 clips for Stage 1, not 25 mediocre ones |
| Worker WebGL2 unavailable (M1 open question) | High | rigid parts keep main-thread rendering viable |
| Scope: this is a 4–6 week build | High | stage gates; each stage ships |
| Timeline + document model is the largest single chunk | Medium | Stage 2, after the visible win |
| Auto-framing looks amateur | Medium | shot presets first, auto-framing as an assist |

---

## 12. Immediate next actions

1. **Stage 0 diagnostic** — settle the TTS failure with evidence, not guesses.
2. Vendor transformers.js and precache the model so speech is offline and £0.
3. Start Stage 1 with the rig and the camera, because a cut between two shots is the
   cheapest possible proof that this is now a story studio.

The one decision I need confirmed: **Stage 1 as specified** — two characters, two sets,
eight clips, five camera presets, cuts — as the next build, before the timeline and
before the creator. Everything else in this document is sequenced behind it.
