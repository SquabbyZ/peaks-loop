# AntV G6 (v5) — library playbook and practical optimization (reference only)

Distilled from the official G6 v5 docs (`https://g6.antv.antgroup.com/`, docs version 5.1.1),
repository `github.com/antvis/G6` (MIT, branch v5) and the AntV skills repo
`antvis/chart-visualization-skills` (MIT) on 2026-12-17. Verify the installed version's docs before
coding; this does not replace the manual and never installs or runs anything automatically.

## When to choose / keep it

- Rich graph visualisation and analysis with many built-in layouts, node/edge/combo types,
  behaviors, plugins, themes and multi-renderer support (Canvas / SVG / WebGL via `@antv/g`,
  optional 3D extension).
- A project already built on G6 needs **practical optimisation** first (bundle, layout overlap,
  labels, FPS) before considering a rewrite to cytoscape.js/3d-force-graph.
- Heavy inside a micro-frontend or beside many tables/forms? Measure first: `@antv/g6` has a large
  bundle and multiple renderers/plugins; import what you use (tree-shaking), avoid duplicate
  copies, and check whether a smaller Canvas/WebGL graph library fits better. Do not treat G6 as
  the default when Cytoscape.js / force-graph / 3d-force-graph is enough.

## G6 v5 API essentials (v5 differs from v4)

```ts
import { Graph } from '@antv/g6';

const graph = new Graph({
  container: 'container',          // element id or DOM element
  width, height,                    // size from the container
  autoResize: true,                 // or drive resize yourself
  data: { nodes, edges, combos? },
  node: { style: { size: 10 }, palette: { field: 'group', color: 'tableau' } },
  edge: { style: { /* ... */ } },
  layout: { type: 'd3-force', /* or force, forceatlas2, fruchterman, dagre, compact-box, mindmap, ... */ },
  behaviors: ['drag-canvas', 'zoom-canvas', 'drag-element', 'hover-activate', 'click-select'],
  plugins: [/* tooltip, legend, minimap, contextmenu, ... */],
  animation: false,                 // turn off for deterministic tests / static views
  autoFit: 'view'
});
await graph.render();               // full render: data + layout + draw
// ...
graph.destroy();                    // always in unmount/cleanup (also cancels work)
```

- **v4 → v5 guard rails:** use `new Graph(options)` — not the old `G6.Graph()` constructor;
  `graph.setData()/addData()/updateData()/removeData()` — not `graph.data()`; list `behaviors`
  directly — the old `modes`/Mode concept is gone. Check the installed major version before
  copying old snippets.
- **Data:** `{ nodes, edges, combos? }`; `setData` replaces, `addData`/`updateData`/
  `removeData` mutate incrementally. Batch data changes before one render/draw.
- **Render vs draw:** `render()` runs data update + **layout** + draw; `draw()` only redraws
  (no layout). Use `draw()` for style/state-only changes and performance-sensitive updates;
  use `render()` on init, layout changes, large data changes. Both return Promises — `await` them.
  `clear()` removes elements while keeping canvas settings.
- **State:** `await graph.setElementState(id, 'selected')` or a map of id → state(s); use states
  for hover/selected/disabled instead of re-building data or re-running layout.
- **Viewport:** `fitView()`, `focusElement(id)`, `zoomTo(zoom, animation, origin)`, `zoomBy`,
  `translate`, `getZoom()`, `getPosition()`, `getCanvasCenter()`; viewport actions return Promises.
- **Lifecycle:** `destroy()` on unmount; listen to `GraphEvent.BEFORE_RENDER` / `AFTER_RENDER` /
  `AFTER_DRAW` / `AFTER_LAYOUT` to settle before screenshots or hide loading indicators.

## Practical optimisation checklist for an existing G6 project

1. **Measure baseline first** (methodology §5.1–5.2): node/edge/combo count, renderer, G6 version,
   FPS/frame time on pan/zoom/hover/drag, layout ms, heap, trace of one interaction.
2. **Stop re-layout on every change:** use `draw()` instead of `render()` for style/state edits;
   never call `render()`/`layout()` on hover or tooltip. Run layout once or on data/filter changes.
3. **Layout cost:** force/large layouts can use `enableWorker: true` (all built-in layouts except
   tree layouts); WASM layouts (`@antv/layout-wasm`: Fruchterman, ForceAtlas2, Force, Dagre —
   register as `fruchterman-wasm` etc. and init threads via `supportsThreads()/initThreads()`);
   GPU layouts (`@antv/layout-gpu`: Fruchterman/GForce — register `fruchterman-gpu`); set
   `preventOverlap` and sensible spacing for force layouts; stable seeds/precomputed positions help
   deterministic screenshots and avoid repeated jitter.
4. **Rendering choice:** Canvas is the usual default for many nodes and interaction; SVG helps
   accessibility/inspection for small graphs; WebGL is for large/high-density scenes and depends on
   GPU availability. Renderer is a construction option (switch via `setOptions` when needed; a
   per-layer callback can mix renderers). With no discrete GPU, avoid WebGL-first choices and test
   the Canvas path.
5. **Viewport and labels:** add `optimize-viewport-transform` behavior for viewport transforms;
   use `fixed-element-size` if needed; hide/limit labels at low zoom (e.g. label visibility by
   zoom, truncation, `auto-adapt-label` behavior where it fits), reduce edge/label detail at low
   zoom, use `collapse-expand` on trees/combos, `edge-bundling` / `process-parallel-edges` for
   dense edges where appropriate; use combos/clusters and filtering/search instead of drawing the
   whole graph with everything visible.
6. **Batch updates and events:** group `updateNodeData`/`updateEdgeData`/`setElementState` calls
   before one `draw()`; avoid per-frame React state/re-render; throttle hover/pointer handlers;
   use event delegation rather than hundreds of per-element listeners.
7. **Plugins/features pay for themselves:** enable only needed behaviors/plugins (minimap,
   tooltip, legend, timebar, contextmenu, etc.); heavy particles/animations/glow effects can eat
   the frame budget — provide reduced-motion and off switches.
8. **Bundle / micro-frontend:** import tree-shaken modules; lazy-load heavy layouts/extensions;
   verify no duplicate G6 copy; in qiankun call `graph.destroy()` on unmount, remove resize/
   observers/listeners, size from the container and test mount → unmount → remount; keep host
   tables/forms responsive.
9. **After each change:** re-run the same fixture and compare FPS/p95/long frames/layout ms/heap
   and screenshot; if a visual tweak drops performance below budget, revert or fall back. Record
   findings in `analysis-<rid>.md` and feedback in `feedback-<rid>.md` (see `analysis-feedback.md`).

## AntV official AI skills repo (reference only)

`antvis/chart-visualization-skills` (MIT, ~555 stars, pushed 2026-12-04; README warns the repo only
merges AI-generated code):

- Skills include `antv-g6-graph` (G6 v5 graph code generator with guard rails against v4→v5
  pitfalls such as `G6.Graph()`, `graph.data()`, Mode-based behaviors), `chart-visualization`
  (26+ chart types), `antv-g2-chart`, `antv-x6-editor`, `antv-gpt-vis`, `antv-infographic`,
  `antv-t8-ntv`, `icon-retrieval`.
- Also ships a context-retrieval HTTP service (`https://sive.antv.antgroup.com/api/v1/context/retrieve`
  with `query`, `library=g2|g6|x6`, `topK`, etc.) and CLI `@antv/chart-visualization-skills`.
- **Do not auto-install** it (marketplace/npx skills add) or call the remote service with project
  data without explicit consent. If the person asks to use it: confirm via capability discovery
  (`peaks capabilities --source access-repo --json`), treat its output as reference material only,
  re-author through this lane's spec/RD/QA flow, never send private data to the remote service, and
  keep Peaks gates and evidence authoritative.

## Testing / evidence

- Fixed fixture + deterministic layout (precomputed positions or fixed seed/worker-off), fixed
  viewport/DPR, `animation: false`, `autoFit` preset or `fitView()` once; wait for `AFTER_RENDER`/
  `AFTER_LAYOUT`/`AFTER_DRAW` then screenshot; compare before/after with the same fixture.
- Record node/edge/combo counts and sample labels against the fixture; check overlap/label density;
  check states (empty/loading/error/no data) and dark/light theme; check keyboard/accessible
  table fallback.
- Record FPS avg/p95/long frames/layout ms/heap on pan/zoom/drag; use CDP trace for root cause;
  verify cleanup after unmount/remount (no leaked canvas/context/listeners/rAF).

## Sources

- Official docs (v5.1.1): https://g6.antv.antgroup.com/ — API render (`render`/`draw`), viewport,
  layout acceleration, behaviors, Graph methods.
- Repository: https://github.com/antvis/G6 (MIT, branch v5).
- AntV skills repo: https://github.com/antvis/chart-visualization-skills (MIT; AI-generated-code
  warning; README lists available skills, evaluation harness, context service and CLI).
