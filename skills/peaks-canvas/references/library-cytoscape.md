# Cytoscape.js — library playbook (reference only)

Distilled from the official documentation (`https://js.cytoscape.org/`) and repository
(`github.com/cytoscape/cytoscape.js`, MIT) on 2026-12-17. Verify the installed version's docs before
coding. Does not replace the official manual; do not install or run anything automatically.

## When to choose it

- General graph/network visualisation and analysis in the browser: ontology/Wiki graphs, knowledge
  graphs, dependency graphs, flow views up to roughly a few thousand nodes.
- **Canvas 2D renderer** (no GPU needed) — a strong default on machines without a discrete GPU
  where WebGL (3d-force-graph/Three) may fall back to slow software rendering.
- Rich graph algorithms and many layout extensions (fcose, cose-bilkent, dagre, elk, klay, etc.).
- Not for editable node/form/workflow editors (use xyflow/X6) or 10k+ network exploration (Sigma.js).

## Minimal setup

```js
import cytoscape from 'cytoscape';

const cy = cytoscape({
  container: document.getElementById('cy'),
  elements: {
    nodes: [{ data: { id: 'a' } }, { data: { id: 'b' } }],
    edges: [{ data: { id: 'ab', source: 'a', target: 'b' } }]
  },
  style: [
    { selector: 'node', style: { 'background-color': '#666', label: 'data(label)' } },
    { selector: 'edge', style: { width: 2, 'curve-style': 'bezier' } }
  ],
  layout: { name: 'cose' }
});
```

- `cytoscape(options)` creates the graph; omit `container` (or set `headless: true`) for headless
  analysis; `styleEnabled: false` speeds up headless use without styling.
- Lifecycle helpers: `cy.mount(container)` / `cy.unmount()`, `cy.destroy()`; `cy.destroy()` is
  required to clean up a style-enabled headless instance. Call `cy.destroy()` in React/Vue/qiankun
  unmount and remove the container/listeners.
- Viewport: `zoom`, `pan`, `minZoom`, `maxZoom`; helpers `cy.fit()`, `cy.center()`, `cy.reset()`.
  If you set an initial `zoom`/`pan`, disable `fit` in the layout so it does not override them.

## Elements, styles and events

- Elements: `nodes` and `edges` with `data`; edge `source`/`target` reference node ids; compound
  nodes use `data.parent` (normally immutable; `eles.move()` exists). Prefer stylesheet over inline
  `style` on elements.
- Collections: `cy.$id()`, `cy.$()`, `cy.elements()`, `cy.nodes()`, `cy.edges()`, `cy.filter()`;
  `eles.merge()`/`unmerge()` are mutable, performance-sensitive operations.
- Events: `cy.on(events[, selector], handler)`, `cy.one`, `cy.off`/`removeListener`,
  `cy.removeAllListeners`, `cy.emit`, `cy.ready`; handler receives `event.target`.
- Style classes/selectors: `node[weight > 50]`, `.highlight`, batch class changes; avoid per-frame
  style mutation outside `cy.batch()`.

## Layouts

- Built-in names shown in the docs: `preset`, `grid`, `circle`, `concentric`, `breadthfirst`, `cose`,
  `cose-bilkent`, `fcose`, `cola`, `elk`, `dagre`, `klay`, `avsdf`, `cise` (extensions need
  separate registration — check the installed version).
- `preset` keeps supplied node positions — useful for deterministic screenshots and stable
  ontology layouts; `breadthfirst`/`dagre`/`elk` for hierarchy/DAG; force layouts for discovery.
- For label/node overlap: raise spacing/repulsion or reduce node size, add `text-wrap`/`text-max-width`
  and label truncation, hide labels below a zoom threshold, use `min-zoomed-font-size`, filter or
  cluster; do not let all labels render at once at a dense zoom level.
- Avoid re-running layout on every hover/selection; position state is in `node.position()`, and
  `layout.run()` is expensive. Run layouts once, or after data/filter change; record the time.

## Performance rules

- Batch mutations: `cy.batch(() => { ... })` or `cy.startBatch()` / `cy.endBatch()` to avoid repeated
  style recalculation and redraws. Inside a batch avoid style/dimension reads, layouts, animations
  and other style-dependent operations after style changes.
- Good batch operations: data/class changes, collection building, filtering, iteration, traversal,
  algorithms.
- Rendering hints from the docs: `hideEdgesOnViewport`, `textureOnViewport`, `motionBlur`, `pixelRatio`
  (many are largely moot on modern hardware — measure with the real fixture before enabling).
- Do not change `wheelSensitivity` unless targeting specific hardware.
- Large graph: reduce rendered details at low zoom (min-zoomed-font-size, hide edges, simpler
  selectors), avoid box-selection on huge graphs, cap `pixelRatio`, debounce expensive events, and
  move to Sigma.js/WebGL beyond ~10k nodes. Measure nodes/edges + FPS/frame time on a fixed fixture.
- Framework wrappers (React/Vue) must not recreate `cytoscape()` on every render; keep an instance in
  a ref and destroy on unmount. In qiankun, verify mount/unmount/remount and ResizeObserver cleanup.

## Testing / evidence

- Deterministic fixture + `layout: { name: 'preset' }` or seeded layout; `cy.fit(undefined, padding)`
  to frame the graph; wait for `layoutstop`/`cy.ready` then screenshot.
- Data check: exported node/edge counts and sample labels match the fixture; check stylesheet class
  selectors on known nodes.
- Record FPS/frame time on pan/zoom/drag/hover; if slow, bisect layer by layer (edges, labels,
  layout re-run, style recalculation, selection/hover handlers).
- Keep an accessible alternative: a table/list of nodes and links and the selected node's details.

## Sources

- Official docs: https://js.cytoscape.org/ (API, layouts, performance notes, events, headless).
- Repository: https://github.com/cytoscape/cytoscape.js (MIT).
