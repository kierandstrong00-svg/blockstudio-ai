# ADR-0002 — Original blocky IP: no Roblox assets, no Roblox marks

**Status:** Accepted · **Date:** 2026-12-27 · **Deciders:** Architecture, Product
**Supersedes:** —

## Context

The brief describes the target look as "Roblox-inspired blocky 3D characters". That sentence contains two very different things:

1. **A visual style** — blocky, low-poly, jointed humanoid figures, flat colours, chunky proportions. Styles are not copyrightable. Anyone may build in this space.
2. **Roblox Corporation's actual intellectual property** — R6/R15 meshes, the "Bacon Hair" and classic avatar parts, textures, logos, the name "Roblox" as a mark. These are protected, and Roblox's Terms of Use prohibit using their assets outside the platform.

The product is private today, but videos may be published, which converts this from a private-use question into a public-facing one. Getting this wrong is uncapped downside: platform takedowns, monetisation strikes, or a trademark claim — for a stylistic shortcut that saves perhaps a week of asset work.

## Decision

**All characters, rigs, animations, environments and props are original work** (authored in Blender in-house) or **CC0** (Kenney, Quaternius, KayKit, Poly Haven).

Specifically:

- **No Roblox assets.** Not meshes, textures, animations, or character likenesses. Not even as "temporary" test fixtures, because test fixtures have a way of becoming shipping content.
- **One shared in-house skeleton** (`r15-lite`, 15 joints) and an in-house clip library. Fifteen joints of animation is a week of work, not a quarter.
- **The aesthetic is pursued deliberately** — blocky forms, flat-ish shading, chunky stillness-then-snap movement — because that is what makes the style appealing, not because we copied geometry.
- **No "Roblox" in the product name, store listing, or output videos.** "Roblox-inspired" is acceptable as an *internal* description of the style; it is not a product name and never implies affiliation.
- **No Roblox logos** in the UI, thumbnails, or rendered frames.

## Alternatives considered

| Option | Why rejected |
|---|---|
| Use Roblox R6 meshes for authenticity | Direct ToS violation, and makes every output video a derivative work. Fatal if published. |
| Use Mixamo characters/animations as a shortcut | Free but **not redistributable as assets**, and account-bound to Adobe terms. Also wrong shape for blocky characters. |
| Buy a "Roblox-style" asset pack | Marketplaces host plenty, but provenance is often unclear and "Roblox-style" packs frequently contain traced or ripped geometry. Only CC0 with verifiable provenance. |
| Rebrand around the style explicitly | Renaming away from "Roblox" in public surfaces costs nothing and removes the entire trademark risk class. |

## Consequences

**Positive**
- Clean ownership of the entire visual identity — the characters are ours, so we can change proportions, add outfits, and license the output freely.
- Parametric characters (§[01 §7.2](../01-architecture.md#72-character-system--packagesenginecharacter)) require original rigs anyway, so "no Roblox assets" costs almost nothing in practice.
- Publishing videos to any platform is unencumbered.

**Negative**
- ~1 week of skeletal animation authoring that a ripped asset pack would have skipped. Acceptable.
- The look will be *evocative of* rather than *identical to* Roblox. That is the correct trade.

**Ongoing check:** `third-party/policy.json → trademark` is enforced by CI on asset ingestion; the prohibited/allowed lists are the operational form of this ADR.
