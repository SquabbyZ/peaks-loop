// tests/unit/skills/peaks-solo-triage-table.test.ts
//
// WHAT THIS FILE PINS. `skills/peaks-solo/SKILL.md` §3.3 keeps a 5-row
// high-frequency summary that must stay VERBATIM-consistent with the full
// table in `skills/peaks-solo/references/triage-decision-table.md`: the
// reference is the single source of truth, and the summary is meant to be
// word-for-word. Drift on either side is a silent routing bug — the
// dispatcher would answer from a summary that no longer describes the table
// behind it.
//
// The rows are DERIVED from SKILL.md, never hardcoded, so the test keeps
// working when the summary legitimately changes; the count is bounded so a
// summary that disappears or silently grows fails instead of passing
// vacuously.
//
// Dimensions: behavior — the row derivation and the verbatim containment
// assertions. render / integration / a11y are omitted: there is no output
// shape beyond the assertions, no mocked boundary (both documents are read
// straight from the tracked tree), and no human-facing message surface.

import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(__dirname, '..', '..', '..');
const SKILL_PATH = join(REPO_ROOT, 'skills', 'peaks-solo', 'SKILL.md');
const REFERENCE_PATH = join(
  REPO_ROOT,
  'skills',
  'peaks-solo',
  'references',
  'triage-decision-table.md'
);

/** The summary rows: a `|`-led table row that routes to a `/peaks-*` leaf. */
function summaryRows(skillMd: string): string[] {
  return skillMd
    .split(/\r?\n/)
    .filter((line) => line.startsWith('| ') && line.includes('→ | /peaks-'));
}

const SUMMARY_ROWS = summaryRows(readFileSync(SKILL_PATH, 'utf8'));
const REFERENCE = readFileSync(REFERENCE_PATH, 'utf8');

describe('Scenario: behavior — the SKILL.md summary mirrors the reference table', () => {
  it('when summary rows are derived, should match the reference table verbatim', () => {
    // given: the high-frequency summary in SKILL.md §3.3
    // when: each summary data row is looked up in the full reference table
    // then: the summary is exactly 5 rows and every row appears verbatim
    expect(SUMMARY_ROWS).toHaveLength(5);

    const missing = SUMMARY_ROWS.filter((row) => !REFERENCE.includes(row));
    expect(missing).toEqual([]);
  });
});
