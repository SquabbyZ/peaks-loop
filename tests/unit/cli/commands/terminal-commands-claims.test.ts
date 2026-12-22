// tests/unit/cli/commands/terminal-commands-claims.test.ts
//
// Additional `peaks terminal` coverage: cwd resolution without --project,
// TTL and renewal options, every claim/release error code the store can
// return, corrupt claim files, and the caught-error envelopes. The store and
// discovery seams are wrapped so the defensive conflict/default branches are
// reachable without relying on impossible store states.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv, type CapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';

const control = vi.hoisted(() => ({
  claimOverride: null as null | (() => unknown),
  releaseOverride: null as null | (() => unknown),
  discoverOverride: null as null | (() => unknown)
}));

vi.mock('../../../../src/services/terminal/terminal-claim-store.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/terminal/terminal-claim-store.js')
    >();
  return {
    ...actual,
    claimTerminalKey: (
      ...args: Parameters<typeof actual.claimTerminalKey>
    ): ReturnType<typeof actual.claimTerminalKey> => {
      if (control.claimOverride !== null) {
        return control.claimOverride() as ReturnType<typeof actual.claimTerminalKey>;
      }
      return actual.claimTerminalKey(...args);
    },
    releaseTerminalClaim: (
      ...args: Parameters<typeof actual.releaseTerminalClaim>
    ): ReturnType<typeof actual.releaseTerminalClaim> => {
      if (control.releaseOverride !== null) {
        return control.releaseOverride() as ReturnType<typeof actual.releaseTerminalClaim>;
      }
      return actual.releaseTerminalClaim(...args);
    }
  };
});

vi.mock('../../../../src/services/terminal/terminal-discovery.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/terminal/terminal-discovery.js')
    >();
  return {
    ...actual,
    discoverTerminals: (
      ...args: Parameters<typeof actual.discoverTerminals>
    ): ReturnType<typeof actual.discoverTerminals> => {
      if (control.discoverOverride !== null) {
        return control.discoverOverride() as ReturnType<typeof actual.discoverTerminals>;
      }
      return actual.discoverTerminals(...args);
    }
  };
});

import { registerTerminalCommands } from '../../../../src/cli/commands/terminal-commands.js';

declareDimensions('tests/unit/cli/commands/terminal-commands-claims.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command?: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  nextActions?: string[];
  warnings?: string[];
};

type ClaimView = {
  key: string;
  holder: { callerId: string | null };
  takenOverFrom?: { callerId: string | null };
  claimedAt?: string;
  expiresAt?: string;
};

const ws = withTmpWorkspacePerTest('peaks-terminal-claims-');
let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.claimOverride = null;
  control.releaseOverride = null;
  control.discoverOverride = null;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  control.claimOverride = null;
  control.releaseOverride = null;
  control.discoverOverride = null;
});

interface RunResult {
  captured: CapturedIo;
  code: number;
}

async function runTerminal(
  args: readonly string[],
  options: { json?: boolean; includeProject?: boolean } = {}
): Promise<RunResult> {
  process.exitCode = 0;
  const json = options.json !== false;
  const includeProject = options.includeProject !== false;
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerTerminalCommands(program, io);
  const argv = [
    'terminal',
    ...args,
    ...(includeProject ? ['--project', ws().path] : []),
    ...(json ? ['--json'] : [])
  ];
  await program.parseAsync(argv, { from: 'user' });
  return { captured, code: Number(process.exitCode ?? 0) };
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

function writeClaimFile(name: string, content: string): string {
  const dir = join(ws().path, '.peaks', '_runtime', 'terminal-claims');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name);
  writeFileSync(path, content, 'utf8');
  return path;
}

describe('(integration) successful claims, renewals and releases', () => {
  it('when --project is omitted, should resolve list, claim and release from cwd', async () => {
    // given: a caller id and a temp workspace as cwd
    // when: claim, list --all and release all run without --project
    // then: the claim is created, listed and released in the cwd project
    withEnv('PEAKS_CALLER_ID', 'caller-cwd');
    const claimed = await runTerminal(['claim', 'cwd-key'], { includeProject: false });
    const claimEnvelope = envelopeOf(claimed.captured);
    expect(claimEnvelope.ok).toBe(true);
    const claimData = claimEnvelope.data as { outcome: string; claim: ClaimView };
    expect(claimData.outcome).toBe('claimed');
    expect(claimData.claim.key).toBe('cwd-key');
    expect('takenOverFrom' in claimData.claim).toBe(false);

    const listed = await runTerminal(['list', '--all'], { includeProject: false });
    const listEnvelope = envelopeOf(listed.captured);
    expect(listEnvelope.ok).toBe(true);
    expect(listEnvelope.command).toBe('terminal.list');
    const listData = listEnvelope.data as { claims: ClaimView[] };
    expect(listData.claims.map((claim) => claim.key)).toEqual(['cwd-key']);

    const released = await runTerminal(['release', 'cwd-key'], { includeProject: false });
    const releaseEnvelope = envelopeOf(released.captured);
    expect(releaseEnvelope.ok).toBe(true);
    expect(releaseEnvelope.data).toEqual({ key: 'cwd-key', released: true });
    expect(released.code).toBe(0);
  });

  it('when a claim is renewed with --ttl, should keep the holder and extend expiry', async () => {
    // given: caller A claims a key with a 60-second TTL
    // when: caller A claims the same key again without --ttl
    // then: the outcome is renewed and the holder is unchanged
    withEnv('PEAKS_CALLER_ID', 'caller-ttl');
    const first = await runTerminal(['claim', 'ttl-key', '--ttl', '60']);
    const firstEnvelope = envelopeOf(first.captured);
    const firstClaim = (firstEnvelope.data as { claim: ClaimView }).claim;
    expect(firstEnvelope.ok).toBe(true);
    expect(Date.parse(firstClaim.expiresAt ?? '') - Date.parse(firstClaim.claimedAt ?? '')).toBe(
      60_000
    );
    expect(first.code).toBe(0);

    const second = await runTerminal(['claim', 'ttl-key']);
    const secondEnvelope = envelopeOf(second.captured);
    expect(secondEnvelope.ok).toBe(true);
    const secondData = secondEnvelope.data as { outcome: string; claim: ClaimView };
    expect(secondData.outcome).toBe('renewed');
    expect(secondData.claim.holder.callerId).toBe('caller-ttl');
  });

  it('when another caller passes --take-over, should record the previous holder', async () => {
    // given: caller A holds a claim
    // when: caller B claims the same key with --take-over
    // then: the outcome is took-over and takenOverFrom names caller A
    withEnv('PEAKS_CALLER_ID', 'caller-owner');
    await runTerminal(['claim', 'take-key']);
    withEnv('PEAKS_CALLER_ID', 'caller-taker');
    const taken = await runTerminal(['claim', 'take-key', '--take-over']);
    const envelope = envelopeOf(taken.captured);
    expect(envelope.ok).toBe(true);
    const data = envelope.data as { outcome: string; claim: ClaimView };
    expect(data.outcome).toBe('took-over');
    expect(data.claim.holder.callerId).toBe('caller-taker');
    expect(data.claim.takenOverFrom?.callerId).toBe('caller-owner');
  });

  it('when another caller claims a live key, should report the holder and expiry', async () => {
    // given: caller A holds a live claim
    // when: caller B claims the same key without --take-over
    // then: the conflict names caller A and sets exit 1
    withEnv('PEAKS_CALLER_ID', 'caller-a');
    await runTerminal(['claim', 'conflict-key']);
    withEnv('PEAKS_CALLER_ID', 'caller-b');
    const result = await runTerminal(['claim', 'conflict-key']);
    const envelope = envelopeOf(result.captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('TERMINAL_CLAIM_CONFLICT');
    const data = envelope.data as { key: string; existing?: ClaimView };
    expect(data.key).toBe('conflict-key');
    expect(data.existing?.holder.callerId).toBe('caller-a');
    expect(envelope.nextActions?.[0]).toContain('Claim held by caller caller-a');
    expect(envelope.nextActions?.[0]).toContain('until');
    expect(envelope.nextActions?.[0]).toContain('--take-over');
    expect(result.code).toBe(1);
  });

  it('when a non-holder releases a claim, should refuse with NOT_HELD and the existing holder', async () => {
    // given: caller A holds the claim
    // when: caller B attempts to release it
    // then: the failure is TERMINAL_CLAIM_NOT_HELD and points at --take-over
    withEnv('PEAKS_CALLER_ID', 'caller-a');
    await runTerminal(['claim', 'held-key']);
    withEnv('PEAKS_CALLER_ID', 'caller-b');
    const result = await runTerminal(['release', 'held-key']);
    const envelope = envelopeOf(result.captured);
    expect(envelope.code).toBe('TERMINAL_CLAIM_NOT_HELD');
    const data = envelope.data as { existing?: ClaimView };
    expect(data.existing?.holder.callerId).toBe('caller-a');
    expect(envelope.nextActions).toEqual([
      'Only the terminal that holds a claim can release it; pass --take-over on `claim` to take ownership.'
    ]);
    expect(result.code).toBe(1);
  });

  it('when releasing an unknown key, should report NOT_FOUND without an existing claim', async () => {
    // given: a project with no claims
    // when: release runs for a missing key
    // then: the envelope is TERMINAL_CLAIM_NOT_FOUND with empty next actions
    withEnv('PEAKS_CALLER_ID', 'caller-a');
    const result = await runTerminal(['release', 'ghost-key']);
    const envelope = envelopeOf(result.captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('TERMINAL_CLAIM_NOT_FOUND');
    expect(envelope.data).toEqual({ key: 'ghost-key' });
    expect(envelope.nextActions).toEqual([]);
    expect(result.code).toBe(1);
  });
});

describe('(behavior) claim validation and malformed claim files', () => {
  it('when the claim key is invalid, should report INVALID_KEY with the key grammar', async () => {
    // given: a key starting with an underscore
    // when: claim runs
    // then: the failure is TERMINAL_CLAIM_INVALID_KEY with the accepted grammar
    withEnv('PEAKS_CALLER_ID', 'caller-a');
    const result = await runTerminal(['claim', '__bad']);
    const envelope = envelopeOf(result.captured);
    expect(envelope.code).toBe('TERMINAL_CLAIM_INVALID_KEY');
    expect(envelope.nextActions).toEqual([
      'Use 1-80 letters, digits, ".", "_" or "-", starting with a letter or digit.'
    ]);
    expect(envelope.data).toEqual({ key: '__bad' });
    expect(result.code).toBe(1);
  });

  it('when --ttl is not a positive integer, should report INVALID_TTL', async () => {
    // given: a non-numeric --ttl value
    // when: claim runs
    // then: the failure is TERMINAL_CLAIM_INVALID_TTL with the range hint
    withEnv('PEAKS_CALLER_ID', 'caller-a');
    const result = await runTerminal(['claim', 'ttl-bad', '--ttl', 'abc']);
    const envelope = envelopeOf(result.captured);
    expect(envelope.code).toBe('TERMINAL_CLAIM_INVALID_TTL');
    expect(envelope.nextActions).toEqual([
      'Pass a positive integer --ttl in seconds (maximum 604800).'
    ]);
    expect(envelope.data).toEqual({ key: 'ttl-bad' });
    expect(result.code).toBe(1);
  });

  it('when the claim file is malformed, should report CORRUPT and name the path', async () => {
    // given: a malformed JSON file at the target claim path
    // when: claim runs for that key
    // then: the failure is TERMINAL_CLAIM_CORRUPT and suggests removing the file
    const path = writeClaimFile('corrupt-key.json', '{not json');
    withEnv('PEAKS_CALLER_ID', 'caller-a');
    const result = await runTerminal(['claim', 'corrupt-key']);
    const envelope = envelopeOf(result.captured);
    expect(envelope.code).toBe('TERMINAL_CLAIM_CORRUPT');
    expect(envelope.nextActions?.[0]).toContain(
      'Inspect or remove the malformed claim file outside the lock:'
    );
    expect(envelope.nextActions?.[0]).toContain(path);
    expect(result.code).toBe(1);
  });

  it('when releasing an invalid key, should fall through to TERMINAL_CLAIM_FAILED', async () => {
    // given: a malformed key passed to release
    // when: release runs
    // then: the release failure family falls back to the generic code
    withEnv('PEAKS_CALLER_ID', 'caller-a');
    const result = await runTerminal(['release', '__bad']);
    const envelope = envelopeOf(result.captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('TERMINAL_CLAIM_FAILED');
    expect(envelope.data).toEqual({ key: '__bad' });
    expect(envelope.nextActions).toEqual([]);
    expect(result.code).toBe(1);
  });
});

describe('(render) list output modes and corrupt-claim warnings', () => {
  it('when a malformed claim file exists, should include it as a warning in the list envelope', async () => {
    // given: a malformed file inside the terminal claims directory
    // when: terminal list runs with --json
    // then: the envelope is ok with a warning naming the file and no claims
    writeClaimFile('broken.json', '{not json');
    const result = await runTerminal(['list']);
    const envelope = envelopeOf(result.captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('terminal.list');
    expect(envelope.warnings).toHaveLength(1);
    expect(envelope.warnings?.[0]).toContain('broken.json:');
    expect((envelope.data as { claims: unknown[] }).claims).toEqual([]);
    expect(result.code).toBe(0);
  });

  it('when list runs without --json, should print the data and warnings to the captured streams', async () => {
    // given: a malformed claim file and a non-JSON list invocation
    // when: terminal list runs in human mode
    // then: stdout parses to the data object and stderr carries the warning line
    writeClaimFile('broken.json', '{not json');
    const result = await runTerminal(['list'], { json: false });
    const data = JSON.parse(result.captured.stdout[0] ?? '') as {
      claims: unknown[];
      terminals: unknown[];
    };
    expect(data.claims).toEqual([]);
    expect(result.captured.stderrText()).toContain('warning: broken.json:');
    expect(result.code).toBe(0);
  });
});

describe('(a11y) caught failures and synthetic store results', () => {
  it('when discovery throws, should fail TERMINAL_LIST_FAILED and exit 1', async () => {
    // given: discoverTerminals throwing an ordinary Error
    // when: terminal list runs
    // then: the catch envelope names TERMINAL_LIST_FAILED with empty data
    control.discoverOverride = () => {
      throw new Error('discover boom');
    };
    const result = await runTerminal(['list']);
    const envelope = envelopeOf(result.captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('TERMINAL_LIST_FAILED');
    expect(envelope.message).toBe('discover boom');
    expect(envelope.data).toEqual({});
    expect(result.code).toBe(1);
  });

  it('when the claim store throws, should fail TERMINAL_CLAIM_FAILED and exit 1', async () => {
    // given: claimTerminalKey throwing an ordinary Error
    // when: terminal claim runs
    // then: the catch envelope carries the key in data
    control.claimOverride = () => {
      throw new Error('claim boom');
    };
    const result = await runTerminal(['claim', 'explode-key']);
    const envelope = envelopeOf(result.captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('TERMINAL_CLAIM_FAILED');
    expect(envelope.message).toBe('claim boom');
    expect(envelope.data).toEqual({ key: 'explode-key' });
    expect(result.code).toBe(1);
  });

  it('when the release store throws, should fail TERMINAL_RELEASE_FAILED and exit 1', async () => {
    // given: releaseTerminalClaim throwing an ordinary Error
    // when: terminal release runs
    // then: the catch envelope carries the key in data
    control.releaseOverride = () => {
      throw new Error('release boom');
    };
    const result = await runTerminal(['release', 'explode-release']);
    const envelope = envelopeOf(result.captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('TERMINAL_RELEASE_FAILED');
    expect(envelope.message).toBe('release boom');
    expect(envelope.data).toEqual({ key: 'explode-release' });
    expect(result.code).toBe(1);
  });

  it('when a conflict arrives without an existing claim, should fall back to generic holder wording', async () => {
    // given: the store returning CONFLICT with no existing claim object
    // when: terminal claim runs
    // then: the next action says another terminal holds it until expiry
    control.claimOverride = () => ({
      ok: false,
      code: 'CONFLICT',
      message: 'held elsewhere',
      path: ''
    });
    const result = await runTerminal(['claim', 'synthetic-conflict']);
    const envelope = envelopeOf(result.captured);
    expect(envelope.code).toBe('TERMINAL_CLAIM_CONFLICT');
    expect(envelope.data).toEqual({ key: 'synthetic-conflict' });
    expect(envelope.nextActions).toEqual([
      'Claim held by another terminal until expiry; retry after expiry or pass --take-over.'
    ]);
    expect(result.code).toBe(1);
  });

  it('when the claim store returns an unexpected code, should map to TERMINAL_CLAIM_FAILED', async () => {
    // given: the store returning a code outside the claimFailure switch
    // when: terminal claim runs
    // then: the default branch emits the generic code with no next actions
    control.claimOverride = () => ({
      ok: false,
      code: 'NOT_HELD',
      message: 'unexpected claim result',
      path: ''
    });
    const result = await runTerminal(['claim', 'weird-result']);
    const envelope = envelopeOf(result.captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('TERMINAL_CLAIM_FAILED');
    expect(envelope.message).toBe('unexpected claim result');
    expect(envelope.data).toEqual({ key: 'weird-result' });
    expect(envelope.nextActions).toEqual([]);
    expect(result.code).toBe(1);
  });
});
