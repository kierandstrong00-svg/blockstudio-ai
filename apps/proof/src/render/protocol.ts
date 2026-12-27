// Wire protocol between the UI thread and the render worker.

export interface JobSpec {
  jobId: string;
  width: number;
  height: number;
  fps: number;
  totalFrames: number;
  postFx: boolean;
  bitrate: number;
  /** Frames between forced keyframes. Also the resume granularity. */
  keyFrameInterval: number;
  /** Frames between durability checkpoints. */
  checkpointInterval: number;
  /** Fully-qualified codec string chosen by the capability probe. */
  videoCodec: string;
  /** Mux container: 'mp4' unless the device can only do VP9. */
  container: 'mp4';
  audio: { sampleRate: number; numberOfChannels: number; codec: string | null } | null;
}

export interface AudioPayload {
  sampleRate: number;
  numberOfChannels: number;
  /** Planar float32 PCM, one entry per channel. */
  channels: Float32Array[];
}

export interface RawDecoderConfig {
  codec: string;
  description: ArrayBuffer | null;
  sampleRate?: number;
  numberOfChannels?: number;
}

export type MainToWorker =
  | {
      type: 'start';
      spec: JobSpec;
      audio: AudioPayload | null;
      resumeFrom: number;
      /** Wipe any stored chunks for this job before starting (fresh runs only). */
      reset: boolean;
    }
  | { type: 'cancel' };

export interface RenderResult {
  blob: Blob;
  bytes: number;
  width: number;
  height: number;
  fps: number;
  totalFrames: number;
  videoCodec: string;
  audioIncluded: boolean;
  audioCodec: string | null;
  renderMs: number;
  encodeMs: number;
  muxMs: number;
  msPerFrame: number;
  msPerFrameRenderOnly: number;
  resumedFrom: number;
  firstFrameMs: number;
  lastFrameMs: number;
}

export type WorkerToMain =
  | {
      type: 'progress';
      frame: number;
      total: number;
      elapsedMs: number;
      msPerFrame: number;
      encodeQueue: number;
      checkpointedFrame: number;
    }
  | { type: 'checkpoint'; frame: number }
  | { type: 'info'; renderer: string; drawCalls: number; triangles: number }
  | { type: 'log'; message: string }
  | { type: 'muxing'; chunks: number }
  | { type: 'done'; result: RenderResult }
  | { type: 'cancelled'; checkpointedFrame: number }
  | { type: 'error'; message: string; stage: string };
