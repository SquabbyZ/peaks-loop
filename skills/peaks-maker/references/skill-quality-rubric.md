# Skill quality rubric (shipped copy)

Rubric version: 2026-12-19

This is the downstream copy of the rubric peaks-loop uses on its own skills.
The canonical maintainer law lives in the peaks-loop repository; this copy is
what the bundled scorer implements.

## Why a rubric

A skill is a document that drives an agent. Structure alone is not quality, but
structure is the part a deterministic check can measure without an LLM. The
rubric adapts the 9 dimensions of `darwin-skill` 2.1 (based on SkillLens,
arXiv 2605.23899, and SkillOpt, arXiv 2605.23904). Two findings from that work
are binding:

1. An absolute LLM-judge score is a sample, not a measurement: the same text
   scores ±8 across judges. Absolute scores are for triage only.
2. Keep/revert uses paired comparison by the same judge, odd N, majority vote.

## Score

Each dimension is scored 0–10 and weighted. Dimensions 1–7, 9 and 10 are
static (L1). Dimension 8 needs measured runs and is deferred; the L1 score is
normalized over the available 77 points so it still reads 0–100:

`score100 = round( Σ(dim / 10 × weight) / 77 × 1000 ) / 10`

The report always states that the effect dimension was not measured.

| # | Dimension | Weight | What it checks |
|---|---|---|---|
| 1 | Frontmatter | 7 | name matches the directory; description non-empty and ≤1024 chars; says what it does; says when to use it / triggers; no empty tail such as "灵活应用"; metadata valid |
| 2 | Workflow clarity | 12 | ≥3 numbered steps or step headings; each step names an input, output, or artifact; order and cross-references explicit; a sequence or diagram exists |
| 3 | Failure modes | 12 | ≥1 explicit "if X fails → Y" branch; ≥1 named fallback; error/validation rules; no silent-drop language |
| 4 | Checkpoints | 6 | ≥2 explicit markers (a question to the person, STOP, a red flag, a gate); markers precede irreversible or outward actions; density proportionate |
| 5 | Actionable specificity | 12 | soft-phrase density ≤1 per 1000 chars; ≥3 concrete parameters, formats, or examples; no imperative "建议 / 可以考虑 / 视情况" |
| 6 | Resource integration | 4 | every backticked relative path resolves from the skill directory; every `/peaks-*` name exists |
| 7 | Architecture | 12 | ≥3 top-level sections; no duplicated paragraph; no AI-filler phrases; ≤600 lines; heading levels do not skip |
| 8 | Measured effect | 23 | later slice: 2–3 test prompts, paired same-judge comparison against a no-skill baseline; dry runs stay ≤30% |
| 9 | Counter-examples | 6 | a negative section (不要 / 禁止 / 反例 / Hard rules / Out of scope / NOT for); ≥3 concrete negative items; risk actions named |
| 10 | Output contract | 6 | a unique `## Output contract` section with one valid `Produces`, `Format`, and `Validate` line each (see below) |

The shared loop-hygiene block is stripped before scoring. It is one insert, not
a per-skill design.

## Output contract declaration

Every `skills/**/SKILL.md` declares its output in one second-level section.
This is the single, unique format spec; no external registry or protocol is
involved. It is parsed statically, with no LLM and no network:

```markdown
## Output contract

- Produces: `report.json` — one-line description of the artifact or result
- Format: JSON object with required fields `skill` (string), `score` (number), `dimensions` (object), `hardFindings` (string array)
- Validate: `node skills/peaks-maker/scripts/score.mjs --all skills --check` exits 0 with no hard findings
```

The three lines above are a schematic; a real skill must not keep the
placeholder `<...>` text.

**Parsing rules**

- Heading: exactly one level-2 ATX heading whose trimmed text equals
  `Output contract` case-insensitively. Fenced code blocks are skipped.
  0 sections = missing; more than 1 = duplicate (both fail, 0 points).
- Section range: after the heading up to the next level ≤2 heading or EOF.
- Elements: inside the range and outside fenced code blocks, lines matching
  `^\s*[-*]\s*(Produces|Format|Validate)\s*:\s*(.*)$` (label case-insensitive).
  Each label must appear exactly once; a repeated label invalidates that
  element and reports a finding.
- Value: trimmed. A value is a placeholder when it is empty; only punctuation
  or ellipsis (`...`, `…`); a placeholder word (`TBD`, `TODO`, `FIXME`, `N/A`,
  `NA`, `待补`, `待定`, `待填`, `占位`); contains `<...>` outside inline code;
  or contains a placeholder `<...>` inside inline code (`placeholder`, `todo`,
  `tbd`, `待补`, `待填`, `xxx`, ellipsis, `fill…`, `???`). Parameterised paths
  in inline code such as `audit/perf-<rid>.md` are allowed.
- Minimum substance (static signals):
  - `Produces` names a concrete artifact or result: an inline code span, a
    filename/extension token, or an `a/b` path token.
  - `Format` names a concrete format (JSON, JSONL, YAML, Markdown, HTML, CSV,
    text, table, list, prose, envelope, report, record, object, array, 表格,
    列表, 文本, 多选, 结构化, or a file extension) AND a field/type/structure
    signal (inline code span, field/type/structure words, or `key: type`).
  - `Validate` gives a concrete check: an inline code span, a command, a path
    or extension token, or a required-fields marker.

**Scoring (0–10)**: section present and unique 2; `Produces` valid 2;
`Format` valid 3; `Validate` valid 3. A duplicate section scores 0. Every
missing, empty, placeholder, duplicate, or insufficient element scores 0 for
that element and emits a `d10:` finding that names the element, its line
number when the section exists, and what to add.

**Authoring notes**: write the declaration from the skill's own workflow
(named artifacts, real fields, real checks). Avoid question marks, option
tables, and `Run \`peaks <verb>\`` phrasing; parameterise paths only inside
inline code; do not put unguarded risk words or dead `references/...` paths in
the contract lines.

**Receivers**: downstream skills, sub-agents, and the quality gate read the
section directly.

## Hard findings

- A backticked relative path that does not resolve from the skill directory.
- A line that tells the **user** to type a `peaks` verb.
- A missing, duplicated, empty, placeholder, or insufficient output contract
  element (all `d10:` findings).
- A baseline entry is missing for a scored skill (on `--check`).

The loop-hygiene block is optional here: downstream skills may not have one.

## Baseline and ratchet

- The scorer is bundled with peaks-maker; run it on a skill directory, or on a
  whole skills tree.
- `--check` refuses a score below its baseline, or a hard finding absent from
  the baseline.
- `--update` rewrites the baseline; it refuses to lower a score or drop a hard
  finding without an explicit `--force`, and a forced write prints a warning.
- A skill added without a baseline entry fails `--check` until `--update` is
  run and reviewed.

## Sediment gate

Before a bee is retained or promoted, run the scorer on its body. Show the
person the score and the weakest dimension, and ask whether to keep, refine, or
stop. On retain, write the score into the release changelog
(`skill-quality <score> (rubric 2026-12-19)`) so it travels with the release;
it does not hard-block yet.

## Keep/revert (later slice)

A proposed edit is judged by paired comparison: the same judge sees the old and
new text with order randomized, odd N ≥ 3, majority decides. Absolute scores
rank where to work; they never decide keep/revert. The person sees only the
keep/revert choice.
