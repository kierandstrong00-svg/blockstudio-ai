import { useEffect, useRef } from 'react';
import { createStageEngine, type StageFrameEngine } from '../engine/stageEngine';
import { getStory } from '../stage/stories';
import type { Story } from '../stage/types';

/**
 * Live 9:16 preview at a deliberately small size.
 *
 * Runs the identical engine on the main thread so the user can see the scene
 * before committing to a render, and so visemes can be shown driving a real
 * mouth rather than a CSS mock-up.
 */
export function PreviewCanvas({
  open,
  wide,
  fps = 30,
  frames,
  storyId = 'clocks',
  story: storyProp,
}: {
  open: number;
  wide: number;
  fps?: number;
  /** Frames in the story; the preview loops the whole piece. */
  frames?: number;
  storyId?: string;
  /** Render this story instead of the one on the shelf. */
  story?: Story;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<StageFrameEngine | null>(null);
  const visemeRef = useRef({ open, wide });
  visemeRef.current = { open, wide };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const story = storyProp ?? getStory(storyId);
    let engine: StageFrameEngine;
    try {
      engine = createStageEngine({
        story,
        canvas,
        width: 240,
        height: 427,
        fps,
        postFx: true,
      });
    } catch (err) {
      console.error('preview engine failed', err);
      return undefined;
    }
    engineRef.current = engine;

    let raf = 0;
    let last = 0;
    const start = performance.now();
    const interval = 1000 / 24; // preview at 24fps; the export runs at 30

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (now - last < interval) return;
      last = now;
      const elapsed = (now - start) / 1000;
      const total = frames ?? Math.round((story.durationMs / 1000) * fps);
      const frame = Math.floor(elapsed * fps) % Math.max(total, 1);
      engine.setViseme(visemeRef.current.open, visemeRef.current.wide);
      engine.renderFrame(frame);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      engine.dispose();
      engineRef.current = null;
    };
  }, [fps, frames, storyId, storyProp]);

  return <canvas ref={canvasRef} className="preview" width={240} height={427} />;
}
