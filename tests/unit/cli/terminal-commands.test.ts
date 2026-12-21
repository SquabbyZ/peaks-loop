// tests/unit/cli/terminal-commands.test.ts
//
// `peaks terminal list|claim|release` through the real commander tree against
// a temporary project root. Caller identity is switched with PEAKS_CALLER_ID
// so the test never depends on the host Claude Code session environment.
//
// Dimensions covered:
//   - render:      JSON envelope shape and command names
//   - behavior:    conflict, take-over and release exit codes
//   - integration: real files under .peaks/_runtime/terminal-claims
//   - a11y:        exit codes and the structured failure message

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo } from '../_setup/io.js';
import { createProgram } from '../../../src/cli/program.js';

declareDimensions('tests/unit/cli/terminal-commands.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const roots: string[] = [];
const originalCaller = process.env.PEAKS_CALLER_ID;

afterEach(() => {
  process.exitCode = 0;
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
  if (originalCaller === undefined) delete process.env.PEAKS_CALLER_ID;
  else process.env.PEAKS_CALLER_ID = originalCaller;
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-terminal-cli-'));
  roots.push(root);
  return root;
}

interface InvokeResult {
  readonly code: number;
  readonly envelope: Record<string, unknown>;
}

async function invoke(args: readonly string[], root: string): Promise<InvokeResult> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const program = createProgram(io);
  program.exitOverride();
  await program.parseAsync(['node', 'peaks', 'terminal', ...args, '--project', root, '--json']);
  return {
    code: Number(process.exitCode ?? 0),
    envelope: JSON.parse(captured.text()) as Record<string, unknown>
  };
}

describe('Scenario: behavior — claim conflict and take-over through the CLI', () => {
  it('when caller A claims a key, should succeed with the claimed outcome', async () => {
    // given: a fresh project and caller A
    // when: caller A claims a key through the CLI
    // then: the envelope is ok and names caller A as the holder
    const root = makeRoot();
    process.env.PEAKS_CALLER_ID = 'caller-cli-a';
    const result = await invoke(['claim', 'rid-cli-1'], root);
    const data = result.envelope.data as {
      outcome: string;
      claim: { holder: { callerId: string } };
    };
    expect(result.code).toBe(0);
    expect(result.envelope.ok).toBe(true);
    expect(result.envelope.command).toBe('terminal.claim');
    expect(data.outcome).toBe('claimed');
    expect(data.claim.holder.callerId).toBe('caller-cli-a');
  });

  it('when caller B claims a live key, should exit 1 with TERMINAL_CLAIM_CONFLICT', async () => {
    // given: caller A holds the claim
    // when: caller B claims the same key
    // then: the CLI refuses and envelopes the conflict
    const root = makeRoot();
    process.env.PEAKS_CALLER_ID = 'caller-cli-a';
    await invoke(['claim', 'rid-cli-2'], root);
    process.env.PEAKS_CALLER_ID = 'caller-cli-b';
    const result = await invoke(['claim', 'rid-cli-2'], root);
    expect(result.code).toBe(1);
    expect(result.envelope.ok).toBe(false);
    expect(result.envelope.code).toBe('TERMINAL_CLAIM_CONFLICT');
    const existing = (result.envelope.data as { existing?: { holder: { callerId: string } } })
      .existing;
    expect(existing?.holder.callerId).toBe('caller-cli-a');
  });

  it('when caller B passes --take-over and then releases, should transfer and free the key', async () => {
    // given: caller A holds the claim and caller B takes it over
    // when: caller B releases the claim
    // then: the takeover is recorded and the release succeeds
    const root = makeRoot();
    process.env.PEAKS_CALLER_ID = 'caller-cli-a';
    await invoke(['claim', 'rid-cli-3'], root);
    process.env.PEAKS_CALLER_ID = 'caller-cli-b';
    const taken = await invoke(['claim', 'rid-cli-3', '--take-over'], root);
    const released = await invoke(['release', 'rid-cli-3'], root);
    expect(taken.code).toBe(0);
    expect((taken.envelope.data as { outcome: string }).outcome).toBe('took-over');
    expect(released.code).toBe(0);
    expect((released.envelope.data as { released: boolean }).released).toBe(true);
  });
});

describe('Scenario: render — list shows claims and refuses an unknown release', () => {
  it('when a claim exists, should list it with its holder', async () => {
    // given: caller A holds a claim and runs list
    // when: list runs as the same caller
    // then: the envelope carries the claim and at least one terminal entry
    const root = makeRoot();
    process.env.PEAKS_CALLER_ID = 'caller-cli-a';
    await invoke(['claim', 'rid-cli-4'], root);
    const result = await invoke(['list'], root);
    const data = result.envelope.data as {
      claims: Array<{ key: string; holder: { callerId: string } }>;
      terminals: Array<{ claims: string[] }>;
    };
    expect(result.code).toBe(0);
    expect(result.envelope.command).toBe('terminal.list');
    expect(data.claims.map((claim) => claim.key)).toEqual(['rid-cli-4']);
    expect(data.claims[0]?.holder.callerId).toBe('caller-cli-a');
    expect(data.terminals.some((entry) => entry.claims.includes('rid-cli-4'))).toBe(true);
  });

  it('when releasing an unknown key, should exit 1 with TERMINAL_CLAIM_NOT_FOUND', async () => {
    // given: a project with no claims
    // when: release runs for an unknown key
    // then: the CLI fails with the named code
    const root = makeRoot();
    process.env.PEAKS_CALLER_ID = 'caller-cli-a';
    const result = await invoke(['release', 'rid-missing'], root);
    expect(result.code).toBe(1);
    expect(result.envelope.ok).toBe(false);
    expect(result.envelope.code).toBe('TERMINAL_CLAIM_NOT_FOUND');
  });
});
