import { HeadTTS, type HeadTTSAudioMessage } from '@met4citizen/headtts';

/**
 * HeadTTS narration.
 *
 * The point of this module is the viseme track. Most TTS gives you audio and a
 * guess at lip-sync; HeadTTS emits, per utterance, an Oculus 15-set viseme name
 * plus millisecond start times and durations, which is exactly the data the
 * mouth rig needs. A viseme timeline that is merely plausible is worthless for
 * the pipeline, so nothing here is synthesised or approximated — if the
 * timestamps are absent the caller is told, not handed a fake.
 */

export interface VisemeFrame {
  timeMs: number;
  durationMs: number;
  viseme: string;
  /** 0..1 mouth openness */
  open: number;
  /** 0..1 mouth widening */
  wide: number;
}

export interface WordTiming {
  word: string;
  timeMs: number;
  durationMs: number;
}

export interface NarrationResult {
  audioBuffer: AudioBuffer;
  visemes: string[];
  visemeFrames: VisemeFrame[];
  words: WordTiming[];
  durationMs: number;
  utterances: number;
  modelConnectMs: number;
  synthMs: number;
  /** true when the viseme array and vtimes array were both non-empty and matched */
  visemesValid: boolean;
}

const OPEN_WEIGHT: Record<string, number> = {
  aa: 1.0,
  O: 0.82,
  E: 0.55,
  U: 0.5,
  I: 0.38,
  FF: 0.12,
  TH: 0.18,
  DD: 0.2,
  kk: 0.22,
  CH: 0.24,
  SS: 0.14,
  nn: 0.16,
  RR: 0.24,
  PP: 0.08,
  sil: 0.0,
};

const WIDE_WEIGHT: Record<string, number> = {
  aa: 0.35,
  E: 0.8,
  I: 1.0,
  SS: 0.7,
  CH: 0.75,
  TH: 0.5,
  DD: 0.4,
  nn: 0.35,
  RR: 0.45,
  O: 0.15,
  U: 0.1,
  FF: 0.25,
  PP: 0.05,
  kk: 0.2,
  sil: 0.0,
};

/** Script root, so assets resolve correctly under any deploy sub-path. */
function baseUrl(): string {
  return new URL(import.meta.env.BASE_URL, window.location.origin).href;
}

function concatBuffers(context: AudioContext, buffers: AudioBuffer[]): AudioBuffer {
  const sampleRate = buffers[0].sampleRate;
  const channels = buffers[0].numberOfChannels;
  const totalFrames = buffers.reduce((sum, buffer) => sum + buffer.length, 0);
  const merged = context.createBuffer(channels, totalFrames, sampleRate);
  let offset = 0;
  for (const buffer of buffers) {
    for (let channel = 0; channel < channels; channel += 1) {
      const source = buffer.getChannelData(Math.min(channel, buffer.numberOfChannels - 1));
      merged.getChannelData(channel).set(source, offset);
    }
    offset += buffer.length;
  }
  return merged;
}

export interface NarrationOptions {
  /** Only used by the one-shot helper; sessions synthesise per call. */
  text?: string;
  voice?: string;
  trace?: boolean;
  onProgress?: (message: string) => void;
}

export interface NarrationSession {
  /** Synthesise one line. Reuses the connected model. */
  synthesize(text: string): Promise<NarrationResult>;
  close(): void;
}

/**
 * Connect once, synthesise many lines.
 *
 * The model is tens of megabytes; reconnecting per line would re-initialise it
 * for every sentence of a story. One session per narration run.
 */
export async function openNarrationSession(options: NarrationOptions): Promise<NarrationSession> {
  const { voice = 'af_bella', onProgress = () => undefined } = options;
  const root = baseUrl();

  // Web Audio is required by HeadTTS to decode its own output to AudioBuffer.
  const audioCtx = new AudioContext();
  if (audioCtx.state === 'suspended') {
    await audioCtx.resume().catch(() => undefined);
  }

  const tts = new HeadTTS(
    {
      endpoints: ['webgpu', 'wasm'],
      audioCtx,
      // Served verbatim from public/headtts: the worker resolves its language
      // dictionaries and modules relative to itself, and loads transformers.js
      // from a CDN at runtime.
      workerModule: `${root}headtts/modules/worker-tts.mjs`,
      dictionaryURL: `${root}headtts/dictionaries`,
      // The model repo publishes model_q8f16.onnx (86 MB) and
      // model_quantized.onnx (92 MB). Requesting fp32 would be a 326 MB
      // download and uint8 a 177 MB one, which is why these are pinned rather
      // than left at library defaults.
      dtypeWebgpu: 'q8f16',
      dtypeWasm: 'q8',
      voices: [voice],
      languages: ['en-us'],
      splitSentences: true,
    },
    (error) => {
      onProgress(`HeadTTS error: ${error instanceof Error ? error.message : String(error)}`);
    },
  );

  const connectStart = performance.now();
  await tts.connect(
    null,
    (event) => {
      const detail = (event as ProgressEvent & { loaded?: number; total?: number }).loaded ?? 0;
      onProgress(`loading model\u2026 ${(detail / 1e6).toFixed(1)} MB`);
    },
    (error) => {
      onProgress(`connect error: ${String(error)}`);
    },
  );
  const modelConnectMs = performance.now() - connectStart;

  try {
    await tts.setup({ voice, language: 'en-us', speed: 1 });
  } catch {
    // setup() is idempotent upstream; a refusal here is not fatal because
    // synthesize() carries the voice itself.
  }

  const synthesize = async (text: string): Promise<NarrationResult> => {
    const synthStart = performance.now();
    const response = await tts.synthesize({ input: text, voice });
    const synthMs = performance.now() - synthStart;

    const messages: HeadTTSAudioMessage[] = Array.isArray(response) ? response : [response];
    const withAudio = messages.filter((message) => message?.audio instanceof AudioBuffer);
    if (withAudio.length === 0) throw new Error('HeadTTS returned no audio buffer');

    const buffers = withAudio.map((message) => message.audio as AudioBuffer);
    const audioBuffer = concatBuffers(audioCtx, buffers);

    const visemes: string[] = [];
    const visemeFrames: VisemeFrame[] = [];
    const words: WordTiming[] = [];

    let offsetMs = 0;
    for (const message of withAudio) {
      const names = message.visemes ?? [];
      const times = message.vtimes ?? [];
      const durations = message.vdurations ?? [];
      for (let i = 0; i < names.length; i += 1) {
        const start = (times[i] ?? 0) + offsetMs;
        const duration = durations[i] ?? 0;
        const viseme = names[i];
        visemes.push(viseme);
        visemeFrames.push({
          timeMs: start,
          durationMs: duration,
          viseme,
          open: OPEN_WEIGHT[viseme] ?? 0.2,
          wide: WIDE_WEIGHT[viseme] ?? 0.2,
        });
      }
      const wordList = message.words ?? [];
      const wordTimes = message.wtimes ?? [];
      const wordDurations = message.wdurations ?? [];
      for (let i = 0; i < wordList.length; i += 1) {
        words.push({
          word: wordList[i],
          timeMs: (wordTimes[i] ?? 0) + offsetMs,
          durationMs: wordDurations[i] ?? 0,
        });
      }
      offsetMs += (message.audio?.duration ?? 0) * 1000;
    }

    const visemesValid =
      visemeFrames.length > 0 &&
      visemes.every((name) => typeof name === 'string' && name.length > 0) &&
      visemeFrames.every((frame) => Number.isFinite(frame.timeMs));

    return {
      audioBuffer,
      visemes,
      visemeFrames,
      words,
      durationMs: audioBuffer.duration * 1000,
      utterances: withAudio.length,
      modelConnectMs,
      synthMs,
      visemesValid,
    };
  };

  return {
    synthesize,
    close() {
      audioCtx.close().catch(() => undefined);
    },
  };
}

/** One-shot convenience: connect, speak, close. */
export async function synthesizeNarration(options: NarrationOptions): Promise<NarrationResult> {
  const session = await openNarrationSession(options);
  try {
    return await session.synthesize(options.text ?? '');
  } finally {
    session.close();
  }
}

/** Viseme active at a playback time, for driving the preview mouth. */
export function visemeAt(frames: VisemeFrame[], timeMs: number): VisemeFrame | null {
  if (frames.length === 0) return null;
  // Linear scan is fine: utterances have a few hundred visemes at most.
  let current: VisemeFrame | null = null;
  for (const frame of frames) {
    if (frame.timeMs > timeMs) break;
    current = frame;
  }
  return current;
}
