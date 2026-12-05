// tests/unit/skills/rd-prd-reference-sync.test.ts
//
// F17: PRD and RD had no co-design window — a setpoint change reworked both
// sides — and no shared artifact for parallel exploration. F23: the RD skill
// still called `rd/tech-doc.md` mandatory while its own reference said v2.11.0
// removed it. This file reads the shipped references from disk and pins both
// fixes, so a later edit cannot silently drop the window or re-introduce the
// tech-doc requirement.
//
// Dimensions covered:
//   - render:      the reference prose carries every required marker
//   - behavior:    the SKILL links the window; the tech-doc flow is sync'd
//   - integration: the real files on disk under skills/
//   - a11y:        OMITTED (no human-visible surface beyond the assertions)

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/skills/rd-prd-reference-sync.test.ts',
  ['render', 'behavior', 'integration'],
  [{ dim: 'a11y', reason: 'no human-visible surface beyond the assertion messages' }]
);

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const SKILLS = join(REPO_ROOT, 'skills', 'bee');

const PRD_REFERENCE = join(SKILLS, 'peaks-prd', 'references', 'co-design-window.md');
const RD_REFERENCE = join(SKILLS, 'peaks-rd', 'references', 'co-design-window.md');
const PRD_SKILL = join(SKILLS, 'peaks-prd', 'SKILL.md');
const RD_SKILL = join(SKILLS, 'peaks-rd', 'SKILL.md');
const RD_GATES = join(SKILLS, 'peaks-rd', 'references', 'rd-transition-gates.md');
const RD_RUNBOOK = join(SKILLS, 'peaks-rd', 'references', 'rd-runbook.md');
const RD_CODEGRAPH = join(SKILLS, 'peaks-rd', 'references', 'codegraph-project-analysis.md');
const RD_LIBRARY = join(SKILLS, 'peaks-rd', 'references', 'library-version-awareness.md');

/** The co-design markers both references must carry. */
const CO_DESIGN_MARKERS = [
  'spike-<rid>.md',
  'convergence-check',
  'parallel explore',
  'serial freeze',
  'acl',
  'shared contract',
  'generated mock',
  'contract diff'
] as const;

function read(path: string): string {
  return readFileSync(path, 'utf8');
}

/** Prose wraps; a marker split across two lines is still one phrase. */
function normalized(path: string): string {
  return read(path).toLowerCase().replace(/\s+/g, ' ');
}

describe('Scenario: render — both co-design references carry every marker', () => {
  it('when the PRD reference is read, should name the window, the artifact and the ACL', () => {
    // given: the shipped peaks-prd co-design reference
    // when: it is searched for the required markers
    // then: every marker is present, so the window cannot be dropped silently
    const reference = normalized(PRD_REFERENCE);
    for (const marker of CO_DESIGN_MARKERS) {
      expect(reference, `peaks-prd reference must contain "${marker}"`).toContain(marker);
    }
  });

  it('when the RD reference is read, should name the window, the artifact and the ACL', () => {
    // given: the shipped peaks-rd co-design reference
    // when: it is searched for the required markers
    // then: every marker is present
    const reference = normalized(RD_REFERENCE);
    for (const marker of CO_DESIGN_MARKERS) {
      expect(reference, `peaks-rd reference must contain "${marker}"`).toContain(marker);
    }
  });
});

describe('Scenario: behavior — both SKILL files link the window', () => {
  it('when the PRD skill is read, should point at the co-design reference', () => {
    // given: the shipped peaks-prd SKILL.md
    // when: its reference links are read
    // then: the co-design window is linked and its heading names the window
    const skill = read(PRD_SKILL);
    expect(skill).toContain('references/co-design-window.md');
    expect(skill).toContain('## Requirement / tech co-design window');
  });

  it('when the RD skill is read, should point at the co-design reference', () => {
    // given: the shipped peaks-rd SKILL.md
    // when: its reference links are read
    // then: the co-design window is linked and its heading names the window
    const skill = read(RD_SKILL);
    expect(skill).toContain('references/co-design-window.md');
    expect(skill).toContain('## Requirement / tech co-design window');
  });
});

describe('Scenario: integration — the RD flow no longer requires tech-doc', () => {
  it('when the RD skill is read, should require the planning record and the immutable handoff', () => {
    // given: the shipped peaks-rd SKILL.md
    // when: its planning-artifact section is read
    // then: the mandatory artifact is rd/requests/<rid>.md, not tech-doc.md
    const skill = read(RD_SKILL);
    expect(skill).toContain('## Mandatory planning artifact (RD-side)');
    expect(skill).toContain('`rd/requests/<rid>.md`');
    expect(skill).toContain('immutable peaks-prd handoff');
    expect(skill).not.toContain('MUST produce a tech-doc artifact');
    expect(skill).not.toContain('## Mandatory tech-doc output');
  });

  it('when the transition gates are read, should list the planning record and the handoff', () => {
    // given: the shipped rd-transition-gates.md
    // when: the required-file table and Gate B are read
    // then: no row or gate still demands rd/tech-doc.md
    const gates = read(RD_GATES);
    expect(gates).not.toContain('tech-doc');
    expect(gates).toContain('rd/requests/<rid>.md');
    expect(gates).toContain('prd/handoff-<rid>.md');
  });

  it('when the runbook and two role references are read, should carry no tech-doc requirement', () => {
    // given: the runbook plus the codegraph and library-version references
    // when: each is searched for the removed artifact
    // then: none of them still names tech-doc as a required output
    for (const path of [RD_RUNBOOK, RD_CODEGRAPH, RD_LIBRARY]) {
      expect(read(path), `${path} must not require tech-doc`).not.toContain('tech-doc');
    }
  });
});
