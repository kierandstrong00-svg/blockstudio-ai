import type { CaptionCue, CaptionWord } from './types';

/**
 * Caption chunking.
 *
 * Burned-in captions in this format are not subtitles: they are typeset on top
 * of the picture, two or three words at a time, with the word being spoken
 * picked out. That pacing is what makes muted video readable — a full sentence
 * on screen at once forces the eye to search, and a one-word-at-a-time reveal
 * forces it to wait.
 *
 * Pure functions, no three.js: the renderer draws what this returns, and the
 * headless verifier checks it without a GPU.
 */

/** Genre convention: never more than three words on screen. */
export const MAX_CHUNK_WORDS = 3;

export interface CaptionChunk {
  /** Words visible together. */
  words: CaptionWord[];
  /** Index into `words` of the word currently being spoken. */
  active: number;
  /** Stable identity for the chunk, so the renderer can skip redundant redraws. */
  key: string;
  /** When this chunk appeared, for the entrance animation. */
  startedAtMs: number;
}

const isPunctuation = (text: string) => /[.!?,;:—]$/.test(text);

/**
 * Timings for a line when there is no narration track yet.
 *
 * Words get time in proportion to length plus a little air, which is a far
 * better approximation than an even split (\"a\" and \"extraordinary\" are not
 * spoken for the same duration). Long words get one extra slot so they do not
 * flash past.
 */
export function estimateWordTimings(text: string, atMs: number, durationMs: number): CaptionWord[] {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const weights = tokens.map((token) => {
    const letters = token.replace(/[^A-Za-z0-9']/g, '').length || 1;
    return Math.max(1, Math.round(letters / 3)) + 1;
  });
  const total = weights.reduce((sum, weight) => sum + weight, 0);

  const words: CaptionWord[] = [];
  let cursor = atMs;
  tokens.forEach((token, index) => {
    const share = (weights[index] / total) * durationMs;
    words.push({ text: token, atMs: Math.round(cursor), durationMs: Math.round(share) });
    cursor += share;
  });
  return words;
}

/**
 * Group words into on-screen chunks. Chunks break at punctuation as well as at
 * the word limit, so a sentence never spills its final clause onto the next
 * line mid-thought.
 */
export function chunkWords(words: CaptionWord[], max = MAX_CHUNK_WORDS): CaptionWord[][] {
  const chunks: CaptionWord[][] = [];
  let current: CaptionWord[] = [];
  for (const word of words) {
    current.push(word);
    if (current.length >= max || isPunctuation(word.text)) {
      chunks.push(current);
      current = [];
    }
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

/**
 * What should be on screen at `timeMs`, or null between cues.
 *
 * The active word is the last one that has started. If the beat runs out of
 * words before the cue ends, the final word stays highlighted rather than the
 * caption going blank — a blank frame mid-sentence reads as a bug.
 */
export function captionChunkAt(cue: CaptionCue, timeMs: number): CaptionChunk | null {
  if (timeMs < cue.atMs || timeMs >= cue.atMs + cue.durationMs) return null;
  const words = cue.words && cue.words.length > 0 ? cue.words : estimateWordTimings(cue.text, cue.atMs, cue.durationMs);
  if (words.length === 0) return null;

  const chunks = chunkWords(words);
  let chunkIndex = 0;
  for (let i = 0; i < chunks.length; i += 1) {
    const first = chunks[i][0];
    const next = chunks[i + 1]?.[0];
    if (timeMs >= first.atMs && (!next || timeMs < next.atMs)) {
      chunkIndex = i;
      break;
    }
    if (timeMs >= first.atMs) chunkIndex = i;
  }

  const chunk = chunks[chunkIndex];
  let active = 0;
  for (let i = 0; i < chunk.length; i += 1) {
    if (chunk[i].atMs <= timeMs) active = i;
  }

  return {
    words: chunk,
    active,
    key: `cue:${cue.atMs}:chunk:${chunkIndex}:word:${active}`,
    startedAtMs: chunk[0].atMs,
  };
}
