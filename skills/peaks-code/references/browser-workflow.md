# Browser workflow for Peaks skills

## Channel priority — agent-browser first, Playwright MCP automatic fallback

For browser verification, exploration, screenshots, console/network inspection, form interaction or web-app QA, use the **`agent-browser` skill first** (load and follow the `agent-browser` skill, e.g. its CLI workflow via `agent-browser skills get core`).
**Playwright MCP is the automatic fallback default:** switch **immediately** — without waiting for an explicit user request — when the user explicitly asks for Playwright MCP, or when `agent-browser` is unavailable, fails or cannot complete the required action (record the fallback reason in the evidence). Capability gaps that trigger the fallback include file chooser / upload (`browser_file_upload`), native dialogs, dynamic panels or AI dialog flows that need MCP multi-step interaction / event dispatch, downloads, a headed login / CAPTCHA / SSO / MFA handoff `agent-browser` cannot do, and MCP-only console / network inspection. Do not stop at "code changed / unverified" or mark a browser-gated item unverified while Playwright MCP browser tools are present in the LLM tool list; a real service/build blocker (e.g. an endpoint returning 102 unavailable) is still recorded as a named blocker — Playwright MCP fallback does not hide it.

The evidence, disk-output, URL allow-list, login-handoff and privacy rules below apply equally to both channels. With `agent-browser`, write artifacts directly to the runtime evidence directory (for example `agent-browser screenshot <absolute-path>` under `.peaks/_runtime/<sessionId>/quality/browser/` or the QA `qa/screenshots/` directory) and keep only a one-line summary plus path in context.

Peaks skills use **`agent-browser` skill first** with Playwright MCP fallback and the optional Playwright CLI / project `@playwright/test` channels. Chrome DevTools MCP is optional and only connects to a running Chrome on `--remote-debugging-port=9222`.

| Need | Channel | Why |
|---|---|---|
| Short exploration, page verification, screenshots, console/network inspection, form interaction, standard web-app QA | **`agent-browser` skill (primary)** | Fast CLI browser automation with snapshots, refs, screenshots and session state; load its workflow before driving it. |
| Automatic fallback when the user explicitly asks for Playwright MCP, or `agent-browser` is unavailable/fails/cannot complete the action (incl. upload, dialogs, dynamic panels, downloads, MCP-only console/network) | **Playwright MCP** | Spawns its own browser on demand; headed login handoff is a human confirmation step. |
| Long multi-page flows, repeated visual/performance benchmark runs (>=2), agent-driven E2E evidence | **Official `@playwright/cli`** (optional external tool, Apache-2.0, `microsoft/playwright-cli`, currently 0.1.27, binary `playwright-cli`) | Token-efficient: snapshots/results are written to disk via `--filename`; named sessions `-s=<name>`. |
| Durable regression / CI with assertions, traces, screenshots, videos on failure | **Project's own `@playwright/test` suite** | Stable, repeatable, assertion-bearing tests that gate CI. |
| Drive console/network/performance inspection on a Chrome the user already has open | Chrome DevTools MCP | Connects via CDP to an existing Chrome on `:9222`. |

> **Bug history**: an earlier version of this document recommended Chrome DevTools MCP for "open a headed browser when peaks-code gets a product document link." Dogfood testing in 2026-05 revealed the tool requires a pre-running Chrome with remote debugging enabled — it does NOT launch its own browser. Playwright MCP is the correct tool for the "open on demand" case.

> **Slice #016 (2026-06-09)**: peaks-loop no longer manages MCP install / dispatch. Skill bodies instruct the LLM to (a) check its own tool list for any Playwright MCP entry, (b) invoke the tool by name if present, (c) tell the user the install command if absent. There is no peaks-loop MCP indirection layer anymore. The optional Playwright CLI is discovered the same way (capability detection) and installed only after explicit user consent.

## Switching heuristic — agent-browser vs MCP vs CLI vs project suite

Soft heuristic; the chosen channel and its reason stay in the evidence.

- **`agent-browser` skill (primary)** — first exploration of an unfamiliar app,
  page verification, screenshots, console/network checks, form interaction, or a
  single-page check. Load its skill/CLI workflow first.
- **Playwright MCP (automatic fallback default)** — switch immediately when the
  user explicitly requests it, or `agent-browser` is unavailable, fails or cannot
  complete the action (including the capability gaps above and a headed login /
  CAPTCHA / SSO handoff that needs user confirmation). Record the fallback reason
  in the evidence.
- **Official `@playwright/cli`** — a flow over **~3 pages or ~10 steps**, repeated
  runs **>=2** (visual/performance benchmarks), or when snapshots/tool schemas are
  consuming high context (measure with `peaks code context-audit`).
- **Project `@playwright/test` suite** — a stable repeated flow that must gate CI
  with assertions and failure artifacts.

## Evidence policy — disk, not context

Every `browser_snapshot`, `browser_take_screenshot` and large `browser_evaluate`
call MUST pass a `filename` under
`.peaks/_runtime/<sessionId>/quality/browser/`; the turn returns a one-line summary
plus the path, reads only the targeted slice (`ref` / `element` / `grep`), and
closes the page with `browser_close` when done. Any evidence over 2 KB goes to
disk. Long flows use the optional external `@playwright/cli` (writing artifacts
with `--filename` into the same runtime evidence dir) or the project's own
`@playwright/test` suite as a dev/CI option. Playwright stays MCP-only for
peaks-loop itself: this policy adds **no runtime dependency** and **no new CLI
verb** — `@playwright/cli` is an external tool the user installs after explicit
consent, and peaks-loop never auto-installs it or runs `playwright-cli install
--skills`. Full policy: `browser-evidence.md` (this directory).

## When to open the headed browser

Open a controlled browser when:

- PRD source is an authenticated product document (Feishu/Lark, Notion, internal wiki) and the URL passes the allow-list check.
- UI design or full-auto frontend work needs visible regression observation.
- QA needs E2E validation on a frontend, including console / network / accessibility / performance inspection.

Never open a browser to bypass authentication, run arbitrary URLs the user has not approved, or interact with payment / delete / authenticated mutation flows without explicit user confirmation.

## Playwright MCP — install + detect (short / headed / handoff channel)

The LLM runtime exposes Playwright's tools under a Playwright MCP namespace when the user has installed the MCP. Skill bodies MUST NOT bake one exact prefix into a SKILL.md or reference; the prefix is owned by the LLM runtime.

**Detect (namespace-agnostic)**: the LLM checks its own tool list for ANY Playwright MCP browser tool (`browser_navigate`, `browser_snapshot`, `browser_click`, `browser_file_upload`, `browser_take_screenshot`, `browser_evaluate`, `browser_console_messages`, `browser_network_requests`, `browser_close`, ...) under `mcp__playwright__*` OR a plugin-namespaced variant such as `mcp__plugin_playwright_playwright__*`. Never require one exact prefix; the tool list is the source of truth. If present, the MCP is installed; the LLM invokes the tool by name.

**Install (if absent)**: skill bodies surface the install command to the user. The user runs it themselves — peaks-loop does not hand-edit `~/.claude/settings.json`.

- Claude Code:
  ```bash
  claude mcp add playwright -- npx @playwright/mcp@latest
  ```
  Restart Claude Code (or reload the window) so the MCP runtime picks up the new server.

- Other IDEs (Trae, Cursor, Codex, Qoder, Tongyi, ...): consult the IDE's MCP install docs. The install command and the runtime prefix differ per IDE; the LLM checks the tool list rather than assuming a prefix.

The skill body uses the LLM's tool list as the source of truth — never the cached `~/.claude/settings.json` (the LLM cannot read the file, and the file's contents may have drifted from runtime state).

## Official Playwright CLI (optional external tool — long-flow channel)

`@playwright/cli` (Apache-2.0, `microsoft/playwright-cli`, currently 0.1.27,
binary `playwright-cli`) is an **optional external tool**. peaks-loop adds no
runtime dependency, no new CLI verb, and never auto-installs it.

**Detect**: check whether `playwright-cli --version` succeeds (or the tool is
already recorded in `peaks capabilities --source access-repo --json`). Absent →
surface the install path to the user and proceed only after explicit consent.

**Install (only after explicit user yes)**: install the official package with the
project's package manager or the user's chosen global install. Never run
`playwright-cli install --skills` automatically (it writes into the user's agent
skill directory), and never install browsers or tools without consent.

**What it is good for**: long multi-page flows (>~3 pages or >~10 steps), repeated
visual/performance benchmark runs (>=2), and agent-driven E2E evidence. It is
token-efficient because snapshots, eval results and screenshots are saved to disk:

| Need | Example command (documentation) | Notes |
|---|---|---|
| Named isolated session | `playwright-cli -s=<name> open <url>` | One session name per task; avoids cross-task collisions. |
| Snapshot to disk | `playwright-cli -s=<name> snapshot --filename=<abs-path>` | Read only the targeted slice. |
| Eval result to disk | `playwright-cli -s=<name> eval "<expr>" --filename=<abs-path>` | Do not echo full DOM/storage. |
| Screenshot to disk | `playwright-cli -s=<name> screenshot --filename=<abs-path> --full-page --hires` | Redact before retention. |
| Console / network slices | `playwright-cli -s=<name> console` / `requests` | Save sanitized slices only. |
| Route / media controls | `playwright-cli -s=<name> route ...`, `set-color-scheme`, `set-reduced-motion` | Deterministic visual/perf comparisons. |
| Close sessions | `playwright-cli -s=<name> close`, `close-all`, `kill-all` | End of task; never leave orphan sessions/browsers. |

- **Default headless**; pass `--headed` only when the task genuinely needs a
  visible browser (plain MCP headed remains the login-handoff path).
- **Does NOT judge correctness.** Assertions and business acceptance stay in the
  QA report or the canvas spec; the CLI gathers evidence, not a verdict.
- **Auth/state is sensitive**: `state-save`, `state-load`, `cookies`,
  `localStorage` and saved storage state must never be committed or persist
  secrets/tokens/PII; never persist auth state under the project tree; redact
  screenshots before retention. Login/CAPTCHA/SSO handoff stays Playwright MCP
  headed plus explicit user confirmation.

## Chrome DevTools MCP — optional, secondary surface

When inspecting an already-running Chrome (e.g., the user's own browser session opened with `chrome --remote-debugging-port=9222`), the LLM checks its tool list for any `mcp__chrome_devtools__*` entry. If present, the LLM invokes the tool by name directly (e.g. `list_pages`, `take_screenshot`, `performance_start_trace`).

Install (if absent) is the user's responsibility:

- Claude Code:
  ```bash
  claude mcp add chrome-devtools -- npx chrome-devtools-mcp@latest
  ```

Chrome DevTools tools fail with "Could not connect to Chrome" if no Chrome is running on `:9222`; that is by design and the skill must surface it as a blocked precondition, not silently fall back.

## Tool mapping for the "open a browser on demand" path (Playwright MCP)

The LLM invokes these tools directly from its Playwright MCP namespace (for example `mcp__playwright__browser_navigate` or `mcp__plugin_playwright_playwright__browser_navigate`). Peaks skill bodies describe the args shape; the LLM supplies them.

| Verb | Direct invocation (LLM tool list) | Notes |
|---|---|---|
| Open visible browser and navigate | `browser_navigate --args '{"url":"<url>"}'` | Spawns a headed browser if none open; navigates in the existing context otherwise. |
| Confirm visible browser opened | `browser_take_screenshot --args '{"filename":"<abs-path>"}'` | Screenshot is the visible-browser confirmation. |
| Read structured page (text + a11y) | `browser_snapshot --args '{}'` | Accessibility tree with element refs. |
| Click / fill / press key | `browser_click --args '<args>'` (and `browser_type`, `browser_press_key`) | Drive the page after navigation. |
| Inspect console errors | `browser_console_messages --args '{"level":"error"}'` | Pass `level` to filter (`error`, `warning`). |
| Inspect network failures | `browser_network_requests --args '{"filter":"<regex>"}'` | Pass `filter` regex when the page has many requests. |
| Resize viewport for responsive checks | `browser_resize --args '<args>'` | |
| Capture a full-page screenshot | `browser_take_screenshot --args '{"filename":"<abs-path>","fullPage":true}'` | Sanitize before retention. |
| Close the session cleanly | `browser_close --args '{}'` | End-of-task. |
| **Runtime prefix (LLM-owned, resolve from tool list)** | `mcp__playwright__<toolName>` or `mcp__plugin_playwright_playwright__<toolName>` | Namespace varies by runtime (plugin-namespaced variants included); never require one exact prefix. |

## Tool mapping for the "connect to running Chrome" path (Chrome DevTools MCP, optional)

| Verb | Direct invocation (LLM tool list) | Notes |
|---|---|---|
| List pages in user's Chrome | `list_pages --args '{}'` | Requires Chrome already running with `--remote-debugging-port=9222`. |
| Bring a tab to front | `select_page --args '{"bringToFront":true}'` | Useful when the user navigated themselves. |
| Screenshot the visible viewport | `take_screenshot --args '<args>'` | |
| Read structured page | `take_snapshot --args '{}'` | |
| Performance trace | `performance_start_trace --args '<args>'` then `performance_stop_trace` | |
| Lighthouse audit | `lighthouse_audit --args '{"mode":"snapshot"}'` | |
| **Runtime prefix (LLM-owned, do not bake into skills)** | `mcp__chrome_devtools__<toolName>` | The Claude Code / Trae / etc. runtime prefix; the LLM resolves this from the registered server. |

If Chrome is not running on `:9222`, every Chrome DevTools MCP tool fails. The skill must surface that as a blocked precondition, not silently fall back.

## URL allow-list (always required before navigation)

Before invoking `browser_navigate --args '{"url":"<url>"}'` (or any other navigation), verify:

1. URL uses `https:` (reject `http:`, `file:`, `data:`, `javascript:`).
2. Host belongs to an approved domain for the role (Feishu/Lark tenant for PRD product docs, the user-approved app target for UI/QA validation).
3. Reject `localhost`, loopback, link-local, raw IP, and private IP unless the user explicitly approves a controlled local test target.
4. Reject the navigation entirely if any check fails and surface the reason to the user. Do not silently downgrade to an unauthenticated fetch.

The same allow-list applies to the optional `@playwright/cli` and the project test suite.

## Login / CAPTCHA / SSO / MFA handoff

If the page redirects to a login challenge:

1. Do not auto-fill credentials. Do not bypass authentication. Prefer the `agent-browser` skill first; if it cannot complete the headed login / SSO / MFA handoff, fall back to the headed Playwright MCP browser (record that reason in the evidence) — do not use the headless CLI or a saved state file for the handoff.
2. The headed browser is already visible; surface that to the user and wait for explicit confirmation that they have completed authentication. Do not assume a state transition from any DOM signal alone.
3. After the user confirms, resume with `browser_snapshot` / `browser_take_screenshot` / `browser_console_messages` / `browser_network_requests` as needed for the role artifact.
4. If the user cannot complete authentication, mark the role artifact `blocked` with a sanitized reason category (`login-required`, `mfa-required`, `access-denied`) and the exact next user action.

## Sessions, cleanup and retention

- Use an **isolated CLI session name** per task (`-s=<name>`); close the session
  with `close`, and sweep leftovers with `close-all` / `kill-all` at task end.
- Snapshots/eval outputs/screenshots live under the session's runtime evidence
  dir (`.peaks/_runtime/<sessionId>/quality/browser/` or the QA
  `qa/screenshots/` dir). **Retain the latest N evidence files per task
  (default N = 5)**; prune older uncited files at task end, and never delete a
  file cited by the QA report or role artifact.
- Close MCP pages with `browser_close`; do not leave a headed browser or a CLI
  browser session running.
- Runtime files are gitignored; never commit screenshots, traces, snapshots or
  recordings.

## Sensitive data sanitization

**Default: never persist.** Never persist any of the following in `.peaks/_runtime/<session-id>/**` artifacts:

- Login URLs, redirect URLs, OAuth callback URLs containing tokens or state.
- Cookies, request or response headers, session tokens, storage state, QR payloads.
- Raw network logs.
- Raw browser state, browser traces.
- Screenshots or logs containing PII, SSO challenge content, or MFA material.

**The one exception, and it is narrow.** `peaks web login --profile <name>` persists a Playwright `storageState.json` to `~/.peaks/web-profiles/<name>/`. It is allowed only when the user explicitly asks for a persistent login. An LLM must never choose it on its own initiative, and it is never part of a default workflow. That name at that path is the whole of the exception: **no other artifact may hold these values, anywhere** — not under `.peaks/_runtime/`, not elsewhere in the project tree, not elsewhere under the user's home. This file is written outside the project tree and outside git; that is a property of this one path, not a licence to persist these values wherever the project tree happens to end.

**Two named carve-outs, so the rule above can be read literally.**

1. **The staging file.** The state is published atomically, which means writing it to a staging file **in the same profile directory** (`0600`) and renaming it into place. The staging name is **per-run** (`storageState.json.<pid>.staging`) so two concurrent logins cannot overwrite each other's in-flight bytes — the rule sanctions *a* staging file, and that is the only form it takes. It is sanctioned **only** while a publish is in flight: it must be deleted on every failure path, must never outlive the command that created it, and nothing may ever read it as a profile. A single non-atomic write is **not** an acceptable alternative — it truncates the previous session before writing the new one, so a failed write destroys a working login and the caller is told nothing happened.
2. **The browser's own profile directory.** A headed Chromium writes its live session cookies to an **ephemeral profile directory the browser manages itself** (under the OS temp directory for the duration of the session, normally removed on close). This is not something a login flow can prevent and it is not what this rule is about — but it is a place those values are held, so it is named here rather than left implied. Launching a headed browser to log in is therefore **never zero-exposure**, and anyone weighing the exception above should weigh that too.

**The risk, stated plainly.** That file holds live session cookies and tokens for the sites that were logged into. Any process running as this user can read it. It does not expire with the browser session, and it survives until it is deleted. Deleting `~/.peaks/web-profiles/<name>/` removes what the tool stored — it does not revoke the session at the site, so log out there as well if the account matters. Only persist a login for an account that may safely stay logged in on this machine.

Redact sensitive values before retention. Store evidence as sanitized observations (e.g., "user reached settings page; first 3 list items had a missing-image regression") rather than raw captures. The same rule covers CLI `state-save` / `state-load` / `cookies` / `localStorage` output: never persist it in the project tree or git.

## Fallback when agent-browser cannot complete the action

If `agent-browser` is unavailable, fails, or cannot perform the required browser
action — or a capability gap above applies — switch **immediately** to
Playwright MCP with no explicit user request needed and record the fallback
reason. **Namespace-agnostic detection:** check the LLM tool list for ANY
Playwright MCP browser tool (`browser_navigate`, `browser_snapshot`,
`browser_click`, `browser_file_upload`, `browser_take_screenshot`,
`browser_evaluate`, `browser_console_messages`, `browser_network_requests`,
`browser_close`, ...) under a Playwright MCP namespace — `mcp__playwright__*` OR
plugin-namespaced variants such as `mcp__plugin_playwright_playwright__*`. Never
require one exact prefix; the tool list is the source of truth. Only when no
Playwright MCP browser tool exists in the tool list:

1. Surface the missing capability and install command for the user's IDE (the Claude Code Playwright MCP install is `claude mcp add playwright -- npx @playwright/mcp@latest`; other IDEs differ).
2. Do not silently fall back to unauthenticated fetch tools, screenshots-only, or manual transcription; never mark a browser-gated item unverified while Playwright MCP browser tools remain available, and never downgrade to API-only or manual observation.
3. Frontend QA workflows that require headed browser validation mark the gate `blocked` with the install command in the next action. Manual steps or text-only fetching do not substitute for the mandatory headed browser gate.
4. Restart the IDE after install; the runtime picks up the new server only after a fresh process / window reload.
5. A user-consented optional `@playwright/cli` or the project's own `@playwright/test` suite may cover long/stable flows, but neither substitutes for the headed login handoff or a missing headed-browser gate.

Peaks role artifacts (PRD / UI / RD / QA) remain authoritative for what evidence the role recorded; the browser channel is the tool, not the verdict.
