# Visual quick checks (race lane)

Compact checks for a single-visualization tweak. If any item needs a design decision or a risky
change, stop and hand off to `peaks-canvas` (full visualization lane) or `peaks-code`.

## Before editing

- Identify the one visual, its renderer (SVG / Canvas 2D / WebGL), its data mapping and fixture,
  the framework, and whether it lives in a qiankun or similar micro-frontend sub-app.
- Read local `design/` tokens read-only and existing tests/preview; note the baseline screenshot
  viewport/theme/DPR and whether the visual animates.
- Snapshot before: screenshot or clear description, data sample, console errors, and a quick FPS
  reading if it animates or drags/zooms.

## Decide fast: is this still a fast-lane tweak?

| Request touches | Verdict |
|---|---|
| label placement, colour/style token, tooltip, small handler, one layout/force parameter, one state style, bounded data mapping inside one component | fast lane |
| new data field/API/aggregation/metric, renderer switch, new dependency, shared tokens/component, multiple visuals/files, large-data perf or 3D rebuild, export/public sharing | escalate to `peaks-canvas` (or `peaks-code` for feature work; `peaks-design` for page style) |

## Renderer quick rules

- SVG: small/static (~≤1,000 primitives starting heuristic) — easy DOM/CSS/SVG effects, events,
  accessibility and visual diff; can be slow under heavy updates.
- Canvas 2D: larger or frequently redrawn visuals; works better without a discrete GPU; needs
  own hit-testing and a text/table alternative.
- WebGL/WebGPU: true 3D or very large scenes; check hardware acceleration; no discrete GPU or
  software rendering may drop frames badly — prefer the existing 2D fallback and verify.
- Primitive count ≠ data points (one path can carry many points). Measure your fixture; do not
  apply stale thresholds blindly.

## Performance quick check

- For animated, drag/zoom or hover-lag work, sample a few seconds: average FPS, p95 frame time,
  long frames (>33 ms / >100 ms). Use `stats.js` / `stats-gl` if already present or a small rAF
  sampler (`now - last` deltas; record the values and fixture). In a downstream project, use the
  `agent-browser` skill first (fall back to Playwright MCP only when the user explicitly requests
  it or `agent-browser` is unavailable/cannot complete the action), run one sampler against the
  running app and save the returned JSON + screenshot under the downstream
  `.peaks/_runtime/<sessionId>/canvas/evidence/<rid>/` (no Playwright dependency added for MCP).
  For repeated runs (>=2), multi-page checks (>~3 pages or >~10 steps), or high context from
  snapshots/tool schemas (`peaks code context-audit`), use the optional user-consented official
  `@playwright/cli` (`playwright-cli`): disk outputs via `--filename` (`eval --filename`,
  `screenshot --filename --full-page --hires`), isolated `-s=<name>` session, default headless,
  `set-color-scheme` / `set-reduced-motion` for repeatability, close with `close` / `close-all`;
  clean stale snapshots (retain latest N per task, default N = 5), never persist auth/state files,
  cookies, localStorage or secrets, redact screenshots. Never auto-install the CLI or run
  `playwright-cli install --skills`; the CLI does not judge correctness — acceptance stays in the
  canvas spec/QA report. Record the chosen channel and reason in the report. First-time
  login/CAPTCHA/SSO handoff stays MCP headed with user confirmation.
  No animation/heavy interaction and not a performance task → skip; a change that drops the
  reading below the agreed budget reverts.
- Graph layout work: note whether layout runs every frame or once; use a seeded/precomputed layout
  for repeatable screenshot and measure layout ms when changing force/layout parameters.
- Clean up: cancel rAF, timers, listeners and observers on unmount; dispose WebGL contexts.

## When FPS drops: locate before tuning

- Fix the scenario/fixture; use DevTools Performance trace for one drag/pan to read Scripting vs
  Style/Layout vs Paint/Composite vs GPU time; check whether WebGL fell back to a software renderer
  on this machine with no discrete GPU.
- Bisect by toggling one layer at a time: animation, bloom/filters/shadows, edges, labels,
  clustering, layout re-computation, tooltip, hit-testing, DPR scaling.
- Check per-frame work and leaks: layout/force re-run every frame, data re-binding, React state in
  a rAF/hover loop, duplicated rAF/timers/listeners/observers/contexts after repeated edits.
- Fix in order: lower update frequency → cache/precompute layout → reduce marks → cap DPR → remove
  heavy effects → switch substrate → replace library. Re-measure the same fixture and record
  before/after; a change that drops FPS below budget reverts.

## Visual and accessibility checks

- Labels: no collision/clipping; long Chinese/English truncated with readable title/tooltip; label
  density bounded; hover/focus reveals hidden detail.
- Colour: semantic, not decorative; colour not the only encoding; contrast; dark and light theme.
- Graph focus: zoom/pan/selection/hover state obvious; tooltip does not block interaction; edges
  and nodes readable at default zoom; clustering/filter still understandable.
- States touched: empty, loading, error, no data/filtered out, truncated/partial; error shows a
  message instead of a blank box.
- Keyboard/readers: core action reachable; accessible table or text summary exists for a chart or
  graph; reduced motion respected for animations.

## Deterministic screenshot protocol

1. Fixed fixture (no live data, no random ids); fixed viewport, DPR and theme.
2. Pause animation, stop auto-orbit/autoplay, freeze camera and pan/zoom; seed or precompute layout.
3. Wait for fonts/layout idle, then capture before and after with the same settings.
4. Canvas/WebGL pixel diff is a hint only: pair it with data-sample check, DOM/SVG snapshot when
   available and the table/text alternative. Compare moving camera frames to nothing.

## Micro-frontend (qiankun) quick check

- Mount → unmount → remount leaves no rAF, timer, listener, ResizeObserver or WebGL context behind.
- Size from the container and survive host resize; styles do not leak into host or neighbouring
  tables/forms; z-index/popovers stay above only what they need; host stays responsive.
- No second heavy chart engine added by this tweak.

## Report template

- What changed (one lever + files), before/after screenshots and readings, data sample check,
  states checked, accessibility/reduced-motion check, micro-frontend cleanup check, anything
  escalated or left open. Never call it passed without the evidence; do not commit unless asked.
