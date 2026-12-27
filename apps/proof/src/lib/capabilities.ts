// Capability detection. The M1 report must be evidence, not a user-agent guess:
// every codec claim below comes from an actual `isConfigSupported()` probe, and
// the worker/WebGL claim comes from a worker that really creates a context.

export interface CodecProbe {
  label: string;
  codec: string;
  supported: boolean;
  error?: string;
}

export interface WorkerProbe {
  offscreenAvailable: boolean;
  webgl2: boolean;
  renderer: string;
  vendor: string;
  maxTextureSize: number;
  error: string | null;
  /** true when the probe worker itself could not be created */
  workerFailed?: boolean;
}

export interface CapabilityReport {
  timestamp: string;
  userAgent: string;
  platform: string;
  browserGuess: string;
  isSecureContext: boolean;
  crossOriginIsolated: boolean;

  webgl2MainThread: boolean;
  mainThreadRenderer: string;
  worker: WorkerProbe;

  videoCodecs: CodecProbe[];
  audioCodecs: CodecProbe[];
  bestVideoCodec: CodecProbe | null;
  bestAudioCodec: CodecProbe | null;

  videoFrameFromCanvas: boolean;
  webCodecsPresent: boolean;
  mediaRecorderMimeTypes: string[];
  webgpu: { present: boolean; adapterInfo: string };

  wakeLock: boolean;
  webLocks: boolean;
  indexedDb: boolean;
  storage: { quota: number; usage: number; persisted: boolean };

  deviceMemoryGb: number | null;
  hardwareConcurrency: number | null;

  /** plain-language verdict for this browser */
  verdict: 'full' | 'partial' | 'fallback' | 'unsupported';
  verdictDetail: string;
}

const VIDEO_CANDIDATES: Array<{ label: string; codec: string }> = [
  { label: 'H.264 High @ 4.0', codec: 'avc1.640028' },
  { label: 'H.264 Main @ 3.1', codec: 'avc1.4D401F' },
  { label: 'H.264 Baseline @ 3.1', codec: 'avc1.42E01F' },
  { label: 'VP9 profile 0', codec: 'vp09.00.10.08' },
  { label: 'AV1 main', codec: 'av01.0.04M.08' },
  { label: 'HEVC main', codec: 'hvc1.1.6.L93.B0' },
];

const AUDIO_CANDIDATES: Array<{ label: string; codec: string }> = [
  { label: 'AAC-LC', codec: 'mp4a.40.2' },
  { label: 'Opus', codec: 'opus' },
  { label: 'FLAC', codec: 'flac' },
];

const MEDIA_RECORDER_CANDIDATES = [
  'video/mp4;codecs=avc1.42E01E',
  'video/mp4;codecs=avc1.640028',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
];

export const PROBE_WIDTH = 720;
export const PROBE_HEIGHT = 1280;
export const PROBE_FPS = 30;
export const PROBE_BITRATE = 3_000_000;

function guessBrowser(ua: string): string {
  if (/SamsungBrowser\//i.test(ua)) return 'Samsung Internet';
  if (/Firefox\//i.test(ua)) return 'Firefox';
  if (/Edg(A|iOS)?\//i.test(ua)) return 'Edge';
  if (/CriOS|Chrome\//i.test(ua)) return 'Chrome';
  if (/FxiOS/i.test(ua)) return 'Firefox (iOS)';
  if (/Safari\//i.test(ua)) return 'Safari';
  return 'Unknown';
}

async function probeVideoCodecs(): Promise<CodecProbe[]> {
  const VideoEncoderCtor = (globalThis as { VideoEncoder?: typeof VideoEncoder }).VideoEncoder;
  if (!VideoEncoderCtor) {
    return VIDEO_CANDIDATES.map((c) => ({ ...c, supported: false, error: 'VideoEncoder absent' }));
  }
  const out: CodecProbe[] = [];
  for (const candidate of VIDEO_CANDIDATES) {
    try {
      const res = await VideoEncoderCtor.isConfigSupported({
        codec: candidate.codec,
        width: PROBE_WIDTH,
        height: PROBE_HEIGHT,
        bitrate: PROBE_BITRATE,
        framerate: PROBE_FPS,
        // HF `avc` options are only valid for AVC; passing them for VP9 throws
        ...(candidate.codec.startsWith('avc')
          ? { avc: { format: 'avc' as const } }
          : {}),
      });
      out.push({ ...candidate, supported: Boolean(res.supported) });
    } catch (err) {
      out.push({ ...candidate, supported: false, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return out;
}

async function probeAudioCodecs(): Promise<CodecProbe[]> {
  const AudioEncoderCtor = (globalThis as { AudioEncoder?: typeof AudioEncoder }).AudioEncoder;
  if (!AudioEncoderCtor) {
    return AUDIO_CANDIDATES.map((c) => ({ ...c, supported: false, error: 'AudioEncoder absent' }));
  }
  const out: CodecProbe[] = [];
  for (const candidate of AUDIO_CANDIDATES) {
    try {
      const res = await AudioEncoderCtor.isConfigSupported({
        codec: candidate.codec,
        sampleRate: 48000,
        numberOfChannels: 2,
        bitrate: 128_000,
      });
      out.push({ ...candidate, supported: Boolean(res.supported) });
    } catch (err) {
      out.push({ ...candidate, supported: false, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return out;
}

function probeWorker(): Promise<WorkerProbe> {
  return new Promise((resolve) => {
    let settled = false;
    const fallback: WorkerProbe = {
      offscreenAvailable: false,
      webgl2: false,
      renderer: '',
      vendor: '',
      maxTextureSize: 0,
      error: 'probe worker did not respond within 8s',
    };
    const finish = (value: WorkerProbe) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    try {
      const worker = new Worker(new URL('./capabilityWorker.ts', import.meta.url), { type: 'module' });
      const timer = setTimeout(() => {
        worker.terminate();
        finish(fallback);
      }, 8000);
      worker.onmessage = (event: MessageEvent<WorkerProbe>) => {
        clearTimeout(timer);
        worker.terminate();
        finish(event.data);
      };
      worker.onerror = (event) => {
        clearTimeout(timer);
        worker.terminate();
        finish({ ...fallback, error: event.message || 'worker error', workerFailed: true });
      };
    } catch (err) {
      finish({
        ...fallback,
        error: err instanceof Error ? err.message : String(err),
        workerFailed: true,
      });
    }
  });
}

function probeVideoFrameFromCanvas(): boolean {
  try {
    if (typeof VideoFrame === 'undefined') return false;
    const canvas = document.createElement('canvas');
    canvas.width = 16;
    canvas.height = 16;
    const frame = new VideoFrame(canvas, { timestamp: 0 });
    frame.close();
    return true;
  } catch {
    return false;
  }
}

export async function collectCapabilities(): Promise<CapabilityReport> {
  const ua = navigator.userAgent;
  const browserGuess = guessBrowser(ua);

  let webgl2MainThread = false;
  let mainThreadRenderer = '';
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (gl) {
      webgl2MainThread = true;
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      mainThreadRenderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : 'undisclosed';
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {
    webgl2MainThread = false;
  }

  const [worker, videoCodecs, audioCodecs] = await Promise.all([
    probeWorker(),
    probeVideoCodecs(),
    probeAudioCodecs(),
  ]);

  const mediaRecorderMimeTypes: string[] = [];
  if (typeof MediaRecorder !== 'undefined') {
    for (const mime of MEDIA_RECORDER_CANDIDATES) {
      try {
        if (MediaRecorder.isTypeSupported(mime)) mediaRecorderMimeTypes.push(mime);
      } catch {
        /* ignore */
      }
    }
  }

  let webgpu = { present: false, adapterInfo: '' };
  // WebGPU types are not in the DOM lib by default; keep the surface minimal.
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  if (gpu) {
    try {
      const adapter = (await gpu.requestAdapter()) as
        | { info?: { vendor?: string; architecture?: string } }
        | null;
      if (adapter) {
        const info = adapter.info;
        webgpu = {
          present: true,
          adapterInfo: info ? [info.vendor, info.architecture].filter(Boolean).join(' / ') : 'adapter present',
        };
      }
    } catch {
      /* ignore */
    }
  }

  let storage = { quota: 0, usage: 0, persisted: false };
  try {
    const estimate = await navigator.storage?.estimate?.();
    storage.quota = estimate?.quota ?? 0;
    storage.usage = estimate?.usage ?? 0;
    storage.persisted = (await navigator.storage?.persisted?.()) ?? false;
  } catch {
    /* ignore */
  }

  const videoFrameFromCanvas = probeVideoFrameFromCanvas();
  const webCodecsPresent = typeof VideoEncoder !== 'undefined';

  // Prefer AVC (universally playable, hardware encoded) then VP9.
  const avc = videoCodecs.find((c) => c.codec.startsWith('avc1') && c.supported) ?? null;
  const vp9 = videoCodecs.find((c) => c.codec.startsWith('vp09') && c.supported) ?? null;
  const bestVideoCodec = avc ?? vp9 ?? videoCodecs.find((c) => c.supported) ?? null;
  const bestAudioCodec = audioCodecs.find((c) => c.supported) ?? null;

  let verdict: CapabilityReport['verdict'] = 'unsupported';
  let verdictDetail = '';
  if (webCodecsPresent && videoFrameFromCanvas && bestVideoCodec) {
    verdict = avc ? 'full' : 'partial';
    verdictDetail = avc
      ? 'WebCodecs with H.264: frame-exact MP4 export at hardware speed.'
      : 'WebCodecs is present but H.264 encoding is not — export will use a non-MP4 codec.';
  } else if (mediaRecorderMimeTypes.length > 0) {
    verdict = 'fallback';
    verdictDetail =
      'WebCodecs is unavailable or incomplete. Export falls back to MediaRecorder: real-time capture, less frame control, no exact resume.';
  } else {
    verdictDetail = 'Neither WebCodecs nor MediaRecorder is available. This browser cannot export video.';
  }
  if (worker.webgl2) {
    verdictDetail += ' Rendering runs in a worker on OffscreenCanvas.';
  } else if (webgl2MainThread) {
    verdictDetail += ' Worker GPU context refused — rendering falls back to the main thread.';
  } else {
    verdict = 'unsupported';
    verdictDetail += ' No WebGL2 context: this browser cannot render 3D.';
  }

  return {
    timestamp: new Date().toISOString(),
    userAgent: ua,
    platform: navigator.platform,
    browserGuess,
    isSecureContext: window.isSecureContext,
    crossOriginIsolated: window.crossOriginIsolated,
    webgl2MainThread,
    mainThreadRenderer,
    worker,
    videoCodecs,
    audioCodecs,
    bestVideoCodec,
    bestAudioCodec,
    videoFrameFromCanvas,
    webCodecsPresent,
    mediaRecorderMimeTypes,
    webgpu,
    wakeLock: 'wakeLock' in navigator,
    webLocks: 'locks' in navigator,
    indexedDb: typeof indexedDB !== 'undefined',
    storage,
    deviceMemoryGb: (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? null,
    hardwareConcurrency: navigator.hardwareConcurrency ?? null,
    verdict,
    verdictDetail,
  };
}
