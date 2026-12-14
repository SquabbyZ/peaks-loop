// tests/unit/services/quality/toolchain-ondemand.test.ts
//
// Isolated on-demand resolution for @hoppscotch/cli when peaks's own module
// tree lacks it: runToolDoctor and runQualityTool resolve the package under
// <projectRoot>/node_modules and degrade to not-run when absent.
//
// Dimensions covered:
//   - behavior:    project-local @hoppscotch/cli passes; absent stays not-run
//   - integration: reads real package.json and bin/hopp.js inside temp project

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/services/quality/toolchain-ondemand.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'doctor line formatting is covered in toolchain.test.ts' },
    { dim: 'a11y', reason: 'CLI envelope codes are covered in quality-toolchain-cli.test.ts' }
  ]
);

const roots: string[] = [];
afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
  vi.restoreAllMocks();
  vi.resetModules();
});

function makeRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'peaks-hopp-ondemand-'));
  roots.push(dir);
  return dir;
}

describe('(behavior) project-local @hoppscotch/cli on-demand resolution', () => {
  it('when @hoppscotch/cli is only in projectRoot node_modules, should resolve in doctor and runQualityTool and stay not-run when absent', async () => {
    // given: peaks own tree lacks @hoppscotch/cli while projectRoot installs 0.31.4
    // when: runToolDoctor and runQualityTool run against projectRoot and an empty project
    // then: projectRoot is ready/pass using the local bin, while the empty project is not-run
    vi.doMock('node:module', () => ({
      createRequire: (filename: string | URL) => {
        const real = createRequire(filename);
        const wrapped = ((id: string) => real(id)) as NodeRequire;
        wrapped.resolve = ((id: string) => {
          if (id.startsWith('@hoppscotch/cli')) throw new Error('MODULE_NOT_FOUND');
          return real.resolve(id);
        }) as unknown as NodeRequire['resolve'];
        return wrapped;
      }
    }));

    const { runToolDoctor } = await import('~/src/services/quality/quality-tool-doctor.js');
    const { runQualityTool } = await import('~/src/services/quality/quality-tool-adapters.js');

    const project = makeRoot();
    const pkgDir = join(project, 'node_modules', '@hoppscotch', 'cli');
    mkdirSync(join(pkgDir, 'bin'), { recursive: true });
    writeFileSync(
      join(pkgDir, 'package.json'),
      JSON.stringify({ name: '@hoppscotch/cli', version: '0.31.4' }),
      'utf8'
    );
    writeFileSync(join(pkgDir, 'bin', 'hopp.js'), '#!/usr/bin/env node\n', 'utf8');

    const readyReport = runToolDoctor({ projectRoot: project });
    expect(readyReport.rows.find((row) => row.id === 'hoppscotch')?.status).toBe('ready');

    const emptyProject = makeRoot();
    const missingReport = runToolDoctor({ projectRoot: emptyProject });
    expect(missingReport.rows.find((row) => row.id === 'hoppscotch')?.status).toBe('not-run');

    const calls: string[][] = [];
    const runResult = await runQualityTool({
      id: 'hoppscotch',
      projectRoot: project,
      options: { collection: 'api.json' },
      dependencies: {
        runner: async (input) => {
          calls.push([...input.args]);
          return { exitCode: 0, stdout: 'ok', stderr: '' };
        }
      }
    });
    expect(runResult.status).toBe('pass');
    expect(calls[0]?.[0]).toBe(join(pkgDir, 'bin', 'hopp.js'));

    const missingRun = await runQualityTool({
      id: 'hoppscotch',
      projectRoot: emptyProject,
      options: { collection: 'api.json' }
    });
    expect(missingRun.status).toBe('not-run');
    expect(missingRun.reasonCode).toBe('QUALITY_TOOL_MISSING');
  });
});
