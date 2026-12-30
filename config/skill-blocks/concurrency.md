## Concurrency — parallel by default, serial only on a dependency

- **Independent reads run together — in parallel tools, not serial Bash.** Every serial tool call pays its own full model/tool round-trip (measured ~9–10 s per call here while the command itself ran in under 1 s), so issue independent probes as parallel `Read` / `Grep` / `Glob` tool calls (or parallel read-only readers), never one `Bash` tool call per independent probe. Prefer the dedicated `Grep` / `Glob` tools over shell `grep` for code search; combine patterns over the same tree into one search and let it respect `.gitignore` (skipping `node_modules`, `.umi`, `dist`).
- **Two or more independent commands → one `peaks exec` manifest, not a hand-aggregated Bash.** When a turn would launch two or more independent commands — checks, codemods, detectors, scripts — write one manifest and call `peaks exec --manifest <file> --json`: bounded OS-level concurrency, per-task cwd/argv, logs, timeouts, process-tree cleanup and a structured summary; the Go runner is compiled once and cached (rebuilt only when `tools/peaks-exec` sources are newer), with a Node fallback. Measured: 10 serial Bash tool calls took 89 s wall for 0.67 s of actual command time, while the same 10 tasks in one exec manifest ran in 2–5 s — the exec CLI startup (~1.6 s per call) is far cheaper than one ~9–10 s serial round-trip, so the break-even is 2 independent commands. Stay on the harness Bash tool for a single command, a dependency chain, interactive/streaming work, or shell syntax. Do NOT hand-aggregate independent commands into one Bash with `&`/`wait`/`xargs -P` — it loses per-task exit codes, timeouts, logs and process-tree cleanup and is harder to get right than a manifest; reserve Bash for a one-off trivial pair only where a manifest genuinely costs more than it saves, and never issue one `Bash` tool call per independent command. If a shell `grep` is unavoidable, scope the path and exclude `node_modules`/`.umi`/`dist`. Keep anything sharing writes, git index, ports, or daemon state serial (`serialGroup`). Minimal manifest:

  ```json
  {"schemaVersion": 1, "jobs": 2, "tasks": [
    {"id": "typecheck", "argv": ["pnpm", "typecheck"]},
    {"id": "lint", "argv": ["pnpm", "lint"]}
  ]}
  ```
- **Batch what the CLI batches.** `peaks mut asserts` over file batches, `peaks sub-agent dispatch --from-dag` waves, multi-pass decompositions: one call per batch, never one call per file.
- **A referenced document does not block the fan-out.** Hand an external fetch to its own reader and keep the rest of the work moving.
- **Serialise only on a real dependency:** a write after its read, an ordered step, shared mutable state, or a gate that must pass first.
- **Check the machine before adding a worker.** When the probe reports memory pressure or an active budget guard, lower concurrency instead of queueing more.
- **Writes fan out only over disjoint files.** Parallel units are read-only unless the task says otherwise.
