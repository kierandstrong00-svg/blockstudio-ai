# BLOCKSTUDIO — M1 Device Proof

A benchmark harness, not the product. It answers one question: **can this phone
browser render a real 720×1280 MP4, at what speed, and can it survive being
interrupted?** Every number it shows is measured on the device. Nothing is
simulated, and nothing is estimated from another browser's results.

## Why this exists

The architecture in [`docs/08`](../../docs/08-phone-first-architecture.md)
assumes the export path works on a mid-range Android GPU. That assumption is the
single largest risk in the project: if 90 seconds of 720p cannot be produced on
the phone in a tolerable time, the whole phone-only product shape collapses. M1
exists to test that before any product code is written.

## Run it

```bash
cd apps/proof
npm install
npm run dev          # http://0.0.0.0:5173
```

`.npmrc` sets `ignore-scripts=true`. `@huggingface/transformers` depends on
`onnxruntime-node`, whose postinstall downloads a NuGet binary that the browser
build never uses; skipping lifecycle scripts keeps `npm install` working behind
restricted networks.

The server binds `0.0.0.0` and accepts any host header so it works behind a
forwarding proxy. Open it on the phone over **HTTPS** — WebCodecs, storage and
wake lock all require a secure context.

Other scripts:

| command | what it does |
| --- | --- |
| `npm run build` | production build into `dist/` |
| `npm run typecheck` | `tsc --noEmit`, strict |
| `npm run verify:mux` | muxes synthetic chunks and parses the MP4 box tree (runs in Node) |

## Deploying it (Cloudflare, free, no card)

The sandbox preview URL is session-scoped and dies when the sandbox recycles, so
it is not a valid place to run a gate test. Cloudflare's free plan needs no
payment details, has no bandwidth charge, and builds from a **private**
repository (GitHub Pages on a free account cannot).

### Settings that work as-is

| setting | value |
| --- | --- |
| Production branch | `arena/fe274760-blockstudio-ai` |
| Root directory | *(blank)* — or `apps/proof`; both work |
| Build command | `npm run build` |
| Build output directory | `dist` |
| Deploy command (Workers flow) | `npx wrangler deploy` |
| Non-production deploy command | `npx wrangler versions upload` |

`npm run build` at the repo root invokes `scripts/ci-build.mjs`, which installs
and builds `apps/proof` and mirrors the output to a repo-root `dist/`. That is
why the same output directory `dist` is correct whether Root directory is blank
or set to `apps/proof`.

Both configurations are verified against a clean clone:

| Root directory | Build command | Output produced |
| --- | --- | --- |
| *(blank)* | `npm run build` | `dist/` at repo root + `apps/proof/dist` |
| `apps/proof` | `npm run build` | `apps/proof/dist` (= `dist` relative) |

### Why the first attempt failed

`cd apps/proof` can only fail when either:

1. **The wrong branch was built.** `main` contains a single `README.md`; the app
   lives on `arena/fe274760-blockstudio-ai`. A fresh project defaults its
   production branch to the repository default (`main`).
2. **Root directory was set to `apps/proof`**, so the command already starts
   inside the app and the path resolved to `apps/proof/apps/proof`.

`scripts/ci-build.mjs` removes both failure modes: it resolves paths from its
own location rather than the working directory, and it prints an explicit
"wrong branch" message instead of a bare `cd` error.

### Workers-with-static-assets flow

`wrangler.toml` at the repo root declares `assets.directory = "./dist"`, which
matches the mirrored output, and names the Worker `blockstudio-m1`. If the
Cloudflare project was created under a different name, the two must be made to
match before the deploy command will succeed.

`public/headtts/` is generated during the build by `scripts/sync-headtts.mjs`,
not committed, so a CI checkout has nothing stale to serve.

## The six M1 criteria and how to produce each

Work down the page. The report JSON at the bottom collects everything.

1. **A genuine 720p MP4.** Press *Render 720p MP4*. The file appears in a
   `<video>` element and downloads via *Save MP4 to device*. It is muxed by
   `mp4-muxer`, not captured by `MediaRecorder`.
2. **Playback on the phone.** Play the result inline, then save it and open it
   from the gallery / Files app. Answer *Did the video actually play?*
3. **ms/frame + projected 90 s.** Read directly off the result panel. The
   projection is `ms/frame × 2700`, using the measured rate rather than a guess.
4. **Interruption + resume.** While rendering, press **Kill worker** — this calls
   `worker.terminate()` with no cleanup, which is as close as a web page can get
   to a tab being killed. The page then reads the last durable checkpoint from
   IndexedDB and offers *Resume from N*. Resuming starts a brand-new worker at
   that exact frame and must produce a playable file.
5. **HeadTTS with working viseme timestamps.** Press *Synthesise*. The first run
   downloads the model (tens of MB). Then press *Play*: the preview character's
   mouth is driven by the returned visemes, so real lip-sync data is visible, and
   the viseme strip shows `viseme·startMs`.
6. **Browser compatibility report.** The top panel is generated from live
   `isConfigSupported()` probes, not user-agent sniffing, and the JSON contains
   the raw results for every candidate codec.

## What is verified locally, and what only the phone can prove

Honest split, because it matters for how much weight to put on any of this.

**Verified in this repo (no browser needed):** strict typecheck, production
build, every module resolving through Vite, and the MP4 mux path — 16 assertions
over a parsed box tree covering fast-start ordering, both track handlers, movie
duration, the silent-video degradation path, and a render split by an
interruption muxing to the same duration as an uninterrupted one.

**Not verified anywhere yet:** WebGL2-in-worker, `VideoFrame` capture from an
`OffscreenCanvas`, hardware H.264 encoding, AAC encoding, real thermals, and
whether HeadTTS runs at a usable speed on a phone. There is no browser binary in
the development sandbox, so these can only come from the device.

## Known limitations, stated up front

- **`fastStart: 'in-memory'`** keeps every chunk in memory at finalisation. Fine
  at 5–15 s; at 90 s (~34 MB) it needs to move to a stream target. Not fixed yet
  because M1 does not need it.
- **Single-threaded engine.** One worker, no parallel chunk rendering. Real
  throughput may improve later by splitting the timeline, which depends on the
  numbers this produces.
- **Mid-render keyframes are forced every 30 frames** so a resume always lands on
  a keyframe. This costs a little bitrate; it is what makes checkpointing exact.
- **The scene is a stand-in.** Blocky character, one room, fixed camera, one
  procedural audio bed. Visual quality is not the point of M1 — it exists to be
  expensive enough to measure.
- **Model licence not yet confirmed.** HeadTTS's npm package is MIT, but the
  licence of the *model weights* on Hugging Face has not been verified (that host
  is unreachable from the development sandbox). This is a hard gate before any
  narration ships in a published video.
- **Audio is 128 kbps AAC stereo** and only included when `mp4a.40.2` probes as
  supported; otherwise the file is silent video rather than a broken file.

## Layout

```
src/
  lib/capabilities.ts     live capability probing (codecs, worker GPU, storage)
  lib/capabilityWorker.ts probe worker: does WebGL2 work off the main thread?
  engine/character.ts     parametric block character + deterministic pose
  engine/engine.ts        scene, lighting, camera path; frame-index in, pixels out
  engine/postfx.ts        vignette overlay pass
  render/protocol.ts      UI <-> worker messages
  render/chunkStore.ts    IndexedDB chunk store + checkpoint records
  render/renderWorker.ts  the export loop: render, encode, persist, checkpoint
  render/mux.ts           pure MP4 assembly (Node-testable)
  render/renderClient.ts  worker lifecycle, cancel, hard kill
  audio/procedural.ts     royalty-free synthesised bed (no Content ID exposure)
  tts/headtts.ts          HeadTTS wrapper + viseme -> mouth weight mapping
  ui/                     capability panel, live preview
scripts/
  sync-headtts.mjs        copies HeadTTS modules to public/ (verbatim, not bundled)
  verify-mux.mjs          Node-side mux verification
```

Three deliberate design choices worth knowing when reading the code:

- **The engine is host-agnostic.** The same module renders the preview on the UI
  thread and the export in the worker. It never reads the clock — `renderFrame(n)`
  is a pure function of the frame index, which is what makes resume exact.
- **HeadTTS is served verbatim from `public/`**, not bundled. Its worker
  dynamically imports `./language-<lang>.mjs` — a computed path — and pulls
  transformers.js from a CDN at runtime, so bundling it would break both.
- **Chunks are persisted as they are produced**, not held until the end. A killed
  tab loses at most one checkpoint window.

## Third-party

`@met4citizen/headtts` 2.0.0 (MIT, licence copied to `public/headtts/LICENSE`),
`mp4-muxer` 5.2.2 (MIT), `three` 0.188.0 (MIT), `idb` 8.0.4 (ISC), React 19 (MIT),
Vite 7 (MIT).
