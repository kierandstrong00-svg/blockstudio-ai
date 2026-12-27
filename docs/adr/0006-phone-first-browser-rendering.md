# ADR-0006 — Phone-first, browser-native rendering

**Status:** Accepted · **Date:** 2026-12-27 · **Deciders:** Product, Architecture
**Supersedes:** [ADR-0001](0001-headless-chromium-frame-stepping.md) (host rendering), [ADR-0005](0005-zero-cost-home-first-infrastructure.md) (home server), and §8 of [01 Architecture](../01-architecture.md)
**Keeps:** [ADR-0002](0002-original-blocky-ip.md) (original IP), [ADR-0003](0003-typescript-first-no-polyglot-services.md) (TypeScript-first), [ADR-0004](0004-render-provider-abstraction.md) (provider abstraction, reinterpreted below)

## Context

The previous three revisions assumed a computer: a VPS, then a home server, then a home server with a self-hosted CI runner. The operator has **only an Android phone**. No desktop, no laptop, no Termux, no local Node process, no server of any kind, no payment card.

That invalidates: headless Chromium driven by Playwright, FFmpeg as a subprocess, Rhubarb Lip Sync, Ollama, Tailscale, pg-boss and Postgres. It also invalidates the mental model — the phone was a thin client and is now the entire renderer.

The question this ADR has to answer is not "what is nicer" but "is rendering 90 seconds of 3D video in an Android browser honest, or is it a fiction we will regret in month two?"

## Decision

**Render on the device, in the browser, with WebCodecs — and treat every render as a resumable job rather than an atomic operation.**

Six decisions in one:

1. **Renderer:** three.js in a **Web Worker** on `OffscreenCanvas` with WebGL2, driven by an explicit `tick(frameIndex)` loop — never `requestAnimationFrame`, which stops when the tab is hidden.
2. **Encoding:** WebCodecs `VideoEncoder` (`avc1.*`, hardware) + `AudioEncoder` (`mp4a.40.2`), negotiated at runtime with `isConfigSupported()`. Container: **`mp4-muxer` (MIT)** with a chunked `StreamTarget` into IndexedDB.
3. **Narration + lip-sync:** **HeadTTS (MIT)** — Kokoro ONNX in a Worker, emitting PCM plus phoneme timestamps and 15 Oculus visemes. Replaces both a server-side TTS engine and the native Rhubarb aligner.
4. **Default resolution 720×1280**, 1080×1920 available on request, no fixed ceiling. Bitrate ~3 / ~6 Mbps.
5. **Durability by design:** checkpoint to IndexedDB every 30 frames with a keyframe at each boundary; resume from the last checkpoint after freeze, discard, OOM or reboot.
6. **No server, ever:** static bundle on Cloudflare Pages (private repo, no card); all state in IndexedDB; the only network calls are the app's own asset loads and, optionally, a user-supplied LLM key.

`ADR-0004`'s abstraction survives with a changed meaning: the `RenderProvider` interface now has exactly one implementation, `in-browser`, and is retained only so the *scheduler* is separable from the *renderer* — it is no longer a compute-portability device, because there is nowhere to port to.

## Alternatives considered

| Option | Why rejected |
|---|---|
| **Cloud rendering via free CI** | GitHub Actions' terms confine hosted runners to the software project's own production/testing/deployment/publication. Rendering publishable story videos is the software's *output*. Outside the terms. |
| **Free tier VPS / PaaS** | Every viable one requires a payment card. Oracle "Always Free" wants a card for identity verification; Cloud Run wants a billing account; Fly/Render/Railway have no meaningful free CPU tier. |
| **Colab / Kaggle free GPU** | Terms require interactive/ML use; automation is disallowed. |
| **Termux on the phone** (FFmpeg + Node locally) | Explicitly excluded by the brief, and would still not give a browser UI. |
| **`MediaRecorder` + `captureStream`** | Real-time-bound: a 90 s video takes ≥90 s and cannot render faster than playback; frame timing is subject to jitter; no frame-accurate control. Fine as a last-resort fallback, never as the primary path. |
| **`ffmpeg.wasm` as the encoder** | ~30 MB payload, needs COOP/COEP headers a static host cannot set, and 3–10× slower than the device's hardware encoder — to duplicate functionality WebCodecs already provides natively. Retained as a lazy escape hatch only. |
| **MediaBunny instead of mp4-muxer** | MPL-2.0, and its AAC extension is described as based on libavcodec — an LGPL/GPL ancestry we do not want in a shipped bundle when the browser's own AAC encoder is free. |
| **React-Three-Fiber** | A reconciler we do not need for a deterministic offline renderer, and it complicates running the engine inside a Worker without React. |
| **Server-assisted rendering with a user-provided key** | No server exists, and inventing one reintroduces hosting, auth and a card. |

## Consequences

**Positive**
- **The £0 constraint becomes almost trivially satisfied** — no compute to rent, no storage to pay for, no egress, no quotas. The only marginal cost is the phone's battery.
- **Privacy is structural.** No backend means no database to breach; projects never leave the device. A leaked URL exposes the software, not the work.
- **No media pipeline to maintain.** WebCodecs + a muxer replaces a container of native binaries, so there is no GPL obligation, no FFmpeg build flags, no Chromium pinning.
- **Resumability is now a feature, not a workaround** — the same checkpointing that survives a discarded tab also survives a reboot, which is strictly better UX than the server design it replaced.

**Negative — and these are the honest costs**
- **Throughput ceiling.** ~2.5× slower than real time at 720p; 1080p 90 s takes minutes. Acceptable for async creation, unacceptable for "try ten variations".
- **The device is single-tasking.** Rendering occupies the phone; a 6-minute render is 6 minutes of not using the phone for anything else heavy.
- **Heat and battery.** Sustained GPU load warms the device and drains charge. Mitigated by pacing, not eliminated.
- **A much smaller dependency surface is available.** No native binaries, no Python, no CUDA — so every capability must be reachable from a browser API. HeadTTS was the difference between having narration and not.
- **720p is the realistic default**, which is a lower quality ceiling than the original 1080p plan.
- **Storage is fragile.** IndexedDB can be evicted; the phone can be wiped. Project export is the backup and must be automatic.

**Review triggers**
- M1 measures > 55 ms/frame at 720p on the target device → reduce default resolution, not the ambition.
- WebCodecs turns out to be broken/missing on the target browser → the whole premise must be revisited (this is why M1 is a gate, not a milestone).
- A future requirement genuinely needs 1080p+ at 90 s with heavy post → that is the point at which a paid render host becomes a deliberate, costed decision rather than a drift.
