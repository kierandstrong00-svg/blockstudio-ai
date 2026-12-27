import { useEffect, useRef } from 'react';
import { createStageEngine, type StageFrameEngine } from '../engine/stageEngine';
import { STORY_FRAMES } from '../stage/story';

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
  frames = STORY_FRAMES,
}: {
  open: number;
  wide: number;
  fps?: number;
  /** Frames in the story; the preview loops the whole piece. */
  frames?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<StageFrameEngine | null>(null);
  const visemeRef = useRef({ open, wide });
  visemeRef.current = { open, wide };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    let engine: StageFrameEngine;
    try {
      engine = createStageEngine({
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
      const frame = Math.floor(elapsed * fps) % Math.max(frames, 1);
      engine.setViseme(visemeRef.current.open, visemeRef.current.wide);
      engine.renderFrame(frame);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      engine.dispose();
      engineRef.current = null;
    };
  }, [fps, frames]);

  return <canvas ref={canvasRef} className="preview" width={240} height={427} />;
}
