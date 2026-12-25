# Browser validation contracts (QA)

> Body of `## Hard contracts for browser validation` + `### Contract 1` + `### Contract 2`. These two contracts are non-negotiable. The previous prose-only phrasing let the LLM skip the browser gate entirely when an auth wall appeared, and let screenshots land in the project root because the LLM forgot to pass `filename`. Both fail modes are blocking violations; the rules below are what a reviewer should hold the skill to.

**Browser priority:** use the `agent-browser` skill first for browser validation and screenshots; **Playwright MCP is the automatic fallback default** — switch **immediately**, with no explicit user request needed, when the user explicitly asks for it or `agent-browser` is unavailable/fails/cannot complete the action (including file upload/`browser_file_upload`, native dialogs, dynamic panels or AI dialog flows, downloads, headed login/CAPTCHA/SSO/MFA handoff, and MCP-only console/network inspection). Detect ANY Playwright MCP browser tool in the LLM tool list under `mcp__playwright__*` OR plugin-namespaced variants such as `mcp__plugin_playwright_playwright__*`; never require one exact prefix. Only when no such tool exists, surface `claude mcp add playwright -- npx @playwright/mcp@latest` and mark the browser gate blocked. Record the fallback reason.

**A code-only item is not verified while Playwright MCP browser tools remain available; attempt the Playwright MCP fallback before leaving an item unverified or blocked.** Do not stop at "code changed / unverified". A real service or build blocker (for example an endpoint returning 102 unavailable) is still recorded as a named blocker; Playwright MCP fallback does not hide it. The contracts below apply to both channels.

## Contract 1 — Screenshot path is mandatory and must land under .peaks/_runtime/<sessionId>/qa/screenshots/

Every browser screenshot artifact — whether from the `agent-browser` skill, a Playwright MCP tool call, or the optional external `playwright-cli` — **MUST** land at an absolute output path **inside** `.peaks/_runtime/<sessionId>/qa/screenshots/`. With agent-browser, pass that absolute path to its screenshot command; for Playwright MCP, that is the `filename` argument (`browser_take_screenshot`); for the optional CLI, it is `--filename`. Concrete forms:

```bash
# MCP (the LLM invokes this directly; peaks-loop is not the dispatcher).
# This shape remains as documentation of the args schema.
browser_take_screenshot \
  --args '{"filename":"/abs/path/.peaks/_runtime/<sessionId>/qa/screenshots/<state>.png"}'

# Optional external CLI channel (long flows / repeated benchmark runs), same dir.
playwright-cli -s=<task-session> screenshot \
  --filename=/abs/path/.peaks/_runtime/<sessionId>/qa/screenshots/<state>.png --full-page
```

The default behaviour of Playwright MCP when `filename` is omitted (or points outside that directory) is to write a screenshot to the current working directory, which leaves `.png` files scattered at the project root. **This is a workflow violation.** If a screenshot does land outside `.peaks/_runtime/<session-id>/qa/screenshots/` for any reason (e.g. an upstream tool wrote there), QA MUST move it into that directory before declaring the test report complete; do not commit project-root `.png` files.

Optional CLI `snapshot --filename` / `eval --filename` slices may sit alongside the screenshots in the same QA directory. Sanitise before retention: no login URLs, cookies, headers, tokens, storage state, browser traces, or screenshots/logs containing PII or SSO/MFA material. Never persist CLI `state-save` / `cookies` / `localStorage` output in the project tree or git. Record the chosen channel and reason in the QA evidence.

Cleanup: use isolated CLI sessions (`-s=<name>`), close them with `close` / `close-all` (sweep leftovers with `kill-all`), and retain the latest N screenshot/evidence files per task (default N = 5); prune older uncited files only at task end and never delete a file cited by the QA report. Default CLI headless; `--headed` only when needed.

This rule is enforced by a Peaks-Loop preflight check inside this skill:

```bash
# After every screenshot batch and before declaring the test report complete:
ls .peaks/_runtime/<session-id>/qa/screenshots/*.png 2>&1
#   Expected: at least one .png file under the screenshots directory.
#   "No such file" → BLOCKED. Either the screenshot was never taken, or
#   it landed in the project root (move it before continuing).
find . -maxdepth 1 -name '*.png' 2>&1
#   Expected: empty. Any .png at the project root is a leak — move it
#   to .peaks/_runtime/<session-id>/qa/screenshots/ before completing this skill.
```

## Contract 2 — Login / CAPTCHA / SSO / MFA wall is a hard block, not a skip

When the headed browser hits a login wall (Feishu / Lark SSO, GitHub OAuth, custom captcha, MFA push, anything that needs the human), QA **MUST NOT** silently downgrade to static screenshots, manual steps, or any other tool. Use `agent-browser` first for the login handoff; when it cannot complete the handoff, switch immediately to the **Playwright MCP headed browser** with no explicit request needed for the channel switch (not the headless CLI, not a saved state file), and always with explicit user confirmation for the login itself. The skill must surface the wall to the user with `AskUserQuestion` and pick one of three paths:

```
AskUserQuestion({
  question: "Headed browser hit a login wall at <URL>. How should QA proceed?",
  options: [
    { label: "I am logged in / I'll log in now",
      description: "Pause QA. The visible browser is already open; the user completes login in-place, then types 'logged in' or equivalent. QA then resumes browser_navigate + browser_snapshot from the post-login page." },
    { label: "Skip browser validation for this slice",
      description: "Mark the affected acceptance items as unverified in the test report. Do NOT issue a pass verdict. The slice stays in qa-running with the browser gate marked blocked, reason=login-required. peaks-code's repair loop will surface this on the next cycle." },
    { label: "Cancel the workflow",
      description: "Stop QA immediately. Emit a blocked TXT handoff so peaks-code can surface the auth wall to the user. Do not mark any acceptance items as accepted." }
  ]
})
```

Do **not** infer login completion from DOM state (presence of an avatar, a user-name span, etc.) — only the user's explicit confirmation counts. Do **not** route through Chrome DevTools MCP as a substitute for the headed browser; it does not launch a browser and cannot simulate user interaction.

This is the hard-block replacement for the previous "wait for the user" prose. Without an explicit decision from the user, QA does not advance past the wall.

## Healer failure triage

When a browser check fails during script healing, separate a real product bug from a broken selector or wait. A failure may be a true business bug: do not make it pass by loosening, skipping or deleting an assertion. Record a deterministic failure as a QA finding with the evidence (screenshot, action, business checkpoint, error message); a failure is `blocked` only for a named environment reason, never silently downgraded.
