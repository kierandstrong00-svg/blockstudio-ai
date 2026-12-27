# 17 · The target format: narrated story-shorts

Reference: **"Skills For War"** — SensBlox, 2:21, uploaded 2026-12-26, 1.4 M views,
37 k likes. Analysis below is from the transcript and its metrics.

**What I could measure:** the script, its pacing, and the format's structure.
**What I could not see:** the visuals (`i.ytimg.com` is unreachable from this
environment). Everything about art direction below is inference from the script and
the channel, and is labelled as such. I am not going to pretend I watched it.

---

## 1. The measurements

| Metric | Value | What it means for us |
|---|---|---|
| Duration | 141 s | Shorts allow 3 min; our 30 s demo is a seventh of this |
| Words | 461 | ~200 words for 60 s, ~460 for 2:20 |
| Narration rate | **196 words/min** | Fast, urgent, no dead air. Not audiobook pace |
| Sentences | 69 | The story's beat count |
| Seconds per sentence | **2.04 s** | One visual idea per ~2 seconds |
| Beats per minute | 29 | A cut or a new tableau roughly twice a second |

That last row is the single most useful number in this document. **The format is not
a film with shots; it is a slideshow of story beats at 2 seconds each, welded
together by continuous narration.** It is much closer to a visual audiobook than to
cinema, and that distinction should drive the whole product design.

Our Stage 1 demo cuts every 2.7 s over 30 s. The *rate* is already close. What is
missing is duration, variety and, above all, narration.

---

## 2. The formula

This is a highly engineered narrative shape, and it repeats across the genre:

1. **Premise with a rule** (0–20 s): the world has one mechanic, stated plainly
   ("everyone has a skill"). Held to a single sentence.
2. **Escalation by count** (20–55 s): *"By the end of the first month, I had 20. By
   the end of the year, I had 500."* Numbers do the work of a montage, and they give
   the editor a licence to reuse one crowd shot with different captions.
3. **Personal cost** (55–85 s): the mechanic lands on someone the narrator loves.
   This is where the story stops being a premise and becomes a wound.
4. **Moral coercion** (85–120 s): an authority figure forces a choice that cannot be
   refused, using a hostage the audience already cares about.
5. **Twist on the final line** (120–141 s): the coercion was a lie, and the narrator
   has already done the unforgivable thing. Ends mid-implication, no resolution.

Three structural lessons that matter more than any visual technique:

- **First person, present tense, short sentences.** "I touched his shoulder. He
  stood up."
- **The ending is a betrayal the audience sees one beat before the narrator does.**
- **No scene is decorative.** Every sentence advances the story; there is not one
  establishing shot for its own sake.

---

## 3. What this format demands that BLOCKSTUDIO cannot yet do

| Requirement | Reference does | We have | Verdict |
|---|---|---|---|
| Narration | Continuous, single voice, 196 wpm | HeadTTS **broken** (unresolved) | **P0 blocker** — without it this format cannot exist |
| Beat grid | 69 beats, 2.04 s each | 11 shots in 30 s | Need authored longs + a compiler that maps beats to shots |
| Cast | Narrator (child), Cade, mom, chancellor, general, Mira, Blaze Brothers | 3 characters, 2 used | Need a cast library of ~8 and per-story casting |
| **Crowds** | 500 soldiers; protesters outside the capital | none | **New capability.** Instanced rigid avatars are cheap — this is the one place our architecture is genuinely advantaged |
| Sets | battlefield, camp, town, council room, fireside, capital square, posters | 2 | Need 6–8, from the same prop kit |
| Captions | Word-level on-screen text (most Shorts are watched muted) | none | **P0.** Burned-in captions are non-optional in this genre |
| Emotion | Close-ups on faces during the twist | closeup preset exists | Faces are blocky; needs expression (brows, eyes, mouth) to carry a beat |
| Duration | 141 s | 30 s demo; render loops any length | Architecture allows it; nothing has been tested past 30 s |

The uncomfortable conclusion: **the gap is mostly narration and captions, not 3D.**
A viewer forgives simple visuals on a strong script with a good voice and readable
captions. They do not forgive silence.

---

## 4. Revised priorities

This reference reorders the roadmap. Previously I put the Voice Studio at Stage 4.
That was wrong for this format.

1. **TTS must work.** It is not a feature among many; it is the medium. Until the
   diagnostic explains why it fails on device, every story plan is theoretical.
2. **Captions are part of the picture, not an accessibility afterthought.** They are
   burned in, word-timed, and they carry the story for muted viewers.
3. **Crowds.** A faithful version of this genre needs 40–500 figures on screen. Our
   rigid-part rig makes this *easy* — one geometry, instanced, no skinning — which
   is exactly the capability a skinned-mesh competitor cannot cheaply match.
4. **A story compiler that works in beats of ~2 s**, because that is the unit the
   format is actually written in.
5. **Sets and cast volume.** Six sets, eight characters, authored once, reused
   across every story.

---

## 5. Proposed next stage: **Stage 1.5 — The Story Short**

Not Stage 2 (timeline). Still not Stage 2. The timeline is a tool for editing; this
is a demonstration of the *product's actual promise*, and it needs less than a
timeline.

**Target:** a 90-second original story in this exact format — narration, captions,
cast, crowd, 4 sets, ~45 shots at ~2 s.

**Acceptance criteria:**

1. 90 s, 3 000 frames at 30 fps, exported from the phone in one pass.
2. Narration: one voice, ~200 words, continuous, no audible gaps.
3. Captions: word-timed, burned in, legible at 720×1280.
4. Cast: 3 named characters plus a crowd of at least 40 instanced figures.
5. Sets: 4, reusing the existing prop kit.
6. ~45 shots, no two consecutive shots sharing a camera preset or framing.
7. One twist at the end, structurally (the script below demonstrates it).
8. Exported MP4 plays on the phone with sound and readable captions.

**Explicitly out of scope for 1.5:** timeline editing, character creator UI, AI
Director prompt input. Those stay in Stage 2–5. Stage 1.5 proves the *output
format*; the tooling to author it comes after.

**Ordering inside 1.5:** captions and crowd can be built now, in parallel with the
TTS investigation, because neither depends on it. Narration gates the final render.

---

## 6. Worked example — an original 90-second story

Written to the measured formula, not copied from the reference. This is the kind of
script the compiler must turn into shots; it is also the acceptance test.

> **THE BOY WHO FIXED CLOCKS** (90 s, ~200 words)
>
> In our town, every clock stopped the day the war began. I was nine. I fixed one.
> A soldier's watch, dropped in the mud. It ticked. He looked at me like I'd done
> something holy. Word spread. A watch became ten. Ten became a hundred. By winter
> I had a workshop, and a line outside it every morning. Soldiers came back from the
> front to have their father's watch made new. I could fix anything with a spring in
> it. They called me the clock boy. Then my father's watch came home without him. I
> opened it. The spring was snapped, the glass was cracked, and the hands had stopped
> at 4:10. I fixed it. It ticked. It kept perfect time. For three days I carried it,
> listening. Then I understood what I had done. Every watch I had repaired had
> brought a man home. Not his body. His time. My father's watch was running, and my
> father was not. I did not break it. I still wind it every morning, at 4:10, and I
> wait. Because somewhere out there, my father has ninety years left to live, and he
> is spending them all in the wrong direction.

**Beat map (each row ≈ one shot at ~2 s):**

| # | Beat line | Shot intent | Set |
|---|---|---|---|
| 1 | "every clock stopped the day the war began" | wide, silent town square, clocks mounted on a wall | Town |
| 2 | "I was nine. I fixed one." | close, child hands, tiny watch | Workshop |
| 3 | "He looked at me like I'd done something holy" | over-shoulder, soldier looking down | Muddy road |
| 4 | "A watch became ten." | medium, line of soldiers | Workshop |
| 5 | "By winter I had a workshop" | wide, crowd outside a lit door | Workshop |
| 6 | "Soldiers came back to have their father's watch made new" | close, two hands exchanging a watch | Workshop |
| 7 | "Then my father's watch came home without him" | medium, watch on a table, no person | Kitchen |
| 8 | "The hands had stopped at 4:10" | extreme close, dial | Kitchen |
| 9 | "I fixed it. It ticked." | close, hands, spring seating | Workshop |
| 10 | "Every watch I had repaired had brought a man home" | wide, wall of ticking watches | Workshop |
| 11 | "My father's watch is running, and my father is not" | close-up, face, no dialogue | Workshop |
| 12 | "I still wind it every morning, at 4:10, and I wait." | wide, empty chair, morning light | Kitchen |

That is 12 *distinct* setups for 90 s once each line is extended to two shots. The
compiler's job is to expand this into ~45 shots by alternating wide/medium/close on
each beat — which is exactly the alternation the reference uses.

---

## 7. Honest assessment of feasibility

| Question | Answer |
|---|---|
| Can our renderer draw this? | Yes. Crowds of 500 instanced figures are ~2 draw calls each batch; the whole scene stays under ~150 draw calls |
| Can we export 3 000 frames on the phone? | Probably — untested. M1's per-frame cost is the number that decides it, and it is still unmeasured |
| Is the bottleneck 3D? | **No.** It is TTS and captions |
| Is the bottleneck writing? | Partly. The formula is learnable and the compiler can enforce the beat grid, but the twist is craft |
| Biggest risk | TTS never working on device would make the whole format unbuildable. That is why the diagnostic comes first |

---

## 8. What I need

1. **Run `Diagnose TTS` on the phone** and send the result. Everything here depends
   on it, and it is a two-minute test.
2. **Approve Stage 1.5 as specified in §5**, with captions and crowd started first
   (neither depends on the TTS outcome).

One question I would otherwise have to guess at: **is the appeal here the story
format, the Roblox-like look, or both?** It changes what I optimise next — more sets
and crowd fidelity, or a stronger story compiler. If I get no answer I will assume
both, and build the story compiler first, because a great script with simple
visuals beats the reverse.
