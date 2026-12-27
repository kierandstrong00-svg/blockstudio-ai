import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CapabilityPanel } from './ui/CapabilityPanel';
import { PreviewCanvas } from './ui/PreviewCanvas';
import { renderAmbientBed } from './audio/procedural';
import { CancelledError, RenderClient, readResumeState } from './render/renderClient';
import type { AudioPayload, JobSpec, RenderResult } from './render/protocol';
import {
  canShareFile,
  inspectMp4,
  probePlayback,
  shareFile,
  type Mp4Inspection,
  type PlaybackProbe,
} from './render/validate';
import { collectCapabilities, type CapabilityReport } from './lib/capabilities';
import { synthesizeNarration, visemeAt, type NarrationResult } from './tts/headtts';
import { runTtsDiagnostic, type DiagnosticStage } from './tts/diagnose';
import { StoryStudio } from './ui/StoryStudio';
import { getScript, getStory } from './stage/stories';
import { validateStory } from './stage/director';
import type { Story, StoryScript } from './stage/types';
import { narrateScript } from './tts/storyNarration';

type Phase = 'idle' | 'running' | 'paused' | 'done' | 'error';

const TARGET_WIDTH = 720;
const TARGET_HEIGHT = 1280;
const TARGET_BITRATE = 3_000_000;
const KEYFRAME_INTERVAL = 30;
const CHECKPOINT_INTERVAL = 30;

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(2)} s`;
}

export default function App() {
  const [report, setReport] = useState<CapabilityReport | null>(null);
  const [probeError, setProbeError] = useState<string | null>(null);

  const [durationSec, setDurationSec] = useState(30);
  const [storyId, setStoryId] = useState('clocks');
  /** A script the user wrote in the studio. */
  const [customScript, setCustomScript] = useState<StoryScript | null>(null);
  const [customStory, setCustomStory] = useState<Story | null>(null);
  /** The story recompiled against a narration track, when one exists. */
  const [narratedStory, setNarratedStory] = useState<Story | null>(null);
  const [narrCoverage, setNarrCoverage] = useState<{ lines: number; voicedMs: number; storyMs: number } | null>(null);
  const [postFx, setPostFx] = useState(true);
  const [phase, setPhase] = useState<Phase>('idle');
  const [progress, setProgress] = useState<{
    frame: number;
    total: number;
    msPerFrame: number;
    elapsedMs: number;
    checkpointedFrame: number;
  } | null>(null);
  const [result, setResult] = useState<RenderResult | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const [checkpoints, setCheckpoints] = useState<number[]>([]);
  const [rendererInfo, setRendererInfo] = useState<{ renderer: string; drawCalls: number; triangles: number } | null>(null);
  const [resumePoint, setResumePoint] = useState<{ jobId: string; frame: number } | null>(null);
  const [interruption, setInterruption] = useState<{ killedAt: number; resumedFrom: number; ok: boolean } | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [playedOnDevice, setPlayedOnDevice] = useState<boolean | null>(null);
  const [mp4Check, setMp4Check] = useState<Mp4Inspection | null>(null);
  const [playback, setPlayback] = useState<PlaybackProbe | null>(null);
  const [shareStatus, setShareStatus] = useState<string | null>(null);
  const [narrInExport, setNarrInExport] = useState(true);
  const [diag, setDiag] = useState<DiagnosticStage[] | null>(null);
  const [diagBusy, setDiagBusy] = useState(false);
  const [playbackNote, setPlaybackNote] = useState('');
  const [notes, setNotes] = useState('');

  const [narration, setNarration] = useState<NarrationResult | null>(null);
  const [narrBusy, setNarrBusy] = useState(false);
  const [narrError, setNarrError] = useState<string | null>(null);
  const [narrStatus, setNarrStatus] = useState('');
  const [playheadMs, setPlayheadMs] = useState<number | null>(null);

  const clientRef = useRef<RenderClient | null>(null);
  const specRef = useRef<JobSpec | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const playRafRef = useRef<number>(0);

  const pushLog = useCallback((message: string) => {
    setLogs((prev) => [...prev.slice(-120), `${new Date().toLocaleTimeString()} ${message}`]);
  }, []);

  /**
   * What actually renders: a narrative-aligned story if narration exists, else
   * the script the user wrote, else the shelf entry.
   */
  const activeStory = useMemo(
    () => narratedStory ?? (storyId === 'custom' ? customStory : null) ?? getStory(storyId),
    [customStory, narratedStory, storyId],
  );
  const activeScript = useMemo(
    () => (storyId === 'custom' ? customScript : getScript(storyId)),
    [customScript, storyId],
  );

  const handleCompile = useCallback((story: Story | null, script: StoryScript | null) => {
    setCustomStory(story);
    setCustomScript(script);
  }, []);

  const handleSelectStory = useCallback((id: string) => {
    setStoryId(id);
    // A story choice invalidates narration, which belonged to the old story.
    setNarration(null);
    setNarratedStory(null);
    setNarrCoverage(null);
  }, []);

  useEffect(() => {
    let cancelled = false;
    collectCapabilities()
      .then((value) => {
        if (!cancelled) setReport(value);
      })
      .catch((err: unknown) => {
        if (!cancelled) setProbeError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
      clientRef.current?.dispose();
      cancelAnimationFrame(playRafRef.current);
    };
  }, []);

  const buildSpec = useCallback(
    (jobId: string, narr: NarrationResult | null): JobSpec | null => {
      if (!report?.bestVideoCodec) return null;
      const aac = report.audioCodecs.find((codec) => codec.codec === 'mp4a.40.2' && codec.supported);
      // With narration the clip is exactly the story length, because the story
      // was recompiled from the narration and the audio track was built to fit.
      const seconds = narr
        ? Math.min(narr.durationMs, activeStory.durationMs) / 1000
        : Math.min(durationSec, activeStory.durationMs / 1000);
      const frames = Math.max(1, Math.round(seconds * 30));
      return {
        jobId,
        width: TARGET_WIDTH,
        height: TARGET_HEIGHT,
        fps: 30,
        totalFrames: frames,
        postFx,
        bitrate: TARGET_BITRATE,
        keyFrameInterval: KEYFRAME_INTERVAL,
        checkpointInterval: CHECKPOINT_INTERVAL,
        videoCodec: report.bestVideoCodec.codec,
        container: 'mp4',
        audio: aac
          ? {
              // Must match the PCM we actually hand the encoder, or the audio
              // track is written with the wrong rate.
              sampleRate: narr ? narr.audioBuffer.sampleRate : 48000,
              numberOfChannels: narr ? narr.audioBuffer.numberOfChannels : 2,
              codec: aac.codec,
            }
          : null,
        storyId,
        story: activeStory,
        visemes: narr
          ? narr.visemeFrames.map((frame) => ({ t: frame.timeMs, open: frame.open, wide: frame.wide }))
          : null,
      };
    },
    [activeStory, durationSec, postFx, report, storyId],
  );

  const startRun = useCallback(
    async (resumeFrom: number, jobId: string, reset: boolean) => {
      const narr = narrInExport && narration ? narration : null;
      const spec = buildSpec(jobId, narr);
      if (!spec) {
        setRunError('No usable video codec was detected.');
        return;
      }
      specRef.current = spec;
      setRunError(null);
      setPhase('running');
      setProgress(null);
      if (reset) {
        setResult(null);
        setVideoUrl(null);
        setCheckpoints([]);
        setResumePoint(null);
        setInterruption(null);
        setPlayedOnDevice(null);
        setMp4Check(null);
        setPlayback(null);
        setShareStatus(null);
      }

      const client = clientRef.current ?? new RenderClient();
      clientRef.current = client;

      let audio: AudioPayload | null = null;
      if (reset) {
        if (narr) {
          // The narration IS the soundtrack: real speech, and the viseme track in
          // the spec animates the mouth against it.
          const buffer = narr.audioBuffer;
          const channels: Float32Array[] = [];
          for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
            channels.push(new Float32Array(buffer.getChannelData(channel)));
          }
          audio = {
            sampleRate: buffer.sampleRate,
            numberOfChannels: buffer.numberOfChannels,
            channels,
          };
          pushLog(
            `narration audio: ${channels[0].length} frames @ ${buffer.sampleRate} Hz, ${narr.visemeFrames.length} visemes`,
          );
        } else {
          try {
            pushLog('rendering procedural audio bed…');
            const bed = await renderAmbientBed(durationSec, 48000);
            audio = bed;
            pushLog(`audio bed ready: ${bed.channels[0].length} frames @ ${bed.sampleRate} Hz`);
          } catch (err) {
            pushLog(`audio bed failed: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
      }

      try {
        // Ask for durable storage before writing a large chunk store.
        if (reset) {
          await navigator.storage?.persist?.().catch(() => undefined);
        }
        const rendered = await client.start(spec, {
          audio,
          resumeFrom,
          reset,
          handlers: {
            onProgress: (info) =>
              setProgress({
                frame: info.frame,
                total: info.total,
                msPerFrame: info.msPerFrame,
                elapsedMs: info.elapsedMs,
                checkpointedFrame: info.checkpointedFrame,
              }),
            onCheckpoint: (frame) => setCheckpoints((prev) => [...prev, frame]),
            onInfo: (info) => setRendererInfo(info),
            onMuxing: (chunks) => pushLog(`muxing ${chunks} chunks…`),
            onLog: pushLog,
          },
        });
        const url = URL.createObjectURL(rendered.blob);
        setVideoUrl((previous) => {
          if (previous) URL.revokeObjectURL(previous);
          return url;
        });
        setResult(rendered);
        setPhase('done');

        // Prove the artefact we just produced, rather than trusting the encoder.
        pushLog('inspecting the muxed file…');
        const [inspection, playbackProbe] = await Promise.all([
          inspectMp4(rendered.blob),
          probePlayback(rendered.blob),
        ]);
        setMp4Check(inspection);
        setPlayback(playbackProbe);
        pushLog(
          inspection.ok
            ? `mp4 structure ok: ${inspection.boxes.map((box) => box.type).join(' → ')}`
            : `mp4 structure FAILED: ${inspection.error}`,
        );
        pushLog(
          playbackProbe.ok
            ? `browser decode ok: ${playbackProbe.width}×${playbackProbe.height}, ${playbackProbe.durationSec?.toFixed(2)} s, seek=${playbackProbe.seekable}`
            : `browser decode FAILED: ${playbackProbe.error}`,
        );
        pushLog(`done: ${formatBytes(rendered.bytes)} in ${formatSeconds(rendered.msPerFrame * rendered.totalFrames)}`);
        if (resumeFrom > 0) {
          setInterruption((prev) => (prev ? { ...prev, ok: true } : { killedAt: resumeFrom, resumedFrom: resumeFrom, ok: true }));
        }
      } catch (err) {
        if (err instanceof CancelledError) {
          setPhase('paused');
          pushLog(`cancelled at checkpoint ${err.checkpointedFrame}`);
          setResumePoint({ jobId, frame: err.checkpointedFrame });
        } else {
          setPhase('error');
          const message = err instanceof Error ? err.message : String(err);
          setRunError(message);
          pushLog(`error: ${message}`);
        }
      }
    },
    [buildSpec, durationSec, narration, narrInExport, pushLog],
  );

  const handleStart = useCallback(() => {
    const jobId = `job-${Date.now().toString(36)}`;
    void startRun(0, jobId, true);
  }, [startRun]);

  const handleCancel = useCallback(() => {
    clientRef.current?.cancel();
    pushLog('cancel requested — finishing the current checkpoint');
  }, [pushLog]);

  const handleKill = useCallback(async () => {
    const spec = specRef.current;
    clientRef.current?.kill();
    if (!spec) return;
    pushLog('worker terminated mid-render (simulated tab kill)');
    const state = await readResumeState(spec.jobId);
    const frame = state?.lastCompletedFrame ?? 0;
    setResumePoint({ jobId: spec.jobId, frame });
    setInterruption({ killedAt: frame, resumedFrom: 0, ok: false });
    setPhase('paused');
    pushLog(`last durable checkpoint: frame ${frame}`);
  }, [pushLog]);

  const handleResume = useCallback(() => {
    if (!resumePoint) return;
    void startRun(resumePoint.frame, resumePoint.jobId, false);
    setInterruption((prev) => (prev ? { ...prev, resumedFrom: resumePoint.frame } : null));
  }, [resumePoint, startRun]);

  const handleDiagnose = useCallback(async () => {
    setDiag([]);
    setDiagBusy(true);
    try {
      const root = new URL(import.meta.env.BASE_URL, window.location.origin).href;
      await runTtsDiagnostic(
        `${root}headtts/modules/worker-tts.mjs`,
        `${root}headtts/dictionaries`,
        async (onProgress) => {
          const value = await synthesizeNarration({ text: 'Diagnostic check.', onProgress });
          return {
            durationMs: value.durationMs,
            visemeFrames: value.visemeFrames.length,
            visemesValid: value.visemesValid,
          };
        },
        (stage) => setDiag((previous) => [...(previous ?? []), stage]),
      );
    } finally {
      setDiagBusy(false);
    }
  }, []);

  /**
   * Narrate the whole active script, one line at a time.
   *
   * The lines are synthesised individually and their measured durations are fed
   * back into the compiler, so the picture is rebuilt to the voice. The result
   * is a story, an audio track and a viseme track that agree by construction.
   */
  const handleNarrate = useCallback(async () => {
    const script = activeScript;
    if (!script) {
      setNarrError('This story has no script to narrate.');
      return;
    }
    setNarrBusy(true);
    setNarrError(null);
    setNarration(null);
    setNarratedStory(null);
    setNarrCoverage(null);
    setNarrStatus('starting\u2026');
    try {
      const narrated = await narrateScript(script, {
        onProgress: (message, fraction) => setNarrStatus(`${message} \u00b7 ${Math.round(fraction * 100)}%`),
      });

      const ctx = audioCtxRef.current ?? new AudioContext();
      audioCtxRef.current = ctx;
      const { audio, visemes } = narrated.aligned;
      const buffer = ctx.createBuffer(audio.channels.length, audio.channels[0].length, audio.sampleRate);
      audio.channels.forEach((data, index) => buffer.copyToChannel(data as Float32Array<ArrayBuffer>, index));

      setNarratedStory(narrated.story);
      setNarrCoverage({
        lines: narrated.aligned.lines,
        voicedMs: narrated.aligned.voicedMs,
        storyMs: narrated.story.durationMs,
      });
      setNarration({
        audioBuffer: buffer,
        visemes: [],
        visemeFrames: visemes.map((viseme) => ({
          timeMs: viseme.timeMs,
          durationMs: 0,
          viseme: '',
          open: viseme.open,
          wide: viseme.wide,
        })),
        words: narrated.lineResults.flatMap((result) => result.words),
        durationMs: buffer.duration * 1000,
        utterances: narrated.aligned.lines,
        modelConnectMs: narrated.modelConnectMs,
        synthMs: narrated.synthMs,
        visemesValid: visemes.length > 0,
      });
      setNarrStatus(
        `ready: ${narrated.aligned.lines} lines \u00b7 ${buffer.duration.toFixed(1)} s \u00b7 ${visemes.length} visemes`,
      );
      pushLog(
        `narrated ${narrated.aligned.lines} lines in ${Math.round(narrated.totalMs / 1000)} s (model connect ${Math.round(narrated.modelConnectMs)} ms)`,
      );
      if (narrated.aligned.overflowLines > 0) {
        pushLog(`${narrated.aligned.overflowLines} line(s) ran past their beat`);
      }
    } catch (err) {
      setNarrError(err instanceof Error ? `${err.name}: ${err.message}` : String(err));
      setNarrStatus('failed');
    } finally {
      setNarrBusy(false);
    }
  }, [activeScript, pushLog]);

  const handlePlayNarration = useCallback(() => {
    if (!narration) return;
    const ctx = audioCtxRef.current ?? new AudioContext();
    audioCtxRef.current = ctx;
    void ctx.resume();
    const source = ctx.createBufferSource();
    source.buffer = narration.audioBuffer;
    source.connect(ctx.destination);
    const startedAt = ctx.currentTime;
    const durationMs = narration.durationMs;
    source.start();

    const tick = () => {
      const elapsed = (ctx.currentTime - startedAt) * 1000;
      if (elapsed > durationMs + 150) {
        setPlayheadMs(null);
        return;
      }
      setPlayheadMs(elapsed);
      playRafRef.current = requestAnimationFrame(tick);
    };
    playRafRef.current = requestAnimationFrame(tick);
  }, [narration]);

  const activeViseme = useMemo(
    () => (narration && playheadMs !== null ? visemeAt(narration.visemeFrames, playheadMs) : null),
    [narration, playheadMs],
  );

  const projectedMs = useMemo(() => {
    if (!result) return null;
    return result.msPerFrame * 2700;
  }, [result]);

  const buildReportObject = useCallback(() => {
    const spec = specRef.current;
    return {
      kind: 'blockstudio-m1-device-proof',
      version: '1.0.0',
      generatedAt: new Date().toISOString(),
      device: {
        userAgent: navigator.userAgent,
        screen: { width: window.screen.width, height: window.screen.height, dpr: window.devicePixelRatio },
        viewport: { width: window.innerWidth, height: window.innerHeight },
      },
      story: (() => {
        const rendered = activeStory;
        const validation = validateStory(rendered);
        return {
          id: rendered.id,
          title: rendered.title,
          durationMs: rendered.durationMs,
          fps: rendered.fps,
          captions: rendered.captions.length,
          sets: [...new Set(rendered.scenes.map((scene) => scene.setId))],
          crowd: rendered.scenes.reduce((max, scene) => Math.max(max, scene.crowd ?? 0), 0),
          scenes: rendered.scenes.map((scene) => ({
            id: scene.id,
            set: scene.setId,
            startMs: scene.startMs,
            durationMs: scene.durationMs,
            transition: scene.transition,
            shots: scene.shots.map((shot) => ({ atMs: shot.atMs, camera: shot.camera, subject: shot.subject })),
            actors: scene.actors.map((actor) => actor.characterId),
          })),
          validation: { ok: validation.ok, problems: validation.problems, stats: validation.stats },
        };
      })(),
      capabilities: report,
      exportIntegrity: {
        narrationInExport: narrInExport && narration !== null,
        mp4: mp4Check,
        browserDecode: playback,
      },
      benchmark: result
        ? {
            spec,
            width: result.width,
            height: result.height,
            fps: result.fps,
            totalFrames: result.totalFrames,
            codec: result.videoCodec,
            audioIncluded: result.audioIncluded,
            audioCodec: result.audioCodec,
            bytes: result.bytes,
            msPerFrame: result.msPerFrame,
            msPerFrameRenderOnly: result.msPerFrameRenderOnly,
            renderMs: result.renderMs,
            encodeMs: result.encodeMs,
            muxMs: result.muxMs,
            firstFrameMs: result.firstFrameMs,
            lastFrameMs: result.lastFrameMs,
            resumedFrom: result.resumedFrom,
            projected90sMs: result.msPerFrame * 2700,
            checkpoints,
          }
        : null,
      interruption,
      narration: narration
        ? {
            visemesValid: narration.visemesValid,
            visemeCount: narration.visemeFrames.length,
            wordCount: narration.words.length,
            durationMs: narration.durationMs,
            utterances: narration.utterances,
            modelConnectMs: narration.modelConnectMs,
            synthMs: narration.synthMs,
            firstVisemes: narration.visemeFrames.slice(0, 12),
            firstWords: narration.words.slice(0, 10),
          }
        : null,
      playback: { confirmedOnDevice: playedOnDevice, note: playbackNote, rendererInfo },
      userNotes: notes,
      logTail: logs.slice(-40),
    };
  }, [
    checkpoints,
    interruption,
    logs,
    mp4Check,
    narrInExport,
    narration,
    notes,
    playback,
    playedOnDevice,
    playbackNote,
    rendererInfo,
    report,
    result,
    activeStory,
  ]);

  const downloadReport = useCallback(() => {
    const payload = JSON.stringify(buildReportObject(), null, 2);
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `blockstudio-m1-report-${Date.now()}.json`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }, [buildReportObject]);

  /**
   * A single, always-visible text artefact. Clipboard and Share both fail on
   * some Android configurations, so the summary is also rendered into a
   * selectable textarea — the user can always long-press and copy it.
   */
  const summaryText = useMemo(() => {
    const lines: string[] = [];
    lines.push('BLOCKSTUDIO — M1 DEVICE PROOF');
    lines.push(`Generated: ${new Date().toISOString()}`);
    lines.push('');
    lines.push('DEVICE');
    lines.push(`  Browser: ${report?.browserGuess ?? '?'} (${report?.verdict ?? '?'})`);
    lines.push(`  UA: ${navigator.userAgent}`);
    lines.push(
      `  Screen: ${window.screen.width}x${window.screen.height} @${window.devicePixelRatio}x · viewport ${window.innerWidth}x${window.innerHeight}`,
    );
    lines.push(`  GPU: ${rendererInfo?.renderer ?? report?.worker.renderer ?? 'unknown'}`);
    lines.push(
      `  Cores: ${report?.hardwareConcurrency ?? '?'} · device memory: ${report?.deviceMemoryGb ?? '?'} GB · webgl2-in-worker: ${report?.worker.webgl2 ? 'yes' : 'no'}`,
    );
    lines.push(
      `  Codecs: video ${report?.bestVideoCodec?.codec ?? 'none'} · audio ${report?.bestAudioCodec?.codec ?? 'none'} · mediaRecorder fallbacks ${report?.mediaRecorderMimeTypes.length ?? 0}`,
    );
    lines.push('');
    lines.push('M1 GATE');
    lines.push(
      `  1. Real 720p MP4: ${result ? `YES — ${formatBytes(result.bytes)}, ${result.videoCodec}${result.audioIncluded ? ` + ${result.audioCodec}` : ' (silent)'}` : 'NOT RUN'}`,
    );
    lines.push(
      `  2. Played on device: ${playedOnDevice === null ? 'NOT ANSWERED' : playedOnDevice ? 'YES' : 'NO'}${playbackNote ? ` — "${playbackNote}"` : ''}`,
    );
    if (result) {
      lines.push(
        `  3. Speed: ${result.msPerFrame.toFixed(1)} ms/frame total (render ${result.msPerFrameRenderOnly.toFixed(1)} + encode ${(result.encodeMs / result.totalFrames).toFixed(1)}), mux ${(result.muxMs / 1000).toFixed(2)} s`,
      );
      lines.push(
        `     ${result.totalFrames} frames, first ${result.firstFrameMs.toFixed(0)} ms, last ${result.lastFrameMs.toFixed(0)} ms`,
      );
      lines.push(`     projected 90 s (2700 frames): ${((result.msPerFrame * 2700) / 1000).toFixed(1)} s`);
    } else {
      lines.push('  3. Speed: NOT MEASURED');
    }
    lines.push(
      `  4. Interruption: ${
        interruption
          ? `checkpoint ${interruption.killedAt}, resumed from ${interruption.resumedFrom}, completed=${interruption.ok}`
          : 'NOT RUN'
      }`,
    );
    if (result && result.resumedFrom > 0) {
      lines.push(`     final file came from a resumed render (started at frame ${result.resumedFrom})`);
    }
    lines.push(
      `  5. HeadTTS visemes: ${
        narration
          ? `${narration.visemeFrames.length} visemes, timestamps valid=${narration.visemesValid}, ${Math.round(narration.durationMs)} ms audio, synth ${Math.round(narration.synthMs)} ms, model connect ${Math.round(narration.modelConnectMs)} ms`
          : narrError
            ? `FAILED — ${narrError}`
            : 'NOT RUN'
      }`,
    );
    if (narration) {
      lines.push(`     sample: ${narration.visemeFrames.slice(0, 8).map((f) => `${f.viseme}@${Math.round(f.timeMs)}ms`).join(' ')}`);
      lines.push(`     words: ${narration.words.slice(0, 8).map((w) => `${w.word}@${Math.round(w.timeMs)}`).join(' ')}`);
    }
    lines.push(
      `  1b. MP4 structure: ${
        mp4Check
          ? mp4Check.ok
            ? `VALID - boxes ${mp4Check.boxes.map((b) => b.type).join('>')} - brands ${mp4Check.brands.slice(0, 3).join('/')}`
            : `INVALID - ${mp4Check.error}`
          : 'not checked'
      }`,
    );
    lines.push(
      `  1c. Browser decode: ${
        playback
          ? playback.ok
            ? `${playback.width}x${playback.height} - ${playback.durationSec?.toFixed(2)}s - seek=${playback.seekable}`
            : `FAILED - ${playback.error}`
          : 'not checked'
      } - narration in export: ${narrInExport && narration ? 'YES' : 'no'}`,
    );
    const renderedStory = activeStory;
    lines.push(
      `  1d. Story: ${renderedStory.title} · ${(renderedStory.durationMs / 1000).toFixed(1)}s · ${renderedStory.scenes.length} scenes · ${renderedStory.scenes.reduce((total, scene) => total + scene.shots.length, 0)} shots · ${renderedStory.captions.length} captions · sets: ${[...new Set(renderedStory.scenes.map((scene) => scene.setId))].join('/')}`,
    );
    lines.push(`  6. Browser report: included below / in the JSON`);
    lines.push('');
    if (checkpoints.length) lines.push(`Checkpoints reached: ${checkpoints.join(', ')}`);
    if (notes) lines.push(`Notes: ${notes}`);
    lines.push('');
    lines.push('RAW');
    lines.push(`  ${JSON.stringify({ verdict: report?.verdict, worker: report?.worker, videoCodecs: report?.videoCodecs, audioCodecs: report?.audioCodecs, storage: report?.storage })}`);
    return lines.join('\n');
  }, [
    checkpoints,
    interruption,
    mp4Check,
    narrError,
    narrInExport,
    narration,
    notes,
    playback,
    playedOnDevice,
    playbackNote,
    rendererInfo,
    report,
    result,
    activeStory,
  ]);

  const shareSummary = useCallback(async () => {
    const nav = navigator as Navigator & { share?: (data: ShareData) => Promise<void> };
    if (nav.share) {
      try {
        await nav.share({ title: 'BLOCKSTUDIO M1 device proof', text: summaryText });
        return;
      } catch {
        /* user cancelled or share refused — fall through to copy */
      }
    }
    try {
      await navigator.clipboard.writeText(summaryText);
      setExportStatus('Copied to clipboard');
    } catch {
      setExportStatus('Copy failed — select the text box below and copy manually');
    }
  }, [summaryText]);

  const [exportStatus, setExportStatus] = useState<string | null>(null);

  const downloadSummary = useCallback(() => {
    const blob = new Blob([summaryText], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `blockstudio-m1-summary-${Date.now()}.txt`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }, [summaryText]);

  return (
    <main>
      <h1>BLOCKSTUDIO</h1>
      <p className="sub">
        Pick a story or write your own, then render it as a 720×1280 MP4 on this device — scenes, shots, cast, crowds
        and captions generated from the script. Everything runs locally; nothing is uploaded.
      </p>

      {probeError && <div className="card">Capability probe failed: {probeError}</div>}

      {!report && !probeError && (
        <section className="card">
          <p className="sub">Probing this browser…</p>
        </section>
      )}

      {report && <CapabilityPanel report={report} />}

      <StoryStudio
        storyId={storyId}
        activeStory={activeStory}
        onSelectStory={handleSelectStory}
        onCompile={handleCompile}
        disabled={phase === 'running'}
      />

      <section className="card">
        <h2>
          Live preview
          <span className="badge">9:16 · 240×427</span>
        </h2>
        <PreviewCanvas open={activeViseme?.open ?? 0} wide={activeViseme?.wide ?? 0} story={activeStory} />
        <p className="note">The same engine module used for export, running on the UI thread at reduced size.</p>
      </section>

      <section className="card">
        <h2>
          Render test
          <span className={`badge ${phase === 'done' ? 'good' : phase === 'error' ? 'bad' : phase === 'running' ? 'warn' : ''}`}>
            {phase}
          </span>
        </h2>

        <div className="row">
          <span className="k">Clip length</span>
          <span className="v">
            <select
              value={durationSec}
              onChange={(event) => setDurationSec(Number(event.target.value))}
              disabled={phase === 'running'}
              style={{ minWidth: 120 }}
            >
              <option value={30}>30 s (900 frames) — full demo story</option>
              <option value={5}>5 s (150 frames)</option>
              <option value={10}>10 s (300 frames)</option>
              <option value={15}>15 s (450 frames)</option>
              <option value={60}>60 s (1800 frames) — loops the story</option>
            </select>
          </span>
                  {narrInExport && narration && (
            <p className="note">
              Ignored while narration is included: the clip length follows the speech
              ({(narration.durationMs / 1000).toFixed(2)} s).
            </p>
          )}
</div>
        <div className="field">
          <span className="k">Post-processing overlay</span>
          <span className="v">
            <button onClick={() => setPostFx((value) => !value)} disabled={phase === 'running'} style={{ minHeight: 38, padding: '6px 12px' }}>
              {postFx ? 'on' : 'off'}
            </button>
          </span>
        </div>
        <div className="field">
          <span className="k">Target</span>
          <span className="v">
            720×1280 · 30 fps · {formatBytes(TARGET_BITRATE / 8)}/s
          </span>
        </div>

        {progress && (
          <>
            <div className="meter">
              <span style={{ width: `${Math.round((progress.frame / progress.total) * 100)}%` }} />
            </div>
            <div className="stats">
              <div className="stat">
                <div className="label">Frame</div>
                <div className="value">
                  {progress.frame} / {progress.total}
                </div>
              </div>
              <div className="stat">
                <div className="label">ms / frame</div>
                <div className="value">{progress.msPerFrame.toFixed(1)}</div>
              </div>
              <div className="stat">
                <div className="label">Elapsed</div>
                <div className="value">{formatSeconds(progress.elapsedMs)}</div>
              </div>
              <div className="stat">
                <div className="label">Checkpoint</div>
                <div className="value">{progress.checkpointedFrame}</div>
              </div>
            </div>
          </>
        )}

        <div className="row" style={{ marginTop: 12 }}>
          <button className="primary" onClick={handleStart} disabled={phase === 'running' || !report}>
            {phase === 'running' ? 'Rendering…' : 'Render 720p MP4'}
          </button>
          {phase === 'running' && (
            <>
              <button onClick={handleCancel}>Cancel</button>
              <button className="danger" onClick={() => void handleKill()}>
                Kill worker
              </button>
            </>
          )}
          {phase !== 'running' && resumePoint && resumePoint.frame > 0 && (
            <button className="primary" onClick={handleResume}>
              Resume from {resumePoint.frame}
            </button>
          )}
        </div>

        {interruption && (
          <p className={`note ${interruption.ok ? '' : 'warn'}`}>
            Interruption: durable checkpoint at frame {interruption.killedAt}
            {interruption.resumedFrom > 0 ? `, resumed from ${interruption.resumedFrom}` : ''}
            {interruption.ok ? ' — completed successfully.' : ' — press resume to finish.'}
          </p>
        )}

        {runError && <p className="note warn">{runError}</p>}

        {checkpoints.length > 0 && (
          <p className="note">Checkpoints: {checkpoints.join(', ')}</p>
        )}

        {logs.length > 0 && <div className="log">{logs.join('\n')}</div>}
      </section>

      {result && videoUrl && (
        <section className="card">
          <h2>
            Result
            <span className="badge good">MP4</span>
          </h2>
          <video className="result" src={videoUrl} controls playsInline preload="metadata" />
          <div className="stats">
            <div className="stat">
              <div className="label">File size</div>
              <div className="value">{formatBytes(result.bytes)}</div>
            </div>
            <div className="stat">
              <div className="label">ms / frame</div>
              <div className="value">{result.msPerFrame.toFixed(1)}</div>
            </div>
            <div className="stat">
              <div className="label">Render only</div>
              <div className="value">{result.msPerFrameRenderOnly.toFixed(1)}</div>
            </div>
            <div className="stat">
              <div className="label">Mux</div>
              <div className="value">{(result.muxMs / 1000).toFixed(2)} s</div>
            </div>
            <div className="stat">
              <div className="label">Est. 90 s render</div>
              <div className="value">{projectedMs ? formatSeconds(projectedMs) : '—'}</div>
            </div>
            <div className="stat">
              <div className="label">First / last frame</div>
              <div className="value">
                {result.firstFrameMs.toFixed(0)} / {result.lastFrameMs.toFixed(0)}
              </div>
            </div>
          </div>
          <p className="note">
            {result.videoCodec}
            {result.audioIncluded ? ` + ${result.audioCodec}` : ' · video only'} · resumed from frame{' '}
            {result.resumedFrom}
          </p>

          <hr />
          <p className="note" style={{ marginBottom: 8 }}>
            Did the video actually play and show the animated scene?
          </p>
          <div className="row">
            <button onClick={() => setPlayedOnDevice(true)} className={playedOnDevice === true ? 'primary' : ''}>
              Yes, it played
            </button>
            <button onClick={() => setPlayedOnDevice(false)} className={playedOnDevice === false ? 'danger' : ''}>
              No / broken
            </button>
          </div>
          <input
            type="text"
            placeholder="Anything odd? (black frames, no audio, stutter…)"
            value={playbackNote}
            onChange={(event) => setPlaybackNote(event.target.value)}
            style={{ marginTop: 10 }}
          />
          <a href={videoUrl} download={`blockstudio-m1-${Date.now()}.mp4`}>
            <button style={{ width: '100%', marginTop: 10 }}>Save MP4 to device</button>
          </a>
          {videoUrl && result && canShareFile(result.blob, 'blockstudio-m1.mp4') && (
            <button
              style={{ width: '100%', marginTop: 8 }}
              onClick={async () => {
                const outcome = await shareFile(result.blob, `blockstudio-m1-${Date.now()}.mp4`);
                setShareStatus(
                  outcome === 'shared'
                    ? 'shared - open it in your gallery player to confirm it plays outside the browser'
                    : outcome === 'cancelled'
                      ? 'share cancelled'
                      : 'this browser cannot share files; use Save MP4 to device',
                );
              }}
            >
              Share / open in gallery player
            </button>
          )}
          {shareStatus && <p className="note">{shareStatus}</p>}

          <div className="stats" style={{ marginTop: 12 }}>
            <div className="stat">
              <div className="label">MP4 structure</div>
              <div className="value">
                {mp4Check ? (mp4Check.ok ? 'valid' : 'invalid') : 'not checked'}
              </div>
            </div>
            <div className="stat">
              <div className="label">Browser decode</div>
              <div className="value">
                {playback ? (playback.ok ? `${playback.width}x${playback.height}` : 'failed') : 'not checked'}
              </div>
            </div>
            <div className="stat">
              <div className="label">Seekable</div>
              <div className="value">{playback ? (playback.seekable ? 'yes' : 'no') : 'not checked'}</div>
            </div>
          </div>
          {mp4Check && !mp4Check.ok && <p className="note warn">MP4 problem: {mp4Check.error}</p>}
          {playback && !playback.ok && <p className="note warn">Decode problem: {playback.error}</p>}
        </section>
      )}

      <section className="card">
        <h2>
          Narration + visemes
          <span className={`badge ${narration?.visemesValid ? 'good' : narration ? 'bad' : ''}`}>
            {narration ? (narration.visemesValid ? 'timestamps valid' : 'invalid') : 'not run'}
          </span>
        </h2>
        <p className="sub">
          Narration is synthesised on this device, one line at a time, then the story is rebuilt so every beat is
          exactly as long as the line takes to speak. The model is a one-off download (about 86 MB) and is cached
          afterwards.
        </p>
        <div className="field">
          <span className="k">Lines</span>
          <span className="v">{activeScript ? `${activeScript.lines.length} in “${activeScript.title}”` : 'no script'}</span>
        </div>
        {narrCoverage && (
          <p className="note">
            {(narrCoverage.storyMs / 1000).toFixed(1)} s story · {narrCoverage.lines} narrated lines ·{' '}
            {(narrCoverage.voicedMs / 1000).toFixed(1)} s of speech
          </p>
        )}
        <div className="row" style={{ marginTop: 10 }}>
          <button className="primary" onClick={() => void handleNarrate()} disabled={narrBusy || !activeScript}>
            {narrBusy ? 'Narrating…' : 'Narrate this story'}
          </button>
          <button onClick={handlePlayNarration} disabled={!narration}>
            Play
          </button>
        </div>
        <label className="note" style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 10 }}>
          <input
            type="checkbox"
            checked={narrInExport}
            disabled={!narration}
            onChange={(event) => setNarrInExport(event.target.checked)}
          />
          Include narration audio + lip-sync in the export
        </label>

        <div className="row" style={{ marginTop: 10 }}>
          <button onClick={() => void handleDiagnose()} disabled={diagBusy}>
            {diagBusy ? 'Diagnosing…' : 'Diagnose TTS'}
          </button>
        </div>
        <p className="note">
          Runs the pipeline stage by stage and stops at the first failure. Use this
          instead of guessing why narration produces no audio.
        </p>
        {diag && diag.length > 0 && (
          <div className="note" style={{ display: 'grid', gap: 4, marginTop: 8 }}>
            {diag.map((stage) => (
              <div key={stage.name} style={{ color: stage.ok ? undefined : '#ff5c6a' }}>
                {stage.ok ? 'PASS' : 'FAIL'} · {stage.name} · {stage.detail} · {stage.ms} ms
              </div>
            ))}
          </div>
        )}
        {narrStatus && <p className="note">{narrStatus}</p>}
        {narrError && <p className="note warn">{narrError}</p>}

        {narration && (
          <>
            <div className="stats">
              <div className="stat">
                <div className="label">Visemes</div>
                <div className="value">{narration.visemeFrames.length}</div>
              </div>
              <div className="stat">
                <div className="label">Words</div>
                <div className="value">{narration.words.length}</div>
              </div>
              <div className="stat">
                <div className="label">Audio</div>
                <div className="value">{(narration.durationMs / 1000).toFixed(2)} s</div>
              </div>
              <div className="stat">
                <div className="label">Synth time</div>
                <div className="value">{formatSeconds(narration.synthMs)}</div>
              </div>
            </div>
            <div className="viseme-strip">
              {narration.visemeFrames.slice(0, 48).map((frame, index) => (
                <span key={`${frame.timeMs}-${index}`} className={activeViseme === frame ? 'active' : ''}>
                  {frame.viseme}·{Math.round(frame.timeMs)}
                </span>
              ))}
            </div>
            <p className="note">
              Press play: the preview mouth is driven by the timestamps above, so you can see whether the lip-sync data
              is real.
            </p>
          </>
        )}
      </section>

      <section className="card">
        <h2>
          Report
          <span className="badge">JSON</span>
        </h2>
        <p className="sub">Send this back so the results can be written up honestly.</p>
        <textarea
          placeholder="Your own notes: battery %, how warm the phone got, whether the tab stayed alive…"
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
        />
        <div className="row" style={{ marginTop: 10 }}>
          <button className="primary" onClick={() => void shareSummary()}>
            Share / copy summary
          </button>
          <button onClick={downloadReport}>Download JSON</button>
          <button onClick={downloadSummary}>Save summary .txt</button>
        </div>
        {exportStatus && <p className="note">{exportStatus}</p>}
        <p className="note" style={{ marginTop: 10, marginBottom: 4 }}>
          If sharing fails, select everything in this box and copy it:
        </p>
        <textarea
          readOnly
          value={summaryText}
          onFocus={(event) => event.currentTarget.select()}
          style={{ minHeight: 220, fontFamily: 'var(--mono)', fontSize: '0.68rem' }}
        />
      </section>

      <p className="note" style={{ paddingBottom: 20 }}>
        This proves rendering, encoding, muxing, resume and viseme timing on your device. It now also carries the story
        compiler: pick a story above and the whole video — scenes, shots, cameras, cast, crowds and burned-in captions —
        is generated from the script rather than hand-placed. Narration is still unfinished, so treat the captions as the
        soundtrack until voice works on your phone.
      </p>
    </main>
  );
}
