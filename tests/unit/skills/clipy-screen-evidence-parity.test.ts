// tests/unit/skills/clipy-screen-evidence-parity.test.ts
//
// The Clipy screen-evidence reference is read by both quality skills. A
// cross-skill `../...` citation breaks a standalone skill install, so each
// skill ships its own copy — and the two copies are held byte-identical here
// so a later edit cannot silently drift. Every copy must keep naming the
// `peaks quality screen` wrapper, its consent flag, the auth failure code and
// the untrusted-content rule.
//
// Dimensions covered:
//   - render:      each reference carries its required section markers
//   - behavior:    both skills cite their local copy and the wrapper
//   - integration: the two copies are byte-identical on the real tree
//   - a11y:        omitted — documentation has no human-facing surface of its own

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/skills/clipy-screen-evidence-parity.test.ts',
  ['render', 'behavior', 'integration'],
  [
    {
      dim: 'a11y',
      reason: 'the references are documentation; assertion messages are their only surface'
    }
  ]
);

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const REFERENCE = 'clipy-screen-evidence.md';
const COPIES = [
  join(REPO_ROOT, 'skills', 'peaks-quality', 'references', REFERENCE),
  join(REPO_ROOT, 'skills', 'peaks-race-quality', 'references', REFERENCE)
] as const;
const SKILLS = [
  join(REPO_ROOT, 'skills', 'peaks-quality', 'SKILL.md'),
  join(REPO_ROOT, 'skills', 'peaks-race-quality', 'SKILL.md')
] as const;

const MARKERS = [
  'peaks quality screen',
  'peaks quality screen context-read',
  '--allow-external',
  'QUALITY_SCREEN_AUTH_REQUIRED',
  'QUALITY_TOOL_EXTERNAL_CONSENT_REQUIRED',
  'untrusted',
  'tool-clipy-<action>-<subject>.json',
  'recheck',
  'wrapped by `peaks quality screen`',
  'clipy delete'
] as const;

function read(path: string): string {
  return readFileSync(path, 'utf8');
}

describe('Scenario: render — every shipped copy carries its required markers', () => {
  for (const path of COPIES) {
    it('when a shipped copy is read, should carry its required section markers', () => {
      // given: a shipped clipy-screen-evidence copy
      // when: it is searched for the required wrapper and consent markers
      // then: every marker is present, so the wrapper rules cannot be silently dropped
      const text = read(path);
      for (const marker of MARKERS) {
        expect(text, `${path} must contain "${marker}"`).toContain(marker);
      }
    });
  }
});

describe('Scenario: behavior — both skills cite their local copies', () => {
  for (const path of SKILLS) {
    it('when a quality skill is read, should cite its local Clipy reference and wrapper', () => {
      // given: a shipped quality SKILL.md
      // when: its reference list and Clipy section are read
      // then: the local reference file and the peaks quality screen wrapper are named
      const text = read(path);
      expect(text).toContain(`references/${REFERENCE}`);
      expect(text).toContain('peaks quality screen');
    });
  }
});

describe('Scenario: integration — the two copies are byte-identical', () => {
  it('when the two copies are hashed, should share one sha256', () => {
    // given: the two shipped copies of the Clipy screen-evidence reference
    // when: each file's sha256 is computed
    // then: there is exactly one hash, so a standalone install gets the same rules
    const hashes = COPIES.map((path) => createHash('sha256').update(read(path)).digest('hex'));
    expect(new Set(hashes).size).toBe(1);
  });
});
