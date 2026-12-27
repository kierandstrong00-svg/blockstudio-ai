// Probe worker: proves whether WebGL2 works on an OffscreenCanvas *inside a
// worker*, which is the preferred rendering path. Feature-detecting on the main
// thread is not sufficient — some mobile browsers expose OffscreenCanvas but
// fail to create a GPU context in a worker.

interface ProbeResult {
  offscreenAvailable: boolean;
  webgl2: boolean;
  renderer: string;
  vendor: string;
  maxTextureSize: number;
  error: string | null;
}

const post = (self as unknown as { postMessage: (m: unknown) => void }).postMessage;

function probe(): ProbeResult {
  const result: ProbeResult = {
    offscreenAvailable: false,
    webgl2: false,
    renderer: '',
    vendor: '',
    maxTextureSize: 0,
    error: null,
  };
  try {
    if (typeof OffscreenCanvas === 'undefined') {
      result.error = 'OffscreenCanvas unavailable';
      return result;
    }
    result.offscreenAvailable = true;
    const canvas = new OffscreenCanvas(64, 64);
    const gl = canvas.getContext('webgl2') as WebGL2RenderingContext | null;
    if (!gl) {
      result.error = 'webgl2 context refused in worker';
      return result;
    }
    result.webgl2 = true;
    result.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    result.renderer = dbg
      ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL))
      : 'undisclosed';
    result.vendor = dbg ? String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL)) : 'undisclosed';
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  } catch (err) {
    result.error = err instanceof Error ? err.message : String(err);
  }
  return result;
}

post(probe());
