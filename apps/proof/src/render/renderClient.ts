import { ChunkStore, type JobRecord } from './chunkStore';
import type { AudioPayload, JobSpec, MainToWorker, RenderResult, WorkerToMain } from './protocol';

export interface RenderHandlers {
  onProgress?: (info: { frame: number; total: number; elapsedMs: number; msPerFrame: number; encodeQueue: number; checkpointedFrame: number }) => void;
  onCheckpoint?: (frame: number) => void;
  onInfo?: (info: { renderer: string; drawCalls: number; triangles: number }) => void;
  onMuxing?: (chunks: number) => void;
  onLog?: (message: string) => void;
}

/**
 * Main-thread handle on the render worker.
 *
 * `kill()` deliberately terminates the worker without telling it anything —
 * that is the interruption test, not a clean cancel. Because every chunk is
 * already in IndexedDB and the last committed checkpoint is recorded, a fresh
 * worker can pick up from the exact frame that was durable.
 */
export class RenderClient {
  private worker: Worker | null = null;

  private handlers: RenderHandlers = {};

  private settled = false;

  private spawn(): Worker {
    const worker = new Worker(new URL('./renderWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<WorkerToMain>) => this.handle(event.data);
    worker.onerror = (event) => {
      this.handlers.onLog?.(`worker error: ${event.message}`);
    };
    return worker;
  }

  private handle(message: WorkerToMain): void {
    switch (message.type) {
      case 'progress':
        this.handlers.onProgress?.(message);
        break;
      case 'checkpoint':
        this.handlers.onCheckpoint?.(message.frame);
        break;
      case 'info':
        this.handlers.onInfo?.(message);
        break;
      case 'muxing':
        this.handlers.onMuxing?.(message.chunks);
        break;
      case 'log':
        this.handlers.onLog?.(message.message);
        break;
      default:
        break;
    }
  }

  start(
    spec: JobSpec,
    options: { audio: AudioPayload | null; resumeFrom: number; reset: boolean; handlers?: RenderHandlers },
  ): Promise<RenderResult> {
    this.handlers = options.handlers ?? {};
    this.settled = false;
    this.worker?.terminate();
    const worker = this.spawn();
    this.worker = worker;

    return new Promise<RenderResult>((resolve, reject) => {
      worker.onmessage = (event: MessageEvent<WorkerToMain>) => {
        const message = event.data;
        if (message.type === 'done') {
          if (this.settled) return;
          this.settled = true;
          resolve(message.result);
          return;
        }
        if (message.type === 'error') {
          if (this.settled) return;
          this.settled = true;
          reject(new Error(`${message.stage}: ${message.message}`));
          return;
        }
        if (message.type === 'cancelled') {
          if (this.settled) return;
          this.settled = true;
          reject(new CancelledError(message.checkpointedFrame));
          return;
        }
        this.handle(message);
      };

      const payload: MainToWorker = {
        type: 'start',
        spec,
        audio: options.audio,
        resumeFrom: options.resumeFrom,
        reset: options.reset,
      };
      const transfer: Transferable[] = [];
      if (options.audio) {
        for (const channel of options.audio.channels) {
          transfer.push(channel.buffer as ArrayBuffer);
        }
      }
      worker.postMessage(payload, transfer);
    });
  }

  cancel(): void {
    this.worker?.postMessage({ type: 'cancel' } satisfies MainToWorker);
  }

  /** Hard interruption: the worker dies mid-frame with no cleanup. */
  kill(): void {
    this.settled = true;
    this.worker?.terminate();
    this.worker = null;
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
  }
}

export class CancelledError extends Error {
  constructor(readonly checkpointedFrame: number) {
    super('render cancelled');
    this.name = 'CancelledError';
  }
}

export async function readResumeState(jobId: string): Promise<JobRecord | undefined> {
  return ChunkStore.loadJob(jobId);
}
