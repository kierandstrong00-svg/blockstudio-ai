"""Unit tests for render.py / cli_render.py (no network, no real TTS).

Run: python -m pytest -q
"""
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO))

import cli_render  # noqa: E402
import render  # noqa: E402
from render import (  # noqa: E402
    Line,
    RenderConfig,
    WordTiming,
    build_encode_command,
    build_story,
    lint_script,
    load_font,
    load_script_json,
    timed_word_index,
)


# ---------------------------------------------------------------------------
# Parser parity (cli_render.py vs render.py must not drift)
# ---------------------------------------------------------------------------

def _action_map(parser):
    out = {}
    for a in parser._actions:
        if a.option_strings:
            out[a.option_strings[0]] = (
                a.dest,
                repr(a.default),
                tuple(a.choices) if a.choices else None,
                getattr(a, "type", None).__name__ if getattr(a, "type", None) else None,
                type(a).__name__,
            )
    return out


def test_parser_parity():
    cli = _action_map(cli_render.build_parser())
    ren = _action_map(render.build_parser())
    assert set(cli) == set(ren)
    for opt in cli:
        assert cli[opt] == ren[opt], f"parser drift on {opt}: {cli[opt]} != {ren[opt]}"
    for required in ("--preset", "--rule", "--style", "--length", "--seed",
                     "--voice", "--title", "--script-json"):
        assert required in cli


def test_dry_run_main_cool_plan(capsys):
    rc = cli_render.main([
        "--dry-run", "--cool", "--preset", "cinematic", "--rule", "speed-clock",
        "--style", "third", "--length", "long", "--seed", "3", "--title", "Caps",
    ])
    assert rc == 0
    plan = json.loads(capsys.readouterr().out)
    assert (plan["width"], plan["height"]) == (720, 1280)  # cool caps cinematic
    assert plan["threads"] == 2
    assert plan["single_pass"] is True
    assert plan["scale_upscale"] is False
    assert plan["lint_warnings"] == []


# ---------------------------------------------------------------------------
# Story engine
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("length,expected_lines", [("short", 17), ("standard", 23), ("long", 29)])
def test_build_story_counts_and_no_dupes(length, expected_lines):
    cfg = RenderConfig(rule="fake-real", style="first", length=length, seed=42)
    lines = build_story(cfg)
    assert len(lines) == expected_lines
    assert len({l.text for l in lines}) == len(lines)


def test_build_story_beat_order():
    order = ["hook", "proof", "intro", "escalation", "midpoint", "climax", "payoff"]
    rank = {b: i for i, b in enumerate(order)}
    lines = build_story(RenderConfig(rule="watched", style="third", length="standard", seed=7))
    ranks = [rank[l.beat] for l in lines]
    assert ranks == sorted(ranks)


@pytest.mark.parametrize("rule", ["fake-real", "watched", "speed-clock"])
@pytest.mark.parametrize("style", ["first", "third"])
def test_builtin_packs_lint_clean(rule, style):
    cfg = RenderConfig(rule=rule, style=style, length="standard", seed=42)
    assert lint_script(build_story(cfg), cfg) == []


def test_lint_catches_beat_disorder():
    cfg = RenderConfig(length="short")
    bad = [
        Line("In this town, everyone has a clock here now.", beat="payoff"),
        Line("Middle stuff happens.", beat="midpoint"),
        Line("The big finish happened.", beat="climax"),
        Line("And that is how it ends.", beat="hook"),
    ]
    assert any("out of order" in w for w in lint_script(bad, cfg))


# ---------------------------------------------------------------------------
# script-json validation
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("src", [
    '{"lines": 123}',
    '{"lines": {"a": "hello"}}',
    '["ok line.", 42]',
    '["   "]',
    '[{"bogus": 1}]',
    '[{"text": 42}]',
])
def test_load_script_json_rejects_malformed(src):
    with pytest.raises(ValueError):
        load_script_json(src)


def test_load_script_json_valid_forms():
    lines, _ = load_script_json('[{"text": "Hello there.", "beat": "hook"}, "Second line."]')
    assert [(l.text, l.beat) for l in lines] == [("Hello there.", "hook"), ("Second line.", "escalation")]
    lines, title = load_script_json('{"title": "T", "script": "One here. Two there."}')
    assert title == "T"
    assert [l.text for l in lines] == ["One here.", "Two there."]


# ---------------------------------------------------------------------------
# WordBoundary timing (fake edge-tts, no network)
# ---------------------------------------------------------------------------

class _FakeCommunicate:
    def __init__(self, text, voice, rate="+0%"):
        self.text = text

    async def stream(self):
        yield {"type": "WordBoundary", "offset": 0, "duration": 5_000_000, "text": "Hello"}
        yield {"type": "audio", "data": b"ID3-"}
        yield {"type": "SentenceBoundary", "offset": 0, "duration": 9_000_000, "text": "Hello world."}
        yield {"type": "WordBoundary", "offset": 5_000_000, "duration": 4_000_000, "text": "world"}
        yield {"type": "audio", "data": b"data"}


def test_synthesize_line_streams_word_boundaries(monkeypatch, tmp_path):
    monkeypatch.setitem(sys.modules, "edge_tts", SimpleNamespace(Communicate=_FakeCommunicate))
    out = tmp_path / "line.mp3"
    timings = render.synthesize_line("Hello world", RenderConfig(voice="test-voice"), out)
    assert out.read_bytes() == b"ID3-data"
    assert [(t.text, t.start, t.duration) for t in timings] == [
        ("Hello", 0.0, 0.5),
        ("world", 0.5, 0.4),
    ]


def test_timed_word_index():
    timings = [WordTiming("a", 0.0, 1.0), WordTiming("b", 1.0, 1.0), WordTiming("c", 2.0, 1.0)]
    assert timed_word_index(timings, 0.5) == 0
    assert timed_word_index(timings, 1.5) == 1
    assert timed_word_index(timings, 3.0) == 3  # sentinel: all spoken


# ---------------------------------------------------------------------------
# Audio mix graph (captured commands, no ffmpeg execution)
# ---------------------------------------------------------------------------

def _capture_mix(monkeypatch, tmp_path, cfg):
    captured = []
    monkeypatch.setattr(render, "_run", lambda cmd, what: captured.append(list(cmd)))
    segs = []
    for name in ("line000.wav", "line001.wav"):
        p = tmp_path / name
        p.write_bytes(b"fake")
        segs.append(p)
    render.mix_audio(segs, tmp_path / "mixed.wav", cfg, total_seconds=5.0)
    return captured


def test_mix_audio_relative_concat_and_no_voice_fade(monkeypatch, tmp_path):
    captured = _capture_mix(monkeypatch, tmp_path, RenderConfig(cool=True))
    concat_list = (tmp_path / "concat.txt").read_text()
    assert "file 'line000.wav'" in concat_list
    assert str(tmp_path) not in concat_list  # relative names only
    assert "afade" not in " ".join(captured[-1])  # narration is never faded


def test_mix_audio_music_stem_fade_and_weighted_amix(monkeypatch, tmp_path):
    music = tmp_path / "music.mp3"
    music.write_bytes(b"fake-mp3")
    captured = _capture_mix(monkeypatch, tmp_path, RenderConfig(cool=True, music=str(music)))
    filt = " ".join(captured[-1])
    assert "normalize=0" in filt
    assert "weights=1 0.16" in filt
    assert "[0:a]afade=t=in" in filt  # fades live on the music stem
    assert "[1:a]volume=1.0[v]" in filt  # voice stem has no fade


def test_probe_duration_ffmpeg_stderr_fallback(tmp_path, monkeypatch):
    if not render.ffmpeg_usable():
        pytest.skip("ffmpeg not available")
    wav = tmp_path / "one.wav"
    render._silence_wav(wav, 1.25, RenderConfig(cool=True))
    monkeypatch.setattr(render, "FFPROBE", "/nonexistent/ffprobe-xyz")
    assert render.probe_duration(wav) == pytest.approx(1.25, abs=0.05)


# ---------------------------------------------------------------------------
# Encode command / cool limits
# ---------------------------------------------------------------------------

def test_encode_command_cool_limits(tmp_path):
    cfg = RenderConfig(preset="cinematic", cool=True)
    cmd = build_encode_command(cfg, tmp_path / "mixed.wav", tmp_path / "out.mp4")
    joined = " ".join(cmd)
    assert cmd[cmd.index("-threads") + 1] == "2"
    assert "-s" in cmd and cmd[cmd.index("-s") + 1] == "720x1280"
    assert "scale=" not in joined
    assert cmd[-3:] == ["-movflags", "+faststart", str(tmp_path / "out.mp4")]


# ---------------------------------------------------------------------------
# Binary validation / preflight / fonts
# ---------------------------------------------------------------------------

@pytest.mark.skipif(os.name != "posix", reason="shell-script fake binaries are POSIX-only")
def test_bundled_ffmpeg_requires_runnable_binary(tmp_path):
    shutil.copy(REPO / "render.py", tmp_path / "render.py")
    (tmp_path / "bin").mkdir()
    fake = tmp_path / "bin" / "ffmpeg"
    fake.write_text("#!/bin/sh\nexit 0\n")

    def resolved_ffmpeg():
        env = {**os.environ, "PYTHONPATH": str(tmp_path)}
        env.pop("FFMPEG_BIN", None)
        env.pop("FFMPEG_PATH", None)
        r = subprocess.run([sys.executable, "-c", "import render; print(render.FFMPEG)"],
                           cwd=tmp_path, env=env, capture_output=True, text=True, timeout=60)
        assert r.returncode == 0, r.stderr
        return r.stdout.strip()

    fake.chmod(0o644)  # present but NOT executable -> must fall back
    assert not resolved_ffmpeg().endswith("bin/ffmpeg")
    fake.chmod(0o755)  # executable and runnable (-version exits 0) -> preferred
    assert resolved_ffmpeg().endswith("bin/ffmpeg")


def test_preflight_fails_fast_without_ffmpeg(monkeypatch):
    monkeypatch.setattr(render, "ffmpeg_usable", lambda: False)
    cfg = RenderConfig(allow_silent_audio=True)  # skip edge-tts requirement
    with pytest.raises(RuntimeError, match="ffmpeg not found"):
        render._preflight(cfg)


def test_load_font_scales():
    font = load_font(40)
    assert getattr(font, "size", 0) >= 40
