## Default runbook (QA)

> Body of `## Default runbook` + numbered runbook steps #0–#9. The default sequence the QA skill should execute. Do not skip the boundary check, the unit test gate, the validation report, or — when frontend is in scope — the Playwright MCP browser gate.

```bash
# 0. confirm QA's own runbook integrity before validating anything
peaks skill runbook peaks-qa --json
peaks skill presence:set peaks-qa --project <repo>  # show persistent skill presence every turn

# 1. capture the QA request artifact and read upstream scope
peaks request init --role qa --id <request-id> --project <repo> --apply --json
peaks request show <request-id> --role prd --project <repo> --json
peaks request show <request-id> --role rd  --project <repo> --json
peaks request show <request-id> --role ui  --project <repo> --json   # if UI involved

# 2. standards preflight and red-line boundary check against the diff
peaks standards init   --project <repo> --dry-run --json
peaks standards update --project <repo> --dry-run --json
peaks codegraph affected --project <repo> <changed-files...> --json   # regression-surface hint

# 3. OpenSpec exit gate when openspec/ exists
peaks openspec validate <change-id> --project <repo> --json
peaks openspec validate <change-id> --project <repo> --prefer-external --json   # optional

# 4. generate test cases — MANDATORY, write to .peaks/_runtime/<sessionId>/qa/test-cases/<request-id>.md
#    categories: unit, integration, UI regression (frontend only)
#    CANONICAL SHAPE (F19): top-level `## Test cases` + at least one `test(` or `it(` call
#
#    Optimization (slice 004): peaks-rd's parallel fan-out now includes a 4th
#    sub-agent (`qa-test-cases-writer`) that pre-drafts this file at the
#    end of RD implementation. If `.peaks/_runtime/<sessionId>/qa/test-cases/<rid>.md`
#    already exists when QA's main loop reaches this step, **QA does NOT
#    re-draft it** — it just verifies the file is present and the
#    per-criterion `ts` snippets are syntactically valid, then proceeds
#    to step 5 (EXECUTE). Fallback: if the file is missing, QA drafts it inline.

# 5. EXECUTE tests against the actual implementation — Peaks-Loop Gate A2
#    Run the project test command. Record output. Tests on paper are worthless.
#    NOTE (v2.11.0 D1/D4): Security review + performance check are NOT run by peaks-qa.
#    They are owned by the independent audit skills and surface as audit/security-<rid>.md
#    and audit/perf-<rid>.md under .peaks/_runtime/<sessionId>/audit/. Read them by reference;
#    do NOT re-do them or create qa/security-findings.md / qa/performance-findings.md.

# 6. write test-report — MANDATORY, write to .peaks/_runtime/<sessionId>/qa/test-reports/<request-id>.md
#    MUST contain actual execution results (pass/fail counts, coverage %, findings).

# 7. frontend browser validation (when frontend is in scope)
# Browser priority: use the agent-browser skill first; Playwright MCP is the
# automatic fallback default — switch immediately, no explicit user request
# needed, when the user explicitly asks for it or agent-browser is unavailable/
# fails/cannot complete the action (record the reason). Never leave a code-only
# item unverified while Playwright MCP browser tools remain available.
# Slice #016: peaks-loop no longer manages MCP install/dispatch. Check the LLM
# tool list for ANY Playwright MCP browser tool under `mcp__playwright__*` OR
# plugin-namespaced variants such as `mcp__plugin_playwright_playwright__*`.
# Only if none exists: QA reports the missing tool and tells the user the
# install command (`claude mcp add playwright -- npx @playwright/mcp@latest`).
# DEV-SERVER REQUIREMENT (BLOCKING): a running dev server is REQUIRED for browser E2E.
# The same lifecycle applies to ANY service QA starts: capture PID on startup, validate, then kill.
# NEVER substitute a production build for browser E2E. After browser validation completes, KILL the dev server.
# The chosen browser channel MUST simulate real user operations — not just take static screenshots.
# The LLM invokes the tools by name from its own tool list (agent-browser first, Playwright MCP fallback).

# 8. write per-criterion acceptance results, regression matrix, security/performance findings,
#    and the final verdict into the QA request artifact. Mark state=verdict-issued.
#    BEFORE the transition, run the QA quality-gate CLI checks (see Peaks-Loop Gate E/F):
peaks scan acceptance-coverage --rid <rid> --project <repo> --json
# → ok=false → BLOCKED. Some PRD acceptance items have no linked test case.
peaks request lint <rid> --role qa --project <repo> --json
# → ok=false → BLOCKED. The QA artifact body has unfilled <placeholders> or "..." stubs.

# 9. on verdict=return-to-rd, route findings back through the request id; otherwise close.
peaks request show <request-id> --role qa --project <repo> --json
peaks openspec archive <change-id> --project <repo> --json   # preview, then --apply on full pass
peaks project memories:extract --session-id <session-id> --project <repo> --json  # extract durable memories
peaks skill presence:clear --project <repo>                      # QA complete, remove presence indicator
```

Verdict `pass` is blocked until every applicable validation gate has evidence in the artifact.

## Deterministic report accounting

After writing the test report, add a machine-readable accounting block to
`.peaks/_runtime/<sessionId>/qa/test-reports/<rid>.md`:

```markdown
## QA accounting
- total: 12
- pass: 10
- fail: 0
- blocked: 0
- skipped: 2
- pending: 0
```

The block declares what the report claims. The script re-reads every
`## Test Case: TC-xx` block in `.peaks/_runtime/<sessionId>/qa/test-cases/<rid>.md`
(`- **Status:** pass|fail|blocked|skipped|pending` and `- **Evidence:** ...`),
recomputes the counts, compares them item by item, and writes the audit JSON:

```bash
peaks qa report-audit --project . --session-id <sessionId> --rid <rid> --write --json
```

- Output JSON: `{rid, conclusion, recomputed, declared, mismatches, gateFailures, evidence}`;
  `--write` also saves `.peaks/_runtime/<sessionId>/qa/report-audit-<rid>.json`.
- Exit code: `go` / `go-with-risk` exit 0; `no-go` / `pending` exit 1.
- Conclusions (deterministic, first matching rule wins):
  - `no-go`: any `fail` or `blocked` case, or a declared count differs from the
    recomputed count (mismatch).
  - `pending`: unreadable/missing file, missing `## QA accounting` block or line,
    duplicate line, duplicate `## QA accounting` heading or non-numeric value,
    a case with missing, invalid or duplicate Status, `pending > 0`, or a `pass`
    case with empty Evidence.
  - `go-with-risk`: counts match and `fail = blocked = pending = 0`, but
    `skipped > 0` (skipped cases are not counted as pass) or the report contains a
    `## Residual risks` section with non-empty content.
  - `go`: every case is `pass`, counts match, and every `pass` case has Evidence.
- Missing evidence or an error never becomes `go`. The check is additive: it never
  calls an LLM, touches the network or runs tests, and does not retroactively
  block older reports that have no accounting block (they read as `pending`).
- Markdown fenced code blocks (```` ``` ```` or `~~~`) are skipped when scanning
  headings, Status lines and accounting lines.