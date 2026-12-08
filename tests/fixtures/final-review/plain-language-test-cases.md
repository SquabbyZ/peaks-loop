# QA test cases — 2026-12-08-plain-language-judgment

- rid: `2026-12-08-plain-language-judgment`
- session: `2026-12-08-session-ec008e`
- type: feature
- round: 2 (after the RD repair; round-1 history at the bottom)
- prd handoff: `.peaks/_runtime/2026-12-08-session-ec008e/prd/handoff-2026-12-08-plain-language-judgment.md`

## Test cases

| ID | AC | Case | Expected | Evidence command |
|---|---|---|---|---|
| TC-1 | AC-1 | Read `AGENTS.md` for the project-level rule and the read-before-editing pointer | Both present; rule extends Human-NL-Choice-Only | `git diff AGENTS.md` |
| TC-2 | AC-2 | Read `.peaks/standards/common/plain-language.md` for the rule, the canonical term map, ELI5 MIT + URL, 0-basis adult default, bad/good examples, exception workflow | Every element present; map has 37 three-column rows (32-68) | manual read |
| TC-3 | AC-3 | Lint a fixture with a bare term in a `question:` line and a bare term in an option-table label | Two findings naming line + term; file named by the envelope path | `node node_modules/tsx/dist/cli.mjs src/cli/index.ts skill lint --category loop-engineering-readiness --path` the fixture `--json` |
| TC-4 | AC-4 | Whole-tree ratchet on the unchanged tree; then one synthetic probe term in a tracked skill; then restore it | Green on the unchanged tree; red naming the probe file and term; restored tree green | `node node_modules/vitest/vitest.mjs run tests/unit/standards/plain-language-judgment.test.ts` |
| TC-5 | AC-5 | Positive fixture (bare term) vs glossed negative fixture (same term, parenthetical gloss) | Positive reports; negative reports nothing | same test file, behavior block |
| TC-6 | AC-6 | Every term the 19 frozen scan findings name, looked up in the code map and in the standard's table | 38 code rows / 37 standard rows (`sub-agent` and `dispatch` share one row); each term resolves to a plain phrase and a one-sentence explanation | `it('when a term the frozen scan named is looked up, should resolve to a map row')` |
| TC-7 | AC-7 | Read `skills/peaks-maker/SKILL.md:206-220` and `skills/peaks-final-review/SKILL.md:281-292` | Three retention outcomes in plain words with internal values kept; three accept/override outcomes kept, internal names glossed once | `git diff` of the two skills |
| TC-8 | AC-8 | Read `skills/peaks-eli5/SKILL.md`; run hygiene, concurrency and skill-quality tests | MIT + URL, byte-identical hygiene block at count 34, guidelines reference, baseline row 92.2; tests green at 34 | the three whole-tree skill tests |
| TC-9 | AC-9 | Run the repo gates | `pnpm test:unit`, `pnpm build`, `pnpm lint` exit 0; `pnpm lint:report` zero errors; no ceiling rose; format gate exit 0 | the four pnpm commands plus `.husky/format-check-ratchet.mjs` |
| TC-R1 | R-1 | Same finding moved down 10 lines | Identical baseline key (no line number) | test file, identity block |
| TC-F | fence | A `question:` line inside a non-`AskUserQuestion` fence vs inside an `AskUserQuestion` fence | The sample produces nothing; the real block produces one `gate` finding | `it('when a question field sits in a fence that is not AskUserQuestion, should skip it')` and its AskUserQuestion sibling |
| TC-R5 | R-5 | Measure the lint module and the gate ceilings | `loop-engineering-readiness-lint.ts` at most 300 lines; fourth check in a sibling; no ceiling rose | `wc -l`, `gate-baseline.json` ceiling diff |
| TC-M | mirror | Compare the `.mjs` mirror with the TS lint over every skill | Byte-identical findings; scorer treats plain-language findings as advisory | `peaks-maker-skill-quality-readiness-parity.test.ts` |

## Round-2 results

All round-2 cases pass; the full execution table is in
`qa/test-reports/2026-12-08-plain-language-judgment.md` (`## Test execution`).

| TC | Result (round 2) |
|---|---|
| TC-1 | pass |
| TC-2 | pass |
| TC-3 | pass — exit 0, two advisory findings, file named |
| TC-4 | pass — unchanged green; probe exit 1 naming `skills/peaks-solo/SKILL.md` + `slice`; restored 14/14 |
| TC-5 | pass |
| TC-6 | pass — all scan-named terms have a row in both the code map and the standard |
| TC-7 | pass |
| TC-8 | pass |
| TC-9 | pass — unit 1037 files / 10868 tests, build exit 0, lint 0 errors, format gate 0 unformatted, 17 ceilings with 0 rose |
| TC-R1 | pass |
| TC-F | pass |
| TC-R5 | pass — lint 285 / check 255 / terms 91 lines |
| TC-M | pass — parity 3/3, findings byte-identical over 34 skills |

## Round-1 history (superseded)

- round-1 verdict: fail — AC-6 coverage gap and a red format gate.
- round-1 blockers: the term map lacked the terms the frozen scan named; `tests/unit/standards/plain-language-judgment.test.ts` was not prettier-clean.
- round-1 low: a `question:` field inside a non-`AskUserQuestion` fence was inspected.
