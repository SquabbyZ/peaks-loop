# artifact-contracts.md

This reference documents artifact-contracts.md for peaks-qa.

Default local artifact path: `.peaks/_runtime/<session-id>/qa/`.

> Browser priority: use the `agent-browser` skill first for browser validation/screenshots; Playwright MCP is the automatic fallback default — switch immediately, with no explicit user request needed, when the user explicitly asks for it or `agent-browser` is unavailable/fails/cannot complete the action (record the fallback reason).

QA artifacts should include regression matrices, API evidence, browser E2E evidence (use the `agent-browser` skill first; Playwright MCP automatic fallback with no explicit request needed when `agent-browser` is unavailable/fails/cannot complete the action), sanitized console/network observations, sanitized screenshots or observations, security/performance checks, validation report, residual risks, and blocked/final handoff capsules. Do not retain login URLs, cookies, headers, tokens, storage state, browser traces, or screenshots/logs containing PII or SSO/MFA material. Keep artifacts local by default. Do not commit or sync them unless explicitly authorized.

For UI/UX surfaces, also read `design/experience-eval-<rid>.json` when present. Verify stage, 2–4 HEART dimensions with source and baseline, task success/time/abandonment, visual-principles and state-coverage checklists, severity 0–4 findings, and quantitative + qualitative + expert triangulation. Missing baselines or fabricated user numbers are findings; proxy evidence must be labeled; a conflicting signal stays conflicting instead of being averaged into a pass. The deterministic validator is `peaks design experience-check --project . --input design/experience-eval-<rid>.json --json`; a non-zero result is a contract failure.
