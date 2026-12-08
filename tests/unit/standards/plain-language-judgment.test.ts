// tests/unit/standards/plain-language-judgment.test.ts
//
// THE HARD GATE BEHIND THE FOURTH READINESS RULE. `lintSkillLoopEngineeringReadiness`
// keeps `ok` true when plain-language findings are the only findings, so the shared
// `peaks skill lint` command never turns red on debt that already exists. That
// makes this file the enforcing half: a finding absent from
// `.peaks/lint/plain-language-baseline.json` fails a normal unit run, and a
// baseline row that no longer appears fails too, so the ratchet only moves down.
//
// WHAT THE RULE MUST NOT BECOME. Two failure directions are pinned here. A check
// that can never fail is decoration, so a bare term in a question or an option
// label is proven to produce a finding. A check that flags the explanation is
// worse than no check, so a glossed term and a backticked path are proven not to.
// The identity is file + term + moment + excerpt digest, never a line number:
// the fixes that rewrite two skills shift lines in those files, and a pure shift
// must not read as new debt.
//
// Dimensions:
//   - behavior:    scope, gloss exception, and baseline identity over synthetic text
//   - integration: every SKILL.md under `skills/` against the committed baseline
//   - a11y:        the rendered finding line a reader acts on
//   - render:      omitted — no rendered artifact; the finding string is the output

import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import {
  findPlainLanguageFindings,
  formatPlainLanguageFinding,
  PLAIN_LANGUAGE_TERMS,
  plainLanguageFindingKey
} from '../../../src/services/standards/plain-language-judgment-check.js';
import {
  lintSkillLoopEngineeringReadiness,
  stripHygieneBlock
} from '../../../src/services/standards/loop-engineering-readiness-lint.js';

declareDimensions(
  'tests/unit/standards/plain-language-judgment.test.ts',
  ['behavior', 'integration', 'a11y'],
  [
    {
      dim: 'render',
      reason: 'no rendered artifact; the finding string itself is the whole output'
    }
  ]
);

const REPO_ROOT = resolve(__dirname, '..', '..', '..');
const BASELINE_PATH = join(REPO_ROOT, '.peaks', 'lint', 'plain-language-baseline.json');
const GUIDELINE_REF = '.peaks/standards/loop-engineering-guidelines.md';

/**
 * The vocabulary the frozen scan named, row by row.
 *
 * The term map is the glossary the LLM uses when it rewrites a judgment prompt,
 * so a term the scan found but the map cannot resolve is a hole in the rule —
 * even when the check never inspects the prose that names it.
 */
const SCAN_NAMED_TERMS: readonly string[] = [
  'slice',
  'bee',
  'rid',
  'gate',
  'benchmark key',
  'manifest',
  'schema',
  'setpoint',
  'MVU',
  'sub-agent',
  'dispatch',
  'envelope',
  'artifact',
  'PRD',
  'RD',
  'QA',
  'JSON',
  'CLI',
  'loop',
  'contract',
  'SLO',
  'ICP',
  'PMF',
  'one-way door',
  '0→1',
  'deferred',
  'allPass',
  'needsAttention',
  'create_new_loop',
  'update_existing_loop',
  'trace_only',
  'no-sediment outcome',
  'spec §6.6',
  'toC',
  'toB',
  'toG',
  'route',
  'crystallization_event'
];

/** One committed baseline row. `line` is review context, never identity. */
type BaselineRow = {
  key: string;
  file: string;
  term: string;
  moment: string;
  line: number;
  excerpt: string;
};

/** The committed baseline document. */
type Baseline = {
  schemaVersion: number;
  generatedAt: string;
  scope: string;
  keyFormat: string;
  scannedFiles: number;
  findings: BaselineRow[];
};

/** Every SKILL.md under `skills/`, repo-relative and POSIX, sorted. */
function skillFiles(dir = join(REPO_ROOT, 'skills')): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...skillFiles(full));
    else if (entry.name === 'SKILL.md') found.push(relative(REPO_ROOT, full).split('\\').join('/'));
  }
  return found.sort();
}

/** A minimal skill document that satisfies the first three rules. */
function document(...extra: string[]): string {
  return ['# Peaks-Synthetic', '', `Reference: ${GUIDELINE_REF}`, '', ...extra, ''].join('\n');
}

/** The findings' baseline keys for one document. */
function keysOf(relPath: string, text: string): string[] {
  return findPlainLanguageFindings(stripHygieneBlock(text)).map((finding) =>
    plainLanguageFindingKey(relPath, finding)
  );
}

function readBaseline(): Baseline {
  return JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) as Baseline;
}

describe('(behavior) the check reads a judgment string and nothing else', () => {
  it('when a bare internal term sits in a question, should report it with its line and term', () => {
    // given: a question line that uses one term from the canonical map, un-glossed
    // when: the check reads the document
    // then: exactly one finding names that term, at that line, as a question
    const findings = findPlainLanguageFindings(
      document('Question: which slice should we ship first?')
    );

    expect(findings).toEqual([
      {
        line: 5,
        term: 'slice',
        moment: 'question',
        excerpt: 'Question: which slice should we ship first?'
      }
    ]);
  });

  it('when a bare internal term sits in an option label, should report it as an option label', () => {
    // given: an option table whose first column carries two canonical terms
    // when: the check reads the document
    // then: each label produces its own option-label finding, and no description does
    const findings = findPlainLanguageFindings(
      document(
        '| Option | What it does |',
        '|---|---|',
        '| Continue from the current gate | keep the value |',
        '| Open a new slice | start over |'
      )
    );

    expect(findings.map((finding) => [finding.term, finding.moment])).toEqual([
      ['gate', 'option-label'],
      ['slice', 'option-label']
    ]);
  });

  it('when the same term carries a gloss, should report nothing', () => {
    // given: the same question, the term glossed by its canonical plain phrase
    // when: the check reads the document
    // then: the gloss is the permitted exception, so neither form produces a finding
    const chinese = findPlainLanguageFindings(
      document('Question: which slice (这一小步) do we ship?')
    );
    const english = findPlainLanguageFindings(
      document('Question: which slice (one small piece of work) do we ship?')
    );

    expect(chinese).toEqual([]);
    expect(english).toEqual([]);
  });

  it('when a term is a substring, a path, or inside a fence, should report nothing', () => {
    // given: a longer word, a backticked path, a description field, and a fenced question
    // when: the check reads the document
    // then: word boundaries, the path rule, the description rule and the fence rule all hold
    const findings = findPlainLanguageFindings(
      document(
        'Question: are these small slices acceptable?',
        'Question: does `tools/gate/run.ts` matter?',
        'description: the gate stays open',
        '```text',
        'Should we ship this gate today?',
        '```'
      )
    );

    expect(findings).toEqual([]);
  });

  it('when a question field sits in a fence that is not AskUserQuestion, should skip it', () => {
    // given: a fenced YAML sample, not an AskUserQuestion block
    // when: the check reads the document
    // then: a question key in a sample is not a judgment string
    const findings = findPlainLanguageFindings(document('```yaml', 'question: which gate?', '```'));

    expect(findings).toEqual([]);
  });

  it('when a question field sits in an AskUserQuestion fence, should read it', () => {
    // given: the AskUserQuestion block that actually asks the person
    // when: the check reads the document
    // then: its question field is judged, so the fence rule is not a blanket skip
    const findings = findPlainLanguageFindings(
      document(
        '```text',
        'AskUserQuestion({',
        '  question: "which gate should we pass?",',
        '})',
        '```'
      )
    );

    expect(findings.map((finding) => finding.term)).toEqual(['gate']);
  });

  it('when the lint runs on a plain-language finding alone, should keep ok true', () => {
    // given: a document whose only finding is the advisory fourth rule
    // when: the shared readiness lint runs
    // then: it reports the finding but stays ok, so the shared command is not red
    const result = lintSkillLoopEngineeringReadiness(document('Question: which slice?'));

    expect(result.ok).toBe(true);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toContain('plain-language-at-judgment:');
  });

  it('when a term the frozen scan named is looked up, should resolve to a map row', () => {
    // given: every term the 19 frozen scan findings name
    // when: each one is looked up in the code map
    // then: each resolves to a row, and every row carries a plain phrase and an explanation
    const rows = new Map(PLAIN_LANGUAGE_TERMS.map((row) => [row.term.toLowerCase(), row]));
    const missing = SCAN_NAMED_TERMS.filter((term) => !rows.has(term.toLowerCase()));
    const incomplete = PLAIN_LANGUAGE_TERMS.filter(
      (row) => row.plain.length === 0 || row.explanation.length === 0
    );

    expect(missing).toEqual([]);
    expect(incomplete).toEqual([]);
  });
});

describe('(behavior) the baseline identity survives a pure line shift', () => {
  it('when the same finding moves down ten lines, should produce the same key', () => {
    // given: the same question, once at the top and once below ten inserted lines
    // when: both documents are keyed
    // then: the key is identical, because the key never carries a line number
    const near = document('Question: which gate do we pass?');
    const far = document(
      'filler',
      'filler',
      'filler',
      'filler',
      'filler',
      'filler',
      'filler',
      'filler',
      'filler',
      'filler',
      'Question: which gate do we pass?'
    );

    expect(keysOf('skills/x/SKILL.md', near)).toEqual(keysOf('skills/x/SKILL.md', far));
  });

  it('when a baseline document is round-tripped, should still accept the same finding', () => {
    // given: a baseline built from one real finding
    // when: it is serialised, parsed, and compared with the finding's key
    // then: the stored identity is sufficient to re-derive the key
    const text = document('Question: which gate do we pass?');
    const findings = findPlainLanguageFindings(text);
    const first = findings[0];
    if (first === undefined) throw new Error('the fixture produced no finding');
    const key = plainLanguageFindingKey('skills/x/SKILL.md', first);
    const roundTripped = JSON.parse(JSON.stringify({ schemaVersion: 1, findings: [{ key }] })) as {
      findings: Array<{ key: string }>;
    };

    expect(roundTripped.findings.map((row) => row.key)).toEqual([key]);
  });
});

describe('(integration) every tracked skill is inside the committed baseline', () => {
  it('when every SKILL.md is checked, should report no finding outside the baseline', () => {
    // given: the committed baseline and the real skill tree
    // when: every SKILL.md is checked and keyed
    // then: every finding is already recorded — a new one fails this assertion
    const baseline = readBaseline();
    const recorded = new Set(baseline.findings.map((row) => row.key));
    const found = skillFiles().flatMap((rel) =>
      keysOf(rel, readFileSync(join(REPO_ROOT, rel), 'utf8'))
    );

    expect(found.filter((key) => !recorded.has(key))).toEqual([]);
  });

  it('when the baseline is compared with the tree, should carry no stale row', () => {
    // given: the committed baseline and the real skill tree
    // when: the two sets of keys are compared
    // then: a row whose finding was fixed was removed — the ratchet only moves down
    const baseline = readBaseline();
    const found = new Set(
      skillFiles().flatMap((rel) => keysOf(rel, readFileSync(join(REPO_ROOT, rel), 'utf8')))
    );

    expect(baseline.findings.map((row) => row.key).filter((key) => !found.has(key))).toEqual([]);
  });

  it('when the population is read, should match the baseline scanned-file count', () => {
    // given: the real skill tree and the committed baseline
    // when: the population is counted
    // then: adding a skill forces the baseline to be regenerated, so the count cannot drift
    const baseline = readBaseline();

    expect(baseline.schemaVersion).toBe(1);
    expect(skillFiles().length).toBe(baseline.scannedFiles);
    expect(baseline.findings.length).toBeGreaterThan(0);
  });
});

describe('(a11y) the finding line names what a reader must change', () => {
  it('when one finding is rendered, should name the rule, line, term, moment and excerpt', () => {
    // given: one finding from a synthetic question and one from an option label
    // when: each is rendered
    // then: the prefix, line, term, bracketed moment and excerpt are all present
    const question = findPlainLanguageFindings(document('Question: which gate?'))[0];
    const option = findPlainLanguageFindings(
      document('| Option | What it does |', '|---|---|', '| Keep the gate | keep it |')
    )[0];
    if (question === undefined || option === undefined) {
      throw new Error('the fixture produced no finding');
    }

    expect(formatPlainLanguageFinding(question)).toBe(
      `plain-language-at-judgment: line ${question.line} gate [question] — Question: which gate?`
    );
    expect(formatPlainLanguageFinding(option)).toContain('gate [option] —');
  });
});
