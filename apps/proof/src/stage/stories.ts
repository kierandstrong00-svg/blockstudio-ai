import type { Story, StoryScript } from './types';
import { compileStory } from './compile';
import { DEMO_STORY } from './story';

/**
 * The story shelf.
 *
 * Each story is written as narration lines — set, cast, action, mood — and
 * compiled into scenes, shots, cues and captions at build time. Adding a video
 * is adding sentences to this file; nothing in the engine changes.
 *
 * `mood` is the acting channel: it drives brow angle and mouth rest shape, so
 * a line reads as spoken *by someone* rather than by a mannequin. Leaving it
 * out is neutral, never broken.
 *
 * All scripts below are original. The reference short that defined this format
 * is somebody else's work, so its story is not reproduced here: what we take
 * from it is the *structure* (premise, escalation, personal cost, coercion,
 * twist on the last line), which is a technique, not a text.
 */

const CLOCKS: StoryScript = {
  id: 'clocks',
  title: 'The Boy Who Fixed Clocks',
  lines: [
    {
      text: 'In our town, every clock stopped the day the war began.',
      set: 'town',
      cast: ['child'],
      action: 'idle',
      mood: 'sad',
    },
    {
      text: 'I was nine. I found a soldier\u2019s watch in the mud, and I fixed it.',
      set: 'town',
      cast: ['child', 'soldier'],
      action: 'point',
      mood: 'neutral',
    },
    {
      text: 'It ticked. He looked at me like I had done something holy.',
      set: 'town',
      cast: ['child', 'soldier'],
      action: 'talk',
      mood: 'happy',
    },
    {
      text: 'Word spread. A watch became ten. Ten became a hundred.',
      set: 'workshop',
      cast: ['child'],
      action: 'talk',
      mood: 'happy',
    },
    {
      text: 'By winter I had a workshop, and a line outside it every morning.',
      set: 'workshop',
      cast: ['child', 'soldier'],
      action: 'walk',
      crowd: 6,
      mood: 'happy',
    },
    {
      text: 'Soldiers came home to have their father\u2019s watch made new.',
      set: 'workshop',
      cast: ['child', 'soldier'],
      action: 'talk',
      crowd: 4,
      mood: 'sad',
    },
    {
      text: 'I could fix anything with a spring in it. They called me the clock boy.',
      set: 'workshop',
      cast: ['child'],
      action: 'wave',
      mood: 'happy',
    },
    {
      text: 'Then my father\u2019s watch came home without him.',
      set: 'workshop',
      cast: ['child'],
      action: 'look',
      mood: 'tense',
    },
    {
      text: 'The spring was snapped. The glass was cracked. The hands had stopped at ten past four.',
      set: 'workshop',
      cast: ['child'],
      action: 'point',
      mood: 'sad',
    },
    { text: 'I fixed it. It ticked. It kept perfect time.', set: 'workshop', cast: ['child'], action: 'talk', mood: 'neutral' },
    { text: 'For three days I carried it, listening.', set: 'town', cast: ['child'], action: 'walk', mood: 'tense' },
    {
      text: 'Every watch I had repaired had brought a man home.',
      set: 'town',
      cast: ['child'],
      action: 'talk',
      crowd: 8,
      mood: 'tense',
    },
    { text: 'Not his body. His time.', set: 'town', cast: ['child'], action: 'look', mood: 'fearful' },
    {
      text: 'My father\u2019s watch was running, and my father was not.',
      set: 'town',
      cast: ['child'],
      action: 'idle',
      mood: 'sad',
    },
    {
      text: 'I did not break it. I still wind it every morning, at ten past four, and I wait.',
      set: 'workshop',
      cast: ['child'],
      action: 'sit',
      mood: 'sad',
    },
    {
      text: 'Because somewhere out there, my father has ninety years left to live, and he is spending them all in the wrong direction.',
      set: 'town',
      cast: ['child'],
      action: 'idle',
      mood: 'fearful',
    },
  ],
};

const QUIET_ONE: StoryScript = {
  id: 'quiet-one',
  title: 'The Quiet One',
  lines: [
    {
      text: 'Everyone remembered Nia\u2019s name. Nobody remembered mine.',
      set: 'corridor',
      cast: ['maya', 'nia'],
      action: 'idle',
      mood: 'sad',
    },
    {
      text: 'She won everything. I carried her bags.',
      set: 'corridor',
      cast: ['maya', 'nia'],
      action: 'walk',
      mood: 'sad',
    },
    {
      text: 'On the last day of term she asked me to meet her on the roof.',
      set: 'corridor',
      cast: ['maya', 'nia'],
      action: 'walk',
      mood: 'neutral',
    },
    {
      text: 'I thought it was a joke. People like Nia do not meet people like me.',
      set: 'rooftop',
      cast: ['maya'],
      action: 'look',
      mood: 'tense',
    },
    {
      text: 'She was already there, sitting on the wall, not smiling.',
      set: 'rooftop',
      cast: ['maya', 'nia'],
      action: 'idle',
      mood: 'neutral',
    },
    { text: 'She said: I am moving away on Friday.', set: 'rooftop', cast: ['nia', 'maya'], action: 'talk', mood: 'sad' },
    { text: 'I said: everyone moves away.', set: 'rooftop', cast: ['maya', 'nia'], action: 'talk', mood: 'neutral' },
    {
      text: 'She said: no. Everyone else stays. You move away.',
      set: 'rooftop',
      cast: ['nia', 'maya'],
      action: 'talk',
      mood: 'tense',
    },
    { text: 'I did not understand her for a year.', set: 'rooftop', cast: ['maya'], action: 'look', mood: 'sad' },
    {
      text: 'When I got home my mum was crying. The transfer letter had my name on it.',
      set: 'corridor',
      cast: ['maya'],
      action: 'talk',
      mood: 'fearful',
    },
    {
      text: 'Nia had known for three weeks. She had been trying to tell me.',
      set: 'rooftop',
      cast: ['maya', 'nia'],
      action: 'idle',
      mood: 'sad',
    },
    {
      text: 'The last thing she said on that roof was: write to me.',
      set: 'rooftop',
      cast: ['maya', 'nia'],
      action: 'talk',
      mood: 'sad',
    },
    {
      text: 'I didn\u2019t. I have written this, though. It\u2019s eleven years late.',
      set: 'rooftop',
      cast: ['maya'],
      action: 'sit',
      mood: 'sad',
    },
  ],
};

const TWO_MINUTES: StoryScript = {
  id: 'two-minutes',
  title: 'Two Minutes Late',
  lines: [
    {
      text: 'The bell at our school is two minutes fast. Everyone knows.',
      set: 'corridor',
      cast: ['maya', 'theo'],
      action: 'walk',
      mood: 'neutral',
    },
    {
      text: 'Nobody fixes it. Two minutes is the only thing we all agree on.',
      set: 'corridor',
      cast: ['theo', 'maya'],
      action: 'talk',
      mood: 'happy',
    },
    {
      text: 'Theo used it. Two minutes to finish a sentence, two minutes to say sorry.',
      set: 'corridor',
      cast: ['theo'],
      action: 'talk',
      mood: 'sad',
    },
    {
      text: 'He was always the last one through the door. He liked the quiet after the bell.',
      set: 'corridor',
      cast: ['theo'],
      action: 'walk',
      mood: 'neutral',
    },
    {
      text: 'On the fourteenth of March he asked me to meet him on the roof.',
      set: 'rooftop',
      cast: ['theo', 'maya'],
      action: 'idle',
      mood: 'tense',
    },
    {
      text: 'He said: if I am not down by the bell, do not come looking.',
      set: 'rooftop',
      cast: ['theo', 'maya'],
      action: 'talk',
      mood: 'sad',
    },
    {
      text: 'I laughed. Theo was always saying things like that.',
      set: 'rooftop',
      cast: ['maya'],
      action: 'talk',
      mood: 'happy',
    },
    { text: 'The bell went at eight fifty-eight. He was still up there.', set: 'rooftop', cast: ['maya'], action: 'look', mood: 'fearful' },
    {
      text: 'I waited the two minutes. I have never been so sure of anything.',
      set: 'rooftop',
      cast: ['maya'],
      action: 'idle',
      mood: 'tense',
    },
    {
      text: 'At nine he came down. He was crying, and he told me what he had done.',
      set: 'rooftop',
      cast: ['theo', 'maya'],
      action: 'walk',
      mood: 'sad',
    },
    { text: 'The school never fixed that bell. I think they knew.', set: 'corridor', cast: ['maya'], action: 'idle', mood: 'sad' },
    {
      text: 'Two minutes fast. Two minutes of grace, for whoever needs them.',
      set: 'corridor',
      cast: ['maya'],
      action: 'sit',
      mood: 'sad',
    },
  ],
};

export const STORY_SCRIPTS: StoryScript[] = [CLOCKS, QUIET_ONE, TWO_MINUTES];

const compiled: Record<string, Story> = {
  clocks: compileStory(CLOCKS),
  'quiet-one': compileStory(QUIET_ONE),
  'two-minutes': compileStory(TWO_MINUTES),
  showcase: DEMO_STORY,
};

export const STORIES: Record<string, Story> = compiled;

export const STORY_OPTIONS = [
  { id: 'clocks', label: CLOCKS.title, source: 'StoryScript (compiled)' },
  { id: 'quiet-one', label: QUIET_ONE.title, source: 'StoryScript (compiled)' },
  { id: 'two-minutes', label: TWO_MINUTES.title, source: 'StoryScript (compiled)' },
  { id: 'showcase', label: DEMO_STORY.title, source: 'Hand-authored (Stage 1 demo)' },
];

export function getStory(id: string): Story {
  return STORIES[id] ?? DEMO_STORY;
}

/** The authored script behind a story, for narration and for editing. */
export function getScript(id: string): StoryScript | null {
  return STORY_SCRIPTS.find((script) => script.id === id) ?? null;
}
