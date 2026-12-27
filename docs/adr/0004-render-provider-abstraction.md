# ADR-0004 — Render work is submitted to a `RenderProvider`, never to a host directly

**Status:** Accepted · **Date:** 2026-12-27 · **Deciders:** Architecture
**Relates to:** [ADR-0001](0001-headless-chromium-frame-stepping.md) (how a frame is rendered), [ADR-0005](0005-zero-cost-home-first-infrastructure.md) (where)

## Context

ADR-0001 decided *how* frames are produced. This ADR decides *where the work is dispatched from the application's point of view* — a separate question that was previously conflated.

The conflation was a real cost. The v1 architecture had the renderer scheduled by a local queue, with the deployment target (a VPS) baked into the deployment docs. When the requirement changed to a £0 budget, the rendering *mechanism* was unaffected, but the *host model* had to change — and the plan we had written assumed one host. Adding GitHub Actions, a second local machine, or a GPU box later would have meant touching the API, the worker and the deployment scripts.

The operating budget is now a hard product requirement, and it may still evolve (a £0 plan today, a rented GPU if 4K is ever needed). Provider assumptions must not be load-bearing.

## Decision

Every render is a **`RenderOrder` submitted to a `RenderProvider`**. The interface lives in `packages/contracts/providers.ts` and is defined *before* any implementation exists (M0).

```ts
interface RenderProvider {
  readonly id: ProviderId;
  capabilities(): ProviderCapabilities;
  submit(order: RenderOrder): Promise<ProviderJobRef>;
  poll(ref: ProviderJobRef): Promise<ProviderJobState>;
  cancel(ref: ProviderJobRef): Promise<void>;
  fetchArtefacts(ref: ProviderJobRef): Promise<RenderArtefacts>;
}
```

Five rules make it real rather than decorative:

1. **Providers are job-level, not frame-level.** The application never drives frames; it submits a self-contained order and collects artefacts. The frame pump ([01 §7.9](../01-architecture.md#79-render-pipeline--packagesrender)) lives *inside* the provider.
2. **The unit of work is the `Timeline`** — already fully self-describing and frame-exact ([01 §6.6](../01-architecture.md#66-timeline--the-compiled-frame-exact-artifact)). No provider ever receives LLM output or executes application logic.
3. **Providers run the same OCI image, pinned by digest.** `order.engineImage` is a digest, not a tag. The container is the portability contract; the abstraction is not a promise the container can't keep.
4. **Assets are content-addressed** (`sha256 → blob`), so any provider can materialise them without knowing our storage layout.
5. **Nothing provider-specific enters core packages** — no SDK imports, no vendor URLs, no bespoke retry semantics outside the adapter. Enforced by lint, like the other boundaries ([01 §5](../01-architecture.md#5-repository-layout)).

`ProviderCapabilities` declares what a provider can do (`maxFramesPerJob`, `concurrentJobs`, `cpuCores`, `gpu`, `costModel`, `limitations[]`). The app **reflects** these; it never hard-codes them. This is also how "no artificial limits in our application" is satisfied: limits come from the provider, not from us.

## Alternatives considered

| Option | Why rejected |
|---|---|
| **Direct function call** (`renderTimeline(timeline)`) | Simplest to write, but the caller then owns process launch, timeouts, retries and artefact collection — every one of which is provider-specific. It is precisely the coupling we are trying to avoid. |
| **Bake one host into the queue** (worker polls, renders locally) | Fine as the *default implementation*, wrong as the *interface*. It was the v1 mistake. |
| **Celery/BullMQ-style task model as the interface** | Generic job queues model *steps*, not *a portable, reproducible render unit* with a pinned toolchain and content-addressed inputs. We would still need the order/artefact contract on top. |
| **A `Renderer` interface at the frame level** | Would let a provider influence what a frame looks like. Preview fidelity and determinism ([01 §9](../01-architecture.md#9-determinism-guarantees)) both depend on the frame pump being identical everywhere. |
| **Provider plugins loaded at runtime** | Unnecessary indirection for ≤4 known providers; compile-time registration with a config switch is enough and statically checkable. |

## Consequences

**Positive**
- The £0 constraint can be honoured today and relaxed deliberately later: adopting a paid GPU is **one adapter (~200 lines) plus a config line**, with no change to compiler, engine, UI or API.
- M1 exercises the abstraction from day one, so it is validated by use rather than by hope.
- Capability declaration gives an honest UI: the app can say "this provider renders 2,700 frames max" instead of inventing a quota.
- Failures have one shape. Timeouts, retries, cancellation and artefact fetching are implemented once per provider, not smeared through the pipeline.

**Negative**
- Slightly more ceremony for the trivial case: even a local render goes through submit/poll/fetch.
- Providers must be able to run a container. Acceptable for all candidates (local Docker, self-hosted runner, Cloud Run).
- Risk of a "lowest common denominator" interface: mitigated by `capabilities()` and `limitations[]` rather than by expanding the interface for one provider's special case.

**Review trigger:** if two providers both need an interface method that doesn't exist, add it as optional and declare it in `capabilities()`. If three do, the interface is wrong — revise this ADR rather than bolting on.
