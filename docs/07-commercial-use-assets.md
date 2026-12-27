# 07 · Commercial-Use Asset Policy

**Status:** Adopted · **Date:** 2026-12-27 · **Supersedes:** the asset sections of [05 Licence Policy](05-licensing-policy.md) where stricter

Videos produced by BLOCKSTUDIO are **published publicly on YouTube and other platforms**, where they may be monetised. That converts every asset question from "can I use this while prototyping" into **"can this appear in a monetised public video, permanently"**.

The answer for most tempting sources is no. This document is the rulebook, the reasoning, and the automation.

---

## 1. The licence ladder

| Tier | Licences | Public + monetised video? | Policy |
|---|---|---|---|
| **1 — Ideal** | **CC0-1.0**, public domain, authored in-house | Yes, no obligations | **Default. Aim for 100% of assets.** |
| **2 — Acceptable** | **CC-BY-4.0**, SIL OFL 1.1, Apache-2.0 | Yes, with attribution | Allowed, but only where Tier 1 is materially worse |
| **3 — Banned** | CC-BY-**NC**, CC-BY-**SA**, "personal use only", "free for YouTube but not monetised", research-only, no detectable licence | **No** | Never enters the repo, including fixtures |

Note the deliberate omission of **CC-BY-SA**: share-alike on a video is ambiguous at best and could be argued to relicence the derivative work. It is not worth the uncertainty when CC0 alternatives exist for every asset class we need.

---

## 2. Class by class

### 2.1 3D models, props, environments
**CC0 only.** Kenney, Quaternius, KayKit, Poly Haven. Our characters are authored in-house ([ADR-0002](adr/0002-original-blocky-ip.md)).
**Banned:** Roblox assets, Mixamo, Sketchfab models without a verified CC0 licence, "free" packs with a README that says "credit appreciated" but names no licence — that is not a licence.

### 2.2 Textures, HDRIs, IBL
**CC0 only** — Poly Haven covers this entirely (HDRIs, PBR material scans, all CC0). No obligation, no credit block, no risk.

### 2.3 Music — the highest-risk class
**Procedural first. CC0 second. CC-BY avoided.**

Why this ordering matters more than for any other asset: **YouTube runs Content ID over audio.** A track can be perfectly licensed and still be claimed — because a distributor registered it, because a sample inside it was registered, or because it is a CC-BY track someone else monetised. The result is a claim on *your* video, revenue diverted to a stranger, or an audio mute.

| Source | Risk | Verdict |
|---|---|---|
| **Music our engine generates** | **None** — the waveform is unique to that render | ✅ **Primary** |
| CC0 library beds (Kenney audio, FMA CC0) | Low, but non-zero (a CC0 track can still be registered by a bad actor) | ✅ Fallback, with receipts |
| CC-BY library (e.g. Incompetech) | **Material** — attribution does not prevent a Content ID claim | 🟡 Only with a written licence record and a dispute plan |
| "Royalty-free" subscription libraries | Licence is fine, but requires a subscription → violates the £0 constraint | 🟥 |
| Anything with "no monetisation" in the licence | — | 🟥 |

**Consequence for the architecture:** the score is a **first-class procedural subsystem**, not a search box. See §4.

### 2.4 Sound effects
**Procedural first, CC0 second.** Procedural SFX for whooshes, impacts, pops, risers, UI ticks, and foley-ish accents — deterministic from a seed (§4.2). CC0 packs (Kenney) fill gaps. Freesound is usable **only** with the CC0 filter applied and the licence snapshot stored, because Freesound mixes CC0/CC-BY/CC-BY-NC items under one search box.

### 2.5 Fonts — the class everyone forgets
Subtitles are burned into the video, so every shipped video embeds a font.

| Licence | Embedding in rendered video | Verdict |
|---|---|---|
| **SIL OFL 1.1** (Google Fonts, most typefaces) | Permitted; embedding is output, not redistribution | ✅ Primary |
| **Apache-2.0** (e.g. Roboto) | Permitted | ✅ |
| **CC0** | Permitted | ✅ |
| "Free for personal use" (dafont et al.) | **Prohibited for monetised video** | 🟥 |
| OS-bundled fonts (Arial, Helvetica, SF Pro, Segoe) | Not licensed for embedding/redistribution | 🟥 |

**Rule:** every font in a style pack declares `{ family, licence, source, version }`, and the QA gate refuses to burn subtitles with an undeclared font. Default picks come from Google Fonts (OFL/Apache) — e.g. Inter or Rubik for captions.

### 2.6 TTS voices
The **model** licence must permit commercial use of its output. Kokoro-82M is Apache-2.0 and imposes no claim on generated audio; Apache-2.0 makes no output claims, unlike several commercial TTS services whose terms assert rights over synthesis.

**But:** voice *provenance* is per voice, not per model. A voice pack fine-tuned on a non-commercial speech corpus inherits that restriction. Policy: **default deny** until each voice's dataset provenance is recorded in `third-party/policy.json`.

### 2.7 Code
MIT/ISC/BSD/Apache/Zlib as per [05](05-licensing-policy.md). Code licences do not affect the video's rights — but AGPL/GPL binaries shipped in the container do create distribution obligations, which is why the renderer avoids them.

### 2.8 The output video itself
Because every input is Tier 1 or attributed Tier 2, and the engine is ours, **the produced MP4 is unencumbered for commercial publication.** Recognisable third-party characters, logos, trademarks or real people must not appear — and with CC0 assets and procedural characters, they cannot.

---

## 3. Content ID: the specific hazard, and how we defeat it

1. **Prefer procedurally generated audio.** A waveform produced by our own synthesiser at render time cannot appear in any rights-holder's catalogue. This is not a licensing technicality — it is the only approach that makes claims structurally impossible.
2. **Keep a licence dossier per asset** (see §6), even for CC0. If a claim arrives, evidence wins the dispute; recollection does not.
3. **Never use CC-BY music** unless it is unavoidable, and never without a stored copy of the licence page and the retrieval date.
4. **Never sample.** Synthesis from first principles only — no loops, no chopped audio, no "inspiration" melodies. Chord progressions and rhythmic patterns are not protectable; melodies are. The generator works from style grammars, not from transcribed songs.
5. **Upload unlisted first**, verify no claim in YouTube Studio, then publish. Claim status is checked *before* the video is made public — a 60-second check that prevents a long-term annoyance.

---

## 4. Procedural audio: what it actually is

### 4.1 Score (`packages/synth/score`)
A rule-based composer, not an AI music model (all good open music models carry non-commercial weights — see [02 §3](02-open-source-audit.md#3-rejected--and-exactly-why)).

- **Inputs from the compiler:** scene energy curve, tone (wholesome/tense/comedic), tempo class, key.
- **Generates:** chord progression from a mood-keyed table → bass line → arpeggio/pad layer → percussion pattern → simple motif that recurs (which is what makes a score feel intentional rather than random).
- **Renders** via pure-maths oscillators + envelopes (sine/saw/triangle, ADSR, filter sweeps, simple reverb via convolution with a generated impulse). Deterministic from a seed.
- **Output:** stems (pads / bass / perc / motif) so the mix graph can duck and layer adaptively.

**Honest quality assessment:** this produces good *bed* music — lofi, ambient, tense pulses, playful ukulele-ish plucks. It will not produce a memorable theme tune. For 15–90 s vertical shorts, a well-mixed bed that never triggers a claim is worth more than a better-sounding track that does.

### 4.2 SFX (`packages/synth/sfx`)
Noise bursts with envelopes and filtering (thuds, whooshes), FM clicks (pops), pitch-rising sweeps (risers), granular textures (ambience). Deterministic, seeded, licence-free, and infinitely extensible without touching a licence manifest.

### 4.3 When to use a library instead
If a specific effect is materially better as a recording (a real door slam, a crowd), use a **CC0** recording and record its provenance. Do not reach for CC-BY.

---

## 5. Attribution automation

Even though the target is 100% CC0, attribution must be **generated, never written by hand**:

```
asset manifest ──▶ gen-attributions.mjs ──▶ ATTRIBUTIONS.md        (repo)
                                       └──▶ credits block          (per video)
                                       └──▶ YouTube description footer
```

- **YouTube description footer** (only for Tier 2 assets actually used in that video):
  ```
  Music: "Title" by Artist — CC BY 4.0 — source URL (retrieved 2026-12-27)
  Fonts: Inter (SIL OFL 1.1) — rsms.me/inter
  ```
- Anything not used in a given video must **not** appear in its credits — a boilerplate credit list is not compliance, it is noise that hides the real attribution.
- `ATTRIBUTIONS.md` is regenerated in CI; a manual edit is overwritten by design.

---

## 6. The per-video licence dossier

Stored alongside every render (small JSON, retained forever even when the MP4 is pruned):

```json
{
  "renderId": "...",
  "timelineHash": "sha256:...",
  "publishedTo": [{ "platform": "youtube", "videoId": "...", "privacy": "unlisted" }],
  "assets": [
    { "id": "kaykit_bench_01", "licence": "CC0-1.0", "source": "kaylousberg.itch.io",
      "retrieved": "2026-12-20", "licenceSnapshot": "evidence/cc0-kaykit.txt" }
  ],
  "audio": [
    { "kind": "score", "provenance": "procedural", "generatorVersion": "1.0.0", "seed": 8321 },
    { "kind": "sfx",  "provenance": "procedural", "generatorVersion": "1.0.0", "seed": 991 }
  ],
  "fonts": [{ "family": "Inter", "licence": "OFL-1.1" }],
  "voices": [{ "voiceId": "af_heart", "model": "kokoro-82m", "licence": "Apache-2.0" }]
}
```

This single file lets you defend any claim, satisfy a platform copyright question, and re-render years later. It is cheap to produce and the only thing that makes "we licensed everything" a verifiable statement rather than an assertion.

---

## 7. Enforcement

| Gate | Where | Failure mode |
|---|---|---|
| Asset has `licence` field | `packages/assets/manifest.ts` type + build | **Build fails** |
| Licence is Tier 1/2 | `scripts/check-licences.mjs` in CI | **PR fails** |
| Font declared before burn-in | QA engine | **Render fails** |
| Voice provenance recorded | `policy.json` lookup at TTS time | **Render fails** |
| Claim check before publish | Publish step | **Publish blocked** (advisory, overridable with a reason) |

No warning-only modes. A missing licence is a build failure, not a lint note — because the cost of discovering it after 40 published videos is *deleting or re-rendering 40 videos*.

---

## 8. Banned sources — quick reference

Roblox assets · Mixamo · Sketchfab (unless verified CC0) · Freesound CC-BY-NC · Pixabay audio (licence permits use but Content ID exposure is undocumented) · Incompetech/CC-BY music (unless unavoidable) · dafont "free for personal use" fonts · OS-bundled fonts · subscription "royalty-free" libraries · any asset whose licence you cannot produce a URL and a date for.
