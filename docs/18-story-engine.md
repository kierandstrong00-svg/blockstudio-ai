# 18 · The story engine — how "any video" actually works

Status: **built, deployed, verified at the logic layer only.** No pixel of this has been
seen on a phone yet.

## The change

Before this, BLOCKSTUDIO could render exactly one hand-placed story. Everything — which
character stood where, which camera, how long each beat lasted — was written out by hand
in `story.ts`. That is a demo, not a tool.

Now there is a compiler. You write narration lines; the video is generated.

```ts
{ text: 'A boy named Tomas wound every clock in the square.', set: 'town',
  cast: ['child', 'clockmaker'], action: 'walk', line: 'A boy named Tomas…' }
```

`compileStory()` turns a list of those into scenes, shots, actor cues, cameras and
caption cues. That output is the same `Story` shape the engine already knew how to render,
so nothing downstream had to change — the renderer, the exporter and the MP4 muxer are
untouched.

## What the compiler decides

| Decision | Rule | Why |
| --- | --- | --- |
| Scene boundary | Consecutive lines sharing a `set` | Sets are expensive to swap; narration is cheap |
| Beat length | `words / 196 wpm`, floor 1.5 s | 196 wpm and 2.04 s/beat measured off the reference Short (docs/17) |
| Split long beats | > 3.6 s becomes two shots at 55/45 | A 5-second static shot reads as broken, not calm |
| Framing | 6-preset rotation seeded per shot, never repeats the previous | Cut rhythm without randomness |
| Opening of a scene | Always `wide` | Re-establish space after a set change |
| Lead mouth | Alternates `talk` / `idle` per line | Reads as speech without real visemes |
| Walk / run lines | Lead moves to the opposite flank over the beat | Blocking follows the verb |
| Two-handers | Everyone else faces the lead | Nothing looks like it's addressing the void |
| Captions | One cue per line, +60 ms in, −140 ms out, min 500 ms | Contiguous, no flicker, never a silent gap |

## What else landed

- **Burned-in captions.** A 1024×512 2D canvas is drawn per cue and composited as a
  texture over the frame after the post pass. Not optional: the reference format is
  watched muted in a feed.
- **Crowds.** One `InstancedMesh` per scene, seeded placement in the rear band of the
  set, up to 48 figures. This is where a rigid-part rig actually beats skinned-mesh
  competitors — a crowd of boxes is cheap.
- **Two new sets** — a town square with a clock tower, and a clockmaker's workshop.
- **Two new cast members** — a child and a soldier (5 total, 3 heights).
- **A story shelf.** Stories are compiled at import and selected in the UI; the choice
  travels to the render worker, so the export and the preview are the same video.

## What is verified

`npm run verify:story` — 41 checks, all passing. Per story: valid scenes, 20–240 s
length, 18–45 shots/min, ≥4 distinct cameras, captions inside the story and contiguous
within 400 ms, crowd presence where declared, plus a full per-frame evaluation of a
compiled story. `npm run build` green, `npm run verify:mux` produces a real MP4.

## What is not verified

Everything visual. There is no GPU in the build environment, so:

- new sets, characters, crowds and captions have **never been looked at**;
- caption legibility at 720×1280 on a 6.4-inch screen is **unknown**;
- frame rate and thermal behaviour for a 58-second export on the S24 FE are **unknown**;
- worker WebGL2 on the device is still reported unknown;
- **narration does not work**, so the video is currently silent with captions carrying
  it. This is a known blocker, not a finished feature.

A green build is not a device test. The next honest data point has to come from the
phone.
