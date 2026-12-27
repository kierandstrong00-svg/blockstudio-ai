import { muxToMp4 } from './mux';
import { createStageEngine, type StageFrameEngine } from '../engine/stageEngine';
import { getStory } from '../stage/stories';
import { ChunkStore } from './chunkStore';
import type {
  AudioPayload,
  JobSpec,
  MainToWorker,
  RawDecoderConfig,
  RenderResult,
  VisemeTrackPoint,
  WorkerToMain,
} from './protocol';

/**
 * Render worker.
 *
 * Owns the whole export: it creates the GPU canvas, steps the engine frame by
 * frame, encodes with WebCodecs, persists every chunk to IndexedDB, and muxes
 * the final MP4. Keeping all of that off the UI thread is what keeps the phone
 * responsive during a long render.
 */

interface WorkerScope {
  postMessage(message: WorkerToMain): void;
  onmessage: ((event: MessageEvent<MainToWorker>) => void) | null;
}

const scope = self as unknown as WorkerScope;
const post = (message: WorkerToMain) => scope.postMessage(message);

let cancelled = false;
let running = false;

scope.onmessage = (event: MessageEvent<MainToWorker>) => {
  const message = event.data;
  if (message.type === 'cancel') {
    cancelled = true;
    return;
  }
  if (message.type !== 'start') return;
  if (running) {
    post({ type: 'error', stage: 'start', message: 'a render is already running in this worker' });
    return;
  }
  running = true;
  cancelled = false;
  runRender(message.spec, message.audio, message.resumeFrom, message.reset)
    .catch((err: unknown) => {
      post({
        type: 'error',
        stage: 'render',
        message: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
      });
    })
    .finally(() => {
      running = false;
    });
};

function toBuffer(source: AllowSharedBufferSource | undefined): ArrayBuffer | null {
  if (!source) return null;
  if (source instanceof ArrayBuffer) return source.slice(0);
  const view = source as ArrayBufferView;
  return view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer;
}

function videoConfigFor(spec: JobSpec): VideoEncoderConfig {
  const config: VideoEncoderConfig = {
    codec: spec.videoCodec,
    width: spec.width,
    height: spec.height,
    bitrate: spec.bitrate,
    framerate: spec.fps,
    latencyMode: 'quality',
  };
  // `avc` options are only legal on AVC configs; other codecs reject them.
  if (spec.videoCodec.startsWith('avc')) {
    config.avc = { format: 'avc' };
  }
  return config;
}

interface AudioChunkRecord {
  kind: 'audio';
  chunkType: 'key' | 'delta';
  timestamp: number;
  duration: number;
  data: ArrayBuffer;
}

/**
 * Encodes the whole audio bed before any of it is persisted.
 *
 * The chunks are buffered and only written once the encode fully succeeds, so a
 * failure can never leave a half-written audio track in the store (which would
 * produce an unplayable MP4 on mux). A failed audio track therefore degrades to
 * a silent video instead of a broken file.
 */
async function encodeAudioTrack(
  audio: AudioPayload,
  codec: string,
  bitrate: number,
): Promise<{ records: AudioChunkRecord[]; config: RawDecoderConfig | null }> {
  const records: AudioChunkRecord[] = [];
  let decoderConfig: RawDecoderConfig | null = null;
  let failure: Error | null = null;

  const encoder = new AudioEncoder({
    output: (chunk, metadata) => {
      const data = new ArrayBuffer(chunk.byteLength);
      chunk.copyTo(data);
      if (!decoderConfig && metadata?.decoderConfig) {
        const dc = metadata.decoderConfig;
        decoderConfig = {
          codec: dc.codec,
          description: toBuffer(dc.description),
          sampleRate: dc.sampleRate,
          numberOfChannels: dc.numberOfChannels,
        };
      }
      records.push({
        kind: 'audio',
        chunkType: chunk.type,
        timestamp: chunk.timestamp,
        duration: chunk.duration ?? 0,
        data,
      });
    },
    error: (err) => {
      failure ??= err;
    },
  });

  encoder.configure({
    codec,
    sampleRate: audio.sampleRate,
    numberOfChannels: audio.numberOfChannels,
    bitrate,
  });

  const totalSamples = audio.channels[0]?.length ?? 0;
  const blockFrames = 4800; // 100 ms at 48 kHz
  for (let offset = 0; offset < totalSamples; offset += blockFrames) {
    if (failure) break;
    const frames = Math.min(blockFrames, totalSamples - offset);
    // f32-planar: each channel's samples concatenated into one buffer.
    const planar = new Float32Array(frames * audio.numberOfChannels);
    for (let channel = 0; channel < audio.numberOfChannels; channel += 1) {
      planar.set(audio.channels[channel].subarray(offset, offset + frames), channel * frames);
    }
    const data = new AudioData({
      format: 'f32-planar',
      sampleRate: audio.sampleRate,
      numberOfFrames: frames,
      numberOfChannels: audio.numberOfChannels,
      timestamp: Math.round((offset * 1e6) / audio.sampleRate),
      data: planar,
    });
    encoder.encode(data);
    data.close();
  }

  await encoder.flush();
  encoder.close();
  const error = failure as Error | null;
  if (error) throw error;
  return { records, config: decoderConfig };
}

/**
 * The viseme whose start time is at or before `tMs`, or null before the first.
 * Binary search: the track is sorted, and this runs once per frame.
 */
function visemeAt(track: VisemeTrackPoint[], tMs: number): VisemeTrackPoint | null {
  let low = 0;
  let high = track.length - 1;
  let found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (track[mid].t <= tMs) {
      found = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return found >= 0 ? track[found] : null;
}

async function runRender(
  spec: JobSpec,
  audio: AudioPayload | null,
  resumeFrom: number,
  reset: boolean,
): Promise<void> {
  const visemeTrack = spec.visemes && spec.visemes.length > 0 ? spec.visemes : null;
  const store = await ChunkStore.open(spec.jobId);
  if (reset) {
    await store.reset();
    post({ type: 'log', message: 'cleared previous chunks for this job' });
  }

  const config = videoConfigFor(spec);
  const support = await VideoEncoder.isConfigSupported(config);
  if (!support.supported) {
    throw new Error(`encoder refused ${spec.videoCodec} at ${spec.width}x${spec.height}`);
  }

  const canvas = new OffscreenCanvas(spec.width, spec.height);
  // An explicit story wins: it may be a script the user wrote in the app or one
  // recompiled against a narration track.
  const story = spec.story ?? getStory(spec.storyId ?? 'clocks');
  const engine: StageFrameEngine = createStageEngine({
    story,
    canvas,
    width: spec.width,
    height: spec.height,
    fps: spec.fps,
    postFx: spec.postFx,
    preserveDrawingBuffer: true,
  });

  let encoder: VideoEncoder | null = null;
  try {
    if (audio && spec.audio?.codec && resumeFrom === 0) {
      try {
        post({ type: 'log', message: `encoding ${spec.audio.codec} audio bed` });
        const encoded = await encodeAudioTrack(audio, spec.audio.codec, 128_000);
        store.setAudioConfig(encoded.config);
        for (const record of encoded.records) {
          await store.addChunk(record);
        }
        post({ type: 'log', message: `audio: ${encoded.records.length} chunks` });
      } catch (err) {
        // Degrade to silent video rather than failing the whole render.
        post({
          type: 'log',
          message: `audio track failed (${err instanceof Error ? err.message : String(err)}) — continuing with silent video`,
        });
      }
    }

    let writeChain: Promise<void> = Promise.resolve();
    let writeError: Error | null = null;
    let firstChunkSeen = false;

    const flushWrites = async () => {
      await writeChain;
      if (writeError) throw writeError;
    };

    const videoEncoder = new VideoEncoder({
      output: (chunk, metadata) => {
        const data = new ArrayBuffer(chunk.byteLength);
        chunk.copyTo(data);
        if (!firstChunkSeen && metadata?.decoderConfig) {
          firstChunkSeen = true;
          store.setVideoConfig({
            codec: metadata.decoderConfig.codec,
            description: toBuffer(metadata.decoderConfig.description),
          });
        }
        const record = {
          kind: 'video' as const,
          chunkType: chunk.type,
          timestamp: chunk.timestamp,
          duration: chunk.duration ?? Math.round(1e6 / spec.fps),
          data,
        };
        writeChain = writeChain.then(async () => {
          try {
            await store.addChunk(record);
          } catch (err) {
            writeError ??= err instanceof Error ? err : new Error(String(err));
          }
        });
      },
      error: (err) => {
        writeError ??= err;
      },
    });
    encoder = videoEncoder;
    videoEncoder.configure(config);

    const frameDurationUs = Math.round(1e6 / spec.fps);
    const totalFrames = spec.totalFrames;
    let renderMs = 0;
    let encodeMs = 0;
    let checkpointedFrame = resumeFrom;
    let firstFrameMs = 0;
    let lastFrameMs = 0;
    const startTime = performance.now();

    for (let frame = resumeFrom; frame < totalFrames; frame += 1) {
      if (cancelled) break;

      const frameStart = performance.now();

      const renderStart = performance.now();
      // Lip-sync is a function of clip time, not of when rendering happens, so a
      // resumed render reproduces the same mouth shapes as an uninterrupted one.
      if (visemeTrack) {
        const point = visemeAt(visemeTrack, (frame * 1000) / spec.fps);
        engine.setViseme(point ? point.open : 0, point ? point.wide : 0);
      }
      engine.renderFrame(frame);
      renderMs += performance.now() - renderStart;

      const encodeStart = performance.now();
      const videoFrame = new VideoFrame(canvas, {
        timestamp: Math.round((frame * 1e6) / spec.fps),
        duration: frameDurationUs,
      });
      videoEncoder.encode(videoFrame, { keyFrame: frame % spec.keyFrameInterval === 0 });
      videoFrame.close();
      encodeMs += performance.now() - encodeStart;

      lastFrameMs = performance.now() - frameStart;
      if (frame === resumeFrom) firstFrameMs = lastFrameMs;

      // Backpressure: never let the encoder queue grow without bound.
      while (videoEncoder.encodeQueueSize > 6 && !cancelled) {
        await new Promise((resolve) => setTimeout(resolve, 2));
      }
      if (writeError) throw writeError;

      if (frame === resumeFrom) {
        const info = engine.info();
        post({
          type: 'info',
          renderer: info.rendererDescription,
          drawCalls: info.drawCalls,
          triangles: info.triangles,
        });
      }

      const completed = frame + 1;
      if (completed % 2 === 0 || completed === totalFrames) {
        const elapsed = performance.now() - startTime;
        const framesDone = completed - resumeFrom;
        post({
          type: 'progress',
          frame: completed,
          total: totalFrames,
          elapsedMs: elapsed,
          msPerFrame: framesDone > 0 ? elapsed / framesDone : 0,
          encodeQueue: videoEncoder.encodeQueueSize,
          checkpointedFrame,
        });
      }

      // A checkpoint is only meaningful once every encoded chunk is on disk.
      if (completed % spec.checkpointInterval === 0 || completed === totalFrames) {
        await videoEncoder.flush();
        await flushWrites();
        await store.commitJob({ spec, lastCompletedFrame: completed, status: 'running' });
        checkpointedFrame = completed;
        post({ type: 'checkpoint', frame: completed });
      }
    }

    if (cancelled) {
      await videoEncoder.flush().catch(() => undefined);
      await flushWrites().catch(() => undefined);
      videoEncoder.close();
      encoder = null;
      post({ type: 'cancelled', checkpointedFrame });
      return;
    }

    await videoEncoder.flush();
    await flushWrites();
    videoEncoder.close();
    encoder = null;

    const muxStart = performance.now();
    const chunks = await store.loadAll();
    post({ type: 'muxing', chunks: chunks.length });

    const job = await ChunkStore.loadJob(spec.jobId);
    const { buffer, hasAudio } = muxToMp4({
      spec,
      chunks,
      videoConfig: job?.videoDecoderConfig ?? null,
      audioConfig: job?.audioDecoderConfig ?? null,
    });
    const muxMs = performance.now() - muxStart;

    await store.commitJob({ spec, lastCompletedFrame: totalFrames, status: 'done' });

    const blob = new Blob([buffer], { type: 'video/mp4' });
    const totalElapsed = performance.now() - startTime;
    const framesRendered = totalFrames - resumeFrom;

    const result: RenderResult = {
      blob,
      bytes: blob.size,
      width: spec.width,
      height: spec.height,
      fps: spec.fps,
      totalFrames,
      videoCodec: spec.videoCodec,
      audioIncluded: hasAudio,
      audioCodec: hasAudio ? spec.audio?.codec ?? null : null,
      renderMs,
      encodeMs,
      muxMs,
      msPerFrame: framesRendered > 0 ? totalElapsed / framesRendered : 0,
      msPerFrameRenderOnly: framesRendered > 0 ? renderMs / framesRendered : 0,
      resumedFrom: resumeFrom,
      firstFrameMs,
      lastFrameMs,
    };

    post({ type: 'done', result });
  } finally {
    encoder?.close();
    engine.dispose();
  }
}
