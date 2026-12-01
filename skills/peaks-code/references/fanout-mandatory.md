# Fan-out is mandatory (slice 2026-06-24-audit-5th-p2)

> **Reference contract.** Slice 5 (`feat(code): default to multi-sub-agent
> fan-out when DAG has >= 2 same-level leaves`) shipped in 2.8.0 with
> `'fan-out'` as the default but kept `'serial'` as an opt-out. Slice
> 2026-06-24-audit-5th-p2 (this slice, 2.8.4) **removes the opt-out** by
> user direction: single-sub-agent dispatch is no longer permitted when
> the DAG has ≥ 2 leaves at one topological level. This file is the
> canonical rationale + migration contract for that breaking change.

## Why the opt-out was removed

The 2.8.3-era `'serial'` mode was originally added to support four
caller personas (deterministic logs, single-sub-agent rate limits,
replay harnesses, step-by-step debugging). After a multi-cycle audit
(2026-06-23 → 2026-06-24), the operator concluded:

- **Deterministic logs** — achievable via `peaks slice check --verbose
  --no-color` per-slice logs, no opt-out needed.
- **Rate limits** — handled at the LLM-side runner's batch budget, not
  by serializing the dispatch shape (fan-out's `dispatchCount === N`
  still gives the platform one batch to schedule concurrently).
- **Replay / step-debug** — already covered by `peaks contract write`
  + `peaks sub-agent dispatch --batch-id <existing>`; replay targets
  one slice by id, no need to disable fan-out at the orchestrator.
- **The opt-out masked a foot-gun**: a user setting `'serial'` got
  `dispatchCount === 1` per CLI invocation and silently turned the
  orchestrator into a serial runner — wall-time `sum`, not `max`.

The hard constraint is now: when the slice DAG has ≥ 2 leaves at the
same topological level, the orchestrator MUST use `--from-dag` and
emit N parallel `buildToolCall` envelopes in one batch. There is no
preference, env-var, or CLI flag that overrides this.

## Default rule (unchanged)

```text
topological-level leaf count ≥ 2
  → peaks sub-agent dispatch --from-dag <dag-file> --batch-id <id>
  → dispatchCount === N (parallel)
  → wall-time ≈ max(per-slice latency), not sum

topological-level leaf count === 1
  → peaks sub-agent dispatch <role> --prompt ...
  → dispatchCount === 1 (single dispatch is fine; only one slice exists)
```

`config | docs | chore` request types still skip Swarm (no DAG emitted).

## Wave cap (`--max-concurrent`)

`--max-concurrent <n>` on `peaks sub-agent dispatch --from-dag` caps a **wave**:
the emitted first-level `toolCalls` are chunked into consecutive waves of at
most `n`, and the envelope reports them as
`waves: [{ waveIndex, slices, toolCallIndexes }]` together with `maxConcurrent`.
The envelope's `system.freeMemMb` is the sizing signal — it is `node:os`
`freemem()` in whole megabytes, sampled when the level is emitted, and the
orchestrator picks `--max-concurrent` from it rather than from the slice count
alone. A wave whose free memory is below the 4096 MB floor appends a
`memoryWarning` to `warnings`; that warning is advice, not a gate. A wave above
the free-memory floor is an operator error: split the level with a lower
`--max-concurrent` and run wave 0 first. Without the flag the envelope keeps its
pre-existing bytes and the level fans out as before.

### Memory-pressure decision (rid-538)

`system` is an `assessMemory` result, not a raw snapshot: `freeRatioPct`,
`headroomMb`, `suggestedMaxConcurrent` and `pressure` (`ok` | `tight` |
`critical`) come from TOTAL and FREE memory together, because the same free
figure means different things on a 16 GB host and a 64 GB one. When
`system.pressure` is not `ok`, the orchestrator asks the user — a natural-language
pick — whether to free memory and re-dispatch with a higher `--max-concurrent`,
or keep the suggested wave size; the `nextActions` line the envelope emits is
that question. This is advice plus a user decision: the CLI never auto-raises the
cap and never blocks the dispatch on memory. A passed cap above
`suggestedMaxConcurrent` draws the same question rather than a correction.

## Migration: legacy `'serial'` preferences.json

A project that wrote `'serial'` into `.peaks/preferences.json` between
2.8.3 and 2.8.4 will see the following when it next runs `peaks`
(any CLI that calls `loadPreferences`):

```text
PREFERENCES_FANOUT_INVALID: fanout.defaultMode must be one of fan-out
  (got "serial") in .peaks/preferences.json. The 'serial' opt-out was
  removed in 2.8.4 — remove the fanout block to use the fan-out default.
```

**Recovery:** delete the `fanout` block from `.peaks/preferences.json`
(keeping the rest of the file intact), or run `peaks preferences
migrate --write` which rewrites `serial` → `fan-out` automatically
and surfaces a `changes[]` entry:

```text
fanout.defaultMode rewrote 'serial' → 'fan-out' (the 'serial' opt-out
  was removed in 2.8.4; single-sub-agent dispatch is no longer
  permitted when DAG has >= 2 leaves)
```

## Schema reference (locked)

Defined in `src/services/preferences/preferences-types.ts`:

```typescript
export type FanoutMode = 'fan-out';

export const FANOUT_MODES: readonly FanoutMode[] = ['fan-out'];

export interface FanoutPreference {
  /** Hard-coded mode. Slice 2026-06-24-audit-5th-p2 removed the serial opt-out. */
  readonly defaultMode: FanoutMode;
}

// DEFAULT_PREFERENCES
fanout: { defaultMode: 'fan-out' }
```

`FANOUT_MODES` is intentionally exported with a single element so the
type guard (`isFanoutMode`) can keep the same closed-set validation
shape it had pre-slice — the difference is that anything outside
`'fan-out'` now throws instead of being silently coerced to default.

## Tests

- Nothing pins the SKILL.md wording (`--from-dag` present, no `serial`
  opt-out, `fanout-mandatory.md` referenced) — the suite that did was
  deleted in `f17aa377` and has not been replaced.
- `tests/integration/code/multi-sub-agent-fanout.test.ts` — pins the
  runtime fan-out behavior; not affected by this slice.

## Rollout

This is a **breaking change** for any project that opted into
`defaultMode = 'serial'`. The migration path is automatic on next
`peaks` run (silent coercion via `migratePreferences`); manual
recovery is `delete the fanout block from preferences.json`.