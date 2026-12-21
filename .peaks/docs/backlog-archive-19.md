## 16. The 2026-10-18 evaluation follow-up — a shrink-only ratchet, a derived gate builder, and two expired soft gates

The 2026-10-18 evaluation selected the P0 items and shipped two slices. Both are committed locally. This section records what moved, what did not, and the one observation that outranks the two slices.

| | Commit | What shipped |
| --- | --- | --- |
| **P0-4** | `f02c6be6` | **An expired-grace ratchet.** 129 `grace: 1 minor release` markers across 83 tracked `src/**` files carried a v2.14.0 grace note at v4.1.6; nothing enforced the expiry. `tests/unit/standards/expired-grace-ratchet.test.ts` + `_expired-grace-scan.ts` scan `git ls-files -z -- src`, compare against `.peaks/lint/expired-grace-baseline.json` (83 entries / 129 occurrences, `currentMinor: 4.1`), and fail on a new unblessed marker, a changed count, or a stale baseline entry. A control arm proves the detector can fail; two real control runs (removing a baseline entry; adding a fake one) reddened for the stated reasons. **The 129 catches were not rewritten** — the ratchet records the debt and forbids growth. |
| **P0-2** | `98f5ed60` | **`rdGatesForType` derived from the contract table.** `pipeline-verify-rd-phase.ts` holds one `RD_EVIDENCE_GATES` table and a pure `deriveRdGates`; `pipeline-verify-gate-support.ts` loses the inline builder and the duplicate `RD_EVIDENCE_PROBE` map (net −75 lines). The six-type lists are unchanged by measurement and pinned by a 15-case test. §14.8 is closed above; §14.7 remains open. |

**Two soft gates are past their stated expiry and still soft-pass.** At `rd:qa-handoff` for the refactor, the transition returned `ok: true` with two warnings:

- `mut/mut-report.json` — `backCompatUntil: v2.14.0`, installed 4.1.6. No producer: `peaks mut *` requires `--input-sig` (TACT.sig), and the documented `peaks tact read` is not a registered command (§9.2's finding, still open).
- `rd/third-party-review.md` — `backCompatUntil: v2.15.0`, installed 4.1.6. No reviewer configured (`peaks reviewer status` → `configured: false`, `reason: no-reviewer-config`).

Neither artifact was hand-written. **The durable observation is that a `backCompatUntil` window is not enforced by anything**: the code still soft-passes roughly twenty minors after the stated expiry, so "past expiry" is a note a reader must notice, not a gate that fires. This is the same class as §9.2's "the code carries its own expiry note and nothing enforces it", and it is now the strongest remaining candidate for a small hardening slice: derive a hard-fail from the installed version at the stated `backCompatUntil`, or remove the window and give the two prerequisites a real producer.

**CLOSED 2026-10-18 — by `0cfc25c0`, after this section was written.** The commit leg now refuses a closed, missing
`backCompat` window unless `.peaks/lint/backcompat-expired-acceptance.json` carries a current entry
(path + until + reason + reviewBy, with `reviewBy` capped at two minors ahead); `verifyPipeline` counts
`checkExpiredBackCompatCommitGate` in `complete`, and `initWorkspace` seeds the list idempotently. The two windows
above are recorded as accepted debt with `reviewBy: v4.2.0`; the transition stays soft by design. **What remains is
the producer side, not the enforcement:** `mut/mut-report.json` still has no producer (`peaks tact read` is
unregistered), and `rd/third-party-review.md` now has one — `peaks reviewer run --write` — when a reviewer is
configured. §7.10 records that producer; the `mut` producer is still open.

**SHIPPED 2026-10-19 (rid `rid-mut-producer-chain`): the `mut` producer is no longer absent.** `peaks strat write` (strategy.md + `<out>.json`, STRAT.sig) and `peaks tact write` (verifies the strategy JSON's recomputed sha256, runs the AST gate, writes impl.json with `inputSig` = STRAT.sig) are registered in `src/cli/commands/strat-tact-commands.ts`, alongside the previously-documented-but-missing `peaks tact read`. The chain `strat write → tact write → tact read → mut run` is covered end-to-end by `tests/integration/rd/mut-producer-chain.test.ts`, which asserts `mut-report.json#inputSig` equals TACT.sig and that thresholds can report `"passed": true`. The expired `backCompatUntil` window itself is unchanged; what changed is that the artifact can now be produced.

**New finding (2026-10-18, found while closing §7.10):** `getSessionDir` / `tryGetSessionDir` state "must be a
single path segment", but they use `isUnsafePathInput`, which admits `a/b` — that predicate is a traversal guard,
not a single-segment guard. The reviewer producer now refuses `/` and `\` locally; the canonical session-dir helper
still does not. Impact is bounded to nesting under `.peaks/_runtime/` (no `..` escape), but the contract and the
predicate disagree. A dedicated single-segment predicate, used by both entries, is the fix.

**FIXED 2026-10-19 (rid `rid-session-id-single-segment`):** both entries now use
`isSinglePathSegment` — the traversal guard plus a `/`/`\` check — so `a/b` is refused with the existing
`Invalid session id: … (must be a single path segment)` message. `isUnsafePathInput` is unchanged (it is
used for artifact paths where separators are legitimate). Measured: `a/b` was admitted by both entries
and is now refused; `a\b`, `..`, `.` and absolute paths were and remain refused; a valid id returns the
canonical path. The injection control reds only the `a/b` arm. 34 call sites across 24 modules pass
plain identifiers, so no caller behavior changes beyond the rejection. The NUL axis and hand-rolled
`join` callers remain the helper's recorded limits, not new gaps.

**New finding (2026-10-19, found while closing §2.4):** `transitionRelease`'s refusal path builds its
message with `VALID_TRANSITIONS[from].join(…)`; when `from` is an unknown stage the property is
`undefined` and the call throws `TypeError: Cannot read properties of undefined (reading 'join')`
instead of refusing. In-repo it is unreachable — every call site passes `readReleaseState` output, and
the reader now fails closed — but a direct library caller with a hand-built state reaches it. The fix
is a fallback `?? []` in the message builder; left for a separate slice because it touches the
transition path §2.4 was told not to change.

**New finding (2026-10-19, found while closing §2.10's residual) — FIXED 2026-10-19 (rid `rid-lint-config-flag`):** `peaks lint check` and `peaks lint baseline` both registered `--config <path>`, but commander stores it as `options.config` while the action read `options.configPath`, so the flag was ignored. Both actions now read `options.config` and map it to the runner's `configPath`. Measured with a scratch config whose rule emits a marker: before, the default config ran and the marker never appeared; after, `check` and `baseline` both emit it. The injection control reds exactly the two `--config` arms. `detect-eslint` does not declare the flag and is unchanged.
