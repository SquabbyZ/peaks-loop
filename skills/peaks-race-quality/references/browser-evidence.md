# Browser evidence policy (three channels)

**Channel priority:** use the **`agent-browser` skill first** for browser
verification, exploration, screenshots, console/network checks and form
interaction. **Playwright MCP is the automatic fallback default:** switch
**immediately** — without waiting for an explicit user request — when the user
explicitly asks for Playwright MCP, or when `agent-browser` is unavailable,
fails or cannot complete the required action (record the reason in the
evidence). Do not stop at "code changed / unverified" or mark a browser-gated
item unverified while Playwright MCP browser tools are present in the LLM tool
list. The evidence rules below apply equally to both channels.

Three channels, one policy. **Playwright MCP** is the fallback
short-exploration surface, the optional external **Playwright CLI**
(`@playwright/cli`) is the long-flow / repeated-run agent surface, and the
project's own **`@playwright/test` suite** is the durable regression/CI surface.
None is a document store: the bytes land on disk, and the context receives only
a one-line summary plus the path.

## The `filename` rule (mandatory)

Every `browser_snapshot`, every `browser_take_screenshot`, and any
`browser_evaluate` that returns more than a short scalar MUST pass a `filename`
under:

`.peaks/_runtime/<sessionId>/quality/browser/`

- `filename` is an absolute path inside that directory: `.png` for a screenshot,
  `.json` for a snapshot or evaluate result, `.txt` for a console or network
  slice.
- One file per capture. Never append two captures to one file.
- The turn returns a **one-line summary** plus the path: what was observed, and
  where it was written. Never paste the snapshot, the accessibility tree, the DOM
  or the image inline.
- Name the file for the check it serves, for example
  `<release>-<check>-<timestamp>.png`, so a report can cite it.
- Any evidence over **2 KB** goes to disk, by the same rule the large-tool-output
  discipline already applies. The context keeps the summary; the disk keeps the
  evidence.
- The path stays in the check report and the role artifact; the bytes stay in the
  file.
- The optional `@playwright/cli` writes artifacts to the same runtime directory
  with `--filename` (e.g. `snapshot --filename`, `eval --filename`,
  `screenshot --filename --full-page --hires`); the same one-file-per-capture,
  summary-plus-path rule applies.

## Automatic Playwright MCP fallback (default)

When `agent-browser` cannot complete the required action, switch **immediately**
to Playwright MCP; no explicit user request is needed. Capability gaps that
trigger the fallback (non-exhaustive): file chooser / upload
(`browser_file_upload`), native dialogs, dynamic panels or AI dialog flows that
need MCP multi-step interaction / event dispatch, downloads, a headed
login / CAPTCHA / SSO / MFA handoff `agent-browser` cannot do, and MCP-only
console / network inspection. A real service or build blocker (for example an
endpoint returning 102 unavailable) is still recorded as a named blocker;
Playwright MCP fallback does not hide it. Record the fallback reason in the
evidence.

**Namespace-agnostic detection:** check the LLM tool list for ANY Playwright MCP
browser tool (`browser_navigate`, `browser_snapshot`, `browser_click`,
`browser_file_upload`, `browser_take_screenshot`, `browser_evaluate`,
`browser_console_messages`, `browser_network_requests`, `browser_close`, ...)
under a Playwright MCP namespace — `mcp__playwright__*` or plugin-namespaced
variants such as `mcp__plugin_playwright_playwright__*`. Never require one exact
prefix; the tool list is the source of truth. Only when no Playwright MCP
browser tool exists in the tool list: surface the install path
(`claude mcp add playwright -- npx @playwright/mcp@latest` for Claude Code or
the IDE-native install command) and mark the browser gate blocked / record the
missing capability. Never silently downgrade to API-only or manual observation.

## Three-channel switching heuristic

Soft heuristic, recorded in the evidence with the reason for the choice:

- **`agent-browser` skill (primary)** — first exploration of an unfamiliar app,
  page verification, login / CAPTCHA / SSO handoff where supported, screenshots,
  console/network checks, or a single-page check. Load its skill/CLI workflow
  first.
- **Playwright MCP (automatic fallback default)** — switch immediately when the
  user explicitly requests it, or when `agent-browser` is unavailable, fails or
  cannot complete the action (for example a headed login/SSO handoff, upload,
  dialog, dynamic panel or download); record the fallback reason.
- **Official `@playwright/cli`** — long multi-page flows (>~3 pages or >~10
  steps), repeated visual/performance benchmark runs (>=2), or high context from
  snapshots/tool schemas (measure with `peaks code context-audit`).
- **Project `@playwright/test` suite** — a stable repeated flow that must gate CI
  with assertions and failure artifacts.

## Read a targeted slice, not the page

- Use the narrowed form the installed MCP exposes: a `ref` or `element` on the
  snapshot, a `level` or `filter` on console or network output, a `grep` over a
  capture already on disk, or a short expression on `browser_evaluate`.
- When the installed MCP has no narrowing for the shape you need, write the full
  capture to `filename` and read only the slice you need with a text tool. Do not
  echo the whole capture into context.
- Never let a `browser_evaluate` return the document body, an image, storage
  state or a full response body.

## Short exploration, one page (agent-browser first; Playwright MCP fallback)

- Use the `agent-browser` skill first for short exploration: confirm a page, a
  control, one console error or one visual fact. Use Playwright MCP as the
  automatic fallback when `agent-browser` cannot complete the action; with
  agent-browser, write captures directly
  to the runtime evidence directory and keep a one-line summary plus path in
  context.
- Navigate once per task. Reuse the page; do not repeat navigation to "refresh"
  evidence. If the page state changed, reload once and say why.
- Close the page with `browser_close` or the agent-browser close command when the
  task ends. Do not leave a headed browser running.
- A long regression is not an MCP task. It belongs to the optional external
  Playwright CLI / the project's own `e2e` suite, run as a dev/CI option that
  writes its artifacts to disk. Playwright stays MCP-only for peaks-loop itself:
  this policy adds **no runtime dependency** and **no new CLI verb** — the
  optional Playwright CLI is an external tool the user installs after explicit
  consent, and peaks-loop never auto-installs it or runs
  `playwright-cli install --skills`.

## Long flows (optional Playwright CLI)

- Use an isolated session name per task (`-s=<name>`); close it with `close`,
  and sweep leftovers with `close-all` / `kill-all` at task end.
- Default headless; pass `--headed` only when a visible browser is needed. MCP
  headed remains the login / CAPTCHA / SSO handoff path, with explicit user
  confirmation.
- Useful disk-writing commands: `snapshot --filename`, `eval --filename`,
  `screenshot --filename --full-page --hires`, `console`, `requests`, `route`,
  `set-color-scheme`, `set-reduced-motion`.
- The CLI **does not judge correctness**. Assertions and business acceptance stay
  in the QA report or the canvas spec; the CLI produces evidence only.
- Capability-discovered and user-consented: detect it (`playwright-cli
  --version`) or through `peaks capabilities`; if absent, surface the install
  path and proceed only after explicit user yes. Never auto-install.
- Auth/state is sensitive: `state-save`, `state-load`, `cookies`,
  `localStorage` and saved storage state must never be committed or persist
  secrets/tokens/PII in the project tree; redact screenshots before retention.
- Clean stale snapshots under the runtime directory: retain the latest N files
  per task (default N = 5), never prune a file cited by a report or role
  artifact.

## Durable regression (project `@playwright/test` suite)

- A stable repeated flow belongs in the project's own `@playwright/test` suite as
  a durable regression/CI gate with real assertions.
- Capture trace, screenshot and video on failure only (`trace:
  'retain-on-failure'`, `screenshot: 'only-on-failure'`, `video:
  'retain-on-failure'`), sanitised and stored under
  `.peaks/_runtime/<sessionId>/quality/browser/` (or the QA screenshots directory
  for QA runs). Never commit them.
- Never weaken, skip or delete an assertion to make the run green; a
  deterministic failure stays a finding and goes to the QA report.
- The suite adds no peaks runtime dependency and no peaks CLI verb.

## No secrets, no bytes in context

- Never persist or inline cookies, request or response headers, session tokens,
  storage state, login or redirect URLs carrying tokens, QR payloads, or raw
  network logs.
- Never base64-embed an image or a response body in a report, an artifact or the
  conversation.
- Never retain a screenshot that shows PII, an SSO or MFA challenge, or an
  authenticated account page. Redact first, or record a sanitized observation
  instead.
- A capture that would require any of the above is `blocked` with the sanitized
  reason, never silently downgraded to a text fetch or a manual transcription.

## Script generation and healing

- A long regression follows three separate roles, never one blended step.
  **Planner** explores the app and writes the test plan (scenarios and steps).
  **Generator** turns the plan into maintainable `@playwright/test` TypeScript in
  the project's own suite; one case per file is a starting shape, and every
  planned case must be accounted for. **Healer** diagnoses a failed run and fixes
  the script or reports the cause.
- A failure may be a real business bug. Healer separates "the product is wrong"
  from "the selector or wait is wrong". Never resolve a failure by loosening,
  skipping or deleting an assertion to make the run green; a deterministic
  failure stays a finding and goes to the QA report. Every repair names its basis
  (locator, wait, step wording or Mock config) and is re-checked against the
  original business intent; when evidence is insufficient, mark the result
  uncertain instead of forcing pass or fail.
- The three roles are a way to organise the work; they add no runtime dependency
  and no CLI verb.

## Measure the cost of the exploration

- Before and after a browser task, the LLM runs `peaks code context-audit` on the
  person's behalf and records both numbers in the evidence. The person never
  types the command.
- The audit explains where context went; it is not a quality verdict and it never
  changes a score.
- If the MCP is absent, surface the install command and mark the browser-dependent
  check `blocked`. Do not substitute an unauthenticated fetch, a screenshot-only
  path, or manual transcription. A user-consented CLI or the project suite may
  cover long/stable flows, but neither substitutes for the headed login handoff.
