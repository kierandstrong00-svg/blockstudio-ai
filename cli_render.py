#!/usr/bin/env python3
"""cli_render.py -- command-line entry point for shorts-studio renders.

This is what .github/workflows/make_short.yml calls. Keep these flags in sync
with render.build_parser() (render.py doubles as a CLI too).

Story quality bar (see render.py): cold-open world rule, three proof vignettes,
named hero + sidekick + recurring prop, escalation -> midpoint twist -> climax
-> callback payoff, day->sunset arc, karaoke captions, single-pass loudnorm (target -14 LUFS).
"""

from __future__ import annotations

import argparse
import json
import sys

from render import RenderConfig, render_short


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="cli_render.py",
        description="Render a shorts-studio Short (story -> narration -> karaoke-captioned mp4).",
    )
    p.add_argument("--preset", default="default",
                   help="Render preset: default (720x1280) | cinematic (1080x1920) | fast (540x960)")
    p.add_argument("--rule", default="fake-real",
                   help="Premise pack: fake-real | watched | speed-clock, or a free-text world-rule sentence "
                        "to use as the opening line")
    p.add_argument("--style", choices=["first", "third"], default="first",
                   help="Narration person: first-person narrator, or third-person named hero")
    p.add_argument("--length", choices=["punchy", "short", "standard", "long"], default="standard",
                   help="Runtime band (estimated at 150wpm: punchy ~45-65s, short ~90-102s, "
                        "standard ~121-134s, long ~155-167s)")
    p.add_argument("--seed", type=int, default=42, help="Deterministic story/scene seed")
    p.add_argument("--voice", default=None,
                   help="edge-tts voice, e.g. en-US-EricNeural (default depends on --style)")
    p.add_argument("--title", default="My Short", help="Title card text and output filename")
    p.add_argument("--script-json", dest="script_json", default=None,
                   help="Path to a script JSON file (or inline JSON). Supports a plain list of lines, "
                        "{\"lines\":[...]}, {\"script\":\"...\"}, or lines with beat/scene fields. "
                        "Overrides --rule story generation.")
    p.add_argument("--cool", "--low-heat", dest="cool", action="store_true",
                   help="Low-heat render: no 4K scale upscale (caps at 720x1280), "
                        "single-pass caption burn, -threads 2")
    p.add_argument("--output", default=None, help="Exact output .mp4 path (default: output/<title>.mp4)")
    p.add_argument("--output-dir", dest="output_dir", default="output", help="Output directory")
    p.add_argument("--rate", default="+0%", help="edge-tts rate, e.g. +10%% / -5%%")
    p.add_argument("--music", default=None,
                   help="Optional background music file, mixed under narration at reduced level")
    p.add_argument("--scenes-dir", dest="scenes_dir", default=None,
                   help="Folder of per-line scene assets (001.jpg, 002.png, 001.mp4, ...; images or "
                        "video clips, cover-cropped to canvas) instead of procedural cards")
    p.add_argument("--sfx-dir", dest="sfx_dir", default=None,
                   help="Folder of optional per-beat SFX files (hook.wav, midpoint.mp3, climax.wav, "
                        "payoff.wav) mixed at beat boundaries; missing files are skipped unless --strict")
    p.add_argument("--tts-cache-dir", dest="tts_cache_dir", default=None,
                   help="Cache synthesized speech + WordBoundary timings keyed by voice+text hash")
    p.add_argument("--strict", action="store_true", help="Fail when the script-quality lint warns")
    p.add_argument("--allow-silent-audio", dest="allow_silent_audio", action="store_true",
                   help="Smoke-test only: silent audio when edge-tts is unreachable")
    p.add_argument("--dry-run", dest="dry_run", action="store_true",
                   help="Print the render plan, script stats and lint warnings, then exit (no ffmpeg/tts needed)")
    return p

def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    config = RenderConfig(
        preset=args.preset,
        rule=args.rule,
        style=args.style,
        length=args.length,
        seed=args.seed,
        voice=args.voice,
        title=args.title,
        script_json=args.script_json,
        cool=args.cool,
        output=args.output,
        output_dir=args.output_dir,
        rate=args.rate,
        music=args.music,
        scenes_dir=args.scenes_dir,
        sfx_dir=args.sfx_dir,
        tts_cache_dir=args.tts_cache_dir,
        strict=args.strict,
        allow_silent_audio=args.allow_silent_audio,
        dry_run=args.dry_run,
    )
    try:
        result = render_short(config)
    except (RuntimeError, ValueError, FileNotFoundError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    if isinstance(result, dict):  # --dry-run plan
        print(json.dumps(result, indent=2))
    else:
        print(result)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
