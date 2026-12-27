// Wire protocol between the UI thread and the render worker.

import type { Story } from '../stage/types';

/**
 * One narration lip-sync sample, in clip time. Deliberately flat and sorted so
 * the worker can binary-search it per frame without allocating.
 */
export interface VisemeTrackPoint {
  /** Milliseconds from the first frame. Track is sorted ascending by `t`. */
  t: number;
  /** Jaw openness, 0..1. */
  open: number;
  /** Mouth widening, 0..1. */
  wide: number;
}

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
  /**
   * Narration lip-sync track. Absent for a silent render, which is why adding it
   * does not change the behaviour of any existing job.
   */
  visemes?: VisemeTrackPoint[] | null;
  /** Which story to render. Resolved by the worker from the story shelf. */
  storyId?: string;
  /**
   * The story to render, in full. Sent when the story is not on the shelf —
   * a script the user wrote, or one recompiled to a narration track. Plain data,
   * so it survives structured cloning into the worker.
   */
  story?: Story | null;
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
