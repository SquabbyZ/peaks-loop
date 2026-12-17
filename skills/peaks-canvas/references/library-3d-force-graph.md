# 3d-force-graph — library playbook (reference only)

Distilled from the official README (`github.com/vasturiano/3d-force-graph`, MIT) and the 2026-12-17
repository check. Verify the installed version's API before coding; this does not replace the
manual and never installs or runs anything automatically.

## When to choose it

- 3D force-directed relationship graphs (ontology/Wiki/spatial relationships) with Three.js/WebGL,
  arrows, particles, curved/self links, text/image/HTML nodes, custom geometry, DAG tree mode,
  highlight/selection, expand-collapse, orbit/fly/trackball camera, bloom post-processing and
  pause/resume, with an official example around 4k elements.
- Needs WebGL/Three.js — **not** a safe default on machines without a discrete GPU (software
  rendering can drop frames badly). Always probe hardware acceleration and keep a 2D fallback
  (`force-graph` Canvas 2D or `cytoscape.js`).
- For truly 2D graphs prefer 2D `force-graph` or `cytoscape.js`; for >10k nodes consider
  Sigma.js/Graphology (WebGL) or cytoscape.js (<~5k), and measure.

## Quick start

```js
import ForceGraph3D from '3d-force-graph';

const g = new ForceGraph3D(container)
  .width(container.clientWidth)
  .height(container.clientHeight)
  .graphData({ nodes, links })
  .nodeId('id')
  .nodeLabel('label')
  .nodeAutoColorBy('type')
  .linkSource('source')
  .linkTarget('target');
```

- Web Component / module; there is also `react-force-graph` React bindings and `force-graph` 2D.
- `graphData(data)` can apply incremental updates; `jsonUrl(url)` loads JSON directly.
- Container: set `width`, `height`, `backgroundColor` (default `#000011`); `showNavInfo(false)` hides
  the navigation footer. Size from the qiankun sub-app container and update on resize.

## Key options (names verified in the README)

- **Node styling:** `nodeRelSize`, `nodeVal` (sphere volume), `nodeLabel`, `nodeVisibility`,
  `nodeColor`, `nodeAutoColorBy`, `nodeOpacity`, `nodeResolution` (default 8 — lower for many
  nodes), `nodeThreeObject` / `nodeThreeObjectExtend` (custom Three.js object; keep it cheap and
  disposed on unmount), `nodePositionUpdate`.
- **Link styling:** `linkLabel`, `linkVisibility`, `linkColor`, `linkAutoColorBy`, `linkOpacity`,
  `linkWidth` (0 uses Three Line; >0 uses cylinder), `linkResolution` (cylinders),
  `linkCurvature` / `linkCurveRotation`, `linkMaterial`, `linkThreeObject`, `linkPositionUpdate`,
  directional arrows (`linkDirectionalArrowLength/Color/RelPos/Resolution`), particles
  (`linkDirectionalParticles/...`) and `emitParticle(link)`.
- **Render control:** `pauseAnimation()` / `resumeAnimation()` — pause when a static image is
  enough and for deterministic screenshots; `cameraPosition({x,y,z}, lookAt, ms)` with `ms=0` for
  an immediate fixed camera; `zoomToFit(ms, px, nodeFilterFn)`; `lights`, `scene`, `camera`,
  `renderer`, `controls`, `postProcessingComposer`, `refresh`.
- **Force engine:** `forceEngine('d3' | 'ngraph')` (default `d3`), `numDimensions(1|2|3)`,
  `dagMode` / `dagLevelDistance` / `dagNodeFilter` / `onDagError` (DAG mode is only valid for
  acyclic graphs), `d3AlphaMin`, `d3AlphaDecay`, `d3VelocityDecay`, `d3Force(name, fn)`,
  `d3ReheatSimulation()`, `ngraphPhysics(...)`, `warmupTicks`, `cooldownTicks` (default Infinity),
  `cooldownTime` (default 15000 ms), `onEngineTick`, `onEngineStop`.
- **Engine config:** `controlType('trackball' | 'orbit' | 'fly')`, `rendererConfig` (passed to
  Three.js `WebGLRenderer`; default `{ antialias: true, alpha: true }`), `extraRenderers` (e.g.
  CSS3DRenderer). **Interaction:** `onNodeClick`, `onNodeHover`, `enableNodeDrag` (d3 engine only;
  drag re-heats the simulation), pointer interaction and zoom/click helpers.

## Performance and no-GPU rules

- **Hardware first:** detect WebGL/hardware acceleration; if only a software renderer is available,
  warn the user and offer the 2D fallback instead of a slow 3D view. Test with browser hardware
  acceleration off to see the fallback path.
- **Freeze the simulation when possible:** set `cooldownTicks`/`cooldownTime` (or call
  `pauseAnimation()` after a fixed `warmupTicks`) so the graph settles and idle GPU/JS work stops.
  Sitting at the default `cooldownTicks: Infinity` with a long `cooldownTime` can keep a visible
  fan spinning after the layout has visually settled.
- **Keep per-frame work small:** lower `nodeResolution`/`linkResolution` with many nodes/links; avoid
  cylinders when `linkWidth` is 0 (Line is cheaper); cap DPR; avoid heavy `nodeThreeObject` /
  `linkThreeObject` updates every iteration; batch `graphData` updates; limit particles, bloom and
  large antialiasing/alpha settings; `pauseAnimation()` when hidden/off-screen or unmounted.
- **3D needs a reason:** turning a 2D layout into a tilted plane is not a 3D design. Give 3D a real
  spatial question (clusters/depth/rotation) and keep the 2D view as default or fallback.
- **Diagnose FPS drops** with the methodology §5.1: DevTools Performance (Scripting vs
  Paint/Composite vs GPU), `stats-gl` GPU timing if the timer query exists, then toggle one layer
  at a time (particles, bloom, arrows, links, labels, simulation ticks, DPR). In Three.js check draw
  calls/objects via `renderer().info` (calls/triangles) if needed.
- **qiankun lifecycle:** on unmount call `pauseAnimation()`, dispose the graph/Three renderer and
  remove listeners/resize observers; avoid leaking WebGL contexts (browsers limit contexts) and
  duplicated animation loops; verify mount → unmount → remount.

## Testing / evidence

- Fixed nodes/links fixture, fixed `warmupTicks`/`cooldownTicks` or precomputed coordinates,
  `pauseAnimation()`, fixed `cameraPosition(..., 0)` and fixed viewport/DPR → screenshot before/after.
- Pixel diff alone is weak on dynamic 3D; pair with data checks (node/link counts, labels),
  FPS/frame and GPU/draw-call evidence, and an accessible list/table of nodes and links.
- For 2D/3D parity, keep a Canvas 2D fallback (`force-graph`/`cytoscape`) and verify its node detail
  links still work; state the fallback condition in the spec.

## Sources

- Repository and README API: https://github.com/vasturiano/3d-force-graph (MIT; examples include
  ~4k elements, directional arrows/particles, curved links, text/image/HTML nodes, DAG mode,
  bloom, pause/resume, expand/collapse).
- Related: 2D `force-graph`, `3d-force-graph-vr`, `3d-force-graph-ar`, `react-force-graph`
  (same author).
