# Design system methodology — variables, components, templates

Reference only: translate this into the project's existing design contract (`DESIGN.md`) and
let `peaks design check` remain the gate. It gives the design lane a shared structure when
building or auditing a reusable UI system.

## Four layers

1. **Primitives (L1):** raw values only — `blue-600`, `gray-100`, `space-4`, `radius-m`.
2. **Semantic variables (L2):** where a value is used — `text/primary`, `bg/surface`,
   `border/default`, `feedback/danger`; a mode can swap the underlying primitive.
3. **Components (L3):** Button, Input, Card, Table, Modal; bind semantic names only.
4. **Page patterns (L4):** list, form, detail, exception states.

Rule: an upper layer references a lower one; never hardcode across layers. A component
contains no raw colour and a page contains no naked copy of a component.

## Variable layer

- **Colour scale:** steps 50–900 (8–12 steps; each step has a job: background, border,
  hover, pressed, text), plus accent and ink.
- **Semantic mapping table is the heart:** token / value / usage — for example
  `text/primary → 900`, `text/secondary → 600`, `text/disabled → 400`, `bg/brand → 600`,
  `bg/surface → 0`, `border/default → 200`, `feedback/danger → 500`.
- **Type scale:** seven steps, each with its line height paired — display 32/40, h1 24/32,
  h2 18/28, body 15/28, caption 13/22, overline 11/16; Chinese body line height 1.6–1.9,
  headings about 1.3.
- **Spacing:** multiples of 4; eight values 4 / 8 / 12 / 16 / 24 / 32 / 48 / 64. Small gaps
  inside a component, larger gaps between modules.
- **Radius and elevation:** three radius steps (xs 4 for tags, m 10 for cards, full for
  pills); elevation e1 card, e2 dropdown, e3 modal.
- **Naming formula:** `category / property / role / state` (for example
  `color/bg/brand/hover`, `color/text/danger/default`, `size/space/4`, `radius/card/m`).
  Slash grouping organises the library for free.
- **Modes:** light/dark (semantic layer inverts), compact/cozy, brand A/B, mobile/desktop
  (type and spacing scale) — swap a mode instead of editing components.

## Component layer

- Split what changes (property) from what does not (structure).
- Variant matrix: at most four attribute dimensions (for example type × state); use a
  boolean for presence (icon, badge), instance swap for icons/avatars/slots, and a text
  property for copy. Do not turn toggles into variants.
- Button anatomy: auto-layout container that hugs its padding, icon boolean/swap, label
  text, token gap; the height is set by padding, not a fixed number.
- **Do:** auto layout everywhere, semantic colours only, icons as separate components, a
  usage description on each component.
- **Don't:** groups instead of frames, raw hex values, nested component copies, names such
  as "按钮111".

## Template layer

Four page patterns cover most business pages: **list** (filter + table + pagination + batch
actions + empty state), **form** (sections + validation + sticky submit bar), **detail**
(info + tabs + timeline + side panel), **exception** (empty / loading / error / no
permission). Grid: desktop 12 columns / gutter 24 / margin 32; mobile 4 / 16 / 16; keep the
grid as variables.

## Component documentation — five fixed sections

1. **What it is:** one-sentence definition plus an all-variant overview.
2. **When to use:** 2–3 real scenarios with page screenshots.
3. **When not to use:** counter-examples are worth more than examples; name the alternative.
4. **Spec table:** size, spacing, type, states — all with variable names.
5. **Change log:** version, date, what changed, who is affected.

## Delivery and governance

Documentation, name alignment and release cadence make a design system survive. Treat it
as a product whose users are colleagues: changing a brand colour edits one primitive; adding
dark mode adds one mode; no component changes.

## Sources

Maintainer's collected article (2026-12-16): 一套能直接复用的 UI 规范Figma 变量 + 组件库.
