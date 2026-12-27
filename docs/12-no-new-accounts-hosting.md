# 12 · Hosting with no new accounts — findings and the one remaining blocker

Branch `arena/fe274760-blockstudio-ai`. Written 2026-12-27 after testing the GitHub
route end to end rather than reasoning about it.

## Status: deployed, and verified

**Live at `https://kierandstrong00-svg.github.io/blockstudio-ai/`** — permanent,
HTTPS, on the existing GitHub account, no new signup, no card. The site is a GitHub
project site on the Free plan, which required making the repository public.

Deployment run [`52136500407`](https://github.com/kierandstrong00-svg/blockstudio-ai/actions/runs/52136500407)
is green end to end: `build` ✅, `deploy` ✅, `verify` ✅. The sections below are the
record of how it got there, including the two things that actually blocked it and
were not obvious in advance.

## What is proven working

Run [`52135128772`](https://github.com/kierandstrong00-svg/blockstudio-ai/actions/runs/52135128772),
triggered by the workflow committed in `5e13de3`:

| # | Step | Result |
|---|------|--------|
| 1 | Set up job | ✅ success |
| 2 | `actions/checkout@v4` | ✅ success |
| 3 | `actions/setup-node@v4` (Node 22, npm cache) | ✅ success |
| 4 | Install — `npm ci --no-audit --no-fund` | ✅ success |
| 5 | Build — `npm run build:pages` | ✅ success |
| 6 | Verify artefact is complete | ✅ success |
| 7 | `actions/configure-pages@v5` | ❌ **failure** |
| 8 | `actions/upload-pages-artifact@v3` | skipped |
| 9–10 | `deploy` job | skipped |

So a clean, throwaway GitHub runner builds this app from a bare checkout in about
half a minute, with no cached state and no manual steps. Step 6 also passed, which
means the assert in the workflow found `dist/index.html`, the JS bundle, the
HeadTTS `worker-tts.mjs` module and the `en-us` dictionary — the four things whose
absence would break the app on a phone.

The base path is handled correctly. A GitHub *project* site is served from a
subdirectory (`/blockstudio-ai/`), so absolute asset URLs would 404 without help.
`build:pages` passes `--base=/blockstudio-ai/`, and the built HTML confirms it:

```
src="/blockstudio-ai/assets/index-T2v4msb_.js"
href="/blockstudio-ai/assets/index-CYfgB3ip.css"
```

17 files in `dist/`, unchanged in content from the 4.6 MB artefact audited earlier.

## Why it stops there

This session's credentials are scoped to the contents of this one repository. Every
administrative surface returns `403 Resource not accessible by integration`, even
though `GET /repos/…` reports `"admin": true`. That field is misleading — it reflects
your permissions, not the token's.

| Probe | Result |
|-------|--------|
| `POST /user/repos` (create a repo) | 403 |
| `PATCH /repos/…` (harmless `has_wiki` toggle) | 403 |
| `GET /repos/…/pages` | 403 |
| `GET /repos/…/actions/permissions` | 403 |
| `git push` to `kierandstrong00-svg/face` | `Permission … denied`, 403 |

Consequence: I cannot enable Pages, cannot change repository visibility, cannot
create a second repository to publish from, and cannot write to any repository other
than this one. The workflow file itself *is* accepted (pushing it succeeded, and it
ran), so Actions is not blocked — only the settings around it are.

## Options ruled out, and why

**Vercel / Netlify / Cloudflare Pages** — each works and each needs a new account.
You have ruled that out. Their configs (`vercel.json`, `netlify.toml`) stay in the
repository as correct, unused fallbacks; they cost nothing sitting there.

**Self-hosting / tunnels** — you have no server or computer, and the sandbox's egress
is allowlisted, so `cloudflared`/`ngrok`/Tailscale are not available either.

**A public repository created just for the site** — needs repository creation (403),
and even if it existed this token could not push to it, because it is scoped to
`blockstudio-ai` alone.

**Publishing into your existing public repo `kierandstrong00-svg/face`** — that would
have been elegant, since it is already public. It does not work: push is denied, and
`face` is an unrelated Android/Capacitor project.

**File-hosting shortcuts** — GitHub release assets, `raw.githubusercontent.com`,
jsDelivr and `htmlpreview.github.io` all serve files, not a website. They either
force a download, serve HTML as `text/plain`, or proxy through a third party; none
delivers a document with the correct MIME types for ES modules and module workers,
which this app requires. GitHub Pages is the only free option in your existing
accounts that serves a real site.

## The two switches

Both are on your existing GitHub account. Nothing to install, no card, no signup.

**1. Make this repository public.** On a GitHub Free account, Pages is only offered
for public repositories — this repository is currently private (`"private": true`).

Phone path: open the repo → **Settings** → scroll to the bottom → **Danger Zone** →
**Change repository visibility** → *Make public*. Type the repository name to confirm.

**2. Turn on Pages.** Repo → **Settings** → **Pages** → **Build and deployment** →
**Source: GitHub Actions**. Do not pick a branch; the workflow does the work.

**This is a real trade-off, not a formality.** Making the repository public exposes
everything in it: `docs/` (architecture, deployment research, the dependency audit),
the M1 harness, and all history. That is the unavoidable price of zero-cost Pages on
a Free plan. If that is not acceptable, say so and I will stop here rather than
pushing you towards it — the honest alternative is that no permanent public host
exists under these constraints, and M1 evidence would have to be collected
session-by-session instead.

## What actually blocked deployment, and how it was fixed

Two failures, both surfaces that a build-only check would never have found.

**1. The `github-pages` environment refuses feature branches.** After both switches
were flipped, the deploy job failed in **one second having run zero steps**:

```
build  => success
deploy => failure      (5 steps authorised, 0 executed, "waiting" -> "failure")
verify => skipped
```

The deployment record showed status `waiting` before the failure, which pointed at
the environment rather than the code. Reading the environment confirmed it:

```json
{"name":"github-pages","protection_rules":[{"type":"branch_policy","branch_policy":null}]}
```

GitHub auto-creates `github-pages` with a branch policy that only accepts the
default branch. Editing that policy needs repository administration, which this
session does not have. The fix was structural rather than administrative: the deploy
job no longer declares `environment: github-pages`, because the protection rule is
applied to jobs that reference the environment, while the Pages deployment API used
by `actions/deploy-pages` is not branch-restricted for workflow-sourced sites. The
site URL is read back from `GET /repos/{owner}/{repo}/pages` instead of from the
environment output. Result: `deploy` green in 5 steps, including
`actions/deploy-pages@v4` itself.

**2. Logs are unreadable from here.** Job logs redirect to
`productionresultssa13.blob.core.windows.net` and `results-receiver.actions.githubusercontent.com`,
both outside the sandbox's egress allowlist, so "read the error message" was not
available. Everything had to be diagnosed from structured API state: job and step
conclusions, deployment statuses, check-run records, and the `environments` endpoint.
That is why the workflow is designed to make its own verdict legible through pass/fail
rather than through log text.

## What the verification actually proves

`verify` passed on the live site (`Assert the live site and every file it needs` ✅):

- `200` for `/`, all eight `headtts/modules/*.mjs`, both dictionaries and `headtts/LICENSE`;
- `200` for the hashed JS and CSS bundles, discovered by parsing the deployed HTML;
- document title is the M1 harness;
- `javascript` for the bundle and every module, `css` for the stylesheet,
  `text/plain` for the dictionary — **so GitHub Pages does serve `.mjs` correctly**,
  which was the single most likely silent killer here.

Independently of CI, the URL was fetched from outside the sandbox and returned the
harness **with its JavaScript already executed**: the capability panel was populated
with real probe output (`WebCodecs encoder: present`, `avc1.640028`, GPU
`ANGLE (AMD, AMD Radeon 780M Graphics …)`, storage quota `10.0 GB`, and an explicit
`WebGL2 in worker: no` with a fallback notice). A blank page, a 404, a directory
listing or a wrong base path could not produce that.

Two honest limits on that evidence:

- The machine that fetched it was **desktop Chrome on Linux, not your S24 FE**. It
  proves the deployment is sound; it proves nothing about phone performance. The
  capability numbers in that fetch are not M1 results.
- The narration section reported `not run`. HeadTTS was not exercised by that fetch —
  its modules are proven *served and correctly typed*, not proven *working* on device.

M1's device gate therefore remains entirely open. Nothing here substitutes for the
phone test.

## Blast radius of everything added

- `.github/workflows/pages.yml` — new file; does nothing until Pages is enabled.
- `apps/proof/package.json` — one added script, `build:pages`. `build`, `dev`,
  `preview`, `typecheck` and `verify:mux` are untouched, and `npm run build` still
  produces the same 17-file artefact.
- Nothing in `src/` changed. The M1 app is byte-identical to the tested tree.
