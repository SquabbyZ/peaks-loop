# Browser self-test contracts

> Body of `## Hard contracts for browser self-test` + `### Contract 1` + `### Contract 2`.

For frontend or UI-affecting slices, RD's self-test uses the `agent-browser` skill first to verify the implementation behaves correctly before handing off to QA; **Playwright MCP is the automatic fallback default** — switch **immediately**, with no explicit user request needed, when the user explicitly asks for it or `agent-browser` is unavailable/fails/cannot complete the action (including file upload/`browser_file_upload`, native dialogs, dynamic panels or AI dialog flows, downloads, headed login/CAPTCHA/SSO/MFA handoff, MCP-only console/network inspection; record the reason). Do not stop at "code changed / unverified" or leave a browser-gated item unverified while Playwright MCP browser tools remain available; detect ANY Playwright MCP browser tool under `mcp__playwright__*` OR plugin-namespaced variants such as `mcp__plugin_playwright_playwright__*`. A real service/build blocker (e.g. an endpoint returning 102 unavailable) is still recorded as a named blocker. The two contracts below are identical in spirit to `peaks-qa`'s contracts — RD and QA share the same browser path and evidence conventions; only the role differs.

## Contract 1 — Self-test screenshots must land under .peaks/_runtime/<sessionId>/qa/screenshots/

Even though RD runs the self-test, **the screenshot evidence is QA's** by convention (the test report under `.peaks/_runtime/<sessionId>/qa/test-reports/` cites these paths). Therefore RD's browser screenshot calls (agent-browser first, or Playwright `browser_take_screenshot` when falling back to MCP) MUST write to an absolute path inside `.peaks/_runtime/<sessionId>/qa/screenshots/`, exactly the same contract QA enforces; for Playwright MCP pass that path as `filename`. Do not let the channel fall back to the project root. Only when no Playwright MCP browser tool exists in the tool list, STOP and tell the user: `claude mcp add playwright -- npx @playwright/mcp@latest` (Claude Code) or consult the IDE's MCP install docs.

## Contract 2 — Login / CAPTCHA / SSO / MFA wall is a hard block, not a skip

When the headed browser hits an auth wall, RD does **not** skip the browser gate. The skill must surface the wall with `AskUserQuestion` and pick one of three paths:

```
AskUserQuestion({
  question: "Headed browser hit a login wall at <URL>. How should RD self-test proceed?",
  options: [
    { label: "I am logged in / I'll log in now",
      description: "Pause RD. The visible browser is already open; the user completes login in-place, then types 'logged in' or equivalent. RD resumes browser_navigate + browser_snapshot from the post-login page." },
    { label: "Skip browser self-test, hand off to QA",
      description: "Mark the slice's browser self-test as deferred. Do NOT mark the slice as RD-done; transition to qa-handoff with browser-gate=blocked reason=login-required, and let QA's gate machinery surface the wall to the user again." },
    { label: "Cancel the workflow",
      description: "Stop RD. Emit a blocked TXT handoff so peaks-code can surface the auth wall to the user. Do not modify code paths that the browser gate would have covered." }
  ]
})
```

The full hard-block contract is defined in `peaks-qa` (see "Hard contracts for browser validation" there); RD inherits the same rules. Without an explicit decision from the user, RD does not advance past the wall.