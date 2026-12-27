# 20 · The studio, and narration done properly

Status: **built and deployed.** Verified at the logic layer only — no pixels and no
audio have been produced on a phone yet.

## What changed

The app was a device-proof harness: one hand-built story, a render button and a
report. It is now a studio that does the thing the product is for.

### 1. Pick a story, or write one

The shelf lists the three written stories and yours. Underneath it is an editor:
one narration line per beat, and for each line a place, an action, a mood, how
many people are in the crowd, and which characters are in it. That is the entire
authoring surface — no timeline, no keyframes.

Every edit is recompiled as you type (debounced), so the duration, scene count and
shot count update immediately, and the preview renders what the current words
produce. Stories are kept in `localStorage`, so your script survives a reload.

The compiler is unchanged: it still decides the shots, the camera rotation, the
blocking and the captions. Writing a story is writing sentences.

### 2. Custom stories reach the renderer

`JobSpec` gained an optional `story`. A story the user wrote — or one recompiled
against a narration track — cannot be found by id in the shelf, so it is sent to
the worker whole. It is plain data, so it survives structured cloning.

### 3. Narration is per line, and the picture follows the voice

This was the real architectural gap. The old path spoke an entire script in one
call and let the video be as long as the audio. The picture is cut to the
*script's* beats, and those beats are estimates, so within a few sentences the
captions and the voice describe different moments.

The new flow:

```
for each line → synthesise → measure its duration
              → compileStory(script, durations)   ← the picture is rebuilt
              → lay the clips onto one track at their beat starts
              → offset visemes and word timings into story time
```

After that, "the caption at 12.4 s" and "the word being spoken at 12.4 s" are the
same instant by construction, and the exported MP4 has an audio track exactly as
long as the video.

Supporting changes:

- `openNarrationSession()` — one connected model for the whole script, instead of
  reconnecting (and re-downloading) per line.
- `alignNarrationToStory()` — pure function, no Web Audio: planar Float32 in,
  planar Float32 out, so it is testable in Node.
- Overruns are counted and logged rather than silently truncated.
- Measured beats get a 260 ms tail of air, so lines do not collide.

### 4. The model download was wrong

The model repo publishes eight quantisations. We were asking for `fp32` on WebGPU
(**326 MB**) and `uint8` on the wasm fallback (**177 MB**). Both are real files, both
would have worked, and both are absurd on mobile data.

`q8f16` is **86 MB** and exists specifically to fix the vocoder's `ConvTranspose`
operations for ONNX Runtime's WebGPU provider — it is the file this model was
repackaged to provide. The wasm fallback now asks for `model_quantized.onnx`
(**92 MB**). That is a 3.8× reduction in the first-run download.

The diagnostic also gained a stage that HEADs the exact two weight files, because
asking for a quantisation the repo does not publish is a 404 that looks
indistinguishable from "narration is broken".

## Verified

| Suite | Result |
| --- | --- |
| `npm run verify:story` | **58/58** — story structure, pacing, captions, expressions, sets, cast |
| `npm run verify:narration` | **20/20** — measured beats fit their speech; the track spans the story; every line starts exactly at its caption; stereo widens the mix; nothing is lost; overruns are counted; visemes and word timings move into story time; an overrun cannot grow the video |
| `npm run verify:mux` | real MP4, inspected |
| `npm run build` | green |

All three suites now run in CI before the deploy, so a broken compiler or aligner
cannot reach the phone.

## Still not verified, and why

- **Pixels.** No GPU here. The caption typesetting, the brows, the crowd and the
  handheld drift have never been seen on a screen.
- **Audio.** No model can be downloaded here (the environment cannot reach the
  model host), so the narration path is verified structurally: the arithmetic that
  places speech on the timeline, not the sound itself.
- **Frame rate and thermals** on the S24 FE for a 60-second export.
- **The M1 six-criteria device test** is still owed, and it is still yours to run.

A green suite means the logic is sound. It does not mean the video looks or sounds
right. That verdict only comes from the phone.
