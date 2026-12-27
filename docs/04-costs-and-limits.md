# Costs & Limits — £0 Operating Budget

> ⚠️ **SUPERSEDED (2026-12-27).** This document assumed a home computer as the render node. There is none — see **[08 Phone-First Architecture](08-phone-first-architecture.md)**. The £0 conclusion is unchanged and, in fact, strengthened: with the phone as the renderer there is no machine to keep on, no home uplink, and no single point of failure beyond the device itself.
**Status:** v2.0, rewritten 2026-12-27 under the £0 constraint. Supersedes v1, which recommended a rented VPS and Cloudflare R2.
**Architecture:** see [06 Zero-Cost Architecture](06-zero-cost-architecture.md). This document is the bill and the honest limitation list.

---

## 1. The bill

| Item | Monthly | Card required |
|---|---|---|
| Render compute | £0 — your own hardware | No |
| Application + API hosting | £0 — local process | No |
| Database | £0 — local SQLite/Postgres | No |
| Media storage | £0 — local disk | No |
| Video delivery | £0 — local download + YouTube | No |
| Publishing | £0 — YouTube Data API, 100 uploads/day | No |
| Text-to-speech | £0 — Kokoro, local CPU | No |
| Story generation | £0 — Ollama, local | No |
| Video encoding | £0 — FFmpeg, local | No |
| Music + SFX | £0 — procedurally generated | No |
| Assets | £0 — CC0 | No |
| Domain | £0 — not required (Tailscale hostname) | No |
| **Total recurring** | **£0.00** | **No card anywhere in the stack** |

**The only true marginal cost is electricity.** A 90-second video takes ~12 minutes of 4-core rendering at roughly 60 W ≈ 0.012 kWh ≈ **under 1p** at typical UK rates. At 100 videos/month that is pennies, not pounds.

**Capital cost:** £0 *if you already own a machine with 4+ cores and 8 GB+ RAM* (any desktop or laptop from the last decade qualifies). This is the one genuine dependency in the plan — see §4.

---

## 2. What was removed, and why

Transparency about what changed and what it cost:

| Removed | Was | Reason |
|---|---|---|
| Rented VPS | ~£7/mo | Paid infrastructure. Replaced by your own hardware — which is also *faster* than the equivalent free CI runner. |
| Cloudflare R2 | £0 within free tier | **Requires a card or PayPal on file even inside the free tier — there is no card-free entry** [VERIFIED]. Fails "no mandatory credit cards". Replaced by local disk + YouTube. |
| Cloud Run Jobs | £0 within free tier | Requires a Google Cloud billing account with a card. Excluded. |
| Cloud object storage generally | — | Every provider (S3, GCS, Azure Blob, B2) requires a card. Not replaceable with a hosted free option; mitigated by keeping the store of record on the render machine. |
| App-level quotas | 3 concurrent / 30 per day / 30-day retention | **Artificial limits we invented.** Removed; defaults are unlimited. |
| Paid TTS/LLM/music APIs | various | Never in the plan. |
| Subscription "royalty-free" audio | ~£10/mo | Replaced by procedural audio — which also removes Content ID risk ([07](07-commercial-use-assets.md)). |

---

## 3. If you ever change your mind (informational only)

Not a recommendation, and not required by anything in the architecture. Listed so the trade is visible:

| Upgrade | Cost | What it buys |
|---|---|---|
| Rented VPS, 4 vCPU | ~£7/mo (card) | Always-on rendering; no home machine needed |
| Cloud Run Jobs | ~£0.06 per 90 s render after free tier (card) | Burst scale-out |
| Cloud GPU (L4/A10) | ~£0.25–0.60/hr (card) | 5–15× faster; enables 4K/60 fps |
| Object storage (R2) | £0 within 10 GB (card) | CDN-backed delivery, shareable links |
| Better TTS | ~£0.42/video (card) | Noticeably more expressive narration |

The `RenderProvider` interface ([06 §5](06-zero-cost-architecture.md#5-renderprovider--the-modularity-requirement)) means adopting any of these is **one adapter plus a config line** — not a rebuild. That is the entire point of the abstraction: today's £0 constraint must not become tomorrow's rewrite.

---

## 4. Limits you must accept

These are real. They are the price of £0, and pretending otherwise would be the dishonest version of this document.

| # | Limit | Why | Bearing |
|---|---|---|---|
| 1 | **The render machine must be on** | It is the only compute | Highest-impact constraint. Mitigated by Shape Z2 for *browsing* only. |
| 2 | **You need to own suitable hardware** (4+ cores, 8 GB+ RAM) | No card-free cloud compute exists that permits this workload | If you don't, £0 is not achievable — this is the one honest blocker |
| 3 | **90 s video ≈ 8–20 min** | CPU software rasterisation | Fine for async use; too slow for "try 10 variations" browsing |
| 4 | **1080×1920 @ 30 fps ceiling**, no 4K/60 fps/ray tracing | No GPU | Correct target for vertical social video anyway |
| 5 | **Single failure domain** | One machine | Backups are mandatory, not optional ([06 §9](06-zero-cost-architecture.md#9-backup-the-part-that-makes-0-responsible)) |
| 6 | **No CDN** — downloads come from your uplink | No card-free object storage | ~65 s for an 80 MB master on 10 Mbps up. Fine for one user. |
| 7 | **YouTube publication limits:** 100 API uploads/day (project), plus the channel's own cap | Platform-side | Not ours to remove; surfaced with a reset time |
| 8 | **Free tiers can change** | R2's card requirement and GitHub's postponed self-hosted fee are both recent examples | Nothing external is load-bearing |
| 9 | **Procedural music is good, not moving** | No AI music (all non-commercial weights) and no budget for licensed libraries | Accept for 15–90 s shorts |
| 10 | **No 24/7 SLA** | Your box, your schedule | Jobs queue rather than fail |

Items 1–2 are the only ones that could make the project unviable. Everything else is a trade you can live with.

---

## 5. Cost of the alternatives that were rejected

For the record, so nobody re-litigates this later without new information:

| "Free" option | Why it is not free |
|---|---|
| GitHub-hosted runners for content | Violates the Actions terms ("activity unrelated to the production, testing, deployment, or publication of the software project"). A suspended account is a cost. Renders **only** for CI fixtures. |
| Google Colab / Kaggle free GPU | Terms require interactive/ML use; automation is disallowed. Account risk. |
| Oracle Always Free | Requires a card for identity verification. |
| Hugging Face Spaces free CPU | Intended for model demos; sustained batch rendering is outside intent, and instances sleep. |
| Codespaces free hours | Development environment, not a batch renderer. |
| "Free VPS" trials (AWS/GCP/Azure) | Time-limited trials with cards attached — a subscription by another name. |
| Free-tier abuse via multiple accounts | Circumventing quotas breaches terms (and YouTube's developer policies explicitly forbid a second project to double quota). |

---

## 6. Summary

**£0/month, £0 card, £0 metering, no subscriptions, no credits, no artificial limits of our own.**

The price is a machine that must be on, a 4-core ceiling on render speed, and no CDN. Those are acceptable for a private single-user studio. The moment they stop being acceptable, the provider abstraction turns the fix into a config change.
