// tests/unit/cli/commands/quality-measurements-cli.test.ts
//
// Slice D CLI arms: the measurement kinds ride `quality check` and map their
// not-run reasons to exit 2 with a stable envelope code.

import { Command } from 'commander';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { makeCapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { registerQualityCommands } from '../../../../src/cli/commands/quality-commands.js';

type Envelope = { ok: boolean; code?: string; message?: string };

function writeJson(root: string, rel: string, value: unknown): void {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

async function runJson(
  root: string,
  args: string[]
): Promise<{ exitCode: number | undefined; parsed: Envelope }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  program.configureOutput({
    writeOut: (text) => io.stdout(text),
    writeErr: (text) => io.stderr(text)
  });
  registerQualityCommands(program, io);
  await program.parseAsync([...args, '--project', root, '--json'], { from: 'user' });
  return {
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : undefined,
    parsed: JSON.parse(captured.text()) as Envelope
  };
}

describe('peaks quality CLI — measurement kinds', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-measure-cli-');

  afterEach(() => {
    process.exitCode = undefined;
  });

  it('when web-perf has no budgets, should exit 2 with the named reason', async () => {
    // given: webPerf configured without budgets
    // when: the web-perf kind runs with a URL
    // then: exit 2 and the not-run code, never a pass
    const root = ws().path;
    writeJson(root, '.peaks/quality/config.json', {
      webPerf: { runs: 1, approvedHosts: ['allowed.test'] }
    });
    const { exitCode, parsed } = await runJson(root, [
      'quality',
      'check',
      '--kind',
      'web-perf',
      '--url',
      'https://allowed.test/page',
      '--release',
      'rel-1'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.ok).toBe(false);
    expect(parsed.code).toBe('QUALITY_WEB_PERF_BUDGETS_MISSING');
  });

  it('when web-perf has no URL, should exit 2', async () => {
    // given: web-perf without --url
    // when: the check runs
    // then: it refuses before measuring
    const root = ws().path;
    writeJson(root, '.peaks/quality/config.json', {
      webPerf: { runs: 1, approvedHosts: ['allowed.test'] }
    });
    const { exitCode, parsed } = await runJson(root, [
      'quality',
      'check',
      '--kind',
      'web-perf',
      '--release',
      'rel-1'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('QUALITY_WEB_PERF_URL_UNSAFE');
  });

  it('when the contract baseline is unconfirmed, should exit 2', async () => {
    // given: a contract config with no confirmation record
    // when: the contract kind runs
    // then: it is not-run with the named unconfirmed code
    const root = ws().path;
    writeJson(root, '.peaks/quality/config.json', {
      contract: { baselinePath: 'base.json', currentPath: 'head.json' }
    });
    const { exitCode, parsed } = await runJson(root, [
      'quality',
      'check',
      '--kind',
      'contract',
      '--release',
      'rel-1'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('QUALITY_CONTRACT_BASELINE_UNCONFIRMED');
  });

  it('when design has no threshold, should exit 2 with the named reason', async () => {
    // given: a design config without maxDiffPct
    // when: the design kind runs
    // then: exit 2 and a not-run code, never a pass
    const root = ws().path;
    writeJson(root, '.peaks/quality/config.json', { design: {} });
    const { exitCode, parsed } = await runJson(root, [
      'quality',
      'check',
      '--kind',
      'design',
      '--expected',
      'design.png',
      '--actual',
      'actual.png',
      '--release',
      'rel-1'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('QUALITY_DESIGN_THRESHOLD_MISSING');
  });

  it('when design inputs are missing, should exit 2', async () => {
    // given: a configured threshold but no image files
    // when: the design kind runs
    // then: it is not-run with the named missing-input code
    const root = ws().path;
    writeJson(root, '.peaks/quality/config.json', { design: { maxDiffPct: 2 } });
    const { exitCode, parsed } = await runJson(root, [
      'quality',
      'check',
      '--kind',
      'design',
      '--expected',
      'design.png',
      '--actual',
      'actual.png',
      '--release',
      'rel-1'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('QUALITY_DESIGN_INPUT_MISSING');
  });

  it('when the package is inspected, lighthouse is a pinned main dependency', () => {
    // given: the published package manifest
    // when: the dependency and installed version are read
    // then: lighthouse 13.8.0 is a direct dependency (AC-D-9)
    const root = join(__dirname, '..', '..', '..', '..');
    const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    expect(manifest.dependencies['lighthouse']).toBe('13.8.0');
    expect(manifest.dependencies['autocannon']).toBe('9.0.0');
    expect(manifest.dependencies['playwright']).toBeUndefined();
  });
});
