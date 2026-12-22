// tests/unit/services/doctor/skill-reference-parity-branches.test.ts
//
// Branch coverage for the skill-reference-parity doctor check: depth cap,
// non-directory store entries, id normalisation, both-side messages, and the
// plugin's default root resolution (PEAKS_HOME fallback to homedir and adapters
// with or without skillInstall). Every filesystem root is a temp directory.
//
// Dimensions covered: behavior, integration, render.
// Omitted: a11y — messages are structured DoctorCheck data checked under render.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  check as skillParityCheck,
  compareSkillReferenceParity
} from '../../../../src/services/doctor/doctor-service/checks/skill-reference-parity.js';
import type {
  DoctorCheck,
  DoctorContext
} from '../../../../src/services/doctor/doctor-service/types.js';
import {
  _resetAdaptersForTesting,
  _setAdapterForTesting,
  getAdapter
} from '../../../../src/services/ide/ide-registry.js';
import type { IdeAdapter, IdeId } from '../../../../src/services/ide/ide-types.js';

declareDimensions(
  'tests/unit/services/doctor/skill-reference-parity-branches.test.ts',
  ['behavior', 'integration', 'render'],
  [{ dim: 'a11y', reason: 'messages are structured DoctorCheck data checked under render' }]
);

const tempRoots: string[] = [];
afterEach(() => {
  _resetAdaptersForTesting();
  for (const root of tempRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-parity-branch-'));
  tempRoots.push(root);
  return root;
}

function writeFile(root: string, relative: string): void {
  const target = join(root, relative);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, `${relative}\n`, 'utf8');
}

function makeContext(): DoctorContext {
  return {
    options: {},
    registry: { skills: [], failures: [] },
    skills: [],
    schemaRoot: '',
    presence: null,
    workspaceInitialized: false,
    statusLineInstalled: false,
    platform: process.platform,
    resolvedL3Root: '',
    projectRootResolver: () => null,
    isValidSessionId: () => true,
    accumulatedChecks: []
  };
}

function onlyCheck(checks: readonly DoctorCheck[]): DoctorCheck {
  expect(checks).toHaveLength(1);
  const [check] = checks;
  if (check === undefined) throw new Error('expected one check');
  return check;
}

function withSkillInstall(ide: IdeId, skillsDir: string): IdeAdapter {
  const adapter = getAdapter(ide);
  return {
    ...adapter,
    skillInstall: {
      skillsDir,
      outputStylesDir: null,
      installStrategy: 'symlink',
      envVarOverride: null
    }
  };
}

function withoutSkillInstall(ide: IdeId): IdeAdapter {
  const copy: IdeAdapter = { ...getAdapter(ide) };
  delete (copy as { skillInstall?: IdeAdapter['skillInstall'] }).skillInstall;
  return copy;
}

function withEnv(
  updates: { PEAKS_HOME: string | null; HOME: string | null; USERPROFILE: string | null },
  action: () => void
): void {
  const saved = {
    PEAKS_HOME: process.env.PEAKS_HOME,
    HOME: process.env.HOME,
    USERPROFILE: process.env.USERPROFILE
  };
  const apply = (key: 'PEAKS_HOME' | 'HOME' | 'USERPROFILE', value: string | null): void => {
    if (value === null) delete process.env[key];
    else process.env[key] = value;
  };
  apply('PEAKS_HOME', updates.PEAKS_HOME);
  apply('HOME', updates.HOME);
  apply('USERPROFILE', updates.USERPROFILE);
  try {
    action();
  } finally {
    apply('PEAKS_HOME', saved.PEAKS_HOME ?? null);
    apply('HOME', saved.HOME ?? null);
    apply('USERPROFILE', saved.USERPROFILE ?? null);
  }
}

describe('Scenario: behavior — tree walk boundaries and id normalisation', () => {
  it('when nested directories exceed the depth cap, should ignore deeper files and stay green', () => {
    // given: a canonical skill with a file more than 24 directory levels deep
    // when: the canonical and IDE trees are compared
    // then: the too-deep file is not collected and the trees compare equal
    const canonical = tempRoot();
    const ide = tempRoot();
    writeFile(canonical, 'peaks-code/SKILL.md');
    writeFile(ide, 'peaks-code/SKILL.md');
    let deep = join(canonical, 'peaks-code');
    for (let index = 0; index < 25; index += 1) {
      deep = join(deep, 'a');
      mkdirSync(deep, { recursive: true });
    }
    writeFileSync(join(deep, 'deep.md'), 'too deep\n', 'utf8');

    const check = onlyCheck(
      compareSkillReferenceParity(canonical, [{ ide: 'claude-code', skillsDir: ide }])
    );
    expect(check.id).toBe('skills:reference-parity:store');
    expect(check.ok).toBe(true);
  });

  it('when the canonical store root contains a file, should skip it and compare only skill directories', () => {
    // given: a canonical store with a README file beside one skill directory
    // when: parity is compared against a matching IDE tree
    // then: the file is not treated as a skill and the result stays green
    const canonical = tempRoot();
    const ide = tempRoot();
    writeFile(canonical, 'README.md');
    writeFile(canonical, 'peaks-code/SKILL.md');
    writeFile(ide, 'peaks-code/SKILL.md');

    const check = onlyCheck(
      compareSkillReferenceParity(canonical, [{ ide: 'claude-code', skillsDir: ide }])
    );
    expect(check.id).toBe('skills:reference-parity:store');
    expect(check.ok).toBe(true);
  });

  it('when IDE and skill names begin with punctuation, should prefix the id segments with s-', () => {
    // given: a missing reference under a skill and IDE name starting with punctuation
    // when: the divergence row is built
    // then: the id segments are safe while the message keeps the real names
    const canonical = tempRoot();
    const ide = tempRoot();
    writeFile(canonical, '_leading/SKILL.md');
    writeFile(canonical, '_leading/ref.md');
    writeFile(ide, '_leading/SKILL.md');

    const check = onlyCheck(
      compareSkillReferenceParity(canonical, [{ ide: '-ide', skillsDir: ide }])
    );
    expect(check.id).toBe('skills:reference-parity:s--ide:s-_leading');
    expect(check.message).toContain('-ide');
    expect(check.message).toContain('_leading');
    expect(check.message).toContain('missing: ref.md');
  });

  it('when a tree has both missing and extra files, should name both sides in one row', () => {
    // given: a canonical reference absent from the IDE and an IDE-only file
    // when: parity is compared
    // then: one row reports both the missing and the extra list
    const canonical = tempRoot();
    const ide = tempRoot();
    writeFile(canonical, 'peaks-code/SKILL.md');
    writeFile(canonical, 'peaks-code/ref.md');
    writeFile(ide, 'peaks-code/SKILL.md');
    writeFile(ide, 'peaks-code/local.md');

    const check = onlyCheck(
      compareSkillReferenceParity(canonical, [{ ide: 'claude-code', skillsDir: ide }])
    );
    expect(check.ok).toBe(false);
    expect(check.message).toContain('missing: ref.md');
    expect(check.message).toContain('extra: local.md');
  });
});

describe('Scenario: integration — the plugin resolves default roots safely', () => {
  it('when PEAKS_HOME is set, should compare its store against existing adapter roots only', () => {
    // given: a PEAKS_HOME temp store, one adapter with an existing root, one with a missing root
    // when: the plugin runs without injected roots
    // then: only the existing IDE root is compared and the missing reference is reported
    const home = tempRoot();
    const claudeSkills = tempRoot();
    const missingSkills = join(tempRoot(), 'absent');
    const canonicalStore = join(home, 'skills');
    writeFile(canonicalStore, 'peaks-code/SKILL.md');
    writeFile(canonicalStore, 'peaks-code/ref.md');
    writeFile(claudeSkills, 'peaks-code/SKILL.md');
    _resetAdaptersForTesting();
    _setAdapterForTesting('claude-code', withSkillInstall('claude-code', claudeSkills));
    _setAdapterForTesting('zcode', withSkillInstall('zcode', missingSkills));

    withEnv({ PEAKS_HOME: home, HOME: null, USERPROFILE: null }, () => {
      const check = onlyCheck(skillParityCheck.run(makeContext()) as readonly DoctorCheck[]);
      expect(check.id).toBe('skills:reference-parity:claude-code:peaks-code');
      expect(check.ok).toBe(false);
      expect(check.message).toContain('missing: ref.md');
    });
  });

  it('when PEAKS_HOME is absent, should fall back to homedir and report nothing to compare', () => {
    // given: a temp home containing a canonical store and adapters without skillInstall
    // when: the plugin runs without PEAKS_HOME
    // then: the store row is green and names the homedir-derived store path
    const fakeHome = tempRoot();
    const canonicalStore = join(fakeHome, '.peaks', 'skills');
    writeFile(canonicalStore, 'peaks-code/SKILL.md');
    _resetAdaptersForTesting();
    _setAdapterForTesting('claude-code', withoutSkillInstall('claude-code'));
    _setAdapterForTesting('zcode', withoutSkillInstall('zcode'));

    withEnv({ PEAKS_HOME: null, HOME: fakeHome, USERPROFILE: fakeHome }, () => {
      const check = onlyCheck(skillParityCheck.run(makeContext()) as readonly DoctorCheck[]);
      expect(check.id).toBe('skills:reference-parity:store');
      expect(check.ok).toBe(true);
      expect(check.message).toContain(canonicalStore);
      expect(check.message).toContain('nothing to compare');
    });
  });

  it('when PEAKS_HOME is whitespace, should ignore it and fall back to homedir', () => {
    // given: a whitespace PEAKS_HOME and a temp home containing the canonical store
    // when: the plugin runs without injected roots
    // then: trimming makes PEAKS_HOME empty and the homedir store is used
    const fakeHome = tempRoot();
    const canonicalStore = join(fakeHome, '.peaks', 'skills');
    writeFile(canonicalStore, 'peaks-code/SKILL.md');
    _resetAdaptersForTesting();
    _setAdapterForTesting('claude-code', withoutSkillInstall('claude-code'));
    _setAdapterForTesting('zcode', withoutSkillInstall('zcode'));

    withEnv({ PEAKS_HOME: '   ', HOME: fakeHome, USERPROFILE: fakeHome }, () => {
      const check = onlyCheck(skillParityCheck.run(makeContext()) as readonly DoctorCheck[]);
      expect(check.id).toBe('skills:reference-parity:store');
      expect(check.ok).toBe(true);
      expect(check.message).toContain(canonicalStore);
    });
  });
});
