# ADR-0003 — TypeScript-first application; native subprocesses allowed; no polyglot services

**Status:** Accepted · **Date:** 2026-12-27 · **Deciders:** Architecture
**Supersedes:** —

## Context

The conventional stack for this product would be a React frontend, a Node API, and a **Python ML service** for TTS, alignment and any future models. Python has the better ML ecosystem.

But every one of our actual ML needs is reachable from Node today:

| Need | Node-reachable option | Verified |
|---|---|---|
| Neural TTS | `kokoro-js` (ONNX Runtime) | Apache-2.0 |
| TTS fallback | `sherpa-onnx` Node addon | Apache-2.0 |
| Visemes | Rhubarb CLI (C++ binary) | MIT |
| Word timings | `whisper.cpp` Node bindings | MIT |
| LLM | Ollama HTTP API | MIT |

A second runtime is not free: a second dependency manager, a second CI matrix, a second deploy unit, schema drift between two definitions of `Timeline`, and a class of bug that only exists at the boundary.

## Decision

**All application code is TypeScript.** One language across app, API, workers, compiler, engine, and tests.

- **Native binaries are permitted as subprocesses** over documented argv/stdin/stdout contracts: `ffmpeg`, `ffprobe`, `rhubarb`, `whisper-cli`. They are pinned versions in the worker image, and their outputs are validated at the boundary (never trusted blindly).
- **No long-lived polyglot service.** No Python HTTP service, no sidecar container speaking gRPC.
- **One documented escape hatch:** if `faster-whisper` proves materially better than `whisper.cpp` for word timing, it runs as a **short-lived CLI subprocess** (Python present in the worker image, `uv`-managed, pinned) — never as a service. That is an exception to "TypeScript-first", not to "no polyglot services".

Mitigation for the obvious gap: any future exotic preprocessing (e.g. a bespoke audio model) gets the same treatment — a batch CLI with a file-in/file-out contract — until there is a demonstrated reason to justify a service.

## Alternatives considered

| Option | Why rejected |
|---|---|
| **Python FastAPI ML service** | Commits us to two runtimes, two deploy units and a serialisation boundary between them, for capabilities that Node already reaches. The boundary bugs would outweigh the library convenience at this scale. |
| **Python everything** (API + engine in Python) | Would abandon the richest 3D-in-browser ecosystem (three.js) and the shared engine module that makes previews truthful. Not viable. |
| **Rust service for render orchestration** | No performance need — the bottleneck is rasterisation, not orchestration. Pure cost. |
| **WASM-everything (no native binaries)** | ffmpeg.wasm is 3–10× slower than native ffmpeg; Rhubarb and whisper.cpp have no good WASM story. Would miss the throughput target in [01 §10](../01-architecture.md#10-throughput-budget-the-hard-constraint). |

## Consequences

**Positive**
- `packages/contracts` is the single definition of `Timeline`, shared by browser, API, worker and tests. Schema drift becomes impossible rather than unlikely.
- One toolchain, one lockfile, one CI pipeline, one deploy path. A solo engineer can hold the whole system in their head.
- Subprocess boundaries are *visible* and testable — a fixture WAV in, a fixture JSON out.

**Negative**
- Some Python ML libraries are simply unavailable; we are restricted to what has an ONNX export or a CLI. Accepted: our model set is small and stable.
- The worker image carries native binaries, so image size grows (~300–500 MB with Chromium + ffmpeg). Mitigated by a multi-stage build and separate API/renderer images.
- If we ever need to *train* or fine-tune, that work happens outside this repo as an offline step producing an ONNX artefact. That is the correct boundary regardless of language.

**Review trigger:** revisit if three or more genuinely-needed capabilities require a Python service. Then the right answer is a queue-backed batch job, not a synchronous service.
