import { CAMERA_PRESET_IDS, CHARACTER_IDS, SET_BOUNDS, SET_IDS } from './catalog';
import { CLIPS } from './clips';
import { evaluateCamera } from './camera';
import type {
  ActorCue,
  Mood,
  ActorDef,
  ActorFrame,
  SceneDef,
  SceneFrame,
  ShotDef,
  Story,
  StoryFrame,
  Vec3,
} from './types';

/**
 * The director: turns story data plus a time into everything needed to draw one
 * frame. Pure. No three.js, no clock, no state.
 *
 * This is the layer that makes "actions, camera and transitions are controlled
 * by structured scene data" literally true: the engine has no knowledge of what
 * happens in the story, it only applies what the director returns.
 */

const BLEND_MS = 220;

const deg = (value: number) => (value * Math.PI) / 180;
const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
const smooth = (t: number) => t * t * (3 - 2 * t);

/** Shortest-arc angular interpolation, so 350° → 10° turns the short way. */
function lerpAngle(from: number, to: number, t: number): number {
  let delta = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (delta < -Math.PI) delta += Math.PI * 2;
  return from + delta * t;
}

interface ResolvedCue {
  atMs: number;
  clipId: string;
  mood: Mood;
  previousClipId: string | null;
  from: Vec3;
  to: Vec3;
  moveMs: number;
  facingFrom: number;
  facingTo: number;
  facingMs: number;
}

/**
 * Flatten an actor's cues into absolute motion. Done on every evaluation because
 * it is cheap (a handful of cues) and keeps the data model itself free of
 * derived state that could drift.
 */
function resolveCues(actor: ActorDef): ResolvedCue[] {
  const cues = [...actor.cues].sort((a, b) => a.atMs - b.atMs);
  let position: Vec3 = actor.start;
  let facing = deg(actor.facingDeg);
  const resolved: ResolvedCue[] = [];

  cues.forEach((cue: ActorCue, index) => {
    const from = position;
    const to = (cue.to ?? position) as Vec3;
    const facingFrom = facing;
    const facingTo = cue.facingDeg === undefined ? facing : deg(cue.facingDeg);
    resolved.push({
      atMs: cue.atMs,
      clipId: cue.clip,
      mood: cue.mood ?? 'neutral',
      previousClipId: index > 0 ? cues[index - 1].clip : null,
      from,
      to,
      moveMs: cue.moveMs ?? 1200,
      facingFrom,
      facingTo,
      facingMs: Math.max(260, Math.min(cue.moveMs ?? 1200, 700)),
    });
    position = to;
    facing = facingTo;
  });

  return resolved;
}

function actorFrameAt(actor: ActorDef, localMs: number): ActorFrame {
  const cues = resolveCues(actor);
  if (cues.length === 0) {
    return {
      actorId: actor.id,
      characterId: actor.characterId,
      position: actor.start,
      facing: deg(actor.facingDeg),
      clipId: 'idle',
      clipTimeMs: localMs,
      mood: 'neutral',
      transition: null,
    };
  }

  let index = 0;
  for (let i = 0; i < cues.length; i += 1) {
    if (cues[i].atMs <= localMs) index = i;
  }
  const cue = cues[index];
  const elapsed = localMs - cue.atMs;

  const moveT = cue.moveMs > 0 ? smooth(clamp(elapsed / cue.moveMs, 0, 1)) : 1;
  const position: Vec3 = [
    cue.from[0] + (cue.to[0] - cue.from[0]) * moveT,
    cue.from[1] + (cue.to[1] - cue.from[1]) * moveT,
    cue.from[2] + (cue.to[2] - cue.from[2]) * moveT,
  ];

  const facingT = smooth(clamp(elapsed / cue.facingMs, 0, 1));
  const facing = lerpAngle(cue.facingFrom, cue.facingTo, facingT);

  return {
    actorId: actor.id,
    characterId: actor.characterId,
    position,
    facing,
    clipId: cue.clipId,
    clipTimeMs: Math.max(0, elapsed),
    mood: cue.mood,
    transition:
      cue.previousClipId && elapsed < BLEND_MS
        ? { fromClipId: cue.previousClipId, weight: clamp(elapsed / BLEND_MS, 0, 1) }
        : null,
  };
}

function shotAt(scene: SceneDef, localMs: number): ShotDef {
  let active = scene.shots[0];
  for (const shot of scene.shots) {
    if (shot.atMs <= localMs) active = shot;
  }
  return active;
}

function sceneFrameAt(scene: SceneDef, localMs: number): SceneFrame {
  const clamped = clamp(localMs, 0, scene.durationMs);
  const shot = shotAt(scene, clamped);
  const actors = scene.actors.map((actor) => actorFrameAt(actor, clamped));

  const subject = actors.find((actor) => actor.actorId === shot.subject) ?? actors[0];
  const secondary = shot.secondary
    ? actors.find((actor) => actor.actorId === shot.secondary) ?? null
    : null;

  const progress = shot.durationMs > 0 ? clamp((clamped - shot.atMs) / shot.durationMs, 0, 1) : 0;

  const camera = evaluateCamera(shot.camera, {
    subject: subject?.position ?? [0, 0, 0],
    facing: subject?.facing ?? 0,
    secondary: secondary?.position ?? null,
    progress,
  });

  return {
    sceneId: scene.id,
    setId: scene.setId,
    localMs: clamped,
    shotId: `${scene.id}@${shot.atMs}`,
    subject: subject?.actorId ?? '',
    actors,
    camera: { id: shot.camera, ...camera },
  };
}

export function evaluateStory(story: Story, tMs: number): StoryFrame {
  const t = clamp(tMs, 0, story.durationMs);

  let index = 0;
  for (let i = 0; i < story.scenes.length; i += 1) {
    if (story.scenes[i].startMs <= t) index = i;
  }
  const scene = story.scenes[index];
  const previous = index > 0 ? story.scenes[index - 1] : null;

  const primary = sceneFrameAt(scene, t - scene.startMs);

  let secondary: SceneFrame | null = null;
  let mix = 0;
  if (previous && scene.transition.kind === 'crossfade' && scene.transition.ms > 0) {
    const intoScene = t - scene.startMs;
    if (intoScene < scene.transition.ms) {
      // Hold the outgoing scene on its last frame while it fades away.
      secondary = sceneFrameAt(previous, previous.durationMs);
      mix = clamp(intoScene / scene.transition.ms, 0, 1);
    }
  }

  const fadeStart = story.durationMs - story.outroMs;
  const fadeOut =
    story.outroMs > 0 && t > fadeStart ? clamp((t - fadeStart) / story.outroMs, 0, 1) : 0;

  return {
    tMs: t,
    primary,
    secondary,
    mix,
    transition: scene.transition.kind,
    fadeOut,
  };
}

export interface StoryValidation {
  ok: boolean;
  problems: string[];
  stats: { scenes: number; shots: number; actors: number; clips: string[] };
}

/**
 * Structural validation. This is the gate that stops the AI Director (or a hand
 * edit) from referencing a clip, character or set that does not exist — the
 * failure mode that would otherwise appear as a frozen character at runtime.
 */
export function validateStory(story: Story): StoryValidation {
  const problems: string[] = [];
  const clipsUsed = new Set<string>();
  let shotCount = 0;
  let actorCount = 0;

  if (story.scenes.length === 0) problems.push('story has no scenes');
  if (story.scenes[0] && story.scenes[0].startMs !== 0) problems.push('first scene must start at 0');

  let expectedStart = 0;
  const sceneIds = new Set<string>();

  story.scenes.forEach((scene, sceneIndex) => {
    if (sceneIds.has(scene.id)) problems.push(`duplicate scene id: ${scene.id}`);
    sceneIds.add(scene.id);

    if (scene.startMs !== expectedStart) {
      problems.push(`scene ${scene.id} starts at ${scene.startMs}, expected ${expectedStart}`);
    }
    expectedStart = scene.startMs + scene.durationMs;

    if (!SET_IDS.includes(scene.setId)) problems.push(`scene ${scene.id}: unknown set ${scene.setId}`);
    if (scene.transition.kind !== 'cut' && scene.transition.kind !== 'crossfade' && scene.transition.kind !== 'fade') {
      problems.push(`scene ${scene.id}: unknown transition ${scene.transition.kind}`);
    }
    if (sceneIndex === 0 && scene.transition.kind !== 'cut') {
      problems.push('the first scene cannot transition from anything');
    }

    // Actors
    const actorIds = new Set<string>();
    scene.actors.forEach((actor) => {
      actorCount += 1;
      if (actorIds.has(actor.id)) problems.push(`scene ${scene.id}: duplicate actor id ${actor.id}`);
      actorIds.add(actor.id);
      if (!CHARACTER_IDS.includes(actor.characterId)) {
        problems.push(`actor ${actor.id}: unknown character ${actor.characterId}`);
      }
      if (!actor.cues.length) problems.push(`actor ${actor.id}: no cues, will never animate`);

      let lastAt = -1;
      const bounds = SET_BOUNDS[scene.setId];
      const checkPoint = (label: string, point: Vec3) => {
        if (point[0] < bounds.minX || point[0] > bounds.maxX || point[2] < bounds.minZ || point[2] > bounds.maxZ) {
          problems.push(
            `actor ${actor.id}: ${label} (${point[0].toFixed(1)}, ${point[2].toFixed(1)}) is outside ${scene.setId}`,
          );
        }
      };
      checkPoint('start', actor.start);

      actor.cues.forEach((cue) => {
        if (cue.atMs < lastAt) problems.push(`actor ${actor.id}: cues out of order at ${cue.atMs} ms`);
        lastAt = cue.atMs;
        if (cue.atMs > scene.durationMs) {
          problems.push(`actor ${actor.id}: cue at ${cue.atMs} ms is past the scene end`);
        }
        if (!CLIPS[cue.clip]) problems.push(`actor ${actor.id}: unknown clip ${cue.clip}`);
        else clipsUsed.add(cue.clip);
        if (cue.to) checkPoint(`cue at ${cue.atMs} ms`, cue.to);
        if (cue.moveMs !== undefined && cue.moveMs <= 0) {
          problems.push(`actor ${actor.id}: cue at ${cue.atMs} ms has non-positive moveMs`);
        }
      });
    });

    // Shots
    if (!scene.shots.length) problems.push(`scene ${scene.id}: no shots`);
    let shotAt = 0;
    scene.shots.forEach((shot) => {
      shotCount += 1;
      if (shot.atMs !== shotAt) {
        problems.push(`scene ${scene.id}: shot starts at ${shot.atMs}, expected ${shotAt}`);
      }
      shotAt = shot.atMs + shot.durationMs;
      if (!CAMERA_PRESET_IDS.includes(shot.camera)) {
        problems.push(`scene ${scene.id}: unknown camera preset ${shot.camera}`);
      }
      if (!actorIds.has(shot.subject)) {
        problems.push(`scene ${scene.id}: shot subject ${shot.subject} is not in the scene`);
      }
      if (shot.secondary && !actorIds.has(shot.secondary)) {
        problems.push(`scene ${scene.id}: shot secondary ${shot.secondary} is not in the scene`);
      }
      if (shot.durationMs <= 0) problems.push(`scene ${scene.id}: shot has non-positive duration`);
    });
    if (shotAt !== scene.durationMs) {
      problems.push(`scene ${scene.id}: shots cover ${shotAt} ms but the scene is ${scene.durationMs} ms`);
    }
  });

  if (expectedStart !== story.durationMs) {
    problems.push(`scenes end at ${expectedStart} ms but the story is ${story.durationMs} ms`);
  }

  return {
    ok: problems.length === 0,
    problems,
    stats: { scenes: story.scenes.length, shots: shotCount, actors: actorCount, clips: [...clipsUsed].sort() },
  };
}
