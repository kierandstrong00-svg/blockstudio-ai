/**
 * Shared types for the Stage 1 scene system.
 *
 * Design rule: everything here is *data plus pure functions*. Nothing in this
 * directory imports three.js except the rig and the engine, so all the logic
 * (poses, camera framing, story evaluation) can be tested without a GPU.
 */

export type JointName =
  | 'hips'
  | 'torso'
  | 'neck'
  | 'head'
  | 'upperArmL'
  | 'forearmL'
  | 'upperArmR'
  | 'forearmR'
  | 'thighL'
  | 'shinL'
  | 'thighR'
  | 'shinR';

/** Euler XYZ in radians, applied to a joint's local rotation. */
export type JointRotation = [number, number, number];

export type Pose = Partial<Record<JointName, JointRotation>>;

export type Vec3 = [number, number, number];

/** A body variant. Proportions, not assets: one rig, many silhouettes. */
export interface CharacterSpec {
  id: string;
  name: string;
  build: 'slim' | 'chunky' | 'tall' | 'small';
  palette: {
    skin: number;
    top: number;
    bottoms: number;
    shoes: number;
    hair: number;
    accent: number;
  };
  hair: 'short' | 'bob' | 'spikes' | 'cap' | 'none';
}

export type SetId = 'corridor' | 'rooftop' | 'town' | 'workshop';

export type CameraPresetId = 'wide' | 'medium' | 'closeup' | 'overShoulder' | 'lowAngle' | 'orbit';

export type TransitionKind = 'cut' | 'crossfade' | 'fade';

/**
 * Emotional state of a character for a beat. Purely a rig-level instruction:
 * the engine turns it into brow angle, lid droop and mouth rest shape. Kept as
 * data so writers (and later the AI Director) can set it per line without
 * touching animation code.
 */
export type Mood = 'neutral' | 'happy' | 'sad' | 'tense' | 'angry' | 'fearful';

/** One animation clip. Adding a clip means adding a registry entry, nothing else. */
export interface Clip {
  id: string;
  name: string;
  loop: boolean;
  durationMs: number;
  /** True for clips that read as travelling (walk/run): the UI can label them. */
  locomotion: boolean;
  /** u is normalised clip time, 0..1. Pure: same u, same pose. */
  sample(u: number): { joints: Pose; offsetY: number };
}

export interface ActorCue {
  /** Milliseconds from the start of the scene. */
  atMs: number;
  clip: string;
  /** Facial expression held for this beat. */
  mood?: Mood;
  /** World position to travel to. Omit to stay put. */
  to?: Vec3;
  /** How long the travel takes. Defaults to 1200 ms. */
  moveMs?: number;
  /** Yaw in degrees. Omit to keep the previous facing. */
  facingDeg?: number;
}

export interface ActorDef {
  id: string;
  name: string;
  characterId: string;
  start: Vec3;
  facingDeg: number;
  cues: ActorCue[];
}

export interface ShotDef {
  atMs: number;
  durationMs: number;
  camera: CameraPresetId;
  /** Actor the camera frames. */
  subject: string;
  /** Second actor for two-shots and over-the-shoulder framing. */
  secondary?: string;
}

export interface SceneDef {
  id: string;
  name: string;
  setId: SetId;
  startMs: number;
  durationMs: number;
  /** Transition used to enter this scene. Ignored for the first scene. */
  transition: { kind: TransitionKind; ms: number };
  /** Background figures for this scene; instanced, no rig. */
  crowd?: number;
  actors: ActorDef[];
  shots: ShotDef[];
}

/**
 * A single spoken word, timed. Produced by the compiler when narration has not
 * been synthesised yet (evenly distributed by length) and replaced with real
 * timings once a TTS word track exists. The renderer only ever sees this.
 */
export interface CaptionWord {
  text: string;
  atMs: number;
  durationMs: number;
}

/** One burned-in caption. Timed from narration when available, else estimated. */
export interface CaptionCue {
  atMs: number;
  durationMs: number;
  text: string;
  /** Word-level timings; when present the caption is drawn in word chunks. */
  words?: CaptionWord[];
}

export interface Story {
  id: string;
  title: string;
  fps: number;
  durationMs: number;
  scenes: SceneDef[];
  /** Milliseconds of fade-to-black at the very end. */
  outroMs: number;
  /** Word-timed captions, burned into the picture. */
  captions: CaptionCue[];
}

/**
 * Authored form of a story: one line of narration per beat.
 *
 * This is the writing format. It is deliberately small — a story is a list of
 * sentences with a set, a cast and an action — because that is what makes it
 * possible to produce many different videos rather than hand-building one.
 * `compileStory()` expands it into scenes, shots, cues and captions.
 */
export interface ScriptLine {
  /** The narration line, also used as the caption text. */
  text: string;
  /** Where this beat happens. */
  set: SetId;
  /**
   * Characters on screen for this beat, most important first. The first is the
   * one the camera favours.
   */
  cast: string[];
  /** Animation clip the lead character plays. Defaults to idle/talk alternation. */
  action?: string;
  /** Expression held for this beat. Defaults to neutral. */
  mood?: Mood;
  /** Override the generated camera choice. */
  camera?: CameraPresetId;
  /** Background figures, 0-48. */
  crowd?: number;
  /** Force a line duration in seconds; otherwise derived from word count. */
  seconds?: number;
}

export interface StoryScript {
  id: string;
  title: string;
  lines: ScriptLine[];
  /** Words per minute used to estimate beat lengths when narration is absent. */
  wpm?: number;
}

/** What the engine needs to draw one frame. Produced only by the director. */
export interface ActorFrame {
  actorId: string;
  characterId: string;
  position: Vec3;
  facing: number;
  clipId: string;
  clipTimeMs: number;
  /** Expression the rig should hold, resolved from the actor's cues. */
  mood: Mood;
  /** Blend weight against the previous clip, 0..1, for smooth action changes. */
  transition: { fromClipId: string; weight: number } | null;
}

export interface CameraFrame {
  id: CameraPresetId;
  position: Vec3;
  target: Vec3;
  fov: number;
}

export interface SceneFrame {
  sceneId: string;
  setId: SetId;
  localMs: number;
  shotId: string;
  /** Actor this shot is framed on. The engine uses it for eye contact. */
  subject: string;
  actors: ActorFrame[];
  camera: CameraFrame;
}

export interface StoryFrame {
  tMs: number;
  primary: SceneFrame;
  /** Present only while a crossfade is in progress. */
  secondary: SceneFrame | null;
  /** 0 = fully primary, 1 = fully secondary (crossfade only). */
  mix: number;
  transition: TransitionKind;
  /** 0..1 fade to black at the end of the story. */
  fadeOut: number;
}
