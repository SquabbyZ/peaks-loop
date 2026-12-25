# Peaks QA Regression Gates

QA must be involved before refactor implementation.

## Required evidence

- coverage report or reason for blocking;
- regression matrix;
- baseline report;
- acceptance checks;
- API validation evidence when API behavior is in scope;
- three-channel browser E2E evidence when a frontend exists or UI is in scope, recording the chosen channel and the reason: **`agent-browser` skill first** for short exploration, first-time unfamiliar app, page verification and screenshots; **Playwright MCP automatic fallback default** — switch immediately, with no explicit user request needed, when the user explicitly asks for it or `agent-browser` is unavailable/fails/cannot complete the action (for example file upload/`browser_file_upload`, native dialogs, dynamic panels or AI dialog flows, downloads, or a headed login/CAPTCHA/SSO handoff it cannot do; detect ANY Playwright MCP browser tool under `mcp__playwright__*` or plugin-namespaced variants such as `mcp__plugin_playwright_playwright__*`); never leave a code-only item unverified while Playwright MCP browser tools remain available; optional user-consented official **`@playwright/cli`** for long multi-page flows (>~3 pages or >~10 steps) and repeated visual/performance benchmark runs (>=2) with disk artifacts via `--filename`, isolated `-s=<name>` sessions, `close`/`close-all`, default headless; project **`@playwright/test`** suite for durable regression/CI with assertions and failure traces/screenshots/videos. Use the soft heuristic (high context from snapshots/tool schemas measured with `peaks code context-audit` → CLI; stable repeated flow → project suite). Never weaken, skip or delete assertions to go green. Fallback channels are capability-detected: only when no Playwright MCP browser tool exists, the user installs via `claude mcp add playwright -- npx @playwright/mcp@latest` for Claude Code (or the IDE-native command) and QA marks the browser gate blocked; peaks-loop never auto-installs as of slice #016 and adds no runtime dependency or new CLI verb. Auth/state-save/state-load/cookies/localStorage are sensitive — never commit or persist secrets/tokens/PII, redact screenshots;
- security check evidence;
- performance check evidence;
- validation report;
- residual risk report.

## Failure attribution

Every failed case records a mechanism label and the evidence to reproduce it — not just
"failed". Minimum classes: understanding (negation, comparison, time range, multiple
intents), evidence (not found, wrong version, citation mismatch), reasoning (rule or
precondition missed), interaction (missing clarifying question or boundary explanation),
tool (wrong tool, invalid arguments, timeout handling), permission / flow (unauthorized
access, skipped approval, advice treated as executed), state confirmation (server result
not verified, request sent reported as done). Record "cannot determine" when the evidence
does not settle it instead of forcing a label.

Before treating a failure as a product defect, check the test's ground truth: does the
expected behaviour come from the requirement, or was it added by the test/contract? Tests
that demand behaviour the requirement never asked for inflate the failure count and can
erase a real difference between variants. Keep quality, risk and cost as separate gates
(an unauthorized write is blocked outright, never averaged into an overall pass rate).

Sources: 《评估 Agent 时，别再只用“正确率”》 (2026-12-17) https://mp.weixin.qq.com/s/EQcZpKoF9jExHF0v-Nb8Xw ; 《AI审代码开高档少放错，32个补丁把结论推翻了》 (2026-12-16) https://mp.weixin.qq.com/s/DVLxBtcXMgImi_3fZ3LJNQ

## Refactor threshold

UT coverage below 95%, missing coverage, or unverifiable coverage blocks refactor implementation. For non-refactor work in legacy projects whose total coverage is already below the project target, QA may accept the legacy baseline only when new or changed code has focused unit-test coverage evidence.

## Frontend failure rule

If browser validation shows page errors, console exceptions, failed critical network requests, or visible regressions, QA returns the change to RD with evidence and reruns the browser path after the fix.
