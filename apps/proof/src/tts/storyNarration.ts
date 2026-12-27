import type { Story, StoryScript } from '../stage/types';
import { compileStory } from '../stage/compile';
import { alignNarrationToStory, type AlignedNarration, type LineNarration, type PcmClip } from '../stage/narration';
import { openNarrationSession, type NarrationResult } from './headtts';

/**
 * Narrating a whole story, line by line.
 *
 * Why not one blob of speech: the picture is cut to the script's beats, and the
 * script's beats are estimates. Speaking the entire script in one call gives a
 * track whose sentences land wherever they land, so within ten seconds the
 * captions and the voice are describing different moments.
 *
 * Instead each line is synthesised separately, the measured duration of every
 * line is fed back into the compiler, and the story is rebuilt around the
 * voice. Then the clips are laid onto one continuous track in beat order.
 */

export interface NarratedStory {
  scriptId: string;
  /** One result per script line, in script order. */
  lineResults: NarrationResult[];
  lineDurationsMs: number[];
  /** Recompiled so each beat is exactly as long as its line takes to speak. */
  story: Story;
  aligned: AlignedNarration;
  modelConnectMs: number;
  synthMs: number;
  totalMs: number;
}

export interface NarrateOptions {
  voice?: string;
  /** Called before each line, with the 0..1 position through the script. */
  onProgress?: (message: string, fraction: number) => void;
}

function toPcm(buffer: AudioBuffer, targetRate = 48_000): PcmClip {
  // The alignment step resamples, so a clip can keep its own rate; this is only
  // to avoid copying frames we will never read.
  void targetRate;
  const channels: Float32Array[] = [];
  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    channels.push(new Float32Array(buffer.getChannelData(channel)));
  }
  return { sampleRate: buffer.sampleRate, channels };
}

export async function narrateScript(script: StoryScript, options: NarrateOptions = {}): Promise<NarratedStory> {
  const { voice, onProgress = () => undefined } = options;
  const started = performance.now();
  const session = await openNarrationSession({
    voice,
    onProgress: (message) => onProgress(message, 0),
  });

  try {
    const lineResults: NarrationResult[] = [];
    const lineDurationsMs: number[] = [];

    for (let index = 0; index < script.lines.length; index += 1) {
      const line = script.lines[index];
      onProgress(`line ${index + 1}/${script.lines.length}`, index / script.lines.length);
      const result = await session.synthesize(line.text);
      lineResults.push(result);
      lineDurationsMs.push(result.durationMs);
    }

    // Rebuild the story so the picture matches the voice rather than the other
    // way round.
    const story = compileStory(script, lineDurationsMs);

    const lines: LineNarration[] = lineResults.map((result, index) => ({
      cueIndex: index,
      clip: toPcm(result.audioBuffer),
      visemes: result.visemeFrames.map((frame) => ({
        timeMs: frame.timeMs,
        open: frame.open,
        wide: frame.wide,
      })),
      words: result.words.map((word) => ({
        word: word.word,
        timeMs: word.timeMs,
        durationMs: word.durationMs,
      })),
    }));

    const aligned = alignNarrationToStory(story, lines);

    return {
      scriptId: script.id,
      lineResults,
      lineDurationsMs,
      story: aligned.story,
      aligned,
      modelConnectMs: lineResults[0]?.modelConnectMs ?? 0,
      synthMs: lineResults.reduce((sum, result) => sum + result.synthMs, 0),
      totalMs: performance.now() - started,
    };
  } finally {
    session.close();
  }
}
