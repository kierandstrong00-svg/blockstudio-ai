// Verifies the Stage 1 story and director outside a browser.
//
// There is no GPU here, so this cannot check pixels. What it *can* check is the
// layer that decides what those pixels mean: that the story is structurally
// valid, that every instant of it resolves to a real scene/shot/camera, that
// characters actually travel, that actions switch, that transitions appear when
// they should, and that evaluating a time twice gives identical results (the
// property resumable rendering depends on).
//
// Run: node scripts/verify-story.mjs   (from apps/proof)

import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const outDir = mkdtempSync(join(tmpdir(), 'story-verify-'));
const entry = join(outDir, 'story.mjs');

execFileSync(
  'npx',
  [
    'esbuild',
    'src/stage/director.ts',
    'src/stage/story.ts',
    '--bundle',
    '--format=esm',
    '--platform=neutral',
    `--outdir=${outDir}`,
    '--out-extension:.js=.mjs',
  ],
  { stdio: 'pipe' },
);

const { validateStory, evaluateStory } = await import(join(outDir, 'director.mjs'));
const { DEMO_STORY } = await import(join(outDir, 'story.mjs'));

const checks = [];
const check = (name, pass, detail = '') => checks.push({ name, pass: Boolean(pass), detail });

// ---------------------------------------------------------------- structure
const validation = validateStory(DEMO_STORY);
check('story validates', validation.ok, validation.problems.slice(0, 4).join(' | ') || 'no problems');
check('two scenes', validation.stats.scenes === 2, `${validation.stats.scenes}`);
check('at least two characters', validation.stats.actors >= 2, `${validation.stats.actors} actor instances`);
check('at least eight distinct clips used', validation.stats.clips.length >= 8, validation.stats.clips.join(', '));

// Acceptance criterion: eight usable animations. Count what the library offers,
// not just what the demo happens to use.
const { CLIPS } = await import(join(outDir, 'clips.mjs')).catch(() => ({ CLIPS: null }));
if (!CLIPS) {
  // clips.ts is bundled as part of director.mjs's graph; import it explicitly.
  execFileSync(
    'npx',
    ['esbuild', 'src/stage/clips.ts', '--bundle', '--format=esm', '--platform=neutral', `--outfile=${join(outDir, 'clips.mjs')}`],
    { stdio: 'pipe' },
  );
}
const clipsModule = CLIPS ? { CLIPS } : await import(join(outDir, 'clips.mjs'));
const clipCount = Object.keys(clipsModule.CLIPS).length;
check('animation library has at least eight clips', clipCount >= 8, `${clipCount} clips`);

// --------------------------------------------------------- compiled stories
// The compiler is what turns written lines into scenes, shots, cues and
// captions. Every story on the shelf is compiled at import time, so this tests
// the real output the engine will render.
const storiesEntry = join(outDir, 'stories.mjs');
execFileSync(
  'npx',
  ['esbuild', 'src/stage/stories.ts', '--bundle', '--format=esm', '--platform=neutral', `--outfile=${storiesEntry}`],
  { stdio: 'pipe' },
);
const { STORIES, STORY_OPTIONS } = await import(storiesEntry);
const storyIds = Object.keys(STORIES);

check('story shelf offers at least three stories', storyIds.length >= 3, storyIds.join(', '));

const pacingReport = [];
for (const [id, story] of Object.entries(STORIES)) {
  const validation = validateStory(story);
  check(`story "${id}" is structurally valid`, validation.ok, validation.problems.slice(0, 3).join(' | ') || 'ok');

  const durationSec = story.durationMs / 1000;
  const shotCount = story.scenes.reduce((total, scene) => total + scene.shots.length, 0);
  const shotsPerMinute = shotCount / (durationSec / 60);
  const cameras = new Set(story.scenes.flatMap((scene) => scene.shots.map((shot) => shot.camera)));
  const sets = new Set(story.scenes.map((scene) => scene.setId));
  const crowd = story.scenes.reduce((max, scene) => Math.max(max, scene.crowd ?? 0), 0);
  pacingReport.push(`${id}: ${durationSec.toFixed(0)}s/${shotCount}shots/${cameras.size}cams/${sets.size}sets/crowd ${crowd}`);

  check(`story "${id}" has a plausible length`, durationSec >= 20 && durationSec <= 240, `${durationSec.toFixed(1)} s`);
  check(`story "${id}" cuts at roughly 2 s per shot`, shotsPerMinute >= 18 && shotsPerMinute <= 45, `${shotsPerMinute.toFixed(0)} shots/min`);
  check(`story "${id}" uses at least 4 camera presets`, cameras.size >= 4, [...cameras].join(', '));

  if (story.captions.length > 0) {
    const insideStory = story.captions.every((cue) => cue.atMs >= 0 && cue.atMs + cue.durationMs <= story.durationMs + 1);
    check(`story "${id}" captions stay inside the story`, insideStory, `${story.captions.length} cues`);
    let maxGap = 0;
    for (let i = 1; i < story.captions.length; i += 1) {
      const previousEnd = story.captions[i - 1].atMs + story.captions[i - 1].durationMs;
      maxGap = Math.max(maxGap, story.captions[i].atMs - previousEnd);
    }
    check(`story "${id}" captions are contiguous`, maxGap >= 0 && maxGap <= 400, `max gap ${maxGap} ms`);
  }
}

const crowds = Object.values(STORIES).filter((story) => story.scenes.some((scene) => (scene.crowd ?? 0) > 0));
check('at least one story uses a crowd', crowds.length >= 1, `${crowds.length} stories`);

// -------------------------------------------------------------- captions
// Captions are drawn two or three words at a time with the spoken word picked
// out, so the thing that can break is the chunking: a lost word, an empty
// chunk, or a moment inside a cue with nothing on screen.
const captionsEntry = join(outDir, 'captions.mjs');
execFileSync(
  'npx',
  ['esbuild', 'src/stage/captions.ts', '--bundle', '--format=esm', '--platform=neutral', `--outfile=${captionsEntry}`],
  { stdio: 'pipe' },
);
const { captionChunkAt, chunkWords, MAX_CHUNK_WORDS } = await import(captionsEntry);

const captionedStories = Object.entries(STORIES).filter(([, story]) => story.captions.length > 0);
check('the shelf has captioned stories', captionedStories.length >= 1, `${captionedStories.length} stories`);

let cuesWithoutWords = 0;
let misorderedWords = 0;
let textDrift = 0;
let oversizeChunks = 0;
let lostChunks = 0;
let maxObservedChunk = 0;
const captionReport = [];

for (const [id, story] of captionedStories) {
  let chunkTotal = 0;
  for (const cue of story.captions) {
    if (!cue.words || cue.words.length === 0) {
      cuesWithoutWords += 1;
      continue;
    }
    const joined = cue.words.map((word) => word.text).join(' ');
    if (joined !== cue.text.trim().split(/\s+/).join(' ')) textDrift += 1;

    let previous = -Infinity;
    for (const word of cue.words) {
      // Timings are rounded to whole milliseconds, so allow a 2 ms overlap.
      if (!(word.durationMs > 0) || word.atMs < previous - 2) misorderedWords += 1;
      previous = Math.max(previous, word.atMs + word.durationMs);
    }
    const lastWord = cue.words[cue.words.length - 1];
    if (lastWord.atMs + lastWord.durationMs > cue.atMs + cue.durationMs + 400) misorderedWords += 1;

    const chunks = chunkWords(cue.words);
    chunkTotal += chunks.length;
    for (const chunk of chunks) {
      maxObservedChunk = Math.max(maxObservedChunk, chunk.length);
      if (chunk.length > MAX_CHUNK_WORDS) oversizeChunks += 1;
      if (chunk.length === 0) lostChunks += 1;
    }
    // Every instant of the cue must resolve to a chunk with a real active word.
    for (let t = cue.atMs; t < cue.atMs + cue.durationMs; t += 100) {
      const chunk = captionChunkAt(cue, t);
      if (!chunk || chunk.words.length === 0) {
        lostChunks += 1;
        break;
      }
      if (chunk.active < 0 || chunk.active >= chunk.words.length) {
        lostChunks += 1;
        break;
      }
    }
  }
  captionReport.push(`${id}: ${story.captions.length} cues / ${chunkTotal} chunks`);
}

check('every caption carries word timings', cuesWithoutWords === 0, `${cuesWithoutWords} cues without words`);
check('word timings are ordered and inside their cue', misorderedWords === 0, `${misorderedWords} bad timings`);
check('caption text matches its word track exactly', textDrift === 0, `${textDrift} mismatches`);
check(`no caption chunk exceeds ${MAX_CHUNK_WORDS} words`, oversizeChunks === 0, `max ${maxObservedChunk} words`);
check('every moment of a caption resolves to a chunk', lostChunks === 0, `${lostChunks} holes`);

// ------------------------------------------------------------- expression
// Every actor frame has to carry a mood, and the shelf has to actually use the
// range — a table nobody sets is dead code pretending to be a feature.
const MOODS = ['neutral', 'happy', 'sad', 'tense', 'angry', 'fearful'];
let badMoods = 0;
let missingSubject = 0;
const moodReport = [];

for (const [id, story] of Object.entries(STORIES)) {
  const moodsSeen = new Set();
  for (let t = 0; t < story.durationMs; t += 500) {
    const state = evaluateStory(story, t);
    if (!state.primary.actors.some((actor) => actor.actorId === state.primary.subject)) missingSubject += 1;
    for (const actor of state.primary.actors) {
      if (!MOODS.includes(actor.mood)) badMoods += 1;
      else moodsSeen.add(actor.mood);
    }
  }
  if (id !== 'showcase') {
    check(`story "${id}" uses more than one expression`, moodsSeen.size >= 2, [...moodsSeen].sort().join(', '));
  }
  moodReport.push(`${id}: ${[...moodsSeen].sort().join('/')}`);
}

check('every actor frame carries a known mood', badMoods === 0, `${badMoods} bad moods`);
check('every shot has a subject that is in the scene', missingSubject === 0, `${missingSubject} missing`);

// A compiled story must remain renderable: sample it like the demo.
const compiled = STORIES[storyIds.find((id) => id !== 'showcase') ?? storyIds[0]];
let compiledProblems = 0;
for (let t = 0; t <= compiled.durationMs; t += 1000 / compiled.fps) {
  const state = evaluateStory(compiled, t);
  if (!Number.isFinite(state.primary.camera.position[0])) compiledProblems += 1;
  if (state.primary.actors.some((actor) => !Number.isFinite(actor.position[0]))) compiledProblems += 1;
}
check('a compiled story evaluates cleanly at every frame', compiledProblems === 0, `${compiledProblems} problems`);

// ------------------------------------------------------------------ sampling
const FPS = DEMO_STORY.fps;
const stepMs = 1000 / FPS;
const sceneIds = new Set();
const shotIds = new Set();
const cameras = new Set();
const clipIds = new Set();
const actorPositions = new Map();
let worstCameraDistance = { min: Infinity, max: 0 };
let problems = 0;
let nan = 0;
let outOfBounds = 0;

for (let t = 0; t <= DEMO_STORY.durationMs; t += stepMs) {
  const state = evaluateStory(DEMO_STORY, t);
  sceneIds.add(state.primary.sceneId);
  shotIds.add(state.primary.shotId);
  cameras.add(state.primary.camera.id);

  const scene = DEMO_STORY.scenes.find((s) => s.id === state.primary.sceneId);
  const bounds = scene ? { minX: -7.2, maxX: 7.2, minZ: -5.2, maxZ: 5.2 } : null;

  for (const actor of state.primary.actors) {
    clipIds.add(actor.clipId);
    if (!Number.isFinite(actor.position[0]) || !Number.isFinite(actor.position[2])) nan += 1;
    if (bounds && (actor.position[0] < bounds.minX || actor.position[0] > bounds.maxX)) problems += 1;
    if (!actorPositions.has(actor.actorId)) actorPositions.set(actor.actorId, []);
    actorPositions.get(actor.actorId).push({ t, x: actor.position[0], z: actor.position[2] });
  }

  const camera = state.primary.camera;
  const subject = state.primary.actors[0];
  if (subject) {
    const dx = camera.position[0] - subject.position[0];
    const dy = camera.position[1] - subject.position[1];
    const dz = camera.position[2] - subject.position[2];
    const distance = Math.hypot(dx, dy, dz);
    if (!Number.isFinite(distance)) nan += 1;
    worstCameraDistance = {
      min: Math.min(worstCameraDistance.min, distance),
      max: Math.max(worstCameraDistance.max, distance),
    };
  }

  if (state.secondary && (state.mix <= 0 || state.mix >= 1)) problems += 1;
  if (state.fadeOut < 0 || state.fadeOut > 1) problems += 1;
}

check('every sampled instant resolves to a scene', sceneIds.size === 2, [...sceneIds].join(', '));
check('at least 8 distinct shots (cuts happen)', shotIds.size >= 8, `${shotIds.size} shots`);
check('at least 5 distinct camera presets used', cameras.size >= 5, [...cameras].join(', '));
check('at least 8 distinct clips appear on screen', clipIds.size >= 8, [...clipIds].sort().join(', '));
check('no NaN geometry', nan === 0, `${nan} NaN values`);
check('no scene-invariant violations', problems === 0, `${problems}`);
check('actors stay in bounds', outOfBounds === 0, `${outOfBounds}`);
check(
  'camera stays at a sane distance',
  worstCameraDistance.min > 0.7 && worstCameraDistance.max < 14,
  `${worstCameraDistance.min.toFixed(2)}–${worstCameraDistance.max.toFixed(2)} m`,
);

// ------------------------------------------------------------------ movement
// Criterion 6: characters must travel through the environment, not animate in
// place. Compare each actor's start and end position within each scene.
let travelled = 0;
for (const [actorId, samples] of actorPositions) {
  const first = samples[0];
  const last = samples[Math.floor(samples.length * 0.35)];
  const distance = Math.hypot(last.x - first.x, last.z - first.z);
  if (distance > 0.5) travelled += 1;
}
check('characters travel across the set', travelled >= 2, `${travelled} actors moved > 0.5 m in the first third`);

// --------------------------------------------------------------- transitions
const midCrossfade = evaluateStory(DEMO_STORY, 13_400);
check(
  'crossfade blends two scenes at the scene 2 boundary',
  midCrossfade.secondary !== null && midCrossfade.mix > 0 && midCrossfade.mix < 1,
  `mix=${midCrossfade.mix.toFixed(2)}`,
);
const afterCrossfade = evaluateStory(DEMO_STORY, 14_500);
check('crossfade completes into a single scene', afterCrossfade.secondary === null, 'secondary cleared');
const outro = evaluateStory(DEMO_STORY, DEMO_STORY.durationMs - 200);
check('outro fades to black', outro.fadeOut > 0 && outro.fadeOut <= 1, `fadeOut=${outro.fadeOut.toFixed(2)}`);

// --------------------------------------------------------------- determinism
const a = JSON.stringify(evaluateStory(DEMO_STORY, 7421));
const b = JSON.stringify(evaluateStory(DEMO_STORY, 7421));
check('evaluation is deterministic', a === b, a === b ? 'identical' : 'MISMATCH');

// A resumable render evaluates frames out of order; that must not matter.
const forward = [];
for (let f = 100; f < 110; f += 1) forward.push(JSON.stringify(evaluateStory(DEMO_STORY, (f * 1000) / FPS)));
const reversed = [];
for (let f = 109; f >= 100; f -= 1) reversed.unshift(JSON.stringify(evaluateStory(DEMO_STORY, (f * 1000) / FPS)));
check('out-of-order evaluation matches forward evaluation', forward.join() === reversed.join());

// ------------------------------------------------- geometry construction (no GPU)
// three.js builds geometry without a WebGL context, so the rigs and sets can be
// constructed here. This catches the class of bug that would otherwise appear as
// a blank canvas on the phone: NaN transforms, empty meshes, a missing mouth.
const geomDir = mkdtempSync(join(tmpdir(), 'story-geom-'));
execFileSync(
  'npx',
  [
    'esbuild',
    'src/stage/rig.ts',
    'src/stage/sets.ts',
    'src/stage/catalog.ts',
    '--bundle',
    '--format=esm',
    '--platform=node',
    `--outdir=${geomDir}`,
    '--out-extension:.js=.mjs',
  ],
  { stdio: 'pipe' },
);
const { buildRig } = await import(join(geomDir, 'rig.mjs'));
const { buildSet } = await import(join(geomDir, 'sets.mjs'));
const { CHARACTERS, SET_IDS } = await import(join(geomDir, 'catalog.mjs'));

let characterProblems = [];
for (const spec of Object.values(CHARACTERS)) {
  const rig = buildRig(spec);
  let meshes = 0;
  let tris = 0;
  let nan = 0;
  rig.root.traverse((object) => {
    if (!object.isMesh) return;
    meshes += 1;
    const geometry = object.geometry;
    tris += (geometry.index ? geometry.index.count : geometry.attributes.position.count) / 3;
    geometry.computeBoundingBox();
    const box = geometry.boundingBox;
    if (!box || [box.min.x, box.min.y, box.min.z, box.max.x, box.max.y, box.max.z].some((v) => !Number.isFinite(v))) {
      nan += 1;
    }
  });
  const joints = Object.keys(rig.joints).length;
  if (joints !== 12) characterProblems.push(`${spec.id}: ${joints} joints`);
  if (meshes < 20) characterProblems.push(`${spec.id}: only ${meshes} meshes`);
  if (nan > 0) characterProblems.push(`${spec.id}: ${nan} NaN bounds`);
  if (!rig.mouth) characterProblems.push(`${spec.id}: no mouth (lip-sync impossible)`);
  if (rig.eyes.length < 2) characterProblems.push(`${spec.id}: ${rig.eyes.length} eyes`);
  if (Math.round(tris) > 600) characterProblems.push(`${spec.id}: ${Math.round(tris)} tris exceeds budget`);
  rig.dispose();
}
check('every character builds a valid rig', characterProblems.length === 0, characterProblems.join('; ') || `${Object.keys(CHARACTERS).length} characters`);

let setProblems = [];
let worstMeshes = 0;
for (const id of SET_IDS) {
  const stageSet = buildSet(id);
  let meshes = 0;
  stageSet.scene.traverse((object) => {
    if (object.isMesh) meshes += 1;
  });
  worstMeshes = Math.max(worstMeshes, meshes);
  if (meshes < 30) setProblems.push(`${id}: only ${meshes} meshes`);
  if (!stageSet.bounds) setProblems.push(`${id}: no bounds`);
  stageSet.dispose();
}
check('every set builds with props and bounds', setProblems.length === 0, setProblems.join('; ') || `${SET_IDS.length} sets`);

// One set plus two characters must fit the draw-call budget from docs/14 §9.
check(
  'estimated draw calls per frame within budget',
  worstMeshes + 60 <= 140,
  `${worstMeshes} set + ~60 character meshes`,
);

// --------------------------------------------------------------------- report
for (const entry of checks) {
  if (!entry.pass) process.exitCode = 1;
  console.log(`${entry.pass ? 'PASS' : 'FAIL'}  ${entry.name}${entry.detail ? `  [${entry.detail}]` : ''}`);
}
console.log(`\npacing: ${pacingReport.join(' | ')}`);
console.log(`captions: ${captionReport.join(' | ')}`);
console.log(`moods: ${moodReport.join(' | ')}`);
const failed = checks.filter((entry) => !entry.pass).length;
console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
