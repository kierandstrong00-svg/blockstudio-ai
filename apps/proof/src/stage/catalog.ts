import type { CameraPresetId, CharacterSpec, SetId } from './types';

/**
 * Pure data: what exists in the world.
 *
 * Kept free of three.js so the validator and the Node test suite can import it
 * without a GPU. This is the single place to add a character, set or camera
 * preset that the rest of the system should know about.
 */

export const CHARACTERS: Record<string, CharacterSpec> = {
  maya: {
    id: 'maya',
    name: 'Maya',
    build: 'slim',
    palette: {
      skin: 0xe8b98d,
      top: 0x4f7cf7,
      bottoms: 0x26303f,
      shoes: 0xf2f4f8,
      hair: 0x2a1f1a,
      accent: 0xffd166,
    },
    hair: 'bob',
  },
  theo: {
    id: 'theo',
    name: 'Theo',
    build: 'chunky',
    palette: {
      skin: 0x9c6b45,
      top: 0xf2724f,
      bottoms: 0x3d4a5c,
      shoes: 0x1f242c,
      hair: 0x14181f,
      accent: 0x5ce1a6,
    },
    hair: 'spikes',
  },
  child: {
    id: 'child',
    name: 'The boy',
    build: 'small',
    palette: {
      skin: 0xe0b088,
      top: 0x6f7f5a,
      bottoms: 0x3a3a44,
      shoes: 0x2b2118,
      hair: 0x4a3524,
      accent: 0xd8c27a,
    },
    hair: 'short',
  },
  soldier: {
    id: 'soldier',
    name: 'Soldier',
    build: 'tall',
    palette: {
      skin: 0xc08a63,
      top: 0x4a5340,
      bottoms: 0x3f4534,
      shoes: 0x241f1a,
      hair: 0x24211c,
      accent: 0x9aa87a,
    },
    hair: 'cap',
  },
  nia: {
    id: 'nia',
    name: 'Nia',
    build: 'tall',
    palette: {
      skin: 0x6b4630,
      top: 0x8f6bff,
      bottoms: 0x22262e,
      shoes: 0xffe8c8,
      hair: 0x2b2b33,
      accent: 0x66d9ef,
    },
    hair: 'cap',
  },
};

export const CHARACTER_IDS = Object.keys(CHARACTERS);

export const SET_IDS: SetId[] = ['corridor', 'rooftop', 'town', 'workshop'];

/**
 * Walkable area per set. Declared here (not in sets.ts) so the story validator
 * can check that no actor is asked to walk through a wall without importing
 * three.js.
 */
export const SET_BOUNDS: Record<SetId, { minX: number; maxX: number; minZ: number; maxZ: number }> = {
  corridor: { minX: -6.2, maxX: 6.2, minZ: -4.0, maxZ: 4.2 },
  rooftop: { minX: -7.2, maxX: 7.2, minZ: -5.2, maxZ: 5.2 },
  town: { minX: -8.0, maxX: 8.0, minZ: -6.0, maxZ: 6.0 },
  workshop: { minX: -5.0, maxX: 5.0, minZ: -4.0, maxZ: 4.0 },
};

export const CAMERA_PRESET_IDS: CameraPresetId[] = [
  'wide',
  'medium',
  'closeup',
  'overShoulder',
  'lowAngle',
  'orbit',
];
