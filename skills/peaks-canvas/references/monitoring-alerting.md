# Visualization monitoring and early-warning (five FPS tools)

Use this reference when a visualization should not only be measured once for acceptance, but also
watched while it runs: dev overlay, canary/staging monitoring, runtime degradation, and an
early-warning signal before users report lag. The five npm packages below are **all supported as
monitoring/warning tools**, each in its own lane. None of them replaces the CDP/DevTools
Performance root-cause recipe (methodology §5.1–5.2).

Checked npm metadata 2026-12-17; all MIT. No package is installed automatically; any production
dependency or telemetry endpoint needs the person's explicit yes and a privacy review.

## Install and invocation model

All five are browser/runtime libraries imported into the app bundle. None exposes a CLI binary
(`npm view <pkg> bin` is empty for all five), so **`npx` does not apply to normal use** — install
through the project's package manager after an explicit yes, and keep the lockfile updated:

- **dev/local only** (`lite-fps-meter`, `stats.js`, `stats-gl` overlays; dev-only diagnostics):
  add as `devDependencies`; lazy/dynamic import behind a development flag so they are not bundled
  or enabled in production; remove overlays on unmount.
- **shipped to staging/canary/production** (`@wesbos/fps-meter` low-FPS degrade, `monitor-api`
  app-level signals, or any meter intentionally kept in a canary build): add as normal
  `dependencies`; record licence, bundle-size and privacy notes; keep collection local by default.
- **CI/evidence default:** a tiny zero-dependency `requestAnimationFrame` sampler plus CDP/DevTools
  trace needs no new package; choose a package when its features earn the dependency.
- `npx` is only for real CLI/one-off tools (for example an external skill runner after explicit
  consent); never use `npx` to load these runtime modules into a page. The monitoring SDK/CLI idea
  is a separate product decision — until then, the skill writes the plan (`monitor-<rid>.md`) and
  guides the RD/QA flow to add the chosen dependency.

## Downstream usage (not the peaks-loop repo)

- The packages and monitor code belong to the **downstream project** that installed peaks-loop
  and invokes `peaks-canvas`; never add them to the peaks-loop repository itself as part of a
  downstream task. Install with that project's package manager (lockfile updated, explicit yes).
- In a downstream session, use the `agent-browser` skill first (Playwright MCP is the automatic
  fallback default — switch immediately, no explicit request needed, when the user explicitly asks
  for it or `agent-browser` is unavailable/fails/cannot complete the action) to observe the
  running app directly: navigate → evaluate an in-page sampler (rAF /
  PerformanceObserver / heap / WebGL renderer info / layer toggles) → screenshot; save the JSON and screenshots under
  `<project>/.peaks/_runtime/<sessionId>/canvas/evidence/<rid>/`. Use the primary browser skill
  for a single-page sample or screenshot; switch immediately to Playwright MCP when
  agent-browser is unavailable/fails/cannot complete the action (including upload, dialogs,
  dynamic panels, downloads, headed login/SSO/MFA handoff with explicit user confirmation,
  MCP-only console/network inspection). Use the
  optional user-consented official `@playwright/cli` (`playwright-cli`) for repeated benchmark
  runs (>=2), multi-page flows (>~3 pages or >~10 steps), or high context from snapshots/tool
  schemas (measure with `peaks code context-audit`): write artifacts to disk with `--filename`
  (`eval --filename`, `screenshot --filename --full-page --hires`, `snapshot --filename`), use an
  isolated `-s=<name>` session, default headless, control `set-color-scheme` /
  `set-reduced-motion`, and close with `close` / `close-all` / `kill-all`. Never auto-install the
  CLI or run `playwright-cli install --skills`; no peaks CLI verb or runtime dependency. The CLI
  does not judge correctness — thresholds and acceptance stay in `monitor-<rid>.md` / the canvas
  spec. Record the chosen channel and reason in `analysis-<rid>.md`; never persist auth/state
  files, cookies, localStorage or secrets, and redact screenshots. Clean stale snapshots under the
  runtime evidence dir, retaining the latest N per task (default N = 5). Use Chrome DevTools MCP
  or CDP when available for trace-level diagnosis.
- The in-app monitor (one of the five packages or the zero-dep sampler) is still what watches
  real frames in staging/canary/production; browser verification (agent-browser first,
  Playwright MCP automatic fallback) is a dev-time observer, not a production sensor. `monitor-<rid>.md` and `spec-<rid>.md` live in the downstream project's
  runtime workspace.
- Any future CLI/SDK for monitoring or interception must target downstream projects (their URL,
  dev server, CI, or app dependency), shipped either with peaks-loop or as an explicit companion
  package. A pure CLI cannot perceive production browser frames without a runtime SDK/agent in
  the downstream app.

## Tool roles

| Package | Monitoring role | How to wire it | Strengths | Limits |
|---|---|---|---|---|
| `lite-fps-meter` | **default dev/staging meter + periodic sampler** | `new FPSMeter({ target, targetFps, loop:true|false, graph:true, smoothing })`; self rAF or host-driven `tick(now)`; poll `getStats()` on an interval; `pause()`/`resume()`/`reset()`/`destroy()` | zero-dep, auto refresh-rate 30–240Hz, frame-time graph, compact mode, visibility pause, low observer cost (~10Hz graph) | no GPU timing; overlay DOM should be removed/disabled in production |
| `stats.js` | **minimal local sanity panel** (dev only) | `const s = new Stats(); s.showPanel(0|1|2); document.body.appendChild(s.dom)`; `s.begin(); /* frame work */ s.end();` | tiny, familiar, works anywhere | old (0.17.0, last publish 2022-06), no GPU timing, no structured stats/getter — do not depend on it for automated alerting |
| `stats-gl` | **WebGL / Three.js / 3d-force-graph GPU+CPU+FPS monitor** | `stats.init(renderer)` for Three `WebGLRenderer`/`WebGPURenderer` or `begin()/end()` around rAF; `StatsProfiler` in Worker/OffscreenCanvas posts `{fps,cpu,gpu,gpuCompute}` | FPS + CPU + GPU timing, refresh-rate detection, `StatsProfiler`, drei `<StatsGl />` | GPU timing needs `EXT_disjoint_timer_query_webgl2` / WebGPU timestamp-query (Safari flag); heavier; not for DOM/SVG |
| `@wesbos/fps-meter` | **runtime early-warning + automatic degradation trigger** | `const m = new FPSMeter(totalFrames); m.start(); m.setLowFPSCallback(fps => { /* emit warning; enable degrade level */ })`; poll `getAverageFPS()` | tiny, simple average FPS + low-FPS callback — perfect for a circuit breaker (turn off particles/bloom/auto-orbit) | low-FPS threshold is its built-in rule (~45); no graph/GPU/structured detail; little activity (1.0.1, 2025-04) |
| `monitor-api` | **app-level monitoring & early-warning hub** | `const mon = createMonitor({ collectors, sampleRate, maxHistory, env }); mon.start(); mon.performance.fps.subscribe(...); mon.performance.snapshot.subscribe(...); mon.stop(); mon.destroy()` | signal-based FPS + history, JS heap, long tasks, Web Vitals (CLS/FCP/INP/LCP/TTFB), network, React renders, events, optional errors/resources; SSR-safe; tree-shakeable | depends on ssignal + web-vitals; no GPU timing; network/error collectors raise privacy duties — default to local collection, never upload without consent |

### Recommended layering (use each where it fits; not all five in one build)

1. **Development / local diagnostic:** `lite-fps-meter` overlay (default) or `stats.js`; for WebGL
   scenes add `stats-gl` (or drei `<StatsGl />`) for GPU timing.
2. **Canary / staging runtime guard:** `@wesbos/fps-meter` low-FPS callback (or your own rAF
   budget check) feeds the degrade ladder below and emits a local warning event.
3. **App-level early warning / feedback dashboard:** `monitor-api` subscriptions (FPS trend, heap,
   long tasks, Web Vitals, React renders); collect locally, expose in a dev/canary panel.
4. **Root-cause follow-up:** when a warning fires, capture the CDP/DevTools Performance trace and
   layer bisect from methodology §5.1–5.2; write `analysis-<rid>.md` and `feedback-<rid>.md`.

## Threshold and alert rules (candidate defaults — confirm per project)

| Signal | Warning (W) | Critical (C) | Notes |
|---|---|---|---|
| FPS average (rolling ~3 s) | < 50 at 60Hz target (or < 80% of detected refresh rate) | < 30 at 60Hz | scale with refresh rate; ignore first-load/layout warm-up window |
| p95 frame time | > 33 ms | > 50 ms | record avg and long-frame share |
| Long frames > 100 ms | ≥ 1 during interaction | ≥ 3 in 5 s | include scenario (pan/zoom/hover/filter) |
| Long tasks (main thread) | > 50 ms task observed | > 200 ms or repeated | `monitor-api` or PerformanceObserver; check layout/script |
| WebGL GPU time (`stats-gl`) | sustained GPU time above half frame budget | GPU time near/over frame budget | only when timer query available; otherwise note unavailable |
| JS heap | growth > 20% over 60 s or sustained > 80% used | continuing growth after interaction | use `performance.memory`/monitor-api; confirm with DevTools Memory |
| Layout time (layout change) | > 100 ms once | > 500 ms or repeated per interaction | measure with `performance.now()` around layout or trace |
| React renders beside visual | unexpected re-renders per hover/pan | re-render loop tied to rAF | React Profiler / monitor-api React collector |

Rules: use windows and hysteresis (breach 2–3 samples before firing, clear after stable recovery),
dedupe alerts with a cooldown, tag every event with environment/library/version/renderer/fixture
or node-edge count, and keep thresholds in a config (not scattered magic numbers). Treat these as
defaults to confirm with the person, not universal constants.

## Degrade ladder (early-warning → action)

When a warning/critical persists, step down one level at a time and record the change:

- **L0 full:** all effects (particles/bloom/shadows/filters/auto-orbit/labels/animations).
- **L1 trim effects:** disable particles, bloom, shadows, expensive CSS/SVG filters, auto-orbit;
  lower transition duration; keep layout/data.
- **L2 cap render cost:** cap DPR (e.g. 1), reduce label density, simplify edges, pause hidden-tab
  animation; move heavy layout to worker/WASM; reduce animation FPS if applicable.
- **L3 simplify data/view:** cluster/filter/LOD/collapse, precompute or reuse positions, limit
  rendered nodes/edges; switch WebGL/3D → Canvas 2D (or `3d-force-graph` → `force-graph` /
  `cytoscape.js`) when no hardware acceleration.
- **L4 static fallback:** freeze layout/animation or show the accessible table/list with an
  explicit notice; never silently lose data.
Recovery needs stable readings for the window (hysteresis) before stepping back up; a kept/reverted
record goes into `feedback-<rid>.md`.

## Monitoring plan artifact (`canvas/monitor-<rid>.md`)

Write this during spec/implementation when monitoring is in scope:

```markdown
# Monitor plan — <rid>
- Environments: dev <tool>, staging/canary <tool>, production <tool or none>
- Library/version/renderer; hardware/no-GPU path; fixture or live-data volume
- What is measured: FPS avg/p95, long frames, long tasks, heap, GPU time, layout ms, Web Vitals, React renders
- Thresholds & windows: W/C per signal, cooldown, hysteresis (as confirmed)
- Alert outputs: console warning, in-app dev panel, local event buffer, report artifact; external endpoint: none unless approved
- Degrade ladder: L1..L4 exact switches; owner; recovery rule
- Privacy: fields excluded (PII/URLs/tokens), sample rate, retention, local-only default
- Verification: how each alert path was triggered in a test (synthetic frame delay / large fixture)
```

## Minimal integration patterns

```js
// lite-fps-meter: periodic read (own rAF or host loop)
import { FPSMeter } from 'lite-fps-meter';
const meter = new FPSMeter({ target, targetFps: 60, graph: false });
const timer = setInterval(() => {
  const s = meter.getStats();          // plain object snapshot
  warnIfBelowBudget(s);                // your thresholds
}, 1000);
// cleanup: clearInterval(timer); meter.destroy();

// WebGL / Three.js: stats-gl
import Stats from 'stats-gl';
const stats = new Stats();
stats.init(renderer);                  // auto-patches renderer; call stats.update() in loop
// cleanup: remove DOM; dispose with renderer on unmount

// @wesbos/fps-meter: low-FPS circuit breaker
import FPSMeter from '@wesbos/fps-meter';
const guard = new FPSMeter();
guard.setLowFPSCallback((fps) => { setDegradeLevel(1); emitLocalWarning({ fps }); });
guard.start();

// monitor-api: app-level subscriptions
import { createMonitor } from 'monitor-api';
const mon = createMonitor({ collectors: ['performance', 'react'], sampleRate: 0.5, maxHistory: 120, env: 'staging' });
mon.start();
const off = mon.performance.fps.subscribe((fps) => record(fps));
const offSnap = mon.performance.snapshot.subscribe((snap) => updatePanel(snap));
// cleanup: off(); offSnap(); mon.stop(); mon.destroy();
```

`stats.js` stays a visual dev panel: append `stats.dom`, call `stats.begin()/end()` around the
render loop, and remove it on unmount; use `lite-fps-meter`/`monitor-api` when you need numbers in
code.

## Integration and privacy rules

- Choose one primary meter per environment; do not ship all five in production. Mark dev-only
  meters/overlays and remove them from production builds unless explicitly enabled for canary.
- Cleanup every monitor on unmount (`destroy()`/`stop()`, clear intervals, remove DOM) — especially
  in qiankun sub-apps; verify mount → unmount → remount leaves no timers/listeners/rAF/overlay.
- Never send monitoring data, URLs, tokens, customer identifiers or screenshots to any external
  service without explicit consent. Default to local collection + local report; redact before logs.
- No alert storms: cooldown, dedupe, one event per breach window; include actionable context
  (library/version/renderer/nodes/edges/scenario) and keep the last trace/screenshot path.
- A monitoring warning is evidence, not a verdict: follow with analysis (`analysis-<rid>.md`) and
  keep/revert feedback; never auto-degrade silently without a visible notice when the user would
  notice the visual change.

## Acceptance

- [ ] `monitor-<rid>.md` names the tool per environment, thresholds/windows, outputs, degrade
      ladder, privacy and verification.
- [ ] Synthetic test triggers each alert (e.g. deliberate frame delay or large fixture) and confirms
      warn/critical, dedupe, degrade step and recovery.
- [ ] No external upload, no PII, no dev overlay in production; cleanup verified in the host and
      micro-frontend unmount/remount.
- [ ] A warning produces a trace/analysis artifact and a feedback entry with before/after metrics.
