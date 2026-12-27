# 10 · M1 device results — Samsung Galaxy S24 FE

Status: **NOT YET RUN.** This document is the protocol and the results template.
It stays "not run" until real numbers from the phone are pasted into §5.

The harness is live at **https://kierandstrong00-svg.github.io/blockstudio-ai/**
and is deployed from this branch by a workflow that verifies its own output.

---

## 1. What changed to make each gate measurable

Before this pass, two of the six gates could not be answered honestly: narration
never reached the exported file, and "does the MP4 play" depended on me believing a
checkbox. Both are now measured rather than asserted.

| Your gate | How the harness now answers it |
|---|---|
| 1. Genuine 720p MP4 | `inspectMp4()` walks the top-level boxes of the file just produced (`ftyp → moov → mdat`) and reports brand and total bytes. Fails loudly on a truncated or unindexed file. |
| 2. Plays on the phone | `probePlayback()` hands the blob to the browser's own media stack: `loadedmetadata` gives real `videoWidth`/`videoHeight`/duration, then it seeks to prove a frame actually decodes. |
| 3. Plays outside the browser | A **Share** button uses the OS share sheet (`navigator.share` with files), so the MP4 can go to the gallery/player. The share sheet is the only way a browser file becomes a normal phone file without a desktop. |
| 4. Interruption and resume | Existing: cancel-and-resume, plus a **simulated tab kill** that terminates the worker mid-render and resumes from the last durable IndexedDB checkpoint. Hard tab kill is also testable (see §3, step 6). |
| 5. Narration with visemes | Now end-to-end: narration PCM becomes the export soundtrack, and a `visemes[]` track in the job drives `setViseme()` **per frame inside the worker**, so the lip-sync is baked into the MP4, not just the preview. |
| 6. Browser limitations | The capability panel plus the report JSON capture codecs, worker WebGL2, storage, isolation, and a free-text notes field. |

Everything above is additive. With narration off, the export path is byte-for-byte
the behaviour that was already verified (procedural bed, same codec negotiation).
`verify:mux` now runs 20 checks in Node, including four that cross-check the new
device validator against the real muxer output — so the validator cannot quietly
bless a broken file.

---

## 2. Before you start

- Use **Wi-Fi** for the first narration run: the model is ~86–92 MB.
- Chrome on the S24 FE, portrait, screen brightness up — you will be watching for
  black frames and stutter.
- Do the run **in one sitting** if you can; the report is assembled from live state.

---

## 3. The test, in order

**Step 1 — capability panel.** Open the URL, scroll to *Browser capability*, wait for
"Full support" or whatever it settles on. Do not proceed until the codec list fills in.

**Step 2 — narration first.** In *Narration + visemes*, press **Synthesise**. Wait.
Note the status line: it should end at `ready: N visemes`. Press **Play** and listen.
The mouth in the preview should move; the badge should read `timestamps valid`.
*(If it downloads and fails, that is itself a finding — record the error text.)*

**Step 3 — export with narration.** Leave *Include narration audio + lip-sync in the
export* ticked. Press **Run**. Watch the mouth during export in the preview. When it
finishes you should see three new numbers: **MP4 structure = valid**,
**Browser decode = 720×1280**, **Seekable = yes**.

**Step 4 — play it.** Press **Play** on the result. Then press **Save MP4 to device**,
open it from Downloads/Gallery (not from Chrome), and watch it end to end, with sound.
This is gate 3 — the only way to prove it. Record what the player was called.

**Step 5 — interruption.** Choose **15 s (450 frames)**, press **Run**, and when the
progress bar is past about a third press **Kill worker mid-render** (the simulated tab
kill). Then press **Resume**. It must continue from the last checkpoint rather than
frame 0, and the final file must still be valid.

**Step 6 — hard tab kill (optional but valuable).** Start a 15 s render, and while it
runs, close the tab entirely (swipe it away). Reopen the URL. If a resume point is
offered, resume; the question is whether progress survived a real process death. If
nothing is offered, note that — it is a real answer and it informs M2.

**Step 7 — send the evidence.** Press **Download JSON** (and **Save summary .txt** if
convenient) and send both back. The JSON is the authoritative record; the summary is
human-readable. If sharing is awkward, select all in the report box and copy it.

---

## 4. What I will read out of the report

- `exportIntegrity.mp4` — boxes, brands, byte count (gate 1)
- `exportIntegrity.browserDecode` — dimensions, duration, seekable (gate 2)
- `exportIntegrity.narrationInExport` — true/false (gate 5)
- `benchmark.msPerFrame`, `msPerFrameRenderOnly`, `projected90sMs` (gate: render cost)
- `interruption` — `killedAt`, `resumedFrom`, `ok` (gate 4)
- `narration.visemesValid`, `visemeCount`, `durationMs`, `synthMs` (gate 5)
- `capabilities` — codecs, `worker.webgl2`, storage, isolation (gate 6)

---

## 5. Results — TEMPLATE, UNFILLED

> Every field below is a placeholder. Nothing here is a measurement yet.

### Gate 1 — genuine 720p MP4
| Field | Expected | Actual |
|---|---|---|
| MP4 structure | `valid`, boxes `ftyp>moov>mdat` | **not run** |
| Dimensions | 720 × 1280 | **not run** |
| Video codec | `avc1.640028` or device best | **not run** |
| File size | plausible for length | **not run** |
| Audio track | present when narration included | **not run** |

### Gate 2 — plays on the phone
| Field | Expected | Actual |
|---|---|---|
| Browser decode | ok, 720×1280 | **not run** |
| Seekable | yes | **not run** |
| Playback by eye | smooth, no black frames | **not run** |

### Gate 3 — plays outside the browser
| Field | Expected | Actual |
|---|---|---|
| Share sheet available | yes on Chrome Android | **not run** |
| Opened in (app name) | Gallery / Photos / VLC | **not run** |
| Audio present | yes | **not run** |
| Sync correct | speech matches lips | **not run** |

### Gate 4 — interruption and resume
| Field | Expected | Actual |
|---|---|---|
| Simulated kill: last checkpoint | > 0 | **not run** |
| Resume continued from | = checkpoint | **not run** |
| Final file still valid | yes | **not run** |
| Hard tab kill survived | yes / no | **not run** |

### Gate 5 — narration, playback, lip-sync
| Field | Expected | Actual |
|---|---|---|
| Visemes valid | true | **not run** |
| Viseme count | roughly 10–20 per second | **not run** |
| Audio duration | matches speech | **not run** |
| Model download time | one-off, ~86–92 MB | **not run** |
| Synth time | a few seconds | **not run** |
| Lip-sync in preview | moves with speech | **not run** |
| Lip-sync in exported MP4 | moves with speech | **not run** |

### Gate 6 — browser limitations observed
| Field | Expected | Actual |
|---|---|---|
| WebGL2 in worker | **this is the open question** | **not run** |
| Resulting export path | worker GL, or fallback needed | **not run** |
| Thermal behaviour | throttle during export? | **not run** |
| Codecs | H.264 hardware encode | **not run** |
| Storage quota / persistence | granted? | **not run** |
| Other oddities | — | **not run** |

### Per-frame cost and 90-second projection
| Field | Expected | Actual |
|---|---|---|
| Render ms/frame | ≤ 33 ms at 720p30 | **not run** |
| Encode ms/frame | — | **not run** |
| Total ms/frame | — | **not run** |
| Projected 90 s | from `msPerFrame × 2700` | **not run** |

---

## 6. Known risks I expect these tests to settle

1. **Worker WebGL2.** The capability probe has reported `webgl2 in worker: no` on a
   desktop Chrome, while `renderWorker.ts` builds a `THREE.WebGLRenderer` on an
   `OffscreenCanvas` in a worker. If the probe is right, the export path is broken on
   device, and gate 1 fails for a reason no amount of Node testing could reveal. The
   fallback (composite on the main thread, transfer frames to the worker to encode) is
   designed but not written.
2. **AAC at 24 kHz.** Narration arrives at the TTS sample rate (Kokoro is 24 kHz), and
   the audio track is now written from that buffer. AAC at 24 kHz mono is legal, but if
   a device's encoder refuses it the audio track degrades and the MP4 has no sound —
   which is exactly what gate 3 checks by ear.
3. **Thermal drift.** A 90-second projection is arithmetic, not measurement. If
   `msPerFrame` rises through the run, the projection is optimistic; the report keeps
   first-frame and last-frame timings precisely so this is visible.

---

## 7. If a gate fails

Send the report anyway. A failed gate with numbers is more useful than a passed gate
with none. Specific first moves: gate 1 failure with `probePlayback` ok points at the
validator, not the export; gate 1 failure with worker GL missing confirms risk 1 and
triggers the fallback in M2; gate 5 failure with preview working but no audio in the
MP4 points at AAC sample-rate negotiation.
