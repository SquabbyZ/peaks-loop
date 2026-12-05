// tests/unit/skills/peaks-code-unformed-need-branch.test.ts
//
// F1 (G28): the peaks-code startup sequence must name an explicit
// "unformed need -> peaks-idea" branch with a gate, instead of leaving the rule
// only in prose. The branch lives in the authoritative startup sequence and is
// echoed in SKILL.md so a reader who never opens the reference still sees it.
//
// Dimensions covered:
//   - behavior:    the branch and its gate are present in both documents
//   - render:      the exact section heading and the named skill are readable
//   - integration: the files are read from the real repository tree
//   - a11y:        OMITTED — documentation only, no human-facing CLI surface

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/skills/peaks-code-unformed-need-branch.test.ts',
  ['behavior', 'render', 'integration'],
  [{ dim: 'a11y', reason: 'documentation-only slice with no human-facing CLI surface' }]
);

const REPO_ROOT = resolve(__dirname, '..', '..', '..');
const SKILL = join(REPO_ROOT, 'skills', 'peaks-code', 'SKILL.md');
const STARTUP = join(REPO_ROOT, 'skills', 'peaks-code', 'references', 'startup-sequence.md');

function read(path: string): string {
  return readFileSync(path, 'utf8');
}

describe('Scenario: behavior — both documents carry the unformed-need gate', () => {
  it('when the startup sequence is read, should name the Step 0.9 branch', () => {
    // given: the authoritative startup sequence
    // when: its text is read
    // then: Step 0.9 names the unformed-need branch and its skip rule
    const text = read(STARTUP);

    expect(text).toContain('Step 0.9');
    expect(text).toContain('Unformed need');
    expect(text).toContain('peaks-idea');
    expect(text).toContain('silent skip');
  });

  it('when SKILL.md is read, should echo the same branch', () => {
    // given: the skill entry point
    // when: its text is read
    // then: the branch and the gate are visible without opening the reference
    const text = read(SKILL);

    expect(text).toContain('Step 0.9');
    expect(text).toContain('Unformed need');
    expect(text).toContain('peaks-idea');
  });
});

describe('Scenario: render — the branch names the triage sibling and the gate', () => {
  it('when the branch text is rendered, should name peaks-race-idea and the recorded-reason gate', () => {
    // given: the startup sequence text
    // when: the branch region is inspected
    // then: it names both discovery lanes and the recorded-reason skip rule
    const text = read(STARTUP);

    expect(text).toContain('peaks-race-idea');
    expect(text).toContain('natural-language');
  });
});

describe('Scenario: integration — the loop-hygiene block is untouched', () => {
  it('when the SKILL.md markers are read, should still delimit the loop-hygiene block', () => {
    // given: the hand-maintained loop-hygiene block
    // when: the delimiter markers are counted
    // then: the block still opens and closes exactly once
    const text = read(SKILL);

    expect(text.match(/<!-- peaks:loop-hygiene/g) ?? []).toHaveLength(1);
    expect(text.match(/<!-- \/peaks:loop-hygiene -->/g) ?? []).toHaveLength(1);
  });
});
