# Licence Policy

**Status:** Adopted · **Date:** 2026-12-27 · **Enforced by:** `third-party/policy.json` + CI check

This is the rulebook that keeps BLOCKSTUDIO shippable. It exists because licence problems are discovered *late* and cost *everything* — a single AGPL dependency or a CC-BY-NC music track can invalidate a year of work.

> **Commercial-use standard (2026-12-27).** Output videos are published publicly on YouTube and other platforms and may be monetised. Every asset, font and audio source must therefore permit **commercial use in a public video, permanently**. The asset-specific rules — including why procedural audio comes first and why fonts are a licensing class in their own right — are in [07 Commercial-Use Asset Policy](07-commercial-use-assets.md). Where 07 is stricter than this document, 07 wins.

---

## 1. Licence tiers

| Tier | Licences | Rule |
|---|---|---|
| **A — Allowed** | MIT, ISC, BSD-2/3-Clause, Apache-2.0, Zlib, CC0-1.0, Unlicense, 0BSD, MPL-2.0 (as a dependency) | Use freely. Attribution obligations are auto-generated. |
| **B — Conditional** | LGPL-2.1/3.0, GPL-2.0/3.0, AGPL-3.0, CC-BY-4.0, custom/commercial (e.g. Remotion), "source-available" | Requires an ADR with a written justification + a review at every major release. Default answer: **no**. |
| **C — Banned** | CC-BY-NC, CC-BY-SA, "personal use only", "research only", "free but not for monetised video", models with MAU or revenue caps, OS-bundled or "free for personal use" fonts, anything with no detectable licence | Must not enter the repository, including test fixtures and CI. |

**Special case: subprocess isolation.** A GPL tool invoked as a *separate process* over a documented interface (argv/stdin/stdout) does not make our source GPL. But if we *distribute a container image containing it*, we inherit the obligation to provide that program's source. This is why FFmpeg is tolerated (see §4) and why the GPL Piper runtime was swapped for Apache-2.0 sherpa-onnx ([02 §3](02-open-source-audit.md#3-rejected--and-exactly-why)).

---

## 2. The rule people get wrong: code ≠ artefacts

A permissive repository says nothing about the files it downloads at runtime. The recurring pattern in this project's audit:

| Repo | Code | Weights / artefacts | Usable? |
|---|---|---|---|
| coqui-ai/TTS | MPL-2.0 | Coqui Public Model Licence (**non-commercial**) | ❌ |
| facebookresearch/audiocraft | MIT | CC-BY-NC 4.0 | ❌ |
| Qwen2.5 | no repo licence file | Apache-2.0 (model card) | ✅ |
| hexgrad/kokoro | Apache-2.0 | Apache-2.0, **but verify each voice pack** | ✅ with per-voice check |
| rhasspy/piper | MIT (archived) | voices carry individual licences | ⚠️ per-voice check |
| Kokoro voice packs | — | derived from assorted datasets | ⚠️ **highest-risk item in the stack** |

**Therefore:** the unit of review is the **artefact** — a specific `.glb`, `.onnx`, `.wav`, `.hdri`, or voice id — not the project it came from. `packages/assets/manifest.ts` records `{ id, version, hash, source, licence, attribution, retrieved }` for every one of them.

**Build-time enforcement:** if an asset in a shipped set has no `licence` field, or its licence tier is C, the build **fails**. There is no warning-only mode.

---

## 3. Dependency intake process

Before adding any dependency, in this order:

1. Confirm it is not already solved by something we ship (do not reinvent, do not duplicate).
2. Verify licence via `gh api repos/<owner>/<repo> --jq .license.spdx_id` — **not from memory, not from a blog post.**
3. If `NONE` or `NOASSERTION`: fetch and read the actual licence file. Still unclear → treat as Tier C.
4. Check the **artefacts** it pulls (§2).
5. Add an entry to `third-party/policy.json`.
6. If Tier B, write an ADR.

CI runs `scripts/check-licences.mjs`: walks the lockfile, resolves each package's licence, compares against the allowlist, and fails on anything unknown or banned. Unknown is a failure, not a pass — the default must be safe.

---

## 4. Current conditional acceptances

| Item | Tier | Justification | Obligation |
|---|---|---|---|
| **FFmpeg** (with `--enable-gpl`, i.e. GPL-2.0 binary) | B | Invoked as a separate process; no linking; irreplaceable for encode/mux/subtitles/QA filters. | `NOTICE.md` must state the exact version + build flags and link to the upstream source. If we ever distribute the image, we must offer corresponding source. |
| **CC-BY assets** (some music beds) | B | Only if a CC0 alternative is demonstrably worse. | Automatic credit block in the video description + `ATTRIBUTIONS.md`. |
| **shadcn/ui** (source copied in) | A (MIT) | Vendoring is by design; MIT permits it. | Retain copyright notice in the vendored file header. |

**Explicitly rejected, with the reasoning recorded:** Remotion, Ultralytics YOLO, Coqui XTTS-v2, MusicGen/audiocraft, aeneas, Piper (GPL runtime), headless-gl (no detectable licence), Mixamo, Roblox assets. See [02 §3](02-open-source-audit.md#3-rejected--and-exactly-why).

---

## 5. Generated artefacts, not hand-maintained lists

Hand-written attribution files are wrong within a month. Three files are **generated** in CI:

```
scripts/gen-notices.mjs     → third-party/NOTICE.md        (from lockfile + licence texts)
scripts/gen-attributions.mjs → third-party/ATTRIBUTIONS.md  (from asset manifest)
scripts/check-licences.mjs   → exit 1 on violation
```

`npm run licences` runs all three. A PR that adds a dependency without updating `policy.json` fails CI. A build that ships an asset without a licence entry fails.

---

## 6. Trademark & IP posture

Two sentences, then the ADR:

- **The aesthetic is ours to use.** Blocky, low-poly, jointed figures are a visual style, not a protected asset. Our characters, rigs, animations, environments and props are original work (or CC0), authored in Blender.
- **Roblox's marks are not.** No Roblox meshes or textures, no "Roblox" in the product name, store listing, or output videos, no Roblox logos or character likenesses. "Roblox-inspired" is acceptable as *internal description of a style*; it is not acceptable as a product name or marketing claim of affiliation.

Full reasoning and the checklist: [ADR-0002](adr/0002-original-blocky-ip.md).

---

## 7. Reviews

| Trigger | Action |
|---|---|
| New dependency | Intake process (§3) |
| New asset or asset pack | Manifest entry + licence read from the source, not a reseller |
| Major release | Re-verify all Tier B acceptances; re-read every Tier B licence (they change) |
| Model/weights upgrade | Re-check the model card: commercial use, no MAU cap |
| Quarterly | Re-run the audit table in [02](02-open-source-audit.md); licences and pricing both drift |
| Before publishing a video | Verify no Content ID claim on the unlisted upload; verify the licence dossier exists ([07 §3](07-commercial-use-assets.md#3-content-id-the-specific-hazard-and-how-we-defeat-it)) |
| Annually | Re-verify every voice pack's dataset provenance — the most likely place a non-commercial corpus enters the product |

---

## 8. Zero-cost constraint is a licensing constraint

A service that requires a payment card to start is excluded by the operating-budget rule, not merely by cost. That is enforced in CI alongside the licence allowlist, and it is recorded in the same policy file so there is exactly one place to look ([06 §1](06-zero-cost-architecture.md#1-the-five-tests-a-component-must-pass)).

It also means: **no dependency may be added that assumes a metered service**, because a meter with a card behind it is a bill. The `RenderProvider` interface ([06 §5](06-zero-cost-architecture.md#5-renderprovider--the-modularity-requirement)) exists precisely so that paid compute can be adopted later *deliberately* rather than leaking in accidentally.

---

## 9. What "we licensed everything" must mean

It must be **verifiable**, not asserted. For every published video:

1. A licence dossier exists, naming every asset, its licence, its source URL and retrieval date ([07 §6](07-commercial-use-assets.md#6-the-per-video-licence-dossier)).
2. It points to stored copies of the licence text, not just a link that may rot.
3. Generated attributions match the assets actually used in *that* video.
4. The dossier survives even if the MP4 is deleted.

Hand-maintained attribution is always wrong within a month; generated attribution plus a per-video dossier is the only version that survives contact with a copyright dispute.
