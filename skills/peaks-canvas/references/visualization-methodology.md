# Visualization methodology — from data to an accepted visual

Use this reference in `peaks-canvas` before writing `spec-<rid>.md` and when checking evidence.
It covers data charts/dashboards and knowledge-graph / ontology / Wiki views first; the 3D and
animation branch shares the same skeleton.

## 0. Start from the reader's decision

A visualization exists to answer a question for a reader: what decision, what comparison, what
finding, what connection to explore. Write that sentence before choosing a chart or graph type.
If no decision depends on the picture, stop — it is decoration, not a deliverable.

- **Primary deliverable triage:** page style / design system → `peaks-design`; the visual itself
  → `peaks-canvas`; ordinary feature with a small incidental chart → `peaks-code`.
- Name the audience and the reading context (desktop/mobile, light/dark, screen reader, exported
  image), and the one question the view must answer.

## 1. Pick the visual from the data relationship

| Data relationship / task | Good default | Avoid |
|---|---|---|
| Change over time | line, area (single/few series) | pie, 3D pie, too many lines |
| Compare categories | bar / horizontal bar, dot plot | truncated bar baseline |
| Distribution | histogram, box/violin, strip | pie for distribution |
| Part-to-whole | stacked bar, treemap, careful pie (few slices) | many-slice pie, 3D pie |
| Correlation | scatter, heatmap | dual misleading axes |
| Flow / conversion | funnel, sankey, steps with counts | funnel without denominators |
| Ranking | sorted bar, table | unsorted bars |
| Connection / ontology / Wiki | node-link graph, adjacency/hierarchy view, table fallback | graph without focus/filter |

- **Graph views (primary branch):** choose the layout by the task — force-directed for discovery,
  hierarchical/tree for ontology trees, layered/DAG for flow, geographic for maps. State the node
  and link encodings (size, colour, shape, edge width/direction) and what is hidden at rest.
- A table or list is a legitimate view and is the required accessible fallback for a graph.
- Do not add 3D just to look advanced; 3D must add a real spatial question (or be optional).

## 2. Data contract before pixels

Write the data sample/contract into the spec (and use it as a fixed fixture in tests):

- fields and types; grain and aggregation; time range/timezone; units and number format;
- metric definitions (for example a return subtracts from a total; which timestamp counts);
- null, missing, empty, duplicate, late and out-of-order data; conflict resolution;
- sorting/truncation (top-N, "other" bucket) and whether totals reconcile;
- privacy: PII or customer data masked; synthetic/redacted fixtures only in screenshots;
- provenance: where the number comes from and who owns the definition.
If two readers could compute a different number from the same data, the contract is not done.

## 3. Honest encoding and readable layout

- **Axes and scales:** bar charts start at zero; line charts may not, but say so; no truncated
  misleading axes; tick count readable; dual axes only with a stated reason; log scale labelled.
- **Colour:** one semantic per colour (not decoration); categorical palettes distinguishable for
  common colour-vision deficiency; sequential/diverging scales match the data direction; never
  rely on colour alone (add shape/label/pattern/position); check contrast; dark and light themes.
- **Labels and overlap:** label only what earns its place; priority rules for label collision
  (force, hide, shorten, cluster); truncate with a tooltip/title; test long Chinese and English
  labels; no text clipped at boundaries. For graphs: label density limits, hover/focus reveals the
  rest, clusters collapse cleanly, edge crossings are reduced by layout/edge bundling where useful.
- **Layout and focus:** clear primary focus, breathing room, consistent spacing, a legend that
  explains encodings, annotations that name the key finding, sensible empty space. "Beautiful" is
  not a matter of taste alone — it is hierarchy, legibility, restraint and consistency with the
  project's design tokens.
- **Interaction:** hover/tooltip, click/select, zoom/pan, brush/filter, search, expand/collapse,
  linked highlighting; keyboard path for core actions; touch targets; reduced-motion variant;
  feedback while loading; no dead-end states.
- **States:** empty, loading, error, no data / all filtered out, partial/truncated data, no
  permission, over-limit, stale data and offline/static export.

## 4. Renderer decision — SVG, Canvas 2D, WebGL/WebGPU

Decide and record the substrate in the spec with the reason and the fallback:

| Substrate | Comfortable scale (starting heuristic) | Strengths | Costs / risks |
|---|---|---|---|
| DOM/SVG | roughly ≤1,000 interactive primitives (measure) | inspectable DOM, CSS/SVG filters/animation, accessibility/events, easy visual diff, flashy effects easier | layout/style/hit-test cost grows; slow under frequent redraw |
| Canvas 2D | roughly 1k–10k–50k marks depending on redraw frequency | stable large/frequent redraw, GPU not required (better on no-discrete-GPU machines) | no DOM per mark, weaker a11y, own hit-test/edit, screenshot needs fixed camera, style code heavier |
| WebGL/WebGPU | roughly 50k+ marks or true 3D | large scenes, 3D, instancing/shaders | GPU/driver/hardware dependence; software rendering can be very slow; CSP/compat; needs 2D fallback |

- **Primitive count is not data-point count:** one `<path>` can hold thousands of line points;
  count the actual DOM/canvas marks and whether they are redrawn every frame.
- **Hardware probe:** detect whether WebGL is available and hardware-accelerated (for example
  `WEBGL_debug_renderer_info`, `failIfMajorPerformanceCaveat` or a quick frame-time sample). With
  no discrete GPU / WebGL unavailable or software-rendered: default to Canvas 2D for larger graphs
  and SVG for small or static ones; show a visible notice before offering a 3D mode.
- **WebGL libraries such as `3d-force-graph` / Three.js** need a fallback path (for example a 2D
  Canvas `force-graph` or `cytoscape.js` view) and an explicit performance check.
- **Existing stack first:** reuse the project's renderer/library and design tokens; adding a
  second engine with the same job needs a decision record (bundle, licence, maintenance, test).
- **SVG "flashy" caveat:** SVG/CSS filters and morphing are easier, but heavy effects hurt frame
  time; keep animation purposeful and give a reduced-motion path.

## 5. Performance budget and evidence

Fixed fixtures are the referee: for example 100 / 1,000 / 5,000 / 10,000 nodes or marks depending
on the real data shape. Record the dataset and environment with every measurement.

- **Metrics:** FPS average, p95 frame time and long-frame share (for example >33 ms and >100 ms),
  layout/force-iteration time, JS heap before/after, interaction latency and time-to-first-render,
  plus subjective smoothness only as a note.
- **Candidate default budget (confirm per project):** during interaction FPS average ≥ 50 and p95
  frame ≤ 33 ms; no sustained long frames > 100 ms after initial layout; no unbounded memory
  growth; layout finishes within the agreed bound for the target volume.
- **Tools:** `stats.js` (lightweight FPS/MS panel), `stats-gl` (FPS + CPU + GPU timing, profiler for
  worker/offscreen; GPU timing needs WebGL2 timer query or WebGPU timestamp), a small
  `requestAnimationFrame` sampler (avg/p95/long frames), Chrome DevTools Performance/trace, and
  Playwright/CDP traces in E2E. Never report FPS from a screenshot or intuition.
- **Regression rule:** after every visual/layout change, re-run the same fixture and compare. If
  a change improves looks but breaches FPS/frame or memory budget, return it or fall back. Record
  the before/after in the evidence set.
- **Large graphs:** test zoom/pan, expand/collapse and filter/search separately; use clustering,
  level-of-detail, culling/canvas layering, web workers or incremental layout before reaching for
  WebGL; clean up rAF, timers, observers and contexts on unmount.

### 5.1 Locating what causes dropped frames (root-cause diagnosis)

FPS alone does not say where the time goes. Always diagnose before tuning:

1. **Pin the scenario and fixture:** interaction (pan/zoom/hover/drag/rotate/filter), data size,
   viewport/DPR, theme, hardware acceleration state; repeat the same action for every measurement.
2. **Split the frame:** open DevTools Performance/trace for one pan or drag — read Scripting,
   Style/Layout, Paint/Composite and GPU/Idle milliseconds; record Long Tasks (>50 ms). For React,
   use React Profiler to catch per-hover/per-frame re-renders; for WebGL use `stats-gl` GPU timing
   (when the timer-query extension exists) or WebGL Inspector/trace. Confirm whether WebGL uses a
   software renderer (`WEBGL_debug_renderer_info`, e.g. SwiftShader) — that alone explains bad
   WebGL frames on machines without a discrete GPU.
3. **Bisect by toggling one layer at a time:** animation loop / auto-orbit / particles / bloom /
   shadows / CSS filters / edge rendering / labels / clustering / layout re-computation / tooltip /
   hit-testing / DPR scaling. If disabling layout or animation restores 60fps, the cost is in that
   subsystem, not the renderer.
4. **Check what runs per frame:** force/layout iterations re-run each frame, full data re-binding,
   React state in a rAF/hover loop, recreating arrays/scales/tooltips, large JSON clones, or
   repeated `resize()`/`fit()` calls. Move stable work out of the frame loop, cache scales/layout,
   throttle pointer events, debounce search/filter, run heavy layout in a worker when possible.
5. **Check leaks after edits:** duplicated rAF/timers/listeners/observers, old canvases/WebGL
   contexts, detached DOM nodes, retained tooltip nodes, unbounded heaps. A loop that grows slower
   with every visual edit is usually leaked work, not "the library got slow" — snapshot memory
   before/after repeat interactions and inspect with the Memory panel.
6. **Common fixes, in order:** lower update frequency; precompute/seeded layout; reduce marks
   (cluster/LOD/cull/decimate); cap DPR; drop expensive filters/bloom/shadows; batch draw calls;
   then switch substrate (for example WebGL 3D → Canvas 2D graph on no-GPU machines); last resort,
   replace/upgrade the library. Re-measure the same fixture and record before/after numbers.
7. **Evidence:** keep a symptom → suspected layer → measurement/check → fix → after-reading row for
   each diagnosis; never change styles because "it felt laggy" without the measured cause.

### 5.2 CDP and DevTools Performance recipe (Chromium)

Yes — on Chrome, Edge or Chromium the primary root-cause tool is the DevTools Performance panel,
and the same tracing engine through CDP gives repeatable evidence:

1. Fix the fixture and scenario; record browser version, flags, viewport/DPR and GPU status
   (`chrome://gpu` or CDP `SystemInfo.getInfo`). Use a headed run for real FPS — headless may use a
   software renderer (SwiftShader).
2. **DevTools Performance panel:** record one pan/drag/hover; read the Summary for Scripting vs
   Rendering (Style/Layout/Paint/Composite) vs GPU and watch Long Tasks and dropped frames; the
   CPU slowdown option exposes hot loops. Inspect the main-thread flame chart for per-frame layout,
   style recalc and GC.
3. **Through CDP (Playwright/Puppeteer):** `page.context().newCDPSession(page)`; call
   `Performance.enable` and sample `Performance.getMetrics` before/after the action — take deltas
   of `ScriptDuration`, `TaskDuration`, `LayoutCount`/`LayoutDuration`,
   `RecalcStyleCount`/`RecalcStyleDuration`, `JSHeapUsedSize`, `Nodes`, `Documents`, `Frames`.
   Wrap the action with `Tracing.start`/`Tracing.end` using the timeline/v8/blink/cc/gpu categories;
   parse the trace JSON for long tasks, frame durations, main-thread phases and GPU events, and
   store the trace plus metrics JSON beside the screenshot as evidence.
4. Name the dominant layer from the trace (script / layout / paint / composite / GPU / GC), then
   bisect toggles one at a time and rerun the identical CDP recipe. Compare before/after numbers on
   the same fixture; do not tune styles until the dominant layer is named.
5. **Limits:** CDP is Chromium-only; tracing adds overhead (short runs, minimal categories);
   counters are cumulative since page start (use deltas); WebGL GPU timing may need timer queries or
   `stats-gl`; headless vs headed and hardware-acceleration-off behave differently — state the
   environment in the evidence.

## 6. Accessibility and export

- Colour is never the only encoding; contrast meets WCAG AA; focus visible; keyboard reaches
  core interactions; tooltips have text equivalents; provide a table/text summary for graphs and
  charts; respect `prefers-reduced-motion`; support zoom/text resizing.
- Export: SVG/PNG/HTML/PDF as required; fonts embedded or system-safe; CORS/tainted canvas
  checked; DPR and background/theme handled; exported file must show the same data and labels;
  no PII leaving the machine; public sharing/gallery publication needs explicit consent.

## 7. Verification protocol for canvas-like visuals

Pixel diff from ordinary page work does not transfer unchanged. Use a deterministic protocol:

1. fixed synthetic or approved fixture (no live data, no random ids);
2. pause animation, stop autoplay, freeze auto-layout or use a seeded/precomputed layout;
3. fix camera/zoom/pan, viewport, DPR and theme; wait for fonts and render idle;
4. capture before and after screenshots; compare with a stated tolerance/mask only where motion is
   intentional; when possible also record DOM/SVG snapshot, data check and accessible table;
5. record performance reading on the same fixture (when interaction/motion/renderer is touched);
6. if the visual is dynamic, report the diff as a hint plus the data/perf evidence — never claim
   pixel-perfect equivalence for a moving canvas.
- "Screenshot looks fine" is not enough when numbers or FPS are wrong; "numbers correct" is not
  enough when labels overlap. Both belong to the evidence set.

## 8. Agent tuning contract (natural language → bounded levers)

When the person asks for a visual change in words or with a screenshot:

- Translate the request into one named lever in the tuning config: layout/force parameters and
  seed, node/link style tokens, label density/collision rule, clustering/expand, camera/view,
  animation timing, performance budget, colours from design tokens. Avoid ad-hoc rewrites.
- Change one lever, regenerate the deterministic fixture evidence and compare target metric plus
  guard metrics (FPS, frame time, overlap/density, layout ms, memory). Keep the change only if
  the target improves and guards stay within budget; otherwise revert and say why.
- If the requested look needs a new renderer, a new library, a new data field or shared tokens,
  stop and escalate to the full lane/decision; never “tune” performance away silently.
- Record each attempt (lever, before/after screenshot, metric) so the next turn does not repeat
  the same thrash; the person gets the plain summary and the keep/revert choice.

## 9. Micro-frontend (qiankun and similar) checklist

- Mount cleanly into the container; size from the container and react to ResizeObserver changes.
- Unmount cleanup: cancel rAF, clear timers, remove listeners, disconnect observers, dispose WebGL
  contexts, abort in-flight fetches; verify with mount → unmount → remount.
- Style isolation: no global selectors leaking into the host or the many tables/forms; tokens
  scoped to the sub-app; no z-index war; check host overlay/popover stacking.
- Dependency sharing and bundle: avoid duplicate heavy chart engines; lazy-load 3D libraries;
  verify the sub-app stays responsive when its tables/forms render beside the visual.
- SSR/static export or hidden-tab pause if the host requires them; no main-thread long tasks at
  mount; errors bubble to a visible state, not a blank box.
- Do not change the host app in this lane; read its conventions and ask if unclear.

## 10. Anti-patterns

- Picking a library or chart type before naming the reader's question and data relationship.
- One giant graph without focus, filter, search, clustering or label rules; 3D added as decoration.
- A 3,000-line component with scattered line widths/colours/force constants instead of a config.
- Judging “fixed” from a screenshot while FPS dropped or numbers stopped matching the contract.
- Measuring only average FPS and ignoring p95/long frames; ignoring no-GPU users.
- Treating `G6`/any library as default without checking bundle, mount cost, layout quality and
  micro-frontend coexistence; avoiding a smaller Canvas/WebGL library that fits better.
- Asking ordinary page pixel parity from a dynamic Canvas/WebGL scene; or masking a failure with a
  tolerance without recording the data/perf evidence.
- Editing source or the design system inside this orchestrator; leaking host styles or handles.

## 11. Acceptance checklist

- [ ] brief + spec exist; data sample/contract, visual choice, encoding, interaction/states,
      renderer + hardware probe + fallback, performance budget, a11y/export, micro-frontend plan.
- [ ] implementation via peaks-rd, verification via peaks-qa; evidence set complete under
      `.peaks/_runtime/<sessionId>/canvas/evidence/<rid>/`.
- [ ] data check against fixture; states present; overlap/label/layout checks pass; light/dark;
      keyboard/contrast/table fallback; deterministic screenshots before/after.
- [ ] FPS avg/p95/long frames/layout ms/heap recorded for the agreed fixture; budget met; fallback
      verified when hardware/WebGL is unavailable; no renderer/library surprise.
- [ ] qiankun mount/unmount/remount clean; no style leak; host stays responsive; no private data
      in screenshots/logs/export.
- [ ] summary in plain language: what changed, numbers, remaining risks and open person choices.
