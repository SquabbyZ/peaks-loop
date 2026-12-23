// tests/unit/doctor/skill-foreign-links.test.ts
//
// The skill-reference-parity doctor check also warns when an IDE-side
// `peaks-*` skill is a symlink to a copy outside the canonical skill store.
// Upgrades refresh the canonical store, so a foreign link keeps loading the
// old copy after `npm i -g`; this read-only warning names the mismatch.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { compareSkillReferenceParity } from '../../../src/services/doctor/doctor-service/checks/skill-reference-parity.js';

declareDimensions('tests/unit/doctor/skill-foreign-links.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

function tempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'peaks-foreign-link-'));
  roots.push(dir);
  return dir;
}

function writeSkill(root: string, skill: string): void {
  mkdirSync(join(root, skill), { recursive: true });
  writeFileSync(join(root, skill, 'SKILL.md'), '# skill\n', 'utf8');
}

function linkDirectory(target: string, link: string): void {
  symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');
}

afterEach(() => {
  while (roots.length > 0) {
    const dir = roots.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe('skill foreign link detection', () => {
  it('when an IDE peaks skill links outside the canonical store, should emit one warning row', () => {
    // given: a canonical store skill and an IDE link pointing at an external directory
    // when: skill-reference-parity compares the trees
    // then: a warning names the foreign link, the target and the repair hint
    const root = tempRoot();
    const canonical = join(root, 'canonical');
    const external = join(root, 'external');
    const ide = join(root, 'ide');
    writeSkill(canonical, 'peaks-code');
    writeSkill(external, 'peaks-code');
    mkdirSync(ide, { recursive: true });
    linkDirectory(join(external, 'peaks-code'), join(ide, 'peaks-code'));

    const checks = compareSkillReferenceParity(canonical, [{ ide: 'claude-code', skillsDir: ide }]);
    const foreign = checks.find(
      (check) => check.id === 'skills:foreign-link:claude-code:peaks-code'
    );

    expect(foreign).toBeDefined();
    expect(foreign?.ok).toBe(false);
    expect(foreign?.severity).toBe('warning');
    expect(foreign?.message).toContain(external);
    expect(foreign?.message).toContain(canonical);
    expect(foreign?.message).toContain('peaks skill sync');
  });

  it('when an IDE peaks skill links into the canonical store, should stay clean', () => {
    // given: a canonical skill and an IDE link resolving inside the canonical store
    // when: skill-reference-parity compares the trees
    // then: no foreign-link row is emitted and the store row is green
    const root = tempRoot();
    const canonical = join(root, 'canonical');
    const ide = join(root, 'ide');
    writeSkill(canonical, 'peaks-code');
    mkdirSync(ide, { recursive: true });
    linkDirectory(join(canonical, 'peaks-code'), join(ide, 'peaks-code'));

    const checks = compareSkillReferenceParity(canonical, [{ ide: 'claude-code', skillsDir: ide }]);

    expect(checks.map((check) => check.id)).toEqual(['skills:reference-parity:store']);
    expect(checks[0]?.ok).toBe(true);
  });

  it('when a non-peaks symlink links outside the store, should ignore it', () => {
    // given: a user-authored skill link with a non-peaks name
    // when: skill-reference-parity compares the trees
    // then: only the canonical skill is compared and no foreign warning appears
    const root = tempRoot();
    const canonical = join(root, 'canonical');
    const external = join(root, 'external');
    const ide = join(root, 'ide');
    writeSkill(canonical, 'peaks-code');
    writeSkill(external, 'my-skill');
    mkdirSync(ide, { recursive: true });
    linkDirectory(join(canonical, 'peaks-code'), join(ide, 'peaks-code'));
    linkDirectory(join(external, 'my-skill'), join(ide, 'my-skill'));

    const checks = compareSkillReferenceParity(canonical, [{ ide: 'claude-code', skillsDir: ide }]);

    expect(checks.some((check) => check.id.includes('foreign-link'))).toBe(false);
  });
});
