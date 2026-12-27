import type { Clip, Pose } from './types';

/**
 * The animation library.
 *
 * Every clip is a pure function of normalised time, which is what lets the
 * renderer stay resumable and reproducible: frame 412 always produces the same
 * pose, on any device, in any order.
 *
 * Adding an animation means adding an entry here. Nothing else changes — the
 * story data refers to clips by id, and unknown ids are rejected by the
 * validator rather than silently ignored.
 *
 * Convention: limbs hang down -Y, the character faces +Z.
 *   rotation.x  : + swings a limb backwards, - forwards
 *   rotation.y  : + turns left (yaw)
 *   rotation.z  : - raises the right arm outward, + the left
 */

const TAU = Math.PI * 2;
const rad = (deg: number) => (deg * Math.PI) / 180;

/** Smooth sine in [0,1], used for bobs so nothing snaps. */
const wave01 = (u: number, cycles = 1, phase = 0) =>
  (Math.sin(u * TAU * cycles + phase) + 1) / 2;

const idle: Clip = {
  id: 'idle',
  name: 'Idle',
  loop: true,
  durationMs: 4000,
  locomotion: false,
  sample(u) {
    const breathe = Math.sin(u * TAU) * rad(1.4);
    const sway = Math.sin(u * TAU * 0.5) * rad(2.2);
    return {
      joints: {
        torso: [breathe, sway, 0],
        head: [Math.sin(u * TAU * 0.5) * rad(1.5), Math.sin(u * TAU * 0.37) * rad(9), 0],
        upperArmL: [0, 0, rad(5) + sway * 0.5],
        upperArmR: [0, 0, -rad(5) - sway * 0.5],
        forearmL: [rad(4), 0, 0],
        forearmR: [rad(4), 0, 0],
      },
      offsetY: Math.sin(u * TAU) * 0.006,
    };
  },
};

const walk: Clip = {
  id: 'walk',
  name: 'Walk',
  loop: true,
  durationMs: 1000,
  locomotion: true,
  sample(u) {
    const swing = Math.sin(u * TAU);
    const swingB = Math.sin(u * TAU + Math.PI);
    return {
      joints: {
        thighL: [-rad(26) * swing, 0, 0],
        shinL: [rad(20) + rad(24) * Math.max(0, -swing), 0, 0],
        thighR: [-rad(26) * swingB, 0, 0],
        shinR: [rad(20) + rad(24) * Math.max(0, -swingB), 0, 0],
        upperArmL: [rad(20) * swing, 0, rad(6)],
        forearmL: [rad(14) + rad(8) * Math.max(0, swing), 0, 0],
        upperArmR: [rad(20) * swingB, 0, -rad(6)],
        forearmR: [rad(14) + rad(8) * Math.max(0, swingB), 0, 0],
        torso: [rad(3), rad(4) * swing, 0],
        head: [0, rad(-3) * swing, 0],
      },
      offsetY: Math.abs(Math.sin(u * TAU)) * 0.022 - 0.011,
    };
  },
};

const run: Clip = {
  id: 'run',
  name: 'Run',
  loop: true,
  durationMs: 620,
  locomotion: true,
  sample(u) {
    const swing = Math.sin(u * TAU);
    const swingB = Math.sin(u * TAU + Math.PI);
    return {
      joints: {
        thighL: [-rad(46) * swing, 0, 0],
        shinL: [rad(28) + rad(46) * Math.max(0, -swing), 0, 0],
        thighR: [-rad(46) * swingB, 0, 0],
        shinR: [rad(28) + rad(46) * Math.max(0, -swingB), 0, 0],
        upperArmL: [rad(48) * swing, 0, rad(10)],
        forearmL: [rad(70), 0, 0],
        upperArmR: [rad(48) * swingB, 0, -rad(10)],
        forearmR: [rad(70), 0, 0],
        torso: [rad(12), rad(7) * swing, 0],
        head: [rad(-8), 0, 0],
      },
      offsetY: Math.abs(Math.sin(u * TAU)) * 0.05 - 0.02,
    };
  },
};

const wave: Clip = {
  id: 'wave',
  name: 'Wave',
  loop: true,
  durationMs: 1400,
  locomotion: false,
  sample(u) {
    const swing = Math.sin(u * TAU * 2);
    return {
      joints: {
        upperArmR: [-rad(12), 0, -rad(112)],
        forearmR: [-rad(10) + swing * rad(24), 0, -rad(18) + swing * rad(10)],
        upperArmL: [0, 0, rad(8)],
        head: [0, rad(6), rad(3)],
        torso: [0, rad(5), 0],
      },
      offsetY: 0,
    };
  },
};

const talk: Clip = {
  id: 'talk',
  name: 'Talk',
  loop: true,
  durationMs: 2600,
  locomotion: false,
  sample(u) {
    const a = Math.sin(u * TAU * 1.5);
    const b = Math.sin(u * TAU * 2.3 + 1.2);
    return {
      joints: {
        upperArmL: [rad(-18) + a * rad(8), 0, rad(16) + a * rad(5)],
        forearmL: [rad(38) + b * rad(16), 0, 0],
        upperArmR: [rad(-12) + b * rad(7), 0, -rad(14) + b * rad(5)],
        forearmR: [rad(30) + a * rad(14), 0, 0],
        torso: [rad(2) * b, rad(3) * a, 0],
        head: [rad(4) * b, rad(7) * a, rad(2) * b],
      },
      offsetY: Math.sin(u * TAU) * 0.008,
    };
  },
};

const nod: Clip = {
  id: 'nod',
  name: 'Nod',
  loop: true,
  durationMs: 1200,
  locomotion: false,
  sample(u) {
    const n = Math.sin(u * TAU);
    return {
      joints: {
        head: [rad(11) * n, 0, 0],
        neck: [rad(4) * n, 0, 0],
        torso: [rad(2) * n, 0, 0],
        upperArmL: [0, 0, rad(6)],
        upperArmR: [0, 0, -rad(6)],
      },
      offsetY: 0,
    };
  },
};

const point: Clip = {
  id: 'point',
  name: 'Point',
  loop: false,
  durationMs: 1600,
  locomotion: false,
  sample(u) {
    // Ease in, hold, ease out — a gesture reads as intentional, not sinusoidal.
    const reach = u < 0.25 ? u / 0.25 : u > 0.8 ? (1 - u) / 0.2 : 1;
    return {
      joints: {
        upperArmR: [-rad(86) * reach, 0, -rad(8)],
        forearmR: [-rad(6) * reach, 0, 0],
        upperArmL: [0, 0, rad(7)],
        torso: [0, -rad(6) * reach, 0],
        head: [rad(-3) * reach, -rad(8) * reach, 0],
      },
      offsetY: 0,
    };
  },
};

const sit: Clip = {
  id: 'sit',
  name: 'Sit',
  loop: true,
  durationMs: 4000,
  locomotion: false,
  sample(u) {
    const breathe = Math.sin(u * TAU) * rad(1.2);
    return {
      joints: {
        thighL: [-rad(84), 0, rad(4)],
        shinL: [rad(82), 0, 0],
        thighR: [-rad(84), 0, -rad(4)],
        shinR: [rad(82), 0, 0],
        torso: [rad(6) + breathe, 0, 0],
        upperArmL: [rad(-24), 0, rad(10)],
        forearmL: [rad(42), 0, 0],
        upperArmR: [rad(-24), 0, -rad(10)],
        forearmR: [rad(42), 0, 0],
        head: [rad(3), Math.sin(u * TAU * 0.5) * rad(6), 0],
      },
      // Hip drop so sitting actually sits rather than floating in a T-pose.
      offsetY: -0.42,
    };
  },
};

const dance: Clip = {
  id: 'dance',
  name: 'Dance',
  loop: true,
  durationMs: 1800,
  locomotion: false,
  sample(u) {
    const a = Math.sin(u * TAU);
    const b = Math.sin(u * TAU + Math.PI / 2);
    return {
      joints: {
        hips: [0, a * rad(14), a * rad(4)],
        torso: [rad(3) * b, -a * rad(10), a * rad(3)],
        head: [rad(4) * b, a * rad(12), 0],
        upperArmL: [-rad(40) + a * rad(34), 0, rad(46) + b * rad(20)],
        forearmL: [rad(52) + b * rad(26), 0, 0],
        upperArmR: [-rad(40) - a * rad(34), 0, -rad(46) - b * rad(20)],
        forearmR: [rad(52) - b * rad(26), 0, 0],
        thighL: [0, 0, rad(6) + a * rad(4)],
        thighR: [0, 0, -rad(6) + a * rad(4)],
        shinL: [rad(12) + Math.max(0, a) * rad(16), 0, 0],
        shinR: [rad(12) + Math.max(0, -a) * rad(16), 0, 0],
      },
      offsetY: Math.abs(a) * 0.03,
    };
  },
};

const cheer: Clip = {
  id: 'cheer',
  name: 'Cheer',
  loop: true,
  durationMs: 1100,
  locomotion: false,
  sample(u) {
    const pump = wave01(u, 2);
    return {
      joints: {
        upperArmL: [-rad(150) - pump * rad(14), 0, rad(16)],
        forearmL: [rad(10), 0, 0],
        upperArmR: [-rad(150) - pump * rad(14), 0, -rad(16)],
        forearmR: [rad(10), 0, 0],
        head: [-rad(8) * pump, 0, 0],
        torso: [-rad(4) * pump, 0, 0],
        thighL: [0, 0, rad(5)],
        thighR: [0, 0, -rad(5)],
      },
      offsetY: pump * 0.05,
    };
  },
};

const look: Clip = {
  id: 'look',
  name: 'Look around',
  loop: true,
  durationMs: 3600,
  locomotion: false,
  sample(u) {
    const yaw = Math.sin(u * TAU) * rad(34);
    return {
      joints: {
        head: [rad(2), yaw, 0],
        neck: [0, yaw * 0.35, 0],
        torso: [0, yaw * 0.15, 0],
        upperArmL: [0, 0, rad(6)],
        upperArmR: [0, 0, -rad(6)],
      },
      offsetY: 0,
    };
  },
};

const CLIP_LIST: Clip[] = [idle, walk, run, wave, talk, nod, point, sit, dance, cheer, look];

export const CLIPS: Record<string, Clip> = Object.fromEntries(
  CLIP_LIST.map((clip) => [clip.id, clip]),
);

export const CLIP_IDS = Object.keys(CLIPS);

/** Evaluate a clip at an absolute time within it, honouring loop mode. */
export function sampleClip(clipId: string, timeMs: number): { joints: Pose; offsetY: number } {
  const clip = CLIPS[clipId] ?? idle;
  const span = clip.durationMs;
  const raw = span > 0 ? timeMs / span : 0;
  const u = clip.loop ? ((raw % 1) + 1) % 1 : Math.min(Math.max(raw, 0), 1);
  return clip.sample(u);
}

/** Linear blend of two poses, used when an action changes mid-shot. */
export function blendPoses(a: Pose, b: Pose, weight: number): Pose {
  const w = Math.min(Math.max(weight, 0), 1);
  const out: Pose = {};
  const names = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const name of names) {
    const key = name as keyof Pose;
    const av = a[key] ?? [0, 0, 0];
    const bv = b[key] ?? [0, 0, 0];
    out[key] = [
      av[0] + (bv[0] - av[0]) * w,
      av[1] + (bv[1] - av[1]) * w,
      av[2] + (bv[2] - av[2]) * w,
    ];
  }
  return out;
}
