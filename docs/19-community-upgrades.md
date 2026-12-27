# 19 · What the open-source ecosystem actually offers us

Status: survey plus the upgrades it justified. Everything shipped here is
**written in-house** — no new dependency was added, and the bundle did not grow.

## The rule I applied

The standing constraints decide this before taste does: £0, on-device only,
published publicly. So a candidate has to be (a) permissively licensed, (b)
shippable inside a web page, (c) small enough for a phone, and (d) verifiable
without a GPU. Anything that cannot be checked here would be a blind swap of a
working part, which is worse than not doing it.

## The survey

Checked against the GitHub API, licence and last-push date included.

| Project | Licence | What it is | Verdict |
| --- | --- | --- | --- |
| [Vanilagy/mediabunny](https://github.com/Vanilagy/mediabunny) 7.7k★ | MPL-2.0 | TypeScript media toolkit; the successor to `mp4-muxer`, which we already use | **Adopt later.** It is the right base for muxing a narration AAC track alongside video. Not swapped this turn: export works today and I cannot test a swap without a device. |
| [hexgrad/kokoro](https://github.com/hexgrad/kokoro) 11.1k★ | Apache-2.0 | Kokoro-82M, the 82M-parameter TTS everyone is reaching for | **The narration candidate.** Commercial use welcomed. Weakness: it emits audio, not word or viseme timings, so captions and lip-sync need a second pass. |
| [k2-fsa/sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) 16.9k★ | Apache-2.0 | ONNX speech stack with a WASM build; TTS, VAD, alignment | **Best fit for narration.** Runs offline in the browser, supports Kokoro and Piper voice formats, and some models expose word-level timestamps — which is exactly what the caption track and the mouth rig need. Needs its own spike on the phone. |
| [rhulha/StreamingKokoroJS](https://github.com/rhulha/StreamingKokoroJS) 371★ | Apache-2.0 | Kokoro-82M streaming in the browser | Useful reference for chunked playback; superseded by sherpa-onnx for our pipeline. |
| [OHF-Voice/piper1-gpl](https://github.com/OHF-Voice/piper1-gpl) 6.8k★ | **GPL-3.0** | Piper TTS, tiny fast voices | **Rejected.** Copyleft on a shipped engine, for videos published publicly. The voice quality is not worth the licence argument. |
| [ayutaz/piper-plus](https://github.com/ayutaz/piper-plus) 256★ | MIT | Piper inference in C++/Rust/npm/WASM | Fallback if a <30 MB voice is needed; sherpa-onnx is the better-maintained path. |
| [jipraks/yt-short-clipper](https://github.com/jipraks/yt-short-clipper) 1.1k★ | MIT | Turns long videos into 9:16 clips with AI highlight detection | No code taken, but it validates the pipeline shape: transcribe → find beats → cut. |
| [nicolaigaina/ai-video-captions](https://github.com/nicolaigaina/ai-video-captions) 82★ | MIT | Animated caption styles | Confirmed the styling we just implemented: a few words at a time, one word picked out, heavy outline. |
| [three.js](https://github.com/mrdoob/three.js) | MIT | Already a dependency (0.188) | Its addon passes (`OutlinePass`, `EffectComposer`) are available without a new package, but a full post chain costs mobile frames we would rather spend on shots. |

## What I took: technique, not code

### 1. Captions were the wrong shape — literally

The caption canvas was 1024×512 and drawn onto a full-screen quad. On a 720×1280
frame that stretched the type **3.5× vertically**. Every caption was a distorted
smeared outline of what it should have been, and no test could see it because no
test could see pixels.

The canvas is now created at the exact frame size, and the type is laid out for a
9:16 frame:

- two or three words at a time, broken at word limit **or** punctuation;
- the word being spoken picked out in accent `#ffd93d`, the rest white;
- 0.2 em black outline plus a soft shadow, so it survives a bright sky;
- a 160 ms scale-and-rise entrance so a chunk lands with intent;
- bottom third, centred at 70% of frame height — inside the safe area, not under
  the phone's own UI.

Word timings are estimated from word length while narration does not exist. When
TTS lands, it replaces the `words` array on each cue and **nothing else changes**:
the renderer only ever reads word timings.

### 2. Characters can act

Faces were eyes that blinked and a mouth that scaled. No brows — so no
expression. Each rig now has brow pivots and pupils, and a `mood` on every line
of a script drives them:

| Mood | Brows | Mouth rest |
| --- | --- | --- |
| neutral | flat | closed |
| happy | raised, outer up | wide smile |
| sad | inner up | narrow, drooped |
| tense | lowered | tight |
| angry | inner down (the /\ shape) | thin |
| fearful | raised high | open |

Plus **eye contact**: in a closeup, medium or low angle, the subject turns neck
and head toward the lens, clamped to what a neck can do, with the pupils
following. Only the actor the shot is framed on does this — otherwise the frame
fills with people staring at the camera.

### 3. The camera is not on a tripod

Two detuned sine waves give a ~1 cm drift that never obviously repeats. It is a
pure function of time, so a frame renders identically on resume — important,
because the export is resumable in chunks.

### 4. The crowd is not scenery

Figures now vary in height and take their colour from a spread of desaturated
tones, and every figure sways and breathes on its own phase. Static props of
identical colour read as set dressing; variation reads as people.

### 5. A third story

`Two Minutes Late` — the school bell that runs two minutes fast, and the boy who
used it as grace. Twelve lines, two sets, 47 s. It exists to prove the shelf is a
shelf: three scripts, one compiler, no engine changes.

## Verified

`npm run verify:story`: **58/58**. New checks cover the caption track (word
timings present, ordered, inside their cue, text matching the cue exactly, no
chunk over three words, every 100 ms of a cue resolving to a real chunk) and
expression (every actor frame carries a known mood, every compiled story uses
more than one, every shot has a subject present in its scene).

## Still not verified

No pixels. None of the caption typesetting, the brow shapes, the drift or the
crowd variation has been seen on a screen. The aspect bug proves the point: a
layout can be wrong for weeks while every test passes. This needs the phone.
