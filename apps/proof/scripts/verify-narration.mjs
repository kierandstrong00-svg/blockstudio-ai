// Verifies narration alignment without a browser, a model or a GPU.
//
// The narration path has three parts that can be wrong: synthesising lines
// (needs the device), recompiling the story around measured speech (pure), and
// laying the clips onto one track (pure). This covers the two pure parts by
// feeding them synthetic clips with known contents, so "the audio lands where
// the caption is" is a fact rather than an intention.
//
// Run: node scripts/verify-narration.mjs   (from apps/proof)

import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const outDir = mkdtempSync(join(tmpdir(), 'narr-verify-'));
const bundle = (entry, name) =>
  execFileSync(
    'npx',
    ['esbuild', entry, '--bundle', '--format=esm', '--platform=neutral', `--outfile=${join(outDir, name)}`],
    { stdio: 'pipe' },
  );
bundle('src/stage/compile.ts', 'compile.mjs');
bundle('src/stage/narration.ts', 'narration.mjs');
bundle('src/stage/director.ts', 'director.mjs');

const { compileStory } = await import(join(outDir, 'compile.mjs'));
const { alignNarrationToStory } = await import(join(outDir, 'narration.mjs'));
const { validateStory } = await import(join(outDir, 'director.mjs'));

const checks = [];
const check = (name, pass, detail = '') => checks.push({ name, pass: Boolean(pass), detail });

// A deliberately varied script: three sets of line lengths, two sets.
const script = {
  id: 'narration-test',
  title: 'Narration test',
  lines: [
    { text: 'One short line.', set: 'corridor', cast: ['maya'], action: 'talk', mood: 'neutral' },
    { text: 'A considerably longer line that takes its time to say, with a pause in the middle.', set: 'corridor', cast: ['maya', 'theo'], action: 'talk', mood: 'tense' },
    { text: 'Short again.', set: 'rooftop', cast: ['theo'], action: 'walk', mood: 'sad' },
  ],
};

/** A clip of `ms` length whose samples encode their own position. */
function makeClip(sampleRate, ms, channels = 1) {
  const frames = Math.round((ms / 1000) * sampleRate);
  const planes = [];
  for (let channel = 0; channel < channels; channel += 1) {
    const data = new Float32Array(frames);
    // Constant rather than a sine: a zero crossing at sample 0 would make a
    // correctly placed clip look silent.
    data.fill(0.5);
    planes.push(data);
  }
  return { sampleRate, channels: planes };
}

const spokenMs = [900, 4200, 1200];
const story = compileStory(script, spokenMs);

check('story compiles from measured speech', story.scenes.length > 0, `${story.captions.length} captions`);
check('every line gets a caption', story.captions.length === script.lines.length, `${story.captions.length}`);
check('measured beats are at least as long as the speech', story.captions.every((cue, i) => {
  const beatStart = cue.atMs - 60;
  return beatStart + spokenMs[i] <= cue.atMs + cue.durationMs;
}), story.captions.map((cue, i) => `${spokenMs[i]}<=${cue.durationMs}`).join(' '));
check('a measured story is structurally valid', validateStory(story).ok, validateStory(story).problems.slice(0, 2).join(' | ') || 'ok');

// Different rates on purpose: the aligner has to resample.
const lines = script.lines.map((_, index) => ({
  cueIndex: index,
  clip: makeClip(index === 1 ? 24_000 : 48_000, spokenMs[index], index === 1 ? 2 : 1),
  visemes: [
    { timeMs: 0, open: 0.1, wide: 0.2 },
    { timeMs: spokenMs[index] / 2, open: 0.9, wide: 0.4 },
  ],
  words: script.lines[index].text.split(' ').map((word, i, all) => ({
    word,
    timeMs: (spokenMs[index] / all.length) * i,
    durationMs: spokenMs[index] / all.length,
  })),
}));

const aligned = alignNarrationToStory(story, lines);

const expectedFrames = Math.round((story.durationMs / 1000) * 48_000);
check('the track spans the whole story', aligned.audio.channels[0].length === expectedFrames, `${aligned.audio.channels[0].length} vs ${expectedFrames} frames`);
check('stereo lines widen the track', aligned.audio.channels.length === 2, `${aligned.audio.channels.length} channels`);
check('the track is silent before the first line', Math.abs(aligned.audio.channels[0][0]) < 1e-6, `first sample ${aligned.audio.channels[0][0]}`);

// Audio must begin exactly at each cue, not near it.
let placementErrors = 0;
for (const [index, cue] of story.captions.entries()) {
  const startFrame = Math.round((cue.atMs / 1000) * 48_000);
  const sample = aligned.audio.channels[0][startFrame];
  if (!Number.isFinite(sample) || Math.abs(sample - 0.5) > 1e-3) placementErrors += 1;
  if (index > 0 && Math.abs(aligned.audio.channels[0][startFrame - 2]) > 1e-6) placementErrors += 1;
}
check('every line starts exactly at its caption', placementErrors === 0, `${placementErrors} misplaced lines`);

check('no speech is lost', aligned.lines === script.lines.length, `${aligned.lines} lines`);
check('voiced time matches the clips', Math.abs(aligned.voicedMs - spokenMs.reduce((a, b) => a + b, 0)) < 5, `${aligned.voicedMs.toFixed(0)} ms`);
check('nothing overruns its beat', aligned.overflowLines === 0, `${aligned.overflowLines} overruns`);

// Visemes must move into story time.
check('visemes are offset into story time', aligned.visemes.length === script.lines.length * 2, `${aligned.visemes.length}`);
check('the viseme track is sorted', aligned.visemes.every((v, i, all) => i === 0 || v.timeMs >= all[i - 1].timeMs), 'sorted');
const secondCueWindow = story.captions[1];
const insideSecond = aligned.visemes.filter(
  (v) => v.timeMs >= secondCueWindow.atMs && v.timeMs <= secondCueWindow.atMs + secondCueWindow.durationMs,
);
check('the second line visemes land inside it', insideSecond.length === 2, `${insideSecond.length} inside`);

// Real word timings must replace the estimates.
const secondCue = aligned.story.captions[1];
check('caption words are replaced by real timings', secondCue.words && secondCue.words.length === script.lines[1].text.split(' ').length, `${secondCue.words?.length} words`);
check('the first word starts at the cue', Math.abs((secondCue.words?.[0]?.atMs ?? -1) - secondCue.atMs) <= 1, `${secondCue.words?.[0]?.atMs} vs ${secondCue.atMs}`);
check('word text matches the script', secondCue.words?.map((w) => w.text).join(' ') === script.lines[1].text, 'exact');
check('aligned captions still stay inside the story', aligned.story.captions.every((cue) => cue.atMs + cue.durationMs <= aligned.story.durationMs + 1), 'inside');

// A clip longer than its beat is counted, not silently truncated.
const overrunStory = compileStory(script, [900, 900, 900]);
const overrun = alignNarrationToStory(overrunStory, [
  { cueIndex: 0, clip: makeClip(48_000, 6000), visemes: [], words: [] },
]);
check('an overrunning line is reported', overrun.overflowLines === 1, `${overrun.overflowLines}`);
check('an overrunning line cannot grow the video', overrun.audio.channels[0].length === Math.round((overrunStory.durationMs / 1000) * 48_000), 'clamped');

const failed = checks.filter((entry) => !entry.pass);
for (const entry of checks) {
  console.log(`${entry.pass ? 'PASS' : 'FAIL'}  ${entry.name}${entry.detail ? `  [${entry.detail}]` : ''}`);
}
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed\n`);
if (failed.length > 0) process.exitCode = 1;
