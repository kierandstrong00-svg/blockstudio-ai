# Development Roadmap

> ⚠️ **SUPERSEDED IN PART (2026-12-27).** Milestones M1–M7 assumed host-side rendering. The milestone sequence is replaced by **[08 §18](08-phone-first-architecture.md#18-roadmap-after-m1)**, whose M1 is a device benchmark gate. M0 (contracts, CI, licence guardrails) still applies as written, and every acceptance-criteria and Definition-of-Done practice here carries over unchanged.
**Date:** 2026-12-27 · **Basis:** [01 Architecture](01-architecture.md), [02 Open-Source Audit](02-open-source-audit.md)
**Effort figures** assume one experienced full-stack engineer working full-time. They are estimates, not commitments — the acceptance criteria are the commitment.

---

## 0. Sequencing principle

> **Prove the riskiest thing end-to-end in week 3, not month 4.**

The riskiest thing is *not* the UI, the story model, or the characters. It is: **can a CPU-only box turn a three.js scene into a good-looking 1080×1920 MP4 at a speed a human will tolerate?** If that answer is "no", everything else is wasted work.

So M1 is a deliberately ugly **vertical slice**: one hard-coded character, one room, one 15-second hard-coded timeline, 30 fps, real encoder, real QA. No LLM. No UI beyond a button. If M1 lands, the project is de-risked. If M1 misses its performance target, we change resolution/post-stack *before* building content systems on top of a false assumption.

Three rules that follow from that:
1. **No horizontal layer is built before a vertical slice through it exists.**
2. **Every milestone ends with a rendered MP4 that a human watches.** Not tests passing — a video.
3. **Nothing is "done" with a placeholder.** If a feature is stubbed, it is marked `stub` in the UI and in `docs/STATUS.md`.
4. **Every milestone stays £0 and provider-neutral.** No implementation may assume a specific host, a metered service, or a payment card. If a feature cannot be built within that, it does not get built — it goes on the deferred list with its trigger.

---

## 1. Milestone overview

| # | Milestone | Duration | Ends with |
|---|---|---|---|
| **M0** | Foundations & guardrails | 1 wk | CI enforcing contracts + licence policy |
| **M1** | **Vertical slice: scene → MP4** | 2–3 wk | A real 15 s video, measured performance |
| **M2** | Character & performance system | 3 wk | 4 distinct characters, animated, consistent |
| **M3** | Voice, lip-sync, subtitles, mix | 2–3 wk | Talking characters with burned-in captions |
| **M4** | Story engine & show compiler | 2–3 wk | Idea → 15/30/60/90 s timelines, unattended |
| **M5** | Cinematography & look development | 3 wk | Videos that look *designed* |
| **M6** | Product surface | 3 wk | Usable mobile app, private auth, library |
| **M7** | QA hardening & reliability | 2 wk | Doesn't break; fails loudly when it must |

**Total: ~18–20 weeks.** A working end-to-end demo exists at **week 3–4** (M1) and a genuinely useful product at **~week 12–13** (M4).

---

## M0 — Foundations & guardrails (1 week)

**Goal:** make it impossible to accidentally build the wrong thing.

Deliverables:
- pnpm monorepo, TypeScript strict, ESLint + Prettier, Vite + React + Tailwind + shadcn skeleton, Fastify skeleton, Docker dev compose.
- `packages/contracts` with `StoryRequest`, `StoryPlan`, `CharacterBible`, `Timeline` Zod schemas + JSON Schema export.
- `packages/contracts/providers.ts`: the **`RenderProvider` interface, `RenderOrder`, `ProviderCapabilities`** — defined before any renderer exists, so no provider detail can leak into the core later ([06 §5](06-zero-cost-architecture.md#5-renderprovider--the-modularity-requirement)).
- **Zero-cost guardrail in CI:** a dependency or service that requires a payment card to start fails the build (R2, Cloud Run, Fly, Oracle and friends are on the blocklist).
- CI (GitHub Actions): typecheck, lint, unit tests, contract tests, **licence policy check** against `third-party/policy.json`.
- ESLint rule: `packages/compiler` may not import `three`/`fs`/`fetch`; `packages/engine` may not import `react`; `Math.random`/`Date.now` banned outside an injected clock.
- `docs/STATUS.md` — the single honest source of what works vs. is stubbed.

**Exit gate:** CI fails if someone adds a dependency that isn't in the allowlist **or that requires a card**. The schemas compile to JSON Schema and round-trip a sample `Timeline`. The `RenderProvider` interface compiles with a `local` adapter stub that throws `not_implemented`.

---

## M1 — Vertical slice: scene → MP4 (2–3 weeks) 🔴 **highest risk**

**Goal:** answer the throughput question with measurement, not opinion.

Deliverables:
- `packages/engine`: stage, one lighting rig, one box character (static pose is acceptable), Catmull-Rom camera path, post stack (tonemap + bloom + grain).
- `packages/render`: Playwright launcher with determinism flags, `tick(n)` frame pump, PNG-over-stdin into ffmpeg, encode to 1080×1920 H.264.
- `packages/qa`: ffprobe + blackdetect + freezedetect + ebur128 gates, JSON report.
- **`local` provider**: the first `RenderProvider` implementation, wrapping the frame pump so M1 already exercises the abstraction rather than a direct function call.
- CLI: `pnpm render --timeline ./fixtures/slice.json` (routes through the provider interface).
- A benchmark harness writing `bench/render-<date>.json`: ms/frame by post stack, throughput by duration.

**Acceptance criteria:**
| Check | Target |
|---|---|
| 15 s video renders end-to-end unattended | yes, one command |
| Output is 1080×1920, 30 fps, `yuv420p`, faststart | verified by ffprobe gate |
| 90 s render on 4 vCPU, standard post stack | **≤ 13 min** (target ≤ 10 min) |
| Frame-times stable (p95 ≤ 1.5 × median) | no pathological frames |
| Re-render of the same timeline | ≥ 99.5% frames identical by SSIM |
| No frames written to disk | confirmed by I/O profiling |
| Render ran **through `RenderProvider`**, not a direct call | swapping the provider touches one adapter |
| Zero components requiring a payment card | audited in the M0 guardrail |

**Explicit non-goals:** any UI, any LLM, any character animation, any audio.

**Exit gate:** a human watches the 15 s MP4 and says "yes, that's cinematic enough to build on". **If the render is slow or looks bad, stop and fix it here.** This is the whole point of the milestone.

**If we miss the performance target**, apply in order: DOF only on close-ups → 720×1280 + lanczos upscale → fewer SSAO samples → WebCodecs transport → a second local machine running a second `local` provider instance. Document which lever was pulled and why. **Do not** solve performance by renting compute — that breaks the £0 constraint, which is a product requirement, not a preference.

---

## M2 — Character & performance system (3 weeks)

**Goal:** characters that are distinct, consistent and alive.

Deliverables:
- `buildCharacter(bible)` → cached GLB: parametric body, 12 outfit archetypes, accessory slots, face decal atlas.
- Shared `r15-lite` skeleton; base clip library (idle, walk, run, sit, reach, turn); licence-clean (authored in-house — see [ADR-0002](adr/0002-original-blocky-ip.md)).
- Additive gesture layer with the 24-action closed vocabulary; 8-gesture minimum for v1.
- Foot IK + locomotion solver (no foot sliding) driven by `Timeline.blocking`.
- Blink/idle micro-motion (seeded).
- Character builder UI page (internal, dev-only) to author and export `CharacterBible` JSON.

**Acceptance criteria:**
- Four characters, rendered in three different locations, are recognisably the same four characters → verified by continuity QA (pHash drift under threshold) **and** by a human.
- Zero foot sliding in a walk-across shot (measured: foot world position variance during plant < 2 mm).
- `buildCharacter` is byte-identical across runs (GLB hash stable).
- Same `Timeline` + same seed → identical frames (SSIM ≥ 0.995).
- Gesture vocabulary: every `ActionId` produces a visible, non-broken motion; an unknown id **fails validation**.

---

## M3 — Voice, lip-sync, subtitles, mix (2–3 weeks)

**Goal:** characters that speak, audibly and legibly.

Deliverables:
- TTS driver (Kokoro primary, sherpa fallback) with per-sentence synthesis and voice selection from `CharacterBible`.
- faster-whisper word timings, snapped to known sentence boundaries.
- Rhubarb subprocess integration → viseme track; morph-weight mapping; emotion layer.
- ASS generator with karaoke tags, style packs, safe-zone enforcement, pre-burn overflow measurement.
- ffmpeg mix graph: dialogue chain, music ducking, SFX placement, `loudnorm −14 LUFS / −1 dBTP`.
- Procedural SFX v1 (whoosh, thud, pop, riser) + a small CC0 music bed library with attribution manifest.

**Acceptance criteria:**
- A 30 s scene with three dialogue lines: audio, lip-sync and captions all land on the same frames (±1 frame).
- QA passes: −14 ±1 LUFS, TP ≤ −1 dBTP, no subtitle overflow, mouth idle < 5% of silence frames.
- Two characters in one scene have audibly distinct voices.
- Every shipped asset has a licence entry; `ATTRIBUTIONS.md` generated and complete.
- Human judgement: "the mouth looks like it's saying the words."

**Honest quality note:** viseme animation reads as correct at phone scale; it is not phoneme-accurate. If a reviewer expects photoreal lip-sync, the expectation needs resetting, not the code.

---

## M4 — Story engine & show compiler (2–3 weeks)

**Goal:** the actual product loop, unattended: idea → video.

Deliverables:
- Ollama integration, two-call prompting (outline → scenes), JSON-Schema constrained decode, repair loop (max 2), content screen.
- `packages/compiler`: duration budgeting, scene/shot allocation, shot-grammar rules, blocking solver in staging areas, camera solving, timeline emission, all frame-quantised.
- Golden-file tests: 12 fixed `StoryPlan` fixtures → 12 `Timeline` snapshots, diffed in CI.
- Full pipeline wiring: pg-boss stages with retry/timeout/idempotency; SSE progress.
- All four durations working: 15/30/60/90.

**Acceptance criteria:**
- 20 consecutive unattended runs from typed idea to MP4, distinct ideas → **≥ 18 succeed** (90%), and every failure is classified with an actionable reason.
- Compiler is pure: unit tests run with no filesystem/network, in < 2 s.
- Compiler rejects malformed plans in all 15 seeded negative cases (no silent recovery).
- A 90 s plan never exceeds 32 shots or 22 lines; budgets respected within ±1.5 s per scene.
- Human judgement: "the story makes sense and has a shape."

**Risk concentration:** a 7B local model on 90 s arcs is the weakest link (§4). Mitigations: outline-first structure, repair loop, the storyboard editor in M6 so a human can fix one scene cheaply.

---

## M5 — Cinematography & look development (3 weeks)

**Goal:** move from "technically correct" to "doesn't look generated".

Deliverables:
- Shot solver v2: focal-length table by shot size, eye-line, over-the-shoulder framing, rack focus, whip-pan + motion blur, crane/orbit splines.
- 12 location kits kit-bashed from CC0 packs, each with staging areas + camera-allowed regions.
- 5 lighting rigs + IBL from CC0 HDRIs; per-style-pack 3D LUT.
- 3 style packs (e.g. *bright-playful*, *moody-cinematic*, *retro-film*) end-to-end: palette + light + LUT + subtitle skin + music character.
- Set-dressing variety rules (seeded prop scatter within valid zones) so two scenes in the same room don't look identical.

**Acceptance criteria:**
- Blind test: 10 rendered stills vs. 10 stills from comparable blocky 3D content — a viewer cannot reliably tell which pipeline is ours.
- 180° rule and shot-size-alternation violations: 0 across 20 generated timelines (automated check).
- No camera-inside-geometry or wall-clipping across 50 generated timelines (automated: raycast from camera, occlusion check).
- Mean per-frame time stays within the M1 budget after adding the new post stack.

---

## M6 — Product surface (3 weeks)

**Goal:** a phone-first app a real person can use.

Deliverables:
- Screens: Idea, Storyboard (with per-scene regenerate), Preview, Export/progress, Library.
- Better Auth: email OTP + allowlist, owner-scoped queries, rate limits, presigned media URLs.
- Live 3D preview at reduced pixel ratio, plus graceful degradation on WebGL2-less/low-end devices.
- SSE job progress, QA report viewer with failure thumbnails, download + delete.
- PWA: installable, offline shell, resume-safe.
- Accessibility pass: contrast, focus order, 44 px touch targets, reduced-motion path.

**Acceptance criteria:**
- Full flow on a real mid-range Android phone over 4G: idea → download, no horizontal scrolling, no jank > 200 ms on tap.
- Closing the tab mid-render and reopening shows correct progress (server truth, not client state).
- A second account cannot read the first account's project, render, or media URL (test: 8 negative-path cases).
- Lighthouse mobile performance ≥ 85 on the app shell; preview frame rate ≥ 24 fps on a 4-year-old device at reduced DPR.

---

## M7 — QA hardening & reliability (2 weeks)

**Goal:** it fails loudly, cheaply and recoverably.

Deliverables:
- Complete QA gate set (11 gates, architecture §7.10), critical/advisory policy, UI surfacing.
- Failure taxonomy wired to user-facing messages and suggested actions.
- Chaos tests: kill the worker mid-render; fill the disk; corrupt a content-addressed asset; simulate an LLM timeout; power-cycle the home node mid-job. Each must produce a classified failure and no orphaned state.
- Retention/GC job: intermediates deleted, finals expired at 30 days, orphan sweep.
- Operational runbook: how to re-render, how to reproduce a bug from a timeline hash, how to rotate secrets.

**Acceptance criteria:**
- All 5 chaos scenarios produce a classified failure, no zombie jobs, no leaked storage.
- Re-running any failed stage is idempotent (no duplicate artifacts, no double charge of CPU).
- Any produced MP4 can be reproduced from its stored metadata + timeline hash.
- 30 unattended runs: ≥ 27 succeed; the 3 failures are explained by their taxonomy codes, none silent.

---

## 2. What ships when

| Week | What the user can actually do |
|---|---|
| 3–4 | Nothing useful — but the pipeline demonstrably produces a video. **Decision point.** |
| 7 | Author characters in JSON; watch them animated in a rendered short. |
| 10 | Watch characters speak with captions and music. |
| 13 | Type an idea, get a 30 s video, unattended. **First genuinely useful build.** |
| 16 | Videos that look deliberately art-directed; pick a style pack. |
| 19 | Use it on a phone, privately, with a library of past renders. |
| 20 | Trust it not to silently produce garbage. |

---

## 3. De-scoping order (if time runs short)

Cut from the bottom. Each cut is a real product decision, not a silent failure:

1. Style packs 3 → 1
2. Location kits 12 → 6
3. Gesture vocabulary 24 → 10
4. 90 s duration → 15/30/60 only
5. Procedural SFX → CC0 library only
6. Storyboard editing → single "regenerate whole video"
7. Live 3D preview → still frames + final render only
8. Library/history → download-only

**Never cut:** the QA gate, the determinism guards, the licence checks, or the "no placeholders" rule. Those are the difference between a product and a prototype.

---

## 4. Risk register

| # | Risk | L | I | Mitigation | Early warning |
|---|---|---|---|---|---|
| R1 | **CPU render too slow to feel usable** | Med | **Critical** | M1 measures it first; levers list (res/effects/transport/vCPU) pre-agreed | 90 s render > 15 min at M1 |
| R2 | Local 7B LLM writes weak 90 s arcs | **High** | High | Outline-first structure; compiler enforces shape; per-scene regenerate; upgrade path to larger model or hosted free tier is config-only | Blind reading: stories feel shapeless |
| R3 | TTS voice quality is "robotic" | Med | High | Benchmark Kokoro vs. sherpa vs. Chatterbox/Zonos at M2; voices are a config choice, not an architecture | Users describe it as robotic |
| R4 | Character consistency drifts subtly | Med | High | Identity is a hash of a spec; continuity QA catches drift mechanically; byte-identical GLB cache | QA pHash warnings |
| R5 | Asset legal exposure (a CC-BY-NC item slips in) | Med | **Critical** | Manifest requires licence per asset; build fails without it; CC0-only default for audio | An asset without metadata appears |
| R6 | Scope creep into "any environment / any character" | **High** | High | Closed vocabularies by design (§7.5); ADR required to widen | A request to add a 13th location "just this once" |
| R7 | three.js/Chromium upgrade changes look | Med | Med | Exact pins + locked Chromium build; re-render comparison gate; upgrade is a deliberate, tested event | QA SSIM drops after a dependency bump |
| R8 | A "free" provider adds a card requirement or new terms | **High** | Med | Zero-cost guardrail in CI; nothing external is load-bearing; R2 already demonstrated the risk by adding a card requirement to its free tier | Pricing/terms page change |
| R9 | Roblox-adjacent IP complaint if published | Low | **Critical** | [ADR-0002](adr/0002-original-blocky-ip.md): original assets, no marks, no name in listing | A platform flag or takedown |
| R10 | Single-machine failure domain | Med | Med | Local backups + off-site copies of the DB/character JSON; masters regenerable from `Timeline` ([06 §9](06-zero-cost-architecture.md#9-backup-the-part-that-makes-0-responsible)); restore drill each milestone | A restore that has never been tested |
| R11 | **No machine capable of rendering** (the £0 plan's one hard dependency) | Low | **Critical** | Confirmed at M1 against the benchmark; if hardware is absent, the plan cannot be delivered at £0 and that is stated plainly rather than quietly relaxing the budget | M1 can't hit the throughput target on available hardware |
| R12 | GitHub reintroduces the self-hosted runner fee it postponed | Med | Low | `local` provider is the default, so self-hosted Actions is optional; switching is config-only | A GitHub pricing announcement |
| R13 | A "free" provider changes terms or adds a card requirement | **High** | Med | Zero-cost guardrail in CI; nothing external is load-bearing; R2 already demonstrated this risk | Pricing/terms page change |

L = likelihood, I = impact.

---

## 5. Definition of Done (every milestone)

A milestone is not done unless all of these are true:

1. A human has **watched** the output video, not just read a green test run.
2. Automated acceptance criteria above are encoded as **tests in CI** — not a checklist someone remembers.
3. `docs/STATUS.md` is updated with what is real, what is `stub`, and what is deliberately missing.
4. Any new dependency is in `third-party/policy.json` with a verified licence.
5. No `TODO` in a shipped path — it goes in an issue or it doesn't exist.
6. If a decision was made that a future engineer would question, there is an **ADR** explaining it.
