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

## Prototype fidelity gate

Before any style-direction or design decision, check whether a prototype or visual reference exists. When it does, replicate it faithfully.

- Sources in order: Figma file (invoke `get_figma_data` directly; `FIGMA_API_KEY` in the user env); PRD screenshots (`.peaks/_runtime/<sessionId>/prd/source/`); PRD visual descriptions; existing application pages.
- Decision: prototype exists → replicate, skip style-direction selection, apply component library awareness (antd/MUI/shadcn, not raw HTML/CSS), record gaps as implementation notes; no prototype → full-auto path above.
- BLOCKING checklist when a prototype exists: layout structure, colour values, component selection, page structure and spacing/hierarchy match; every deviation is documented with a reason; no independent style direction was invented.
- Prototype vs component-library defaults: name the library component and the tokens/props to customise; record the gap.
- Never replace a Figma layout, palette or flair with your own; never reinterpret the prototype through a different style direction.

## Full-auto design dials and taste report

- Style direction: editorial, bento, Swiss, luxury, retro-futurist, glass, or product-system UI — never default to "clean minimal".
- Dials: variance (conservative | moderate | bold), motion (minimal | medium | rich), density (sparse | comfortable | dense), typography (one display + one body), palette (5 tokens).
- Rejected anti-patterns: centered stock heroes, default card grids, unmodified library defaults, AI purple-blue gradients, generic three-card rows, safe gray-on-white.
- Require 6 states per surface: loading, empty, error, hover, focus, active.
- Taste report: visual direction, references used, rejected patterns, browser observations, remaining risks, next iteration.

## Sub-agent dispatch (launched by `peaks-code`)

Suspended for the sub-agent run: session id (use the parent's), skill presence, workspace initialization, mode selection, statusline install. The sub-agent must:

1. not call `peaks request init`; read `peaks request show <rid> --role ui --project <repo> --json` and the PRD scope with `--role prd`;
2. read `rd/project-scan.md` for component library / CSS framework / design-system context;
3. run the prototype fidelity check and record its result in the design-draft;
4. write `ui/design-draft.md` and `ui/requests/<rid>.md`;
5. return the compact JSON envelope `{"role":"ui","rid":"<rid>","status":"ok|blocked|skipped","artefacts":[],"warnings":[],"blockedReason":null}`.

Hard stops: do NOT call `Skill(...)`; do NOT call `peaks skill presence:set`; do NOT modify application code (direction only); do NOT install MCP servers; do NOT commit, push, install hooks or mutate `settings.json`; do NOT ask the user questions — return `{"status":"blocked","blockedReason":"<text>"}` instead. A non-visual request returns `{"status":"skipped","reason":"non-frontend-request"}`.

Context governance: large outputs (> 2 KB) stay out of the orchestrator context — use `--summary` (`skills/peaks-code/references/context-governance.md` §G0); share progress with `peaks sub-agent share --key "ui.design-blocker"`. Artifact size limit: 1MB (G7.3).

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
