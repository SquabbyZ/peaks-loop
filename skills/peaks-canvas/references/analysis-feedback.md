# Visualization analysis and feedback loop

Use this reference when a visualization already exists and the person asks to **optimise, diagnose
or improve** it (especially an existing G6 project), or after delivery to record what was learned.
The goal is evidence-driven optimisation: measure, locate the cause, change one lever, verify,
record feedback — not blind restyling.

## Artifacts (under `.peaks/_runtime/<sessionId>/canvas/`)

- `analysis-<rid>.md` — baseline diagnosis and ranked findings for the existing visual.
- `spec-<rid>.md` — the agreed change(s), lever(s) and acceptance (updated per iteration).
- `evidence/<rid>/` — screenshots, data checks, performance traces/metrics, notes.
- `feedback-<rid>.md` — append-only log of attempts and lessons (what worked, what failed).

## Analysis report (analysis-<rid>.md)

Fill before changing code; keep it one page:

```markdown
# Analysis — <rid>
- Library/version: <e.g. @antv/g6 5.x>   Renderer: <Canvas|SVG|WebGL>   Framework: <React/Vue/...>
- Host: <standalone | qiankun micro-frontend>   Data fixture: <100 / 1k / 5k / 10k nodes/edges>
- Environment: <browser, OS, viewport/DPR, hardware acceleration on/off, GPU string>
- Scenario measured: <pan / zoom / hover / drag / filter / initial load>
- Baseline metrics: FPS avg __, p95 frame __ ms, long frames >33ms __%, layout __ ms, heap __ MB
- Suspected dominant layer: <script | layout | style | paint/composite | GPU | GC | leak>
- Evidence: <trace/metrics/screenshot paths>

## Findings (ranked by expected impact × confidence)
| # | Symptom | Suspected cause | Evidence / check | Proposed fix (one lever) | Risk | Expected effect | Status |
|---|---------|-----------------|------------------|--------------------------|------|-----------------|--------|
| 1 | ... | ... | ... | ... | ... | ... | open/fixed/reverted |
```

Rank findings by expected impact and confidence; do not mix many unrelated changes in one attempt.
For each finding name the single lever, the guard metric that must not regress, and how it will be
verified on the same fixture.

## Downstream + Playwright MCP measurement

**Channel priority:** use the **`agent-browser` skill first** for browser inspection, sampling,
screenshots and console/network checks; **Playwright MCP is the automatic fallback default** —
switch immediately, with no explicit user request needed, when the user explicitly asks for it or
`agent-browser` is unavailable/fails/cannot complete the action (including upload, dialogs, dynamic
panels, downloads, headed login/SSO/MFA, MCP-only console/network inspection; record the reason in
`analysis-<rid>.md`). Detect ANY Playwright MCP browser tool in the LLM tool list under
`mcp__playwright__*` OR plugin-namespaced variants such as `mcp__plugin_playwright_playwright__*`.
All disk-evidence and privacy rules apply equally to both channels.

`peaks-canvas` is normally used in a **downstream project** that installed peaks-loop, not inside
the peaks-loop repository itself. The monitoring runtime and its npm dependencies belong to that
downstream app; the skill only writes plans, specs, evidence and feedback under the downstream
`<project>/.peaks/_runtime/<sessionId>/canvas/...`.

**Channel choice for sampling and evidence (agent-browser first, MCP fallback vs CLI).** Use the
`agent-browser` skill for a single-page snapshot/screenshot, an in-page sampler reading, or a
first-time check; use Playwright MCP as the automatic fallback on the conditions above. Use the
optional user-consented official `@playwright/cli`
(Apache-2.0, `microsoft/playwright-cli`, currently 0.1.27, binary `playwright-cli`) for repeated
benchmark runs (>=2), multi-page flows (>~3 pages or >~10 steps), or when snapshots/tool schemas
consume high context (measure with `peaks code context-audit`): write artifacts to disk with
`--filename` (e.g. `eval --filename`, `screenshot --filename --full-page --hires`,
`snapshot --filename`), use an isolated `-s=<name>` session, default headless, and close with
`close` / `close-all` / `kill-all`; control `set-color-scheme` / `set-reduced-motion` for repeatable
comparisons. Never auto-install the CLI or auto-run `playwright-cli install --skills`, and add no
peaks CLI verb or runtime dependency. The CLI does not judge correctness — acceptance stays in the
canvas spec and QA report. Record the chosen channel and reason in `analysis-<rid>.md`. Clean stale
snapshots under the runtime evidence dir, retaining the latest N per task (default N = 5); never
persist auth/state files, cookies, localStorage or secrets, and redact screenshots before retention.

Use the `agent-browser` skill first as the dev-time sensor and screenshot tool for the running
downstream app; when it cannot complete the step or the user explicitly requests Playwright MCP,
switch immediately to the Playwright MCP tools — automatic fallback, no explicit request needed
(record why; no Playwright dependency is added to the app for MCP):

1. Open the app URL/page (or the local dev server) with the chosen browser channel and wait for it
   to render.
2. Evaluate an in-page sampler: record rAF `now - last` deltas for a fixed window and return
   `{ avgFps, p95FrameMs, longFrames, frames, dpr, viewport, webglRenderer }`; also read
   `PerformanceObserver` long tasks if present, `performance.memory` where available, and
   `WEBGL_debug_renderer_info`/context support. Trigger interactions through the channel's
   click/hover/drag actions or a scripted loop; keep the data fixture and scenario identical
   before and after.
3. Capture a screenshot (fixed viewport/theme, paused animation/fixed camera) with agent-browser
   or the Playwright MCP fallback (`browser_take_screenshot`) and a snapshot/DOM check as
   appropriate; save the JSON and images under the downstream evidence folder.
4. When Chrome DevTools MCP or a CDP-capable browser session is available, capture the
   Performance trace / metrics per methodology §5.1–5.2 for root cause. With Playwright MCP only,
   bisect layers via `browser_evaluate` (toggle particles/bloom/edges/labels/animation/layout
   rerun/DPR) and compare the same sampler output; note in the analysis that trace-level GPU/GC
   detail was unavailable rather than guessing.
5. Monitoring plan (`monitor-<rid>.md`) still describes runtime code the downstream app ships
   (chosen FPS package as devDependency or dependency, thresholds, degrade ladder). Playwright MCP
   is the dev-time observer; the in-app monitor is what perceives live users' frames in
   staging/production.

## Diagnosis sequence (when the cause is unknown)

1. Reproduce with a fixed fixture and scenario; record environment and hardware acceleration.
2. Split the frame with DevTools Performance / CDP (methodology §5.1–5.2): Scripting vs
   Style/Layout vs Paint/Composite vs GPU vs GC/long tasks.
3. Bisect one layer at a time (animation/auto-orbit, particles/bloom/filters, edges, labels,
   clustering, layout recomputation, tooltip, hit-testing, DPR). If disabling a layer fixes FPS,
   the cause is there — prove it with the trace/metrics.
4. Check per-frame work and leaks: layout/force rerun every frame, data re-binding, React state in
   rAF/hover loops, duplicated rAF/timers/listeners/observers, WebGL contexts, detached DOM.
   A visual that gets slower after every edit is usually leaked work.
5. Check environment facts: WebGL software renderer (`WEBGL_debug_renderer_info`), grow limits,
   CPU throttling, huge DOM, host page competing with tables/forms.
6. Write the ranked findings; the person (or acceptance if already agreed) picks the order; then
   change one lever through the normal flow (`peaks-rd` for source, `peaks-qa` for verification).

## Library-specific optimisation levers (starting points)

- **G6 v5:** `draw()` instead of `render()` when layout is unchanged; never re-layout on hover;
  `enableWorker: true` for built-in layouts (not tree layouts); `@antv/layout-wasm` or
  `@antv/layout-gpu` for large layouts; `preventOverlap` and spacing; `optimize-viewport-transform`;
  hide/limit labels at low zoom; `collapse-expand`/combos/filtering; only needed behaviors/plugins;
  tree-shake imports; `graph.destroy()` in micro-frontend unmount. See `library-g6.md`.
- **Cytoscape.js:** `cy.batch()` for mutations; `layout: { name: 'preset' }` for deterministic
  screenshots; avoid re-running layout; `min-zoomed-font-size`, `hideEdgesOnViewport`, pixelRatio
  caps; move to Sigma.js beyond ~10k nodes. See `library-cytoscape.md`.
- **3d-force-graph:** `pauseAnimation()` when idle; set `cooldownTicks`/`cooldownTime` or
  `warmupTicks`; lower `nodeResolution`/`linkResolution`; avoid cylinders when `linkWidth` is 0;
  cap DPR; limit particles/bloom/antialias; check software WebGL; provide 2D fallback. See
  `library-3d-force-graph.md`.
- **Generic Canvas/SVG:** cap DPR, reduce redraw frequency, hide labels at low zoom, cull offscreen,
  batch DOM writes, worker for heavy layout, lower effect quality; with no GPU prefer Canvas 2D over
  WebGL for large graphs.

## Measurement tool choice (details in visualization-libraries.md §8)

- Quick dev overlay or host-loop meter: `lite-fps-meter` (zero-dep, auto refresh-rate, `getStats()`)
  or `stats.js` (classic, minimal, last release 2022).
- WebGL/Three/3d-force-graph: `stats-gl` (GPU/CPU/FPS timing, `StatsProfiler`) plus a rAF sampler.
- Automatic degradation: `@wesbos/fps-meter` low-FPS callback (turn off expensive effects).
- Broader app diagnosis: `monitor-api` (FPS, heap, long tasks, Web Vitals, React renders, network).
- Root-cause evidence: Chrome DevTools Performance and CDP `Tracing`/`Performance.getMetrics`;
  never rely on FPS alone to say *where* the cost is.

## Feedback log (feedback-<rid>.md)

Append one entry per attempt (keep it concise, no secrets/PII):

```markdown
## <date> — <short title>
- Library/version/renderer: ...   Fixture/scenario: ...
- Symptom & diagnosis: ...           Evidence: <paths>
- Lever changed (files): ...         Status: kept | reverted | needs-person
- Before: FPS __ / p95 __ ms / long __% / layout __ ms / heap __ MB / overlap __
- After:  FPS __ / p95 __ ms / long __% / layout __ ms / heap __ MB / overlap __
- Guard checks: data ✓/✗  states ✓/✗  a11y ✓/✗  qiankun cleanup ✓/✗  regression ✓/✗
- Lesson / next time: ...
```

Rules:

- One lever per attempt; if it makes the target better but breaches a guard (FPS, data accuracy,
  a11y, cleanup), revert and record why.
- Reuse the same fixture/scenario/environment for before and after; note when the environment
  changed so numbers are not compared across environments silently.
- Before starting a new optimisation round, read the existing `analysis-<rid>.md` and recent
  `feedback-<rid>.md` entries so the same dead end is not repeated.
- Feedback is a local runtime record; only sediment a reusable lesson into project memory when the
  person asks (use the project memory flow), never auto-write secrets or raw customer data.

## Acceptance for an optimisation round

- [ ] Baseline and after metrics on the same fixture; analysis lists ranked findings with evidence.
- [ ] Each kept change names one lever and shows before/after target + guard metrics.
- [ ] Visual/state/a11y/data checks still pass; no overlap/label regression; no new leak or
      qiankun unmount issue; screenshots and trace stored in evidence.
- [ ] `analysis-<rid>.md` statuses and `feedback-<rid>.md` entries updated; person receives a plain
      summary and the keep/revert choice for any remaining trade-off.
