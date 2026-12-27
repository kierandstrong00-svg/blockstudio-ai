// Verifies the MP4 muxing path outside a browser.
//
// WebCodecs cannot run here, but muxing is pure data transformation: given
// encoded chunk bytes plus a codec description it must produce a structurally
// valid MP4. This script feeds synthetic chunks through the exact module the
// render worker uses and then parses the resulting file's box tree.
//
// Run: node scripts/verify-mux.mjs   (from apps/proof)

import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const outDir = mkdtempSync(join(tmpdir(), 'mux-verify-'));
const bundle = join(outDir, 'mux.mjs');

execFileSync(
  'npx',
  ['esbuild', 'src/render/mux.ts', '--bundle', '--format=esm', '--platform=neutral', `--outfile=${bundle}`],
  { stdio: 'pipe' },
);

const { muxToMp4 } = await import(bundle);

const FPS = 30;
const FRAMES = 30;
const WIDTH = 720;
const HEIGHT = 1280;

function fakePayload(size, seed) {
  const buffer = new ArrayBuffer(size);
  const view = new Uint8Array(buffer);
  for (let i = 0; i < size; i += 1) view[i] = (i * 31 + seed) & 0xff;
  return buffer;
}

const videoChunks = [];
for (let frame = 0; frame < FRAMES; frame += 1) {
  videoChunks.push({
    kind: 'video',
    chunkType: frame % 30 === 0 ? 'key' : 'delta',
    timestamp: Math.round((frame * 1e6) / FPS),
    duration: Math.round(1e6 / FPS),
    data: fakePayload(frame % 30 === 0 ? 4000 : 900, frame),
  });
}

const audioChunks = [];
for (let index = 0; index < 47; index += 1) {
  audioChunks.push({
    kind: 'audio',
    chunkType: 'key',
    timestamp: Math.round((index * 1024 * 1e6) / 48000),
    duration: Math.round((1024 * 1e6) / 48000),
    data: fakePayload(384, index),
  });
}

// Minimal avcC: version 1, High profile, level 4.0, one SPS/PPS record.
const avcC = new Uint8Array([
  0x01, 0x64, 0x00, 0x28, 0xff, 0xe1, 0x00, 0x04, 0x67, 0x64, 0x00, 0x28, 0x01, 0x00, 0x04, 0x68,
  0xee, 0x3c, 0x80,
]);
// AudioSpecificConfig: AAC-LC, 48 kHz, stereo.
const asc = new Uint8Array([0x11, 0x90]);

const spec = {
  width: WIDTH,
  height: HEIGHT,
  fps: FPS,
  videoCodec: 'avc1.640028',
  audio: { sampleRate: 48000, numberOfChannels: 2 },
};

const result = muxToMp4({
  spec,
  chunks: [...audioChunks, ...videoChunks],
  videoConfig: { codec: 'avc1.640028', description: avcC.buffer },
  audioConfig: { codec: 'mp4a.40.2', description: asc.buffer, sampleRate: 48000, numberOfChannels: 2 },
});

// ---- box parsing -----------------------------------------------------------

const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'dinf', 'udta']);

function parseBoxes(buffer) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const fourcc = (offset) =>
    String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);

  const boxes = [];
  const walk = (offset, end, depth) => {
    let position = offset;
    while (position + 8 <= end) {
      let size = view.getUint32(position);
      const type = fourcc(position + 4);
      let header = 8;
      if (size === 1) {
        const high = view.getUint32(position + 8);
        const low = view.getUint32(position + 12);
        size = high * 2 ** 32 + low;
        header = 16;
      }
      if (size < 8 || position + size > end) {
        boxes.push({ type: `<invalid:${type}>`, depth, size, start: position, header });
        return;
      }
      boxes.push({ type, depth, size, start: position, header });
      if (CONTAINERS.has(type)) walk(position + header, position + size, depth + 1);
      position += size;
    }
  };
  walk(0, bytes.length, 0);

  const topLevel = boxes.filter((box) => box.depth === 0).map((box) => box.type);
  const traks = boxes.filter((box) => box.type === 'trak' && box.depth === 1);
  const handlers = [];
  for (const trak of traks) {
    const hdlr = boxes.find(
      (box) => box.type === 'hdlr' && box.start > trak.start && box.start < trak.start + trak.size,
    );
    if (hdlr) handlers.push(fourcc(hdlr.start + hdlr.header + 8));
  }

  const mvhd = boxes.find((box) => box.type === 'mvhd');
  let durationMs = null;
  let timescale = null;
  if (mvhd) {
    const version = bytes[mvhd.start + mvhd.header];
    const base = mvhd.start + mvhd.header;
    if (version === 0) {
      timescale = view.getUint32(base + 12);
      durationMs = (view.getUint32(base + 16) / timescale) * 1000;
    } else {
      timescale = view.getUint32(base + 20);
      const high = view.getUint32(base + 24);
      const low = view.getUint32(base + 28);
      durationMs = ((high * 2 ** 32 + low) / timescale) * 1000;
    }
  }

  return { topLevel, traks, handlers, durationMs, timescale, boxCount: boxes.length };
}

// ---- assertions ------------------------------------------------------------

const checks = [];
const check = (name, condition, detail = '') =>
  checks.push({ name, pass: Boolean(condition), detail });

const main = parseBoxes(result.buffer);
check('ftyp is the first box', main.topLevel[0] === 'ftyp', main.topLevel[0]);
check('moov present', main.topLevel.includes('moov'));
check('mdat present', main.topLevel.includes('mdat'));
check(
  'moov precedes mdat (fast start)',
  main.topLevel.indexOf('moov') < main.topLevel.indexOf('mdat'),
  main.topLevel.join(' -> '),
);
check('two tracks', main.traks.length === 2, `${main.traks.length} traks`);
check('video track handler', main.handlers.includes('vide'), main.handlers.join(','));
check('audio track handler', main.handlers.includes('soun'), main.handlers.join(','));
check('hasAudio flag true', result.hasAudio === true);
check('all 47 audio chunks kept', result.audioChunks === 47, String(result.audioChunks));
check('all 30 video chunks kept', result.videoChunks === 30, String(result.videoChunks));
check(
  'duration ~= 1s',
  main.durationMs !== null && Math.abs(main.durationMs - 1000) < 60,
  `${main.durationMs?.toFixed(1)} ms (timescale ${main.timescale})`,
);
check('file is not tiny', result.buffer.byteLength > 10_000, `${result.buffer.byteLength} bytes`);

// Audio chunks present but no audio spec: must not throw, must not write a track.
const silent = muxToMp4({
  spec: { ...spec, audio: null },
  chunks: [...audioChunks, ...videoChunks],
  videoConfig: { codec: 'avc1.640028', description: avcC.buffer },
  audioConfig: null,
});
check('degraded path reports no audio', silent.hasAudio === false);

// Video only.
const videoOnly = muxToMp4({
  spec: { ...spec, audio: null },
  chunks: videoChunks,
  videoConfig: { codec: 'avc1.640028', description: avcC.buffer },
  audioConfig: null,
});
const vo = parseBoxes(videoOnly.buffer);
check('video-only file has exactly one track', vo.traks.length === 1, `${vo.traks.length} traks`);
check(
  'video-only file is valid and fast-start',
  vo.topLevel[0] === 'ftyp' && vo.topLevel.includes('moov') && vo.topLevel.includes('mdat'),
  vo.topLevel.join(' -> '),
);

// A resumable render arrives in two halves; muxing the union must equal the whole.
const resumed = muxToMp4({
  spec,
  chunks: [...audioChunks, ...videoChunks.slice(0, 12), ...videoChunks.slice(12)],
  videoConfig: { codec: 'avc1.640028', description: avcC.buffer },
  audioConfig: { codec: 'mp4a.40.2', description: asc.buffer, sampleRate: 48000, numberOfChannels: 2 },
});
const res = parseBoxes(resumed.buffer);
check(
  'split resume muxes to the same duration',
  res.durationMs !== null && Math.abs(res.durationMs - main.durationMs) < 1,
  `${res.durationMs?.toFixed(1)} ms vs ${main.durationMs?.toFixed(1)} ms`,
);

// Cross-check the *device-side* validator against this known-good file. The app
// inspects its own output with src/render/validate.ts; if that logic disagreed
// with reality it would either reject good exports or bless broken ones.
const validateBundle = join(outDir, 'validate.mjs');
execFileSync(
  'npx',
  ['esbuild', 'src/render/validate.ts', '--bundle', '--format=esm', '--platform=neutral', `--outfile=${validateBundle}`],
  { stdio: 'pipe' },
);
const { inspectMp4 } = await import(validateBundle);
const inspection = await inspectMp4(new Blob([result.buffer], { type: 'video/mp4' }));
check('validator accepts the real muxer output', inspection.ok, inspection.error ?? 'ok');
check('validator finds ftyp/moov/mdat', inspection.hasFtyp && inspection.hasMoov && inspection.hasMdat,
  inspection.boxes.map((b) => b.type).join(','));
check(
  'validator walks exactly to end of file',
  inspection.boxes.reduce((total, box) => total + box.size, 0) === result.buffer.byteLength,
  `${inspection.boxes.reduce((total, box) => total + box.size, 0)} of ${result.buffer.byteLength} bytes`,
);
const brokenInspection = await inspectMp4(new Blob([new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0])], { type: 'video/mp4' }));
check('validator rejects a file with no ftyp', !brokenInspection.ok, brokenInspection.error ?? 'accepted (WRONG)');

for (const entry of checks) {
  if (!entry.pass) process.exitCode = 1;
  console.log(`${entry.pass ? 'PASS' : 'FAIL'}  ${entry.name}${entry.detail ? `  [${entry.detail}]` : ''}`);
}

const failed = checks.filter((entry) => !entry.pass).length;
console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
console.log(`mp4: ${result.buffer.byteLength} bytes, top level ${main.topLevel.join(' -> ')}`);

const { writeFileSync } = await import('node:fs');
const samplePath = join(process.cwd(), 'verify-sample.mp4');
writeFileSync(samplePath, Buffer.from(result.buffer));
console.log(`sample written to ${samplePath}`);
