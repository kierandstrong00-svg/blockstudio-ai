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
                a.help,
            )
    return out


def test_parser_parity():
    cli = _action_map(cli_render.build_parser())
    ren = _action_map(render.build_parser())
    assert set(cli) == set(ren)
    for opt in cli:
        assert cli[opt] == ren[opt], f"parser drift on {opt}: {cli[opt]} != {ren[opt]}"
    for required in ("--preset", "--rule", "--style", "--length", "--seed",
                     "--voice", "--title", "--script-json", "--sfx-dir",
                     "--tts-cache-dir"):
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
    # Compare resolved paths, not suffixes: "/usr/bin/ffmpeg" also ends with
    # "bin/ffmpeg", so a suffix check false-fails on system ffmpeg installs.
    assert Path(resolved_ffmpeg()).resolve() != fake.resolve()
    fake.chmod(0o755)  # executable and runnable (-version exits 0) -> preferred
    assert Path(resolved_ffmpeg()).resolve() == fake.resolve()


def test_preflight_fails_fast_without_ffmpeg(monkeypatch):
    monkeypatch.setattr(render, "ffmpeg_usable", lambda: False)
    cfg = RenderConfig(allow_silent_audio=True)  # skip edge-tts requirement
    with pytest.raises(RuntimeError, match="ffmpeg not found"):
        render._preflight(cfg)


def test_load_font_scales():
    font = load_font(40)
    assert getattr(font, "size", 0) >= 40


# ---------------------------------------------------------------------------
# WordBoundary text alignment (token-count mismatches)
# ---------------------------------------------------------------------------

def _tok(text, start, dur=0.4):
    return WordTiming(text, start, dur)


def test_align_word_timings_contractions_numbers_hyphens():
    words = ["Don't", "split", "3:00", "mother-in-law", "clocks"]
    toks = [_tok(t, i * 0.4) for i, t in enumerate(
        ["Don", "'t", "split", "3", ":", "00", "mother", "-in", "-law", "clocks"])]
    aligned = render.align_word_timings(words, toks)
    assert [a.text for a in aligned] == words
    assert (aligned[0].start, aligned[0].duration) == (0.0, pytest.approx(0.8))
    assert (aligned[2].start, aligned[2].duration) == (pytest.approx(1.2), pytest.approx(1.2))
    assert (aligned[3].start, aligned[3].duration) == (pytest.approx(2.4), pytest.approx(1.2))


def test_align_word_timings_fewer_tokens_than_words():
    aligned = render.align_word_timings(["one", "two", "three"], [_tok("one", 0.0, 0.5)])
    assert len(aligned) == 3
    assert aligned[1].duration == 0.0 and aligned[2].duration == 0.0


def test_align_word_timings_idempotent():
    words = ["Hello", "world."]
    toks = [_tok("Hello", 0.0, 0.5), _tok("world.", 0.5, 0.4)]
    once = render.align_word_timings(words, toks)
    twice = render.align_word_timings(words, once)
    assert [(t.start, t.duration) for t in twice] == [(t.start, t.duration) for t in once]


class _FakeCommunicateSplitTokens:
    def __init__(self, text, voice, rate="+0%"):
        pass

    async def stream(self):
        yield {"type": "WordBoundary", "offset": 0, "duration": 3_000_000, "text": "mother"}
        yield {"type": "audio", "data": b"x"}
        yield {"type": "WordBoundary", "offset": 3_000_000, "duration": 4_000_000, "text": "-in-law"}


def test_synthesize_line_aligns_split_tokens(monkeypatch, tmp_path):
    monkeypatch.setitem(sys.modules, "edge_tts", SimpleNamespace(Communicate=_FakeCommunicateSplitTokens))
    timings = render.synthesize_line("mother-in-law", RenderConfig(voice="v"), tmp_path / "l.mp3")
    assert len(timings) == 1
    assert timings[0].text == "mother-in-law"
    assert timings[0].duration == pytest.approx(0.7)


# ---------------------------------------------------------------------------
# Preflight asset / voice validation
# ---------------------------------------------------------------------------

def test_preflight_rejects_missing_music_and_scenes_dir(tmp_path):
    with pytest.raises(ValueError, match="music file not found"):
        render._preflight(RenderConfig(music=str(tmp_path / "nope.mp3"), allow_silent_audio=True))
    with pytest.raises(ValueError, match="not a directory"):
        render._preflight(RenderConfig(scenes_dir=str(tmp_path / "nope"), allow_silent_audio=True))


def test_preflight_validates_voice_when_catalogue_available(monkeypatch):
    async def fake_list_voices():
        return [{"ShortName": "good-voice"}]

    monkeypatch.setitem(sys.modules, "edge_tts", SimpleNamespace(list_voices=fake_list_voices))
    monkeypatch.setattr(render, "_VOICE_NAMES_CACHE", None)
    monkeypatch.setattr(render, "ffmpeg_usable", lambda: True)
    with pytest.raises(ValueError, match="unknown edge-tts voice"):
        render._preflight(RenderConfig(voice="bad-voice"))
    render._preflight(RenderConfig(voice="good-voice"))  # must not raise


# ---------------------------------------------------------------------------
# Cumulative frame rounding + take() cap
# ---------------------------------------------------------------------------

def test_frame_span_cumulative_rounding():
    spans = [render._frame_span(0.0, 0.15, 10), render._frame_span(0.15, 0.30, 10),
             render._frame_span(0.30, 0.45, 10)]
    assert spans == [2, 1, 1]
    assert sum(spans) == round(0.45 * 10)


def test_take_caps_at_pool_size(monkeypatch):
    pack = render.PREMISES["fake-real"]
    monkeypatch.setitem(pack, "escalation", ["Only escalation."])
    monkeypatch.setitem(pack, "climax", ["C1 line.", "C2 line.", "C3 final setup."])
    lines = build_story(RenderConfig(rule="fake-real", length="long", seed=1))
    assert [l.text for l in lines if l.beat == "escalation"] == ["Only escalation."]
    assert len([l for l in lines if l.beat == "climax"]) == 3


# ---------------------------------------------------------------------------
# Real ffmpeg integration: mix graph + probe round-trip (runs in CI)
# ---------------------------------------------------------------------------

def test_real_mix_and_probe_roundtrip(tmp_path):
    if not render.ffmpeg_usable():
        pytest.skip("ffmpeg not available")
    cfg = RenderConfig(cool=True)
    music = tmp_path / "music.wav"
    render._run([render.FFMPEG, "-y", "-f", "lavfi",
                 "-i", "sine=frequency=220:sample_rate=44100", "-t", "1", "-c:a", "pcm_s16le",
                 str(music)], "sine music")
    segs = [render._silence_wav(tmp_path / f"s{i}.wav", 0.8, cfg) for i in range(2)]
    out = render.mix_audio(segs, tmp_path / "mixed.wav",
                           RenderConfig(cool=True, music=str(music)), total_seconds=1.6)
    assert out.is_file() and out.stat().st_size > 0
    assert render.probe_duration(out) == pytest.approx(1.6, abs=0.2)


# ---------------------------------------------------------------------------
# Punchy length preset
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("rule", ["fake-real", "watched", "speed-clock"])
def test_punchy_length_within_target_band(rule):
    cfg = RenderConfig(rule=rule, length="punchy", seed=42)
    lines = build_story(cfg)
    stats = render.script_stats(lines)
    assert 45 <= stats["estimated_seconds"] <= 65
    assert stats["beats"] == {"hook": 1, "proof": 2, "intro": 1, "escalation": 1,
                                "midpoint": 2, "climax": 2, "payoff": 1}
    assert lint_script(lines, cfg) == []
    assert cli_render.build_parser().parse_args(["--length", "punchy"]).length == "punchy"
    assert render.build_parser().parse_args(["--length", "punchy"]).length == "punchy"


# ---------------------------------------------------------------------------
# Deterministic camera motion + frame bounds
# ---------------------------------------------------------------------------

def test_camera_move_deterministic_and_bounded():
    line = Line("Big punchline lands here.", beat="climax")
    one = render.camera_move_for(line, 3, 42)
    two = render.camera_move_for(line, 3, 42)
    assert one == two
    assert one.zoom_start >= 1.0 and one.zoom_end >= 1.0
    assert abs(one.pan_x_start) <= 0.06 and abs(one.pan_x_end) <= 0.06
    assert abs(one.pan_y_start) <= 0.04 and abs(one.pan_y_end) <= 0.04
    assert one.shake_amp > 0  # punchline micro-shake on climax/payoff
    calm = render.camera_move_for(Line("Quiet setup line.", beat="escalation"), 3, 42)
    assert calm.shake_amp == 0.0


def test_apply_camera_motion_preserves_frame_bounds():
    from PIL import Image

    base = Image.new("RGB", (120, 200), (90, 120, 160))
    moves = [render.camera_move_for(Line("x", beat=b), 2, 7)
             for b in ("hook", "escalation", "climax", "payoff")]
    for move in moves:
        for progress in (0.0, 0.5, 1.0):
            for frame_index in (0, 7, 250):
                out = render.apply_camera_motion(base, move, progress, frame_index)
                assert out.size == base.size
                assert out is not base


def test_frame_for_uses_camera_move():
    from PIL import Image

    base = Image.new("RGB", (120, 200), (200, 90, 60))
    cfg = RenderConfig(preset="fast", cool=True)
    out = render.frame_for(base, cfg, Line("x", beat="climax"), 0.5, frame_index=12, index=4)
    assert out.size == base.size


# ---------------------------------------------------------------------------
# Title card strictly on beat 0 (0..2.2s) + caption pill contrast
# ---------------------------------------------------------------------------

def test_title_card_only_first_line_within_window():
    from PIL import Image, ImageChops

    cfg = RenderConfig(preset="fast", cool=True)
    line = Line("In this world, if you fake it, it is real.", beat="hook")
    w, h = cfg.canvas()
    top = (0, 0, w, int(h * 0.35))

    def render_top(line_index, elapsed):
        img = Image.new("RGB", (w, h), (70, 110, 170))
        out = render.draw_frame_overlays(img, cfg, line, 0.0, elapsed, 10.0,
                                         "My Title", line_index=line_index)
        return out.crop(top)

    shown = render_top(0, 1.0)        # beat 0 inside 2.2s -> title card
    later_line = render_top(1, 1.0)   # beat 1 inside window -> no title
    after_window = render_top(0, 3.0)  # beat 0 past 2.2s -> no title
    assert ImageChops.difference(shown, later_line).getbbox() is not None
    assert ImageChops.difference(later_line, after_window).getbbox() is None


def test_karaoke_caption_current_word_has_dark_pill():
    from PIL import Image, ImageDraw

    img = Image.new("RGB", (540, 960), (80, 80, 80))
    draw = ImageDraw.Draw(img, "RGBA")
    font = load_font(36)
    render.draw_karaoke_caption(draw, ["Hello", "brave", "new", "world"], 1,
                                270, 900, font, max_width=500)
    pixels = set(img.get_flattened_data())  # getdata() is deprecated in Pillow 13
    # Pill fill (8,8,12 @ alpha 225) alpha-blends over the grey background,
    # so check for near-black pixels rather than the exact fill colour.
    assert min(sum(p) for p in pixels) < 80
    assert any(p[0] > 200 and p[1] > 150 and p[2] < 80 for p in pixels)  # gold outline/text


# ---------------------------------------------------------------------------
# Scene assets: images and video clips
# ---------------------------------------------------------------------------

def test_scene_asset_finds_video_and_prefers_image(tmp_path):
    scenes = tmp_path / "scenes"
    scenes.mkdir()
    cfg = RenderConfig(scenes_dir=str(scenes))
    line = Line("A line.")
    clip = scenes / "001.mp4"
    clip.write_bytes(b"fake-mp4")
    assert render.scene_asset_for(line, 0, cfg, None) == clip
    assert render._is_video_asset(clip)
    assert render.scene_image_for(line, 0, cfg, None) is None
    still = scenes / "001.jpg"
    still.write_bytes(b"fake-jpg")
    assert render.scene_asset_for(line, 0, cfg, None) == still
    assert render.scene_image_for(line, 0, cfg, None) == still
    own = tmp_path / "clip.webm"
    own.write_bytes(b"fake-webm")
    assert render.scene_asset_for(Line("A line.", scene=str(own)), 0, cfg, None) == own


def test_scene_clip_frames_extracted_cover_cropped(tmp_path):
    if not render.ffmpeg_usable():
        pytest.skip("ffmpeg not available")
    clip = tmp_path / "clip.mp4"
    render._run([render.FFMPEG, "-y", "-f", "lavfi",
                 "-i", "color=c=red:s=320x240:d=1:r=24",
                 "-c:v", "libx264", "-pix_fmt", "yuv420p", str(clip)], "make clip")
    cfg = RenderConfig(preset="fast", cool=True)
    frames = render._extract_scene_frames(clip, tmp_path / "frames", cfg, seconds=1.0)
    assert frames
    from PIL import Image
    with Image.open(frames[0]) as im:
        assert im.size == cfg.canvas()  # cover-cropped, not letterboxed


# ---------------------------------------------------------------------------
# Per-beat SFX: events, non-fatal absence, --strict enforcement
# ---------------------------------------------------------------------------

def _sfx_test_lines():
    beats = ["hook", "escalation", "climax", "climax", "payoff"]
    return [Line(f"Line number {i} spoken aloud.", beat=b) for i, b in enumerate(beats)]


def test_sfx_events_at_beat_starts_missing_skipped(tmp_path):
    (tmp_path / "hook.wav").write_bytes(b"fake")
    (tmp_path / "climax.mp3").write_bytes(b"fake")
    events = render.sfx_events_for(_sfx_test_lines(), [2.0, 3.0, 1.0, 1.0, 2.0],
                                   [0.3, 0.2, 0.3, 0.3, 0.0], tmp_path)
    assert events == [(0.0, tmp_path / "hook.wav"), (5.5, tmp_path / "climax.mp3")]


def test_mix_audio_sfx_stems_and_missing_nonfatal(monkeypatch, tmp_path):
    captured = []
    monkeypatch.setattr(render, "_run", lambda cmd, what: captured.append(list(cmd)))
    segs = []
    for name in ("line000.wav", "line001.wav"):
        pth = tmp_path / name
        pth.write_bytes(b"fake")
        segs.append(pth)
    hook = tmp_path / "hook.wav"
    hook.write_bytes(b"fake")
    climax = tmp_path / "climax.mp3"
    climax.write_bytes(b"fake")
    render.mix_audio(segs, tmp_path / "mixed.wav", RenderConfig(cool=True), 9.0,
                     sfx_events=[(0.0, hook), (5.5, climax)])
    filt = " ".join(captured[-1])
    assert "adelay=0" in filt and "adelay=5500" in filt
    assert "hook.wav" in filt and "climax.mp3" in filt
    assert "weights=1 0.5 0.5" in filt
    # Missing SFX file: silently dropped, plain loudnorm path (no error).
    captured.clear()
    render.mix_audio(segs, tmp_path / "mixed.wav", RenderConfig(cool=True), 9.0,
                     sfx_events=[(1.0, tmp_path / "nope.wav")])
    assert "adelay" not in " ".join(captured[-1])


def test_preflight_strict_enforces_sfx_existence(tmp_path, monkeypatch):
    monkeypatch.setattr(render, "ffmpeg_usable", lambda: True)
    lines = _sfx_test_lines()
    strict_cfg = RenderConfig(voice="v", allow_silent_audio=True,
                              sfx_dir=str(tmp_path), strict=True)
    with pytest.raises(ValueError, match="missing per-beat SFX"):
        render._preflight(strict_cfg, lines)
    (tmp_path / "hook.wav").write_bytes(b"x")
    (tmp_path / "climax.mp3").write_bytes(b"x")
    with pytest.raises(ValueError, match="payoff"):
        render._preflight(strict_cfg, lines)
    (tmp_path / "payoff.ogg").write_bytes(b"x")
    render._preflight(strict_cfg, lines)  # all present -> ok
    lax_cfg = RenderConfig(voice="v", allow_silent_audio=True, sfx_dir=str(tmp_path))
    render._preflight(lax_cfg, lines)  # non-strict tolerates absence
    with pytest.raises(ValueError, match="not a directory"):
        render._preflight(RenderConfig(voice="v", allow_silent_audio=True,
                                       sfx_dir=str(tmp_path / "nope")))


# ---------------------------------------------------------------------------
# Sidecar export: manifest.json + captions.srt
# ---------------------------------------------------------------------------

def test_write_sidecars_manifest_and_srt(tmp_path):
    cfg = RenderConfig(rule="fake-real", length="punchy", seed=42)
    lines = [
        Line("In this world, everyone fakes everything.", beat="hook"),
        Line("Then the sunset arrived.", beat="payoff"),
    ]
    timings = [
        [WordTiming(w, i * 0.5, 0.5) for i, w in enumerate(lines[0].text.split())],
        [WordTiming(w, i * 0.5, 0.5) for i, w in enumerate(lines[1].text.split())],
    ]
    out = tmp_path / "my_short.mp4"
    manifest_path, srt_path = render.write_sidecars(
        out, cfg, "My Short", lines, timings, [4.0, 2.0], [0.4, 0.0], 6.4)
    assert manifest_path == tmp_path / "manifest.json"
    assert srt_path == tmp_path / "captions.srt"
    manifest = json.loads(manifest_path.read_text())
    assert manifest["duration_seconds"] == 6.4
    assert manifest["length"] == "punchy"
    assert len(manifest["lines"][0]["words"]) == 6
    assert manifest["lines"][0]["words"][1]["start"] == 0.5
    assert manifest["lines"][1]["start"] == 4.4
    assert manifest["lines"][1]["words"][0]["start"] == 4.4
    srt = srt_path.read_text()
    assert "1\n00:00:00,000 --> 00:00:04,400\n" in srt
    assert "2\n00:00:04,400 --> 00:00:06,400\n" in srt
    assert "Then the sunset arrived." in srt


# ---------------------------------------------------------------------------
# TTS cache keyed by voice+text hash
# ---------------------------------------------------------------------------

def test_synthesize_line_tts_cache_roundtrip(monkeypatch, tmp_path):
    class CountingCommunicate:
        calls = 0

        def __init__(self, text, voice, rate="+0%"):
            type(self).calls += 1

        async def stream(self):
            yield {"type": "audio", "data": b"audio-bytes"}
            yield {"type": "WordBoundary", "offset": 0, "duration": 5_000_000, "text": "Hello"}
            yield {"type": "WordBoundary", "offset": 5_000_000, "duration": 4_000_000, "text": "world"}

    monkeypatch.setitem(sys.modules, "edge_tts",
                        SimpleNamespace(Communicate=CountingCommunicate))
    cfg = RenderConfig(voice="v", tts_cache_dir=str(tmp_path / "cache"))
    first = render.synthesize_line("Hello world", cfg, tmp_path / "a.mp3")
    assert CountingCommunicate.calls == 1
    assert len(list((tmp_path / "cache").glob("*.mp3"))) == 1
    second = render.synthesize_line("Hello world", cfg, tmp_path / "b.mp3")
    assert CountingCommunicate.calls == 1  # cache hit: no new synthesis
    assert (tmp_path / "b.mp3").read_bytes() == b"audio-bytes"
    assert [(t.text, t.start, t.duration) for t in second] == \
           [(t.text, t.start, t.duration) for t in first]
    render.synthesize_line("Hello brave world", cfg, tmp_path / "c.mp3")
    assert CountingCommunicate.calls == 2  # different text -> different key
