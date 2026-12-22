// tests/unit/services/workflow/plan-body-builders.test.ts
//
// Direct coverage for the deterministic security-test-plan and perf-baseline
// markdown builders. They scan a project's package.json, sensitive service
// directories, auth-named TypeScript files and CLI command modules.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  buildPerfPlanBody,
  buildSecurityPlanBody
} from '../../../../src/services/workflow/plan-body-builders.js';

declareDimensions('tests/unit/services/workflow/plan-body-builders.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

function tempProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-plan-builders-'));
  roots.push(root);
  return root;
}

function writeFile(root: string, relativePath: string, content = ''): void {
  const full = join(root, relativePath);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, content, 'utf8');
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — security plan inventories project files and dependencies', () => {
  it('when a project has dependencies, sensitive services and auth files, should inventory all of them', () => {
    // given: a project with package.json, every sensitive service dir and nested auth files
    // when: the security plan body is built
    // then: every sensitive dir is listed with its TypeScript files and skipped dirs stay out
    const root = tempProject();
    writeFile(
      root,
      'package.json',
      JSON.stringify({
        dependencies: { zod: '^4', axios: '^1' },
        optionalDependencies: { optB: '1', optA: '1' }
      })
    );
    writeFile(root, 'src/services/auth/z.ts');
    writeFile(root, 'src/services/auth/a.ts');
    writeFile(root, 'src/services/auth/nested/b.ts');
    writeFile(root, 'src/services/security/s.ts');
    writeFile(root, 'src/services/secrets/sec.ts');
    writeFile(root, 'src/services/payments/p.ts');
    writeFile(root, 'src/services/filesystem/fs.ts');
    writeFile(root, 'src/services/unlisted/skip.ts');
    writeFile(root, 'src/features/auth/login.ts');
    writeFile(root, 'src/utils/auth.ts');
    writeFile(root, 'src/utils/AUTH.TS');
    writeFile(root, 'src/utils/other.ts');
    writeFile(root, 'src/utils/auth.js');
    writeFile(root, 'src/node_modules/auth.ts');
    writeFile(root, 'src/dist/auth.ts');
    writeFile(root, 'src/.git/auth.ts');

    const body = buildSecurityPlanBody(root);

    expect(body).toContain('# Security Test Plan (project-level)');
    expect(body).toContain('Generated: 2026-01-01T00:00:00.000Z');
    expect(body).toContain('## Threat Model');
    expect(body).toContain('### auth');
    expect(body).toContain(join(root, 'src', 'services', 'auth', 'a.ts'));
    expect(body).toContain(join(root, 'src', 'services', 'auth', 'nested', 'b.ts'));
    expect(body).toContain(join(root, 'src', 'services', 'security', 's.ts'));
    expect(body).toContain(join(root, 'src', 'services', 'secrets', 'sec.ts'));
    expect(body).toContain(join(root, 'src', 'services', 'payments', 'p.ts'));
    expect(body).toContain(join(root, 'src', 'services', 'filesystem', 'fs.ts'));
    expect(body).not.toContain('unlisted');
    expect(body).not.toContain('other.ts');
    expect(body).not.toContain('auth.js');
    expect(body).not.toContain('node_modules');
  });

  it('when optionalDependencies and dependencies are present, should sort each list', () => {
    // given: unsorted dependency maps
    // when: the security plan body is built
    // then: bullets follow sorted key order inside their own sections
    const root = tempProject();
    writeFile(
      root,
      'package.json',
      JSON.stringify({
        dependencies: { zebra: '1', alpha: '1' },
        optionalDependencies: { zeta: '1', beta: '1' }
      })
    );

    const body = buildSecurityPlanBody(root);

    expect(body.indexOf('- alpha')).toBeLessThan(body.indexOf('- zebra'));
    expect(body.indexOf('- beta')).toBeLessThan(body.indexOf('- zeta'));
    expect(body).toContain('### dependencies');
    expect(body).toContain('### optionalDependencies');
  });

  it('when optional fields are missing from package.json, should still produce a complete plan', () => {
    // given: a minimal package.json with no dependency fields
    // when: the security plan body is built
    // then: the plan is complete and dependency sections use the none placeholder
    const root = tempProject();
    writeFile(root, 'package.json', JSON.stringify({ name: 'minimal' }));

    const body = buildSecurityPlanBody(root);

    expect(body).toContain('### dependencies\n- (none)');
    expect(body).toContain('### optionalDependencies\n- (none)');
    expect(body).toContain('## Test Matrix');
    expect(body).toContain('- Auth boundary: covered by peaks-qa per-slice diff scan.');
  });
});

describe('integration — missing and malformed inputs degrade to empty inventories', () => {
  it('when package.json and source directories are absent, should render none placeholders', () => {
    // given: an empty project directory
    // when: the security plan is built
    // then: each empty section has a none placeholder and no throw occurs
    const root = tempProject();

    const body = buildSecurityPlanBody(root);

    expect(body).toContain('## Auth Surface (*auth*.ts files repo-wide)');
    expect(body.match(/- \(none\)/g)?.length).toBe(8);
    for (const dir of ['auth', 'security', 'secrets', 'payments', 'filesystem']) {
      expect(body).toContain(`### ${dir}`);
    }
  });

  it('when package.json is invalid JSON, should treat dependencies as empty', () => {
    // given: a malformed package.json
    // when: the security plan body is built
    // then: the dependency list is empty but generation succeeds
    const root = tempProject();
    writeFile(root, 'package.json', '{not json');

    const body = buildSecurityPlanBody(root);

    expect(body).toContain('### dependencies\n- (none)');
    expect(body).toContain('### optionalDependencies\n- (none)');
  });

  it('when sensitive directories contain nested files and non-ts files, should include only ts files', () => {
    // given: nested directories and a non-ts file under a sensitive service
    // when: the security plan body is built
    // then: the nested ts file is listed while non-ts entries are ignored
    const root = tempProject();
    writeFile(root, 'src/services/security/deep/nested.ts');
    writeFile(root, 'src/services/security/readme.md');
    writeFile(root, 'src/services/security/notes.txt');

    const body = buildSecurityPlanBody(root);

    expect(body).toContain(join(root, 'src', 'services', 'security', 'deep', 'nested.ts'));
    expect(body).not.toContain('readme.md');
    expect(body).not.toContain('notes.txt');
  });
});

describe('render — perf baseline lists CLI command modules', () => {
  it('when command modules exist, should list only *-commands.ts files in sorted order', () => {
    // given: matching and non-matching files plus a directory under cli/commands
    // when: the perf baseline body is built
    // then: only the two module files appear, sorted, inside the inventory section
    const root = tempProject();
    writeFile(root, 'src/cli/commands/z-commands.ts');
    writeFile(root, 'src/cli/commands/a-commands.ts');
    writeFile(root, 'src/cli/commands/helper.ts');
    mkdirSync(join(root, 'src', 'cli', 'commands', 'nested-commands.ts'), { recursive: true });

    const body = buildPerfPlanBody(root);

    expect(body).toContain('# Performance Baseline (project-level)');
    expect(body).toContain('Generated: 2026-01-01T00:00:00.000Z');
    expect(body).toContain('## CLI Command Inventory');
    expect(body.indexOf('- a-commands.ts')).toBeGreaterThan(-1);
    expect(body.indexOf('- z-commands.ts')).toBeGreaterThan(body.indexOf('- a-commands.ts'));
    expect(body).not.toContain('helper.ts');
    expect(body).not.toContain('nested-commands.ts');
  });

  it('when the commands directory is missing, should render the none placeholder and fixed sections', () => {
    // given: a project without src/cli/commands
    // when: the perf baseline body is built
    // then: the inventory is none and the fixed route/baseline/threshold text remains
    const root = tempProject();

    const body = buildPerfPlanBody(root);

    expect(body).toContain('## CLI Command Inventory\n- (none)');
    expect(body).toContain('## Routes / Hooks');
    expect(body).toContain('## Baseline Measurements');
    expect(body).toContain('## Thresholds');
  });
});

describe('a11y — generated markdown is readable and deterministic', () => {
  it('when built twice from the same project, should produce byte-identical markdown', () => {
    // given: a small project with one command module
    // when: both builders run twice
    // then: their output is deterministic for a person and for diff review
    const root = tempProject();
    writeFile(root, 'src/cli/commands/demo-commands.ts');
    writeFile(root, 'package.json', JSON.stringify({ dependencies: { zod: '^4' } }));

    expect(buildPerfPlanBody(root)).toBe(buildPerfPlanBody(root));
    expect(buildSecurityPlanBody(root)).toBe(buildSecurityPlanBody(root));
  });

  it('when the security plan has no auth files, should say so under the auth surface heading', () => {
    // given: an empty project
    // when: the security plan body is built
    // then: the auth surface section is followed directly by the none placeholder
    const root = tempProject();

    const body = buildSecurityPlanBody(root);

    expect(body).toContain('## Auth Surface (*auth*.ts files repo-wide)\n- (none)');
  });
});
