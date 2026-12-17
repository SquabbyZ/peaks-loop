// tests/unit/skills/architecture-methodology-parity.test.ts
//
// The architecture methodology is read by both the code orchestrator
// (`peaks-code`) and the RD role (`peaks-rd`). A cross-skill `../...` citation
// breaks a standalone skill install, so each skill ships its own copy — and the
// two copies are held byte-identical here so a later edit cannot silently drift.
//
// Dimensions covered:
//   - render:      each reference carries its required section markers
//   - behavior:    both skills cite their local copies
//   - integration: the two copies are byte-identical on the real tree
//   - a11y:        omitted — documentation has no human-facing surface of its own

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/skills/architecture-methodology-parity.test.ts',
  ['render', 'behavior', 'integration'],
  [
    {
      dim: 'a11y',
      reason: 'the references are documentation; assertion messages are their only surface'
    }
  ]
);

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const REFERENCE = 'architecture-methodology.md';
const COPIES = [
  join(REPO_ROOT, 'skills', 'peaks-code', 'references', REFERENCE),
  join(REPO_ROOT, 'skills', 'bee', 'peaks-rd', 'references', REFERENCE)
] as const;
const SKILLS = [
  join(REPO_ROOT, 'skills', 'peaks-code', 'SKILL.md'),
  join(REPO_ROOT, 'skills', 'bee', 'peaks-rd', 'SKILL.md')
] as const;

const MARKERS = [
  '## 0. Translate the business architecture',
  'business model (how money is made)',
  'information, goods and money',
  '## 1. Start from quality attributes',
  '## 2. Describe with only the views',
  '## 3. Model when one of three symptoms appears',
  '## 4. Separate the domain from the machinery',
  '## 5. Options, decision, consequence',
  '## 6. Invariants become checks',
  'ISO/IEC/IEEE 42010',
  'fitness function',
  'arc42',
  'Know when not to design',
  'Choose the diagram by the decision, not by its name',
  'Modules on a diagram are not decoupled code',
  'Prove the architecture with scenarios, not with the picture',
  'Fact ownership',
  'Arrow contract',
  'payment architecture/flow diagrams',
  'Five architectures cooperate',
  'Focus and abstraction first',
  'Layered styles, used deliberately',
  'Decompose by what will change',
  'Batch or stream',
  'Evolution test'
] as const;

function read(path: string): string {
  return readFileSync(path, 'utf8');
}

describe('Scenario: render — every shipped copy carries its required markers', () => {
  for (const path of COPIES) {
    it('when a shipped copy is read, should carry its required section markers', () => {
      // given: a shipped architecture-methodology copy
      // when: it is searched for the required headings and frameworks
      // then: every marker is present, so the method cannot be silently emptied
      const text = read(path);
      for (const marker of MARKERS) {
        expect(text, `${path} must contain "${marker}"`).toContain(marker);
      }
    });
  }
});

describe('Scenario: behavior — both skills cite their local copies', () => {
  for (const path of SKILLS) {
    it('when a skill is read, should cite its local architecture methodology', () => {
      // given: a shipped SKILL.md that uses the architecture method
      // when: its reference list is read
      // then: the local reference file is cited
      expect(read(path)).toContain(`references/${REFERENCE}`);
    });
  }
});

describe('Scenario: integration — the two copies are byte-identical', () => {
  it('when the two copies are hashed, should share one sha256', () => {
    // given: the two shipped copies of the architecture methodology
    // when: each file's sha256 is computed
    // then: there is exactly one hash, so a standalone install gets the same method
    const hashes = COPIES.map((path) => createHash('sha256').update(read(path)).digest('hex'));
    expect(new Set(hashes).size).toBe(1);
  });
});
