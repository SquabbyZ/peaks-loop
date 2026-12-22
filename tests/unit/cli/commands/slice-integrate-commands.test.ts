// tests/unit/cli/commands/slice-integrate-commands.test.ts
//
// `peaks slice-integrate`: slice-list parsing, contract loading guards
// (session traversal, invalid slice ids, missing/malformed files), session
// fallback and the ok / error integration reports.
//
// Dimensions covered: render, behavior, integration, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

const presence = vi.hoisted(() => ({
  enabled: false,
  currentSessionId: null as string | null,
  calls: [] as Array<string | undefined>
}));

vi.mock('../../../../src/services/skills/skill-presence-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/skills/skill-presence-service.js')
    >();
  return {
    ...actual,
    getCurrentSessionId: (projectRoot?: string): string | null => {
      if (!presence.enabled) return actual.getCurrentSessionId(projectRoot);
      presence.calls.push(projectRoot);
      return presence.currentSessionId;
    }
  };
});

import { registerSliceIntegrateCommands } from '../../../../src/cli/commands/slice-integrate-commands.js';

declareDimensions('tests/unit/cli/commands/slice-integrate-commands.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const roots: string[] = [];

beforeEach(() => {
  process.exitCode = 0;
  presence.enabled = false;
  presence.currentSessionId = null;
  presence.calls = [];
});

afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = 0;
  presence.enabled = false;
  presence.currentSessionId = null;
  presence.calls = [];
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-slice-integrate-'));
  roots.push(root);
  return root;
}

function contractsDir(root: string, sessionId: string): string {
  return join(root, '.peaks', '_runtime', sessionId, 'dispatch', 'contracts');
}

function writeContractFile(
  root: string,
  sessionId: string,
  sliceId: string,
  contract: Record<string, unknown>
): void {
  const dir = contractsDir(root, sessionId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${sliceId}.json`), JSON.stringify(contract, null, 2), 'utf8');
}

function writeRawContractFile(root: string, sessionId: string, sliceId: string, raw: string): void {
  const dir = contractsDir(root, sessionId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${sliceId}.json`), raw, 'utf8');
}

function contractFor(
  sliceId: string,
  sessionId: string,
  exports: readonly string[],
  signatures: readonly string[] = []
): Record<string, unknown> {
  return {
    sliceId,
    sessionId,
    completedAt: '2026-12-22T00:00:00.000Z',
    exports,
    types: [],
    publicSignatures: signatures,
    contractHash: `hash-${sliceId}`
  };
}

async function runSliceIntegrate(args: readonly string[]): Promise<CapturedIo> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerSliceIntegrateCommands(program, io);
  await program.parseAsync(['slice-integrate', ...args], { from: 'user' });
  return captured;
}

type Envelope = {
  ok: boolean;
  command?: string;
  code?: string;
  message?: string;
  data?: Record<string, unknown>;
  nextActions?: string[];
};

describe('peaks slice-integrate — input validation', () => {
  it('when fewer than two ids remain after trimming, should fail TOO_FEW_SLICES as JSON', async () => {
    // given: a slice list that contains blanks and a single real id
    // when: slice-integrate runs with --json
    // then: the trimmed list is reported in the context and the exit code is 1
    const root = makeProject();

    const captured = await runSliceIntegrate([
      '--project',
      root,
      '--session-id',
      'sid-1',
      '--slices',
      ' , only-one, , ',
      '--json'
    ]);

    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('TOO_FEW_SLICES');
    expect(envelope.message).toContain('need at least 2 slice ids');
    expect(envelope.data).toEqual({
      projectRoot: root,
      sessionId: 'sid-1',
      sliceIds: ['only-one']
    });
    expect(envelope.nextActions?.[0]).toContain('--slices id1,id2,id3');
    expect(captured.stderrText()).toBe('');
    expect(process.exitCode).toBe(1);
  });

  it('when fewer than two ids are given without --json, should print the refusal to stderr', async () => {
    // given: one slice id and human output mode
    // when: the command runs
    // then: the human failure line and next action are written to stderr
    const root = makeProject();

    const captured = await runSliceIntegrate([
      '--project',
      root,
      '--session-id',
      'sid-1',
      '--slices',
      'solo'
    ]);

    expect(captured.text()).toBe('');
    expect(captured.stderrText()).toContain('TOO_FEW_SLICES: need at least 2 slice ids');
    expect(captured.stderrText()).toContain('- Pass --slices id1,id2,id3');
    expect(process.exitCode).toBe(1);
  });

  it('when the session id traverses paths, should throw an invalid session id error', async () => {
    // given: a session id containing a parent traversal segment
    // when: slice-integrate tries to load contracts
    // then: the guard throws before reading anything
    const root = makeProject();

    await expect(
      runSliceIntegrate([
        '--project',
        root,
        '--session-id',
        '../escape',
        '--slices',
        'A,B',
        '--json'
      ])
    ).rejects.toThrow(/Invalid session id/);
  });
});

describe('peaks slice-integrate — contract discovery', () => {
  it('when the contracts directory is missing, should fail NO_CONTRACTS as JSON', async () => {
    // given: a project with no runtime contracts tree
    // when: two valid slice ids are requested
    // then: the context keeps both ids and the command exits 1
    const root = makeProject();

    const captured = await runSliceIntegrate([
      '--project',
      root,
      '--session-id',
      'sid-missing',
      '--slices',
      'A,B',
      '--json'
    ]);

    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('NO_CONTRACTS');
    expect(envelope.message).toContain('under session sid-missing');
    expect(envelope.data).toEqual({
      projectRoot: root,
      sessionId: 'sid-missing',
      sliceIds: ['A', 'B']
    });
    expect(process.exitCode).toBe(1);
  });

  it('when the contracts directory exists but files are missing, should report NO_CONTRACTS on stderr', async () => {
    // given: an empty contracts directory and human output mode
    // when: two slice ids are requested
    // then: the human refusal and next action print on stderr
    const root = makeProject();
    mkdirSync(contractsDir(root, 'sid-empty'), { recursive: true });

    const captured = await runSliceIntegrate([
      '--project',
      root,
      '--session-id',
      'sid-empty',
      '--slices',
      'A,B'
    ]);

    expect(captured.text()).toBe('');
    expect(captured.stderrText()).toContain('NO_CONTRACTS: no contracts found');
    expect(captured.stderrText()).toContain('- Run `peaks contract write` first');
    expect(process.exitCode).toBe(1);
  });

  it('when a bound session exists, should resolve and load contracts from that session', async () => {
    // given: no --session-id flag and a binding returning sid-bound
    // when: slice-integrate resolves the session itself
    // then: the bound session id is used, the lookup received the root, and the report succeeds
    const root = makeProject();
    presence.enabled = true;
    presence.currentSessionId = 'sid-bound';
    writeContractFile(root, 'sid-bound', 'A', contractFor('A', 'sid-bound', ['a']));
    writeContractFile(root, 'sid-bound', 'B', contractFor('B', 'sid-bound', ['b']));

    const captured = await runSliceIntegrate(['--project', root, '--slices', 'A, B', '--json']);

    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(true);
    expect(presence.calls).toEqual([root]);
    const report = envelope.data?.['report'] as Record<string, unknown>;
    expect(report['sliceIds']).toEqual(['A', 'B']);
    expect(report['totalContracts']).toBe(2);
    expect(report['ok']).toBe(true);
    expect(process.exitCode).toBe(0);
  });

  it('when no session is bound, should fall back to unknown-sid in the failure context', async () => {
    // given: the binding lookup returning null
    // when: slice-integrate resolves the session itself
    // then: the context records the unknown-sid fallback
    const root = makeProject();
    presence.enabled = true;
    presence.currentSessionId = null;

    const captured = await runSliceIntegrate(['--project', root, '--slices', 'A,B', '--json']);

    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.code).toBe('NO_CONTRACTS');
    expect(envelope.data?.['sessionId']).toBe('unknown-sid');
  });

  it('when --project is omitted, should resolve the project root from cwd', async () => {
    // given: cwd pointed at a temp project
    // when: slice-integrate runs without --project
    // then: the context root is the resolved cwd
    const root = makeProject();
    vi.spyOn(process, 'cwd').mockReturnValue(root);

    const captured = await runSliceIntegrate([
      '--session-id',
      'sid-cwd',
      '--slices',
      'A,B',
      '--json'
    ]);

    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.data?.['projectRoot']).toBe(resolve(root));
  });

  it('when one slice id is invalid and another file is missing, should warn and keep the valid contract', async () => {
    // given: one valid contract, one traversal id and one absent id
    // when: all three ids are requested
    // then: the invalid id is warned about, the missing one is skipped, and one contract loads
    const root = makeProject();
    writeContractFile(root, 'sid-load', 'good', contractFor('good', 'sid-load', ['a']));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const captured = await runSliceIntegrate([
      '--project',
      root,
      '--session-id',
      'sid-load',
      '--slices',
      'good,../bad,missing',
      '--json'
    ]);

    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain('skipping invalid slice id "../bad"');
    const envelope = JSON.parse(captured.text()) as Envelope;
    const report = envelope.data?.['report'] as Record<string, unknown>;
    expect(report['sliceIds']).toEqual(['good']);
    expect(report['totalContracts']).toBe(1);
  });

  it('when a contract file is malformed JSON, should warn and skip it', async () => {
    // given: one valid contract and one corrupt JSON file
    // when: both slice ids are requested
    // then: the malformed file is warned about and only the good contract remains
    const root = makeProject();
    writeContractFile(root, 'sid-badjson', 'good', contractFor('good', 'sid-badjson', ['a']));
    writeRawContractFile(root, 'sid-badjson', 'badjson', '{ not valid json');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const captured = await runSliceIntegrate([
      '--project',
      root,
      '--session-id',
      'sid-badjson',
      '--slices',
      'good,badjson',
      '--json'
    ]);

    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain('skipping malformed contract');
    const envelope = JSON.parse(captured.text()) as Envelope;
    const report = envelope.data?.['report'] as Record<string, unknown>;
    expect(report['totalContracts']).toBe(1);
  });
});

describe('peaks slice-integrate — integration report rendering', () => {
  it('when contracts integrate cleanly, should emit an ok JSON envelope with findings', async () => {
    // given: two contracts with distinct exports
    // when: slice-integrate runs
    // then: the report carries an info finding, zero errors and ok true
    const root = makeProject();
    writeContractFile(root, 'sid-ok', 'A', contractFor('A', 'sid-ok', ['a']));
    writeContractFile(root, 'sid-ok', 'B', contractFor('B', 'sid-ok', ['b']));

    const captured = await runSliceIntegrate([
      '--project',
      root,
      '--session-id',
      'sid-ok',
      '--slices',
      'A,B',
      '--json'
    ]);

    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('slice-integrate');
    const report = envelope.data?.['report'] as Record<string, unknown>;
    expect(report['ok']).toBe(true);
    expect(report['summary']).toEqual({ errors: 0, warnings: 0, info: 1 });
    expect((report['findings'] as unknown[]).length).toBe(1);
    expect(process.exitCode).toBe(0);
  });

  it('when duplicate exports exist, should fail the report and print error next actions', async () => {
    // given: two contracts declaring the same export
    // when: slice-integrate runs in human mode
    // then: the JSON data shows ok false and the error actions print, exiting 1
    const root = makeProject();
    writeContractFile(root, 'sid-dup', 'A', contractFor('A', 'sid-dup', ['dup']));
    writeContractFile(root, 'sid-dup', 'B', contractFor('B', 'sid-dup', ['dup']));

    const captured = await runSliceIntegrate([
      '--project',
      root,
      '--session-id',
      'sid-dup',
      '--slices',
      'A,B'
    ]);

    const data = JSON.parse(captured.stdout[0] ?? '{}') as Record<string, unknown>;
    expect(data['sessionId']).toBe('sid-dup');
    const report = data['report'] as { ok: boolean; summary: { errors: number } };
    expect(report.ok).toBe(false);
    expect(report.summary.errors).toBe(1);
    expect(captured.text()).toContain('next: 1 integration error(s) found.');
    expect(captured.text()).toContain(
      'next: Address duplicate exports / signature drift before merging slices.'
    );
    expect(captured.stderrText()).toBe('');
    expect(process.exitCode).toBe(1);
  });
});
