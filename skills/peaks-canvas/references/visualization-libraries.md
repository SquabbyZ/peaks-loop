# Visualization library catalog (reference only)

Checked 2026-12-17 from public docs, npm and GitHub metadata. Star counts, bundle sizes, licences
and maintenance change — verify the repository/npm page and the project's existing dependencies
before adopting. These are libraries to consider, not an instruction to install or run any of them.
Use the project's existing renderer and design tokens first; a new dependency needs the person's
explicit yes, a licence check and a bundle/performance note.

**Library playbooks (distilled from official manuals):** `library-cytoscape.md`,
`library-3d-force-graph.md` and `library-g6.md` sit beside this catalog. Add a playbook only for a
library the project actually uses, keep it short and version-checked, and stay within the skill's
8-document cap (7 documents used now including `monitoring-alerting.md`, 1 slot remains). Do not copy the
upstream manual wholesale; link to it.

**AntV official AI skills repo (reference only):** `antvis/chart-visualization-skills` (MIT, AntV;
AI-generated-code warning in its README; skills include `antv-g6-graph`, `chart-visualization`,
`antv-g2-chart`, `antv-x6-editor`, `antv-gpt-vis`, `antv-infographic`; also a context-retrieval
HTTP service at `sive.antv.antgroup.com` and a CLI package `@antv/chart-visualization-skills`). Use
its documentation patterns as **reference-only** material after capability discovery; do not
auto-install, execute upstream installers, or send project data to the remote context service
without explicit consent. Peaks specs, gates and evidence remain authoritative. Details in
`library-g6.md`.

## 1. Data charts and dashboards

| Library | Licence | Renderer | Best for | Watch-outs |
|---|---|---|---|---|
| Apache ECharts | Apache-2.0 | Canvas / SVG / WebGL plugin | widest chart catalogue (candlestick, Sankey, tree, geo, 3D), large-data dashboards | larger bundle (roughly 150–215 kB gz depending on build); non-React-idiomatic; call resize yourself |
| Chart.js | MIT | Canvas 2D | standard charts, quick start | Canvas only; decimate large series or move to WebGL |
| D3.js | ISC | SVG / Canvas toolkit | fully bespoke visuals, layouts/scales/geo | not an out-of-box chart library; steepest learning curve; pair with Observable Plot for standard charts |
| Highcharts | commercial (free non-commercial; source-available) | SVG + Boost WebGL | finance/regulated enterprise, WCAG, Stock/Maps/Gantt, export | licence cost; not open source |
| ApexCharts | dual (not MIT; free under revenue threshold, paid chart types) | SVG | animated dashboards, low-config interactivity | old posts say MIT — verify current licence; limited at huge point counts |
| Plotly.js | MIT | SVG + WebGL | scientific/analytical plots, subplots, 3D scatter, lasso | very large bundle (roughly 250 kB–3.6 MB depending on build); slows around 10k points with overlays |
| uPlot | MIT | Canvas 2D | high-frequency time series, tiny (~22–27 kB gz), 60 fps | no animation/transitions, no built-in tooltip/legend or parsing |
| Lightweight Charts (TradingView) | Apache-2.0 | Canvas | financial candles/OHLC/line (~60 kB gz) | finance-specific; no built-in animation/legend/tooltip |
| SciChart.js | commercial (community/free non-commercial) | WebGL/WebGPU + WASM | millions of live points, telemetry, ECG | licence budget; beyond typical web charts |
| Vega-Lite / Vega | BSD-3 | SVG / Canvas | declarative grammar, portable spec, cross-framework reuse | interaction/animation via Vega or host; deep customisation less than D3 |
| Observable Plot | ISC | SVG (no first-party Canvas) | exploratory/analysis figures, quick grammar-based charts | not a highly interactive product UI; animation/rerender owned by host |
| TanStack Charts | MIT | SVG + Canvas 2D | typed, tree-shakable chart grammar | newer v1.x; evaluate maturity/ecosystem before adopting |
| Recharts | MIT | SVG (React) | standard React line/bar/area; works with shadcn | v3 has breaking changes from v2; slow >10k points; no first-party Canvas |
| shadcn/ui Charts | MIT (copy-in) | SVG (Recharts) | Tailwind/shadcn apps, CSS-variable theming, dark mode | wrapper around Recharts, not a separate engine |
| visx (Airbnb) | MIT | SVG primitives (React) | pixel-level bespoke publication-grade visuals | more code; you assemble tooltip/legend/interaction |
| Nivo | MIT | SVG / Canvas (D3) | Sankey, sunburst, treemap, calendar heatmap, SSR | heavy bundle; release cadence slow — check maintenance |
| Tremor | verify (Apache-2.0 stated) | Recharts + Tailwind | dashboard cards, KPI, ready blocks | Vercel acquisition; npm package pinned React 18 when checked — verify React 19 support |
| Mantine Charts | MIT | SVG (Recharts wrappers) | projects already on Mantine | tied to Mantine styling |
| MUI X Charts | MIT community (Pro/Premium paid) | own SVG (Premium WebGL) | projects already on MUI, keyboard navigation | funnel/heatmap/Sankey/zoom/export in paid tiers; heavy in Tailwind apps |
| Bklit UI | MIT (chart components) | shadcn registry (Base UI + visx + Motion) | shadcn ecosystems needing candlestick/choropleth/funnel/gauge/Sankey | Studio is proprietary; check versions |

## 2. Relationship graphs, networks, flow and diagram canvases

| Library | Licence | Renderer | Best for | Watch-outs |
|---|---|---|---|---|
| xyflow (React Flow / Svelte Flow) | MIT | DOM/SVG | node editors, workflow builders, editable flows | DOM nodes degrade beyond a few hundred; not for large force-directed networks |
| Vue Flow | MIT | DOM/SVG | Vue 3 node/flow editor | Vue ecosystem |
| Cytoscape.js | MIT | Canvas | general graph analysis + visualisation (~5k nodes), rich layout plugins and graph algorithms | styles via CSS-like JSON; large graphs upgrade to Sigma |
| Sigma.js + Graphology | MIT | WebGL | 10k–100k node network exploration | need graphology + layout/interaction glue; weaker styling |
| AntV G6 | MIT (verify version) | Canvas | relationship networks, force/hierarchical/radial layouts, combos, minimap | heavy (~600 kB); v5 API churn; can be too heavy inside micro-frontends; verify layout quality/overlap |
| AntV X6 | MIT core (verify extensions) | SVG | business flow/DAG/ER editors, custom nodes | ~599 kB; check release cadence |
| 3d-force-graph (vasturiano) | MIT | Three.js / WebGL Web Component | 3D force-directed graphs; arrows, particles, curved links, text/image/HTML nodes, DAG tree mode, highlight/selection, expand-collapse, bloom, orbit/fly camera; ~4k-element demo; engines d3-force-3d or ngraph | needs WebGL/Three; test on no-discrete-GPU machines (software rendering); plan a 2D fallback; large graphs need instancing/memory checks; companions: 2D force-graph, 3d-force-graph-vr/ar, react-force-graph |
| 3d-force-graph-vr / -ar / react-force-graph | MIT | WebGL / React | VR/AR or React bindings of the above | same WebGL/hardware caveats |
| JointJS | core OSS + paid JointJS+ | SVG | production diagram editors, BPMN, auto-layout | advanced features paid; check npm package name/maintenance |
| Mermaid | MIT | SVG / HTML | docs/README architecture, sequence, flow text diagrams | not for free-form editors; sandbox untrusted input |
| tldraw | source-available (non-OSS; production licence) | Canvas/DOM | whiteboard/editor SDK | commercial licence for production; verify pricing |
| Excalidraw | MIT | Canvas/SVG | hand-drawn style whiteboard/diagram | larger product to embed; check bundle |
| LogicFlow | verify | SVG/HTML | business flow editor framework | smaller ecosystem; check maintenance |
| dagre / elkjs / d3-dag | verify each | layout algorithms | layered/orthogonal graph layout paired with a renderer | layout only — wire coordinates and interaction yourself |

## 3. Maps and geospatial

| Library | Licence | Renderer | Best for | Watch-outs |
|---|---|---|---|---|
| MapLibre GL JS | BSD-3 | WebGL | open-source vector-tile maps, terrain/globe | check style/ecosystem differences from Mapbox |
| Mapbox GL JS | commercial (v2+ non-OSS, token/billing) | WebGL | Mapbox platform, mature style language | cost/licence; do not treat as open source |
| Leaflet | BSD-2 | DOM/Canvas/SVG | lightweight 2D maps, huge plugin ecosystem | not for huge vector data/3D |
| OpenLayers | BSD-2 | Canvas/WebGL | mature GIS, projections and multi-source maps | larger API |
| deck.gl (vis.gl) | MIT | WebGL2 / WebGPU (verify) | high-volume analytical layers (arcs, heatmaps, hexbins, point clouds) with MapLibre/Mapbox bases | luma.gl; heavy for small apps |
| kepler.gl | verify (MIT stated) | WebGL | drag-and-drop geospatial analysis UI (deck.gl + MapLibre) | React app; deep customisation needs source |
| CesiumJS | Apache-2.0 | WebGL | 3D globe, terrain, 3D Tiles, time-dynamic GIS | heavy bundle and learning curve |
| react-map-gl | MIT | WebGL | React wrapper for MapLibre/Mapbox | rendering delegated to base map |
| Turf.js | MIT | — | JS geospatial analysis (measure, overlay, cluster) | analysis, not rendering |
| AntV L7 | verify (MIT stated) | WebGL | geospatial visualisation/layers | Chinese ecosystem; check maintenance |

## 4. 3D / WebGL / 2D canvas graphics

| Library | Licence | Renderer | Best for | Watch-outs |
|---|---|---|---|---|
| Three.js | MIT | WebGL / WebGPU renderer | 3D scenes, point clouds, surfaces, particles, instancing | not the right layer for product maps/heavy analytics; wrap with care |
| React Three Fiber + drei | MIT | Three.js (React) | declarative React 3D, helpers | version alignment with Three/React |
| Babylon.js | Apache-2.0 | WebGL/WebGPU | physics, GPU particles, materials, WebXR, engine-level | heavier than Three; team familiarity |
| PlayCanvas | verify (MIT stated) | WebGL2/WebGPU/WebXR | full 3D runtime/editor | toolchain coupling |
| regl | MIT | WebGL | functional WebGL, custom shaders, minimal scene graph | low-level; slower maintenance |
| TWGL | MIT | WebGL | tiny WebGL helpers | low-level, few features |
| PixiJS | MIT | WebGL/WebGPU | high-performance 2D sprites, particles, per-frame canvas | full bundle may hit strict CSP `unsafe-eval` checks; check build |
| Konva | MIT | Canvas 2D | interactive editors: drag, Transformer, layers | many objects need Canvas/WebGL strategy |
| Fabric.js | MIT | Canvas 2D | design-editor objects, selection handles, inline text, SVG round-trip | test complex text/filters |
| p5.js | LGPL-2.1 | Canvas/WebGL | creative coding, teaching, generative art | LGPL obligations; not a product chart library |

## 5. Animation and creative UI

| Library | Licence | Best for | Watch-outs |
|---|---|---|---|
| Motion | MIT | React/Vue/JS animation, springs, layout, gestures | overlaps GSAP; pick one |
| GSAP | free standard licence (restrictions) | timelines, ScrollTrigger, SVG/Canvas choreography | verify commercial terms |
| Anime.js | MIT | lightweight timelines/stagger | complex orchestration less than GSAP |
| lottie-web / dotlottie-web | MIT | After Effects JSON animation | lottie-web updates slow; dotlottie uses WASM/state machines |
| Theatre.js | Apache-2.0 core / AGPL-3.0 editor | keyframe editor + R3F/canvas runtime | editor AGPL compliance |
| Lenis | verify (MIT stated) | smooth scrolling with GSAP/WebGL sync | provide reduced-motion/off path |
| ui-layouts/uilayouts | MIT | React + Tailwind + Motion creative UI/effects (R3F Blob, Image Ripple, Motion Number, Sparkles, Animated Tabs, Timeline Animation, Drag Items, Clip Path Image, buttons/forms); ~3.9k stars, active | not a graph/chart engine; depends on Tailwind + Motion; R3F components need 3D/WebGL; check component performance/bundle |

## 6. Tables and data grids (dashboard companions)

| Library | Licence | Best for | Watch-outs |
|---|---|---|---|
| TanStack Table + Virtual | MIT | headless tables default (~15 kB gz; comfortable ~10k rows with virtualisation) | new feature-based API in v9 vs v8 migration |
| AG Grid | MIT community + commercial Enterprise | enterprise grid: virtual rows/columns, editing, filtering, grouping/pivot/Excel (paid) | heavy (community ~300 kB gz + enterprise); theming harder |
| MUI X Data Grid | MIT community + Pro/Premium | projects already on MUI | do not adopt just for the grid outside MUI |
| Glide Data Grid | verify (MIT stated) | canvas-rendered, 1M+ rows 60 fps | weaker CSS theming |
| Handsontable | commercial/non-commercial | spreadsheet-like grid | licence/budget |
| Material React Table | MIT | TanStack logic + MUI UI | tied to MUI |

## 7. WebGPU / new entrants (observe first)

- **ChartGPU**: open-source WebGPU chart library (line/area/bar/scatter/pie/candlestick; compute-shader LTTB; 1M points pan/zoom 60 fps); Chrome/Edge 113+, Safari 18+, no Firefox.
- **@bearmetal/anodized**: MIT, immediate-mode WebGPU 2D canvas with WebGL2 fallback for charts/diagrams/node graphs.
- **SciChart.js**: WebGL/WebGPU + WASM commercial for extreme live data.
- Early/non-JS: Pluot (IEEE VIS 2026, Rust+WebGPU), FerroChart, rustyplot, anytrellis, ntcharts3d — do not make them default for front-end products yet.

## 8. FPS and performance measurement (see methodology §5 and monitoring-alerting.md for monitoring/early-warning roles, thresholds and degrade ladder)

Checked npm metadata 2026-12-17; all five are MIT. None of them alone tells you **why** a frame
drops — pair the chosen meter with the CDP/DevTools Performance recipe and layer bisect in
methodology §5.1–5.2.

| Package | Version / npm modified | What it gives | Fit in peaks-canvas | Limits |
|---|---|---|---|---|
| `lite-fps-meter` | 1.3.0 / 2026-08-10 | zero-dep single ES module; canvas frame-time graph; auto refresh-rate detection 30–240 Hz; `getStats()` plain object; host-driven `loop:false` + `tick(now)` or own rAF; ~10 Hz graph repaint; compact mode; visibility pause; pause/resume/reset/destroy | **best default dev overlay / host-loop meter** for most chart and graph work; its `getStats()` is handy for before/after evidence | no GPU timing/profiler; observer itself is an overlay to remove from production |
| `stats.js` | 0.17.0 / 2022-06-27 | classic zero-dep FPS/MS/MB panels via begin/end; minimal API | familiar tiny overlay; fine for a fast sanity read | stalled maintenance; CPU-side only; no GPU timing, no structured stats for CI |
| `stats-gl` | 4.2.3 / 2026-07-10 | FPS + CPU + GPU timing panels; `stats.init(renderer)` for Three.js/WebGL/WebGPU; `StatsProfiler` for Worker/OffscreenCanvas; refresh-rate detection | **best for WebGL/Three.js/3d-force-graph** and heavy GPU scenes | GPU timing needs `EXT_disjoint_timer_query_webgl2`/WebGPU timestamp-query (Safari flag); more complex; not for plain DOM/SVG |
| `@wesbos/fps-meter` | 1.0.1 / 2025-04-10 | tiny average-FPS meter over N frames; `start()`, `getAverageFPS()`, `setLowFPSCallback()` (low-FPS callback, default threshold 45) | **best for automatic degradation** (turn off particles/bloom/auto-orbit when FPS dips) and simple threshold hooks | no graph/GPU/structured detail; callback threshold fixed to its low-FPS rule; little activity |
| `monitor-api` | 1.9.0 / 2026-09-30 | signal-based monitoring: FPS + history, JS heap, long tasks, Web Vitals (CLS/FCP/INP/LCP/TTFB), network, React renders, events, optional errors/resources; `createMonitor()` + `start/stop/destroy`; SSR safe; tree-shakeable | **best when you want broader app diagnosis** (React render churn beside the visual, memory, long tasks, Web Vitals) or a feedback dashboard | depends on ssignal + web-vitals; heavier than a tiny meter; no GPU timing; check privacy before collecting network/errors |

Recommended combinations: chart/graph (Canvas/SVG) → `lite-fps-meter` for quick reads + CDP
Performance trace for root cause; WebGL/Three/3d-force-graph → `stats-gl` + `lite-fps-meter` or
a small rAF sampler for p95/long-frame evidence; production degradation → `@wesbos/fps-meter`
callback or your own budget check; React/SPA deep diagnosis → `monitor-api` plus React Profiler.
Always also support the zero-dependency rAF sampler (avg FPS, p95 frame, long-frame share) in
automated evidence, and Chrome DevTools Performance/traces via CDP.

## 9. Selection rules

1. Check existing dependencies and design system first; do not add a second engine for the same job (shadcn/Tremor/Mantine often share Recharts).
2. Choose by volume and update frequency: SVG ~1k–5k marks comfortable; Canvas ~10k–50k; WebGL/WebGPU 50k–millions; tables <1k native, 1k–50k TanStack/AG, 50k+ server pagination or Glide.
3. Choose by deliverable: standard dashboard → ECharts/Chart.js/Recharts/shadcn; React design system → shadcn/Mantine/MUI X; bespoke/publication → D3/visx/Observable Plot/Vega-Lite; high-frequency time series → uPlot/Lightweight Charts; scientific → Plotly.js; node editor → xyflow/X6; network exploration → Cytoscape → Sigma/G6; 3D relationship graph → 3d-force-graph (with WebGL/no-GPU fallback check); maps → MapLibre/Leaflet/deck.gl; 3D → Three/R3F/Babylon/Cesium; whiteboard → tldraw/Excalidraw/Konva/Fabric; creative effects → uilayouts/Motion.
4. Check licence and compliance before adoption: ApexCharts, Highcharts, Mapbox GL v2, tldraw, JointJS+, GSAP, MUI X Pro/Premium, AG Grid Enterprise, SciChart all need review; do not reuse stale MIT claims.
5. Maintenance and testability: check recent release/commit/issues; fixed-fixture screenshots, keyboard/a11y, SSR/static export, CSP compatibility, qiankun/micro-frontend lifecycle cleanup.
6. Bundle and performance: gzip size, tree-shaking, resize/hydration/cleanup, memory/frame budgets on no-GPU machines.

## Sources

- 2026-12-17 web/GitHub survey saved in the maintainer session: AdminLTE, TanStack Charts docs, Exa, awesomedataviz, TT Lab Blog, wpDataTables, usedatabrain, ahadigit, LobeHub pick-library, SciChart/ABTSoftware benchmark, Position Is Everything, awesome-alternatives/Argusic/rottenwifi, AdminLTE data grids, gigazine ChartGPU, Best of JS/Git Stars, GitHub `vasturiano/3d-force-graph` and `ui-layouts/uilayouts` READMEs, stats-gl/stats.js docs, SciChart/MDPI/LunaStack/BenchLines rendering-scale references. Re-check before adoption.
