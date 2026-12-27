import type { Story } from './types';

/**
 * The 30-second Stage 1 demonstration.
 *
 * This file is *only data*. Nothing here knows about three.js, the renderer or
 * the encoder: it is the same object a timeline UI would edit and the same
 * object an AI Director would generate. That is the point of the exercise —
 * actions, camera moves, cuts and transitions are all expressed as fields here,
 * and the engine simply obeys them.
 *
 * Structure:
 *   Scene 1 — school corridor  0.0 – 13.0 s   5 shots, hard cuts
 *   Scene 2 — city rooftop    13.0 – 30.0 s   6 shots, crossfade in, fade out
 *
 * The two characters walk to new positions in both scenes, so their movement is
 * cue-driven rather than animated in place.
 */
export const DEMO_STORY: Story = {
  id: 'stage1-demo',
  title: 'The Door on the Roof',
  fps: 30,
  durationMs: 30_000,
  outroMs: 900,
  captions: [],
  scenes: [
    {
      id: 'scene-1',
      name: 'Corridor',
      setId: 'corridor',
      startMs: 0,
      durationMs: 13_000,
      transition: { kind: 'cut', ms: 0 },
      actors: [
        {
          id: 'maya',
          name: 'Maya',
          characterId: 'maya',
          start: [-2.6, 0, 1.2],
          facingDeg: 90,
          cues: [
            // Walks in from the left edge of frame to the centre of the corridor.
            { atMs: 0, clip: 'walk', to: [0.2, 0, 0.7], moveMs: 2600 },
            { atMs: 2600, clip: 'idle' },
            // Notices something and waves Theo over.
            { atMs: 3400, clip: 'wave', facingDeg: 80 },
            { atMs: 5200, clip: 'talk', facingDeg: 100 },
            { atMs: 7600, clip: 'look' },
            { atMs: 9800, clip: 'talk', facingDeg: 60 },
          ],
        },
        {
          id: 'theo',
          name: 'Theo',
          characterId: 'theo',
          start: [3.0, 0, -0.9],
          facingDeg: 270,
          cues: [
            { atMs: 0, clip: 'idle' },
            // Crosses the corridor to join her.
            { atMs: 3600, clip: 'walk', to: [1.2, 0, 0.2], moveMs: 1900 },
            { atMs: 5500, clip: 'nod', facingDeg: 250 },
            { atMs: 7000, clip: 'talk', facingDeg: 250 },
            { atMs: 9200, clip: 'wave' },
            { atMs: 10_800, clip: 'dance' },
          ],
        },
      ],
      shots: [
        { atMs: 0, durationMs: 3000, camera: 'wide', subject: 'maya' },
        { atMs: 3000, durationMs: 2200, camera: 'medium', subject: 'maya' },
        { atMs: 5200, durationMs: 2400, camera: 'overShoulder', subject: 'maya', secondary: 'theo' },
        { atMs: 7600, durationMs: 2200, camera: 'closeup', subject: 'theo' },
        { atMs: 9800, durationMs: 3200, camera: 'wide', subject: 'maya' },
      ],
    },
    {
      id: 'scene-2',
      name: 'Rooftop',
      setId: 'rooftop',
      startMs: 13_000,
      durationMs: 17_000,
      transition: { kind: 'crossfade', ms: 900 },
      actors: [
        {
          id: 'maya',
          name: 'Maya',
          characterId: 'maya',
          start: [-2.2, 0, 1.0],
          facingDeg: 90,
          cues: [
            { atMs: 0, clip: 'walk', to: [0.3, 0, 0.4], moveMs: 2400 },
            { atMs: 2400, clip: 'point', facingDeg: 70 },
            { atMs: 4600, clip: 'talk', facingDeg: 100 },
            { atMs: 7000, clip: 'dance' },
            { atMs: 9800, clip: 'talk', facingDeg: 80 },
            { atMs: 12_400, clip: 'cheer', facingDeg: 90 },
          ],
        },
        {
          id: 'theo',
          name: 'Theo',
          characterId: 'theo',
          start: [2.4, 0, -1.0],
          facingDeg: 270,
          cues: [
            { atMs: 0, clip: 'walk', to: [1.3, 0, 0.0], moveMs: 2600 },
            { atMs: 2600, clip: 'idle' },
            { atMs: 5000, clip: 'look' },
            { atMs: 7800, clip: 'talk', facingDeg: 250 },
            { atMs: 10_000, clip: 'dance' },
            { atMs: 12_800, clip: 'cheer', facingDeg: 260 },
          ],
        },
      ],
      shots: [
        { atMs: 0, durationMs: 2600, camera: 'wide', subject: 'maya' },
        { atMs: 2600, durationMs: 2600, camera: 'orbit', subject: 'maya' },
        { atMs: 5200, durationMs: 2400, camera: 'lowAngle', subject: 'theo' },
        { atMs: 7600, durationMs: 2600, camera: 'medium', subject: 'maya', secondary: 'theo' },
        { atMs: 10_200, durationMs: 2400, camera: 'closeup', subject: 'theo' },
        { atMs: 12_600, durationMs: 4400, camera: 'wide', subject: 'maya' },
      ],
    },
  ],
};

export const STORY_FRAMES = Math.round((DEMO_STORY.durationMs / 1000) * DEMO_STORY.fps);
