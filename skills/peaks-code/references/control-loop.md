# Control loop — `peaks code control`

The control loop turns an observed failure into a criterion only after a human accepts it.
The CLI stores the declarations, runs the promotion gate, and reads the evidence; the LLM is
the operator; the user makes every promotion decision. `peaks code control` is a sub-group
of `peaks code` — it adds no top-level verb and no command behavior outside its own store.

Read this card when a slice declares a lane, opens a retrospective, promotes a criterion,
records a bulk transform, or asks what evidence a session produced.

## `contract set` / `contract show`

Declare what a lane controls before work starts.

```bash
peaks code control contract set --lane <lane> \
  --quantity correctness|information-gain \
  --constraint "<the constraint the lane runs under>" \
  --cost reversible|needs-discovery|irreversible \
  --project . [--json]

peaks code control contract show --lane <lane> --project . [--json]
```

- `--cost` fixes the evidence density: `reversible` → `post-hoc-sample`,
  `needs-discovery` → `pre-and-post`, `irreversible` → `pre-independent-full`. Deriving it
  is not optional; the store records the derived value.
- The contract also stamps the lane's criteria-bundle version at declaration time, so a
  later reader can tie a dispatch to the criteria that were in force.
- Store: `.peaks/control/contracts/<lane>.json`. `show` refuses with
  `CONTROL_CONTRACT_MISSING` when no contract was declared.

## `slice declare` / `slice show`

Declare the slice kind and its upstream setpoint before implementation.

```bash
peaks code control slice declare --rid <rid> --kind execution \
  --discovery-point "<where the outcome is discovered>" \
  --setpoint <brief-path> --project .

peaks code control slice declare --rid <rid> --kind exploration \
  --question "<the question the slice answers>" --time-box <minutes> \
  --setpoint none --setpoint-reason "<why no upstream brief exists>" --project .

peaks code control slice show --rid <rid> --project . [--json]
```

- `execution` must name its discovery point; `exploration` must name a question and a
  positive minute budget. The validator refuses the other kind's fields, not just a missing
  one (`INVALID_SLICE_DECLARATION`).
- The setpoint is the idea brief the slice implements. Exactly one form: `--setpoint <path>`
  freezes the brief's repo-relative POSIX path and its sha256 at declaration time, or
  `--setpoint none --setpoint-reason <why>` records that no brief exists. A missing form is
  refused (`EMPTY_SETPOINT_PATH`), so is a blank path, a blank reason
  (`MISSING_SETPOINT_REASON`), and a path that traverses (`SETPOINT_UNSAFE`), escapes the
  project (`SETPOINT_OUTSIDE_PROJECT`), is missing (`SETPOINT_MISSING`) or is not a file
  (`SETPOINT_NOT_A_FILE`).
- Re-declaring the same rid with a different brief hash appends the previous setpoint to
  `setpointHistory`; an unchanged setpoint appends nothing. This is the only recorded
  change path.
- `show` returns the stored declaration, its setpoint and history, and `setpointState`:
  `frozen` (the brief's current bytes still match), `changed` (the brief was edited after
  declaration), `none`, or `unset` (a declaration written before setpoints existed).
  `changed` is visible drift, not a hard failure — the stored hash still identifies the
  decision that was made.
- Store: `.peaks/control/slices/<rid>.json`.

## `criterion list` / `criterion promote` / `criterion reject` / `criterion defer`

The criterion is the asset the loop injects into a dispatch. The store keeps the full
validated criterion, one document per id, under `.peaks/control/criteria/<lane>/<id>.json`;
the ref-only bundle a dispatch reads is `.peaks/control/criteria/<lane>.json`.

```bash
peaks code control criterion list --lane <lane> --project . [--json]
peaks code control criterion promote --lane <lane> --input <promotion-input.json> --project . [--json]
peaks code control criterion reject --lane <lane> --id <criterion-id> --project . [--json]
peaks code control criterion defer --lane <lane> --id <criterion-id> --project . [--json]
```

`promote` runs the promotion gate on the input document before writing anything. The input
is `{ criterion, tickets, wouldFireOn, signature }`, and a criterion is promoted only when
**all** of these hold:

1. **Two distinct, clearer supporting tickets.** Fewer than two distinct rids →
   `NOT_ENOUGH_SUPPORT`; a repeated rid → `DUPLICATE_SUPPORT`; a supporting rid absent from
   `tickets` → `TICKET_MISSING`; any `clearer: false` → `MECHANISM_NOT_CLEAR`.
2. **Layer match.** A `method` criterion needs a `criterion`-layer ticket; an
   `implementation` criterion needs an `execution` or `design` ticket; `unresolved` never
   qualifies → `LAYER_MISMATCH`.
3. **Replay proof.** At least one supporting rid must be in `wouldFireOn` (the criterion
   would have caught it) → `NO_REPLAY_PROOF`.
4. **Human signature.** `signature.decidedBy` and `decidedAt` are non-empty and
   `signature.verbatimChoice` carries the user's own wording → `MISSING_SIGNATURE` /
   `EMPTY_VERBATIM_CHOICE`.

A refusal names every unmet condition and exits 2; a success writes the criterion as
`active`, rebuilds the lane bundle, and prints the id. `reject` retires a stored criterion
and rebuilds the bundle. `defer` changes nothing — "not now" is the user's statement about
this moment, not a stored state, so the candidate stays a candidate.

## `retro open` / `retro show`

The analysis-layer ticket: the mechanism a failure was traced to, the layer it landed on,
and the signature that accepted it.

```bash
peaks code control retro open --ticket-file <ticket.json> --project . [--json]
peaks code control retro show --rid <rid> --project . [--json]
```

- Ticket fields: `rid`, `observedAt`, `mechanism`, `clarity`
  (`clear | reproducible-unclear | not-reproducible`), `layer`
  (`criterion | execution | design | unresolved`), `evidenceRefs`, `proposal`, `signature`,
  `promotesCriterion`.
- `open` validates before storing: an empty mechanism is refused, a ticket with
  `promotesCriterion: true` and any clarity other than `clear` is refused
  (`CRITERION_FORBIDDEN`), and `layer: unresolved` requires an unclear mechanism.
- Store: `.peaks/control/retro/<rid>.json`. `show` refuses with `RETRO_TICKET_MISSING`.

## `evidence`

The read-only query over a session's control evidence. It joins dispatch records with gate
events and never writes to either.

```bash
peaks code control evidence --project . [--rid <rid>] [--session-id <sid>] [--json]
```

One line per rid: `dispatch=<n> pass=<n> fail=<n> escape=<n|none> setpoint=<path|none|unset>`.
`escape` is the observations-before-failure length; `none` means no escape was measured.
`setpoint` is the stored declaration's upstream joined onto the rid: a frozen path, `none`
when the rid declared no brief, or `unset` when no declaration is stored (or it predates
setpoints). With `--json` the envelope carries the rows (each with its setpoint) and the
escape lengths. Session defaults to the active presence lease; pass `--session-id` when there
is none.

## `floor run` / `floor compare`

The capability floor is three built-in probes, each calling the real rule it names:

- `promotion-rejects-duplicate-support`
- `replay-reports-unmeasured-on-empty-facts`
- `slice-declaration-rejects-missing-discovery-point`

```bash
peaks code control floor run --project . [--json]
peaks code control floor compare --a <report.json> --b <report.json> [--json]
```

`run` exits 0 only for a passing verdict; a failing probe or fewer than three probes exits 2.
`compare` exits 0 only when both reports cover the same probe ids with the same outcomes —
an equal pass count over a different probe set is a different floor.

## `bulk record` / `bulk show`

The structured proof that a repetitive change was produced script-first, judged from
`git diff`, and closed by a mechanical detector.

```bash
peaks code control bulk record --rid <rid> --input <evidence.json> --project . \
  [--session-id <sid>] [--json]
peaks code control bulk show --rid <rid> --project . [--session-id <sid>] [--json]
```

- Evidence fields: `scriptPath`, `scriptSha256` (exactly 64 lowercase hex), `detectorCmd`,
  `iterations` (≥ 1), `misses` (≥ 0), `changedFileCount` (≥ 0), `closed`, optional
  `diffStat`.
- `record` resolves the script inside the project, recomputes its sha256, and refuses a
  traversal (`SCRIPT_PATH_UNSAFE`), a missing file (`SCRIPT_MISSING`), or a hash that does
  not match the declaring bytes (`SCRIPT_SHA_MISMATCH`).
- `closed: true` is refused while `misses > 0` (`MISSES_AT_CLOSE`): a script that stopped
  without converging has not proven anything.
- Store: `.peaks/_runtime/<sessionId>/rd/bulk-<rid>.json`.

## Fast-lane injection

`peaks sub-agent dispatch --from-dag <dag.json> --lane fast` selects the lane's active
criteria, splices the `## Criteria in force` block into each leaf prompt, and writes the
injected ids as `appliedCriteria` on the dispatch record. The selection is the canonical
retrieval's — the card never re-implements ordering or the cap. A `suspect` criterion stays
in the block carrying its warning, because hiding the counterexample loses the memory.

The `fast` lane also requires every node to declare non-empty `files[]`, refuses pairwise
overlap, writes no rid / artifact contract / worktree lease, and must be followed by
`peaks sub-agent verify-files`.

## Hard rule

The user never types a CLI verb: the LLM runs every command on the user's behalf, and the
user only speaks or picks. A promotion is the user's decision — present the candidate and
the evidence, ask for the pick, and record the verbatim choice in `signature`. Never
self-approve a criterion, never invent a signature, and never write `decidedBy` /
`verbatimChoice` without the user's actual answer.
