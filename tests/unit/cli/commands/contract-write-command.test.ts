// tests/unit/cli/commands/contract-write-command.test.ts
//
// `peaks contract write`: flag parsing (CSV trimming), session-id precedence,
// input-size refusal, on-disk contract persistence and the WRITE_ERROR arm.
//
// Dimensions covered: render, behavior, integration, a11y.

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv, type CapturedIo } from '../../_setup/io.js';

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

import { registerContractCommands } from '../../../../src/cli/commands/contract-write-command.js';

declareDimensions('tests/unit/cli/commands/contract-write-command.test.ts', [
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
  const root = mkdtempSync(join(tmpdir(), 'peaks-contract-write-'));
  roots.push(root);
  return root;
}

async function runContract(args: readonly string[]): Promise<CapturedIo> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerContractCommands(program, io);
  await program.parseAsync(['contract', 'write', ...args], { from: 'user' });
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

describe('peaks contract write — persistence and envelope', () => {
  it('when every surface flag is supplied, should write the contract and report counts', async () => {
    // given: a project, session id and comma-separated surface lists with blanks
    // when: the command writes slice S1
    // then: the JSON envelope carries the trimmed counts and the file exists
    const root = makeProject();
    const iso = '2026-12-22T01:02:03.000Z';

    const captured = await runContract([
      '--project',
      root,
      '--session-id',
      'sid-contract',
      '--slice-id',
      'S1',
      '--exports',
      ' a, b, , ',
      '--types',
      'T1,T2',
      '--signatures',
      'f(x):void, g():number',
      '--broadcast-to',
      'B, C',
      '--completed-at',
      iso,
      '--json'
    ]);

    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('contract.write');
    const data = envelope.data ?? {};
    expect(data['sliceId']).toBe('S1');
    expect(data['sessionId']).toBe('sid-contract');
    expect(data['completedAt']).toBe(iso);
    expect(data['exportCount']).toBe(2);
    expect(data['typeCount']).toBe(2);
    expect(data['signatureCount']).toBe(2);
    expect(data['broadcastTo']).toEqual(['B', 'C']);
    expect(typeof data['contractHash']).toBe('string');
    const path = String(data['path']);
    expect(existsSync(path)).toBe(true);
    expect(readFileSync(path, 'utf8')).toContain('"sliceId": "S1"');
    expect(process.exitCode).toBe(0);
  });

  it('when optional lists and completed-at are omitted, should default to empty surfaces and now', async () => {
    // given: only the required slice id plus session/project
    // when: the command writes slice S2 in human mode
    // then: counts are zero, broadcastTo is an empty array, and next actions print
    const root = makeProject();

    const captured = await runContract([
      '--project',
      root,
      '--session-id',
      'sid-min',
      '--slice-id',
      'S2'
    ]);

    expect(captured.stderrText()).toBe('');
    expect(captured.text()).toContain('"exportCount": 0');
    expect(captured.text()).toContain('"broadcastTo": []');
    expect(captured.text()).toContain('next: Contract written');
    const parsed = JSON.parse(captured.stdout[0] ?? '{}') as Record<string, unknown>;
    expect(typeof parsed['completedAt']).toBe('string');
    expect(String(parsed['completedAt'])).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('when --project is omitted, should resolve the project root from cwd', async () => {
    // given: cwd pointed at a temp project and an explicit session
    // when: contract write runs without --project
    // then: the contract lands under the cwd project
    const root = makeProject();
    vi.spyOn(process, 'cwd').mockReturnValue(root);

    const captured = await runContract(['--session-id', 'sid-cwd', '--slice-id', 'S3', '--json']);

    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(true);
    expect(String(envelope.data?.['path'])).toContain(root);
    expect(existsSync(String(envelope.data?.['path']))).toBe(true);
  });
});

describe('peaks contract write — session-id precedence', () => {
  it('when --session-id is passed, should use it over env and the project binding', async () => {
    // given: an env session and a bound session that differ from the flag
    // when: the explicit flag is supplied
    // then: the explicit flag wins and the binding lookup was not needed
    const root = makeProject();
    presence.enabled = true;
    presence.currentSessionId = 'bound-sid';
    withEnv('PEAKS_SESSION_ID', 'env-sid');

    const captured = await runContract([
      '--project',
      root,
      '--session-id',
      'flag-sid',
      '--slice-id',
      'A',
      '--json'
    ]);

    expect((JSON.parse(captured.text()) as Envelope).data?.['sessionId']).toBe('flag-sid');
    expect(presence.calls).toHaveLength(0);
  });

  it('when --session-id is absent but PEAKS_SESSION_ID is set, should use the env value', async () => {
    // given: env var set and a project binding returning another id
    // when: no session flag is given
    // then: the env value wins over the project lookup
    const root = makeProject();
    presence.enabled = true;
    presence.currentSessionId = 'bound-sid';
    withEnv('PEAKS_SESSION_ID', 'env-sid');

    const captured = await runContract(['--project', root, '--slice-id', 'A', '--json']);

    expect((JSON.parse(captured.text()) as Envelope).data?.['sessionId']).toBe('env-sid');
    expect(presence.calls).toHaveLength(0);
  });

  it('when neither flag nor env provides a session, should use the project binding', async () => {
    // given: env unset and the binding returning a concrete id
    // when: the command resolves the session id
    // then: the bound id is used and the lookup received the project root
    const root = makeProject();
    presence.enabled = true;
    presence.currentSessionId = 'bound-sid';
    withEnv('PEAKS_SESSION_ID', undefined);

    const captured = await runContract(['--project', root, '--slice-id', 'A', '--json']);

    expect((JSON.parse(captured.text()) as Envelope).data?.['sessionId']).toBe('bound-sid');
    expect(presence.calls).toEqual([root]);
  });

  it('when no session source exists, should fall back to unknown-sid', async () => {
    // given: env unset and the binding returning null
    // when: the command resolves the session id
    // then: the documented fallback is used
    const root = makeProject();
    presence.enabled = true;
    presence.currentSessionId = null;
    withEnv('PEAKS_SESSION_ID', undefined);

    const captured = await runContract(['--project', root, '--slice-id', 'A', '--json']);

    expect((JSON.parse(captured.text()) as Envelope).data?.['sessionId']).toBe('unknown-sid');
  });
});

describe('peaks contract write — refusal and error arms', () => {
  it('when --slice-id is empty, should refuse with MISSING_SLICE_ID on stderr', async () => {
    // given: an empty slice id string
    // when: the command runs in human mode
    // then: it refuses, prints the hint, writes nothing and exits 1
    const root = makeProject();

    const captured = await runContract([
      '--project',
      root,
      '--session-id',
      'sid-refuse',
      '--slice-id',
      ''
    ]);

    expect(captured.text()).toBe('');
    expect(captured.stderrText()).toContain('MISSING_SLICE_ID: --slice-id is required');
    expect(captured.stderrText()).toContain('- Re-run with --slice-id');
    expect(existsSync(join(root, '.peaks', '_runtime'))).toBe(false);
    expect(process.exitCode).toBe(1);
  });

  it('when the combined input exceeds 256 KiB, should refuse with INPUT_TOO_LARGE', async () => {
    // given: a signatures value larger than the 256 KiB input cap
    // when: the command runs with that flag
    // then: it refuses before writing and reports the size cap
    const root = makeProject();
    const huge = 'x'.repeat(256 * 1024 + 32);

    const captured = await runContract([
      '--project',
      root,
      '--session-id',
      'sid-big',
      '--slice-id',
      'S1',
      '--signatures',
      huge,
      '--json'
    ]);

    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('INPUT_TOO_LARGE');
    expect(envelope.message).toContain('exceeds 262144');
    expect(existsSync(join(root, '.peaks', '_runtime'))).toBe(false);
    expect(process.exitCode).toBe(1);
  });

  it('when the store rejects the session id, should return WRITE_ERROR and exit 1', async () => {
    // given: a traversal-shaped session id that writeContract refuses
    // when: the command attempts the write
    // then: the thrown store error is converted into a failure envelope
    const root = makeProject();

    const captured = await runContract([
      '--project',
      root,
      '--session-id',
      '../escape',
      '--slice-id',
      'S1',
      '--json'
    ]);

    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('WRITE_ERROR');
    expect(envelope.message).toContain('Invalid session id');
    expect(envelope.nextActions?.[0]).toContain('writable directory');
    expect(existsSync(join(root, '..', 'escape.json'))).toBe(false);
    expect(process.exitCode).toBe(1);
  });
});
