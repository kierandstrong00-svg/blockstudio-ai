import { ArrayBufferTarget, Muxer } from 'mp4-muxer';

/**
 * MP4 muxing, kept free of worker and DOM dependencies so it can be verified
 * outside a browser. Everything it needs is plain data: already-encoded chunks
 * plus the codec description captured from the encoder's first output.
 */

export interface MuxChunk {
  kind: 'video' | 'audio';
  chunkType: 'key' | 'delta';
  timestamp: number;
  duration: number;
  data: ArrayBuffer;
}

export interface MuxDecoderConfig {
  codec: string;
  description: ArrayBuffer | null;
  sampleRate?: number;
  numberOfChannels?: number;
}

export interface MuxSpec {
  width: number;
  height: number;
  fps: number;
  videoCodec: string;
  audio: { sampleRate: number; numberOfChannels: number } | null;
}

export interface MuxInput {
  spec: MuxSpec;
  chunks: MuxChunk[];
  videoConfig: MuxDecoderConfig | null;
  audioConfig: MuxDecoderConfig | null;
}

export interface MuxOutput {
  buffer: ArrayBuffer;
  hasAudio: boolean;
  videoChunks: number;
  audioChunks: number;
}

/**
 * Interleaves both tracks by timestamp and rebuilds the file. The two passes are
 * encoded separately, so without this the file would be all video followed by
 * all audio — legal, but hostile to seeking and to some players.
 */
export function muxToMp4(input: MuxInput): MuxOutput {
  const { spec, chunks, videoConfig, audioConfig } = input;

  const video = chunks.filter((chunk) => chunk.kind === 'video');
  const storedAudio = chunks.filter((chunk) => chunk.kind === 'audio');
  if (video.length === 0) throw new Error('no video chunks to mux');

  // An audio track is only declared when audio chunks actually exist, so a
  // failed encode degrades to a silent file rather than an unplayable one.
  // Stored audio chunks are dropped entirely in that case — adding a chunk to a
  // track that was never declared throws, which would otherwise fail the whole
  // render at the very last step.
  const hasAudio = storedAudio.length > 0 && spec.audio !== null;
  const audio = hasAudio ? storedAudio : [];

  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: {
      codec: spec.videoCodec.startsWith('avc') ? 'avc' : 'vp9',
      width: spec.width,
      height: spec.height,
      frameRate: spec.fps,
    },
    audio:
      hasAudio && spec.audio
        ? {
            codec: 'aac',
            numberOfChannels: audioConfig?.numberOfChannels ?? spec.audio.numberOfChannels,
            sampleRate: audioConfig?.sampleRate ?? spec.audio.sampleRate,
          }
        : undefined,
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset',
  });

  let vi = 0;
  let ai = 0;
  let firstVideo = true;
  let firstAudio = true;

  while (vi < video.length || ai < audio.length) {
    const takeVideo =
      ai >= audio.length || (vi < video.length && video[vi].timestamp <= audio[ai].timestamp);

    if (takeVideo) {
      const chunk = video[vi++];
      let meta: EncodedVideoChunkMetadata | undefined;
      if (firstVideo && videoConfig?.description) {
        meta = {
          decoderConfig: {
            codec: videoConfig.codec,
            codedWidth: spec.width,
            codedHeight: spec.height,
            description: new Uint8Array(videoConfig.description),
          },
        };
      }
      firstVideo = false;
      muxer.addVideoChunkRaw(
        new Uint8Array(chunk.data),
        chunk.chunkType,
        chunk.timestamp,
        chunk.duration,
        meta,
      );
    } else {
      const chunk = audio[ai++];
      let meta: EncodedAudioChunkMetadata | undefined;
      if (firstAudio && audioConfig?.description) {
        meta = {
          decoderConfig: {
            codec: audioConfig.codec,
            sampleRate: audioConfig.sampleRate ?? spec.audio?.sampleRate ?? 48000,
            numberOfChannels: audioConfig.numberOfChannels ?? spec.audio?.numberOfChannels ?? 2,
            description: new Uint8Array(audioConfig.description),
          },
        };
      }
      firstAudio = false;
      muxer.addAudioChunkRaw(
        new Uint8Array(chunk.data),
        chunk.chunkType,
        chunk.timestamp,
        chunk.duration,
        meta,
      );
    }
  }

  muxer.finalize();
  const buffer = (muxer.target as ArrayBufferTarget).buffer;
  if (!buffer) throw new Error('muxer produced no buffer');

  return { buffer, hasAudio, videoChunks: video.length, audioChunks: audio.length };
}
