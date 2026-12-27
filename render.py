#!/usr/bin/env python3
"""render.py -- shorts-studio short-form renderer.

Reference format (Bloxy Productions / "In This Town" style long Shorts):

    1. Cold-open world rule in the very first line, e.g.
       "In this world, if you fake something for a whole day, it's real."
    2. Three rapid proof vignettes that *show* the rule (place + actor + effect).
    3. A named hero, a named sidekick and one recurring prop/token object.
    4. Escalation beats, a midpoint twist, a climax that cashes in the premise,
       and a payoff line that callbacks the opening rule/prop.
    5. A day -> sunset -> dusk visual arc (the sun going down is the trigger).
    6. Continuous narration with breathing pauses, optional music mixed underneath,
       single-pass loudnorm (target -14 LUFS),
       and big karaoke captions (word-by-word highlight) burned into the frames.

Pipeline: script (built-in premise packs, a free-text --rule, or --script-json)
-> per-line edge-tts -> wav segments + beat pauses -> audio mix (optional weighted
music mix + single-pass loudnorm) -> Pillow scene cards (blocky figures, per-line location,
prop icon, camera move) with karaoke captions drawn in -> ONE ffmpeg encode
that pipes raw frames + mixed audio to libx264/aac.
"""

from __future__ import annotations

import argparse
import asyncio
import importlib
import json
import math
import os
import random
import re
import shutil
import subprocess
import sys
import tempfile
from collections import Counter
from dataclasses import dataclass
from pathlib import Path


# --------------------------------------------------------------------------
# ffmpeg / ffprobe resolution
# --------------------------------------------------------------------------

_RUNNABLE_CACHE: dict[str, bool] = {}


def _is_runnable(candidate: str) -> bool:
    """True if `candidate` actually executes `-version` (cached).

    The executable bit alone is not enough: a Windows PE binary committed
    with +x passes os.access(X_OK) on Linux and then fails with exec-format
    errors. Validate by running it, and cache the result.
    """
    if candidate in _RUNNABLE_CACHE:
        return _RUNNABLE_CACHE[candidate]
    try:
        result = subprocess.run([candidate, "-version"], stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL, timeout=10, check=False)
        ok = result.returncode == 0
    except (OSError, subprocess.SubprocessError):
        ok = False
    _RUNNABLE_CACHE[candidate] = ok
    return ok


def _find_ffmpeg() -> str:
    """Bundled bin/ffmpeg first (validated), else system ffmpeg.

    The bundled binary is often committed from Windows and loses its
    executable bit (or its format) on Linux, so never trust it unless it
    provably runs.
    """
    override = os.environ.get("FFMPEG_BIN") or os.environ.get("FFMPEG_PATH")
    if override:
        return override
    bundled = Path(__file__).resolve().parent / "bin" / "ffmpeg"
    if bundled.is_file() and os.access(bundled, os.X_OK) and _is_runnable(str(bundled)):
        return str(bundled)
    return shutil.which("ffmpeg") or "ffmpeg"


def _find_ffprobe(ffmpeg_path: str = "") -> str:
    """ffprobe resolution: env override, then the sibling of the resolved
    ffmpeg (they ship as a pair), then bundled bin/ffprobe, then PATH."""
    override = os.environ.get("FFPROBE_BIN") or os.environ.get("FFPROBE_PATH")
    if override:
        return override
    if ffmpeg_path:
        parent = Path(ffmpeg_path).parent
        if str(parent) not in ("", "."):
            sibling = parent / "ffprobe"
            if sibling.is_file() and _is_runnable(str(sibling)):
                return str(sibling)
    bundled = Path(__file__).resolve().parent / "bin" / "ffprobe"
    if bundled.is_file() and os.access(bundled, os.X_OK) and _is_runnable(str(bundled)):
        return str(bundled)
    return shutil.which("ffprobe") or "ffprobe"


FFMPEG = _find_ffmpeg()
FFPROBE = _find_ffprobe(FFMPEG)


def ffmpeg_usable() -> bool:
    p = Path(FFMPEG)
    if p.is_file():
        return _is_runnable(str(p))
    return shutil.which(FFMPEG) is not None


_VOICE_NAMES_CACHE: set[str] | None = None


def _preflight(config: "RenderConfig") -> None:
    """Fail fast on missing assets/Pillow/edge-tts/ffmpeg BEFORE any TTS calls."""
    if config.music and not Path(config.music).is_file():
        raise ValueError(f"--music file not found: {config.music}")
    if config.scenes_dir and not Path(config.scenes_dir).is_dir():
        raise ValueError(f"--scenes-dir is not a directory: {config.scenes_dir}")
    try:
        for mod in ("PIL.Image", "PIL.ImageDraw", "PIL.ImageFont"):
            importlib.import_module(mod)
    except ImportError as exc:
        raise RuntimeError(
            "Pillow is required for rendering (pip install -r requirements.txt)."
        ) from exc
    if not config.allow_silent_audio:
        try:
            importlib.import_module("edge_tts")
        except ImportError as exc:
            raise RuntimeError(
                "edge-tts is required for narration (pip install -r requirements.txt), "
                "or pass --allow-silent-audio for a visuals-only smoke render."
            ) from exc
    if not config.allow_silent_audio and config.voice:
        # Validate the voice when the catalogue is reachable; offline failure
        # to fetch the list is not fatal (synthesis will surface real errors).
        global _VOICE_NAMES_CACHE
        if _VOICE_NAMES_CACHE is None:
            try:
                _mod = importlib.import_module("edge_tts")
                _list = getattr(_mod, "list_voices", None)
                if _list is not None:
                    _voices = asyncio.run(_list())
                    _VOICE_NAMES_CACHE = {
                        str(v.get("ShortName")) for v in _voices
                        if isinstance(v, dict) and v.get("ShortName")
                    }
            except Exception:
                _VOICE_NAMES_CACHE = None
        if _VOICE_NAMES_CACHE is not None and config.voice not in _VOICE_NAMES_CACHE:
            raise ValueError(f"unknown edge-tts voice: {config.voice!r}")
    if not ffmpeg_usable():
        raise RuntimeError(
            f"ffmpeg not found (resolved: {FFMPEG}). Install it with "
            "'sudo apt-get install -y ffmpeg' or place an executable at bin/ffmpeg."
        )


def _run(cmd: list[str], what: str) -> subprocess.CompletedProcess:
    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.returncode != 0:
        tail = (result.stderr or result.stdout or "").strip().splitlines()[-8:]
        raise RuntimeError(f"{what} failed: {' | '.join(tail)}")
    return result


def thread_args(cool: bool) -> list[str]:
    """Low-heat renders pin encoding to 2 threads; normal renders use auto."""
    return ["-threads", "2"] if cool else ["-threads", "0"]


# --------------------------------------------------------------------------
# Presets / lengths / pacing
# --------------------------------------------------------------------------

PRESETS = {
    "default":   {"width": 720,  "height": 1280, "fps": 30, "x264": "medium",    "crf": 20},
    "cinematic": {"width": 1080, "height": 1920, "fps": 30, "x264": "slow",      "crf": 18},
    "fast":      {"width": 540,  "height": 960,  "fps": 24, "x264": "ultrafast", "crf": 26},
}

# --cool caps the canvas here: no 4K scale upscale, ever.
COOL_MAX_WIDTH, COOL_MAX_HEIGHT = 720, 1280

# Lengths target the reference runtime band (78-163s), not 30s toy shorts.
# Word bands are calibrated to the premise templates; at a conservative
# 150wpm estimate built-in packs run short ~90-102s, standard ~121-134s,
# long ~155-167s (actual runtime varies with voice/rate; lint guards 172s).
LENGTHS = {
    "short":    {"words": (180, 255), "escalation": 4,  "climax": 2},
    "standard": {"words": (250, 330), "escalation": 8,  "climax": 4},
    "long":     {"words": (315, 415), "escalation": 12, "climax": 6},
}

BEAT_PAUSE = {
    "hook": 0.35, "proof": 0.18, "intro": 0.22, "escalation": 0.18,
    "midpoint": 0.50, "climax": 0.35, "payoff": 0.55,
}
DEFAULT_PAUSE = 0.20

WORDS_PER_SECOND = 2.5  # ~150 wpm narration

DEFAULT_VOICE = "en-US-EricNeural"          # first-person narrator casting
THIRD_PERSON_VOICE = "en-US-ChristopherNeural"


def slugify(text: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return slug[:60] or "short"


def estimate_seconds(text: str) -> float:
    words = len(text.split())
    return max(1.0, words / WORDS_PER_SECOND)


# --------------------------------------------------------------------------
# Script model
# --------------------------------------------------------------------------

@dataclass
class WordTiming:
    """One edge-tts WordBoundary event, in seconds (audio-relative)."""
    text: str
    start: float
    duration: float


@dataclass
class Line:
    text: str
    beat: str = "escalation"
    scene: str | None = None      # optional per-line scene image (Roblox render drop-in)


@dataclass
class RenderConfig:
    preset: str = "default"
    rule: str = "fake-real"
    style: str = "first"           # first | third
    length: str = "standard"       # short | standard | long
    seed: int = 42
    voice: str | None = None
    title: str = "My Short"
    script_json: str | None = None  # path, or inline JSON string
    cool: bool = False              # low-heat: cap size, single-pass, -threads 2
    output: str | None = None
    output_dir: str = "output"
    rate: str = "+0%"
    music: str | None = None        # optional background music file (mixed under narration)
    scenes_dir: str | None = None   # optional folder of scene images 001.jpg, 002.png, ...
    strict: bool = False            # fail on script-quality lint warnings
    allow_silent_audio: bool = False  # smoke-test fallback when edge-tts is unreachable
    dry_run: bool = False

    def __post_init__(self):
        if not self.voice:
            self.voice = DEFAULT_VOICE if self.style == "first" else THIRD_PERSON_VOICE
        if self.style not in ("first", "third"):
            raise ValueError(f"--style must be first|third, got {self.style!r}")
        if self.length not in LENGTHS:
            raise ValueError(f"--length must be short|standard|long, got {self.length!r}")
        if not re.fullmatch(r"[+-]?\d+%", self.rate or ""):
            raise ValueError(f"--rate must look like +10% / -5%, got {self.rate!r}")

    def preset_dict(self) -> dict:
        return PRESETS.get(self.preset, PRESETS["default"])

    def resolved_preset_name(self) -> str:
        return self.preset if self.preset in PRESETS else "default"

    def canvas(self) -> tuple[int, int]:
        p = self.preset_dict()
        w, h = p["width"], p["height"]
        if self.cool:  # low-heat: no 4K scale upscale, cap at 720x1280
            w, h = min(w, COOL_MAX_WIDTH), min(h, COOL_MAX_HEIGHT)
        return w, h

    def fps(self) -> int:
        return 24 if self.cool else self.preset_dict()["fps"]

    def x264(self) -> tuple[str, int]:
        p = self.preset_dict()
        if self.cool:
            return "ultrafast", max(int(p["crf"]), 26)
        return p["x264"], int(p["crf"])

    def threads(self) -> int:
        return 2 if self.cool else 0

    def output_path(self) -> Path:
        if self.output:
            return Path(self.output)
        return Path(self.output_dir) / f"{slugify(self.title)}.mp4"


# --------------------------------------------------------------------------
# Premise packs -- same story architecture as the references, original lines.
# Tokens keep I/they grammar correct: {Subj} base-verb subject (I/They),
# {Hero} I/name (safe with "was"), {poss} my/<Name>'s, {obj} me/<Name>,
# {refl} myself/themselves, {Pal}/{Pal_poss} the named sidekick.
# --------------------------------------------------------------------------

def _tokens(style: str, hero_name: str, pal_name: str) -> dict:
    first = style == "first"
    return {
        "Subj": "I" if first else "They",
        "subj": "I" if first else "they",
        "Hero": "I" if first else hero_name,
        "hero_name": hero_name,
        "poss": "my" if first else f"{hero_name}'s",
        "obj": "me" if first else hero_name,
        "refl": "myself" if first else "themselves",
        "Pal": pal_name,
        "Pal_poss": f"{pal_name}'s",
    }


def _fill(template: str, tokens: dict) -> str:
    out = template
    for key, value in tokens.items():
        out = out.replace("{" + key + "}", value)
    return out


PREMISES: dict[str, dict] = {
    "fake-real": {
        "rule": "In this world, if you fake something for a whole day, by sunset it turns real.",
        "prop": "hat",
        "hero_names": ["Nolan", "Milo", "Felix", "Jonah", "Robin", "Ash"],
        "pal_names": ["Otis", "Remy", "Kit", "Junie", "Ezra", "Ada"],
        "proofs": [
            "A doctor in Texas wore a white coat as a joke, and by morning treated patients like a pro.",
            "A girl in Florida faked being sick to skip a maths test, and by dinner her temperature really was up.",
            "A kid in New York pretended to be a wolf for Halloween, and still howls at the moon every night.",
        ],
        "intro": [
            "{Hero} was the best faker in the whole school.",
            "{Pal} was the new kid, and {Pal} wore a pirate hat every single day.",
            "Nobody would sit with {Pal} at lunch, so {subj} sat down anyway.",
        ],
        "escalation": [
            "{Subj} faked being a film director, and the school play got a real premiere.",
            "{Subj} faked being a pop star, and {poss} singing stayed in tune all week.",
            "{Subj} faked being a chef, and lunch actually tasted like lunch.",
            "{Subj} faked being a goalkeeper, and nobody scored past {obj} for a month.",
            "{Subj} faked being brave at the dentist, and sat first in the waiting room.",
            "{Subj} faked being a scientist, and the volcano for class really erupted.",
            "{Subj} faked being a tour guide, and the class followed {obj} round the museum.",
            "{Subj} faked being a drummer, and {poss} hands kept perfect time for a week.",
            "{Subj} faked being a vet, and a hamster got a very serious check-up.",
            "{Subj} faked being a newsreader, and everyone at home believed the weather.",
            "{Subj} faked being a lifeguard for one sunny afternoon, and the pool went oddly quiet.",
            "{Subj} faked being a captain, and the cardboard ship somehow sailed.",
        ],
        "midpoint": [
            "Then {poss} friends bet that {subj} could not fake being {Pal_poss} best friend for one whole day.",
            "\"Easy,\" {Subj} said, and {subj} sat beside {Pal} before the bell even rang.",
        ],
        "climax": [
            "{Subj} laughed at all of {Pal_poss} jokes and built a cardboard ship at break.",
            "{Subj} said good morning to the trees, and {Pal} laughed every single time.",
            "All day {subj} had to remind {refl} it was pretend, because none of it felt pretend.",
            "But when the sun went down, {subj} looked at the cardboard sword and stopped pretending.",
            "The next morning, there was a real little ship parked outside school.",
            "{Pal} climbed aboard like {Pal} had owned it forever.",
        ],
        "payoff": [
            "And every morning after that, {subj} still said good morning to the trees.",
            "Some things you only fake until they turn real.",
        ],
    },
    "watched": {
        "rule": "In this world, if you say watch this, you cannot mess it up, but only while someone is really watching.",
        "prop": "chair",
        "hero_names": ["Zane", "Milo", "Jonah", "Felix", "Robin", "Sam"],
        "pal_names": ["Tuck", "Remy", "Kit", "Nora", "Ezra", "Junie"],
        "proofs": [
            "A grandma in Texas said it while parking, and slotted her truck in like a postage stamp.",
            "A postman in Florida said it on his bike, and delivered every letter without watching the road.",
            "A kid in Georgia said it on the high dive, and pulled off a dive his street still talks about.",
        ],
        "intro": [
            "{Hero} had the best watcher in the world, {poss} little brother.",
            "{Pal} was six, and {Pal} carried a little red chair everywhere.",
            "Every time {subj} got something right, {Pal} gave {obj} a thumbs up.",
        ],
        "escalation": [
            "{Subj} said watch this to ask for a dog, and somehow got one.",
            "{Pal} poured {Pal_poss} own milk and did not spill a single drop.",
            "{Pal} tied {Pal_poss} own shoes, double knots, first try.",
            "{Pal} did a cartwheel, then whistled the school song backwards.",
            "{Pal} wrote {Pal_poss} whole name and rang {Pal_poss} bike bell twice.",
            "{Subj} said watch this and convinced the principal it was Saturday.",
            "{Subj} said watch this and scored from the halfway line at lunch.",
            "{Subj} asked for a second dog while {Pal} was watching, and got a goat instead.",
            "{Pal} told everyone that {Pal} watched {poss} big brother do everything.",
            "{Pal} put the little red chair at the end of the driveway every evening.",
            "{Subj} promised to watch {Pal} ride without training wheels on {Pal_poss} birthday.",
            "{Pal} counted the days twice over, because {Pal} could only count to twenty.",
        ],
        "midpoint": [
            "Then the big kids stole {poss} afternoons, and {subj} kept forgetting the date.",
            "On the morning {Pal} finally ran out of days to count, {poss} mum said, \"Watch your brother.\"",
        ],
        "climax": [
            "{Pal} took the training wheels off alone and dragged the red chair up the hill.",
            "{Pal} rang the bell, shouted watch this, and pushed off at full speed.",
            "Right then, someone else shouted watch this across the park.",
            "{Subj} looked the wrong way and gave a thumbs up to the empty road.",
            "The bell stopped, and only the little red chair was left behind.",
            "Behind the shed stood forty empty milk cartons, because {Pal} had practised everything alone.",
        ],
        "payoff": [
            "Now every evening {subj} sit in that chair until dark, watching the empty road.",
            "\"Watch your brother,\" everyone kept saying, and this time {subj} looked.",
        ],
    },
    "speed-clock": {
        "rule": "In this town, everyone is born with a speed clock on their chest, and nobody knows their top number.",
        "prop": "clock",
        "hero_names": ["Ash", "Nolan", "Milo", "Robin", "Sam", "Leo"],
        "pal_names": ["Mia", "Junie", "Nora", "Ada", "Kit", "Remy"],
        "proofs": [
            "{Poss} teacher tops out at five, so lessons crawl like Monday mornings.",
            "The postman tops out at eight, and still somehow beats the bus.",
            "{Pal} tops out at ten, and never lets anyone forget it.",
        ],
        "intro": [
            "Then there is {obj}, whose clock has been rusted on one since birth.",
            "Once, a snail overtook {obj}, and it looked back, which felt rude.",
            "{Pal} is {poss} little sister, and {Pal} is the only one who never laughs.",
        ],
        "escalation": [
            "{Subj} tried oil on the dial, then tapped it gently with a hammer.",
            "The hammer bent, but the dial did not move a single notch.",
            "The doctor said nobody learns their top number until they dare to turn it.",
            "{Pal} turns {Pal_poss} own clock down to one every morning to walk with {obj}.",
            "{Subj} walk at snail speed on purpose, and nobody at school minds anymore.",
            "{Subj} call it the slowest clock in town like it is a badge.",
            "{Subj} keep a spare hammer in {poss} bag, just in case.",
            "{Subj} told {refl} the top number could wait another year.",
            "Even {Pal} says slow is not the same as stuck.",
            "Every clock in town warned {obj} never to force a rusted dial.",
            "{Subj} nodded politely and went home to stare at the dial.",
            "That night the dial ticked once, all by itself, and {subj} pretended not to notice.",
        ],
        "midpoint": [
            "Then yesterday {Pal_poss} ball rolled into the road, right under a runaway truck.",
            "{Pal} ran for it with {Pal_poss} clock still down on one, and froze.",
        ],
        "climax": [
            "The teacher cranked to five, the postman to eight, and {Pal} to ten. Nobody was close.",
            "So {subj} grabbed {poss} dial with both hands and turned it harder than ever.",
            "The rust cracked, and the numbers flew past ten, twenty, fifty, a hundred.",
            "{Subj} ran so fast the whole town looked frozen still.",
            "{Subj} reached {Pal} just before the truck, and the ball rolled safely away.",
            "{Pal} stared at {poss} chest and asked what the top number was.",
        ],
        "payoff": [
            "The dial is still climbing, so {subj} turn it back to one every morning.",
            "Because {Pal} still likes to walk slow with {obj}.",
        ],
    },
}

# Accept the obvious aliases too, so --rule is forgiving in the workflow UI.
RULE_ALIASES = {
    "fake-it-real": "fake-real", "you-fake-you-become": "fake-real", "fake": "fake-real",
    "watch-this": "watched", "watch-your-brother": "watched",
    "in-this-town": "speed-clock", "clock": "speed-clock",
}


def _generic_premise(rule_text: str) -> dict:
    rule = rule_text.strip()
    if rule and rule[-1] not in ".!?":
        rule += "."
    # Pick a noun-ish keyword for the payoff callback: the word after a
    # determiner ("every shadow...", "your shadow...") beats longest-word,
    # which tends to grab verbs ("...shadow follows...").
    words = re.findall(r"[a-z]+", rule.lower())
    keyword = "rule"
    for determiner in ("every", "your", "its", "the", "a", "an"):
        for i, w in enumerate(words[:-1]):
            if w == determiner and len(words[i + 1]) >= 4 and words[i + 1] not in ("every", "world"):
                keyword = words[i + 1]
                break
        if keyword != "rule":
            break
    if keyword == "rule":
        cands = [w for w in words if len(w) >= 4 and not w.endswith("s")
                 and w not in ("every", "world", "about", "there", "their", "this")]
        if cands:
            keyword = max(cands, key=len)
    return {
        "keyword": keyword,
        "rule": rule or "In this world, something strange is quietly true.",
        "prop": "star",
        "hero_names": ["Nolan", "Milo", "Felix", "Robin", "Ash", "Sam"],
        "pal_names": ["Otis", "Mia", "Junie", "Remy", "Kit", "Ada"],
        "proofs": [
            "A baker in Ohio tested it once on a dare, and it worked in front of a whole queue.",
            "A bus driver in Maine tried it on a grey Tuesday, and the whole route noticed.",
            "A kid in Oregon whispered about it at lunch, and by Friday half the school was in on it.",
        ],
        "intro": [
            "{Hero} was the first person in town to take it seriously.",
            "{Pal} was {poss} best friend, and {Pal} believed every word.",
            "Nobody else would sit and listen, so {subj} told {Pal} first.",
        ],
        "escalation": [
            "{Subj} tested the rule on a rainy morning, just to be sure.",
            "By lunch, half the street had heard about it.",
            "{Subj} kept a notebook of every time the rule showed up.",
            "The rule made ordinary days feel like secrets.",
            "{Pal} said nobody would believe it unless {Pal} saw it happen.",
            "{Subj} promised to show {Pal} the very next morning.",
            "All week {subj} noticed the rule everywhere.",
            "{Poss} friends called it a trick, right up until it wasn't.",
            "{Subj} told {refl} to be careful, because rules like this have a price.",
            "The sign was small, but by Friday the whole town was whispering.",
            "{Subj} wrote the rule inside {poss} notebook so it stayed close.",
            "Every test worked, every single time, and that was the scary part.",
        ],
        "midpoint": [
            "Then the one test {subj} really cared about suddenly mattered.",
            "{Pal} looked at {obj} and said, \"Show me. Now.\"",
        ],
        "climax": [
            "{Subj} took a deep breath and did exactly what the rule said.",
            "For one long second, nothing happened at all.",
            "Then it happened, louder and bigger than any test before.",
            "The whole street stopped and stared.",
            "{Pal} grinned the way {Pal} only grins when a story turns real.",
            "{Subj} laughed, because there was nobody left to convince.",
        ],
        "payoff": [
            "And from that morning on, {subj} lived by the rule out loud.",
            "Some rules you only learn by breaking them in public, but the {keyword} stayed with {obj}.",
        ],
    }


def resolve_premise(rule: str) -> dict:
    key = (rule or "").strip().lower()
    key = RULE_ALIASES.get(key, key)
    if key in PREMISES:
        return PREMISES[key]
    if key in ("", "generic", "custom"):
        return _generic_premise("")
    return _generic_premise(rule)  # free-text rule sentence


def build_story(config: RenderConfig) -> list[Line]:
    """Assemble hook -> proofs -> intro -> escalation -> midpoint -> climax -> payoff."""
    pack = resolve_premise(config.rule)
    rng = random.Random(config.seed)
    hero_name = rng.choice(pack["hero_names"])
    pal_name = rng.choice([n for n in pack["pal_names"] if n != hero_name])
    tokens = _tokens(config.style, hero_name, pal_name)
    # {Poss} (capitalised possessive) is used at sentence starts in proofs.
    tokens["Poss"] = tokens["poss"].capitalize()
    tokens["keyword"] = pack.get("keyword", "rule")
    spec = LENGTHS[config.length]

    def take(pool: list[str], count: int, must_include_last: int = 0) -> list[str]:
        """Seeded subset of a beat pool, restored to pool (i.e. story) order.

        Shuffling climax/escalation beats destroys cause-and-effect, so the
        seed chooses *which* beats play, never their sequence. When
        must_include_last > 0 the pool's closing beats (trigger + punchline
        setup) are always played, in place, at the end.
        """
        count = min(count, len(pool))
        idx = list(range(len(pool)))
        pinned = idx[-must_include_last:] if must_include_last else []
        if len(pinned) > count:
            pinned = pinned[-count:] if count else []
        rest = [i for i in idx if i not in pinned]
        chosen = set(rng.sample(rest, min(count - len(pinned), len(rest)))) | set(pinned)
        ordered = [pool[i] for i in sorted(chosen)]
        return [_fill(t, tokens) for t in ordered]

    lines: list[Line] = [Line(_fill(pack["rule"], tokens), beat="hook")]
    lines += [Line(t, beat="proof") for t in [_fill(p, tokens) for p in pack["proofs"]]]
    lines += [Line(t, beat="intro") for t in [_fill(p, tokens) for p in pack["intro"]]]
    lines += [Line(t, beat="escalation") for t in take(pack["escalation"], spec["escalation"])]
    lines += [Line(t, beat="midpoint") for t in [_fill(p, tokens) for p in pack["midpoint"]]]
    lines += [Line(t, beat="climax") for t in take(pack["climax"], spec["climax"], must_include_last=2)]
    lines += [Line(t, beat="payoff") for t in [_fill(p, tokens) for p in pack["payoff"]]]
    return lines


# --------------------------------------------------------------------------
# --script-json loading (path or inline JSON)
# --------------------------------------------------------------------------

def _lines_from_text(text: str, beat: str = "escalation") -> list[Line]:
    parts = re.split(r"(?<=[.!?])\s+", text.strip())
    return [Line(p.strip(), beat=beat) for p in parts if p.strip()]


def load_script_json(source: str) -> tuple[list[Line], str | None]:
    """Supports: [str|{text,beat,scene}], {lines:[...]},
    {script|text|story: "..."}, plus an optional {title: "..."}."""
    text = source.strip()
    if text.startswith("{") or text.startswith("["):
        data = json.loads(text)
    else:
        path = Path(source)
        if not path.is_file():
            raise FileNotFoundError(f"--script-json not found: {source}")
        data = json.loads(path.read_text(encoding="utf-8"))

    title = None
    items: list = []
    if isinstance(data, list):
        items = data
    elif isinstance(data, dict):
        title = data.get("title") if isinstance(data.get("title"), str) else None
        for key in ("lines", "script", "dialogue", "story", "text"):
            if key in data:
                raw = data[key]
                if isinstance(raw, str):
                    return _lines_from_text(raw), title
                if not isinstance(raw, list):
                    raise ValueError(f"script-json '{key}' must be a list of lines or a string")
                items = raw
                break
    else:
        raise ValueError("--script-json must be a JSON list or object")

    lines: list[Line] = []
    for idx, item in enumerate(items):
        if isinstance(item, str):
            if not item.strip():
                raise ValueError(f"script-json line {idx + 1} is empty")
            lines.append(Line(item.strip(), beat="escalation"))
        elif isinstance(item, dict):
            body = item.get("text") or item.get("line") or item.get("script") or ""
            if not isinstance(body, str) or not body.strip():
                raise ValueError(f"script-json line {idx + 1} has no usable text")
            scene = item.get("scene") or item.get("image")
            if scene is not None and not isinstance(scene, str):
                raise ValueError(f"script-json line {idx + 1} scene must be a string path")
            lines.append(Line(
                body.strip(),
                beat=str(item.get("beat") or "escalation"),
                scene=scene,
            ))
        else:
            raise ValueError(
                f"script-json line {idx + 1} must be a string or object, got {type(item).__name__}"
            )
    if not lines:
        raise ValueError("--script-json produced no lines")
    return lines, title


def resolve_script(config: RenderConfig) -> tuple[list[Line], str]:
    """Return (lines, effective_title)."""
    if config.script_json:
        lines, json_title = load_script_json(config.script_json)
        title = config.title
        if json_title and config.title == "My Short":
            title = json_title
        return lines, title
    return build_story(config), config.title


# --------------------------------------------------------------------------
# Script quality lint -- the "does this clear the reference bar?" checks
# --------------------------------------------------------------------------

_STOP = set("the a an and or but if you your yours to of in on at for with was were is are it its this that then than so just like really very".split())


def lint_script(lines: list[Line], config: RenderConfig) -> list[str]:
    warnings: list[str] = []
    if not lines:
        return ["script is empty"]
    texts = [l.text for l in lines]
    words = sum(len(t.split()) for t in texts)
    low, high = LENGTHS[config.length]["words"]
    if not (low <= words <= high):
        warnings.append(
            f"word count {words} is outside the {config.length} target ({low}-{high}); "
            "reference Shorts run 78-163s, so pad or trim the beats"
        )
    est = words / WORDS_PER_SECOND + sum(BEAT_PAUSE.get(l.beat, DEFAULT_PAUSE) for l in lines)
    if est > 172:
        warnings.append(f"estimated runtime {est:.0f}s risks the 180s Shorts ceiling")
    first = texts[0]
    if len(first.split()) > 22:
        warnings.append("opening hook line runs past 22 words; the world rule must land in the first few seconds")
    if not re.search(r"\b(in this (world|town)|everyone|if you)\b", first, re.I):
        warnings.append("first line does not state a world rule (expected an 'In this world/town...' cold open)")
    for i, t in enumerate(texts):
        if len(t.split()) > 20:
            warnings.append(f"line {i + 1} is {len(t.split())} words; narration lines should stay punchy (<=20 words)")
    if len(set(texts)) < len(texts):
        warnings.append("duplicate lines detected; the seeded beat pools ran out before the length target")
    beats = [l.beat for l in lines]
    for needed in ("hook", "midpoint", "climax", "payoff"):
        if needed not in beats:
            warnings.append(f"missing '{needed}' beat; the reference structure needs hook -> proof -> midpoint -> climax -> payoff")
    sequence = ["hook", "midpoint", "climax", "payoff"]
    if all(b in beats for b in sequence):
        positions = [beats.index(b) for b in sequence]
        if positions != sorted(positions):
            warnings.append("beats are out of order; expected hook -> midpoint -> climax -> payoff")
    # Callback: the payoff should echo a content word from the opening (prop/rule).
    def content_words(s: str) -> set[str]:
        words = set()
        for raw in s.split():
            w = raw.strip(".,!?\"'").lower()
            if len(w) > 3 and w.endswith("s"):  # crude singularise: rules -> rule
                w = w[:-1]
            words.add(w)
        return words - _STOP
    opening = set().union(*(content_words(t) for t in texts[:3])) if texts else set()
    if texts and not (content_words(texts[-1]) & opening):
        warnings.append("payoff line does not callback a word/image from the opening lines")
    if config.style == "first":
        third_starts = sum(1 for t in texts if re.match(r"(they|he|she)\b", t, re.I))
        if third_starts > max(2, len(texts) // 3):
            warnings.append("first-person script keeps slipping into third-person subjects")
    return warnings


def script_stats(lines: list[Line]) -> dict:
    words = sum(len(l.text.split()) for l in lines)
    pauses = sum(BEAT_PAUSE.get(l.beat, DEFAULT_PAUSE) for l in lines[:-1])
    return {
        "lines": len(lines),
        "words": words,
        "beats": dict(Counter(l.beat for l in lines)),
        "estimated_seconds": round(words / WORDS_PER_SECOND + pauses, 1),
    }


def build_plan(config: RenderConfig, lines: list[Line], title: str, warnings: list[str]) -> dict:
    w, h = config.canvas()
    preset_name, crf = config.x264()
    stats = script_stats(lines)
    return {
        "title": title,
        "preset": config.resolved_preset_name(),
        "width": w,
        "height": h,
        "fps": config.fps(),
        "x264_preset": preset_name,
        "crf": crf,
        "threads": config.threads(),
        "cool": config.cool,
        "single_pass": True,
        "scale_upscale": False,
        "caption": "karaoke (word-by-word highlight) burned into Pillow frames during the single encode pass",
        "audio": "per-line edge-tts (WordBoundary timed) -> wav + beat pauses -> loudnorm target -14 LUFS (single-pass)"
                 + (" + music mixed under narration" if config.music and Path(config.music).is_file() else ""),
        "ffmpeg": FFMPEG,
        "ffprobe": FFPROBE,
        "style": config.style,
        "length": config.length,
        "rule": config.rule,
        "seed": config.seed,
        "voice": config.voice,
        "rate": config.rate,
        **stats,
        "lint_warnings": warnings,
        "script_preview": [l.text for l in lines[:4]],
        "output": str(config.output_path()),
    }


# --------------------------------------------------------------------------
# Karaoke captions
# --------------------------------------------------------------------------

def karaoke_word_index(words: list[str], progress: float) -> int:
    """Which word is being spoken at `progress` (0..1) through a line.

    Word timings are weighted by word length, which tracks spoken duration
    far better than assuming every word takes equal time.
    """
    if not words:
        return 0
    weights = [len(w) + 1 for w in words]
    total = sum(weights)
    target = min(max(progress, 0.0), 0.999) * total
    acc = 0
    for i, wt in enumerate(weights):
        acc += wt
        if target < acc:
            return i
    return len(words) - 1


def timed_word_index(timings: list[WordTiming], at_seconds: float) -> int:
    """Word index spoken at `at_seconds`, from real WordBoundary timings.

    Returns len(timings) once speech is finished (all words spoken, no
    highlight) -- callers clamp for display.
    """
    if not timings:
        return 0
    for i, t in enumerate(timings):
        if at_seconds < t.start + t.duration:
            return i
    return len(timings)


def _norm_token(text: str) -> str:
    """Normalized key for aligning TTS tokens to display words.

    Keeps alphanumerics only, so "mother-in-law" -> "motherinlaw",
    "don't" -> "dont", "3:00" -> "300" -- matching token streams that split
    on hyphens/colons/apostrophes.
    """
    return "".join(ch for ch in text.lower() if ch.isalnum())


def align_word_timings(words: list[str], timings: list[WordTiming]) -> list[WordTiming]:
    """Map edge-tts WordBoundary tokens onto display words by normalized text.

    Tokens are accumulated until their combined normalized text covers the
    next display word, so contractions/numbers/hyphenated words highlighted
    correctly even when the token count differs from the word count.
    Returns exactly one timing per display word (zero-duration at the final
    cursor for words with no remaining token). Idempotent on already-aligned
    timings.
    """
    if not words or not timings:
        return []
    aligned: list[WordTiming] = []
    ti = 0
    for word in words:
        key = _norm_token(word)
        if ti >= len(timings):
            start = aligned[-1].start + aligned[-1].duration if aligned else timings[0].start
            aligned.append(WordTiming(word, start, 0.0))
            continue
        if not key:
            t = timings[ti]
            ti += 1
            aligned.append(WordTiming(word, t.start, t.duration))
            continue
        acc = ""
        start = timings[ti].start
        end = start
        while ti < len(timings):
            tok = timings[ti]
            norm = _norm_token(tok.text)
            if norm and acc and not (key.startswith(acc + norm) or (acc + norm).startswith(key)):
                break  # this token belongs to a later word
            if norm:
                acc += norm
            end = tok.start + tok.duration
            ti += 1
            if len(acc) >= len(key):
                break
        aligned.append(WordTiming(word, start, max(0.0, end - start)))
    return aligned


def wrap_words(draw, words: list[str], font, max_width: float) -> list[list[str]]:
    lines: list[list[str]] = [[]]
    for word in words:
        trial = lines[-1] + [word]
        if lines[-1] and draw.textlength(" ".join(trial), font=font) > max_width:
            lines.append([word])
        else:
            lines[-1] = trial
    return [l for l in lines if l]


_BUNDLED_FONT = Path(__file__).resolve().parent / "assets" / "DejaVuSans-Bold.ttf"
_FONT_CANDIDATES = [
    str(_BUNDLED_FONT),
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "/Library/Fonts/Arial Bold.ttf",
    r"C:\Windows\Fonts\arialbd.ttf",
    "DejaVuSans-Bold.ttf",
]


def load_font(size: int):
    from PIL import ImageFont

    for candidate in _FONT_CANDIDATES:
        try:
            return ImageFont.truetype(candidate, size)
        except Exception:
            continue
    try:
        return ImageFont.load_default(size=size)
    except TypeError:  # older Pillow without a size parameter
        return ImageFont.load_default()


def draw_karaoke_caption(draw, words: list[str], current: int, center_x: float, bottom_y: float,
                         font, max_width: float = 10**9,
                         fill_spoken=(255, 255, 255), fill_current=(255, 209, 0),
                         fill_upcoming=(205, 212, 225)):
    """Draw wrapped caption lines ending at bottom_y; current word highlighted."""
    if not words:
        return
    wrapped = wrap_words(draw, words, font, max_width)
    line_h = int(font.size * 1.35) if hasattr(font, "size") else 48
    stroke = max(2, int(font.size * 0.12)) if hasattr(font, "size") else 3
    y = bottom_y - line_h * len(wrapped)
    idx = 0
    for row in wrapped:
        row_text = " ".join(row)
        row_w = draw.textlength(row_text, font=font)
        x = center_x - row_w / 2
        for word in row:
            color = fill_current if idx == current else fill_spoken if idx < current else fill_upcoming
            draw.text((x, y), word, font=font, fill=color, stroke_width=stroke, stroke_fill=(10, 10, 14))
            x += draw.textlength(word + " ", font=font)
            idx += 1
        y += line_h


# --------------------------------------------------------------------------
# Scene cards (procedural blocky figures) + optional real scene images
# --------------------------------------------------------------------------

def _lerp(a, b, t: float):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def _sky_palette(progress: float):
    """Day -> golden hour -> dusk across the runtime (the references' sun-down arc)."""
    day = ((74, 144, 217), (168, 216, 255))
    golden = ((240, 138, 66), (255, 205, 130))
    dusk = ((38, 34, 83), (96, 74, 140))
    if progress < 0.55:
        t = progress / 0.55
        return _lerp(day[0], golden[0], t), _lerp(day[1], golden[1], t)
    t = (progress - 0.55) / 0.45
    return _lerp(golden[0], dusk[0], t), _lerp(golden[1], dusk[1], t)


def _gradient_image(w: int, h: int, top, bottom):
    from PIL import Image, ImageDraw

    try:
        import numpy as np

        col = np.linspace(0, 1, h)[:, None, None]
        arr = (np.array(top)[None, None, :] * (1 - col) + np.array(bottom)[None, None, :] * col)
        arr = np.broadcast_to(arr, (h, w, 3)).astype("uint8")
        return Image.fromarray(arr.copy(), "RGB")
    except Exception:
        img = Image.new("RGB", (w, h), top)
        d = ImageDraw.Draw(img)
        for y in range(h):
            d.line([(0, y), (w, y)], fill=_lerp(top, bottom, y / max(1, h - 1)))
        return img


_LOCATION_WORDS = [
    ("school", ("school", "class", "teacher", "principal", "lunch", "break", "playground")),
    ("road", ("road", "truck", "street", "hill", "driveway", "bus", "parked")),
    ("home", ("home", "house", "porch", "mum", "mom", "bedroom", "garage", "kitchen")),
    ("park", ("park", "trees", "tree", "shed", "field")),
    ("shop", ("shop", "store", "queue", "market")),
]


def _location_for(text: str, index: int, seed: int) -> str:
    low = text.lower()
    for name, words in _LOCATION_WORDS:
        if any(w in low for w in words):
            return name
    return ["town", "school", "road", "home", "park"][(index + seed) % 5]


def _draw_building(draw, x, y_base, w, hgt, color, roof):
    draw.rectangle([x, y_base - hgt, x + w, y_base], fill=color)
    draw.polygon([(x - w * 0.08, y_base - hgt), (x + w / 2, y_base - hgt - hgt * 0.35),
                  (x + w * 1.08, y_base - hgt)], fill=roof)
    rows, cols = 2, 3
    for r in range(rows):
        for c in range(cols):
            wx = x + w * (0.14 + c * 0.28)
            wy = y_base - hgt + hgt * (0.18 + r * 0.38)
            draw.rectangle([wx, wy, wx + w * 0.16, wy + hgt * 0.2], fill=(235, 240, 250))


def _draw_tree(draw, x, y_base, s):
    draw.rectangle([x - s * 0.06, y_base - s * 0.5, x + s * 0.06, y_base], fill=(110, 72, 44))
    draw.ellipse([x - s * 0.42, y_base - s * 1.15, x + s * 0.42, y_base - s * 0.35], fill=(62, 140, 74))


def _draw_blocky(draw, cx, base_y, unit, shirt, pants, prop=None, clock_progress=0.0):
    """Blocky avatar: square head/torso/limbs -- a flat nod to the Roblox look."""
    skin = (245, 205, 160)
    head = unit * 0.62
    torso_w, torso_h = unit * 0.78, unit * 0.95
    leg_w, leg_h = unit * 0.30, unit * 0.72
    hip_y = base_y - leg_h
    torso_y = hip_y - torso_h
    head_y = torso_y - head
    # shadow
    draw.ellipse([cx - unit * 0.42, base_y - unit * 0.05, cx + unit * 0.42, base_y + unit * 0.03],
                 fill=(34, 56, 36))
    # legs + shoes
    draw.rectangle([cx - leg_w - unit * 0.05, hip_y, cx - unit * 0.05, base_y], fill=pants)
    draw.rectangle([cx + unit * 0.05, hip_y, cx + leg_w + unit * 0.05, base_y], fill=pants)
    # torso + arms
    arm_color = tuple(int(c * 0.80) for c in shirt)
    draw.rectangle([cx - unit * 0.52, torso_y + unit * 0.08, cx - torso_w / 2, hip_y], fill=arm_color)
    draw.rectangle([cx + torso_w / 2, torso_y + unit * 0.08, cx + unit * 0.52, hip_y], fill=arm_color)
    draw.rectangle([cx - torso_w / 2, torso_y, cx + torso_w / 2, hip_y], fill=shirt)
    # head + face
    draw.rectangle([cx - head / 2, head_y, cx + head / 2, torso_y], fill=skin)
    eye = max(2, int(unit * 0.07))
    draw.ellipse([cx - head * 0.22 - eye / 2, torso_y - head * 0.45, cx - head * 0.18 + eye / 2,
                  torso_y - head * 0.38], fill=(30, 30, 38))
    draw.ellipse([cx + head * 0.18 - eye / 2, torso_y - head * 0.45, cx + head * 0.18 + eye / 2,
                  torso_y - head * 0.38], fill=(30, 30, 38))
    draw.arc([cx - head * 0.22, torso_y - head * 0.34, cx + head * 0.22, torso_y - head * 0.05],
             start=15, end=165, fill=(30, 30, 38), width=max(2, int(unit * 0.05)))
    if prop == "hat":
        draw.polygon([(cx - head * 0.42, head_y + unit * 0.06), (cx, head_y - unit * 0.30),
                      (cx + head * 0.42, head_y + unit * 0.06)], fill=(214, 48, 49))
        draw.rectangle([cx - head * 0.62, head_y + unit * 0.02, cx + head * 0.62, head_y + unit * 0.12],
                       fill=(178, 34, 34))
    elif prop == "clock":
        r = unit * 0.34
        cy = torso_y + torso_h * 0.42
        draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(250, 250, 245), outline=(52, 52, 60),
                     width=max(3, int(unit * 0.07)))
        ang = math.radians(-90 + 300 * min(1.0, clock_progress))
        draw.line([(cx, cy), (cx + r * 0.7 * math.cos(ang), cy + r * 0.7 * math.sin(ang))],
                  fill=(214, 48, 49), width=max(3, int(unit * 0.08)))
    elif prop == "star":
        pts = []
        for k in range(10):
            rr = unit * (0.34 if k % 2 == 0 else 0.16)
            a = math.radians(-90 + k * 36)
            pts.append((cx + rr * math.cos(a), head_y - unit * 0.42 + rr * math.sin(a)))
        draw.polygon(pts, fill=(255, 209, 0), outline=(180, 130, 0))


def _draw_chair_prop(draw, cx, base_y, unit):
    red = (214, 48, 49)
    seat_y = base_y - unit * 0.52
    back_top = seat_y - unit * 0.58
    # back posts + top rail
    draw.rectangle([cx - unit * 0.30, back_top, cx - unit * 0.20, seat_y], fill=red)
    draw.rectangle([cx + unit * 0.20, back_top, cx + unit * 0.30, seat_y], fill=red)
    draw.rectangle([cx - unit * 0.34, back_top, cx + unit * 0.34, back_top + unit * 0.12], fill=red)
    # seat + legs
    draw.rectangle([cx - unit * 0.34, seat_y, cx + unit * 0.34, seat_y + unit * 0.10], fill=red)
    draw.rectangle([cx - unit * 0.30, seat_y, cx - unit * 0.20, base_y], fill=red)
    draw.rectangle([cx + unit * 0.20, seat_y, cx + unit * 0.30, base_y], fill=red)


def scene_image_for(line: Line, index: int, config: RenderConfig, script_dir: Path | None) -> Path | None:
    """Real rendered scene (e.g. a Roblox screenshot) beats the procedural card."""
    candidates: list[Path] = []
    if line.scene:
        p = Path(line.scene)
        candidates += [p, Path.cwd() / p]
        if script_dir:
            candidates.append(script_dir / p)
    if config.scenes_dir:
        folder = Path(config.scenes_dir)
        for ext in ("jpg", "jpeg", "png", "webp"):
            candidates.append(folder / f"{index + 1:03d}.{ext}")
            candidates.append(folder / f"{index}.{ext}")
    for c in candidates:
        if c.is_file():
            return c
    return None


def _cover_image(path: Path, w: int, h: int):
    from PIL import Image, ImageOps

    img = Image.open(path).convert("RGB")
    return ImageOps.fit(img, (w, h), Image.LANCZOS)


def render_scene_base(line: Line, config: RenderConfig, index: int, global_progress: float,
                      image_path: Path | None) -> object:
    from PIL import Image, ImageDraw

    w, h = config.canvas()
    if image_path is not None:
        base = _cover_image(image_path, w, h)
        # gentle bottom darkening so karaoke captions stay readable on photos
        overlay = Image.new("L", (1, h), 0)
        for y in range(h):
            overlay.putpixel((0, y), int(150 * max(0.0, (y - h * 0.55) / (h * 0.45))))
        dark = Image.new("RGB", (w, h), (0, 0, 0))
        base = Image.composite(dark, base, overlay.resize((w, h)))
        return base

    top, bottom = _sky_palette(global_progress)
    img = _gradient_image(w, h, top, bottom)
    draw = ImageDraw.Draw(img, "RGBA")
    rng = random.Random(config.seed * 1000 + index)

    # sun sinks across the runtime; near the end it is a low orange disc
    sun_x, sun_y = w * 0.86, h * (0.08 + 0.40 * global_progress)
    sun_r = w * 0.09
    sun_color = _lerp((255, 220, 90), (255, 110, 40), global_progress)
    for _ in range(3):  # puffy cloud clusters, behind the sun and never across it
        cx, cy = rng.uniform(0, w), rng.uniform(h * 0.05, h * 0.22)
        if abs(cx - sun_x) < w * 0.24 and abs(cy - sun_y) < h * 0.10:
            cx = (cx + w * 0.45) % w
        cw = rng.uniform(w * 0.18, w * 0.28)
        for dx, dy, ww in ((0.0, 0.0, cw), (cw * 0.22, -cw * 0.10, cw * 0.55), (cw * 0.55, -cw * 0.04, cw * 0.45)):
            draw.ellipse([cx + dx, cy + dy, cx + dx + ww, cy + dy + ww * 0.42], fill=(238, 244, 250, 255))
    draw.ellipse([sun_x - sun_r, sun_y - sun_r, sun_x + sun_r, sun_y + sun_r], fill=sun_color + (255,))

    horizon = int(h * 0.60)
    location = _location_for(line.text, index, config.seed)
    ground_main, ground_second = (58, 122, 64), (44, 96, 52)
    if location == "school":
        _draw_building(draw, w * 0.08, horizon, w * 0.52, h * 0.20, (196, 120, 86), (120, 58, 46))
        _draw_tree(draw, w * 0.82, horizon, w * 0.20)
        _draw_tree(draw, w * 0.93, horizon, w * 0.15)
    elif location == "home":
        _draw_building(draw, w * 0.55, horizon, w * 0.38, h * 0.17, (220, 196, 150), (150, 84, 60))
        _draw_tree(draw, w * 0.18, horizon, w * 0.18)
    elif location == "shop":
        _draw_building(draw, w * 0.12, horizon, w * 0.42, h * 0.16, (170, 170, 190), (90, 90, 120))
        _draw_building(draw, w * 0.60, horizon, w * 0.30, h * 0.13, (190, 160, 140), (110, 80, 66))
    elif location == "park":
        for tx in (0.14, 0.30, 0.78, 0.92):
            _draw_tree(draw, w * tx, horizon, w * (0.16 + rng.uniform(0, 0.05)))
    elif location == "road":
        pass  # road drawn below carries this scene
    else:  # town skyline
        _draw_building(draw, w * 0.05, horizon, w * 0.28, h * 0.14, (120, 130, 160), (80, 84, 110))
        _draw_building(draw, w * 0.36, horizon, w * 0.24, h * 0.11, (150, 150, 170), (96, 96, 120))
        _draw_tree(draw, w * 0.86, horizon, w * 0.17)

    # ground + perspective path/road
    draw.rectangle([0, horizon, w, h], fill=ground_main + (255,))
    draw.rectangle([0, horizon + h * 0.13, w, h], fill=ground_second + (255,))
    if location == "road":
        draw.polygon([(w * 0.30, horizon), (w * 0.70, horizon), (w * 1.05, h), (w * -0.05, h)],
                     fill=(74, 74, 84, 255))
        for i in range(4):
            y = horizon + h * (0.05 + i * 0.07)
            dw = w * (0.02 + i * 0.016)
            draw.rectangle([w / 2 - dw / 2, y, w / 2 + dw / 2, y + h * 0.03], fill=(245, 220, 80, 255))
    else:
        draw.polygon([(w * 0.42, horizon), (w * 0.58, horizon), (w * 0.85, h), (w * 0.15, h)],
                     fill=(196, 164, 110, 255))

    # characters: camera distance by beat (references punch in for climax/payoff)
    pack = resolve_premise(config.rule)
    prop = pack.get("prop") if not config.script_json else "star"
    beat = line.beat
    if beat in ("climax", "payoff"):
        unit_h, unit_p = w * 0.36, w * 0.28
        hx, px = w * 0.40, w * 0.74
    elif beat in ("midpoint", "intro"):
        unit_h, unit_p = w * 0.30, w * 0.24
        hx, px = w * 0.38, w * 0.66
    else:
        unit_h, unit_p = w * 0.25, w * 0.21
        hx, px = w * 0.38, w * 0.64
    base_y = horizon + int(h * 0.14)  # feet just above the caption strip
    _draw_blocky(draw, px, base_y, unit_p, (214, 48, 49), (52, 64, 110))
    _draw_blocky(draw, hx, base_y, unit_h, (32, 128, 196), (40, 44, 70),
                 prop=prop, clock_progress=global_progress)
    if prop == "chair":
        _draw_chair_prop(draw, w * 0.50, base_y, unit_p)
    return img


def frame_for(base, config: RenderConfig, line: Line, local_progress: float):
    """Ken-Burns style crop/zoom of the cached scene card for this frame."""
    from PIL import Image

    w, h = base.size
    if line.beat in ("climax", "payoff"):
        z0, z1 = 1.10, 1.24
    elif line.beat in ("midpoint", "intro"):
        z0, z1 = 1.04, 1.14
    else:
        z0, z1 = 1.00, 1.09
    zoom = z0 + (z1 - z0) * local_progress
    cw, ch = w / zoom, h / zoom
    cx = w / 2 + (local_progress - 0.5) * w * 0.04
    cy = h / 2 + (local_progress - 0.5) * h * 0.02
    box = [max(0, cx - cw / 2), max(0, cy - ch / 2), min(w, cx + cw / 2), min(h, cy + ch / 2)]
    return base.crop(box).resize((w, h), Image.LANCZOS)


def draw_frame_overlays(img, config: RenderConfig, line: Line, local_progress: float,
                        global_elapsed: float, global_total: float, title: str,
                        timings: list[WordTiming] | None = None,
                        speech_seconds: float | None = None,
                        current_override: int | None = None):
    from PIL import ImageDraw

    draw = ImageDraw.Draw(img, "RGBA")
    w, h = img.size
    # title card over the cold open (first ~2.5s), like the reference title beats
    if global_elapsed < 2.5 and title:
        title_size = max(30, int(w * 0.095))
        font_title = load_font(title_size)
        while title_size > 24 and draw.textlength(title, font=font_title) > w * 0.82:
            title_size -= 4
            font_title = load_font(title_size)
        tw = draw.textlength(title, font=font_title)
        ty = h * 0.14
        pad_x, pad_y = w * 0.05, h * 0.022
        draw.rounded_rectangle([w / 2 - tw / 2 - pad_x, ty - pad_y, w / 2 + tw / 2 + pad_x,
                                ty + title_size + pad_y], radius=int(w * 0.04), fill=(0, 0, 0, 130))
        draw.text((w / 2 - tw / 2, ty), title, font=font_title, fill=(255, 209, 0),
                  stroke_width=max(2, int(w * 0.008)), stroke_fill=(10, 10, 14))
    # karaoke caption, lower third
    words = line.text.split()
    if current_override is not None:
        current = current_override
    elif timings:
        aligned = align_word_timings(words, timings)
        span = speech_seconds if speech_seconds else (aligned[-1].start + aligned[-1].duration)
        current = min(timed_word_index(aligned, local_progress * span), len(words))
    else:  # silent fallback only: character-weighted estimate
        current = karaoke_word_index(words, local_progress)
    emphasis = 1.12 if line.beat in ("hook", "climax", "payoff") else 1.0
    font = load_font(max(26, int(w * 0.064 * emphasis)))
    # local rounded backdrop behind the caption block (no full-width strip)
    wrapped = wrap_words(draw, words, font, w * 0.86)
    line_h = int(font.size * 1.35) if hasattr(font, "size") else 48
    block_w = max((draw.textlength(" ".join(r), font=font) for r in wrapped), default=0)
    block_top = h * 0.955 - line_h * len(wrapped)
    pad_x, pad_y = w * 0.035, line_h * 0.18
    draw.rounded_rectangle([max(4, w / 2 - block_w / 2 - pad_x), block_top - pad_y,
                            min(w - 4, w / 2 + block_w / 2 + pad_x), h * 0.965],
                           radius=int(w * 0.03), fill=(0, 0, 0, 115))
    draw_karaoke_caption(draw, words, current, w / 2, h * 0.955, font, max_width=w * 0.86)
    # progress bar
    frac = min(1.0, global_elapsed / max(1.0, global_total))
    draw.rectangle([0, h - max(6, h * 0.008), w, h], fill=(255, 255, 255, 70))
    draw.rectangle([0, h - max(6, h * 0.008), w * frac, h], fill=(255, 209, 0, 255))
    return img


# --------------------------------------------------------------------------
# Audio: TTS per line -> wav segments (+ beat pauses) -> mix_construction
# --------------------------------------------------------------------------

def _duration_from_ffmpeg_stderr(path: Path) -> float | None:
    """Fallback duration parse from `ffmpeg -i` stderr (when ffprobe is absent)."""
    try:
        result = subprocess.run([FFMPEG, "-hide_banner", "-i", str(path)],
                                capture_output=True, text=True, timeout=20)
    except (OSError, subprocess.SubprocessError):
        return None
    m = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", result.stderr or "")
    if not m:
        return None
    hours, minutes, seconds = int(m.group(1)), int(m.group(2)), float(m.group(3))
    return hours * 3600 + minutes * 60 + seconds


def probe_duration(path: Path) -> float | None:
    try:
        out = subprocess.run(
            [FFPROBE, "-v", "error", "-show_entries", "format=duration",
             "-of", "json", str(path)],
            capture_output=True, text=True, timeout=20,
        )
        return float(json.loads(out.stdout)["format"]["duration"])
    except Exception:
        return _duration_from_ffmpeg_stderr(path)


def synthesize_line(text: str, config: RenderConfig, out_mp3: Path) -> list[WordTiming]:
    """Synthesize one line via edge-tts, returning real WordBoundary timings.

    Uses Communicate.stream() (not .save()) so karaoke can highlight the word
    actually being spoken. Offsets/durations arrive in 100ns ticks.
    """
    import edge_tts

    async def _collect() -> list[WordTiming]:
        timings: list[WordTiming] = []
        chunks: list[bytes] = []
        async for chunk in edge_tts.Communicate(text, config.voice, rate=config.rate).stream():
            ctype = chunk.get("type")
            if ctype == "audio":
                chunks.append(chunk["data"])
            elif ctype == "WordBoundary":
                timings.append(WordTiming(
                    text=str(chunk.get("text", "")),
                    start=float(chunk.get("offset", 0)) / 10_000_000,
                    duration=float(chunk.get("duration", 0)) / 10_000_000,
                ))
        out_mp3.write_bytes(b"".join(chunks))
        return align_word_timings(text.split(), timings)

    return asyncio.run(_collect())


def _ffmpeg_convert(src: Path, dst: Path, config: RenderConfig) -> None:
    cmd = [FFMPEG, "-y", "-i", str(src)] + \
          ["-ar", "44100", "-ac", "1", "-c:a", "pcm_s16le"] + thread_args(config.cool) + [str(dst)]
    _run(cmd, f"convert {src.name}")


def _silence_wav(path: Path, seconds: float, config: RenderConfig) -> Path:
    cmd = [FFMPEG, "-y", "-f", "lavfi", "-i", "anullsrc=channel_layout=mono:r=44100",
           "-t", f"{seconds:.3f}", "-c:a", "pcm_s16le"] + thread_args(config.cool) + [str(path)]
    _run(cmd, "silence segment")
    return path


def mix_audio(segment_wavs: list[Path], output_wav: Path, config: RenderConfig,
              total_seconds: float) -> Path:
    """Concat narration segments, then (optionally) mix music under it at a reduced
    weight and apply single-pass loudnorm (target -14 LUFS)."""
    work = output_wav.parent
    list_path = work / "concat.txt"
    # Segments live in `work`; relative names avoid quoting/abs-path breakage.
    list_path.write_text("".join(f"file '{p.name}'\n" for p in segment_wavs), encoding="utf-8")
    voice_wav = work / "voice.wav"
    _run([FFMPEG, "-y", "-f", "concat", "-safe", "0", "-i", str(list_path),
          "-ar", "44100", "-ac", "1", "-c:a", "pcm_s16le"] + thread_args(config.cool) + [str(voice_wav)],
         "concat narration")

    loudnorm = "loudnorm=I=-14:TP=-1.5:LRA=11"
    fade_start = max(0.0, total_seconds - 3.0)
    if config.music and Path(config.music).is_file():
        # Voice is the FIRST amix input and duration=first, with the music
        # looped infinitely underneath: the mix ends when the narration ends.
        # Fades live on the MUSIC stem only; the voice goes to loudnorm unfaded
        # so the final payoff line is never attenuated. weights do the ducking.
        filt = (f"[1:a]volume=1.0[v];"
                f"[0:a]afade=t=in:st=0:d=1,afade=t=out:st={fade_start:.3f}:d=3[m];"
                f"[v][m]amix=inputs=2:duration=first:dropout_transition=2:normalize=0:weights=1 0.16,"
                f"{loudnorm}[a]")
        cmd = [FFMPEG, "-y", "-stream_loop", "-1", "-i", str(config.music), "-i", str(voice_wav),
               "-filter_complex", filt, "-map", "[a]", "-t", f"{total_seconds:.3f}",
               "-ar", "44100", "-ac", "1",
               "-c:a", "pcm_s16le"] + thread_args(config.cool) + [str(output_wav)]
    else:
        filt = loudnorm  # no narration fade: the payoff line must land at full level
        cmd = [FFMPEG, "-y", "-i", str(voice_wav), "-af", filt, "-ar", "44100", "-ac", "1",
               "-c:a", "pcm_s16le"] + thread_args(config.cool) + [str(output_wav)]
    _run(cmd, "audio mix")
    return output_wav


# --------------------------------------------------------------------------
# Encode: single-pass burn (Pillow frames carry the captions) --cool safe
# --------------------------------------------------------------------------

def build_encode_command(config: RenderConfig, mixed_audio: Path, output: Path) -> list[str]:
    """One encode pass: raw Pillow frames (captions already burned in) + mixed audio.

    --cool / low-heat: canvas capped (see RenderConfig.canvas), no 4K scale
    upscale filter anywhere, single-pass burn, ultrafast x264, -threads 2.
    """
    w, h = config.canvas()
    x264_preset, crf = config.x264()
    cmd = [FFMPEG, "-y",
           "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}", "-r", str(config.fps()), "-i", "-",
           "-i", str(mixed_audio),
           "-map", "0:v:0", "-map", "1:a:0",
           "-c:v", "libx264", "-preset", x264_preset, "-crf", str(crf),
           "-pix_fmt", "yuv420p",
           "-c:a", "aac", "-b:a", "128k", "-ar", "44100"]
    cmd += thread_args(config.cool)
    cmd += ["-movflags", "+faststart", str(output)]
    return cmd


def _frame_span(start: float, end: float, fps: int) -> int:
    """Frames between two timeline points via cumulative boundary rounding.

    Summing per-line round(duration*fps) values lets rounding errors
    accumulate against the audio timeline; differencing rounded cumulative
    boundaries keeps total frames == round(total*fps) and starts aligned.
    """
    return max(0, round(end * fps) - round(start * fps))


# --------------------------------------------------------------------------
# Top level
# --------------------------------------------------------------------------

def render_short(config: RenderConfig):
    lines, title = resolve_script(config)
    warnings = lint_script(lines, config)
    plan = build_plan(config, lines, title, warnings)
    if config.strict and warnings:
        raise ValueError("script failed quality lint:\n- " + "\n- ".join(warnings))
    if config.dry_run:
        return plan

    _preflight(config)

    output = config.output_path()
    output.parent.mkdir(parents=True, exist_ok=True)
    script_dir = None
    if config.script_json and not config.script_json.strip().startswith(("{", "[")):
        script_dir = Path(config.script_json).resolve().parent

    with tempfile.TemporaryDirectory(prefix="short-") as tmp:
        work = Path(tmp)
        segment_wavs: list[Path] = []
        line_durations: list[float] = []
        line_timings: list[list[WordTiming]] = []
        silence_cache: dict[float, Path] = {}

        for i, line in enumerate(lines):
            mp3 = work / f"line{i:03d}.mp3"
            wav = work / f"line{i:03d}.wav"
            timings: list[WordTiming] = []
            try:
                timings = synthesize_line(line.text, config, mp3)
                _ffmpeg_convert(mp3, wav, config)
                duration = probe_duration(wav) or estimate_seconds(line.text)
            except Exception as exc:
                if not config.allow_silent_audio:
                    raise RuntimeError(
                        f"edge-tts failed on line {i + 1} ({config.voice}): {exc}. "
                        "Check network/voice, or pass --allow-silent-audio for a visuals-only smoke render."
                    ) from exc
                print(f"warning: silent-audio fallback for line {i + 1}: {exc}", file=sys.stderr)
                timings = []
                duration = estimate_seconds(line.text)
                _silence_wav(wav, duration, config)
            segment_wavs.append(wav)
            line_durations.append(duration)
            line_timings.append(timings)
            if i < len(lines) - 1:  # beat pause rides inside this line's frame window
                pause = BEAT_PAUSE.get(line.beat, DEFAULT_PAUSE)
                if pause > 0:
                    key = round(pause, 2)
                    if key not in silence_cache:
                        silence_cache[key] = _silence_wav(work / f"pause{key}.wav", pause, config)
                    segment_wavs.append(silence_cache[key])

        pauses = [BEAT_PAUSE.get(l.beat, DEFAULT_PAUSE) if i < len(lines) - 1 else 0.0
                  for i, l in enumerate(lines)]
        total_seconds = sum(line_durations) + sum(pauses)
        mixed = mix_audio(segment_wavs, work / "mixed.wav", config, total_seconds)
        mixed_duration = probe_duration(mixed)
        if mixed_duration is not None and abs(mixed_duration - total_seconds) > max(1.0, 0.02 * total_seconds):
            raise RuntimeError(
                f"audio/video duration mismatch: mixed audio is {mixed_duration:.2f}s but the "
                f"frame plan is {total_seconds:.2f}s (ffprobe/ffmpeg duration check failed)"
            )

        cmd = build_encode_command(config, mixed, output)
        proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL,
                                stderr=subprocess.PIPE)
        fps = config.fps()
        try:
            elapsed = 0.0
            for i, line in enumerate(lines):
                speech_seconds = line_durations[i]
                pause_seconds = pauses[i]
                global_progress = elapsed / max(1.0, total_seconds)
                image_path = scene_image_for(line, i, config, script_dir)
                base = render_scene_base(line, config, i, global_progress, image_path)
                timings = line_timings[i] if i < len(line_timings) else []
                # Speech frames: karaoke progress spans speech only, so every
                # word finishes highlighting before the pause begins.
                # Frame counts use cumulative boundary rounding (_frame_span)
                # so per-line rounding cannot drift from the audio timeline.
                speech_frames = max(1, _frame_span(elapsed, elapsed + speech_seconds, fps))
                speech_base_frame = round(elapsed * fps)
                for f in range(speech_frames):
                    local = f / max(1, speech_frames - 1) if speech_frames > 1 else 0.0
                    frame_elapsed = (speech_base_frame + f) / fps
                    frame = frame_for(base, config, line, local)
                    frame = draw_frame_overlays(frame, config, line, local, frame_elapsed,
                                                total_seconds, title,
                                                timings=timings, speech_seconds=speech_seconds)
                    proc.stdin.write(frame.tobytes())
                # Pause frames: hold the finished caption (no highlight) while
                # the beat breathes, still advancing title/progress timers.
                pause_frames = _frame_span(elapsed + speech_seconds,
                                           elapsed + speech_seconds + pause_seconds, fps)
                pause_base_frame = round((elapsed + speech_seconds) * fps)
                for f in range(pause_frames):
                    frame_elapsed = (pause_base_frame + f) / fps
                    frame = frame_for(base, config, line, 1.0)
                    frame = draw_frame_overlays(frame, config, line, 1.0, frame_elapsed,
                                                total_seconds, title,
                                                timings=timings, speech_seconds=speech_seconds,
                                                current_override=len(line.text.split()))
                    proc.stdin.write(frame.tobytes())
                elapsed += speech_seconds + pause_seconds
        except BrokenPipeError:
            err = proc.stderr.read().decode(errors="ignore") if proc.stderr else ""
            raise RuntimeError(f"ffmpeg encode died: {err.strip().splitlines()[-1:] }")
        finally:
            if proc.stdin:
                proc.stdin.close()
        err = proc.stderr.read().decode(errors="ignore") if proc.stderr else ""
        if proc.wait() != 0:
            raise RuntimeError(f"ffmpeg encode failed: {err.strip().splitlines()[-8:]}")

    if not output.is_file() or output.stat().st_size == 0:
        raise RuntimeError(f"render produced no output at {output}")
    return output


# --------------------------------------------------------------------------
# CLI (render.py doubles as a CLI; cli_render.py is the workflow entry point)
# --------------------------------------------------------------------------

def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="render.py",
        description="Render a shorts-studio Short.",
    )
    p.add_argument("--preset", default="default",
                   help="Render preset: default (720x1280) | cinematic (1080x1920) | fast (540x960)")
    p.add_argument("--rule", default="fake-real",
                   help="Premise pack: fake-real | watched | speed-clock, or a free-text world-rule sentence "
                        "to use as the opening line")
    p.add_argument("--style", choices=["first", "third"], default="first",
                   help="Narration person: first-person narrator, or third-person named hero")
    p.add_argument("--length", choices=["short", "standard", "long"], default="standard",
                   help="Runtime band (estimated at 150wpm: short ~90-102s, standard ~121-134s, long ~155-167s)")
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
                   help="Folder of per-line scene images (001.jpg, 002.png, ...) instead of procedural cards")
    p.add_argument("--strict", action="store_true", help="Fail when the script-quality lint warns")
    p.add_argument("--allow-silent-audio", dest="allow_silent_audio", action="store_true",
                   help="Smoke-test only: silent audio when edge-tts is unreachable")
    p.add_argument("--dry-run", dest="dry_run", action="store_true",
                   help="Print the render plan, script stats and lint warnings, then exit (no ffmpeg/tts needed)")
    return p

def config_from_args(args: argparse.Namespace) -> RenderConfig:
    return RenderConfig(
        preset=args.preset, rule=args.rule, style=args.style, length=args.length,
        seed=args.seed, voice=args.voice, title=args.title, script_json=args.script_json,
        cool=args.cool, output=args.output, output_dir=args.output_dir, rate=args.rate,
        music=args.music, scenes_dir=args.scenes_dir, strict=args.strict,
        allow_silent_audio=args.allow_silent_audio, dry_run=args.dry_run,
    )


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        result = render_short(config_from_args(args))
    except (RuntimeError, ValueError, FileNotFoundError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    if isinstance(result, dict):
        print(json.dumps(result, indent=2))
    else:
        print(result)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
