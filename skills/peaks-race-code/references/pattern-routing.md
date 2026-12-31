# Fast-lane pattern routing

The fast lane defaults to a direct edit, not a template. Pick the method by
task shape before writing code.

| Shape | Method | Minimum proof |
| --- | --- | --- |
| One focused bug or small feature | Direct edit in this window | Targeted test/reproducer passes; scoped diff |
| Same mechanical replacement in several files | Codemod with dry-run/apply + independent detector | Baseline transform reproduced; idempotent; exceptions preserved |
| Repeated request/API contract or cross-layer generator work | Hand off to `peaks-code` with the pattern named | Shared contract fixture/scaffold and contract tests belong to the full lane |
| Shared UI component behavior | Regression test first, then edit | Real theme/provider wrapper and interaction test; state visual limits |
| Frontend page performance evidence | `peaks web open` + `peaks web metrics --json`; `peaks perf vitals script\|summary` for reporters or field p75 | Real web-vitals LCP/CLS/INP or honest gap; no fabricated numbers |

## Cost guardrails
- Single bug fix: direct minimal edit beat template-first by about 2.5x in the
  measured experiment. Do not open a template for one localized fix.
- Structured multi-file generation: template/script payoff starts around
  13–16 modules (~1,000–1,200 lines); below that direct generation is fine.
- Template-first cut wall time about 42% mean / 52% median across new specs and
  total tokens about 39%, but output tokens were not lower and authoring cost
  needs roughly 3–4 wall-clock reuses.
- A codemod is justified only when the old and new shapes are both confirmed
  from real diffs and an independent detector can prove the leftover count.

## Parallel script batches
Every command goes through one `peaks exec --manifest <file> --json` manifest — a
single command too:
- **Harness Bash** — only for interactive/streaming output, commands that need
  shell state shared across calls (`cd`, exported env), or shell syntax you
  cannot express as argv (wrap it as `bash -c '…'` inside the manifest when you
  can).
- **`peaks exec --manifest <file> --json`** — one task for a single command,
  several tasks in parallel by default for independent checks, codemods or
  detectors across frontend/backend toolchains and repos; bounded concurrent
  tasks with per-task logs, timeouts, process-tree cleanup and a structured
  summary (Go runner preferred, Node fallback; Windows `.cmd`/`.bat` wrapped).

A session-scoped exec daemon makes a warm `peaks exec` call ~0.16 s (first call in
a session ~0.4 s), so a single command costs about as little as Bash. Never
hand-aggregate commands into one Bash call (`&`/`wait`, `xargs -P`, or a script)
— it loses per-task exit codes, timeouts, logs and process-tree cleanup — and
never issue one `Bash` tool call per command: 10 serial Bash tool calls measured
89 s wall for 0.67 s of command time (~9–10 s per serial tool call), while the
same 10 tasks in one exec manifest ran in 2–5 s. Read a task's output from the
returned `stdoutPath`/`stderrPath`; use parallel `Read` / `Grep` / `Glob` tools
for read-only probes and scope any shell `grep` (exclude `node_modules`, `.umi`,
`dist`). Keep scripts that share writes, git index, ports or daemon state
serial, and never count a failed script as a pass.

## Stop conditions
- The pattern mixes a mechanical token change with new interaction/feature
  behavior: split it; do not widen the codemod.
- The backend contract or a product decision is missing: stop and ask; do not
  reverse-engineer a fixture from mocks.
- The task touches a risk surface in `skills/peaks-race-code/references/fast-lane-norm.md`: hand off
  to `peaks-code`.

Record the finished task with `peaks observability task record` (prefer
`--from-commit <rev>` to derive git stats) using the honest `method` value; add
measured `--duration-ms` and `--turns` when available and omit unmeasured fields.
Never re-record the same task to add fields — the stream is append-only.
