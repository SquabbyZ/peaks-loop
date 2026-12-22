// tests/unit/cli/commands/baseline-rollback-commands.test.ts
//
// `peaks baseline rollback` and `peaks baseline reset` through their
// registered Commander commands: --confirm gating, history gaps, locked-store
// verification, tamper refusal and project-root defaults.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

declareDimensions('tests/unit/cli/commands/baseline-rollback-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

import {
  registerBaselineResetCommand,
  registerBaselineRollbackCommand
} from '../../../../src/cli/commands/baseline-rollback-commands.js';
import { CURRENT_DIR, HISTORY_DIR } from '../../../../src/cli/commands/baseline-command-shared.js';
import {
  historySnapshot,
  readBaselineFile,
  writeBaselineFile
} from '../../../../src/services/capability-baseline/store.js';
import type { CapabilityBaselineFile } from '../../../../src/services/capability-baseline/types.js';

type Envelope = {
  ok: boolean;
  command?: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings?: string[];
  nextActions?: string[];
};

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

function baselineFile(version: string): CapabilityBaselineFile {
  return {
    schemaVersion: '2026-08-03',
    version,
    signedBy: 'SquabbyZ',
    signedAt: '2026-01-01T00:00:00.000Z',
    rows: []
  };
}

function seedCurrent(version: string): void {
  writeBaselineFile({ projectRoot: ws.path, file: baselineFile(version) });
}

function seedHistory(fromVersion: string, toVersion: string): void {
  seedCurrent(toVersion);
  historySnapshot({ projectRoot: ws.path, version: toVersion });
  seedCurrent(fromVersion);
}

async function runBaseline(
  verb: 'rollback' | 'reset',
  args: readonly string[]
): Promise<{ captured: CapturedIo; exitCode: number }> {
  const { io, captured } = makeCapturedIo();
  process.exitCode = 0;
  const baseline = new Command('baseline');
  baseline.exitOverride();
  if (verb === 'rollback') {
    registerBaselineRollbackCommand(baseline, io);
  } else {
    registerBaselineResetCommand(baseline, io);
  }
  await baseline.parseAsync([verb, ...args], { from: 'user' });
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  return { captured, exitCode };
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.stdout.join('\n')) as Envelope;
}

beforeEach(() => {
  ws = useTmpWorkspace('peaks-baseline-rollback-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

describe('(behavior) rollback refusals', () => {
  it('when --confirm is missing, should refuse rollback without touching files', async () => {
    // given: a current baseline and a frozen history entry
    // when: rollback runs without --confirm
    // then: HUMAN_NL_DECISION_REQUIRED is emitted and the current baseline survives
    seedHistory('v1', 'v2');

    const { captured, exitCode } = await runBaseline('rollback', [
      '--to',
      'v2',
      '--project',
      ws.path
    ]);

    expect(exitCode).toBe(1);
    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      command: 'baseline',
      code: 'HUMAN_NL_DECISION_REQUIRED',
      message:
        'rollback requires the user to approve via AskUserQuestion. The LLM must surface a multi-choice prompt, then re-run with --confirm.',
      data: {}
    });
    const current = readBaselineFile(ws.path);
    expect(current.ok && current.file.version).toBe('v1');
  });

  it('when --to is missing after --confirm, should fail MISSING_ARG', async () => {
    // given: --confirm without a target version
    // when: rollback runs
    // then: MISSING_ARG is emitted and nothing is copied
    const { captured, exitCode } = await runBaseline('rollback', [
      '--confirm',
      '--project',
      ws.path
    ]);

    expect(exitCode).toBe(1);
    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      code: 'MISSING_ARG',
      message: '--to is required'
    });
  });

  it('when the frozen history entry is missing files, should fail BASELINE_HISTORY_GAP', async () => {
    // given: one version with no history directory and one with no lock file
    // when: rollback runs for each version
    // then: both fail with BASELINE_HISTORY_GAP naming the version
    const noDir = await runBaseline('rollback', ['--to', 'v9', '--confirm', '--project', ws.path]);
    expect(envelopeOf(noDir.captured)).toMatchObject({
      ok: false,
      code: 'BASELINE_HISTORY_GAP',
      message: 'no frozen baseline recorded for version v9'
    });

    seedHistory('v1', 'v2');
    rmSync(join(HISTORY_DIR(ws.path, 'v2'), 'capability-baseline.lock'), { force: true });
    const noLock = await runBaseline('rollback', ['--to', 'v2', '--confirm', '--project', ws.path]);
    expect(envelopeOf(noLock.captured)).toMatchObject({
      ok: false,
      code: 'BASELINE_HISTORY_GAP',
      message: 'no frozen baseline recorded for version v2'
    });
  });

  it('when the current baseline is missing, should refuse with the store error', async () => {
    // given: a frozen history entry and no current baseline files
    // when: rollback runs with --confirm
    // then: the store's BASELINE_NOT_FOUND error is surfaced
    seedHistory('v1', 'v2');
    rmSync(join(CURRENT_DIR(ws.path), 'capability-baseline.json'), { force: true });
    rmSync(join(CURRENT_DIR(ws.path), 'capability-baseline.lock'), { force: true });

    const { captured, exitCode } = await runBaseline('rollback', [
      '--to',
      'v2',
      '--confirm',
      '--project',
      ws.path
    ]);

    expect(exitCode).toBe(1);
    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({ ok: false, code: 'BASELINE_NOT_FOUND' });
    expect(envelope.message).toContain('baseline missing at');
  });

  it('when the frozen entry is tampered, should refuse after the verification copy', async () => {
    // given: a frozen history entry whose JSON was edited after its lock hash
    // when: rollback runs with --confirm
    // then: the post-copy re-read fails with BASELINE_HASH_MISMATCH
    seedHistory('v1', 'v2');
    const historyJson = join(HISTORY_DIR(ws.path, 'v2'), 'capability-baseline.json');
    const tampered = baselineFile('v2-tampered');
    writeFileSync(historyJson, JSON.stringify(tampered, null, 2), 'utf8');

    const { captured, exitCode } = await runBaseline('rollback', [
      '--to',
      'v2',
      '--confirm',
      '--project',
      ws.path
    ]);

    expect(exitCode).toBe(1);
    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      code: 'BASELINE_HASH_MISMATCH',
      message: 'lock hash does not match file'
    });
  });
});

describe('(integration) rollback success and project default', () => {
  it('when --to points at valid history without --project, should restore from cwd', async () => {
    // given: valid current v1 and frozen v2 under the tmp workspace cwd
    // when: rollback runs with --confirm and no --project
    // then: the default "." root restores v2 and reports both versions
    seedHistory('v1', 'v2');

    const { captured, exitCode } = await runBaseline('rollback', ['--to', 'v2', '--confirm']);

    expect(exitCode).toBe(0);
    expect(envelopeOf(captured)).toEqual({
      ok: true,
      command: 'baseline.rollback',
      data: {
        fromVersion: 'v1',
        toVersion: 'v2',
        historyPath: HISTORY_DIR('.', 'v2')
      },
      warnings: [],
      nextActions: []
    });
    const restored = readBaselineFile(ws.path);
    expect(restored.ok && restored.file.version).toBe('v2');
    expect(restored.ok && restored.lock.version).toBe('v2');
  });
});

describe('(behavior) reset flows', () => {
  it('when --confirm is missing, should refuse reset and keep the baseline', async () => {
    // given: a current valid baseline
    // when: reset runs without --confirm
    // then: HUMAN_NL_DECISION_REQUIRED is emitted and the baseline survives
    seedCurrent('v1');

    const { captured, exitCode } = await runBaseline('reset', ['--project', ws.path]);

    expect(exitCode).toBe(1);
    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      code: 'HUMAN_NL_DECISION_REQUIRED',
      message:
        'reset requires the user to approve via AskUserQuestion. The LLM must surface a multi-choice prompt, then re-run with --confirm.'
    });
    const current = readBaselineFile(ws.path);
    expect(current.ok && current.file.version).toBe('v1');
  });

  it('when no baseline exists, should wipe nothing and report null version', async () => {
    // given: a project with no baseline and the workspace as cwd
    // when: reset runs with --confirm and no --project
    // then: the default "." root reports wipedVersion null with the re-freeze hint
    const { captured, exitCode } = await runBaseline('reset', ['--confirm']);

    expect(exitCode).toBe(0);
    expect(envelopeOf(captured)).toEqual({
      ok: true,
      command: 'baseline.reset',
      data: {
        wipedVersion: null,
        nextAction: 're-freeze with `baseline freeze --from <path>`'
      },
      warnings: [],
      nextActions: []
    });
  });

  it('when a valid baseline exists, should wipe both files and report its version', async () => {
    // given: a valid current baseline
    // when: reset runs with --confirm and --project
    // then: wipedVersion names the removed version and both files are gone
    seedCurrent('v1');

    const { captured, exitCode } = await runBaseline('reset', ['--confirm', '--project', ws.path]);

    expect(exitCode).toBe(0);
    expect(envelopeOf(captured).data).toEqual({
      wipedVersion: 'v1',
      nextAction: 're-freeze with `baseline freeze --from <path>`'
    });
    expect(existsSync(join(CURRENT_DIR(ws.path), 'capability-baseline.json'))).toBe(false);
    expect(existsSync(join(CURRENT_DIR(ws.path), 'capability-baseline.lock'))).toBe(false);
  });

  it('when the baseline is unreadable, should refuse reset and preserve the files', async () => {
    // given: a current baseline whose lock hash disagrees with the file
    // when: reset runs with --confirm
    // then: the store error is returned and the files are not removed
    seedCurrent('v1');
    const lockPath = join(CURRENT_DIR(ws.path), 'capability-baseline.lock');
    const lock = JSON.parse(readFileSync(lockPath, 'utf8')) as Record<string, unknown>;
    writeFileSync(lockPath, JSON.stringify({ ...lock, baselineHash: 'wrong' }, null, 2), 'utf8');

    const { captured, exitCode } = await runBaseline('reset', ['--confirm', '--project', ws.path]);

    expect(exitCode).toBe(1);
    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      command: 'baseline',
      code: 'BASELINE_HASH_MISMATCH',
      message: 'lock hash does not match file'
    });
    expect(existsSync(join(CURRENT_DIR(ws.path), 'capability-baseline.json'))).toBe(true);
    expect(existsSync(lockPath)).toBe(true);
  });
});

describe('(render) baseline envelopes', () => {
  it('when a reset request executes, should emit one JSON line on stdout', async () => {
    // given: a valid current baseline
    // when: reset runs with --confirm
    // then: stdout holds exactly one JSON envelope and stderr stays empty
    seedCurrent('v1');

    const { captured } = await runBaseline('reset', ['--confirm', '--project', ws.path]);

    expect(captured.stdout).toHaveLength(1);
    expect(captured.stderr).toEqual([]);
    expect(JSON.parse(captured.stdout[0] ?? '{}')).toMatchObject({
      ok: true,
      command: 'baseline.reset'
    });
  });
});

describe('(a11y) baseline failure envelopes', () => {
  it('when rollback lacks approval, should print the refusal code and message', async () => {
    // given: a rollback request without --confirm
    // when: rollback runs
    // then: stdout carries the machine envelope with a readable refusal message
    const { captured } = await runBaseline('rollback', ['--to', 'v2', '--project', ws.path]);

    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      code: 'HUMAN_NL_DECISION_REQUIRED',
      message:
        'rollback requires the user to approve via AskUserQuestion. The LLM must surface a multi-choice prompt, then re-run with --confirm.'
    });
    expect(captured.stderr).toEqual([]);
  });

  it('when rollback sees a history gap path in a fresh workspace, should explain no baseline', async () => {
    // given: an empty history directory for the requested version
    // when: rollback runs with --confirm for that version
    // then: the envelope explains that no frozen baseline was recorded
    mkdirSync(join(ws.path, 'openspec', 'baselines', 'history', 'v3'), { recursive: true });

    const { captured } = await runBaseline('rollback', [
      '--to',
      'v3',
      '--confirm',
      '--project',
      ws.path
    ]);

    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      code: 'BASELINE_HISTORY_GAP',
      message: 'no frozen baseline recorded for version v3'
    });
  });
});
