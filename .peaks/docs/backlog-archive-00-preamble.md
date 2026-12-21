# peaks-loop Backlog

> Created 2026-09-19 from the Phase A defect-closure session (16 commits, `dc44116b..ae46e118`, released as 4.0.54).
> Everything here was **found and verified** during that session but **deliberately not fixed** — either out of the
> slice's scope, or because it needs a decision rather than an implementation.
>
> **How to read an item.** Each one names where it lives, what was actually measured, and why it was left. Nothing
> here is a guess: if an item says "measured", a command was run. If it says "not measured", that is stated too —
> the session's single most common defect shape was a claim whose evidence was never gathered, so the absence of a
> measurement is written down rather than hidden.
>
> **Revised 2026-09-24** — an audit pass, not a new session, and not by the session that wrote the rest.
> Changed and marked inline: **1.2, 1.3, 2 preamble, 2.1, 2.4, 2.9, 2.10 (new), 2.11 (new), 3, 6.1, 6.2**.
> The pass began as a re-measurement of §3, and its finding turned out to be about this document:
> **`cf21d188` — the 1129-file reformat — invalidated the line numbers quoted throughout**, and two items
> were wrong beyond that (§2.9's file size, §2.4's second half). Every correction is a measurement and its
> command is given inline. Where something is unverified, that is said.
>
> **Later the same day — §2.11 was fixed** (rid `rid-muf2sasw`), and the work changed three of this
> document's own entries. §2.11 now records what shipped, and that **its first implementation was wrong
> in exactly the shape this document is about** (a `fresh` verdict over an incomplete `dist/`, reachable
> from `pnpm dev`) — caught by an independent QA agent, not by its author. **§2.12 and §2.13 are both new, and §2.12 is the more serious.** §2.12: the emit check walks
> only the **top level** of `src/`, so **19 of 37 sources** are invisible to it — the §2.11 shape one
> directory down, because a nested emit _is_ imported. It is **pre-existing** (`bef907a4`, 2026-07-30,
> proven with `git log -S`), so it must not be attributed to §2.11. §2.13 is the root-`dist/` axis:
> **two** files rather than the one an earlier pass claimed, and one of the two failed _without_ any
> remediation text **— as that pass measured it on 2026-09-24, before §2.13's 2026-10-19 fix; the failure is
> directed now (§2.13, §18.3)**. Note also that three competent measurements of the same import count (190 / 192 / 195)
> disagree, which is why those numbers were dropped rather than pinned — a permanently-reproducible wrong
> number is worse than no number. The same disease appears on a _timing_: four measurements of one
> `pnpm build` spread **8.89 s – 14.2 s**, and that spread is host variance, so §2.13 carries a range.
>
> **Revised 2026-09-25 — a rescue, not an audit.** §2.14 and §2.15 are new. Both record material that
> existed **only in gitignored session artifacts** (`rd/…-repair-5-handoff.md` §4 and
> `qa/security-…md`), whose home does not survive the session that wrote them. Nothing here was
> re-measured — every number is quoted from the report named inline, and where a claim was never
> measured that is said rather than smoothed over. The rescue changed no verdict: §2.14's three sites
> remain deliberately unfixed, and §2.15's four findings were **decided the same day — queued as work
> items, not accepted** (the call was the user's, and it is recorded in the entry rather than left
> implied).
>
> **Same day, later again.** §2.15's F3 and F4 were then taken as job `pkg-build-guard-lows` slice 1
> and are **fixed** — see §2.15's Outcome block, which also records a third defect the slice found. So
> §2.15 is no longer a queue entry for all four findings; **F5 and F6 were taken as slice 2 of the
> same job and are now dispositioned** — F5 closed, F6 closed as a claim (F6.4 accepted on the
> boundary, F6.5 **DOCUMENTABLE**).
> Slice 2 then **failed its own QA cycle on one claim and was repaired**: F6.5's premise was first
> measured FALSE against pnpm **12.6.0** (the global binary) and, at this repository's own pinned
> **10.11.0**, measures TRUE — the guard's package set and the build's set are defined by two different
> rules and do **not** agree. Repair 1's block below owns that correction, the three other items the
> review raised, and the rule that came out of it: **a measurement about pnpm must name the pnpm
> version it was taken under.** §2.8 gained one entry from the same slice.
>
> **Revised 2026-10-12 — a drain, not a new session.** The user ruled that a session handoff is a
> **transient carrier** and this file is the durable home of "what is left", so the 2026-10-10
> session handoff was drained into **§7 (new, items 7.1–7.15)**
> — source §2.1…§2.15, appended; **§§1–4 are untouched and no existing item was renumbered.** A
> session handoff holding a second copy of this question in a second directory is what produced the
> staleness the drain fixes. The source's own corrections were carried **into** the items they
> correct (7.1's two-to-**six** flake family, 7.4's superseded `← P1`, 7.12's three counts, 7.14's
> error code), because deleting the carrier would otherwise have deleted them. What the source did
> **not** carry as a defect — its delivery table, its document/memory cross-links, and its four
> lessons — is dispositioned at **7.A / 7.B / 7.C** rather than dropped; two of the four lessons have
> no home in `.peaks/memory/` and are named there.
>
> **Revised 2026-10-13 — §8 is new, and it is the first section here whose items were found by _being
> blocked_.** Two `PreToolUse` hooks refused work they were not written to refuse: the worktree gate
> demands a grant that only the user can issue while telling the agent to issue it itself (8.1), and
> the piped-test-run hook matches its guarded shape anywhere in the command text, including inside
> quoted strings and a fixture being fed to the hook script (8.2). Both were hit while doing ordinary
> work in one session, and 8.2's strongest measurement is that **the hook refused the command that
> would have compared its own header's documented exception against its implementation**, so that
> comparison could not be completed. **No existing item was renumbered and §§0–7 are untouched.**
> The shared consequence is the one §7.B and 7.10 keep naming: a gate that refuses legitimate work is
> what teaches `--no-verify`, and `--no-verify` turns the gate off entirely.
>
> **Revised 2026-10-14 — §9's headings were corrected against measurement, and eight items were filed
> (`9.40`–`9.47`): the sweep's own record (`9.40`), four structural defects new to this session (`9.42`–
> `9.44`, `9.46`), two statements that correct an existing item rather than add a defect (`9.41` → §2.36,
> `9.45` → §2.46, the latter saying so itself), and one generalised rule (`9.47`).** The four decision items (9.1–9.4) had been **ruled by the user on 2026-10-13** and their
> headings still said *"needs the user's decision"* a full day later, so a reader trusting the heading
> would have re-implemented finished work; each now names the ruling, the date, and a commit **verified
> by `git` in this session**. A Rule-B sweep over every heading returned **20** candidates. **18** of them
> already recorded a resolution their heading did not — **17** by a Rule-B marker, and `9.2` by a
> differently-spelled `**FIXED BY …**` line that the rule's vocabulary does not match. Those **17 were
> corrected** by the rule (markers only, no body touched), and `9.2` was corrected as one of the four
> decision items, whose state is the **user's ruling** rather than a marker. **One more (`1.2`), reached by
> reading rather than by the rule, was left**,
> with its reason, because its body records a *decision*, not a resolution —
> adding the evidence would have been the sweep asserting rather than reporting. A note in §9 now states
> the thing that was missing: **a heading's state is not machine-checked either.** New items
> **9.40–9.47** carry this session's findings, which until now lived only in the gitignored run state.
> **No existing item was renumbered, and no item body was rewritten — every corrected heading is a marker
> change alone. The 17 Rule-B corrections sit in §2 (15) and §8 (2); the five remaining corrected headings
> are §9's `9.1`–`9.4` and `9.37`.**
>
> **Revised 2026-10-14, later the same day — §9.48 is new, and it was filed by walking into it.**
> The job `backlog-9x-drain` was resumed from a **fresh** session (`…-session-3cb9bc`) while its six rid
> carriers live under `…-session-2f9323`, and the two things that then happened are the item: the
> **artifact-contract pre-commit leg resolved the active session, found zero rids, and permitted the
> commit while saying so truthfully** — *"no rid to verify … Nothing was refused"* — and there is **no
> override on that path**, so the leg cannot be pointed at the right session by configuration.
> `verify-pipeline --rid … --session-id …` was then run explicitly and reported `complete: true` with all
> eight gates passed, so **the pipeline was followed and the hook did not check it** — the two claims are
> stated separately because this file keeps conflating a real check with a vacuous one. **No existing item
> was renumbered or rewritten; §9.48 is an append**, and its sibling is **9.42**, which is the same leg
> failing in the opposite direction.
>
> **Revised 2026-10-14, later again — §9.48 was fixed (`f9091db3`) and §9.49 records what the fix ships
> with.** The fix is a **redirect, not a refusal**: the leg verifies the newest sibling session that carries
> rid carriers instead of permitting the commit on an empty bound session. The refusal variant is the
> obvious repair and it was **measured and rejected** — six of eleven session directories carry zero
> carriers, so it would block every docs / chore / memory commit from them, which is the outcome the leg's
> own header warns about. Three follow-ups are filed in **9.49**, all tightening-only; one of them is a
> wrong number **this file's predecessor claim introduced** — the PRD handoff counted request FILES and
> called them rids — which is recorded there rather than quietly corrected, because the handoff is
> sha256-locked (9.13) and this entry is the only durable home the correction has. **No existing item was
> renumbered or rewritten; §9.49 is an append.**
>
> **Revised 2026-10-18 — §14.5 and §14.8 were re-measured, and §16 is new.** §14.5's `--rid` traversal is refused at HEAD by the request-id pattern, so its disposition no longer says "Present at HEAD"; no code was changed by the re-measurement. §14.8 is closed by `98f5ed60`. §16 records the evaluation follow-up: the expired-grace ratchet (`f02c6be6`, 129 markers / 83 files), the derived RD gate builder, and two `backCompatUntil` gates that still soft-pass past their stated expiry. **No existing item was renumbered, and §14.7 remains open.**
>
> **Revised 2026-10-19 — §17.1 is fully shipped.** Commit `ec106774` (session
> `2026-10-19-session-94b084`, rid `rid-step08-remedy-exemption`) exempts a real
> `peaks code detect-job` invocation from the Step 0.8 gate by reading the hook payload on stdin,
> and makes `--suggested-job-id` optional when `--is-job false` (default `single-task`). Commit
> `d08cf12f` (rid `rid-step08-ledger-provisional`) closes the other half: `peaks job init` writes a
> provisional decision when the session has none (and surfaces an unreadable existing one with a
> `--force` remedy), and the gate's block arms name exit 2. The entry records both halves, the
> evidence, the accepted residuals, and the repair rounds the independent reviews forced. **No
> existing item was renumbered.** §14.7's fix (`cfcb853f`) also landed after the 2026-10-18 line
> above, so the "remains open" note there is superseded by §14.7's own row.
>
> **Revised 2026-10-19, second pass — §2.38 and §9.50 are closed by measurement.** `peaks job
> add-slice` is registered and appends to an existing ledger (measured on a scratch job: `init`
> with one slice → `add-slice` returns `added: true, total: 2`), so §2.38's premise — that no
> subcommand can grow a slice list — no longer holds. The macOS job §9.50 left as AC-6 is green
> in the current CI matrix (run `39258473501`, `vitest + build (macos-latest, 24.x)` success), so
> the remaining gate is satisfied. **No existing item was renumbered.**

---
