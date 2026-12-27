/**
 * Device-side proof that an exported file is a genuine, playable MP4.
 *
 * The existing `verify:mux` test proves the muxer is correct in Node. It cannot
 * prove that *this phone* produced a valid file, which is the actual M1 question.
 * So after muxing we inspect the bytes we just wrote and then ask the browser's
 * own media stack to decode it.
 *
 * Both checks are deliberately independent of the encoder that produced the file:
 * one reads box structure from the Blob, the other hands the Blob to a <video>.
 */

export interface Mp4Box {
  type: string;
  size: number;
  offset: number;
}

export interface Mp4Inspection {
  ok: boolean;
  size: number;
  brands: string[];
  boxes: Mp4Box[];
  hasFtyp: boolean;
  hasMoov: boolean;
  hasMdat: boolean;
  /** Human-readable reason when ok is false. */
  error?: string;
}

interface BoxHeader {
  type: string;
  size: number;
  headerSize: number;
}

async function readBoxHeader(blob: Blob, offset: number): Promise<BoxHeader | null> {
  if (offset + 8 > blob.size) return null;
  const buffer = await blob.slice(offset, offset + 16).arrayBuffer();
  const view = new DataView(buffer);
  let size = view.getUint32(0);
  const type = String.fromCharCode(
    view.getUint8(4),
    view.getUint8(5),
    view.getUint8(6),
    view.getUint8(7),
  );
  let headerSize = 8;
  if (size === 1) {
    if (buffer.byteLength < 16) return null;
    // 64-bit size. Values this large are impossible for an in-browser export,
    // but parse it properly rather than silently mis-walking the file.
    const high = view.getUint32(8);
    const low = view.getUint32(12);
    size = high * 2 ** 32 + low;
    headerSize = 16;
  } else if (size === 0) {
    // Box extends to end of file.
    size = blob.size - offset;
  }
  if (size < headerSize) return null;
  return { type, size, headerSize };
}

/**
 * Walk the top-level boxes. Uses Blob.slice per box, so a 40 MB export is never
 * fully materialised just to be validated.
 */
export async function inspectMp4(blob: Blob): Promise<Mp4Inspection> {
  const boxes: Mp4Box[] = [];
  let offset = 0;
  try {
    while (offset < blob.size) {
      const header = await readBoxHeader(blob, offset);
      if (!header) {
        return {
          ok: false,
          size: blob.size,
          brands: [],
          boxes,
          hasFtyp: boxes.some((b) => b.type === 'ftyp'),
          hasMoov: boxes.some((b) => b.type === 'moov'),
          hasMdat: boxes.some((b) => b.type === 'mdat'),
          error: `unreadable box header at byte ${offset}`,
        };
      }
      boxes.push({ type: header.type, size: header.size, offset });
      if (header.size <= 0) break;
      offset += header.size;
    }

    const hasFtyp = boxes.some((b) => b.type === 'ftyp');
    const hasMoov = boxes.some((b) => b.type === 'moov');
    const hasMdat = boxes.some((b) => b.type === 'mdat');

    // Major brand (4 bytes) then a minor version (4), then compatible brands.
    let brands: string[] = [];
    const ftyp = boxes.find((b) => b.type === 'ftyp');
    if (ftyp && ftyp.size >= 16) {
      const head = new DataView(
        await blob.slice(ftyp.offset + 8, ftyp.offset + Math.min(ftyp.size, 128)).arrayBuffer(),
      );
      const collect = (from: number) => {
        const out: string[] = [];
        for (let i = from; i + 4 <= head.byteLength; i += 4) {
          out.push(
            String.fromCharCode(
              head.getUint8(i),
              head.getUint8(i + 1),
              head.getUint8(i + 2),
              head.getUint8(i + 3),
            ),
          );
        }
        return out;
      };
      brands = collect(0);
    }

    const problems: string[] = [];
    if (!hasFtyp) problems.push('no ftyp box');
    if (!hasMoov) problems.push('no moov box (unplayable without an index)');
    if (!hasMdat) problems.push('no mdat box (no media data)');
    if (offset !== blob.size) problems.push(`box walk ended at ${offset} of ${blob.size} bytes`);

    return {
      ok: problems.length === 0,
      size: blob.size,
      brands,
      boxes,
      hasFtyp,
      hasMoov,
      hasMdat,
      error: problems.length ? problems.join('; ') : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      size: blob.size,
      brands: [],
      boxes,
      hasFtyp: false,
      hasMoov: false,
      hasMdat: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export interface PlaybackProbe {
  ok: boolean;
  durationSec: number | null;
  width: number | null;
  height: number | null;
  /** True once the element accepted a seek, i.e. real decodable media. */
  seekable: boolean;
  error?: string;
}

/**
 * Hand the blob to the browser's media stack. `loadedmetadata` proves the demuxer
 * accepts it; a completed seek proves a frame can actually be decoded.
 */
export async function probePlayback(blob: Blob, timeoutMs = 12000): Promise<PlaybackProbe> {
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.preload = 'metadata';
  video.muted = true;
  video.playsInline = true;
  video.src = url;

  const cleanup = () => {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  };

  try {
    const meta = await new Promise<{ durationSec: number; width: number; height: number }>(
      (resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error(`no metadata after ${timeoutMs} ms`)), timeoutMs);
        video.addEventListener(
          'loadedmetadata',
          () => {
            window.clearTimeout(timer);
            resolve({
              durationSec: video.duration,
              width: video.videoWidth,
              height: video.videoHeight,
            });
          },
          { once: true },
        );
        video.addEventListener(
          'error',
          () => {
            window.clearTimeout(timer);
            const code = video.error?.code ?? 0;
            reject(new Error(`media error ${code}${video.error?.message ? `: ${video.error.message}` : ''}`));
          },
          { once: true },
        );
      },
    );

    let seekable = false;
    if (Number.isFinite(meta.durationSec) && meta.durationSec > 0.2) {
      seekable = await new Promise<boolean>((resolve) => {
        const timer = window.setTimeout(() => resolve(false), timeoutMs);
        video.addEventListener(
          'seeked',
          () => {
            window.clearTimeout(timer);
            resolve(true);
          },
          { once: true },
        );
        try {
          video.currentTime = Math.min(1, meta.durationSec / 2);
        } catch {
          window.clearTimeout(timer);
          resolve(false);
        }
      });
    }

    return { ok: true, ...meta, seekable };
  } catch (err) {
    return {
      ok: false,
      durationSec: null,
      width: null,
      height: null,
      seekable: false,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    cleanup();
  }
}

/**
 * Leave the browser entirely: hand the file to the OS share sheet if the platform
 * supports sharing files. This is how the export gets to a gallery player, which
 * is the only way to answer "does it play outside the browser?".
 */
export function canShareFile(blob: Blob, filename: string): boolean {
  try {
    const file = new File([blob], filename, { type: blob.type || 'video/mp4' });
    return typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

export async function shareFile(blob: Blob, filename: string): Promise<'shared' | 'cancelled' | 'unsupported'> {
  try {
    const file = new File([blob], filename, { type: blob.type || 'video/mp4' });
    if (typeof navigator.canShare !== 'function' || !navigator.canShare({ files: [file] })) {
      return 'unsupported';
    }
    await navigator.share({ files: [file], title: 'BLOCKSTUDIO M1 export' });
    return 'shared';
  } catch (err) {
    // AbortError means the user dismissed the sheet; anything else is a failure.
    if (err instanceof DOMException && err.name === 'AbortError') return 'cancelled';
    return 'unsupported';
  }
}
