# Task-pattern routing and reusable method cards

Use this guide after a task's shape is known (not before reading the code). The
goal is to choose the cheapest reliable working method instead of defaulting
every task to hand-written generation.

## Routing table

| Signal in the task | First method | Acceptance before calling it done |
| --- | --- | --- |
| One localized bug, small feature, or semantic edit | Direct edit in the owning window; targeted fast check | Scoped test or reproducer fails before, passes after; no unrelated diff |
| Repeated mechanical substitution across files (CSS token, import/rename, dependency declaration, hook permission) | Codemod script with dry-run, `--apply`, idempotent rerun | Independent detector (not the codemod matcher) reports zero unexplained leftovers; baseline fixture proves the old shape is transformed; classic/exception files remain unchanged |
| Request/API contract fixed in several entry points (identity headers, payload serialization, field-level 400) | Shared contract adapter + contract fixture/tests, then a codemod for remaining call sites | Shared fixture drives both sides; user/proxy or success/error modes asserted; no duplicate inline construction; codemod is safe on a baseline fixture |
| Front-end ↔ backend integration repeatedly drifted (upload, table create, schema fields) | Contract fixture + typed adapter + aligned mock + failure-path UX tests | Fixture provenance recorded; success and error branches asserted at the HTTP boundary; unavailable endpoint behavior explicit, never silent; retry keeps state |
| Cross-layer feature spanning packages and a service | Shared contract + scaffold/template generator + generated tests | Scaffold is deterministic, dry-run by default, refuses overwrite/path escape; sample output typechecks/tests; generated code is reviewed against current architecture |
| Shared UI component regression (multiple apps consume it) | Cross-theme RTL regression test scaffold before changing behavior | Classic/v2 wrappers use the real provider; interaction/state regression has a test; visual/e2e limits stated explicitly |
| Subjective design/layout change with no mechanical pattern | Direct edit + screenshot or review evidence | Before/after evidence recorded; do not invent a codemod for a one-off layout judgement |

## Parallel script batches

Every command goes through one `peaks exec --manifest <file> --json` manifest — a
single command too:
- **Harness Bash** — only for interactive or streaming output, commands that
  need shell state shared across calls (`cd`, exported env), or shell syntax you
  cannot express as argv (wrap it as `bash -c '…'` inside the manifest when you
  can).
- **`peaks exec --manifest <file> --json`** — one task for a single command,
  several tasks in parallel by default for independent checks, codemods,
  detectors or scaffolds across frontend/backend toolchains (`tsc`, `eslint`,
  `jest`, `go test`, `pytest`, `tsx`, `pnpm exec`) and repos. It runs bounded
  OS-level concurrent processes with per-task `cwd`, `argv`, timeout, log files
  and a structured summary; `serialGroup` keeps shared-state commands ordered,
  and timeouts/cancels reap the whole process tree. The runner prefers Go when
  usable and falls back to Node; Windows `.cmd`/`.bat` shims are wrapped.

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
serial; collect every result and report a failing script as a gap, never as a
pass.

## When a template or generator pays off

- For structured multi-file generation, a template generator cuts output tokens
  sharply (observed around 1.8 modules' worth in the TS validator experiment).
  The wall-clock break-even was roughly **13–16 modules** (~1,000–1,200 lines);
  below that, direct generation is competitive.
- Across new specs, template-first beat a from-scratch generator on wall time by
  about **42% mean / 52% median**, total tokens by about **39%**, and turns by
  about **35%**; output tokens were slightly higher. The full template authoring
  kit took ~212s / 13 turns, so expect about **3–4 wall-clock reuses** to pay
  back authoring effort.
- The template-first edge shrinks in dynamically typed languages (Python N=12
  wall time was a tie) but token/turn savings remained.
- Cross-layer features benefit modestly from a pre-seeded contract/scaffold
  (roughly −12% wall, −40% turns in the experiment). A single bug fix does
  **not**: template-first was about **2.5× slower** than direct minimal edit.
- Prefer one small useful scaffold over a large framework: no new runtime
  dependency, dry-run by default, generated tests, and a documented boundary.

## Method cards (generic)

### 1. Mechanical codemod
- **Inputs:** confirmed old literal/variant set, target file scope, exception list.
- **Convert:** deterministic script; default dry-run; explicit apply; preserve
  comments/formatting/units where they carry meaning; never global find/replace.
- **Tests:** baseline fixture transforms expected files; second apply is a
  no-op; independent detector reports remaining instances; classic/exception
  values and unrelated properties stay untouched.
- **Stop:** pattern is mixed with interaction/feature changes; file ownership is
  ambiguous; target values differ per page without a documented rule.

### 2. Shared request contract
- **Inputs:** every request entry point, identity mode (user vs proxy/service),
  multi-value field schema, backend field-error envelope.
- **Convert:** one shared pure header builder and one variables serializer;
  explicit mode rather than URL guesswork; shared field-error parser; no
  secret/identity logging.
- **Tests:** mode matrix, empty/blank/missing values, immutability, proxy mode
  cannot leak identity headers, serializer edge cases, entry-level fetch
  assertions, 400 field mapping.
- **Stop:** backend contract cannot be confirmed; a mode cannot be determined
  from existing config; a fix would need a new cross-package dependency.

### 3. API adapter contract tests
- **Inputs:** real OpenAPI/schema or clearly marked temporary contract fixture;
  endpoint/payload/response mapping; mock handlers; deployment capability flags.
- **Convert:** typed adapter centralizes endpoints and field mapping; mock is
  fed by the same fixture; errors carry code/status without raw payload; failure
  keeps user state for retry unless cleanup is explicitly contracted.
- **Tests:** method/path/payload assertions, success/4xx/5xx branches, endpoint
  unavailability behavior, component upload/preview/retry flows.
- **Stop:** the only source is an old OpenAPI that contradicts current code;
  probe credentials/authorization are absent; a destructive cleanup policy is
  unconfirmed.

### 4. Cross-layer scaffold and shared-UI regression scaffold
- **Inputs:** TS/FastAPI or component boundary, shared contract fixture,
  existing test runner/provider, theme variants, existing test utilities.
- **Convert:** generator/template in the repo's convention directory; safe
  name/path validation; dry-run/check/apply; refuse overwrite; generated tests
  use the real provider/harness, not fake mocks; example output verified in a
  temp directory.
- **Tests:** dry-run writes nothing, apply writes expected manifest, rerun is
  idempotent, invalid input rejected, generated TS/Python tests execute.
- **Stop:** adding a new test dependency or altering a public protocol is
  required; the component needs heavy app context; only a fixture-level test is
  possible (record the visual/e2e gap).

## Recording the outcome

After verification, record one local task outcome with
`peaks observability task record` (prefer `--from-commit <rev>` to derive commit,
changed-file count, insertions/deletions, test flag and path patterns from git).
State the real method (`direct`, `template-generator`, `scratch-generator`,
`codemod` or `unknown`) and include measured `--duration-ms` (start to verified
completion wall-clock) and `--turns` (main-session assistant turns) when
available; omit fields you cannot verify and never invent or placeholder them.
Never re-record one task to add fields — the stream is append-only and duplicates it.
