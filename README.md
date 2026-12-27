# blockstudio-ai

Private AI-powered Roblox-style 3D storytelling studio — shorts-studio renderer.

Renders vertical (9:16) narrated Shorts with karaoke captions, modelled on the
reference format (Bloxy Productions' "You Fake You Become" / "Watch Your Brother!"
and Ash's "In This Town" speed-clock Short):

1. **Cold-open world rule** in the first line ("In this world, if you…")
2. **Three proof vignettes** that show the rule (place + actor + effect)
3. **Named hero + named sidekick + one recurring prop** (hat / little red chair / speed dial)
4. **Escalation → midpoint twist → climax → payoff** that callbacks the opening
5. **Day → sunset → dusk** visual arc, with the sun going down as the trigger
6. Runtime in the reference band: short ≈85–100s, standard ≈110–130s, long ≈145–165s

## Usage

```bash
pip install numpy pillow edge-tts   # plus ffmpeg on PATH (or an executable bin/ffmpeg)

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
`--length short|standard|long`, `--seed`, `--voice` (edge-tts; default depends
on style), `--rate`, `--music FILE` (ducked under narration, loudnorm −14 LUFS),
`--scenes-dir DIR` (per-line images `001.jpg`, `002.png`, …), `--strict`
(fail on lint warnings), `--output` / `--output-dir` (default `output/<title>.mp4`).

## Quality gates

Every script is linted before rendering (`--dry-run` prints the findings):
word-count/runtime band per length, hook length + world-rule cold open,
≤20-word punchy lines, required beats, payoff callback to the opening, and
first-person pronoun consistency. `--strict` turns warnings into failures.

## GitHub Actions

`.github/workflows/make_short.yml` is a `workflow_dispatch` that installs
ffmpeg + fonts-dejavu-core and `numpy pillow edge-tts` on `ubuntu-latest`,
runs `cli_render.py` with the dispatched inputs (low-heat by default), and
uploads `output/*.mp4` as the `short-video` artifact.

## ffmpeg resolution

`FFMPEG` prefers an executable `bin/ffmpeg`, then falls back to
`shutil.which("ffmpeg") or "ffmpeg"` — the bundled binary often loses its
executable bit when committed from Windows. `FFMPEG_BIN`/`FFPROBE_BIN` env
vars override both.

## Known limitation (visuals)

The built-in scenes are procedural 2D blocky-figure cards (Pillow) with camera
moves — they carry the captions, pacing and sun-down arc, but they are **not**
3D Roblox renders. For the full reference look, render scenes in Roblox
Studio/Blender and drop them in with `--scenes-dir` (or per-line `scene`
fields in `--script-json`); the pipeline then animates, captions and mixes
those images instead. edge-tts needs outbound network access to Microsoft's
speech endpoint (available on GitHub runners).
