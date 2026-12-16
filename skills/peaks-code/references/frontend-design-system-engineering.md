# Frontend design-system engineering — tokens, components, docs, visual regression

Use when a frontend requirement builds or changes a shared component library or design
system, or when planning the frontend part of an architecture note. Reference only: the
project's stack, design contract and gates decide. It adds no CLI verb.

## A design system is five layers, not a component package

1. **Figma sync** — design tokens have one trusted source in the design file.
2. **Theme and tokens** — colour, spacing, type, shadow.
3. **Components** — Button, Modal, DataTable,…
4. **Docs site** — usage, API, design principles.
5. **Governance and adoption** — coverage, contributions, documentation.

Only layer 3 is a "component library", not a design system.

## Token layers and pipeline

- **Global tokens:** raw values, no meaning — `blue-500 = #2563EB`, `spacing-4 = 16px`.
- **Alias tokens:** semantic, tied to business meaning — `color-primary → blue-500`,
  `color-danger → red-500`, `space-section → spacing-4`.
- **Component tokens:** the finest layer — `button-primary-bg → color-primary`,
  `button-primary-padding-x → space-section`.
- Business code references alias or component tokens only, never global tokens directly;
  changing the skin edits one layer.
- One source builds many targets (CSS variables, TypeScript constants, SCSS, iOS, Android)
  with a token compiler (Style Dictionary is one example). One colour change updates every
  platform on the next build.
- Token files sync from Figma (for example with the Tokens Studio plugin) into the
  repository; never maintain a hand-written second copy — it drifts from the design file
  within a week.

## Monorepo layout and package boundaries

- Packages: `tokens` (source and compiled outputs), `icons` (SVG compiler), `ui`
  (components), `docs` (docs site), `examples`; intra-repo dependencies use `workspace:*`.
- A component library does not carry business logic, a global store, network requests,
  router navigation or hardcoded translations. It accepts props and emits callbacks; the
  business side owns those concerns.
- Changesets manage independent versions and changelogs per package; a breaking change
  must be a major bump.

## Component library routes

- **Headless (Radix UI / React Aria / Headless UI):** behaviour and accessibility (ARIA,
  keyboard, focus trap) without styles; styles come from the theme layer. Good for an own
  design system with strong differentiation and a small bundle.
- **Styled library (Ant Design / MUI / shadcn-ui):** fast to a usable UI. Deep
  customisation of Ant Design or MUI is costly; shadcn-ui copies source into the repository
  (Radix + Tailwind template) and is fully editable.
- **Self-built:** tokens + headless primitives + a theme layer (for example Radix Slot with
  a class-variant helper). Suits long-term investment, a strong brand and reuse across
  several businesses.
- Headless primitives + tokens usually survive business iteration better than deeply
  customising a large component library whose major upgrades can break overrides.

## Theming and SSR

- Prefer CSS variables (`:root[data-theme='light'|'dark']` with `--color-bg`,
  `--color-text`, …) and switch `document.documentElement.dataset.theme`. Zero re-render
  and SSR friendly.
- Do not put the global theme in React Context: every consumer re-renders on each switch.
- In SSR frameworks (Next.js, Nuxt), inject a tiny inline script in `<head>` that reads the
  stored theme and sets `data-theme` synchronously; otherwise the first paint flashes the
  wrong theme (FOUC).

## Storybook and the docs site

- Every component has a `.stories` file covering variants, sizes and states (loading,
  disabled, error), with controls and actions; enable the a11y addon so each story runs
  contrast and accessibility checks.
- Docs site options: VitePress, Nextra, Docusaurus, or Storybook autodocs. Whatever the
  tool, the key elements are: copy-pasteable demo code (not only screenshots), an API table
  generated from TypeScript types, and a design-principles page (how and when to use
  colours, spacing, type and components).

## Visual regression testing (VRT)

- Human review of many component changes misses visual drift; VRT screenshots, compares
  and highlights differences.
- Options: Chromatic (Storybook-integrated SaaS; run only changed stories in CI; needs git
  history) or Playwright Component Testing snapshots (self-hosted; generate the baseline
  once with `--update-snapshots`, compare on each PR, upload the diff artifacts when the job
  fails).
- VRT is enforced in CI, not an optional local script.

## Cross-platform reuse and governance

- One token source can emit web CSS variables, React Native StyleSheet objects, iOS Swift
  and Android XML; one design change propagates to every platform on the next version.
- Adoption metrics: component coverage (for example ≥70% of business UI uses design-system
  components, from static import scanning), contribution rate (for example ≥3 business PRs
  per quarter, from git log), design-contract consistency (≈80% of designs use tokens, from
  Figma plugin checks), downstream upgrade rate (business upgrades within a month).
- A design system with no usage metrics is self-indulgence.
- The contribution guide states how to propose a component (issue → review → implement),
  which component types are refused (heavily business-coupled), and how designers take part.

## How this fits the code lane

- In the technical-design step, use this method when the requirement touches a shared
  component system or a multi-package frontend workspace. A single-page change uses the
  existing frontend workflow and design contract.
- Record the chosen route (headless / styled / self-built), token pipeline and theme
  strategy in the decision record; `peaks design check`, browser evidence and the QA gates
  remain authoritative.

## Sources

Maintainer's collected article (2026-12-16): 前端工程化第十七周: Design System 工程化：Monorepo + Storybook +
文档站 + 视觉回归.
