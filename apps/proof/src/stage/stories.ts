import type { Story, StoryScript } from './types';
import { compileStory } from './compile';
import { DEMO_STORY } from './story';

/**
 * The story shelf.
 *
 * Each story is written as narration lines — set, cast, action — and compiled
 * into scenes, shots, cues and captions at build time. Adding a video is adding
 * sentences to this file; nothing in the engine changes.
 *
 * Both scripts below are original. The reference short that defined this format
 * is somebody else's work, so its story is not reproduced here: what we take
 * from it is the *structure* (premise, escalation, personal cost, coercion,
 * twist on the last line), which is a technique, not a text.
 */

const CLOCKS: StoryScript = {
  id: 'clocks',
  title: 'The Boy Who Fixed Clocks',
  lines: [
    { text: 'In our town, every clock stopped the day the war began.', set: 'town', cast: ['child'], action: 'idle' },
    {
      text: 'I was nine. I found a soldier\u2019s watch in the mud, and I fixed it.',
      set: 'town',
      cast: ['child', 'soldier'],
      action: 'point',
    },
    {
      text: 'It ticked. He looked at me like I had done something holy.',
      set: 'town',
      cast: ['child', 'soldier'],
      action: 'talk',
    },
    { text: 'Word spread. A watch became ten. Ten became a hundred.', set: 'workshop', cast: ['child'], action: 'talk' },
    {
      text: 'By winter I had a workshop, and a line outside it every morning.',
      set: 'workshop',
      cast: ['child', 'soldier'],
      action: 'walk',
      crowd: 6,
    },
    {
      text: 'Soldiers came home to have their father\u2019s watch made new.',
      set: 'workshop',
      cast: ['child', 'soldier'],
      action: 'talk',
      crowd: 4,
    },
    {
      text: 'I could fix anything with a spring in it. They called me the clock boy.',
      set: 'workshop',
      cast: ['child'],
      action: 'wave',
    },
    { text: 'Then my father\u2019s watch came home without him.', set: 'workshop', cast: ['child'], action: 'look' },
    {
      text: 'The spring was snapped. The glass was cracked. The hands had stopped at ten past four.',
      set: 'workshop',
      cast: ['child'],
      action: 'point',
    },
    { text: 'I fixed it. It ticked. It kept perfect time.', set: 'workshop', cast: ['child'], action: 'talk' },
    { text: 'For three days I carried it, listening.', set: 'town', cast: ['child'], action: 'walk' },
    {
      text: 'Every watch I had repaired had brought a man home.',
      set: 'town',
      cast: ['child'],
      action: 'talk',
      crowd: 8,
    },
    { text: 'Not his body. His time.', set: 'town', cast: ['child'], action: 'look' },
    { text: 'My father\u2019s watch was running, and my father was not.', set: 'town', cast: ['child'], action: 'idle' },
    {
      text: 'I did not break it. I still wind it every morning, at ten past four, and I wait.',
      set: 'workshop',
      cast: ['child'],
      action: 'sit',
    },
    {
      text: 'Because somewhere out there, my father has ninety years left to live, and he is spending them all in the wrong direction.',
      set: 'town',
      cast: ['child'],
      action: 'idle',
    },
  ],
};

const QUIET_ONE: StoryScript = {
  id: 'quiet-one',
  title: 'The Quiet One',
  lines: [
    { text: 'Everyone remembered Nia\u2019s name. Nobody remembered mine.', set: 'corridor', cast: ['maya', 'nia'], action: 'idle' },
    { text: 'She won everything. I carried her bags.', set: 'corridor', cast: ['maya', 'nia'], action: 'walk' },
    {
      text: 'On the last day of term she asked me to meet her on the roof.',
      set: 'corridor',
      cast: ['maya', 'nia'],
      action: 'walk',
    },
    {
      text: 'I thought it was a joke. People like Nia do not meet people like me.',
      set: 'rooftop',
      cast: ['maya'],
      action: 'look',
    },
    {
      text: 'She was already there, sitting on the wall, not smiling.',
      set: 'rooftop',
      cast: ['maya', 'nia'],
      action: 'idle',
    },
    { text: 'She said: I am moving away on Friday.', set: 'rooftop', cast: ['nia', 'maya'], action: 'talk' },
    { text: 'I said: everyone moves away.', set: 'rooftop', cast: ['maya', 'nia'], action: 'talk' },
    { text: 'She said: no. Everyone else stays. You move away.', set: 'rooftop', cast: ['nia', 'maya'], action: 'talk' },
    { text: 'I did not understand her for a year.', set: 'rooftop', cast: ['maya'], action: 'look' },
    {
      text: 'When I got home my mum was crying. The transfer letter had my name on it.',
      set: 'corridor',
      cast: ['maya'],
      action: 'talk',
    },
    {
      text: 'Nia had known for three weeks. She had been trying to tell me.',
      set: 'rooftop',
      cast: ['maya', 'nia'],
      action: 'idle',
    },
    { text: 'The last thing she said on that roof was: write to me.', set: 'rooftop', cast: ['maya', 'nia'], action: 'talk' },
    { text: 'I didn\u2019t. I have written this, though. It\u2019s eleven years late.', set: 'rooftop', cast: ['maya'], action: 'sit' },
  ],
};

export const STORY_SCRIPTS: StoryScript[] = [CLOCKS, QUIET_ONE];

const compiled: Record<string, Story> = {
  clocks: compileStory(CLOCKS),
  'quiet-one': compileStory(QUIET_ONE),
  showcase: DEMO_STORY,
};

export const STORIES: Record<string, Story> = compiled;

export const STORY_OPTIONS = [
  { id: 'clocks', label: CLOCKS.title, source: 'StoryScript (compiled)' },
  { id: 'quiet-one', label: QUIET_ONE.title, source: 'StoryScript (compiled)' },
  { id: 'showcase', label: DEMO_STORY.title, source: 'Hand-authored (Stage 1 demo)' },
];

export function getStory(id: string): Story {
  return STORIES[id] ?? DEMO_STORY;
}
