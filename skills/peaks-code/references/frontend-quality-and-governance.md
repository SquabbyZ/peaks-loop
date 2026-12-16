# Frontend quality, ADR and technical-debt governance (W18, W19, W20)

Reference only: read when a frontend slice designs tests, records an architecture decision,
or plans debt migration. Project gates remain authoritative.

## Frontend test pyramid (W18)

- **Six layers:** type tests → unit tests (thousands, seconds) → component tests (hundreds)
  → integration tests (dozens, per PR) → E2E (a dozen core journeys, on main) → visual
  regression (1:1 with components). Lower layers are more numerous, faster and give the
  highest return.
- **Vitest:** native ESM, reuses `vite.config`, fast watch, Jest-compatible API. Coverage
  floor reference: lines 70 / functions 70 / branches 60 / statements 70 (v8 provider,
  include `src/**/*.{ts,tsx}`, exclude stories and `.d.ts`). Test pure functions, reducers
  and algorithms; skip one-line getters.
- **React Testing Library:** test what the user sees, not implementation details; selector
  priority `getByRole` > `getByLabelText` > `getByText` > `getByTestId`; async via
  `findBy`/`waitFor` (never `setTimeout`); `userEvent.setup()` (required since v14).
- **Mock at the network layer:** never mock `global.fetch` directly (high false-positive
  rate); use MSW 2: `setupServer`, `server.listen({ onUnhandledRequest: 'error' })`,
  `resetHandlers` after each test, `close` after all; one handler set shared by all tests.
- **Integration:** render several components with providers (`QueryClientProvider`,
  `MemoryRouter`) to verify a full flow such as checkout; about 10× faster than E2E with no
  browser overhead.
- **E2E:** Playwright for new projects (Chromium/WebKit/Firefox, tabs/iframes, process-level
  parallelism, Trace Viewer); do not migrate a working Cypress suite unless needed.
  Config: `retries: CI ? 1 : 0`, `workers: 4` in CI, `screenshot: only-on-failure`,
  `video: retain-on-failure`, `trace: on-first-retry`, projects chromium/webkit/mobile,
  `webServer` auto-starts the app; locators auto-wait, no explicit `waitForSelector`.
- **Visual and type tests:** `toHaveScreenshot` with `maxDiffPixels` tolerance; library
  authors use `expectTypeOf` (Vitest) to test the type contract as part of the API.
- **CI three tiers:** PR runs lint, type-check, unit + coverage, component in under 3
  minutes; main adds integration and E2E chromium in under 15 minutes; nightly (UTC 18:00 =
  Beijing 02:00) runs the full browser matrix and visuals.
- **Flaky-test SOP:** failing 2+ times in 10 runs → mark flaky, `test.skip` + `@flaky` so it
  does not block PRs → reproduce with `--retries=0 --repeat-each=20` → `show-trace` on the
  timeline → fix common causes (time/timezone with fake timers or `page.clock`, request
  order with `waitForResponse`, animation/scroll, overlapping elements with precise
  locator) → restore only after 50 consecutive green runs.
- **Coverage is not the gold standard:** 80% coverage with zero assertions is worse than
  50% with real assertions; baseline 70%, core modules (payment, auth, risk) 90%+; reviews
  check assertion density.

## Architecture Decision Records (W19)

- **What an ADR is:** the record of "why we decided this" — not a design document (how) and
  not a PRD (what); a snapshot at decision time (Michael Nygard, 2011). Frontend decisions
  are frequent and costly to reverse (bundler, state management, UI library, router, forms,
  tests); without ADRs every newcomer asks "why X and not Y" again.
- **Five-section template:** Status (Proposed / Accepted / Deprecated / Superseded by
  ADR-MMM, plus Rejected when needed), date, deciders; Context (business background,
  technical state, hard constraints); Decision (one-line choice and one-line reason);
  Consequences (benefits, costs, follow-up governance); Alternatives considered (why each
  was not chosen); References.
- **Rules:** always write the cost (an ADR with no cost is marketing); keep rejected
  options (they may become the right option when conditions change); never leave an ADR in
  Proposed forever (30-day limit to a decision).
- **Examples:** ADR-007 Webpack 5 → Rspack 1.x (cold build 158 s → target < 30 s, HMR
  8.3 s → < 1 s; cost 1–2 iterations of compatibility patches plus a week of learning;
  follow-up `perf-baseline.json` recorded weekly); ADR-012 new modules use Zustand 4.x
  alongside old RTK (zundo about 1 KB, new modules about 30% faster in estimate; cost: two
  mental models, revisit old-business ROI in six months); ADR-021 defer RSC for six months
  (a reverse decision that keeps a pilot and a review date).
- **Four-dimension weighted selection:** capability fit 35% / ecosystem maturity 25% / team
  mental cost 20% / migration cost 20% (example Rspack 4.30, Vite 3.65, Webpack 5 4.00). The
  score forces dimensions to be named so a buzzword does not decide.
- **Review meeting:** draft sent two working days ahead (Context/Decision/main
  Alternatives); ≤ 60 minutes, 5 minutes of background, challenge > presentation, no slide
  deck; decision reached in the meeting (Accepted/Rejected/re-review); update the document
  within 24 hours with objections recorded and announce it.
- **Storage:** `docs/adr/` with `template.md`, `README.md` index table and numbered
  `0001-xxx.md`; tools adr-tools / log4brains.
- **When:** introducing or replacing a core dependency, cross-team protocol, irreversible
  change (schema / URL / API version), a reverse decision. **Not for:** everyday refactors,
  UI tweaks, small bugs, "maybe someday"; granularity is a yes/no choice that affects code
  for six months or more.
- **Anti-patterns:** writing the ADR after the decision (mark it RDR); a sales pitch with no
  cost; overly fine granularity (ADR-152 `useState` → `useReducer`); Proposed forever.
- **Document chain:** ADR (< 1 page, why) → RFC / Design Doc (10+ pages, how) → PR links the
  ADR number; revisit the predicted consequences after six months.

## Technical-debt governance (W20)

- **Three debt types:** explicit (known, medium priority), implicit (exposed only when the
  environment changes, high), strategic (deliberately taken for speed, very high — it
  compounds: "validate first, refactor later" can become 80 hardcoded user ids for three
  years).
- **Measure before managing:**
  - Technical: ESLint warning trend, TypeScript strict error count, outdated dependencies
    < 10%, bundle size, test coverage, average build time, CI failure rate < 5%, zero
    circular dependencies (`madge --circular`), duplicate code (`jscpd`).
  - Business: new-hire onboarding time, MR review time, monthly incidents, weekly deploy
    frequency, feature lead time.
- **Baseline:** a monthly snapshot script records bundle size, TS error count, ESLint
  messages, coverage and so on as evidence of movement.
- **Five-step incremental migration:** baseline → red line (prevent new debt, more important
  than paying old debt) → area (directory/module with an owner per quarter) → automated
  codemod → measure and retrospect.
- **Red-line examples:** `no-restricted-imports` bans moment/lodash; `react/no-deprecated`
  error; `eslint-baseline --update` records existing debt, CI runs with the baseline so old
  issues do not fail and new violations do; new files must pass `ts-strict`, have tests,
  and new dependencies need approval.
- **PR discipline:** a single PR under 400 changed lines; one module per iteration; refactor
  PRs separate from business PRs and labelled "no behaviour change".
- **Codemods:** ast-grep (Rust, YAML patterns, lowest learning curve, first choice);
  jscodeshift (mature ecosystem, React codemods); ts-morph (TS compiler API when type
  information is needed). Example: moment → dayjs import/call/format rewrite with ast-grep
  `--update-all`. Automation covers about 90% for moment → dayjs and 80% overall; human
  review remains for class Error Boundaries, duration/timezone/locale, dynamic `require`,
  antd theme variables and internal style classes, Webpack 4→5.
- **Benefit example:** cold build 158 s → 28 s (-82%), HMR 8.3 s → 0.6 s (-93%), main
  bundle 1.8 MB → 480 KB (-73%), TS strict errors 1,247 → 0, CI 23 min → 9 min (-61%),
  coverage 38% → 71% (+33 pp); indirect: onboarding 5 days → 2, MR review 18 h → 6 h,
  monthly incidents 4 → 1.2, weekly deploys 8 → 22.
- **Reporting upward:** business language (stability, cost, efficiency), numbers over
  adjectives, always include risk and rollback (ADR id, feature flag instant rollback,
  compatibility layer for two iterations).
- **Anti-patterns:** big-bang rewrite (a six-month rewrite), unmeasured refactor (+1200 /
  -800 "looks better"), hidden refactor mixed into a business PR, endless migration with no
  deadline, treating a rewrite as governance.
- **Real path example:** React 16 → 18 in 7 weeks for one person (~35 person-days): week 1
  baseline (248 deprecated API uses) → week 2 red lines + ast-grep → week 3 16→17 (half a
  day) + 5% gray for 3 days → weeks 4–5 `createRoot` codemod + StrictMode double-call fixes
  → week 6 `useTransition` (INP P75 -42%) → week 7 remove enzyme, switch to RTL, archive
  ADR-024; shipped continuously, zero incidents, INP P75 280 → 162 ms.
- **Iron rules:** baseline snapshot; ratchet red lines only go down; incremental migration
  with codemods; every refactor PR separated and labelled; report with numbers and
  rollback.

## Checklist

- Test tiers and thresholds defined; PR/main/nightly tiers in CI; flaky SOP written; core
  modules have higher coverage.
- Settled choices have an ADR with cost and alternatives; Proposed has an owner and a
  deadline; PR links the ADR.
- Debt baseline recorded, red-line ratchet in CI, migration areas with owners, codemod vs
  manual boundary explicit.

## Sources

Maintainer's collected articles (2026-12-16): 前端工程化 W18 前端测试金字塔, W19 前端架构决策记录（ADR）,
W20 前端技术债治理.
