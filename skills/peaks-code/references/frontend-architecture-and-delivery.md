# Frontend architecture and delivery (W6, W7, W10, W11, W15)

Reference only: read during technical design when a frontend change touches a monorepo,
CI/CD, micro-frontends, rendering strategy or progressive delivery. Decisions become an
ADR; project gates remain authoritative.

## Monorepo (W6)

- **When:** strongly related multi-package repos benefit; unrelated projects do not.
  Mainstream combination: pnpm workspace + Turborepo + changesets (Nx has a steep learning
  curve; Lerna is fading; Rush is Microsoft-flavoured).
- **Layout:** `packages/` reusable libraries, `apps/` independently deployed apps,
  `tools/` internal tools; shared `tsconfig.base.json`; root `package.json` must be
  `"private": true`.
- **Workspace protocol:** during publish `workspace:*` becomes the exact version;
  `workspace:^` / `workspace:~` map to caret/tilde. Business libs prefer `workspace:*`,
  published component libraries `workspace:^`. `pnpm --filter` topology selectors:
  `pkg...` = package plus its dependencies, `...pkg` = package plus dependents,
  `...[origin/main]` = only changed packages.
- **Turborepo:** `turbo.json` v2 uses `tasks`; `dependsOn: ["^build"]` runs dependencies
  first; `outputs` is what cache restores (a missing output path is a cache hit with no
  artifacts — a high-frequency bug); declare `inputs` precisely; `dev` uses `cache: false`
  and `persistent: true`. Measured effect: three-package repo 28 s first run → 1.2 s warm
  → 25 s when shared changes → 6 s when only web changes; remote cache took CI from about
  10 minutes to 1 minute.
- **changesets (2.27+):** `pnpm changeset` writes a `.changeset/*.md`, merged to main, a
  Version Packages PR is opened, merging it publishes; config sets `baseBranch`,
  `updateInternalDependencies: "patch"`, and ignores apps not published to npm; workflow
  uses `changesets/action@v1`. Every package keeps an independent changelog; breaking
  changes force a major bump.
- **Shared config package:** `@my/config` exposes `./tsconfig/base.json` and `./eslint` via
  `exports`; packages extend it — one edit applies everywhere.
- **Pitfalls:** duplicated peer dependencies (install once at the root); subpath imports
  must be listed in `exports`; missing `outputs`; a changeset selecting an app (ignore it).
- **Iron rules:** no monorepo for unrelated projects; root private; `workspace:*` for
  internal; list all outputs; enable remote cache; declarative releases; shared config.

## CI/CD pipeline (W7)

- **Vocabulary:** CI = quality gate, main stays green; CD Delivery = build artifacts, deploy
  manually; CD Deployment = deploy automatically. dev/sit deploy automatically; prod needs a
  manual approval.
- **Four stages:** (1) quality gates — install, lint, typecheck, test in parallel;
  (2) build artifacts — matrix produces staging and production build; (3) deploy — dev/sit
  automatic, prod approved; (4) post steps — notifications, source map upload, Lighthouse
  regression.
- **Actions details:** always set `concurrency` to cancel duplicate runs; quality as a
  matrix `[lint, typecheck, test]` with `fail-fast: false` (2–3× faster than serial when
  pnpm cache is configured); set `retention-days: 7` on artifacts; secrets only from
  secrets. Never put secrets in `VITE_` / `NEXT_PUBLIC_` / `REACT_APP_` variables — they
  enter the bundle.
- **Deploy:** SPA usually goes to CDN + object storage (S3/OSS/R2); Vercel/Netlify are
  simple but slow in mainland China; SSR/Next standalone runs on Docker + K8s rollout;
  prod uses GitHub Environments + required reviewers.
- **Cache refresh:** purge only HTML; hashed JS/CSS never purged. Blue-green switches
  `index.html` to a new directory. Gray release via CDN edge function, gateway or client
  (example 5%). After deploy, run a smoke test (for example 5 times HTTP 200); auto-rollback
  on failure.
- **Post steps:** `sentry-cli releases new` → `files upload-sourcemaps` → `finalize`;
  production uses hidden source maps and deletes them from the CDN after upload. Lighthouse
  CI thresholds: performance ≥ 0.85, accessibility ≥ 0.9, FCP ≤ 2000 ms. Notifications with
  `if: always()`.
- **Caches to use:** pnpm store, Turborepo cache, Vite/Webpack filesystem cache, ESLint
  cache, Docker layer cache; reported CI time dropped from 7 minutes to 1 min 40 s.
- **Pitfalls:** missing `--frozen-lockfile`; secrets in public env prefixes; `index.html`
  cached for a year (release invisible); public `sourcemap: true`; production deploy without
  `concurrency: deploy-prod` and `cancel-in-progress: false` (parallel deploys roll the
  site back).

## Micro-frontends (W10)

- **First judgement:** 90% of "we need micro-frontends" is actually a Monorepo + shared
  component library need. Three questions — at least two "yes" before considering:
  (1) four or more independent teams (one team: no; 2–3: try Monorepo first);
  (2) different tech stacks must coexist (one React stack: no); (3) truly independent
  releases. Costs: poor dev experience, extra framework/runtime copies and messaging,
  complex release, hard cross-app debugging and source maps. Fewer than one third of real
  splits end up better.
- **Three schools:** aggregation (qiankun / micro-app: single-spa + sandbox); iframe
  enhanced (wujie: iframe + WebComponent, strongest isolation, slower first paint, not for
  old browsers); module sharing (Module Federation 2: runtime-shared modules, not a
  micro-frontend framework; best performance, weak isolation). Compare JS/CSS isolation,
  communication, migration cost and ecosystem.
- **qiankun:** `registerMicroApps` (name/entry/container/activeRule/props) + `start`
  (`experimentalStyleIsolation: true` avoids Shadow DOM breaking antd portals). Each child
  handles dynamic `publicPath` (`__INJECTED_PUBLIC_PATH_BY_QIANKUN__`), exports
  `bootstrap/mount/unmount`, builds UMD with CORS; Vite uses `vite-plugin-qiankun`. Traps:
  proxy sandbox cannot intercept third-party writes to `document`/`location` (leaks);
  `strictStyleIsolation` breaks portals; every route needs a basename.
- **wujie:** `@wujie/react` with props/sync/beforeLoad/activated; child barely changes
  (`window.__POWERED_BY_WUJIE__`, `$wujie.bus`); fits unmodifiable vendor systems and high
  isolation when a few hundred ms extra first paint is acceptable.
- **Module Federation 2:** host `remotes` points to `mf-manifest.json`; remote exposes
  `exposes` and `filename`; shared uses `singleton: true` + `requiredVersion`. Compared with
  MF1: standalone npm package, automatic TS types, runtime plugins, one-line dynamic remote,
  full Rspack support. Version negotiation failure loads multiple React copies and inflates
  the bundle.
- **Communication:** prefer props injection → event bus → shared store (worst). Never share
  a whole Redux store, pass functions in event payloads, or let a child mutate the host
  DOM. Login, permission, theme, i18n and the monitoring traceId are owned by the host and
  injected into children (with a `schemaVersion` in props).
- **Reverse scenarios:** one team → Monorepo + component library; 2–3 apps not independently
  deployed → Monorepo + routes; SEO/first paint critical → SSR monolith; only reuse → npm
  private packages; no experience on the team → do not start.

## Rendering strategies (W11)

- **Definitions:** CSR = empty shell + JS; SSR = full HTML per request; SSG = HTML at build
  time; ISR = SSG with background revalidation; RSC = component-level server rendering +
  streaming.
- **RSC vs SSR:** RSC is the component axis (which components run on the server); SSR is
  the page axis (whether this request produces HTML). They can coexist; RSC does not replace
  SSR.
- **Decision guide:** static content, rarely changing → SSG (Astro, Next export); display
  with periodic updates → ISR; highly interactive/personalised (admin, IM, SaaS, editors) →
  CSR; SEO + real-time data → SSR/RSC; large app with both → SSR + RSC.
- **CSR is still right for most business apps:** route-level lazy + Suspense, preload
  critical assets, first-screen skeleton. Reverse: marketing pages, product detail pages,
  content sites.
- **SSR cost:** hydration (serialised props, client re-execution, mismatch, INP killer);
  React 18 streaming SSR (`renderToReadableStream` + Suspense) sends fallback instead of
  waiting for the slowest query.
- **SSG:** Next `output: 'export'` + `generateStaticParams`; Astro ships zero JS by default
  and hydrates only islands. Pain: build time grows linearly with page count (10,000 pages
  can take 30 minutes); content updates need redeploy.
- **ISR:** `export const revalidate = 60` plus `revalidatePath` on a CMS webhook; it is lazy
  revalidation on request, not a timer.
- **RSC boundaries:** server components can be async and read env/files/DB, but have no
  state/effects/browser APIs/events; `'use client'` belongs near leaves — marking the root
  client drops no bundle size. Only serialisable values cross the boundary (not functions,
  Date, Symbol, class instances); server actions use `'use server'`. Common mistakes:
  root-level `'use client'`, passing functions as props.
- **Hosting:** Node (SSR/RSC), Edge (TTFB often < 50 ms but no Node APIs, ~128 MB memory,
  ~30 s timeout), static (SSG/CSR only).
- **Migration example:** Vite SPA → Next 14 App Router: LCP P75 3.8 → 1.6 s (-58%),
  client bundle 480 → 180 KB (-62%), ISR CDN hit 92%. Cost: learning curve (`use client`
  boundary PRs took half of a month's reviews), doubled hosting, harder dual stack traces;
  pure internal tools gain little.

## Gray release, feature flags and A/B tests (W15)

- **Three boundaries:** deployment gray (resource/gateway chooses which JS loads; rollback
  in minutes), feature flag (in-app if/else; rollback in seconds), A/B experiment (variant
  groups + metric comparison + significance; you read the conclusion rather than roll
  back). "Show a feature to 10% of users" is feature gray, not an A/B test.
- **Deployment gray options:** multiple version directories + nginx cookie/header `map`
  routing (stable, rollback edits config); gateway route by region header; service worker
  fetch control (most flexible but update traps make rollback hard — not for ordinary
  teams).
- **Flag platforms:** LaunchDarkly (SaaS reference; expensive by MAU), Unleash (open source
  self-hosted; good for medium teams), Flagsmith, in-house (large/compliance-heavy). Under
  about 50 people or overseas-first, LaunchDarkly is a reasonable start.
- **Three layers:** targeting rule (UID/email domain/region/device/version) → rollout
  percentage (0/5/25/50/100%, consistent by UID hash) → variant assignment (control/variant
  multi-variant). Business code only calls `flag.getVariation(userId)`.
- **Client SDK minimum:** fetch config at start + localStorage fallback + polling (for
  example 30 s) + synchronous evaluation (no network call in the render path) + consistent
  user hash `hashBucket(key:userId) % 100` + `navigator.sendBeacon` for exposure events.
  React wrapper via `useSyncExternalStore`.
- **Rollback timeline:** flag off at 9:00 after 10% rollout → 9:05 error rate 0.3% → 12%
  alert → 9:07 set 0% → SDK pulls within 30 s → 9:08 recovered; deployment gray rollback
  would take about 30 minutes. Prefer feature gray over deployment gray.
- **A/B test:** user-level consistent bucketing (never `Math.random()`); minimum sample
  `n ≈ 16·p(1-p)/(relative lift · p)²` — baseline 5%, detect 10% relative lift ≈ 30,400 per
  arm; watch long-term metrics (a popup +30% clicks but 7-day retention -8% is a trap); tag
  errors and events with variation (`Sentry.setTag('exp.xxx', variation)`).
- **Pitfalls:** frontend and backend bucket differently (share the hash or pass variation
  via header); stale flags (owner + expected removal date; platform weekly scan for flags
  unchanged for 30 days; CI lint marks deprecated); interfering experiments (one sensitive
  experiment per area at a time, or mutex layers).
- **Flag lifecycle:** Proposed ≤ 7 days (abandon if not wired) → Active (rollout < 100% ≤ 30
  days) → Permanent (full rollout ≤ 14 days, then remove the if/else) → Archived.

## State layering and scope (small-to-large)

Keep state where it is used; a global store is a container for truly shared state, not a
second business-logic layer. Apply this before reaching for a state framework:

- **Three layers** — local component state stays in the component; state read by two or
  more pages/components goes into the shared store; persisted/session state goes through
  the storage adapter. Put only the truly shared slice in the store (for example a
  mini-program store of ~60 lines with Proxy `state`, `get`/`set`/`subscribe`/
  `unsubscribe` is enough until a real need appears).
- **Paired lifecycle** — subscribe on mount/`onLoad`, unsubscribe on unmount/`onUnload`;
  a missing cleanup is a leak and can act on a destroyed page. Keep one source of truth
  and mutate through `set` with a small traceable log (who changed what) so a wrong
  update can be located.
- **Keep `set` cheap** — no expensive derived computation inside the setter; derive or
  debounce outside it. Do not auto-persist everything: choose the persisted fields
  explicitly and keep single-page temporary state in the page.
- **Escalate only on a trigger** — a framework for time-travel, middleware, complex
  module dependencies or multi-source async state is justified only when one of those
  appears. Record the trigger and a migration/rollback path; do not pre-pay complexity.
- **State test cases** — cover: two pages subscribe and one updates; unmount stops
  updates; re-entering the page reads current state; failed write keeps the old value;
  a circular/derived dependency is rejected or documented. “Shared state works” is not
  a test until the update and unsubscribe paths are verified.

Source: 《小程序全局状态管理：60 行 store 的实现》 (2026-12-14)
https://mp.weixin.qq.com/s/eURIncvOg-r1uA_H0pTTkA .

## How this fits the code lane

- Write one decision record per structural choice (monorepo or not; rendering mode;
  micro-frontend school; deployment gray vs flag), with rejected options and reversal
  trigger. Put the decision in the dispatch brief before RD starts.
- Add the rollback path, feature flag owner and expiry, and CI gate list to the QA/release
  checklist.

## Sources

Maintainer's collected articles (2026-12-16): 前端工程化 W6 Monorepo 实战, W7 前端 CI/CD 流水线设计,
W10 微前端方案选型与落地, W11 渲染策略选型, W15 灰度发布与 A/B 测试.
