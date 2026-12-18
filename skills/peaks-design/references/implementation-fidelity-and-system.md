# Measured fidelity diff (advisory)

How close is the implementation to the design draft? This reference answers that with a
measured pixel diff plus a hotspot map, and it is advisory: the diff never changes a
critique score, a design gate or a verdict.

## When to use it

- A design draft (PNG) exists and the built page is in front of you — before accepting a
  page, or while deciding whether a second polish round is worth it.
- A before/after pair: the old screenshot against the new one, to prove an edit moved the
  right pixels and left the rest alone.
- Inside `peaks design critique --design <png> --url <url>` when the judged score should be
  read next to a measured mismatch.

Do not use it as a gate. A 0.4% mismatch on a photograph is not a defect, and a 6% mismatch
on a font fallback is often one fix. The number points at where to look; the person decides.

## What it measures

- The two PNGs decode to RGBA and are compared by `pixelmatch` (OKLab distance, default
  threshold `0.1`, anti-aliasing ignored). The mismatch is `diffPixels / totalPixels`.
- Verdict bands are advisory: `identical` = 0, `close` < 1%, `divergent` >= 1%.
- The image is split into a grid (default 8 columns x 4 rows) and the top five cells by
  diff pixels are reported. Each cell carries `diffPixels` and its `share` of the total
  mismatch, so "the hero block moved" is a coordinate, not a hunch.
- `--fit none|expected|actual` handles a size mismatch. `expected` resizes the actual
  screenshot to the draft's size with a pure nearest-neighbour pass; `actual` resizes the
  draft to the screenshot. The resize used is recorded as the result's `fit`. With `none`,
  different sizes are refused (`DESIGN_DIFF_DIMENSIONS`) instead of guessed.

## How the LLM runs it

The person never types the command. When they say "does this match the design?", run:

```
peaks design diff --project . --expected design/draft-<page>.png --actual design/build-<page>.png --json
```

- Default output: `design/diff-<yyyy-mm-dd>/` with `diff.png`, `report.md`, `report.html`
  and `result.json`. `--out <dir>` overrides; the directory must stay inside the project.
- Exit 0 means the comparison completed — whatever the verdict. Exit 2 is a usage,
  unreadable or format refusal (`DESIGN_DIFF_UNREADABLE`, `DESIGN_DIFF_FORMAT`,
  `DESIGN_DIFF_DIMENSIONS`, `DESIGN_DIFF_DECODE`, `DESIGN_DIFF_USAGE`), and a refusal
  writes no report.
- The report is a single screen: mismatch %, verdict, dimensions, fit, diff image path and
  the top cells. `report.html` is self-contained; the three images are embedded only while
  they fit the shared embed cap, and an over-cap pair keeps its paths with a named note.

## Reading the result back to the person

1. Say the mismatch and the verdict in one line, with the size: "4.00% differs at 400x200."
2. Name the hottest cell(s) in page terms (top-left hero, header, sidebar), not only as
   coordinates.
3. Fix the cause the hotspot implies — move the block, correct the type scale, restore the
   shadow — then re-run the diff and report the new number. Do not mix unrelated polish into
   the same round; the diff cannot attribute a change to a cause.
4. If the mismatch is dominated by anti-aliased text edges, say so instead of restyling.

## Inside the design critique

`peaks design critique ... --design <png> --url <url>` renders the URL at the draft PNG's
own width and height, saves that screenshot, runs the same diff and adds a "Measured fidelity
(pixels)" section to the Markdown and HTML reports. It requires `--url`; without it the run
refuses with `DESIGN_CRITIQUE_DESIGN_REQUIRES_URL`. A failed render becomes a named blocked
section (`DESIGN_CRITIQUE_URL_*`), never a pass, and the pixel section never changes the
judged score or the three directions.

Artifacts land in `design/fidelity-<yyyy-mm-dd>/actual.png` and `diff.png`.

---

## Prototype → frontend code, and the fidelity loop

This is the shared method when a prototype (an HTML page, a screenshot set, a Figma export)
must become a working frontend surface, typically React. `peaks-design` owns the direction
decision and the fidelity acceptance; `peaks-ui`/`peaks-rd` own the implementation.

## Set the expectation first: fidelity is measured, not promised as 100%

A browser-rendered HTML prototype and a React implementation do not share a rendering stack.
Component libraries, font loading, shadow rasterisation and antialiasing differ by engine and
OS. "100% pixel-identical" is therefore not an honest promise, and chasing it wastes the
fix loop. The contract this workflow targets instead:

- **structure**: the same regions, hierarchy and component boundaries (geometry anchors);
- **tokens**: every token the prototype uses exists in the project and is applied (no
  hard-coded colour/space/type values);
- **states and interactions**: empty / loading / error / no-permission / over-limit, plus the
  prototype's interactions, are implemented;
- **pixels**: a measured mismatch budget per stable section, with every above-budget hotspot
  either fixed or explicitly explained as an engine difference.

Say this to the person once, in one sentence, before touching code. It prevents "it is not
100% so it failed" from becoming the review outcome.

## Large prototypes: section, don't full-page diff

1. Split the prototype by semantic section (header, sidebar, KPI row, table, detail panel) at
   one documented viewport width. A single full-page diff of a 4000px page aligns nothing.
2. Record the viewport (width, height, deviceScaleFactor = 1) in the design contract; every
   later capture uses it.
3. Capture the prototype and the implementation at the SAME viewport. The prototype is a
   static file; serve it loopback-only (the fidelity oracle already does this) and give the
   implementation its running URL.

## Inventory before implementation

Read the prototype and write a short inventory (it becomes the implementation brief):

- tokens: colour, type scale/weights/line-height, spacing ladder, radius, shadow, motion;
- regions and component boundaries, with the repeated ones named once;
- states and interactions the prototype shows, plus the states it omits (the five above);
- data shapes the regions imply.

Then map, in a table: prototype token → project token; prototype element → component
(`<button class="primary">` → `Button variant="primary"`); repeated block → component with
props; one-off layout → page composition. Unknown mapping is a decision to surface, not a
silent invention.

## The fidelity loop (per section)

1. Implement the section through `peaks-ui`/`peaks-rd`; a design request never edits `src/**`
   from this skill.
2. Geometry first: `peaks design fidelity --prototype <file> --implementation <url>` compares
   anchors and spacing tokens at the viewport; fix structural mismatches before pixels.
3. Pixels second: `peaks design diff --expected <prototype-section.png> --actual <impl.png>`
   reports mismatch %, an 8×4 hotspot grid and the top regions.
4. Judgement third: `peaks design critique --url <impl-url> --design <prototype-section.png>`
   adds the measured pixel section to the 8-dimension critique.
5. Feed the top hotspots back into the fix step; re-measure the same section only. A hotspot
   is a direction, not a verdict — group hotspots by cause (spacing, type, colour, asset)
   before editing.
6. Accept the section when structure/tokens/states pass and the pixel mismatch is at or below
   the contract's budget, or every remaining hotspot is documented as an engine difference.

## When the request is "design a UI", not "restore one"

Use `directions.md` (six named directions in the full lane, three in the fast lane): propose
them, let the person pick, then run the same inventory → implementation → fidelity loop. The
direction step replaces the prototype inventory; everything else is unchanged.

## What the person sees

The LLM runs every command. The person speaks the request or picks a direction; the review
surface is the critique/diff HTML with expected / actual / diff and the hotspot list, not raw
CLI output.

---

## Design system methodology — variables, components, templates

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
