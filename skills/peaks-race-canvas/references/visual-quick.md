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
  `agent-browser` skill first (Playwright MCP is the automatic fallback default — switch
  immediately, no explicit request needed, when `agent-browser` is unavailable/fails/cannot
  complete the action), run one sampler against the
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

## Pixel-level checks — capability matrix and recipe

`agent-browser` is an evidence and in-page measurement channel, not a golden-image assertion
runner. Split the job by need:

| Need | Channel / tool | What it gives | Limit |
| --- | --- | --- | --- |
| Single-page screenshot, in-page sampler (FPS, DPR, layout boxes, computed style, untainted Canvas 2D `getImageData`, WebGL `readPixels`), console/network, DOM/SVG snapshot | `agent-browser` first | Fast CDP evidence and `eval`; no project dependency | No built-in golden-image diff, threshold, mask or CI gate. WebGL `readPixels` needs `preserveDrawingBuffer` or a same-frame read; cross-origin canvas can be tainted; headless SwiftShader differs from headed GPU |
| One-off before/after pixel comparison report | `agent-browser` screenshots + a Node script with `pixelmatch`/`pngjs` (project devDependencies, user-approved; no peaks runtime dependency) | Diff image, mismatch count/ratio, chosen threshold and masks | Only as stable as the deterministic protocol above; a Canvas/WebGL diff is a hint, not proof |
| Stable repeated visual regression / CI gate | Project's `@playwright/test` `expect(page).toHaveScreenshot(...)` with masks/tolerance and failure traces/screenshots | Assertions, baseline management, repeatable artifacts for CI | Keep baselines/artifacts in the project test output; never loosen thresholds or assertions to go green; pin the browser/font environment |
| Repeated agent-driven visual/perf benchmarks (>=2), multi-page or high-context flows | Optional user-consented `@playwright/cli` (`--filename`, `-s=<name>`) or the project `@playwright/test` suite | Disk snapshots/results and isolated sessions | Not auto-installed; does not judge correctness; never run `playwright-cli install --skills` automatically |
| Trace-level FPS cause (Scripting/Layout/Paint/Composite/GPU/GC) | Chrome DevTools MCP or a CDP Performance trace (Playwright CDP session) | Timeline, metrics and trace JSON beside the screenshot | CDP is Chromium-only; headed/GPU behaviour differs from headless; the `eval` FPS sampler alone cannot name the dominant layer |

**`agent-browser` gaps fall back automatically.** When `agent-browser` cannot complete the action
(file upload, native dialogs, dynamic panel or AI dialog multi-step interaction, downloads, headed
login/CAPTCHA/SSO/MFA handoff, or MCP-only console/network inspection), switch immediately to
Playwright MCP — no explicit user request is needed. Detect any Playwright MCP browser tool in the
LLM tool list under `mcp__playwright__*` OR plugin-namespaced variants such as
`mcp__plugin_playwright_playwright__*`; never require one exact prefix. Only when no such tool
exists, surface `claude mcp add playwright -- npx @playwright/mcp@latest` and mark the visual
check blocked. A real service/build blocker (for example an endpoint returning 102 unavailable)
stays a named blocker; the browser fallback does not hide it.

### Minimal pixel-diff recipe (`agent-browser` screenshots → `pixelmatch`)

1. Fix the fixture, viewport, DPR, theme and browser version; apply the deterministic screenshot
   protocol above and keep `before.png` / `after.png` in the evidence directory.
2. Compare with a project-approved devDependency script (peaks adds no runtime dependency);
   fail only when the mismatch ratio exceeds the agreed threshold:

```js
// pixel-diff.mjs — run from the downstream project (devDependencies: pixelmatch, pngjs)
import { readFileSync, writeFileSync } from 'node:fs';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';

const [beforePath, afterPath, diffPath] = process.argv.slice(2);
const before = PNG.sync.read(readFileSync(beforePath));
const after = PNG.sync.read(readFileSync(afterPath));
if (before.width !== after.width || before.height !== after.height) {
  throw new Error(`size mismatch: ${before.width}x${before.height} vs ${after.width}x${after.height}`);
}
const diff = new PNG({ width: before.width, height: before.height });
const mismatched = pixelmatch(before.data, after.data, diff.data, before.width, before.height, {
  threshold: 0.1,
  includeAA: false
});
writeFileSync(diffPath, PNG.sync.write(diff));
const ratio = mismatched / (before.width * before.height);
console.log(JSON.stringify({ mismatched, total: before.width * before.height, ratio }));
if (ratio > 0.005) process.exit(1); // example threshold: 0.5%; the team agrees the value and masks
```

- Apply masks or crops for intentional dynamic regions (animations, timestamps, random ids, live
  data) before comparing; never compare moving camera frames.
- Record the threshold, masks, browser/OS/DPR, before/after screenshots and diff path in the
  report. On Canvas/WebGL pair the pixel diff with a data-sample check, DOM/SVG or table/text
  alternative and the performance reading; a pixel diff alone never justifies "pixel-perfect".

### Playwright test form (durable regression)

- For a stable repeated flow in CI, use the project's `@playwright/test`:
  `await expect(page).toHaveScreenshot('visual-name.png', { maxDiffPixelRatio: 0.005, mask: [locator] })`.
  `toHaveScreenshot` manages baselines and writes actual/diff images on failure; keep those
  artifacts in the project's test output, and never loosen assertions, masks or thresholds to make
  a failing run green.
- `@playwright/test` is owned by the downstream project, not added to peaks-loop runtime
  dependencies; install/consent follows the project's own test tooling policy.

## Micro-frontend (qiankun) quick check

- Mount → unmount → remount leaves no rAF, timer, listener, ResizeObserver or WebGL context behind.
- Size from the container and survive host resize; styles do not leak into host or neighbouring
  tables/forms; z-index/popovers stay above only what they need; host stays responsive.
- No second heavy chart engine added by this tweak.

## Report template

- What changed (one lever + files), before/after screenshots and readings, data sample check,
  states checked, accessibility/reduced-motion check, micro-frontend cleanup check, anything
  escalated or left open. Never call it passed without the evidence; do not commit unless asked.
