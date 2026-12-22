// tests/unit/services/doctor/skill-reference-parity-fs-faults.test.ts
//
// Filesystem fault injection for skill-reference-parity: the catch arms that
// real permissions cannot reach deterministically on every host (unreadable
// stat/realpath/readdir and entries that are neither file nor directory) are
// driven by a partial node:fs mock that delegates everything else to the real
// module. Temp roots are used for every path.
//
// Dimensions covered: behavior, integration, render.
// Omitted: a11y — check rows are structured data asserted under render.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  const marker = (value: unknown): string => String(value).replace(/\\/g, '/');
  return {
    ...actual,
    realpathSync: ((path: string) => {
      if (marker(path).includes('fault-realpath-throw')) throw new Error('realpath fault');
      return actual.realpathSync(path);
    }) as typeof actual.realpathSync,
    readdirSync: ((path: string) => {
      if (marker(path).includes('fault-readdir-throw')) throw new Error('readdir fault');
      return actual.readdirSync(path);
    }) as typeof actual.readdirSync,
    statSync: ((path: string) => {
      const text = marker(path);
      if (text.includes('fault-stat-throw')) throw new Error('stat fault');
      if (text.includes('fault-stat-other')) {
        return {
          isDirectory: () => false,
          isFile: () => false
        } as unknown as ReturnType<typeof actual.statSync>;
      }
      return actual.statSync(path);
    }) as typeof actual.statSync
  };
});

import { declareDimensions } from '../../_setup/4dim-template.js';
import { compareSkillReferenceParity } from '../../../../src/services/doctor/doctor-service/checks/skill-reference-parity.js';
import type { DoctorCheck } from '../../../../src/services/doctor/doctor-service/types.js';

declareDimensions(
  'tests/unit/services/doctor/skill-reference-parity-fs-faults.test.ts',
  ['behavior', 'integration', 'render'],
  [{ dim: 'a11y', reason: 'check rows are structured data asserted under render' }]
);

const tempRoots: string[] = [];
afterEach(() => {
  for (const root of tempRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-parity-fault-'));
  tempRoots.push(root);
  return root;
}

function onlyCheck(checks: readonly DoctorCheck[]): DoctorCheck {
  expect(checks).toHaveLength(1);
  const [check] = checks;
  if (check === undefined) throw new Error('expected one check');
  return check;
}

describe('Scenario: behavior — unreadable store failure rows', () => {
  it('when the canonical store stat throws, should report it cannot be read', () => {
    // given: a canonical store whose path triggers a stat failure
    // when: parity is compared
    // then: the store row is red and says it cannot be read
    const canonical = join(tempRoot(), 'fault-stat-throw', 'skills');
    mkdirSync(canonical, { recursive: true });

    const check = onlyCheck(compareSkillReferenceParity(canonical, []));
    expect(check.id).toBe('skills:reference-parity:store');
    expect(check.ok).toBe(false);
    expect(check.severity).toBe('warning');
    expect(check.message).toContain(canonical);
    expect(check.message).toContain('cannot be read');
  });

  it('when the canonical store readdir throws, should report it is not readable', () => {
    // given: an existing store directory whose listing fails
    // when: parity is compared
    // then: the store row is red and says it is not readable
    const canonical = join(tempRoot(), 'fault-readdir-throw', 'skills');
    mkdirSync(canonical, { recursive: true });

    const check = onlyCheck(compareSkillReferenceParity(canonical, []));
    expect(check.id).toBe('skills:reference-parity:store');
    expect(check.ok).toBe(false);
    expect(check.message).toContain('is not readable');
  });

  it('when the canonical store is neither a file nor a directory, should report it is not a directory', () => {
    // given: an existing path whose stat reports neither directory nor file
    // when: parity is compared
    // then: the store row is red and says it is not a directory
    const canonical = join(tempRoot(), 'fault-stat-other', 'skills');
    mkdirSync(canonical, { recursive: true });

    const check = onlyCheck(compareSkillReferenceParity(canonical, []));
    expect(check.id).toBe('skills:reference-parity:store');
    expect(check.ok).toBe(false);
    expect(check.message).toContain('is not a directory');
  });
});

describe('Scenario: integration — skill tree faults are skipped cleanly', () => {
  it('when a skill directory realpath fails, should collect no files and compare equal', () => {
    // given: a canonical and IDE skill whose directory realpath fails
    // when: parity is compared
    // then: both sides collect nothing and the result is green
    const canonical = tempRoot();
    const ide = tempRoot();
    const skillDir = join(canonical, 'fault-realpath-throw');
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(join(skillDir, 'SKILL.md'), 'x\n', 'utf8');
    mkdirSync(ide, { recursive: true });

    const check = onlyCheck(
      compareSkillReferenceParity(canonical, [{ ide: 'claude-code', skillsDir: ide }])
    );
    expect(check.id).toBe('skills:reference-parity:store');
    expect(check.ok).toBe(true);
  });

  it('when a skill directory listing fails, should treat it as empty and stay green', () => {
    // given: a canonical skill whose readdir fails and an empty IDE root
    // when: parity is compared
    // then: the unreadable skill contributes no files and the pair compares equal
    const canonical = tempRoot();
    const ide = tempRoot();
    const skillDir = join(canonical, 'fault-readdir-throw');
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(join(skillDir, 'SKILL.md'), 'x\n', 'utf8');
    mkdirSync(ide, { recursive: true });

    const check = onlyCheck(
      compareSkillReferenceParity(canonical, [{ ide: 'claude-code', skillsDir: ide }])
    );
    expect(check.id).toBe('skills:reference-parity:store');
    expect(check.ok).toBe(true);
  });

  it('when entries in a skill tree are other or stat throws, should ignore them', () => {
    // given: a canonical skill with a normal file plus other-shaped and stat-failing entries
    // when: parity is compared against an IDE tree holding only the normal file
    // then: the bad entries are skipped and the result is green
    const canonical = tempRoot();
    const ide = tempRoot();
    const skillDir = join(canonical, 'peaks-code');
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(join(skillDir, 'SKILL.md'), 'x\n', 'utf8');
    writeFileSync(join(skillDir, 'fault-stat-other'), 'o\n', 'utf8');
    writeFileSync(join(skillDir, 'fault-stat-throw'), 't\n', 'utf8');
    const ideSkill = join(ide, 'peaks-code');
    mkdirSync(ideSkill, { recursive: true });
    writeFileSync(join(ideSkill, 'SKILL.md'), 'x\n', 'utf8');

    const check = onlyCheck(
      compareSkillReferenceParity(canonical, [{ ide: 'claude-code', skillsDir: ide }])
    );
    expect(check.id).toBe('skills:reference-parity:store');
    expect(check.ok).toBe(true);
  });
});
