/**
 * Procedural audio bed.
 *
 * Music is synthesised rather than licensed: a generative pad cannot trigger
 * Content ID claims on YouTube and costs nothing, which is why it is the
 * default in the architecture. This is a placeholder-quality bed whose job is
 * to prove the encode path carries audio end-to-end, not to be a soundtrack.
 */

export interface ProceduralBed {
  sampleRate: number;
  numberOfChannels: number;
  channels: Float32Array[];
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Renders a soft two-chord pad with a noise "air" layer and a gentle envelope.
 * Returns planar float32 PCM ready for AudioEncoder.
 */
export async function renderAmbientBed(durationSec: number, sampleRate = 48000): Promise<ProceduralBed> {
  const frames = Math.ceil(durationSec * sampleRate);
  const OfflineCtx =
    (window as unknown as { OfflineAudioContext?: typeof OfflineAudioContext }).OfflineAudioContext ??
    (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;

  if (!OfflineCtx) {
    // Fallback: synthesise PCM directly, no Web Audio required.
    return synthesiseFallback(durationSec, sampleRate);
  }

  const ctx = new OfflineCtx(2, frames, sampleRate);

  const master = ctx.createGain();
  master.gain.value = 0.0;
  // 0.6 s fade in, 1.0 s fade out, flat in between.
  const fadeOutStart = Math.max(durationSec - 1.0, 0.6);
  master.gain.setValueAtTime(0, 0);
  master.gain.linearRampToValueAtTime(0.55, 0.6);
  master.gain.setValueAtTime(0.55, fadeOutStart);
  master.gain.linearRampToValueAtTime(0, durationSec);
  master.connect(ctx.destination);

  const lowpass = ctx.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.value = 2200;
  lowpass.Q.value = 0.4;
  lowpass.connect(master);

  // Chord: A2, E3, C#4, A4 — a plain A-major triad, no third-party content.
  const chord = [110, 164.81, 277.18, 440];
  chord.forEach((frequency, index) => {
    const osc = ctx.createOscillator();
    osc.type = index < 2 ? 'sine' : 'triangle';
    osc.frequency.value = frequency;
    osc.detune.value = index * 3 - 4;

    const voiceGain = ctx.createGain();
    voiceGain.gain.value = 0.22 / (index + 1);

    // Slow amplitude drift so the pad breathes.
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.11 + index * 0.037;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.05 / (index + 1);
    lfo.connect(lfoGain).connect(voiceGain.gain);
    lfo.start(0);
    lfo.stop(durationSec);

    osc.connect(voiceGain).connect(lowpass);
    osc.start(0);
    osc.stop(durationSec);
  });

  // Air layer: deterministic noise through a bandpass.
  const noiseBuffer = ctx.createBuffer(1, frames, sampleRate);
  const noiseData = noiseBuffer.getChannelData(0);
  const rand = mulberry32(0x5eed);
  let previous = 0;
  for (let i = 0; i < frames; i += 1) {
    const white = rand() * 2 - 1;
    // One-pole lowpass to take the edge off the white noise.
    previous = previous * 0.92 + white * 0.08;
    noiseData[i] = previous * 1.8;
  }
  const noise = ctx.createBufferSource();
  noise.buffer = noiseBuffer;
  const noiseFilter = ctx.createBiquadFilter();
  noiseFilter.type = 'bandpass';
  noiseFilter.frequency.value = 900;
  noiseFilter.Q.value = 0.7;
  const noiseGain = ctx.createGain();
  noiseGain.gain.value = 0.35;
  noise.connect(noiseFilter).connect(noiseGain).connect(master);
  noise.start(0);

  const rendered = await ctx.startRendering();
  const channels: Float32Array[] = [];
  for (let channel = 0; channel < rendered.numberOfChannels; channel += 1) {
    channels.push(new Float32Array(rendered.getChannelData(channel)));
  }
  return { sampleRate: rendered.sampleRate, numberOfChannels: rendered.numberOfChannels, channels };
}

/** Pure-JS pad used when Web Audio offline rendering is unavailable. */
function synthesiseFallback(durationSec: number, sampleRate: number): ProceduralBed {
  const frames = Math.ceil(durationSec * sampleRate);
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  const chord = [110, 164.81, 277.18, 440];
  for (let i = 0; i < frames; i += 1) {
    const t = i / sampleRate;
    let sample = 0;
    chord.forEach((frequency, index) => {
      const drift = 1 + Math.sin(t * (0.11 + index * 0.037)) * 0.05;
      sample += Math.sin(2 * Math.PI * frequency * t) * (0.2 / (index + 1)) * drift;
    });
    const envelope =
      Math.min(1, t / 0.6) * Math.min(1, Math.max(0, (durationSec - t) / 1.0));
    left[i] = sample * envelope * 0.5;
    right[i] = sample * envelope * 0.5;
  }
  return { sampleRate, numberOfChannels: 2, channels: [left, right] };
}
