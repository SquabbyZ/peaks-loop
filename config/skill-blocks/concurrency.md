## Concurrency — parallel by default, serial only on a dependency

- **Independent reads run together.** Issue the probes in one turn (several Bash calls at once) or hand them to parallel read-only readers; one-after-another is the exception, not the habit.
- **Evaluate Bash vs `peaks exec` before running a script batch.** Use the harness Bash tool for one command, a dependency chain, interactive work, shell syntax, or streaming output; for a batch of independent checks, codemods, or detectors — especially across repos or toolchains — prefer `peaks exec --manifest <file> --json` when OS-level concurrency, per-task logs/timeouts, or process-tree cleanup helps. Use script-execution/REPL `Promise.all` or parallel Bash calls for ad-hoc work that does not need the runner. Keep anything sharing writes, git index, ports, or daemon state serial.
- **Batch what the CLI batches.** `peaks mut asserts` over file batches, `peaks sub-agent dispatch --from-dag` waves, multi-pass decompositions: one call per batch, never one call per file.
- **A referenced document does not block the fan-out.** Hand an external fetch to its own reader and keep the rest of the work moving.
- **Serialise only on a real dependency:** a write after its read, an ordered step, shared mutable state, or a gate that must pass first.
- **Check the machine before adding a worker.** When the probe reports memory pressure or an active budget guard, lower concurrency instead of queueing more.
- **Writes fan out only over disjoint files.** Parallel units are read-only unless the task says otherwise.
