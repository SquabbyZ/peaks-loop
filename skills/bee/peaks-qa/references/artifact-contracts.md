# artifact-contracts.md

This reference documents artifact-contracts.md for peaks-qa.

Default local artifact path: `.peaks/_runtime/<session-id>/qa/`.

QA artifacts should include regression matrices, API evidence, Playwright MCP E2E evidence (`mcp__playwright__browser_snapshot`, `take_screenshot`, `list_console_messages`, `list_network_requests`), sanitized console/network observations, sanitized screenshots or observations, security/performance checks, validation report, residual risks, and blocked/final handoff capsules. Do not retain login URLs, cookies, headers, tokens, storage state, browser traces, or screenshots/logs containing PII or SSO/MFA material. Keep artifacts local by default. Do not commit or sync them unless explicitly authorized.

For UI/UX surfaces, also read `design/experience-eval-<rid>.json` when present. Verify stage, 2–4 HEART dimensions with source and baseline, task success/time/abandonment, visual-principles and state-coverage checklists, severity 0–4 findings, and quantitative + qualitative + expert triangulation. Missing baselines or fabricated user numbers are findings; proxy evidence must be labeled; a conflicting signal stays conflicting instead of being averaged into a pass. The deterministic validator is `peaks design experience-check --project . --input design/experience-eval-<rid>.json --json`; a non-zero result is a contract failure.
