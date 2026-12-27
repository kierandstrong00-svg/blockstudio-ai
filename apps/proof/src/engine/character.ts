import * as THREE from 'three';

/**
 * A deliberately blocky, parametric character. Identity is data, not art: the
 * same palette + proportions always produce the same figure, which is the basis
 * of the cross-scene consistency requirement.
 *
 * M1 uses a single character to measure rendering cost; the morph targets exist
 * so the viseme track from HeadTTS can drive a real mouth during narration
 * playback.
 */
export interface CharacterPalette {
  skin: number;
  hair: number;
  top: number;
  bottoms: number;
  shoes: number;
  accent: number;
}

export interface Character {
  group: THREE.Group;
  head: THREE.Group;
  jaw: THREE.Mesh;
  mouthWide: THREE.Mesh;
  eyes: THREE.Mesh[];
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  dispose(): void;
}

export const DEFAULT_PALETTE: CharacterPalette = {
  skin: 0xf2c9a0,
  hair: 0x3b2a20,
  top: 0x2f6fb3,
  bottoms: 0x2b3440,
  shoes: 0xe8e8ec,
  accent: 0xffc14d,
};

function box(
  w: number,
  h: number,
  d: number,
  color: number,
  opts: { rough?: number; emissive?: number } = {},
): THREE.Mesh {
  const geometry = new THREE.BoxGeometry(w, h, d);
  const material = new THREE.MeshStandardMaterial({
    color,
    roughness: opts.rough ?? 0.72,
    metalness: 0.04,
    emissive: opts.emissive ?? 0x000000,
    emissiveIntensity: opts.emissive ? 0.9 : 0,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export function createCharacter(palette: CharacterPalette = DEFAULT_PALETTE): Character {
  const group = new THREE.Group();
  const disposables: Array<THREE.BufferGeometry | THREE.Material> = [];
  const track = <T extends THREE.Mesh>(mesh: T): T => {
    disposables.push(mesh.geometry, mesh.material as THREE.Material);
    return mesh;
  };

  // Legs: pivot at the hip so rotation reads as a stride.
  const makeLeg = (x: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, 0.72, 0);
    const leg = track(box(0.22, 0.62, 0.24, palette.bottoms));
    leg.position.y = -0.31;
    const shoe = track(box(0.24, 0.1, 0.32, palette.shoes));
    shoe.position.set(0, -0.66, 0.04);
    pivot.add(leg, shoe);
    return pivot;
  };
  const leftLeg = makeLeg(-0.15);
  const rightLeg = makeLeg(0.15);

  // Torso
  const torso = track(box(0.62, 0.66, 0.34, palette.top));
  torso.position.y = 1.05;
  const collar = track(box(0.64, 0.08, 0.36, palette.accent, { rough: 0.5 }));
  collar.position.y = 1.36;

  // Arms
  const makeArm = (x: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, 1.32, 0);
    const upper = track(box(0.16, 0.5, 0.18, palette.top));
    upper.position.y = -0.25;
    const hand = track(box(0.17, 0.16, 0.19, palette.skin, { rough: 0.8 }));
    hand.position.y = -0.58;
    pivot.add(upper, hand);
    return pivot;
  };
  const leftArm = makeArm(-0.39);
  const rightArm = makeArm(0.39);

  // Head group: lets the whole head turn independently of the body.
  const head = new THREE.Group();
  head.position.y = 1.4;
  const skull = track(box(0.5, 0.46, 0.46, palette.skin, { rough: 0.85 }));
  skull.position.y = 0.2;
  const hair = track(box(0.54, 0.16, 0.5, palette.hair, { rough: 0.9 }));
  hair.position.y = 0.44;

  const eyeGeometry = new THREE.BoxGeometry(0.075, 0.09, 0.02);
  const eyeMaterial = new THREE.MeshStandardMaterial({ color: 0x15181f, roughness: 0.35 });
  disposables.push(eyeGeometry, eyeMaterial);
  const eyes: THREE.Mesh[] = [];
  for (const x of [-0.115, 0.115]) {
    const eye = new THREE.Mesh(eyeGeometry, eyeMaterial);
    eye.position.set(x, 0.24, 0.235);
    eyes.push(eye);
    head.add(eye);
  }

  // Mouth: two meshes so visemes can drive open/wide independently.
  const jaw = track(box(0.16, 0.05, 0.02, 0x7d3b3b, { rough: 0.6 }));
  jaw.position.set(0, 0.08, 0.235);
  jaw.scale.set(1, 1, 1);
  const mouthWide = track(box(0.1, 0.02, 0.02, 0x7d3b3b, { rough: 0.6 }));
  mouthWide.position.set(0, 0.08, 0.24);

  head.add(skull, hair, jaw, mouthWide);
  group.add(leftLeg, rightLeg, torso, collar, leftArm, rightArm, head);

  return {
    group,
    head,
    jaw,
    mouthWide,
    eyes,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    dispose() {
      for (const item of disposables) item.dispose();
    },
  };
}

/** Deterministic idle + gesture pose. `t` is seconds since the clip start. */
export function applyPose(character: Character, t: number, energy = 1): void {
  const breathe = Math.sin(t * 1.7) * 0.012 * energy;
  const sway = Math.sin(t * 0.9) * 0.05 * energy;

  character.group.position.y = breathe;
  character.group.rotation.y = sway * 0.35;

  character.leftArm.rotation.x = Math.sin(t * 1.6) * 0.16 * energy;
  character.rightArm.rotation.x = Math.sin(t * 1.6 + 1.1) * 0.16 * energy;
  character.leftArm.rotation.z = 0.08 + Math.sin(t * 1.1) * 0.03;
  character.rightArm.rotation.z = -0.08 - Math.sin(t * 1.1 + 0.6) * 0.03;

  character.head.rotation.y = Math.sin(t * 0.65) * 0.22 * energy;
  character.head.rotation.x = Math.sin(t * 1.3) * 0.05 * energy;

  // Blink: a short periodic squash, deterministic in time.
  const blinkPhase = (t * 0.37) % 1;
  const blink = blinkPhase > 0.94 ? 0.12 : 1;
  for (const eye of character.eyes) eye.scale.y = blink;
}

/** Drives the mouth from a viseme weight pair (0..1 each). */
export function applyViseme(character: Character, open: number, wide: number): void {
  character.jaw.scale.y = 1 + open * 4.2;
  character.jaw.position.y = 0.08 - open * 0.022;
  character.mouthWide.scale.x = 1 + wide * 2.6;
  character.mouthWide.visible = wide > 0.15;
}
