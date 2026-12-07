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
