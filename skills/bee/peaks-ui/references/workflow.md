# Peaks UI Workflow

Use Peaks UI only when refactor scope affects user-facing behavior, interaction, visual structure, design systems, or page states.

## Full-auto frontend design path

Use this path before generating or accepting frontend UI:

1. Pull visual direction from `awesome-design-md` style references or equivalent curated design markdown.
2. Apply `taste-skill`/`design-taste-frontend` critique rules to set design variance, motion intensity, visual density, typography, palette, and interaction feel.
3. Produce a concrete visual direction, not vague “clean modern” language.
4. Reject generic AI UI tells: centered stock hero, uniform card grids, default shadcn/library styling, purple-blue gradients, three equal feature cards, generic placeholder copy, and static-only happy states.
5. Require meaningful loading, empty, error, hover, focus, active, and responsive states.
6. Use the `agent-browser` skill first on the running page or prototype to inspect real browser output (per `agent-browser`'s workflow); **Playwright MCP is the automatic fallback default** — switch immediately, with no explicit user request needed, when the user explicitly asks for it or `agent-browser` is unavailable/fails/cannot complete the action (including file upload/`browser_file_upload`, native dialogs, dynamic panels or AI dialog flows, downloads, MCP-only console/network inspection). Check the LLM tool list for ANY Playwright MCP browser tool under `mcp__playwright__*` OR plugin-namespaced variants such as `mcp__plugin_playwright_playwright__*`; only if none exists, the user installs via `claude mcp add playwright -- npx @playwright/mcp@latest` for Claude Code, or the IDE-native MCP install command otherwise — peaks-loop no longer auto-installs as of slice #016. Visible browser confirmation is mandatory, and login/CAPTCHA/SSO/MFA requires waiting for explicit user confirmation before continuing.
7. If the browser view looks generic, visually weak, broken, inaccessible, or has console/runtime errors, return to design/RD and iterate before handing off to QA.

## Outputs

- UX flow;
- page state map;
- visual direction with references;
- design dials and rejected generic patterns;
- interaction constraints;
- browser observations when frontend output exists (agent-browser first; Playwright MCP automatic fallback when agent-browser cannot complete the action, no explicit request needed), with sanitized observations and evidence paths;
- UI regression seeds;
- accessibility notes;
- taste report.
