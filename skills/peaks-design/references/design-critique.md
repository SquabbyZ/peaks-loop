# Design critique protocol — score, three directions, before/after

Use this when the person says a page is ugly, looks like a beginner made it, or asks
"how do I make this better?" and a screenshot can check the answer. The point is to make
the judgment **visible, comparable and choosable**, not to add more rules.

This protocol is **advisory**: it never turns a page into a pass and never replaces the
design contract, the G1/G2/G3 gate or the person's choice.

## When to use

- "这个页面很丑 / 看起来像初学者 / 帮我美化 / 设计评审 / 给我一个方向".
- A screenshot exists and the question is "what is wrong and what should I change first?".
- The person cannot name the problem in design vocabulary, only in outcome.

Do not use it for a code bug, a missing feature, or a page that is already good.

## What makes it intuitive

The person sees in one screen: (1) one score with the eight dimensions behind it;
(2) the three biggest findings with visible observations; (3) three directions —
conservative / balanced / bold — with changes, trade-offs and expected score; (4) a
before/after checklist. They pick one; the LLM runs commands and writes the report.

## The eight dimensions

Score each 1–5; every score needs one visible observation or measured fact.

| Dimension | Judges | 5 looks like | 2 looks like |
| --- | --- | --- | --- |
| Hierarchy | eye order matches task priority | one clear primary object | everything competes |
| Spacing | scale, grouping, rhythm | one spacing scale | arbitrary margins, cramped |
| Type | scale, weight, measure, line height | 3–5 intentional sizes | defaults, too many weights |
| Color | roles, contrast, semantics | background/foreground/accent + state | rainbow accents, weak contrast |
| Alignment / grid | edges, columns, baselines | visible grid, optical fixes | mixed alignment, off by pixels |
| Density | information per screen by page type | dashboard scannable / page calm | uniform density with no logic |
| States | empty, loading, error, disabled, hover, focus, selected, partial | every reachable state designed | happy path only |
| Accessibility | contrast, focus, keyboard, labels, targets, motion | WCAG AA + keyboard complete | grey-on-grey, focus removed |

Anchors: 1 broken · 2 beginner/default · 3 functional/consistent · 4 intentional/systematic
· 5 reference-grade. Never award 4–5 for "clean"; require a visible system.

## Weights and the 90 line

**B2B workbench / dashboard (default):** Hierarchy 20, Density 15, States 15, Spacing 15,
Type 10, Color 10, Alignment 10, Accessibility 5.

**Marketing / display:** Hierarchy 20, Type 20, Color 15, Spacing 15, Alignment 10,
Accessibility 10, Density 5, States 5.

Weighted score = `sum(score × weight) / 5` out of 100. **90+** means weighted ≥ 4.5 with
no dimension below 3; **80–89** 4.0–4.49; **70–79** 3.5–3.99; **below 70** fix the bottom
two first. A 90 is not "every dimension 90".

## The judged review (schema v2)

The CLI's `--screenshot-review` v1 stays the measured six-dimension evidence path
(`hierarchy`, `spacing`, `type`, `color`, `states`, `accessibility`). This critique adds
`alignment` and `density`, the weighted score and three directions; it never replaces v1
and must not contradict it. Write `design/critique-<rid>.json` with `schemaVersion: 2`,
then run:

```bash
peaks design critique --project . --screenshots design/screenshots/dashboard.png \
  --review design/critique-<rid>.json --json
```

The CLI re-inspects screenshots (path safety, PNG/JPEG/WebP header, 2 MiB cap), matches
each by path or sha256, blocks with `DESIGN_CRITIQUE_*` on missing/extra/mismatched
entries, computes the weighted score and writes `design/critique-<yyyy-mm-dd>.md` plus a
self-contained `.html` sibling. It works with or without a frontend app root.

Optional evidence: `--url <url>` adds measured DOM facts at 1280×800 (contrast pairs,
type sizes, spacing off the 4px ladder, alignment edges); a failed render is a blocked
`DESIGN_CRITIQUE_URL_*` with a next action, never a pass or zero. `--before <png>
--after <png>` (both or neither) add a side-by-side visual, embedded when under 6 MiB.
**Measured vs judged:** measured DOM/visual facts are evidence only and never change the
judged score, findings or directions.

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
          "why": "The eye has no entry point; the page reads as a wall of numbers.",
          "evidence": "Screenshot: 8 equal cards in a 4×2 grid."
        }
      ],
      "limitations": ["Single desktop screenshot; no phone view."]
    }
  ],
  "directions": [
    {
      "id": "conservative",
      "name": "先救层级",
      "thesis": "Keep layout; make the primary metric unmistakable.",
      "changes": ["One hero KPI per section", "One spacing scale (4/8/12/16/24/32)"],
      "tradeoffs": ["Fast, low risk", "Does not fix information architecture"],
      "expectedScore": "43 -> 62"
    },
    {
      "id": "balanced",
      "name": "重排信息架构",
      "thesis": "Reorganize around Golden Signals, time context and states.",
      "changes": ["Global -> service -> instance hierarchy", "Empty/loading/error/partial states"],
      "tradeoffs": ["One focused rewrite", "Needs real data states"],
      "expectedScore": "43 -> 78"
    },
    {
      "id": "bold",
      "name": "换视觉方向",
      "thesis": "Adopt an Industrial Dashboard direction with drill-down.",
      "changes": ["New layout and density model", "Chart -> logs/traces drill-down"],
      "tradeoffs": ["Highest impact and cost", "Needs product/design alignment"],
      "expectedScore": "43 -> 86-90"
    }
  ]
}
```

## The report

The Markdown report is one screen; JSON is the machine copy, HTML the human view. Show:
Status (advisory, preset) → Score (total, bottom two) → Measured DOM → Visual comparison →
Top 3 findings → Three directions with expected scores → Before/after table → Limitations.
Example findings: hierarchy 2 (equal KPI weight), states 2 (happy path only), color 2
(status color has no meaning). Never show a score without evidence.

## The three directions

Exactly three for this surface. **Conservative** — same visual language, fix cheapest
dimensions (usually +8–12). **Balanced** — change IA and/or token system, keep the brand
(usually +15–25, one slice). **Bold** — change visual direction or interaction model
(high impact, higher cost, may need alignment). Each states what it preserves, sacrifices
and moves. The person picks; the LLM never picks for them.

## Workflow

1. **Capture and inventory** — use the person's screenshot or take one; record path,
   sha256, bytes, dimensions. With no frontend app root, `peaks design check --screenshots
   ... --screenshot-review ... --gate` supplies measured inventory and v1 evidence.
2. **Score** — all eight dimensions 1–5 with one observation each; unavailable dimensions
   go in `limitations`, never invented.
3. **Write and validate** — author `design/critique-<rid>.json`; run `peaks design critique
   --project . --screenshots ... --review ...`; it validates schema, computes score and
   writes the `.md` + `.html` pair.
4. **Present** — total, bottom two, top three findings, three directions; ask the person
   to pick via `AskUserQuestion` or their own words.
5. **Implement one direction** — one axis per change; never mix three directions.
6. **Re-screenshot and re-score** — compare on the same dimensions; stop at target or
   diminishing returns; record the comparison.

## Worked example: B2B monitoring dashboard

Beginner tells: equal metric cards, 12 charts on one screen, no time/comparison/refresh
context, default chart colors with no status meaning, no empty/loading/error/partial
states, no drill-down, inconsistent spacing and borders. Score example: hierarchy 2,
density 2, states 2, spacing 2, type 3, color 2, alignment 2, accessibility 3 → 43/100.
Directions: fix hierarchy (conservative), Golden Signals + states (balanced), Industrial
Dashboard + drill-down (bold). Person picks B; next slice builds hierarchy, time context
and states; re-score.

## Fresh-context (goldfish) review / 金鱼评审

Self-review in the same context has a blind spot: every assumption discussed in the
conversation is treated as agreed. Split the roles — the main session (Elephant) writes
the draft with full context; a reviewer in a **fresh independent sub-session** (Goldfish)
receives only the draft's full text and the materials the draft cites (follow the
draft's links automatically), never the conversation's assumptions, trade-offs or early
decisions.

Run five rounds, one question per round, each answer carried into the next:

1. **Overall view** — what does the draft say the page is, and who is it for?
2. **Paraphrase** — the reviewer restates the design in their own words; a wrong
   restatement means the draft is unclear, not that the reviewer missed it.
3. **Design critique** — assumptions, structure and boundaries: what is unstated,
   contradictory or missing?
4. **Look back** — after any additions, did the draft drift from its goal or contradict
   its earlier sections?
5. **Can we build from this?** — read the draft as the implementer: can work start as
   written, and which concrete details are missing?

- Write the reviewer's report to a file such as `design/goldfish-<rid>.md`, never dump it
  into the conversation. Every comment must point back to the draft text or a cited
  source.
- Failure branch: if a fresh sub-session cannot be opened, **stop**. Never fake a goldfish
  review from the same context.
- Boundary: this is an advisory protocol. A goldfish review is not testing and never
  replaces acceptance, automated checks or `peaks design check --gate`.

## Anti-patterns

- A score without an observation, or a 5 because the page is "clean".
- Six directions, a 47-item finding list or a design essay instead of a choice.
- Fixing everything at once and calling it a critique.
- Treating the score as a gate; v1 screenshot review remains the measured evidence.
- Beautifying without checking density, states, accessibility or page type.
- Letting the LLM pick the direction for the person.
