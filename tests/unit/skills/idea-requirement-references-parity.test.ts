// tests/unit/skills/idea-requirement-references-parity.test.ts
//
// The requirement value rubric and the positive/negative example bank are read
// by both the full idea lane (`peaks-idea`) and the fast triage lane
// (`peaks-race-idea`). A cross-skill `../peaks-idea/...` citation breaks a
// standalone skill install, so each lane ships its own copy — and the two
// copies are held byte-identical here so a later edit cannot silently drift.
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
  'tests/unit/skills/idea-requirement-references-parity.test.ts',
  ['render', 'behavior', 'integration'],
  [
    {
      dim: 'a11y',
      reason: 'the references are documentation; assertion messages are their only surface'
    }
  ]
);

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const LANES = ['peaks-idea', 'peaks-race-idea'] as const;
const SHARED_REFERENCES = ['requirement-examples.md', 'value-judgment.md'] as const;

const MARKERS: Record<(typeof SHARED_REFERENCES)[number], string[]> = {
  'requirement-examples.md': ['## 1. Pain point', '## 2. Outcome statement', '## 5. Boundary'],
  'value-judgment.md': ['## Layer 1', '## Layer 2', '## Layer 3', 'Seven-dimension score']
};

function read(path: string): string {
  return readFileSync(path, 'utf8');
}

function referencePath(lane: string, file: string): string {
  return join(REPO_ROOT, 'skills', lane, 'references', file);
}

describe('Scenario: render — every shipped copy carries its required markers', () => {
  for (const lane of LANES) {
    for (const file of SHARED_REFERENCES) {
      it('when a shipped copy is read, should carry its required section markers', () => {
        // given: a shipped copy under the lane's references directory
        // when: it is searched for the required headings
        // then: every heading is present, so the rubric cannot be silently emptied
        const text = read(referencePath(lane, file));
        for (const marker of MARKERS[file]) {
          expect(text, `${lane} ${file} must contain "${marker}"`).toContain(marker);
        }
      });
    }
  }
});

describe('Scenario: behavior — both skills cite their local copies', () => {
  for (const lane of LANES) {
    it('when a skill is read, should cite both local reference files', () => {
      // given: the shipped SKILL.md for the lane
      // when: its reference list is read
      // then: both local reference files are cited
      const skill = read(join(REPO_ROOT, 'skills', lane, 'SKILL.md'));
      for (const file of SHARED_REFERENCES) {
        expect(skill).toContain(`references/${file}`);
      }
    });
  }
});

describe('Scenario: integration — the two copies are byte-identical', () => {
  for (const file of SHARED_REFERENCES) {
    it('when the two copies are hashed, should share one sha256', () => {
      // given: the two shipped copies of the shared reference
      // when: each file's sha256 is computed
      // then: there is exactly one hash, so a standalone install gets the same rule
      const hashes = LANES.map((lane) =>
        createHash('sha256')
          .update(read(referencePath(lane, file)))
          .digest('hex')
      );
      expect(new Set(hashes).size).toBe(1);
    });
  }
});
