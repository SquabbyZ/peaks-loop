import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions('tests/unit/skills/motion-gate-docs.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const read = (...parts: string[]): string => readFileSync(join(...parts), 'utf8');

const CATALOG = read('skills', 'peaks-design', 'references', 'motion-pattern-catalog.md');
const DESIGN_SKILL = read('skills', 'peaks-design', 'SKILL.md');
const RACE_SKILL = read('skills', 'peaks-race-design', 'SKILL.md');
const RACE_QUICK = read('skills', 'peaks-race-design', 'references', 'design-quick.md');

const CODES = [
  'DESIGN_MOTION_STACKING',
  'DESIGN_MOTION_FALLBACK_MISSING',
  'DESIGN_MOTION_REDUCED_MOTION_MISSING',
  'DESIGN_MOTION_RED_LINE',
  'DESIGN_MOTION_SCROLL_HIJACK',
  'DESIGN_MOTION_UNKNOWN_PATTERN'
];

describe('Scenario: behavior — the motion contract is documented', () => {
  it('when the catalog is read, should document the shape and every code', () => {
    // given: the peaks-design motion catalog
    // when: its declaring section is read
    // then: it names the file, the five required fields and every rule code
    expect(CATALOG).toContain('## Declaring motion in `design/motion.json`');
    for (const field of [
      '"routes"',
      '"name"',
      '"heavy"',
      '"fallback"',
      '"reducedMotion"',
      '"acceptedRisk"'
    ]) {
      expect(CATALOG, field).toContain(field);
    }
    for (const code of CODES) expect(CATALOG, code).toContain(code);
  });

  it('when each design skill is read, should point at the motion contract', () => {
    // given: the peaks-design and peaks-race-design skill bodies
    // when: each motion section is read
    // then: both name design/motion.json and every rule code
    for (const body of [DESIGN_SKILL, RACE_SKILL]) {
      expect(body).toContain('design/motion.json');
      for (const code of CODES) expect(body, code).toContain(code);
    }
  });

  it('when the race quick reference is read, should state the shape and the codes', () => {
    // given: the fast-lane quick reference
    // when: its motion red lines are read
    // then: it carries the declaration shape and the deterministic codes
    expect(RACE_QUICK).toContain('design/motion.json');
    expect(RACE_QUICK).toContain('"reducedMotion"');
    for (const code of CODES) expect(RACE_QUICK, code).toContain(code);
  });
});
