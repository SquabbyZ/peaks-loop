// tests/unit/services/quality/e2e-alias-path.test.ts
//
// Regression for the macOS-only E2E containment false positive: a project root
// reached through a directory alias (macOS `/var` -> `/private/var`) refused a
// suite file the injected runner never created on disk. The explicit alias
// reproduces the same shape on every platform, so the arm is green on Windows
// and Linux as well as macOS.
//
// Dimensions covered: behavior (the report verdict) and integration (a real
// directory alias on the filesystem). render is omitted (no document is
// asserted); a11y is omitted (the CLI envelope test asserts exit codes and
// messages).

import {
  mkdirSync,
  mkdtempSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  REPLAY,
  TOOL,
  fixedRunner,
  reportDocument,
  selfStep,
  testResult
} from '../../_setup/e2e-report.js';
import { loadQualityConfig } from '~/src/services/quality/quality-config.js';
import { runE2eCheck } from '~/src/services/quality/quality-e2e.js';

declareDimensions(
  'tests/unit/services/quality/e2e-alias-path.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'no document is asserted' },
    { dim: 'a11y', reason: 'the CLI envelope test asserts exit codes and messages' }
  ]
);

const NOW = new Date('2026-12-13T06:00:00.000Z');
const ALIAS_TYPE = process.platform === 'win32' ? 'junction' : 'dir';

/** Remove a directory alias itself; never recurse through it into its target. */
function removeAlias(alias: string): void {
  try {
    if (process.platform === 'win32') rmdirSync(alias);
    else unlinkSync(alias);
  } catch {
    // the alias was never created, or a previous cleanup already removed it
  }
}

/** Probe once: a restricted host skips the alias case instead of failing it. */
function canAliasDirectory(): boolean {
  const real = mkdtempSync(join(tmpdir(), 'peaks-e2e-alias-probe-'));
  const alias = `${real}-alias`;
  try {
    symlinkSync(real, alias, ALIAS_TYPE);
    return true;
  } catch {
    return false;
  } finally {
    removeAlias(alias);
    rmSync(real, { recursive: true, force: true });
  }
}

const ALIAS_SUPPORTED = canAliasDirectory();

describe('(behavior) containment follows the canonical project root', () => {
  it.skipIf(!ALIAS_SUPPORTED)(
    'when the project root is reached through a directory alias, should not refuse a missing suite file',
    async () => {
      // given: a real project directory, an alias to it, and a suite file that does not exist
      const real = mkdtempSync(join(tmpdir(), 'peaks-e2e-alias-'));
      const alias = `${real}-alias`;
      symlinkSync(real, alias, ALIAS_TYPE);
      try {
        mkdirSync(join(alias, '.peaks', 'quality'), { recursive: true });
        writeFileSync(
          join(alias, '.peaks', 'quality', 'config.json'),
          `${JSON.stringify({ e2e: { suites: REPLAY } }, null, 2)}\n`,
          'utf8'
        );
        const { runner } = fixedRunner(reportDocument([testResult('a', [selfStep('a')])]));
        // when: the e2e check runs with the alias as the project root
        const report = await runE2eCheck({
          projectRoot: alias,
          config: loadQualityConfig(alias),
          releaseId: 'rel-1',
          stage: 'pre-release',
          now: NOW,
          runner,
          tool: () => TOOL
        });
        // then: the aliased root alone is not an escape, so the suite is judged and passes
        expect(report.reasonCode).not.toBe('QUALITY_E2E_PATH_UNSAFE');
        expect(report.status).toBe('pass');
      } finally {
        removeAlias(alias);
        rmSync(real, { recursive: true, force: true });
      }
    }
  );
});
