# Design critique protocol — score, three directions, before/after

Use this when the person says a page is ugly, looks like a beginner made it, or asks
"how do I make this better?" and a screenshot can check the answer. The point is not
to add more rules. The point is to make the judgment **visible, comparable and
choosable** for someone who is not a designer.

This protocol is **advisory**. It never turns a page into a pass, and it never
replaces the design contract, the G1/G2/G3 gate, or the person's choice.

## When to use

- "这个页面很丑 / 看起来像初学者 / 帮我美化 / 设计评审 / 给我一个方向".
- A screenshot exists (desktop and, when relevant, phone), and the question is
  "what is wrong and what should I change first?"
- The person cannot name the problem in design vocabulary, only in outcome
  ("it feels off", "the boss says it is ugly").

Do not use it for a code-behaviour bug, a missing feature, or a page that is
already good. Say the page is good and stop; do not redesign for the sake of a
deliverable.

## What makes it intuitive

The person should see, in one screen:

1. **A score** — one number, with the eight dimensions that produced it.
2. **Three findings** — the three biggest gaps, each with a visible observation.
3. **Three directions** — conservative / balanced / bold, each with its changes,
   trade-offs and expected score.
4. **A before/after checklist** — what changes in the chosen direction.

They pick one. They never have to read a rule catalogue, a list of 47 findings, or
a design essay. The LLM runs the commands and writes the report; the person only
chooses.

## The eight dimensions

Score each 1–5. Every score needs one visible observation or one measured fact;
a score without evidence is not allowed.

| Dimension | What it judges | 5 looks like | 2 looks like |
| --- | --- | --- | --- |
| **Hierarchy** | What the eye sees first, second, third; is that the intended priority? | One clear primary object; secondary and tertiary layers; the eye lands where the task starts | Everything has equal weight; cards, titles and actions compete |
| **Spacing** | Scale, grouping, breathing room, rhythm | One spacing scale; related things close, unrelated things apart; consistent card/gap rhythm | Arbitrary margins; cramped groups; uniform padding everywhere |
| **Type** | Scale, weight, line length, line height, readability | 3–5 intentional sizes; weight contrast; readable measure and line height | Default sizes; too many weights; long lines; headings that do not separate |
| **Color** | Roles, contrast, semantics | One background, one foreground, one accent; color means state or emphasis, not decoration | Rainbow of accents; color used for every card; weak or noisy contrast |
| **Alignment / grid** | Edges, columns, baselines, optical alignment | A visible grid; edges line up; optical corrections where needed | Mixed left/center alignment; cards off by a few pixels; no column logic |
| **Density** | Information per screen, appropriate to the page type | Dashboard dense but scannable; marketing page calm; density is a choice | Everything dense (dashboard) or everything airy (tool); no page-type logic |
| **States** | Empty, loading, error, disabled, hover, focus, selected, partial data | Every state has a designed form; the page survives real data | Only the happy path; empty/error/loading look broken or unstyled |
| **Accessibility** | Contrast, focus, keyboard, labels, touch targets, reduced motion | WCAG AA contrast; visible focus; keyboard reachable; labels and targets correct | Grey-on-grey; focus removed; icon-only buttons without labels |

## Scoring anchors

- **1 — broken**: the dimension is missing or actively harmful.
- **2 — beginner/default**: it works, but it reads as framework defaults or
  undirected effort.
- **3 — functional/consistent**: a competent baseline; no obvious defect.
- **4 — intentional/systematic**: a system is visible; the choice is deliberate.
- **5 — reference-grade**: a designer would point at it as an example.

Do not award 4 or 5 because the page is "clean". Award it only when the dimension
has a visible system.

## Weights and the 90 line

The weights depend on the page type. Two presets; the report states which one it
used.

**B2B workbench / dashboard** (the default for internal tools):

| Dimension | Weight |
| --- | ---: |
| Hierarchy | 20 |
| Density | 15 |
| States | 15 |
| Spacing | 15 |
| Type | 10 |
| Color | 10 |
| Alignment / grid | 10 |
| Accessibility | 5 |

**Marketing / display page**:

| Dimension | Weight |
| --- | ---: |
| Hierarchy | 20 |
| Type | 20 |
| Color | 15 |
| Spacing | 15 |
| Alignment / grid | 10 |
| Accessibility | 10 |
| Density | 5 |
| States | 5 |

Weighted score = `sum(score × weight) / 5` (out of 100).

- **90+**: weighted ≥ 4.5 and no dimension below 3.
- **80–89**: 4.0–4.49.
- **70–79**: 3.5–3.99.
- **Below 70**: not yet; fix the bottom two dimensions first.

A 90 is not "every dimension is 90". It is "the dimensions that carry this page
have no fatal weakness". A dashboard can be 90 with a plain type scale; it cannot
be 90 with no hierarchy, no density logic or no states.

## The judged review (schema v2)

The CLI's `--screenshot-review` v1 remains the measured inventory + six-dimension
evidence path (`hierarchy`, `spacing`, `type`, `color`, `states`,
`accessibility`). This critique adds `alignment` and `density`, the three
directions and the weighted score. The CLI validates and scores it; the LLM
supplies the judgments. It does not replace the v1 evidence and it must not
contradict it.

Write `design/critique-<rid>.json`, then have the LLM run:

```bash
peaks design critique --project . --screenshots design/screenshots/dashboard.png \
  --review design/critique-<rid>.json --json
```

`--screenshots` is comma-separated or repeatable; `--review` must name
`schemaVersion: 2`; `--out` overrides the report path. The CLI re-inspects every
screenshot through the same measured inventory as `design check` (path safety,
PNG/JPEG/WebP header, 2 MiB cap), matches each image by path or sha256, and blocks
with a stable `DESIGN_CRITIQUE_*` code when an entry is missing, extra or
mismatched — it never invents a score. It writes the Markdown report
`design/critique-<yyyy-mm-dd>.md` and its self-contained HTML sibling
`design/critique-<yyyy-mm-dd>.html` (the human view), then prints the score, the
top findings and the three directions in the JSON envelope. It works with or
without a frontend app root.

Two optional evidence paths extend the same command:

```bash
peaks design critique --project . --screenshots a.png,b.png --review critique.json \
  --url http://localhost:3000/ \
  --before design/screenshots/before.png --after design/screenshots/after.png
```

- **`--url <url>` adds measured DOM facts** from a live render at 1280×800:
  WCAG contrast pairs and failures, distinct type sizes/weights/line-heights, the
  body and minimum text size, distinct spacing values and those off the named
  `default-4px` ladder, sampled visible elements and distinct left edges. The
  browser or navigation failing is a blocked `DESIGN_CRITIQUE_URL_*` code with a
  next action (`npx playwright install chromium` when that is the cause), never a
  pass and never a zero.
- **`--before <path>` / `--after <path>` (both or neither) add a side-by-side
  visual.** Both are validated through the same screenshot inventory. The HTML
  report embeds them as base64 data URIs when the pair fits a 6 MiB cap; over the
  cap it keeps the local paths and a named note instead of failing. The Markdown
  report lists both paths and never needs the images.

**Measured vs judged.** The measured DOM block is evidence only. The
eight-dimension score, the top findings and the three directions are judged by
the LLM from the supplied review; `--url` and `--before`/`--after` never change
them. The review JSON schema stays judged-only — there is no measured field to
author. The whole critique remains advisory.

Write the review JSON:

```json
{
  "schemaVersion": 2,
  "reviewedBy": "peaks-design",
  "advisory": true,
  "preset": "b2b-workbench",
  "images": [
    {
      "path": "design/screenshots/dashboard.png",
      "sha256": "<64 hex chars>",
      "rubric": {
        "hierarchy": 2,
        "spacing": 2,
        "type": 3,
        "color": 2,
        "alignment": 2,
        "density": 2,
        "states": 2,
        "accessibility": 3
      },
      "findings": [
        {
          "dimension": "hierarchy",
          "observation": "Every KPI card has the same size, border and weight.",
          "why": "The eye has no entry point, so the page reads as a wall of numbers.",
          "evidence": "Screenshot: 8 equal cards in a 4×2 grid."
        }
      ],
      "limitations": [
        "Single desktop screenshot; no phone view."
      ]
    }
  ],
  "directions": [
    {
      "id": "conservative",
      "name": "先救层级",
      "thesis": "Keep the current layout; make the primary metric unmistakable and group the rest.",
      "changes": [
        "One hero KPI per section; secondary metrics smaller and grouped",
        "Apply one spacing scale (4/8/12/16/24/32)",
        "Use color only for state (ok/warn/fail), not for every card"
      ],
      "tradeoffs": [
        "Fast and low-risk",
        "Does not fix information architecture or missing states"
      ],
      "expectedScore": "43 -> 62"
    },
    {
      "id": "balanced",
      "name": "重排信息架构",
      "thesis": "Reorganize around Golden Signals and time context; keep the visual language.",
      "changes": [
        "Global health -> service -> instance hierarchy",
        "Time range, comparison and refresh controls",
        "Empty/loading/error/partial-data states",
        "Design tokens for spacing, type and status color"
      ],
      "tradeoffs": [
        "Needs a page-level rewrite and real data states",
        "Can ship in one focused slice"
      ],
      "expectedScore": "43 -> 78"
    },
    {
      "id": "bold",
      "name": "换视觉方向",
      "thesis": "Adopt an Industrial Dashboard direction: parameters, states, feedback, drill-down.",
      "changes": [
        "New layout system and density model",
        "Drill-down from chart to logs/traces",
        "Anomaly-first ordering and a signature status treatment"
      ],
      "tradeoffs": [
        "Highest impact, highest cost",
        "Needs product/design alignment and more than one slice"
      ],
      "expectedScore": "43 -> 86-90"
    }
  ]
}
```

## The report

The CLI writes `design/critique-<yyyy-mm-dd>.md` and its self-contained HTML
sibling `.html`. Keep the Markdown one screen of reading; the JSON is the machine
copy and the HTML is the human view.

```text
# Design critique — <page> — <date>
Status: advisory, not a gate. Preset: b2b-workbench.

## Score
43 / 100 — not yet 90. Bottom two: hierarchy (2), density (2).

## Measured (DOM)
Viewport 1280×800. Contrast: 24 pair(s), 5 failing. Type: 4 sizes, 2 weights;
body 16px, minimum 12px. Spacing: 9 distinct values; off the default-4px ladder:
6, 14. Alignment: 3 distinct left edges.

## Visual comparison
Before: design/screenshots/before.png (sha256 …, 182 KB).
After: design/screenshots/after.png (sha256 …, 184 KB).

## Top 3 findings
1. Hierarchy — every KPI has equal weight; no entry point.
2. States — only the happy path; empty/loading/error are unstyled.
3. Color — every card has its own accent; status color has no meaning.

## Three directions
A. 先救层级 (conservative) — expected 62. Fast, low risk; does not fix IA/states.
B. 重排信息架构 (balanced) — expected 78. Golden Signals + time context + states.
C. 换视觉方向 (bold) — expected 86–90. Industrial Dashboard + drill-down.

## Before / after
| Dimension | Now | Target (B) | Change |
| Hierarchy | 2 | 4 | One hero KPI; global -> service -> instance |
| States | 2 | 4 | Empty/loading/error/partial-data |
| ...

## Limitations
Single desktop screenshot; no phone; no real data.
```

## The three directions

Exactly three. Never six for this surface; six is the style matrix in
`directions.md`, not the critique.

- **Conservative** — same visual language; fix the cheapest dimensions first
  (hierarchy, spacing, color semantics, alignment). Low risk; usually +8–12.
- **Balanced** — change the information architecture and/or the token system;
  keep the brand. Medium risk; usually +15–25; one focused slice.
- **Bold** — change the visual direction or the interaction model; use the
  direction matrix. High impact, high cost; may need product/design alignment and
  more than one slice.

Each direction must state what it preserves, what it sacrifices, and the
dimensions it moves. The person picks; the LLM never picks for them unless a
project contract already records a chosen direction.

## Workflow

1. **Capture and inventory.** Use the person's screenshot or take one. Record
   `path`, `sha256`, bytes and header dimensions. In a repo with no frontend app
   root, `peaks design check --screenshots ... --screenshot-review ... --gate`
   supplies the measured inventory and the v1 six-dimension evidence; do not
   duplicate it by hand.
2. **Score.** Score all eight dimensions 1–5 with one observation each. If a
   dimension cannot be judged from the screenshot (e.g. keyboard focus), say so
   in `limitations`; do not invent a score.
3. **Write the critique.** Author `design/critique-<rid>.json`, then run
   `peaks design critique --project . --screenshots ... --review ...`; it validates
   the schema, computes the weighted score and writes the `.md` + `.html` pair.
4. **Present the compact summary.** Total, bottom two, top three findings, three
   directions with expected scores. Ask the person to pick one via
   `AskUserQuestion` (or let them describe a different direction).
5. **Implement one direction at a time.** Conservative: one axis per change;
   balanced/bold: plan the slice, then edit. Never mix three directions in one
   round.
6. **Re-screenshot and re-score.** Compare before/after on the same dimensions.
   Stop when the target is met or the next change has diminishing returns; record
   the comparison.

## Worked example: a B2B monitoring dashboard

The common beginner tells in a Prometheus/Loki dashboard:

- every metric card has the same weight; 12 charts on one screen;
- no time range, comparison, refresh or aggregation context;
- default chart colors; no status semantics;
- no empty/loading/error/partial-data states;
- no drill-down from a chart to logs or traces;
- inconsistent spacing and card borders.

A critique that only says "make it prettier" wastes the person's time. The
protocol produces:

- Score: hierarchy 2, density 2, states 2, spacing 2, type 3, color 2,
  alignment 2, accessibility 3 → 43/100.
- Three findings: no entry point; no time/state context; color has no meaning.
- Three directions: fix hierarchy (conservative), Golden Signals + states
  (balanced), Industrial Dashboard + drill-down (bold).
- The person picks B; the next slice builds the hierarchy, time context and
  states; re-score.

## Anti-patterns

- A score without an observation, or a 5 because the page is "clean".
- Six directions, a 47-item finding list, or a design essay instead of a choice.
- Fixing everything at once and calling it a critique.
- Treating the score as a gate; it is advisory, and the v1 screenshot review
  remains the measured evidence.
- Beautifying without checking density, states, accessibility or the page type.
- Letting the LLM pick the direction for the person.
