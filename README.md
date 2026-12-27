# blockstudio-ai

Private AI-powered Roblox-style 3D storytelling studio — shorts-studio renderer.

**Status: procedural-2D scaffold.** The pipeline (story → narration → music mix →
karaoke-captioned mp4) works end-to-end, but the built-in visuals are flat 2D
blocky-figure cards, not 3D Roblox renders, and output should be treated as a
draft/scaffold until real scene renders are supplied via `--scenes-dir`.

Renders vertical (9:16) narrated Shorts with karaoke captions, modelled on the
reference format (Bloxy Productions' "You Fake You Become" / "Watch Your Brother!"
and Ash's "In This Town" speed-clock Short):

1. **Cold-open world rule** in the first line ("In this world, if you…")
2. **Three proof vignettes** that show the rule (place + actor + effect)
3. **Named hero + named sidekick + one recurring prop** (hat / little red chair / speed dial)
4. **Escalation → midpoint twist → climax → payoff** that callbacks the opening
5. **Day → sunset → dusk** visual arc, with the sun going down as the trigger
6. Runtime in the reference band: punchy ≈45–65s, short ≈90–102s, standard ≈121–134s, long ≈155–167s (150wpm estimates; actual varies with voice/rate)

## Usage

```bash
pip install -r requirements.txt   # pinned; plus ffmpeg/ffprobe on PATH (or a validated executable bin/ffmpeg)

# Built-in premise pack, low-heat render:
python cli_render.py --preset default --rule fake-real --style first \
    --length standard --seed 42 --title "You Fake You Become" --cool

# Other packs / free-text rule:
python cli_render.py --rule watched --style third --length long --seed 7
python cli_render.py --rule "In this town, every shadow follows its owner home."

# Your own script (path or inline JSON; lines can carry beat/scene fields):
python cli_render.py --script-json scripts/my_short.json --title "My Short"

# Plan + script-quality lint only (no ffmpeg/TTS needed):
python cli_render.py --dry-run --rule speed-clock --style first --length short
```

`--cool` / `--low-heat`: caps the canvas at 720×1280 (no 4K scale upscale),
single-pass caption burn, ultrafast x264, `-threads 2`.

Options: `--preset default|cinematic|fast`, `--style first|third`,
`--length punchy|short|standard|long`, `--seed`, `--voice` (edge-tts; default depends
on style), `--rate`, `--music FILE` (mixed under narration at reduced level; loudnorm target −14 LUFS, single-pass),
`--scenes-dir DIR` (per-line images `001.jpg`, `002.png`, … or video clips `001.mp4`, looped and cover-cropped),
`--sfx-dir DIR` (optional per-beat SFX `hook.wav`, `climax.mp3`, …; skipped if missing unless `--strict`), `--strict`
(fail on lint warnings), `--output` / `--output-dir` (default `output/<title>.mp4`).

## Quality gates

Every script is linted before rendering (`--dry-run` prints the findings):
word-count/runtime band per length, hook length + world-rule cold open,
≤20-word punchy lines, required beat presence *and ordering*, payoff callback
to the opening, and first-person pronoun consistency. `--strict` turns
warnings into failures. Script JSON is type-validated (no empty or
non-string lines). Karaoke highlighting uses real edge-tts WordBoundary
timings (character-weight estimation only for silent-audio fallback).

## GitHub Actions

.github/workflows/make_short.yml` is a `workflow_dispatch` that installs
ffmpeg + fonts-dejavu-core and the pinned `requirements.txt` on `ubuntu-latest`,
runs `cli_render.py` with the dispatched inputs (including optional `music`,
`scenes_dir` and `sfx_dir` repo-relative paths; low-heat by default), caches
pip downloads and TTS speech/timings, and uploads `output/*.mp4` plus the
`manifest.json`/`captions.srt` sidecars as the `short-video` artifact
(7-day retention, actions pinned to commit SHAs; pip/TTS caches keyed
separately). `.github/workflows/ci.yml` runs the pytest suite on PRs.

## ffmpeg resolution

`FFMPEG` prefers a `bin/ffmpeg` that provably runs (cached `-version` check,
not just the executable bit — a Windows PE committed with `+x` would otherwise
pass on Linux and fail at exec time), then falls back to
`shutil.which("ffmpeg") or "ffmpeg"`. ffprobe is derived sibling-first from
the resolved ffmpeg, with an `ffmpeg -i` stderr duration fallback when
ffprobe is absent. `FFMPEG_BIN`/`FFPROBE_BIN` env vars override both. A
bundled DejaVu font (`assets/`) is the cross-platform caption fallback.

## Development

```bash
pip install -r requirements.txt
python -m pytest -q   # unit suite incl. parser parity, binary fallback, WordBoundary, mix graph
```

## Known limitation (visuals)

The built-in scenes are procedural 2D blocky-figure cards (Pillow) with camera
moves — they carry the captions, pacing and sun-down arc, but they are **not**
3D Roblox renders and do not match the reference videos' visual quality. For the full reference look, render scenes in Roblox
Studio/Blender and drop them in with `--scenes-dir` (or per-line `scene`
fields in `--script-json`); the pipeline then animates, captions and mixes
those images instead. edge-tts needs outbound network access to Microsoft's
speech endpoint (available on GitHub runners).
