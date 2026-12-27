# 16 · Stage 1 — what was built and what has actually been tested

Status: **implemented, verified at the data/logic layer, NOT visually verified.**
I have not seen a single rendered frame of this. There is no GPU in the build
environment, so the only honest claim is the one below.

---

## 1. What exists now

The renderer no longer draws a scene. It draws a **story** supplied as data.

| Module | Purpose | Depends on three.js? |
|---|---|---|
| `src/stage/types.ts` | Story, scene, shot, clip, character types | no |
| `src/stage/catalog.ts` | Characters, set ids, camera presets, walkable bounds | no |
| `src/stage/rig.ts` | Rigid-part avatar built from a CharacterSpec | **yes** |
| `src/stage/clips.ts` | 11 animation clips as pure functions of time | no |
| `src/stage/sets.ts` | 2 environments built from a shared prop kit | **yes** |
| `src/stage/camera.ts` | 6 cinematic camera presets, pure maths | no |
| `src/stage/story.ts` | **The 30 s demo as pure data** | no |
| `src/stage/director.ts` | Story + time → everything needed to draw a frame | no |
| `src/engine/stageEngine.ts` | Applies the director's output, renders, transitions | **yes** |

The split is deliberate: everything that decides *what happens* is three-free and
runs in Node under test. Only the two modules that touch geometry depend on the
renderer. That is what makes the next stage cheap — adding a character, a clip, a
set or a whole story never requires touching the engine.

---

## 2. Acceptance criteria, honestly assessed

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 1 | Two genuinely different, customisable characters | **Built** | Maya (slim, bob, blue) and Theo (chunky, spikes, orange) differ in build, height, palette, hair. Customisation is a `CharacterSpec` object; a third (Nia) exists unused in the catalog to prove it is data. |
| 2 | Two distinct environments | **Built** | Corridor (lockers, doors, strip lights, posters, bench) and rooftop at dusk (parapet, skyline, water tank, antenna, crates). Each has its own lights and fog. |
| 3 | At least eight usable animations | **Built** | 11 clips: idle, walk, run, wave, talk, nod, point, sit, dance, cheer, look. Asserted ≥8 by test. 9 appear in the demo. |
| 4 | Five working camera presets | **Built** | 6: wide, medium, closeup, overShoulder, lowAngle, orbit. Asserted ≥5 distinct presets used across the demo. |
| 5 | Multiple shots with actual scene cuts | **Built** | 11 shots across 2 scenes; every shot boundary is a hard cut except the scene boundary. Asserted ≥8 distinct shots. |
| 6 | Characters move around, not animate in place | **Built** | Both characters travel to new positions in both scenes via cue interpolation with smoothstep easing. Asserted: ≥2 actors move >0.5 m in the first third of the story. |
| 7 | Actions, camera and transitions driven by structured data | **Built** | `story.ts` is data only. The validator rejects unknown clips, characters, sets, camera presets, out-of-bounds positions, gaps in shot coverage, and non-contiguous scenes. |
| 8 | A 30-second demonstration story | **Built** | `DEMO_STORY`: 30 000 ms, 2 scenes, 11 shots, 2 characters, 11 clips, crossfade in, fade out. |

**The important caveat:** "built" here means *the code and data exist and pass the
logic tests*. It does **not** mean it looks right. Framing, pose quality, lighting
balance and whether the camera crops someone's head are uninspected.

---

## 3. What was actually tested

Run in this environment, all passing:

- `npx tsc --noEmit` — **clean**.
- `npm run build` — **succeeds**, 17-file artefact.
- `npm run verify:mux` — **20/20**. The muxing path is untouched and still proven
  against real muxer output, including the device-side validator cross-checks.
- `npm run verify:story` — **22/22**, exercising the story and director across all
  900 frames at 30 fps, and constructing the real rigs and sets headlessly
  (three.js builds geometry without a WebGL context, so this catches empty meshes,
  NaN transforms and a missing mouth — the bugs that would otherwise show up as a
  blank canvas on the phone):

```
PASS  story validates                    [no problems]
PASS  two scenes                         [2]
PASS  at least two characters            [4 actor instances]
PASS  animation library has at least eight clips  [11 clips]
PASS  every sampled instant resolves to a scene   [scene-1, scene-2]
PASS  at least 8 distinct shots (cuts happen)     [11 shots]
PASS  at least 5 distinct camera presets used     [wide, medium, overShoulder, closeup, orbit, lowAngle]
PASS  at least 8 distinct clips appear on screen  [cheer, dance, idle, look, nod, point, talk, walk, wave]
PASS  no NaN geometry                    [0]
PASS  actors stay in bounds              [0]
PASS  camera stays at a sane distance    [1.82–6.80 m]
PASS  characters travel across the set   [2 actors moved > 0.5 m]
PASS  crossfade blends two scenes        [mix=0.44]
PASS  crossfade completes                [secondary cleared]
PASS  outro fades to black               [fadeOut=0.78]
PASS  evaluation is deterministic        [identical]
PASS  out-of-order evaluation matches forward evaluation
PASS  every character builds a valid rig        [3 characters]
PASS  every set builds with props and bounds    [2 sets]
PASS  estimated draw calls per frame within budget  [52 set + ~60 character meshes]
```

Measured geometry: each character is 12 joints, 24–26 rigid meshes, 288–312
triangles. The corridor is 41 meshes / 492 triangles; the rooftop 52 / 624. A frame
of the demo is therefore roughly 112 draw calls — inside the 140 budget set in
`docs/14` §9, and cheap enough that the main-thread fallback remains viable if the
worker's WebGL turns out to be unavailable.

The last two matter most architecturally: a resumable render evaluates frames out
of order, and it must still produce the same result. That property survives the
rewrite.

Also verified by CI on deploy: the built site serves every asset with correct MIME
types, and the deployment asserts its own correctness before hand-over.

---

## 4. What has NOT been tested

| Not tested | Why | How it gets settled |
|---|---|---|
| **Any rendered pixel** | No GPU in this environment | You open the page and watch the preview |
| Visual quality of poses/framing | Same | Same |
| Frame rate on the S24 FE | No device | The report's `msPerFrame` after a render |
| Worker WebGL2 with render targets | Unproven since M1 | A 30 s render on the phone |
| Thermal behaviour over 900 frames | No device | Watch for `msPerFrame` climbing |
| 30 s export completing | No device | The render test at 30 s |
| Narration/lip-sync | TTS still failing | `Diagnose TTS` first |

**Risks I expect on first viewing**, in likelihood order:

1. **Framing.** Camera presets are computed from the subject's position and
   facing. A character who turns mid-shot may end up off-centre or cropped. This
   is a tuning job once I can see it.
2. **Pose quality.** The clips are authored blind — hand-written angle curves with
   no visual feedback. Walk and run are the most likely to look wrong (feet
   sliding, knees bending the wrong way).
3. **Scale.** Characters are ~1.6 m against sets built in metres; the wide shot may
   make them small.
4. **The 900 ms crossfade holds the outgoing scene's last frame**, so it will look
   like a still image fading out. That is a deliberate simplification, not a
   defect, but it may not read well.
5. **Interpenetration** with props (bench, crates) at cue endpoints.

---

## 5. Preserved, as required

- **MP4 export path untouched**: same worker, same muxer, same chunk store, same
  resume. `verify:mux` still passes 20/20.
- **Interruption/resume** unchanged — the story is a pure function of frame index,
  so resuming mid-story is frame-exact.
- **Capability probe, narration plumbing, TTS diagnostic, report and summary
  export** all intact.
- The old single-scene engine (`engine.ts`, `character.ts`, `postfx.ts`) is left in
  the tree, unused and unreferenced. Nothing imports it, so it costs nothing in the
  bundle; it is kept only so the previous behaviour remains readable.

---

## 6. How to look at it

1. Open the site. The **Live preview** now loops the full 30-second story at
   reduced size — no render needed to see whether the direction works.
2. Watch specifically for: does Maya walk in and stop in frame; does the camera
   change at 3 s, 5.2 s, 7.6 s, 9.8 s; does the rooftop crossfade at ~13 s; do both
   characters move again there; does it fade out at the end.
3. Then run a **30 s render** with narration off and check the MP4 on the phone.

Nothing about Stage 2 should start until you have seen the preview and told me
what actually looks wrong. The list in §4 is my guess at what will need fixing;
your eyes are the real test.
