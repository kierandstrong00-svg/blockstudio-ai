/**
 * Staged TTS diagnostic.
 *
 * "Narration doesn't work" has at least four distinct causes (see
 * docs/14 §3): a third-party CDN the worker imports at runtime, a WebGPU-first
 * endpoint that may not fall back, a ~90 MB model download, or the synthesis
 * call itself. They fail in the same place from the user's point of view and in
 * completely different places technically.
 *
 * This runs the stages in order and records where it actually stops. It is
 * deliberately independent of the TTS wrapper: it probes the same URLs the
 * worker will use, so a failure here is reproduced without depending on the
 * library's own error handling.
 */

export interface DiagnosticStage {
  name: string;
  ok: boolean;
  detail: string;
  ms: number;
}

export interface DiagnosticReport {
  stages: DiagnosticStage[];
  /** Name of the first failing stage, or null if every stage passed. */
  firstFailure: string | null;
}

const TRANSFORMERS_CDN = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3';
const VOICES_BASE = 'https://huggingface.co/met4citizen/Kokoro-82M-v1.0-ONNX-HeadTTS/resolve/main/voices';
const MODEL_BASE = 'https://huggingface.co/met4citizen/Kokoro-82M-v1.0-ONNX-HeadTTS/resolve/main/onnx';
/** The two weights this app asks for, and their real sizes in the model repo. */
const MODEL_FILES = [
  { dtype: 'q8f16 (webgpu)', file: 'model_q8f16.onnx', mb: 86.1 },
  { dtype: 'q8 (wasm)', file: 'model_quantized.onnx', mb: 92.4 },
];

async function timed(
  name: string,
  run: () => Promise<{ ok: boolean; detail: string }>,
): Promise<DiagnosticStage> {
  const started = performance.now();
  try {
    const { ok, detail } = await run();
    return { name, ok, detail, ms: Math.round(performance.now() - started) };
  } catch (err) {
    return {
      name,
      ok: false,
      detail: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
      ms: Math.round(performance.now() - started),
    };
  }
}

/**
 * Reachability check that distinguishes "network unreachable" from "reachable but
 * CORS-opaque". An opaque response still proves the request left the device,
 * which is all we need for a third-party dependency.
 */
async function reach(url: string, method: 'GET' | 'HEAD' = 'GET'): Promise<{ ok: boolean; detail: string }> {
  try {
    const response = await fetch(url, { method, mode: 'cors', cache: 'no-store' });
    return { ok: response.ok, detail: `${response.status} ${response.statusText}`.trim() };
  } catch (cors) {
    try {
      await fetch(url, { method, mode: 'no-cors', cache: 'no-store' });
      return { ok: true, detail: 'reachable, but CORS-opaque (no readable status)' };
    } catch (network) {
      return {
        ok: false,
        detail: `unreachable: ${network instanceof Error ? network.message : String(network)} (cors attempt: ${cors instanceof Error ? cors.message : String(cors)})`,
      };
    }
  }
}

export async function runTtsDiagnostic(
  workerUrl: string,
  dictionaryUrl: string,
  synthesize: (onProgress: (message: string) => void) => Promise<{
    durationMs: number;
    visemeFrames: number;
    visemesValid: boolean;
  }>,
  onStage: (stage: DiagnosticStage) => void,
): Promise<DiagnosticReport> {
  const stages: DiagnosticStage[] = [];
  const push = (stage: DiagnosticStage) => {
    stages.push(stage);
    onStage(stage);
  };

  // 1. The worker module we serve ourselves.
  push(
    await timed('worker module reachable', async () => {
      const response = await fetch(workerUrl, { cache: 'no-store' });
      const type = response.headers.get('content-type') ?? 'unknown';
      // A module served as text/plain is instant death for a module worker.
      const typeOk = /javascript/i.test(type);
      return {
        ok: response.ok && typeOk,
        detail: `${response.status} · ${type}${typeOk ? '' : ' (WRONG TYPE — module workers need javascript)'}`,
      };
    }),
  );

  // 2. The dictionary HeadTTS resolves pronunciation against.
  push(
    await timed('pronunciation dictionary reachable', async () => {
      const response = await fetch(`${dictionaryUrl}/en-us.txt`, { method: 'HEAD', cache: 'no-store' });
      const length = response.headers.get('content-length');
      return {
        ok: response.ok,
        detail: `${response.status}${length ? ` · ${(Number(length) / 1e6).toFixed(1)} MB` : ''}`,
      };
    }),
  );

  // 3. The CDN the worker imports transformers.js from at runtime.
  push(
    await timed('transformers.js CDN reachable', async () => {
      const result = await reach(`${TRANSFORMERS_CDN}/dist/transformers.min.js`, 'HEAD');
      return result;
    }),
  );

  // 4. WebGPU, which HeadTTS prefers and which may exist-but-fail on Android.
  push(
    await timed('WebGPU adapter', async () => {
      const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
      if (!gpu) return { ok: false, detail: 'navigator.gpu absent — will use the wasm endpoint' };
      const adapter = await gpu.requestAdapter();
      if (!adapter) return { ok: false, detail: 'requestAdapter() returned null — wasm endpoint required' };
      return { ok: true, detail: 'adapter acquired' };
    }),
  );

  // 5. The voice + model host.
  push(
    await timed('voice host reachable', async () => {
      const result = await reach(`${VOICES_BASE}/af_bella.bin`, 'HEAD');
      return result;
    }),
  );

  // 6. The weights themselves. Asking for a dtype the repo does not publish is
  // a 404 that looks exactly like "narration is broken".
  for (const model of MODEL_FILES) {
    push(
      await timed(`model weights ${model.dtype}`, async () => {
        const result = await reach(`${MODEL_BASE}/${model.file}`, 'HEAD');
        return { ok: result.ok, detail: `${result.detail} · expected ${model.mb} MB` };
      }),
    );
  }

  // 7. The real thing: synthesise a short sentence through the actual wrapper.
  push(
    await timed('synthesise a sentence', async () => {
      let last = '';
      const result = await synthesize((message) => {
        last = message;
      });
      return {
        ok: result.visemesValid,
        detail: `${Math.round(result.durationMs)} ms audio · ${result.visemeFrames} visemes · timestamps ${
          result.visemesValid ? 'valid' : 'INVALID'
        }${last ? ` · last status: ${last}` : ''}`,
      };
    }),
  );

  return {
    stages,
    firstFailure: stages.find((stage) => !stage.ok)?.name ?? null,
  };
}
