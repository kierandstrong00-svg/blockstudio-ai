import { useCallback, useEffect, useMemo, useState } from 'react';
import { CHARACTER_IDS, SET_IDS } from '../stage/catalog';
import { CLIPS } from '../stage/clips';
import { compileStory } from '../stage/compile';
import { validateStory } from '../stage/director';
import { STORY_OPTIONS } from '../stage/stories';
import type { Mood, ScriptLine, SetId, Story, StoryScript } from '../stage/types';

/**
 * The studio: pick a story, or write one.
 *
 * This is the part that makes the product a studio rather than a demo. A story
 * is a list of narration lines with a place, a cast and an expression, and the
 * compiler turns that into scenes, shots and captions. So the editor is a list
 * of lines and nothing else — no timeline, no keyframes, no menus to learn.
 */

const MOODS: Mood[] = ['neutral', 'happy', 'sad', 'tense', 'angry', 'fearful'];
const ACTIONS = Object.keys(CLIPS);
const SET_LABELS: Record<SetId, string> = {
  corridor: 'School corridor',
  rooftop: 'Rooftop',
  town: 'Town square',
  workshop: 'Clock workshop',
};
const STORAGE_KEY = 'blockstudio:script:v1';

const newLine = (set: SetId, cast: string[]): ScriptLine => ({
  text: '',
  set,
  cast: cast.length > 0 ? cast : ['maya'],
  action: 'talk',
  mood: 'neutral',
});

function loadScript(): StoryScript | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoryScript;
    if (!parsed || !Array.isArray(parsed.lines) || parsed.lines.length === 0) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function StoryStudio({
  storyId,
  activeStory,
  onSelectStory,
  onCompile,
  disabled = false,
}: {
  storyId: string;
  activeStory: Story;
  onSelectStory: (id: string) => void;
  onCompile: (story: Story | null, script: StoryScript | null) => void;
  disabled?: boolean;
}) {
  const [script, setScript] = useState<StoryScript | null>(() => loadScript());
  const [open, setOpen] = useState(false);

  const compiled = useMemo(() => (script && script.lines.length > 0 ? compileStory(script) : null), [script]);
  const problems = useMemo(() => (compiled ? validateStory(compiled).problems : []), [compiled]);

  // Hand the compiled story up, debounced: the preview engine is torn down and
  // rebuilt when the story identity changes, so recompiling on every keystroke
  // would flicker the picture while typing.
  useEffect(() => {
    if (!script) return undefined;
    const timer = setTimeout(() => {
      const story = script.lines.length > 0 ? compileStory(script) : null;
      if (story && validateStory(story).ok) onCompile(story, script);
    }, 250);
    return () => clearTimeout(timer);
  }, [script, onCompile]);

  useEffect(() => {
    if (!script) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(script));
    } catch {
      /* private mode or full quota — the script still works this session */
    }
  }, [script]);

  const update = useCallback((index: number, patch: Partial<ScriptLine>) => {
    setScript((previous) => {
      if (!previous) return previous;
      const lines = previous.lines.map((line, i) => (i === index ? { ...line, ...patch } : line));
      return { ...previous, lines };
    });
  }, []);

  const addLine = useCallback(() => {
    setScript((previous) => {
      const base = previous ?? { id: 'my-story', title: 'Untitled', lines: [] };
      const last = base.lines[base.lines.length - 1];
      const lines = [...base.lines, newLine(last?.set ?? 'corridor', last?.cast ?? ['maya'])];
      return { ...base, lines };
    });
  }, []);

  const removeLine = useCallback((index: number) => {
    setScript((previous) => {
      if (!previous) return previous;
      const lines = previous.lines.filter((_, i) => i !== index);
      if (lines.length === 0) {
        onCompile(null, null);
        return null;
      }
      return { ...previous, lines };
    });
  }, [onCompile]);

  const move = useCallback((index: number, delta: number) => {
    setScript((previous) => {
      if (!previous) return previous;
      const target = index + delta;
      if (target < 0 || target >= previous.lines.length) return previous;
      const lines = [...previous.lines];
      const [item] = lines.splice(index, 1);
      lines.splice(target, 0, item);
      return { ...previous, lines };
    });
  }, []);

  const wordCount = script?.lines.reduce((sum, line) => sum + line.text.trim().split(/\s+/).filter(Boolean).length, 0) ?? 0;

  return (
    <>
      <section className="card">
        <h2>
          Stories
          <span className="badge">{STORY_OPTIONS.length} written</span>
        </h2>
        <div className="shelf">
          {STORY_OPTIONS.map((option) => {
            const selected = option.id === storyId;
            return (
              <button
                key={option.id}
                className={`shelf-card ${selected ? 'selected' : ''}`}
                onClick={() => onSelectStory(option.id)}
                disabled={disabled}
              >
                <span className="shelf-title">{option.label}</span>
                <span className="shelf-meta">{option.source}</span>
              </button>
            );
          })}
          {script && (
            <button
              className={`shelf-card ${storyId === 'custom' ? 'selected' : ''}`}
              onClick={() => onSelectStory('custom')}
              disabled={disabled}
            >
              <span className="shelf-title">{script.title || 'My story'}</span>
              <span className="shelf-meta">
                yours · {script.lines.length} lines · {wordCount} words
              </span>
            </button>
          )}
        </div>
        {activeStory && (
          <p className="note">
            {activeStory.title} · {(activeStory.durationMs / 1000).toFixed(1)} s ·{' '}
            {activeStory.scenes.reduce((total, scene) => total + scene.shots.length, 0)} shots ·{' '}
            {activeStory.captions.length} captions
          </p>
        )}
      </section>

      <section className="card">
        <h2>
          Write a story
          <span className={`badge ${problems.length ? 'warn' : compiled ? 'good' : ''}`}>
            {compiled ? `${(compiled.durationMs / 1000).toFixed(0)} s` : 'empty'}
          </span>
        </h2>
        <p className="sub">
          One line of narration per beat. The compiler decides the shots, the cameras and where everyone stands.
        </p>

        {!open && (
          <button
            className="primary"
            style={{ width: '100%' }}
            onClick={() => {
              setOpen(true);
              if (!script) {
                const starter: StoryScript = {
                  id: 'my-story',
                  title: 'My story',
                  lines: [
                    { text: 'It started the day the lights went out.', set: 'corridor', cast: ['maya'], action: 'walk', mood: 'neutral' },
                    { text: 'Nobody said a word. Not one.', set: 'corridor', cast: ['maya', 'theo'], action: 'talk', mood: 'tense' },
                  ],
                };
                setScript(starter);
              }
            }}
            disabled={disabled}
          >
            {script ? 'Edit my story' : 'Write my own story'}
          </button>
        )}

        {open && script && (
          <>
            <div className="field">
              <span className="k">Title</span>
              <span className="v">
                <input
                  type="text"
                  value={script.title}
                  onChange={(event) => setScript({ ...script, title: event.target.value })}
                  disabled={disabled}
                />
              </span>
            </div>

            {script.lines.map((line, index) => (
              <div key={index} className="line-editor">
                <div className="line-head">
                  <span className="line-number">{index + 1}</span>
                  <button onClick={() => move(index, -1)} disabled={disabled || index === 0} aria-label="move up">
                    ↑
                  </button>
                  <button
                    onClick={() => move(index, 1)}
                    disabled={disabled || index === script.lines.length - 1}
                    aria-label="move down"
                  >
                    ↓
                  </button>
                  <button className="danger" onClick={() => removeLine(index)} disabled={disabled} aria-label="delete">
                    ×
                  </button>
                </div>
                <textarea
                  value={line.text}
                  placeholder="What the narrator says over this beat…"
                  onChange={(event) => update(index, { text: event.target.value })}
                  disabled={disabled}
                  rows={2}
                />
                <div className="line-options">
                  <label>
                    <span>Place</span>
                    <select
                      value={line.set}
                      onChange={(event) => update(index, { set: event.target.value as SetId })}
                      disabled={disabled}
                    >
                      {SET_IDS.map((id) => (
                        <option key={id} value={id}>
                          {SET_LABELS[id]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>Action</span>
                    <select
                      value={line.action ?? 'talk'}
                      onChange={(event) => update(index, { action: event.target.value })}
                      disabled={disabled}
                    >
                      {ACTIONS.map((id) => (
                        <option key={id} value={id}>
                          {CLIPS[id].name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>Mood</span>
                    <select
                      value={line.mood ?? 'neutral'}
                      onChange={(event) => update(index, { mood: event.target.value as Mood })}
                      disabled={disabled}
                    >
                      {MOODS.map((mood) => (
                        <option key={mood} value={mood}>
                          {mood}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>Crowd</span>
                    <input
                      type="number"
                      min={0}
                      max={48}
                      value={line.crowd ?? 0}
                      onChange={(event) => update(index, { crowd: Math.max(0, Math.min(48, Number(event.target.value) || 0)) })}
                      disabled={disabled}
                    />
                  </label>
                </div>
                <div className="chips">
                  {CHARACTER_IDS.map((id) => {
                    const on = line.cast.includes(id);
                    return (
                      <button
                        key={id}
                        className={`chip ${on ? 'on' : ''}`}
                        onClick={() => {
                          const cast = on ? line.cast.filter((entry) => entry !== id) : [...line.cast, id];
                          update(index, { cast: cast.length > 0 ? cast : [id] });
                        }}
                        disabled={disabled}
                      >
                        {id}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}

            <div className="row" style={{ marginTop: 10 }}>
              <button className="primary" onClick={addLine} disabled={disabled}>
                + Line
              </button>
              <button onClick={() => setOpen(false)} disabled={disabled}>
                Done
              </button>
            </div>

            {problems.length > 0 && (
              <p className="note warn">
                {problems.length} problem{problems.length === 1 ? '' : 's'}: {problems.slice(0, 3).join(' · ')}
              </p>
            )}
            {compiled && problems.length === 0 && (
              <p className="note">
                Ready: {(compiled.durationMs / 1000).toFixed(1)} s · {compiled.scenes.length} scenes ·{' '}
                {compiled.captions.length} captions · ~{wordCount} words
              </p>
            )}
          </>
        )}
      </section>
    </>
  );
}
