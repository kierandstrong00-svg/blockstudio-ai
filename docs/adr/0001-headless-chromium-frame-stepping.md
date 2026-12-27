# ADR-0001 — Render frames via headless Chromium with explicit frame stepping

**Status:** Accepted · **Date:** 2026-12-27 · **Deciders:** Architecture
**Supersedes:** —

## Context

We must turn a three.js WebGL scene into a frame-exact 1080×1920 H.264 video on a **CPU-only** server (free tiers have no GPU), and the same scene must render identically in the phone's live preview.

Every option in this space has a known failure mode, and choosing wrong here is expensive to undo — the renderer is the spine of the product.

## Decision

Drive **headless Chromium via Playwright**, with the engine exposing a pure `tick(frameIndex)` entry point. Capture each frame as PNG and pipe it into `ffmpeg` over stdin. Never rely on wall-clock animation.

Determinism controls:
- Launch flags: `--use-gl=angle --use-angle=swiftshader --disable-frame-rate-limit --disable-background-timer-throttling --force-device-scale-factor=1 --hide-scrollbars --mute-audio`.
- Engine takes an injected `Clock`; `frame / fps` is the only time source.
- `renderer.setPixelRatio(1)`; all textures awaited before frame 0; `renderer.compile()` warm-up.
- Pinned three.js (exact) and a pinned Chromium build, both recorded in render metadata.

## Alternatives considered

| Option | Why rejected |
|---|---|
| **headless-gl** (`gl` npm) | No detectable licence file in the repo (`NONE`) — legally unusable until clarified — and effectively unmaintained with weak WebGL2 parity. Would also fork the renderer away from the browser preview, guaranteeing preview/render drift. |
| **CDP screencast** (`Page.startScreencast`) | Timing-dependent and drops frames under load. Produces subtly janky video that passes review at 360p and fails on a phone. The classic trap in this space. |
| **Remotion** | Conditional licence (paid above 3 employees) and a React/2D compositing model. Wrong shape for a frame-indexed WebGL pipeline. |
| **Revideo / Motion Canvas** | MIT and genuinely close, but their generator-based 2D scene model would fight our pre-compiled timeline. We adopted the *pattern* (headless browser + deterministic stepping + ffmpeg), not the code. |
| **Write PNGs to disk, then encode** | A 90 s video is ~2,700 frames; at 1.5–2.5 MB each that is 4–7 GB of transient I/O per render. Streaming over stdin removes the disk pressure and the cleanup problem entirely. |

## Consequences

**Positive**
- One engine, two hosts → previews are truthful by construction.
- Real WebGL2: post-processing, instancing, morph targets, all available.
- No frames ever hit disk or object storage.
- Deterministic to the toolchain, and the toolchain is recorded.

**Negative**
- A Chromium per render: ~400 MB RSS baseline, plus scene memory. Renders are heavyweight processes, not threads.
- Slower than native: PNG encode ~60–120 ms/frame on top of raster **[EST]**.
- Determinism is scoped to a pinned Chromium/three.js pair; a browser upgrade can shift rounding. Mitigated by the re-render SSIM gate.

**Follow-ups**
- M3: evaluate WebCodecs `VideoEncoder` in-page to skip PNG entirely (target 5–15× less transport overhead); keep PNG as the fallback path.
- M1 benchmark must publish ms/frame so the throughput model in [01 §10](../01-architecture.md#10-throughput-budget-the-hard-constraint) becomes measured fact.
