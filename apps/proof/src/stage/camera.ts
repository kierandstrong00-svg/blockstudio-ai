import type { CameraPresetId, Vec3 } from './types';

/**
 * Cinematic camera presets.
 *
 * Pure maths on plain arrays, deliberately: no three.js import, so the framing
 * logic can be tested in Node without a GPU. The engine converts the result to
 * a THREE.Vector3 at the last moment.
 *
 * Convention matches the rig: a character faces +Z, so "in front of" means
 * subject + forward * distance.
 */

export interface CameraContext {
  subject: Vec3;
  /** Yaw in radians. */
  facing: number;
  secondary: Vec3 | null;
  /** 0..1 through the shot. */
  progress: number;
}

export interface CameraSolution {
  position: Vec3;
  target: Vec3;
  fov: number;
}

const clamp01 = (value: number) => Math.min(Math.max(value, 0), 1);
const smooth = (t: number) => t * t * (3 - 2 * t);

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const norm = (a: Vec3): Vec3 => {
  const length = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / length, a[1] / length, a[2] / length];
};

const forward = (facing: number): Vec3 => [Math.sin(facing), 0, Math.cos(facing)];
/** Right-hand vector for a given yaw, used for lateral camera offsets. */
const right = (facing: number): Vec3 => [Math.cos(facing), 0, -Math.sin(facing)];

const HEAD = 1.42;
const CHEST = 1.18;

export function evaluateCamera(id: CameraPresetId, context: CameraContext): CameraSolution {
  const { subject, facing, secondary } = context;
  const p = clamp01(context.progress);
  const eased = smooth(p);
  const fwd = forward(facing);
  const rgt = right(facing);

  switch (id) {
    case 'wide': {
      // Slow dolly-in; enough environment to establish where we are.
      const distance = 6.4 - eased * 1.1;
      const drift = Math.sin(p * Math.PI) * 0.5;
      return {
        position: add(add(add(subject, scale(fwd, distance)), [0, 2.3, 0]), scale(rgt, drift)),
        target: add(subject, [0, 1.06, 0]),
        fov: 42,
      };
    }
    case 'medium': {
      const distance = 3.7 - eased * 0.25;
      return {
        position: add(add(subject, scale(fwd, distance)), [0, 1.66, 0]),
        target: add(subject, [0, CHEST, 0]),
        fov: 34,
      };
    }
    case 'closeup': {
      const distance = 2.0;
      const breathe = Math.sin(p * Math.PI * 2) * 0.02;
      return {
        position: add(add(subject, scale(fwd, distance)), [0, HEAD + breathe, 0]),
        target: add(subject, [0, HEAD - 0.06, 0]),
        fov: 30,
      };
    }
    case 'overShoulder': {
      // Sit behind the second actor and look past their shoulder at the subject.
      const anchor = secondary ?? add(subject, scale(rgt, 1.2));
      const away = norm(sub(anchor, subject));
      const position = add(add(add(anchor, scale(away, 0.85)), [0, 1.78, 0]), scale(rgt, 0.34));
      return {
        position,
        target: add(subject, [0, HEAD - 0.12, 0]),
        fov: 36,
      };
    }
    case 'lowAngle': {
      // Camera below eye level looking up: makes a character read as imposing.
      const distance = 2.9 - eased * 0.2;
      return {
        position: add(add(subject, scale(fwd, distance)), [0, 0.52, 0]),
        target: add(subject, [0, 1.5, 0]),
        fov: 40,
      };
    }
    case 'orbit': {
      // A partial orbit around the subject, the classic "reveal" move.
      const angle = facing + (-0.6 + 1.2 * eased);
      const distance = 3.8;
      return {
        position: add(
          add(subject, scale(forward(angle), distance)),
          [0, 1.45 + eased * 0.55, 0],
        ),
        target: add(subject, [0, CHEST, 0]),
        fov: 35,
      };
    }
    default:
      return {
        position: add(subject, [0, 1.7, 4]),
        target: add(subject, [0, CHEST, 0]),
        fov: 36,
      };
  }
}
