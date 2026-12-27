# 06 · Zero-Cost Architecture (£0 Operating Budget)

> ⚠️ **SUPERSEDED IN PART (2026-12-27).** The five-test filter (§1), the card-status investigation (§2) and the GitHub Actions terms analysis (§3) remain valid and are still the reference for any new dependency. The *selected architecture* (§4–§10) — home node, Tailscale, `RenderProvider` over owned hardware — is replaced by **[08 Phone-First Architecture](08-phone-first-architecture.md)**: rendering now happens in the phone browser via WebCodecs.
**Status:** Proposed v2.0 — supersedes §8 of [01 Architecture](01-architecture.md) and the cost model in [04 Costs & Limits](04-costs-and-limits.md)
**Date:** 2026-12-27 · **Constraint:** £0 operating budget. No paid APIs, no subscriptions, no mandatory cards, no credits, no paid cloud infrastructure.

---

## 0. What this revision changes

| Previous plan | Now | Why |
|---|---|---|
| Rented VPS for rendering (~£7/mo) | **Your own hardware** (home node) or a **self-hosted CI runner** | No paid infrastructure. |
| Cloudflare **R2** for media storage | **Local disk + YouTube**, R2 excluded | **R2 requires a card or PayPal on file even inside its free tier — there is no card-free entry.** [VERIFIED] |
| Cloud Run Jobs as a scale-out option | Excluded | Google Cloud requires a billing account with a card. |
| App-level caps (3 concurrent, 30/day) | **Removed** — no artificial limits of our own | Explicit requirement. |
| CC0 *or* CC-BY assets | **Commercial-use-only asset policy**, procedural audio first | Public publication on YouTube and others. |
| Renderer bound to one host model | **`RenderProvider` interface**, job-level, swappable | Modularity requirement. |

If a future reader wonders why there is no object storage in the design: that is deliberate, and §6 explains the trade.

---

## 1. The five tests a component must pass

"Free" is not one property. Every component is judged against all five, and failing any one disqualifies it:

| # | Test | Why it matters |
|---|---|---|
| **T1** | **No payment card to start** | "Free tier after you add a card" is a card requirement. R2 fails here. |
| **T2** | **No metered overage** — it hard-stops or the allowance simply ends | A meter with a card behind it is a bill waiting to happen. GitHub Free *blocks* usage rather than billing when no card is on file — the safest possible posture. |
| **T3** | **No subscription, seat, credit or trial** | Nothing to renew, nothing to expire. |
| **T4** | **Not required for the product loop** unless genuinely irreplaceable | Prefer a component we could delete without breaking the product. |
| **T5** | **Used within the provider's terms** | A "free" resource used against its ToS is a suspended account — i.e. a future cost, arriving unannounced. **The test most projects skip.** |

T5 is what decides the GitHub Actions question below.

---

## 2. Investigation results

Legend: ✅ passes all five · ⚠️ passes with a caveat · 🟥 fails

### Compute

| Option | Free allowance | Card? | T5 fit for *content rendering* | Verdict |
|---|---|---|---|---|
| **Your own machine** (`local` provider) | Your hardware | No | Not applicable — your compute, your terms | ✅ **Primary render provider** |
| **GitHub Actions, self-hosted runner** | **Unmetered and free on self-hosted runners** [VERIFIED] | No | ✅ Your compute; clearly legitimate | ✅ **Optional render provider** — see §3 |
| **GitHub Actions, GitHub-hosted, private repo** | **$12/mo ≈ 2,000 min** on a **2-core / 8 GB** Linux runner [VERIFIED] | No — usage is *blocked* at the limit, not billed [VERIFIED] | 🟥 Renders of publishable content are "unrelated to the production, testing, deployment or publication of the software project" | 🟥 **Not for content.** Legitimate for tests only — see §3.2 |
| GitHub Actions, GitHub-hosted, **public repo** | 4-core / 16 GB, free and unlimited [VERIFIED] | No | 🟥 Same clause; the ToS does not care about repo visibility | 🟥 Same |
| **GitLab CI (SaaS Free)** | Small monthly minute allowance [UNVERIFIED — recheck before relying] | No | 🟥 Same class of clause | 🟥 Not worth pursuing for a fraction of a smaller allowance |
| CircleCI Free | Monthly credit allowance [UNVERIFIED] | No | 🟥 Same class of clause | 🟥 |
| GitHub Codespaces Free | 120 core-hours/month [VERIFIED via GitHub pricing] | No | 🟥 Codespaces terms bar production-facing workloads; it is a development environment | 🟥 |
| Hugging Face Spaces (free CPU) | Shared CPU, ephemeral, sleeps | No | ⚠️ Geared to model demos; sustained non-ML batch rendering is outside the intent | 🟥 |
| Google Colab / Kaggle | Free GPU hours | No | 🟥 Terms require interactive/ML use; automation is explicitly disallowed | 🟥 |
| Oracle Cloud Always Free | 4 ARM cores / 24 GB | **Yes — card for identity verification** | — | 🟥 Fails T1 |
| Google Cloud Run | Free vCPU-seconds | **Yes — billing account** | — | 🟥 Fails T1 |
| Fly.io / Render / Railway | No meaningful free tier for CPU batch | Yes | — | 🟥 Fails T1, T3 |

**Conclusion:** the only legitimate zero-cost compute is **hardware you own**. Everything else either requires a card or requires breaking the terms of a free CI service. That is not a disappointing answer — a 4-core desktop is *faster than the GitHub-hosted private runner* (2 cores), so the "free" cloud option was never actually better.

### Control plane, storage, delivery, access

| Option | Free allowance | Card? | Verdict |
|---|---|---|---|
| **Local process + SQLite/Postgres** | Yours | No | ✅ **Default** — no third-party dependency at all |
| **Cloudflare Pages** (static app) | 500 builds/mo, unlimited static requests/bandwidth | **No** [VERIFIED] | ✅ Optional |
| **Cloudflare Workers** (API) | 100,000 req/day, 10 ms CPU/request | **No** [VERIFIED] | ✅ Optional — API only; 10 ms cannot render |
| **Cloudflare D1** (SQLite) | 5 GB, 5M rows read/day, 100K written/day | No | ✅ Optional |
| **Cloudflare R2** | 10 GB, zero egress | **Yes — card or PayPal required even for free tier** [VERIFIED] | 🟥 **Fails T1. Excluded.** |
| **Cloudflare Tunnel** | Free | No | ✅ Phone access without opening a port |
| **Tailscale** (private mesh) | Free personal plan | No | ✅ **Recommended access method** — nothing is exposed publicly |
| Supabase free | 500 MB DB, 1 GB storage | No | ⚠️ Optional, for the 1 GB shareable-preview cache |
| **YouTube Data API v3** | **100 uploads/day**, 1 unit each, own bucket; 10,000 units/day for other calls [VERIFIED Dec 2026] | No | ✅ **Publishing + permanent hosting** |
| GitHub Releases | 2 GiB/file, no egress metering | No | ⚠️ Convenience only — a handful of files, never as a CDN (T5 "disproportionate burden") |
| Internet Archive | Free, permanent | No | ⚠️ Public archive only; good for published CC0 works, not private masters |

---

## 3. GitHub Actions: the honest verdict

This deserves its own section because it was the most promising lead and it does not survive scrutiny — but a *related* use of GitHub Actions does.

### 3.1 The terms

GitHub's Additional Product Terms (effective 2026-08-27) state that Actions **should not be used for**:

> "Any activity that places a burden on our servers, where that burden is disproportionate to the benefits provided to users (for example, don't use Actions as a content delivery network or as part of a serverless application); or
> **If using GitHub-hosted runners, any other activity unrelated to the production, testing, deployment, or publication of the software project associated with the repository where GitHub Actions are used.**"

A story video rendered for YouTube is not "the production, testing, deployment, or publication of the software project". It is the software's *output*. On GitHub-hosted runners, that is outside the terms — before we even reach the "disproportionate burden" clause, which a 12-minute 4-core render on every video would also fail.

**So: do not build the render pipeline on GitHub-hosted runners.** A suspended account is a cost.

### 3.2 What GitHub Actions *is* legitimately good for here

| Use | Legitimate? | Cost |
|---|---|---|
| Typecheck, lint, unit tests, golden-file compiler tests, licence policy check | ✅ Plainly "testing the software project" | Free — a few minutes/month |
| **A short fixture render** (3 s, 640×1138) proving the engine still produces a valid MP4 | ✅ It is a test of the software | ~2–3 min per push; comfortably inside 2,000 min |
| **Self-hosted runner on your own machine** doing the real renders | ✅ Unmetered self-hosted runners are not billed and are not subject to the hosted-runner clause — the compute is yours | £0 |
| Rendering publishable videos on GitHub-hosted runners | 🟥 Against terms | — |

The self-hosted runner path is genuinely attractive: you get GitHub's queue, retry semantics, logs and UI **for free**, and the actual rasterisation happens on your own CPU. That is legitimate *and* better than the hosted runner (4 cores instead of 2).

**Watch item (must be tracked):** GitHub announced a **$0.002/minute platform charge for self-hosted runner usage**, planned from 2026-03-01, then **postponed indefinitely** with no new date [VERIFIED]. If it returns, self-hosted stops being £0. The provider abstraction (§5) means the fallback is a config change to the local queue — not a rewrite. This is exactly why the abstraction exists.

---

## 4. Selected architecture

### 4.1 Principle

> **Control plane and data plane are separate, and only the data plane is expensive.**

The control plane (app, API, database) is tiny — an ARM box could run it. The data plane (rasterising 2,700 frames) needs real CPU. Keeping them separable is what lets the render provider change without touching the application.

### 4.2 Shape Z1 — Home-first (**recommended default**)

```
        Phone / laptop (browser)                     ┌─────────────────────────┐
                 │                                   │  Home node (your PC)    │
                 │ Tailscale private mesh            │                         │
                 │ (WireGuard, no public ingress)    │  ┌───────────────────┐  │
                 └──────────────────────────────────▶│  │ web (static)      │  │
                                                     │  ├───────────────────┤  │
                                                     │  │ api (Hono/Fastify)│  │
                                                     │  ├───────────────────┤  │
                                                     │  │ queue + db        │  │
                                                     │  │ (SQLite/Postgres) │  │
                                                     │  ├───────────────────┤  │
                                                     │  │ render worker     │  │
                                                     │  │ (Chromium+ffmpeg) │  │
                                                     │  ├───────────────────┤  │
                                                     │  │ disk (renders,    │  │
                                                     │  │  assets, masters) │  │
                                                     │  └───────────────────┘  │
                                                     └───────────┬─────────────┘
                                                                 │ YouTube Data API (free)
                                                                 ▼  100 uploads/day
                                                          ┌──────────────┐
                                                          │   YouTube    │
                                                          └──────────────┘
```

- **Zero third-party dependencies in the product loop.** No quotas to model, no ToS exposure, no vendor account. The only external service is YouTube, at publication time only.
- **No artificial limits, because there is no metering.** Local disk, local CPU.
- **Nothing is exposed to the internet.** Tailscale is a private WireGuard mesh; the app has no public ingress at all — a stronger posture than the "private app" requirement demands.
- **The cost is availability:** the machine must be on to use the app.

### 4.3 Shape Z2 — Cloud control plane (**optional upgrade**)

Cloudflare Pages + Workers + D1 (all card-free) host the app and API; the home node polls for jobs and renders. Upside: the library and storyboards remain browsable from your phone while the PC is off. Downside: more moving parts, and you still cannot render without the PC.

**Default is Z1.** Z2 exists because the provider abstraction makes it a deployment choice rather than a rewrite — and because the user may later want the app reachable when the renderer is asleep.

### 4.4 Access without exposure

| Method | Public ingress? | Card? | Note |
|---|---|---|---|
| **Tailscale** (recommended) | None — private mesh | No | Stable private hostname, works from any network, nothing exposed |
| Cloudflare Tunnel (named) | Yes, behind Cloudflare Access | No | Public HTTPS URL; requires auth in front |
| Cloudflare quick tunnel | Yes, random URL | No | URL rotates on restart — fine for testing, not daily use |
| Plain port-forward | Exposes your IP | No | **Not recommended** |

---

## 5. `RenderProvider` — the modularity requirement

### 5.1 The abstraction

Providers are **job-level**, not frame-level. A provider receives a self-contained work order and returns finished artefacts. It never leaks its internals into the application.

```ts
// packages/contracts/providers.ts
export interface RenderProvider {
  readonly id: ProviderId;                    // 'local' | 'actions-selfhosted' | ...
  capabilities(): ProviderCapabilities;
  submit(order: RenderOrder): Promise<ProviderJobRef>;
  poll(ref: ProviderJobRef): Promise<ProviderJobState>;   // or webhook
  cancel(ref: ProviderJobRef): Promise<void>;
  fetchArtefacts(ref: ProviderJobRef): Promise<RenderArtefacts>;
}

export interface RenderOrder {
  orderId: string;             // = sha256(timeline) — the idempotency key
  timeline: Timeline;          // complete, self-describing (01 §6.6)
  avatarAssets: AssetManifest;// content-addressed, fetchable by hash
  output: OutputSpec;          // resolution, fps, crf, subtitle file, audio tracks
  engineImage: string;         // OCI image digest — the ONLY way to pin the toolchain
  deadlineSec: number;
}

export interface RenderArtefacts {
  mp4: ArtefactRef;            // provider-neutral URI + sha256
  qaReport: QaReport;
  provenance: RenderProvenance; // engine commit, three.js, chromium, seed, asset hashes
}

export interface ProviderCapabilities {
  maxFramesPerJob: number;
  maxWallClockSec: number;
  cpuCores: number;
  concurrentJobs: number;
  gpu: boolean;
  costModel: { kind: 'zero' | 'metered'; note?: string };
  limitations: string[];        // surfaced verbatim in the UI, never silently swallowed
}
```

### 5.2 What makes a provider genuinely swappable

These five rules are what the abstraction is actually worth. Without them, "pluggable" is a comment in a file.

1. **The unit of work is the `Timeline`**, which is already fully self-describing and frame-exact ([01 §6.6](01-architecture.md#66-timeline--the-compiled-frame-exact-artifact)). No provider receives LLM output or executes app logic.
2. **Providers run the same OCI image, pinned by digest.** The container is the portability contract. `engineImage` in the order is a digest, not a tag.
3. **Assets are content-addressed** (`sha256 → blob`), so any provider can materialise them without knowing our storage layout.
4. **Nothing provider-specific appears in core packages.** No SDK imports, no vendor URLs, no retry semantics outside the adapter. Enforced by lint, as with the other package boundaries.
5. **Capabilities are declared, never assumed.** The app asks what the provider can do and reflects it honestly; it does not hard-code "3 concurrent renders".

### 5.3 Implementations

| Provider | Status | Compute | Limits |
|---|---|---|---|
| `local` | **v1 default** | Your machine, our own queue | Physical only (cores, disk) |
| `actions-selfhosted` | v1.1 optional | Same machine, GitHub's queue/logs | Unmetered; watch the postponed platform fee |
| `actions-hosted-testonly` | CI only | GitHub 2-core/4-core | **Fixture renders only** — never publishable content (T5) |
| `cloud-run` | future adapter | Google Cloud | Requires a card — off by default, documented for completeness |
| `vps` | future adapter | Rented box | Paid — deliberately available but unused |
| `gpu` | future adapter | Cloud GPU | Paid; only if resolution/duration demands it |

A new provider is **one adapter (~200 lines) + a config entry**. No changes to `compiler`, `engine`, `web`, or `api`.

---

## 6. Storage and delivery at £0

| Artefact | Where | Why |
|---|---|---|
| **Masters (MP4)** | Home node disk | Unlimited, free, yours. Store of record. |
| **Published copy** | **YouTube** (your channel) | Free permanent hosting, and it is the destination anyway. 100 uploads/day free [VERIFIED]. |
| Intermediate frames | **Never persisted** — piped into ffmpeg ([01 §7.9](01-architecture.md#79-render-pipeline--packagesrender)) | Avoids the 4–7 GB/render problem entirely |
| Audio stems | Home node disk, pruned after final mux | Regenerable deterministically |
| Assets (GLB, HDRI, audio) | In-repo, content-addressed | Reproducibility: the repo *is* the asset store |
| Shareable preview when the node is off | Optional Supabase Storage (1 GB, no card) | Only if Z2 is adopted |

**No object storage.** This is the single largest architectural consequence of the card constraint, and it is survivable precisely because the renderer runs on the machine that stores the output.

**Bandwidth reality check:** downloads come from your home upload link. A 90 s master is ~80 MB **[EST]**; on a 10 Mbps uplink that is ~65 s. Acceptable for one user. Publishing to YouTube is an upload of the same size. Nothing here needs a CDN.

---

## 7. No artificial limits in our own application

Three classes of limit, which must never be confused:

| Class | Example | Our policy |
|---|---|---|
| **Physical** | 4 cores; 500 GB disk; upload bandwidth | Measured, shown, never faked. Not a product limit. |
| **Provider** | YouTube 100 uploads/day; GitHub 2,000 min (unused); channel upload cap | Surfaced *at the moment it matters*, never pre-emptively enforced by us |
| **Ours** | Previously: 3 concurrent renders, 30 renders/day, 30-day retention | **Removed.** Default is unlimited. |

Implementation:

- `limits: 'unlimited' | ExplicitLimits` in config; **default `'unlimited'`**.
- Retention defaults to **keep forever**; garbage collection runs only when free disk crosses a configurable watermark (e.g. 85%), and it asks rather than deletes.
- Concurrency is derived from `capabilities().concurrentJobs` — a capacity calculation, not a quota. Overridable.
- When a *provider* limit is hit (e.g. YouTube's daily bucket), the job is queued with a stated reason and time-to-reset — never silently dropped, never truncated.
- No feature is gated behind a tier. There are no tiers.

---

## 8. Honest limitations of £0

These are the real costs of this architecture. They are acceptable, but they are not nothing.

1. **The renderer must be on.** No PC, no video. Z2 keeps the app browsable, not functional.
2. **One machine, one failure domain.** Disk dies → masters are gone unless you back up. **A backup routine is mandatory, not optional** (see §9).
3. **4-core ceiling:** a 90 s video is ~8–20 minutes **[EST]**; 15 s is ~2–4 minutes.
4. **No GPU:** no 4K, no 60 fps, no ray tracing. 1080×1920 at 30 fps with a modest post stack is the visual ceiling.
5. **No CDN:** downloads and YouTube uploads use your uplink.
6. **Electricity** — the only true marginal cost, and it is pennies: a ~12-minute render at ~60 W is ~0.012 kWh, well under a penny at typical UK rates. Stated for completeness, not because it threatens the budget.
7. **Free tiers move.** R2 changed its pricing and its card requirement; GitHub postponed a self-hosted fee. Both are why nothing here is load-bearing.
8. **No SLA.** If the box is asleep, jobs wait. That is a design choice, not a bug.

---

## 9. Backup (the part that makes £0 responsible)

£0 infrastructure fails harder than paid infrastructure because nobody else is keeping a copy.

- **Originals that cannot be regenerated:** the SQLite/Postgres database, `CharacterBible` JSON, and the asset sources. Nightly `restic`/`rsync` to a second local disk **plus** an off-site copy. Free options: a private GitHub repo for the DB dumps + character JSON (small, text), and Internet Archive for published masters.
- **Originals that *can* be regenerated:** masters, audio stems, proxies — all rebuildable from `Timeline` + asset hashes. **[The determinism guarantees in [01 §9](01-architecture.md#9-determinism-guarantees) are what make this true; they are load-bearing for the cost model, not just for reproducibility.]**
- **Restore drills:** once per milestone, restore from backup into a clean directory and render a 15 s fixture. An untested backup is a rumour.

---

## 10. Migration path (when £0 stops being enough)

Triggers, and what each would cost to act on:

| Trigger | Action | Effort |
|---|---|---|
| Renders queue for hours | Add `local` concurrency on a second machine, or adopt `actions-selfhosted` | Config + one adapter |
| Need 4K/60 fps/GPU | Write a `gpu` adapter (Cloud Run GPU or a rented GPU box) — paid, but only then | ~1 day |
| Need app access with the PC off | Adopt Shape Z2 (Pages + Workers + D1) | ~2 days |
| GitHub reintroduces the self-hosted fee | Switch provider to `local` | Config only |
| Multiple people | Hosted Postgres + Workers; still no paid compute unless volume demands it | ~3 days |

**Nothing in this table requires changing the compiler, the engine, or the UI.**

---

## 11. Decisions needed

1. **Which machine is the home node?** CPU cores, RAM, disk, and whether it can be always-on. (An old desktop or laptop is ideal; a Raspberry Pi is *not* — software GL at 1080p would be unusably slow.)
2. **Always-on, or on-demand?** Affects whether we add Z2 for browsability.
3. **Tailscale (private mesh) or Cloudflare Tunnel (public URL + auth)?**
4. **YouTube: unlisted-by-default then publish, or straight to public?** Also: does the channel need to be a Brand Account (recommended for API uploads)?
5. **Confirm the excluded list:** R2, Cloud Run, Oracle, Fly/Render/Railway, Colab/Kaggle, hosted-runner rendering. All fail a test in §1.

Defaults until answered: **home node = your desktop · always-on when working · Tailscale · unlisted-then-publish.**
