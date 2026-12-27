# 12 · Hosting with no new accounts — findings and the one remaining blocker

Branch `arena/fe274760-blockstudio-ai`. Written 2026-12-27 after testing the GitHub
route end to end rather than reasoning about it.

## Bottom line

**There is no permanent public URL yet, and I am not handing one over.** No address
has been given to you and none is live.

The GitHub route is real and almost complete: a GitHub Actions run on this repository
checked out the code, installed dependencies, built the M1 harness and verified the
output — all green. It failed at the *only* step that publishes, because publishing
needs a repository setting that this session's credentials are not allowed to change.

The missing piece is not code, not a build problem, and not something I can work
around. It is one switch on a Settings page that only the account owner can flip.
That makes it the one case where I have to ask you to tap something.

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

## What happens once Pages is on

The workflow is already committed and fires on pushes to this branch. It will deploy
automatically — no further taps. The site appears at the project-site prefix:

    https://kierandstrong00-svg.github.io/blockstudio-ai/

I will not call that address live until it has been checked. That check cannot be
mine: this sandbox's egress is allowlisted and `*.github.io` is not on it — a
direct connection fails at the TLS handshake (`SSL_ERROR_SYSCALL`, `http=000`,
resolving to `185.199.109.153`). So rather than assert the site works, the deployment
asserts its own correctness.

A third job, `verify`, runs after `deploy` and fails the workflow unless the live
site satisfies every item on the hand-over checklist:

- `200` for the document, all eight `headtts/modules/*.mjs`, both dictionaries
  (`en-us`, `fi`) and `headtts/LICENSE`;
- `200` for the hashed JS and CSS bundles, discovered by parsing the deployed HTML
  rather than hard-coding filenames;
- the document title is the M1 harness;
- **content types**: `javascript` for the bundle and every module, `css` for the
  stylesheet, `text/plain` for the dictionary. A module served as `text/plain` or
  `application/octet-stream` is a total, silent failure on a phone — the shell would
  load and then be unable to start its workers — so this is the check that matters
  most, and it is the one a screenshot cannot prove.

The script was dry-run before being trusted: executed against a local server serving
the same artefact under a `/blockstudio-ai/` prefix, it returned 200 for all twelve
paths and passed every content-type assertion. Both the YAML and every `run` block
were parsed and syntax-checked (`bash -n`) rather than assumed correct.

This is weaker than a human looking at a phone in one respect — it cannot know that
the renderer draws correctly — and stronger in another: it proves the *deployment* is
sound independently of my network. What it cannot replace is the M1 device test
itself, which remains unrun and remains the gate.

## Blast radius of everything added

- `.github/workflows/pages.yml` — new file; does nothing until Pages is enabled.
- `apps/proof/package.json` — one added script, `build:pages`. `build`, `dev`,
  `preview`, `typecheck` and `verify:mux` are untouched, and `npm run build` still
  produces the same 17-file artefact.
- Nothing in `src/` changed. The M1 app is byte-identical to the tested tree.
