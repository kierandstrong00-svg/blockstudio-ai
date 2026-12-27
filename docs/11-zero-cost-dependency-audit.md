# 11 — Zero-cost dependency audit

Status: **current**. Companion to `docs/08-phone-first-architecture.md` (§2 stack,
§13 hosting) and `docs/07-commercial-use-assets.md`.

This document answers one question: *what, if anything, in BLOCKSTUDIO still
depends on a paid service, a trial, a credit system or a card?* It was written
in response to a request to investigate the GitHub ecosystem for free
alternatives across nine areas, evaluate them on licence and compatibility, and
integrate what fits.

**Headline finding: the application's marginal cost is already zero, and no
candidate found in this audit improves on what M1 already ships.** The work
below is therefore mostly a record of what was rejected and why — which matters,
because several popular projects carry licence traps that would only surface
after publication.

---

## 1. Why the marginal cost is already zero

The render pipeline is entirely client-side:

| Stage | Where it runs | Cost per video |
| --- | --- | --- |
| Scene render | phone GPU, WebGL2 in a worker | £0 |
| Encode | phone hardware encoder, WebCodecs | £0 |
| Mux | phone CPU, `mp4-muxer` | £0 |
| Narration | phone CPU/GPU, HeadTTS + ONNX | £0 |
| Music/SFX | phone CPU, Web Audio synthesis | £0 |
| Storage | phone IndexedDB | £0 |

Nothing is uploaded, so there is no per-video cost to model. A static host only
serves the app once per session (~4.6 MB, cached thereafter). That is the
structural reason this project can be free forever rather than free-for-now:
**compute is borrowed from a device the user already owns.**

The distinction that matters when reading any "free tier" claim:

| Kind | Example | Sustainable? |
| --- | --- | --- |
| Genuinely free, quota-limited | Cloudflare Pages (500 builds/mo) | Yes — permanent tier |
| Genuinely free, rate-limited | GitHub Actions (2,000 min/mo) | Yes — permanent tier |
| Free tier with hard pause | Netlify (300 credits ≈ 20 deploys) | Yes, but can die mid-test |
| Trial | Cloud Run free trial, HF Spaces GPU | No — expires |
| Free but restricted use | Vercel Hobby (non-commercial) | Only while non-commercial |

---

## 2. Category-by-category evaluation

Licence data below was read from the GitHub API on 2026-12-27, not from READMEs.
A `NOASSERTION` value means GitHub found no OSI-recognised licence file — treat
it as proprietary unless proven otherwise.

### 2.1 Text-to-speech and voice

| Project | Licence | ★ | Last push | Verdict |
| --- | --- | --- | --- | --- |
| `met4citizen/HeadTTS` | MIT | 195 | 2026-12 | **Adopted** |
| `k2-fsa/sherpa-onnx` | Apache-2.0 | 16,924 | 2026-12 | Keep as fallback |
| `xenova/kokoro-web` | Apache-2.0 | 179 | 2025-02 | Reject — stale |
| `ayutaz/piper-plus` | MIT | 256 | 2026-12 | Reference only |
| `Lyrcaxis/KokoroSharp` | MIT | 256 | 2026-11 | Reject — .NET, not web |

**Decision: no change.** HeadTTS is the only candidate that returns per-utterance
visemes with millisecond timings, which the mouth rig needs. sherpa-onnx is the
strongest general fallback (Apache-2.0, huge, active) but produces no viseme
track, so it would force a lip-sync regression.

**Unresolved:** the *model weights* licence for
`Kokoro-82M-v1.0-ONNX-HeadTTS` is still unverified — huggingface.co is
unreachable from the development sandbox. The code is MIT; the weights are not
confirmed. This remains a hard gate before narration ships in a published video.

### 2.2 Language models / story generation

| Project | Licence | ★ | Verdict |
| --- | --- | --- | --- |
| `huggingface/transformers.js` | Apache-2.0 | 16,534 | Adopted (via HeadTTS) |
| WebLLM (MLC) | Apache-2.0 | — | Reject for phone — WebGPU LLMs are too slow/heavy |

**Decision: no change.** `docs/08` §8 already specifies a deterministic story
grammar as the default, with an LLM strictly optional. That keeps story
generation at £0 with no model download at all, which is the only option that
survives on a phone.

### 2.3 Video encoding and muxing

| Project | Licence | ★ | Verdict |
| --- | --- | --- | --- |
| `Vanilagy/mp4-muxer` | MIT | 621 | **Adopted** |
| `Vanilagy/webm-muxer` | MIT | 341 | Fallback (VP9/Opus path) |
| `ffmpegwasm/ffmpeg.wasm` | MIT | 18,125 | Escape hatch only |
| `remotion-dev/remotion` | **NOASSERTION** | — | **Reject** |

**Licence trap found:** Remotion is the most popular "video in React" framework,
but it is not open source. Its licence is free only for individuals and small
companies and requires a paid company licence above a headcount threshold. Any
tutorial recommending it as "free" is wrong for a business.

**Deprecation note:** `mp4-muxer` is deprecated upstream in favour of
**Mediabunny**, which is **MPL-2.0** — file-level copyleft that our
`docs/07` policy treats as Tier 3. We stay on MIT `mp4-muxer` (last push
2025-09, stable, 621★). If it ever breaks, the ladder is
`webm-muxer` (MIT) → `ffmpeg.wasm` (MIT), not Mediabunny.

### 2.4 Storage and file management

| Option | Licence | Limit | Verdict |
| --- | --- | --- | --- |
| IndexedDB via `idb` | ISC | browser quota, evictable unless persisted | **Adopted** |
| Dexie.js | Apache-2.0 | same backend, heavier API | Reject — no benefit |
| OPFS | native | same quota | Future, for large files |

**Decision: no change.** `navigator.storage.persist()` is already requested
before the first render. There is no free storage anywhere that beats local disk,
and local storage has the advantage of never costing bandwidth.

### 2.5 Audio processing

| Option | Licence | Verdict |
| --- | --- | --- |
| Web Audio API (native) | — | **Adopted** |
| `Tonejs/Tone.js` | MIT, 15,184★ | Reject — adds ~100 KB for features we use two of |

**Decision: no change.** The procedural bed is ~150 lines of native Web Audio.
Adding Tone.js would increase the bundle without removing a cost.

### 2.6 Rendering

`three` (MIT) is already the pragmatic choice; nothing in the audit beat it on
licence or mobile performance. No change.

### 2.7 Background workers and compute

There is **no free server compute**. Confirmed candidates all fail the
constraints: GitHub-hosted runners may not be used to render publishable video
(platform policy), and every serverless free tier requires an account and caps
invocations.

**Decision:** the phone is the render farm, by design. What is available free is
*in-browser* concurrency — Web Workers, `navigator.locks`, Wake Lock, Media
Session — all of which `docs/08` §10 already uses to survive tab throttling.

### 2.8 Automation, testing, updates

| Option | Licence | Free allowance | Verdict |
| --- | --- | --- | --- |
| GitHub Actions | — | 2,000 min/mo, no card | **Adopt for lint/build/test only** |
| `microsoft/playwright` | Apache-2.0 | — | Adopt for headless checks (never for rendering) |

Actions must never be used as a render farm: GitHub's site policy forbids using
hosted runners to produce publishable video, and doing so would risk the account.

### 2.9 Hosting and deployment

| Host | Private repo on free tier | Card | Permanent? | Constraint |
| --- | --- | --- | --- | --- |
| **Cloudflare Pages** | **Yes** | No | Yes | 500 builds/mo, 25 MiB/file, 20k files |
| Vercel Hobby | Yes (personal) | No | Yes | **Non-commercial only** |
| Netlify Free | Yes (personal) | No | Yes | 300 credits ≈ 20 deploys, hard pause |
| GitHub Pages | **No** — needs Pro | No | Yes | Public repo required on Free |
| Codeberg Pages | No | No | Yes | Public repo, non-profit host |
| GitLab Pages | Yes | No | Yes | Access control on private sites is paid |

**Decision:** Cloudflare Pages remains the correct long-term host — it is the
only one that is simultaneously free, card-free, private-repo-capable, without a
credit system, and without a non-commercial clause. Vercel is the current
deployment attempt purely because its config lives in the repository (removing
the field-entry errors that broke two Cloudflare attempts); it is a test venue,
not the destination, because of its non-commercial term.

---

## 3. The three limitations that cannot be engineered away

Stated plainly, because pretending otherwise would be dishonest.

1. **Permanent hosting requires an account somewhere.** No provider offers
   anonymous, permanent, HTTPS static hosting. The minimum is one free signup
   with no card. This is an authentication boundary, not a technical one.

2. **Model weights come from a third-party CDN.** Hugging Face serves the Kokoro
   ONNX weights (~86 MB at `q8f16`). Free static hosts cap per-file size
   (Cloudflare Pages: 25 MiB), so the model cannot be bundled with the app.
   Mitigations, in order of practicality: use the HF CDN (free, no key, but an
   external dependency) → split the model into <25 MiB chunks and concatenate in
   a worker (possible, adds complexity) → use a smaller model (worse voice).
   Today the app uses the CDN.

3. **No background compute.** Rendering stops when the tab is frozen or the phone
   sleeps. Wake Lock and checkpointing mitigate it; they cannot defeat it. A 90 s
   video is a foreground activity measured in minutes.

---

## 4. Shipped-dependency licence audit

`scripts/audit-licences.mjs` walks the lockfile, asks the npm registry for each
package's declared licence, evaluates SPDX expressions (`OR` passes on either
arm, `AND` requires both), and separates packages that are redistributed from
those that only run at build time.

Result for the M1 tree — **202 packages**:

```
allowed (permissive) : 188
review (copyleft/CC) : 0
blocked (GPL/AGPL)   : 0
build-only binaries  : 13   (never shipped to a browser)
```

Distribution: 144 MIT, 21 Apache-2.0, 12 BSD-3-Clause, 8 ISC, 1 0BSD, 1 dual
MIT/CC0, plus 10 LGPL-3.0 and 4 Apache/LGPL compound — **all of the copyleft is
confined to `@img/sharp-*` platform binaries and `caniuse-lite`**, which are
Node-only build tooling. Nothing copyleft reaches the browser bundle.

Run it with:

```bash
node scripts/audit-licences.mjs
```

Exit code 1 fails the run when anything is blocked or unresolved, so it can be
wired into CI later without changes.

---

## 5. What would change if a component fails

| If this breaks | Replace with | Licence | Cost |
| --- | --- | --- | --- |
| `mp4-muxer` | `webm-muxer`, then `ffmpeg.wasm` | MIT / MIT | £0, quality drop |
| WebCodecs unavailable | `MediaRecorder` capture | native | £0, loses resume |
| HeadTTS | sherpa-onnx (no visemes) or pre-baked audio | Apache-2.0 | £0, lip-sync regression |
| Cloudflare Pages | Netlify / Vercel / GitLab Pages | — | £0, different limits |
| HF CDN for weights | chunked model on own host | — | £0, added complexity |

---

## 6. Decisions

1. **No runtime dependency changes.** Every category was evaluated; nothing beat
   the current stack on licence plus mobile compatibility.
2. **Remotion is rejected** on licence grounds, despite being the popular
   choice.
3. **Mediabunny is rejected** (MPL-2.0) in favour of deprecated-but-MIT
   `mp4-muxer`.
4. **Cloudflare Pages remains the intended permanent host**; Vercel is a
   temporary test venue constrained by its non-commercial term.
5. **Model-weight licence is an open gate**, not a resolved item.
