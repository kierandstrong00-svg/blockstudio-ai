import type { CaptionCue, Story } from './types';

/**
 * Placing synthesised speech onto the story timeline.
 *
 * The naive approach — speak the whole script as one blob and let the video be
 * as long as the audio — produces captions and visual beats that drift out of
 * sync within a few sentences, because the compiler's estimates and the
 * voice's actual pace are different things.
 *
 * So the flow is inverted: each line is synthesised on its own, the *measured*
 * durations are fed back into `compileStory`, and the story is rebuilt so its
 * beats are the speech. This module then lays those clips onto one continuous
 * track and shifts the viseme and word tracks into story time. After it runs,
 * "the caption at 12.4 s" and "the word being spoken at 12.4 s" are the same
 * instant by construction.
 *
 * Deliberately free of Web Audio: plain Float32 planes in, plain Float32 planes
 * out, so it can be verified in Node.
 */

export interface PcmClip {
  sampleRate: number;
  /** Planar float32, one entry per channel. */
  channels: Float32Array[];
}

export interface TimedViseme {
  timeMs: number;
  open: number;
  wide: number;
}

export interface TimedWord {
  word: string;
  timeMs: number;
  durationMs: number;
}

export interface LineNarration {
  /** Index into `story.captions`. */
  cueIndex: number;
  clip: PcmClip;
  visemes: TimedViseme[];
  words: TimedWord[];
}

export interface AlignedNarration {
  /** The story with real word timings written into its captions. */
  story: Story;
  audio: PcmClip;
  /** Absolute story time, sorted ascending. */
  visemes: TimedViseme[];
  /** Total speech inside the story, in milliseconds. */
  voicedMs: number;
  /** Lines that could not be placed inside their beat. */
  overflowLines: number;
  lines: number;
}

const targetChannels = (clips: PcmClip[]) => Math.max(1, ...clips.map((clip) => clip.channels.length));

/** Linear resample of one channel to a new rate. Cheap, and adequate for speech. */
function resample(channel: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return channel;
  const ratio = from / to;
  const length = Math.max(1, Math.round(channel.length / ratio));
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    const position = i * ratio;
    const index = Math.floor(position);
    const next = Math.min(index + 1, channel.length - 1);
    const t = position - index;
    out[i] = channel[index] * (1 - t) + channel[next] * t;
  }
  return out;
}

/**
 * Lay every line onto one track at its beat start, in story time.
 *
 * Speech that overruns its beat is *not* truncated — cutting a word in half is
 * worse than a small overlap — but it is counted, because an overrun means the
 * compiler and the voice disagree and the caller should know.
 */
export function alignNarrationToStory(
  story: Story,
  lines: LineNarration[],
  targetSampleRate = 48_000,
): AlignedNarration {
  const ordered = [...lines].sort((a, b) => a.cueIndex - b.cueIndex);
  const channels = targetChannels(ordered.map((line) => line.clip));
  const totalFrames = Math.max(1, Math.round((story.durationMs / 1000) * targetSampleRate));
  const planes: Float32Array[] = [];
  for (let channel = 0; channel < channels; channel += 1) planes.push(new Float32Array(totalFrames));

  const visemes: TimedViseme[] = [];
  const captions: CaptionCue[] = story.captions.map((cue) => ({ ...cue }));
  let voicedMs = 0;
  let overflowLines = 0;

  for (const line of ordered) {
    const cue = story.captions[line.cueIndex];
    if (!cue) continue;
    const startMs = cue.atMs;
    const startFrame = Math.round((startMs / 1000) * targetSampleRate);

    for (let channel = 0; channel < channels; channel += 1) {
      const source = line.clip.channels[Math.min(channel, line.clip.channels.length - 1)];
      const samples = resample(source, line.clip.sampleRate, targetSampleRate);
      const plane = planes[channel];
      // Clip at the end of the story rather than growing the buffer: the video
      // is already this long, and audio past the last frame is unplayable.
      const count = Math.min(samples.length, totalFrames - startFrame);
      if (count > 0) plane.set(samples.subarray(0, count), startFrame);
    }

    const clipMs = (line.clip.channels[0]?.length ?? 0) / (line.clip.sampleRate / 1000);
    voicedMs += clipMs;
    if (startMs + clipMs > cue.atMs + cue.durationMs + 40) overflowLines += 1;

    for (const viseme of line.visemes) {
      visemes.push({ timeMs: startMs + viseme.timeMs, open: viseme.open, wide: viseme.wide });
    }

    // Real word timings replace the compiler's estimates for this line.
    if (line.words.length > 0) {
      captions[line.cueIndex] = {
        ...captions[line.cueIndex],
        words: line.words.map((word) => ({
          text: word.word,
          atMs: Math.round(startMs + word.timeMs),
          durationMs: Math.max(1, Math.round(word.durationMs)),
        })),
      };
    }
  }

  visemes.sort((a, b) => a.timeMs - b.timeMs);

  return {
    story: { ...story, captions },
    audio: { sampleRate: targetSampleRate, channels: planes },
    visemes,
    voicedMs,
    overflowLines,
    lines: ordered.length,
  };
}
