# Token families

Three style baselines that carry a point of view. They are starting directions,
not a universal variable set: pick one, then let the project's `DESIGN.md`
override its accent with the real brand colour. Every family ships a light and a
contrast-checked dark set.

## How to choose

- **paper-editorial** — content, reading, brand narrative. Not for dense data
  tools.
- **product-calm** — SaaS, dashboards, settings, tools. Not for a strongly
  narrative landing page.
- **poster-contrast** — marketing, launch and event pages, portfolio openers.
  **Hard rule:** never for admin, tables or long reading pages.

Record the choice in the project contract as `styleBaseline: <family>`. The fast
lane may reuse a recorded family without asking; otherwise the person picks.

## paper-editorial (magazine feel)

Light: bg `#F7F3EA`, surface `#FFFDF7`, text `#1E1B16`, muted `#5C554A`,
border `#E2D9C8`, accent `#B42318`, on-accent `#FFFDF7`.
Dark: bg `#171310`, surface `#211B15`, text `#F2EBDD`, muted `#B8AC98`,
border `#3A3128`, accent `#FFB088`, on-accent `#2A160C`.
Type: heading `"Source Han Serif SC", "Noto Serif SC", Georgia, serif`; body
`Inter, system-ui, sans-serif`. Scale: display 56/1.05 (−0.02em), h1 40/1.1,
h2 28/1.2, h3 20/1.3, body 17/1.65, small 14/1.5, caption 12/1.4.
Space (4pt): 4 8 12 16 24 32 48 64 96. Radius 2px. No shadows; use 1px rules
and paper tint. Motion: 150/200/500 ms, ease-out.
Anti-examples: gradient buttons, glassmorphism, glowing shadows; more than two
families; heading lighter than body; stacks of large rounded cards.

## product-calm (system feel)

Light: bg `#F7F8FA`, surface `#FFFFFF`, text `#111827`, muted `#6B7280`,
border `#E5E7EB`, accent `#2563EB` (**brand slot — override per project**),
on-accent `#FFFFFF`.
Dark: bg `#0B0F17`, surface `#121826`, text `#E5E7EB`, muted `#9CA3AF`,
border `#1F2937`, accent `#60A5FA`, on-accent `#0B0F17`.
Type: `Inter, "HarmonyOS Sans SC", system-ui, sans-serif` throughout; 32/1.2,
24/1.3, 18/1.4, 15/1.6 body, 13/1.5 auxiliary; `tabular-nums` for tables.
Space (8pt): 8 16 24 32 48 64 96. Radius: input 6, card 12, overlay 12.
Shadow: `0 1px 2px rgba(16,24,40,.06)`, hover `0 4px 12px rgba(16,24,40,.10)`.
Motion: 150/200/300 ms, ease-out; table rows and list items change colour and
border, never position.
Anti-examples: violet-blue gradients, coloured shadows, glassmorphism; every card
carrying icon + title + subtitle + button; radii that drift between 8 and 20.

## poster-contrast (point of view)

Light: bg `#F4F1E8`, ink `#111111`, paper `#FAF8F2`, accent `#FF4D00`,
accent-2 `#1B3BFF` (at most one more), on-accent `#111111`.
Dark: bg `#0E0E0E`, ink `#FAFAF7`, paper `#1A1A1A`, accent `#FF6A2A`,
accent-2 `#5B74FF`, on-accent `#0E0E0E`.
Type: display `"Archivo Black", "Arial Black", sans-serif`; body a neutral sans
18/1.5. One oversized headline per screen plus at most two type levels. Space:
8 16 32 64 128. Radius 0. No shadows — borders and colour blocks do the work.
Motion: 400–600 ms entrances, one signature move; 200 ms exits.
Anti-examples: three or more clashing colours, gradient-filled display type,
body copy in the display weight; using it on a table or form.

## Shared motion table

| Interaction | Value |
|---|---|
| Hover | translateY −2px, background −6%, 150 ms ease-out |
| Magnetic | 80px range, 30% offset, max 12px, damped spring |
| Dropdown | 120 ms open delay, 8px/200 ms, 300 ms close, shared hit area |
| Tilt | ±8°, perspective 1000px, scale 1.02, 300 ms |
| Scroll reveal | rootMargin −64px, 15%, 24px shift, 400 ms, 80 ms stagger, once |
| Sticky header | 80→64px, 200 ms, 12px blur |
| Smooth scroll | ~600 ms, 64px sticky offset |
| Back to top | 48px circle, 24px inset, 500 ms |
| Cursor | 12px dot → 48px ring, `pointer-events: none` |
| Spotlight | radius 240px, 15% centre opacity |

Always: `prefers-reduced-motion`, keyboard focus and operation, touch fallback,
fixed hit area.

## What is not a token

Gradients (see card L), decorative glows, emoji as section markers, and any
colour used in one theme only. Every colour must exist in both the light and the
dark block, and contrast must be checked before a value ships.
