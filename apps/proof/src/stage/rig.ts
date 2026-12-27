import * as THREE from 'three';
import type { CharacterSpec, JointName } from './types';

/**
 * Rigid-part character rig.
 *
 * Deliberately not a skinned mesh: each limb is a solid block rotated at a
 * joint pivot. That is the Roblox-shaped visual language, and it is also the
 * cheapest thing a phone can draw — no skinning matrices, no bone textures, one
 * draw call per part.
 *
 * A character is entirely derived from its CharacterSpec, so adding a new
 * character is adding an entry to CHARACTERS. No geometry ships with the app.
 */

const BUILDS: Record<
  CharacterSpec['build'],
  { height: number; width: number; head: number; limb: number }
> = {
  chunky: { height: 1.5, width: 1.16, head: 1.12, limb: 1.04 },
  slim: { height: 1.66, width: 0.86, head: 0.96, limb: 0.94 },
  tall: { height: 1.8, width: 0.94, head: 0.98, limb: 1.1 },
  small: { height: 1.32, width: 0.98, head: 1.18, limb: 0.9 },
};

export interface Rig {
  root: THREE.Group;
  joints: Record<JointName, THREE.Object3D>;
  /** Blink state is driven from the engine, not the clip, so it survives blending. */
  eyes: THREE.Object3D[];
  /** Pupils move for eye contact, independently of the clip. */
  pupils: THREE.Object3D[];
  /** Brows carry the expression: angle and height are the whole of it. */
  brows: THREE.Object3D[];
  /** Head edge length in metres, so the engine can size facial offsets. */
  headSize: number;
  /** Mouth opening is driven by visemes, independently of the animation clip. */
  mouth: THREE.Object3D;
  dispose(): void;
}

export function buildRig(spec: CharacterSpec): Rig {
  const build = BUILDS[spec.build];
  const w = build.width;
  const disposables: Array<THREE.BufferGeometry | THREE.Material> = [];
  const eyes: THREE.Object3D[] = [];
  const pupils: THREE.Object3D[] = [];
  const brows: THREE.Object3D[] = [];

  const mat = (color: number, opts: { rough?: number; emissive?: number } = {}) => {
    const material = new THREE.MeshStandardMaterial({
      color,
      roughness: opts.rough ?? 0.78,
      metalness: 0.02,
      emissive: opts.emissive ?? 0x000000,
      emissiveIntensity: opts.emissive ? 0.8 : 0,
    });
    disposables.push(material);
    return material;
  };

  const box = (
    parent: THREE.Object3D,
    size: [number, number, number],
    position: [number, number, number],
    material: THREE.Material,
  ) => {
    const geometry = new THREE.BoxGeometry(size[0], size[1], size[2]);
    disposables.push(geometry);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(position[0], position[1], position[2]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  // Dimensions, in metres, derived from the build.
  const thighLen = 0.38 * build.limb;
  const shinLen = 0.36 * build.limb;
  const hipHeight = thighLen + shinLen;
  const torsoH = 0.5 * build.height * 0.62;
  const torsoW = 0.42 * w;
  const torsoD = 0.24 * w;
  const headSize = 0.26 * build.head;
  const armLen = 0.24 * build.limb;
  const foreLen = 0.22 * build.limb;
  const armW = 0.1 * w;
  const legW = 0.15 * w;

  const skin = mat(spec.palette.skin);
  const top = mat(spec.palette.top);
  const bottoms = mat(spec.palette.bottoms);
  const shoes = mat(spec.palette.shoes);
  const hairMat = mat(spec.palette.hair);
  const accent = mat(spec.palette.accent);
  const dark = mat(0x1b1f27);

  const root = new THREE.Group();
  root.name = `character:${spec.id}`;

  // hips: the origin of the body, at hip height.
  const hips = new THREE.Group();
  hips.position.y = hipHeight;
  root.add(hips);
  box(hips, [torsoW * 0.92, 0.16, torsoD * 0.95], [0, -0.02, 0], bottoms);

  // torso pivots at the waist.
  const torso = new THREE.Group();
  torso.position.y = 0.02;
  hips.add(torso);
  box(torso, [torsoW, torsoH, torsoD], [0, torsoH / 2, 0], top);
  // A chest accent panel keeps the silhouette from reading as one flat slab.
  box(torso, [torsoW * 0.5, torsoH * 0.22, torsoD * 1.02], [0, torsoH * 0.72, 0], accent);

  const neck = new THREE.Group();
  neck.position.y = torsoH;
  torso.add(neck);
  box(neck, [headSize * 0.36, 0.06, headSize * 0.36], [0, 0.02, 0], skin);

  const head = new THREE.Group();
  head.position.y = 0.05;
  neck.add(head);
  box(head, [headSize, headSize, headSize * 0.94], [0, headSize / 2, 0], skin);

  // Eyes as separate meshes so blinking is a scale, not a skinning problem.
  const socketY = headSize * 0.62;
  for (const side of [-1, 1]) {
    const eye = box(
      head,
      [headSize * 0.16, headSize * 0.2, headSize * 0.06],
      [side * headSize * 0.22, socketY, headSize * 0.47],
      dark,
    );
    eyes.push(eye);
    const pupil = box(
      head,
      [headSize * 0.05, headSize * 0.07, headSize * 0.03],
      [side * headSize * 0.22, socketY, headSize * 0.5],
      accent,
    );
    pupil.userData.baseX = pupil.position.x;
    pupils.push(pupil);

    // Brows: a pivot group so the whole brow can tilt as well as rise. This is
    // the cheapest expression channel there is — two boxes and a rotation —
    // and it is the one viewers read first.
    const brow = new THREE.Group();
    brow.position.set(side * headSize * 0.22, socketY + headSize * 0.19, headSize * 0.47);
    brow.userData.side = side;
    brow.userData.baseY = brow.position.y;
    head.add(brow);
    box(brow, [headSize * 0.24, headSize * 0.05, headSize * 0.04], [0, 0, 0], hairMat);
    brows.push(brow);
  }

  // Mouth: a separate mesh so lip-sync is a scale, never a texture swap.
  const mouth = box(
    head,
    [headSize * 0.34, headSize * 0.14, headSize * 0.06],
    [0, headSize * 0.34, headSize * 0.48],
    dark,
  );

  // Hair variants: same rig, different cap geometry.
  if (spec.hair === 'short') {
    box(head, [headSize * 1.04, headSize * 0.28, headSize * 0.98], [0, headSize * 0.94, 0], hairMat);
  } else if (spec.hair === 'bob') {
    box(head, [headSize * 1.1, headSize * 0.34, headSize * 1.04], [0, headSize * 0.9, 0], hairMat);
    box(head, [headSize * 1.1, headSize * 0.5, headSize * 0.18], [0, headSize * 0.62, -headSize * 0.46], hairMat);
  } else if (spec.hair === 'spikes') {
    box(head, [headSize * 1.02, headSize * 0.2, headSize * 0.96], [0, headSize * 0.96, 0], hairMat);
    for (let i = -1; i <= 1; i += 1) {
      box(head, [headSize * 0.16, headSize * 0.24, headSize * 0.16], [i * headSize * 0.3, headSize * 1.14, 0], hairMat);
    }
  } else if (spec.hair === 'cap') {
    box(head, [headSize * 1.06, headSize * 0.22, headSize * 1.0], [0, headSize * 0.98, 0], accent);
    box(head, [headSize * 1.06, headSize * 0.06, headSize * 0.4], [0, headSize * 0.9, headSize * 0.62], accent);
  }

  // Arms: pivot at the shoulder, elbow one segment down.
  const arm = (side: -1 | 1): { shoulder: THREE.Group; elbow: THREE.Group } => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * (torsoW / 2 + armW / 2), torsoH * 0.9, 0);
    torso.add(shoulder);
    box(shoulder, [armW, armLen, armW * 0.92], [0, -armLen / 2, 0], top);

    const elbow = new THREE.Group();
    elbow.position.y = -armLen;
    shoulder.add(elbow);
    box(elbow, [armW * 0.92, foreLen, armW * 0.86], [0, -foreLen / 2, 0], skin);
    // hand
    box(elbow, [armW * 1.02, armW * 0.9, armW * 0.94], [0, -foreLen - armW * 0.3, 0], skin);
    return { shoulder, elbow };
  };

  const left = arm(-1);
  const right = arm(1);

  // Legs: pivot at the hip, knee one segment down.
  const leg = (side: -1 | 1): { hip: THREE.Group; knee: THREE.Group } => {
    const hip = new THREE.Group();
    hip.position.set(side * legW * 0.62, -0.04, 0);
    hips.add(hip);
    box(hip, [legW, thighLen, legW * 0.94], [0, -thighLen / 2, 0], bottoms);

    const knee = new THREE.Group();
    knee.position.y = -thighLen;
    hip.add(knee);
    box(knee, [legW * 0.94, shinLen, legW * 0.9], [0, -shinLen / 2, 0], skin);
    box(knee, [legW * 1.02, 0.09, legW * 1.7], [0, -shinLen, legW * 0.28], shoes);
    return { hip, knee };
  };

  const leftLeg = leg(-1);
  const rightLeg = leg(1);

  // Scale the whole rig so builds differ in size, not just proportion.
  root.scale.setScalar(build.height / 1.62);

  return {
    root,
    joints: {
      hips,
      torso,
      neck,
      head,
      upperArmL: left.shoulder,
      forearmL: left.elbow,
      upperArmR: right.shoulder,
      forearmR: right.elbow,
      thighL: leftLeg.hip,
      shinL: leftLeg.knee,
      thighR: rightLeg.hip,
      shinR: rightLeg.knee,
    },
    eyes,
    pupils,
    brows,
    headSize,
    mouth,
    dispose() {
      for (const item of disposables) item.dispose();
    },
  };
}

export function applyPoseToRig(rig: Rig, joints: Partial<Record<JointName, [number, number, number]>>): void {
  // Reset first: a pose is absolute, and clips legitimately omit joints (only
  // `nod` and `look` touch the neck). Without this, any per-frame addition —
  // eye contact, secondary motion — would accumulate on the omitted joints and
  // the character would slowly corkscrew.
  for (const joint of Object.values(rig.joints)) joint.rotation.set(0, 0, 0);
  for (const [name, rotation] of Object.entries(joints)) {
    const joint = rig.joints[name as JointName];
    if (!joint || !rotation) continue;
    joint.rotation.set(rotation[0], rotation[1], rotation[2]);
  }
}
