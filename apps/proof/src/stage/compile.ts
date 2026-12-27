import { CAMERA_PRESET_IDS, SET_BOUNDS } from './catalog';
import { CLIPS } from './clips';
import { estimateWordTimings } from './captions';
import type {
  ActorCue,
  ActorDef,
  CameraPresetId,
  CaptionCue,
  SceneDef,
  ScriptLine,
  SetId,
  ShotDef,
  Story,
  StoryScript,
  Vec3,
} from './types';

/**
 * The story compiler.
 *
 * Input: a list of narration lines, each with a set, a cast and an action.
 * Output: scenes, shots, actor cues and captions that the existing engine can
 * render without knowing anything about the story.
 *
 * This is the component that makes the product capable of *many* videos rather
 * than one hand-built demo: writing a new story is writing sentences, and the
 * compiler decides the shots.
 *
 * Two rules keep the output watchable rather than mechanical:
 *   1. Cuts land roughly every 2 seconds, matching the measured pacing of the
 *      format this is modelled on (196 words/min, ~2 s per beat).
 *   2. Framing rotates, and never repeats the previous preset, so consecutive
 *      shots always look different even when the set does not change.
 */

/** Measured from the reference short: 461 words in 141 s. */
const DEFAULT_WPM = 196;
const FPS = 30;
/** Below this length a beat is one shot; above it, the beat is split. */
const SPLIT_THRESHOLD_MS = 3600;
const CROSSFADE_MS = 700;
const MIN_LINE_MS = 1500;
/** Air between the end of a spoken line and the next cut. */
const NARRATION_TAIL_MS = 260;

const CAMERA_ROTATION: CameraPresetId[] = ['wide', 'medium', 'closeup', 'overShoulder', 'lowAngle', 'orbit'];

const wordsIn = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

function anchorsFor(setId: SetId): Record<'centre' | 'left' | 'right' | 'back', Vec3> {
  const bounds = SET_BOUNDS[setId];
  const frontZ = Math.min(bounds.maxZ - 1.4, 1.4);
  return {
    centre: [0, 0, frontZ * 0.25],
    left: [bounds.minX * 0.45, 0, frontZ],
    right: [bounds.maxX * 0.45, 0, frontZ],
    back: [0, 0, Math.max(bounds.minZ + 1.4, -2.2)],
  };
}

/** Where the i-th cast member stands. Lead centre-ish, others flanking. */
function slotFor(index: number, setId: SetId): Vec3 {
  const anchors = anchorsFor(setId);
  if (index === 0) return anchors.centre;
  if (index === 1) return anchors.right;
  if (index === 2) return anchors.left;
  return anchors.back;
}

const facingToward = (from: Vec3, to: Vec3): number => {
  const dx = to[0] - from[0];
  const dz = to[2] - from[2];
  return (Math.atan2(dx, dz) * 180) / Math.PI;
};

interface SceneDraft {
  setId: SetId;
  lines: Array<{ line: ScriptLine; atMs: number; durationMs: number }>;
}

function groupIntoScenes(script: StoryScript, durations: number[]): SceneDraft[] {
  const scenes: SceneDraft[] = [];
  let cursor = 0;
  script.lines.forEach((line, index) => {
    const durationMs = durations[index];
    const current = scenes[scenes.length - 1];
    if (!current || current.setId !== line.set) {
      scenes.push({ setId: line.set, lines: [{ line, atMs: 0, durationMs }] });
    } else {
      current.lines.push({ line, atMs: current.lines.reduce((sum, entry) => sum + entry.durationMs, 0), durationMs });
    }
    cursor += durationMs;
  });
  void cursor;
  return scenes;
}

function buildScene(
  draft: SceneDraft,
  sceneIndex: number,
  startMs: number,
  previousSetId: SetId | null,
): SceneDef {
  const durationMs = draft.lines.reduce((sum, entry) => sum + entry.durationMs, 0);

  // Cast across the scene, in order of first appearance.
  const castOrder: string[] = [];
  for (const entry of draft.lines) {
    for (const characterId of entry.line.cast) {
      if (!castOrder.includes(characterId)) castOrder.push(characterId);
    }
  }

  const actors: ActorDef[] = castOrder.map((characterId, index) => {
    const home = slotFor(index, draft.setId);
    const cues: ActorCue[] = [];
    let cursorMs = 0;

    draft.lines.forEach((entry, lineIndex) => {
      const present = entry.line.cast.includes(characterId);
      if (!present) return;
      const isLead = entry.line.cast[0] === characterId;
      const clip = isLead ? entry.line.action ?? (lineIndex % 2 === 0 ? 'talk' : 'idle') : 'idle';

      // Locomotion beats move the lead between flanking positions so the story
      // travels through the set instead of standing still in it.
      const locomotion = clip === 'walk' || clip === 'run';
      const target = locomotion
        ? slotFor(index === 0 ? (lineIndex % 2 === 0 ? 1 : 0) : 0, draft.setId)
        : undefined;

      const facingTarget: Vec3 =
        entry.line.cast.length > 1 && isLead
          ? slotFor(entry.line.cast.length > 1 ? (index === 0 ? 1 : 0) : 0, draft.setId)
          : entry.line.cast.length > 1
            ? slotFor(0, draft.setId)
            : [0, 0, 0];

      cues.push({
        atMs: cursorMs,
        clip: CLIPS[clip] ? clip : 'idle',
        ...(entry.line.mood ? { mood: entry.line.mood } : {}),
        ...(target ? { to: target, moveMs: entry.durationMs } : {}),
        facingDeg: present ? facingToward(home, facingTarget) : undefined,
      });
      cursorMs += entry.durationMs;
      void lineIndex;
    });

    if (cues.length === 0) cues.push({ atMs: 0, clip: 'idle' });

    return {
      id: characterId,
      name: characterId,
      characterId,
      start: home,
      facingDeg: facingToward(home, [0, 0, 0]),
      cues,
    };
  });

  // Shots: one per beat, split when the beat is long enough to deserve two.
  const shots: ShotDef[] = [];
  let shotCursor = 0;
  let previousCamera: CameraPresetId | null = null;

  const pickCamera = (preferred: CameraPresetId | undefined, isFirst: boolean): CameraPresetId => {
    if (preferred) return preferred;
    if (isFirst) return 'wide';
    const startIndex = (sceneIndex * 2 + shots.length) % CAMERA_ROTATION.length;
    for (let offset = 0; offset < CAMERA_ROTATION.length; offset += 1) {
      const candidate = CAMERA_ROTATION[(startIndex + offset) % CAMERA_ROTATION.length];
      if (candidate !== previousCamera) return candidate;
    }
    return 'medium';
  };

  draft.lines.forEach((entry, lineIndex) => {
    const lead = entry.line.cast[0] ?? castOrder[0];
    const secondary = entry.line.cast[1];
    const isFirst = shots.length === 0;

    const leadCamera = entry.line.camera ?? (entry.line.cast.length > 1 && lineIndex % 4 === 3 ? 'overShoulder' : undefined);

    if (entry.durationMs >= SPLIT_THRESHOLD_MS) {
      const firstMs = Math.round(entry.durationMs * 0.55);
      const secondMs = entry.durationMs - firstMs;
      const cameraA = pickCamera(leadCamera, isFirst);
      previousCamera = cameraA;
      shots.push({
        atMs: shotCursor,
        durationMs: firstMs,
        camera: cameraA,
        subject: lead,
        secondary,
      });
      shotCursor += firstMs;
      const cameraB = pickCamera(undefined, false);
      previousCamera = cameraB;
      shots.push({
        atMs: shotCursor,
        durationMs: secondMs,
        camera: cameraB,
        subject: secondary ?? lead,
        secondary: secondary ? lead : undefined,
      });
      shotCursor += secondMs;
    } else {
      const camera = pickCamera(leadCamera, isFirst);
      previousCamera = camera;
      shots.push({
        atMs: shotCursor,
        durationMs: entry.durationMs,
        camera,
        subject: lead,
        secondary,
      });
      shotCursor += entry.durationMs;
    }
  });

  const crowd = draft.lines.reduce((max, entry) => Math.max(max, entry.line.crowd ?? 0), 0);

  return {
    id: `scene-${sceneIndex + 1}`,
    name: draft.setId,
    setId: draft.setId,
    startMs,
    durationMs,
    transition:
      previousSetId === null
        ? { kind: 'cut', ms: 0 }
        : previousSetId === draft.setId
          ? { kind: 'cut', ms: 0 }
          : { kind: 'crossfade', ms: CROSSFADE_MS },
    ...(crowd > 0 ? { crowd } : {}),
    actors,
    shots,
  };
}

/**
 * Compile a script into a story.
 *
 * `measuredMs` is the narration's actual per-line duration, when it exists.
 * Passing it is what makes speech and picture the same thing: every beat is
 * exactly as long as the line takes to say, so a caption cannot drift away from
 * the voice. Without it, durations are estimated from word count at the
 * measured pace of the reference format.
 */
export function compileStory(script: StoryScript, measuredMs?: number[]): Story {
  const wpm = script.wpm ?? DEFAULT_WPM;
  const durations = script.lines.map((line, index) => {
    const measured = measuredMs?.[index];
    if (measured !== undefined && Number.isFinite(measured)) {
      // A beat the camera can sit on: the speech plus a breath, never a flash.
      return Math.max(MIN_LINE_MS, Math.round(measured + NARRATION_TAIL_MS));
    }
    const estimate = (wordsIn(line.text) / wpm) * 60_000;
    const requested = line.seconds !== undefined ? line.seconds * 1000 : estimate;
    return Math.max(MIN_LINE_MS, Math.round(requested));
  });

  const drafts = groupIntoScenes(script, durations);
  const scenes: SceneDef[] = [];
  let startMs = 0;
  let previousSetId: SetId | null = null;

  drafts.forEach((draft, index) => {
    const scene = buildScene(draft, index, startMs, previousSetId);
    scenes.push(scene);
    startMs += scene.durationMs;
    previousSetId = draft.setId;
  });

  // Captions: one per narration line, held slightly inside the beat.
  const captions: CaptionCue[] = [];
  let captionCursor = 0;
  script.lines.forEach((line, index) => {
    const durationMs = durations[index];
    const atMs = captionCursor + 60;
    const cueMs = Math.max(500, durationMs - 140);
    captions.push({
      atMs,
      durationMs: cueMs,
      text: line.text,
      // No narration track exists yet, so word timings are estimated from the
      // line length. When TTS lands it replaces this array and nothing else
      // changes — the renderer only ever reads word timings.
      words: estimateWordTimings(line.text, atMs, cueMs),
    });
    captionCursor += durationMs;
  });

  return {
    id: script.id,
    title: script.title,
    fps: FPS,
    durationMs: Math.max(1, startMs),
    scenes,
    outroMs: 900,
    captions,
  };
}

/** Convenience for validation and UI: the presets a story actually uses. */
export function presetsUsed(story: Story): CameraPresetId[] {
  const used = new Set<CameraPresetId>();
  for (const scene of story.scenes) for (const shot of scene.shots) used.add(shot.camera);
  return CAMERA_PRESET_IDS.filter((id) => used.has(id));
}
