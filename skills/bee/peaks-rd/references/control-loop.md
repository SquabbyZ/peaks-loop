# Control loop — the RD card

Four obligations connect RD work to `peaks code control`. Read this card before planning an
implementation, before a bulk transform, and after a failure whose mechanism is clear.

## 1. Declare the slice kind and its upstream setpoint before implementation

State whether the slice is execution work or exploration work, name the idea brief it
implements, and store both:

```bash
peaks code control slice declare --rid <rid> --kind execution \
  --discovery-point "<where the outcome is discovered>" \
  --setpoint <brief-path> --project .

peaks code control slice declare --rid <rid> --kind exploration \
  --question "<the question the slice answers>" --time-box <minutes> \
  --setpoint none --setpoint-reason "<why no upstream brief exists>" --project .

peaks code control slice show --rid <rid> --project . [--json]
```

An `execution` slice names the point where its outcome is observed; an `exploration` slice
is bounded by a question and a positive minute budget, not by an outcome it cannot yet name.
Do this before the first implementation edit — the declaration is what tells a later reader
which kind of claim the slice is allowed to make.

The setpoint is the upstream decision the slice implements. `--setpoint <path>` freezes the
brief's repo-relative POSIX path and sha256 at declaration time; `--setpoint none` with a
non-blank `--setpoint-reason` records that no brief exists and why. A missing form, a blank
path, a traversal, a file outside the project, a missing file, a directory, or `none` without
a reason is refused. This is what lets a late-discovered requirement error be attributed to
the setpoint decision rather than to execution.

`slice show` re-reads the declaration and reports `setpointState`: `frozen` when the brief's
current bytes still match the stored hash, `changed` when the brief was silently edited,
`none`, or `unset` for a declaration written before setpoints existed. `changed` is visible
drift, not a gate failure. Re-declare only after an authorized brief change; the previous
setpoint is then appended to `setpointHistory`.

## 2. Record bulk-transform evidence with `bulk record`

For a repetitive change (one rule over more than ten files, or any generated mass edit),
produce the change with a script, judge the result from `git diff -U0`, and close the loop
with a mechanical detector. Record the evidence:

```bash
peaks code control bulk record --rid <rid> --input <evidence.json> --project . \
  --session-id <sid> [--json]
```

The input carries `scriptPath`, `scriptSha256` (64 lowercase hex, verified against the file
on disk), `detectorCmd` (the command that reads the diff or files), `iterations`, `misses`,
`changedFileCount`, and `closed`. Set `closed: true` only when `misses` is 0 — a closed
record that still reports misses is refused, because a script that stopped without
converging proves nothing. Keep the transform script under `scripts/` when it is part of
the product; the commit is the durable pointer.

## 3. Open a retrospective ticket after a clear-mechanism failure

When a failure's mechanism is understood, store the reasoning rather than leaving it in the
transcript:

```bash
peaks code control retro open --ticket-file <ticket.json> --project . [--json]
```

The ticket names the `mechanism`, its `clarity`, the attribution `layer`
(`criterion | execution | design | unresolved`), `evidenceRefs`, a `proposal`, and the
human `signature`. A ticket with an unclear mechanism cannot set `promotesCriterion: true`,
and `layer: unresolved` requires the mechanism to stay unclear. The signature carries
`decidedBy`, `decidedAt`, and the user's `verbatimChoice`.

## 4. Promotion is the human's decision, not the RD's

A retrospective may propose a criterion, but RD never promotes it. `peaks code control
criterion promote` is run only after the user has seen the candidate and picked. The gate
requires two distinct clearer tickets of the matching layer, a replay hit, and a signature
carrying the user's verbatim choice; an RD that writes that signature on the user's behalf
fabricates the evidence the gate exists to protect. Present the candidate and ask; record
the answer.

## The independent-detector rule

The detector command in a bulk record reads the diff or the files. It never calls the
transform script's own matcher. A detector that shares the transform's matcher agrees with
the transform by construction and proves nothing about missed hunks — completeness must be
measured by a second, independent reading.
