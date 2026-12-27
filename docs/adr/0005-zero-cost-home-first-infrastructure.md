# ADR-0005 — Zero-cost, home-first infrastructure

**Status:** Accepted · **Date:** 2026-12-27 · **Deciders:** Product, Architecture
**Supersedes:** §8 of [01 Architecture](../01-architecture.md) (v1) and the cost model in [04 Costs & Limits](../04-costs-and-limits.md) (v1)

## Context

The operating budget is **£0**: no paid APIs, no subscriptions, no mandatory payment cards, no credits, no paid cloud infrastructure.

The v1 plan violated this in two places that were not obvious at the time:

1. **A rented VPS (~£7/month)** for rendering. Straightforwardly out of budget.
2. **Cloudflare R2** for media storage, on the belief that its free tier was card-free. It is not: *"R2 needs a payment method on file even within the free tier"* — there is no card-free entry. [VERIFIED 2026-12-27]

The obvious substitute — free CI compute — turns out to be worse, and for a reason worth recording: **GitHub Actions' terms restrict GitHub-hosted runners to work "related to the production, testing, deployment, or publication of the software project associated with the repository."** Rendering publishable story videos is the software's *output*, not the software project's production. That is outside the terms, regardless of repository visibility, and before the separate "disproportionate burden on our servers" clause is even considered.

So the two most attractive zero-cost compute options (free CI minutes, free object storage) are both unavailable — one by terms, one by payment method.

## Decision

**Run the entire stack on hardware we own, and publish through a free API that imposes no card requirement.**

Adopted shape (**Z1, home-first**):

| Layer | Choice | Card |
|---|---|---|
| Application, API, database, asset store, media store | One machine we own | No |
| Renderer | `local` `RenderProvider` on that machine ([ADR-0004](0004-render-provider-abstraction.md)) | No |
| Phone access | Tailscale private mesh (**no public ingress at all**) | No |
| Publishing | YouTube Data API v3 — 100 uploads/day free | No |
| LLM, TTS, ASR, encode | Ollama / Kokoro / whisper / FFmpeg, all local | No |
| CI | GitHub Actions for tests **and a 3-second fixture render only** | No |

**Optional Shape Z2** (adopt only if browsing matters while the renderer is asleep): Cloudflare Pages + Workers + D1 for app and API — free tiers that genuinely require no card [VERIFIED]. Rendering still happens at home.

**Optional `actions-selfhosted` provider:** the same machine registered as a GitHub self-hosted runner, which is unmetered and explicitly outside the hosted-runner clause. Legitimate, and gives GitHub's queue, logs and retries for free. Not the default, because it adds a dependency for little gain at single-user scale.

## Alternatives considered

| Option | Why rejected |
|---|---|
| Rented VPS (~£7/mo) | Violates the operating budget. Was the v1 recommendation. |
| Cloud Run Jobs (free tier) | Card + billing account required. |
| Oracle Always Free (4 ARM cores) | Card required for identity verification. |
| **GitHub-hosted runners as a render farm** | **Outside the Actions terms** for non-project work, and a 12-minute 4-core render per video also fails the "disproportionate burden" clause. |
| GitHub-hosted runners on a *public* repo (unlimited minutes) | The ToS clause is about the *work*, not the repo's visibility. Making the source public would not fix it — and would leak a private studio's code for no benefit. |
| Colab / Kaggle free GPU | Terms require interactive/ML use; automation is disallowed. |
| Hugging Face Spaces free CPU | Intended for model demos; instances sleep; sustained batch rendering is outside intent. |
| Cloudflare R2 | Card required even in the free tier. |
| Free "always free" PaaS tiers generally | Battery of card requirements, sleeping instances, and CPU too small for software-GL rendering. |

## Consequences

**Positive**
- **£0 recurring, £0 card, £0 metering, no subscriptions.** The only marginal cost is electricity — under 1p per 90-second render.
- **No quotas to model.** "No artificial limits in our application" becomes trivially true: with no provider meter, there is nothing to ration.
- **Better privacy than required.** Tailscale means the app has *no public ingress*. The "private, only me" requirement is met by network topology, not just by auth.
- **Often faster than the free cloud alternative.** A 4-core desktop out-renders the 2-core GitHub private runner.
- **Fewer moving parts.** No object store, no CDN, no managed queue, one backup story.

**Negative — and these are real**
- **The machine must be on.** This is the single hard dependency in the plan. If no suitable machine exists (4+ cores, 8 GB+ RAM), £0 is not achievable and that must be said plainly rather than quietly relaxing the budget.
- **No object storage.** Downloads and YouTube uploads use the home uplink (~65 s for an 80 MB master on 10 Mbps up). Fine for one user; unusable for many.
- **Single failure domain.** Backups become mandatory ([06 §9](../06-zero-cost-architecture.md#9-backup-the-part-that-makes-0-responsible)), and the determinism guarantees ([01 §9](../01-architecture.md#9-determinism-guarantees)) become load-bearing for the cost model — masters are regenerable only because renders are reproducible.
- **A "free" tier may change.** R2 proved it by adding a card requirement; GitHub postponed a self-hosted runner fee rather than cancelling it. Mitigated by the provider abstraction: the fallback is a config change.
- **No GPU, no 4K, no 60 fps.** 1080×1920 at 30 fps is the ceiling.

**Review triggers**
- Hardware cannot meet the M1 throughput target → revisit resolution/post stack *before* revisiting the budget.
- Rendering becomes a daily bottleneck → `actions-selfhosted` or a second local node, both still £0.
- A genuine need for 4K/GPU → write a paid adapter deliberately; the abstraction makes that a decision, not a rewrite.
- GitHub reintroduces the self-hosted fee → switch provider to `local`; config only.
