# Frontend performance, caching and observability (W9, W12, W13, W14, W16)

Reference only: read when a frontend slice touches performance budgets, caching, bundle
size, error monitoring or observability. Project gates and QA symptoms remain authoritative.

## Core Web Vitals (W9)

- **Thresholds (P75, not the average):** LCP good ≤ 2.5 s (≤ 4 s needs improvement, > 4 s
  poor); CLS ≤ 0.1 (≤ 0.25); INP ≤ 200 ms (≤ 500 ms). FID was retired in March 2024 and
  replaced by INP, which measures the whole session's worst interaction (input delay +
  processing + presentation).
- **Collection:** `web-vitals` `onLCP` / `onCLS` / `onINP` / `onFCP` / `onTTFB`; send with
  `navigator.sendBeacon` (fallback keepalive fetch); include the metric `id` to dedupe;
  sample 10–20% on high-traffic sites; CLS and INP are final only when the page is hidden.
- **Peaks toolkit:** `peaks web metrics --json` returns official web-vitals LCP/CLS/INP for
  the current `peaks web open` page (observed numbers only, never fabricated zeros).
  Generate a production reporter with `peaks perf vitals script --endpoint <url>
  --format module|iife --out <path>` (module format requires `web-vitals` as a production
  dependency in the target project; IIFE embeds the pinned bundle), and summarize field
  JSON/JSONL by p75 + official rating with `peaks perf vitals summary --input <file> --json`.
  These are measurement inputs, not a quality-gate pass; a missing observation is a gap.
- **LCP has four parts:** TTFB → resource load delay → resource load duration → element
  render delay; locate the part in DevTools first. Fixes: SSR/ISR/Edge for TTFB; preload
  the LCP resource with `fetchpriority="high"`; `preconnect` / `dns-prefetch`; AVIF/WebP with
  `srcset`/`sizes`; never hide the LCP element behind a client-only component. Example:
  4.2 s (600/1800/1500/300 ms) → 1.0 s (200/100/400/300 ms).
- **CLS:** images and iframes always carry width and height or `aspect-ratio`; fonts use
  `font-display: optional` or a `size-adjust` fallback; reserve space for ads and skeletons;
  never insert a banner/overlay above the LCP area asynchronously.
- **INP:** break long tasks (> 50 ms); use `scheduler.yield()` (Chrome 129+) with a
  `setTimeout` fallback; React `useTransition` separates urgent input from heavy render
  (example 600 ms → 80 ms); virtualise long lists (`@tanstack/react-virtual`); move
  third-party scripts to a Worker (Partytown); `memo`/`useCallback` only where measured.
- **Monitoring and alerts:** split P75 by page, device, region and release; alert when
  mobile-home LCP P75 > 3000 ms or site INP P75 > 300 ms for 10 minutes. Lab data
  (Lighthouse) is not field data (CrUX); ranking uses field data.
- **Release checklist:** Lighthouse performance/accessibility ≥ 85, preload and
  `fetchpriority`, image dimensions, no late CLS insertions, no > 200 ms long tasks, field
  dashboard ready.

## Cache strategy (W12)

- **Layers:** browser memory/disk → Service Worker/Push cache → CDN edge → origin. Frontend
  controls HTTP headers, SW and CDN rules.
- **Header semantics:** `no-cache` still caches but revalidates each time; `no-store` caches
  nothing; `immutable` skips revalidation; `s-maxage` overrides CDN `max-age`;
  `stale-while-revalidate` serves stale while refreshing; ETag is byte-level and wins over
  second-level `Last-Modified`.
- **Golden policy:** `index.html` → `no-cache, must-revalidate`; hashed JS/CSS/images/fonts
  → `public, max-age=31536000, immutable`; `/api/*` → `no-store` or
  `private, max-age=0`; favicon 86400; old unhashed static 300; SPA fallback
  `try_files $uri /index.html`.
- **Fingerprints:** `hash` changes for the whole project, `chunkhash` per chunk,
  `contenthash` only when file content changes — use `contenthash`; Vite defaults to it;
  Webpack uses `[contenthash:8]` plus `runtimeChunk: 'single'` to avoid a runtime change
  snowballing every filename.
- **CDN:** do not include `Authorization` in the cache key; TTL priority is
  `s-maxage` > `max-age` > CDN config > default; common pair `s-maxage=86400,
  max-age=31536000`; release purges HTML only, never hashed assets.
- **Service Worker:** use for PWA/offline or complex resource policy, not for a normal
  business site without a team that knows it. Workbox strategies: CacheFirst (fonts),
  NetworkFirst with `networkTimeoutSeconds: 3` (APIs), StaleWhileRevalidate (images).
  Update needs all three: `skipWaiting()`, `clients.claim()` in `activate`, and a
  registration-side `updatefound`/`statechange` refresh prompt.
- **Data-layer cache:** SWR (`revalidateOnFocus`/`Reconnect`, `refreshInterval` 30 s,
  `dedupingInterval` 2 s) or React Query (`staleTime` 30 s, `gcTime` 5 min) complements
  HTTP caching: HTTP decides whether to send a request; the data layer decides how to
  share, use and refresh the result.
- **"Users still see an old version after release" SOP:** browser layer (clear cache /
  hard reload) → CDN (`curl -I` for `X-Cache`/`Age`, purge HTML) → SW (check/unregister) →
  origin (`curl` with `Pragma: no-cache`, check deployment) → local proxy/intranet gateway →
  ISP cache (switch network). Also listen to `pageshow` with `persisted` for bfcache; avoid
  `unload`, long-lived IndexedDB and WebSocket keeping pages alive.

## Bundle analysis and slimming (W13)

- **Measure first:** `rollup-plugin-visualizer` (Vite), `webpack-bundle-analyzer`
  (`defaultSizes: 'gzip'` for Webpack/Rspack), `source-map-explorer` for the truest
  per-package cost. Read gzip/brotli size, per chunk, sorted by `node_modules`.
- **Tree-shaking prerequisites:** ESM source; dependency declares `sideEffects: false` (or
  an exact list); output keeps ESM; production mode. Any missing and shaking fails silently;
  a wrong `sideEffects: false` deletes intentional side effects.
- **Six failure causes:** CommonJS dependency; top-level side effects (register/global
  init); whole-library default import (lodash about 70 KB+ gzip; named imports may still
  pull all); decorators / old antd v3–v4 needing `babel-plugin-import` (antd 5, MUI 6 are
  CSS-in-JS/on-demand); missing `sideEffects` field; barrel files (`export *` keep everything
  with any side effect) — Next 13+ has `experimental.optimizePackageImports`; flat imports
  are best.
- **Common swaps:** lodash → lodash-es or a subpath; moment (~70 KB with locale) → dayjs
  (~7 KB) / date-fns (~2 KB per function), or `IgnorePlugin` to drop `./locale`; wildcard
  icon imports > 1 MB → direct paths or `unplugin-icons` (on-demand generation).
- **Splitting and polyfills:** route-level `React.lazy` + Suspense (largest gain; App Router
  does it automatically); lazy heavy modals/charts; vendor `manualChunks`; keep about 5–10
  chunks. Tighten `browserslist`; `@babel/preset-env` `useBuiltIns: 'usage'` with corejs 3.37;
  never hand-import `core-js`; avoid `polyfill.io` after its 2024 compromise — use cdnjs
  polyfill or self-host.
- **CSS and maps:** PurgeCSS for unused CSS (Tailwind 3+ JIT does not need it); `critters`
  inlines critical CSS for first screen; production `sourcemap: 'hidden'` /
  `hidden-source-map`, upload to Sentry then delete `.map` — a public `source-map` exposes
  source via the `sourceMappingURL` comment.
- **7-step SOP:** find top 5 in the analyzer → check tree-shaking → replace large libraries
  → on-demand imports → code splitting → polyfill tightening → hidden source map.

## Error monitoring with Sentry (W14)

- **Four signal classes:** JS errors (`error`, `unhandledrejection`); resource load failures
  (must listen at capture phase: `addEventListener('error', handler, true)`); API errors
  (fetch/XHR, e.g. `!res.ok || cost > 3000`); performance metrics (web-vitals).
- **Production init:** `environment: import.meta.env.MODE`; `release` must match the uploaded
  source maps; `tracesSampleRate` 0.05 in production (0.01–0.1) and 1.0 in development;
  `replaysSessionSampleRate` 0.01 and `replaysOnErrorSampleRate` 1.0, with
  `maskAllText: true`, `blockAllMedia: true`. Never use `tracesSampleRate: 1.0` in production.
- **Privacy and noise:** `beforeSend` does only synchronous filtering/redaction (remove
  cookies, IP; never await or write IndexedDB); `beforeBreadcrumb` filters `console.log`;
  `ignoreErrors` (chunk-load failures, `top.GLOBALS`), `denyUrls` for extensions/third
  parties; `sendDefaultPii: false`; rewrite URL tokens to `***`; get user consent before
  init. `ErrorBoundary` at root and router wrapper; `setUser` only internal id, never email
  or phone; tags/context for flags/order id, not amounts.
- **Source map pipeline:** `sentry-cli releases new` → `set-commits --auto` →
  `upload-sourcemaps --url-prefix "~/assets"` → `finalize` → `deploys new --env production`
  → delete `.map` before uploading to CDN; CI uses `getsentry/action-release@v1`.
- **Debugging missing symbols:** check the release's file list (`releases files VERSION
  list`) → SDK release equals uploaded release → `url-prefix` matches the CDN path → hidden
  map has no `sourceMappingURL` → `dist` value; use custom `event.fingerprint` to merge
  similar errors.
- **Alerting template:** new issue > 50 in 5 minutes; 5-minute error rate > 3× last week;
  same fingerprint > 100 in 5 minutes; critical API p95 > 3 s for 10 minutes; new release
  error rate > 2% (rollback trigger). Escalation: Slack → 5 min on-call → 15 min team lead
  → 30 min manager.
- **Cost and sampling:** daily sampled events decide SaaS vs self-hosted (> 10 million/day
  self-hosted; sampling rate of 100× is a bill of 100×).

## Frontend observability (W16)

- **Three pillars:** logs (a point — what happened), traces (a line — where it was slow,
  aggregated by trace), metrics (a surface — trend, cheapest). They must link
  Metric → Trace → Log.
- **Why frontend tracing:** one "checkout failed" crosses 5 micro-frontends, 3 BFFs and 8
  services; frontend sees only `fetch 500 / 8.4 s` until a trace id shows the full flame
  from click to SQL.
- **Logs:** structured fields (event name, userId/orderId, traceId, sessionId); sample by
  level (error 100%, warn 50%, info 10%); never raw `console.log`.
- **Traces:** `@opentelemetry/sdk-trace-web` + fetch/XHR instrumentation + OTLP HTTP
  exporter + context-zone; resource attributes `service.name`, `version`,
  `deployment.environment`; `BatchSpanProcessor` (`maxQueueSize: 100`,
  `scheduledDelayMillis: 5000`); `propagateTraceHeaderCorsUrls` injects `traceparent`;
  manual spans call `recordException` and set status 2=ERROR.
- **Metrics:** web-vitals LCP/CLS/INP plus business histograms (`checkout.duration`) and
  counters (success/failure by region/errorCode).
- **End-to-end propagation:** W3C `traceparent: 00-<16-byte trace-id>-<8-byte span-id>-01`;
  backend continues spans via OTel/Sleuth; CORS must allow the `traceparent` header. A
  frontend trace that stops at the API gateway is not tracing.
- **Sampling:** head sampling (`TraceIdRatioBasedSampler(0.05)`) can drop error traces; tail
  sampling in the Collector: `decision_wait: 10s`, `num_traces: 50000`, keep errors 100%,
  latency > 1000 ms 100%, probabilistic 1%. Sampling rates multiply across tiers
  (5% × 5% = 0.25%) — use one tier or coordinate the rate.
- **Transport and privacy:** direct SaaS, a collector gateway (recommended for medium teams:
  redaction/sampling in one place) or Collector + Tempo/ClickHouse. Redact `http.url`
  tokens, delete `user.email` and raw payloads, drop IP in the Collector.
- **Dashboards:** at least user groups, business funnel, anomaly hotspots by
  release/region, slow requests top-N, canary vs stable. Case: "Shenzhen 4G checkout 8.4 s"
  trace showed DNS 600 ms + TLS 400 ms + payment-service 6.5 s → SQL 6.2 s full scan.
- **Rules:** three pillars must interlock; frontend trace reaches the backend; CORS allows
  `traceparent`; sampling consistent; tail sampling keeps critical and error traces; OTel
  first; redact attributes in the Collector; flag variations go into spans.

## Checklist

- Field (P75) Web Vitals dashboard has page/device/region/release slices and alert
  thresholds; release checklist applied.
- HTML is `no-cache`; hashed assets are 1-year immutable; CDN key excludes
  `Authorization`; SW update triple present if SW is used.
- Bundle analyzer run before and after; tree-shaking prerequisites checked; hidden source
  map uploaded and deleted.
- Sentry release == uploaded sourcemap release; sampling rates and PII redaction reviewed;
  alert escalation written.
- `traceparent` propagates end-to-end through allowed CORS headers; Collector redacts PII
  and samples with tail policy.

## Anti-patterns

- Optimising without measuring, or reporting an average instead of P75.
- `tracesSampleRate: 1.0` in production or `sendDefaultPii: true`.
- Serving `.map` files from the CDN.
- Refreshing hashed assets on every release instead of only HTML.
- A `console.log` flood or model self-score passed off as observability/evidence.

## Sources

Maintainer's collected articles (2026-12-16): 前端工程化 W9 Core Web Vitals 实战, W12 前端缓存策略全景,
W13 Bundle 分析与瘦身, W14 前端错误监控与上报, W16 前端可观测性.
