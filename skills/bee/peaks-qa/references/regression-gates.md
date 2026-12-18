# Peaks QA Regression Gates

QA must be involved before refactor implementation.

## Required evidence

- coverage report or reason for blocking;
- regression matrix;
- baseline report;
- acceptance checks;
- API validation evidence when API behavior is in scope;
- three-channel browser E2E evidence when a frontend exists or UI is in scope, recording the chosen channel and the reason: **Playwright MCP** for short exploration, first-time unfamiliar app, or login/CAPTCHA/SSO headed human handoff (`browser_snapshot`, `browser_take_screenshot`, `browser_console_messages`, `browser_network_requests`); optional user-consented official **`@playwright/cli`** for long multi-page flows (>~3 pages or >~10 steps) and repeated visual/performance benchmark runs (>=2) with disk artifacts via `--filename`, isolated `-s=<name>` sessions, `close`/`close-all`, default headless; project **`@playwright/test`** suite for durable regression/CI with assertions and failure traces/screenshots/videos. Use the soft heuristic (high context from snapshots/tool schemas measured with `peaks code context-audit` → CLI; stable repeated flow → project suite). Never weaken, skip or delete assertions to go green. MCP is capability-detected: if absent, the user installs via `claude mcp add playwright -- npx @playwright/mcp@latest` for Claude Code (or the IDE-native command); peaks-loop never auto-installs as of slice #016 and adds no runtime dependency or new CLI verb. Auth/state-save/state-load/cookies/localStorage are sensitive — never commit or persist secrets/tokens/PII, redact screenshots;
- security check evidence;
- performance check evidence;
- validation report;
- residual risk report.

## Refactor threshold

UT coverage below 95%, missing coverage, or unverifiable coverage blocks refactor implementation. For non-refactor work in legacy projects whose total coverage is already below the project target, QA may accept the legacy baseline only when new or changed code has focused unit-test coverage evidence.

## Frontend failure rule

If browser validation shows page errors, console exceptions, failed critical network requests, or visible regressions, QA returns the change to RD with evidence and reruns the browser path after the fix.
