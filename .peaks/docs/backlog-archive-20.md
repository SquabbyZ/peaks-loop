## Decision record — 2026-10-19 (user rulings + technical dispositions)

The 24h run closed every implementable item; this record dispositions the remainder so that "still
open" means a decision is pending, not that nobody looked. Each row is either a user ruling (marked
**DECIDED**) or an accepted residual with its reason. Nothing here is silently changed.

| Item | Disposition | Reason |
| --- | --- | --- |
| §2.53 / §7.7 tag-push gate | **DECIDED (user): keep the meta layer frozen.** | No `.husky/` change; releases push `main` and the tag together, which makes the change set non-empty. Re-evaluate only if a release is actually blocked. |
| §3 / §7.8 / §12.4 file-size debt | **DECIDED (user): ratchet only, no bulk split.** | Splitting without compressing raised lint debt in the measured recipe; the split is itself a regression surface. Split only where a slice has a behavioural reason to touch the file. |
| §7.6 integration config | **DECIDED (user): stays out of the default config.** | The suite is slow and needs a host surface; CI's `integration-suite` job plus the explicit local invocation is the closure. |
| §7.1 load-sensitive family / §11.7 staged-size-leg | **DONE 2026-10-19 (`rid-test-stability`, `b6174b8c`).** | Per-file timeouts, the daemon race fixed at its source (atomic quarantine reclaim), the walker exclusion pinned, and the staged-size rule extracted so reverting it reds on a clean checkout. |
| §13.A coverage floor | **DECIDED (user): wait for the first fully green CI, then calibrate.** | The runner refuses a non-green suite by design; hand-lowering would fabricate evidence. |
| §13.A README count / canonical | **DECIDED (user): Chinese is canonical; the count stays marked unverified.** | The asserted property is agreement between the two READMEs; the absolute number needs a full per-package run. |
| §2.3 two vocabularies | **CLOSED (technical).** | Documented as intentional in `code-context-now-mapping.ts` and pinned by the reconciliation suite (one action per kind, divergence only in the auto-fire band). |
| §2.7 / §2.8 / §2.9 / §2.14 / §2.21a | **ACCEPTED residual.** | Each is bounded and recorded with its reach measured; widening the guard would add false positives against live files (§2.14's own lesson). |
| §7.2 two red lines | **ACCEPTED (one half by design).** | The CLI-level red line gates today; the `Edit\|Write\|MultiEdit` entry is not installed, and installing it is a meta-layer change of the same kind §2.53 freezes. |
| §7.3 subset classification | **ACCEPTED (design tension).** | `test:changed` intentionally selects the subset; the consistency guards ride the fallback. Moving them would grow every slice's run for a guard that already runs in CI. |
| §7.5 commit ban on Claude Code | **ACCEPTED (a) by decision; (b)/(c) recorded.** | The ban is enforced where the hook can see it; a vendor that swallows a deny is a runtime property, not a repo one. |
| §9.5 dispatch-ledger `finalize` | **ACCEPTED as a runner obligation.** | The verb and its recovery path exist and were exercised; not calling it is contract adherence, recorded in the dispatch reference. |
| §9.13 sha256-locked handoff | **ACCEPTED (by design).** | Immutability is what makes the handoff trustworthy; a corrected count goes in a new artifact, not a backfill. |
| §9.15 / §9.16 / §9.20 / §9.28 / §9.32 | **ACCEPTED, recorded disciplines.** | Each names a class (repair-as-narrowing, dead-file activation, per-dispatch preamble cost, latent-gap reachability, an external gate). None has a repo-side switch. |
| §9.40–§9.49 | **ACCEPTED, recorded disciplines.** | Heading discipline, PATH-binary drift, job/artifact-contract exclusivity, checkpoint undo, slot confusion, shadow-block triggers, the commit file-size gap, positional-class sweeps, active-session resolution. The actionable ones are pinned by memories or tests; the rest are process rules. |
| §10.7 docs-only full suite | **ACCEPTED (by design).** | The fallback is deliberate; the cost is measured and paid knowingly. |
| §11.5 `--rescope` waiver | **ACCEPTED (gate, frozen).** | No ceiling rose in this run; the comment-vs-code gap stays a latent item under the same meta-layer freeze as §2.53. |
| §14.9 / §14.15 process traps | **ACCEPTED, documented.** | Quoted-glob and per-slice CI reading are already stated in the SLICE guidance and the memories; no code carrier can enforce them. |
| §1.3 moved `test-style-contract.md` | **UNCLOSABLE from this repo.** | The consumer-visible path is `node_modules/peaks-loop/contracts/…`; downstream verification is not in this tree. |
| §16 `transitionRelease` message on an unknown stage | **RECORDED (unreachable in-repo).** | Every caller passes `readReleaseState` output and the reader now fails closed; the fallback `?? []` is a one-line guard for a direct library caller. |
