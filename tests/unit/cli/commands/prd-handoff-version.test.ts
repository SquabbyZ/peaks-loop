// tests/unit/cli/commands/prd-handoff-version.test.ts
//
// `peaks prd handoff init --version <n>` writes a new handoff version without
// touching the confirmed v1. v1 (and an omitted flag) keeps the bare path, so
// existing capsules gain no byte; n >= 2 adds `-v<n>` and a `supersedes`
// pointer. A bad version is refused before anything is read or written.
//
// Dimensions covered:
//   - render:      the written path and the frontmatter line
//   - behavior:    v1 default, v2 path, invalid-version refusal
//   - a11y:        the exit code a caller keys on
//   - integration: both files verify against the real sha256 verifier

import { Command } from 'commander';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { registerPrdCommands } from '../../../../src/cli/commands/prd-commands.js';
import { verifyHandoff } from '../../../../src/services/prd/handoff-service.js';

declareDimensions('tests/unit/cli/commands/prd-handoff-version.test.ts', [
  'render',
  'behavior',
  'a11y',
  'integration'
]);

const SID = '2026-12-05-session-handoff-version';
const RID = '2026-12-05-governance-batch-1';
const BODY = '# Handoff\n\n- confirmed body\n';

let root: string;
let exitBefore: typeof process.exitCode;
let argvBefore: string[];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'peaks-handoff-version-'));
  exitBefore = process.exitCode;
  argvBefore = [...process.argv];
  process.exitCode = 0;
});

afterEach(() => {
  process.argv = argvBefore;
  process.exitCode = exitBefore;
  rmSync(root, { recursive: true, force: true });
});

function bodyFile(body: string = BODY): string {
  const path = join(root, 'body.md');
  writeFileSync(path, body, 'utf8');
  return path;
}

/**
 * Mount the ROOT `-v, --version` option the real CLI declares. Without it the
 * space form `--version 2` is parsed by the subcommand and the QA-blocking
 * swallow is invisible to this suite.
 */
function mountProgram(io: ReturnType<typeof makeCapturedIo>['io']): Command {
  const program = new Command();
  program.exitOverride();
  // Commander 15 defaults allowExcessArguments to false and parses a root
  // option that appears after the subcommand token (so `--version 2` leaves
  // `2` behind). The real buildProgram() restores the pre-upgrade default at
  // the root; this minimal harness must mirror it or it tests a different
  // program than the one users run.
  program.allowExcessArguments(true);
  program.option('-v, --version', 'output the version number');
  program.option('-V', 'output the version number');
  program.action(() => {
    /* root --version / unknown-command handler; not under test here */
  });
  registerPrdCommands(program, io);
  return program;
}

async function runInit(extra: readonly string[], body: string = BODY): Promise<string> {
  const { io, captured } = makeCapturedIo();
  const program = mountProgram(io);
  const args = [
    'prd',
    'handoff',
    'init',
    '--rid',
    RID,
    '--sid',
    SID,
    '--body',
    `@${bodyFile(body)}`,
    '--project',
    root,
    '--apply',
    '--json',
    ...extra
  ];
  // The action reads the raw argv for a root-swallowed `--version` value.
  process.argv = ['node', 'peaks', ...args];
  await program.parseAsync(args, { from: 'user' });
  return captured.text();
}

type InitEnvelope = {
  readonly ok: boolean;
  readonly code?: string;
  readonly data?: { readonly path?: string; readonly hash?: string };
};

function envelope(text: string): InitEnvelope {
  return JSON.parse(text) as InitEnvelope;
}

const barePath = (): string => join(root, '.peaks', '_runtime', SID, 'prd', `handoff-${RID}.md`);
const v2Path = (): string => join(root, '.peaks', '_runtime', SID, 'prd', `handoff-${RID}-v2.md`);

describe('render — v1 keeps the bare path, v2 adds the versioned one', () => {
  it('when --version is omitted, should write handoff-<rid>.md with no supersedes', async () => {
    // given: no version flag
    // when: the handoff is initialised
    // then: the bare path exists and carries no supersedes line
    const text = await runInit([]);

    expect(JSON.parse(text)).toMatchObject({ ok: true, data: { applied: true } });
    expect(existsSync(barePath())).toBe(true);
    expect(existsSync(v2Path())).toBe(false);
    expect(envelope(text).data?.path).toBe(barePath());
    const content = readFileSync(barePath(), 'utf8');
    expect(content).not.toContain('supersedes:');
  });

  it('when --version 2 uses the space form swallowed by the root, should write the v2 file', async () => {
    // given: the root `-v, --version` consumes the flag and leaves `2`
    // when: the handoff is initialised
    // then: the versioned path exists and names its predecessor
    const text = await runInit(['--version', '2']);

    expect(existsSync(v2Path())).toBe(true);
    expect(envelope(text).data?.path).toBe(v2Path());
    const content = readFileSync(v2Path(), 'utf8');
    expect(content).toContain(`supersedes: "handoff-${RID}.md"`);
  });

  it('when --version=2 uses the inline form, should still write the v2 file', async () => {
    // given: the inline spelling the root parser leaves to the subcommand
    // when: the handoff is initialised
    // then: the versioned path exists and names its predecessor
    const text = await runInit(['--version=2']);

    expect(existsSync(v2Path())).toBe(true);
    expect(envelope(text).data?.path).toBe(v2Path());
    expect(readFileSync(v2Path(), 'utf8')).toContain(`supersedes: "handoff-${RID}.md"`);
  });
});

describe('behavior — versions coexist and each verifies independently', () => {
  it('when v1 and v2 both exist, should verify each file at exit 0', async () => {
    // given: a v1 then a v2 write
    // when: each file is verified
    // then: both hashes match their own bodies
    await runInit([]);
    await runInit(['--version', '2']);

    const [v1, v2] = await Promise.all([verifyHandoff(barePath()), verifyHandoff(v2Path())]);

    expect(v1.ok).toBe(true);
    expect(v2.ok).toBe(true);
  });

  it('when --version is 0 or non-numeric, should refuse before writing', async () => {
    // given: two invalid spellings commander forwards to the action
    // when: init runs
    // then: the stable code is reported and no file exists
    for (const version of ['0', 'abc']) {
      const text = await runInit(['--version', version]);

      expect(JSON.parse(text)).toMatchObject({ ok: false, code: 'HANDOFF_INVALID_VERSION' });
      expect(process.exitCode).toBe(1);
      expect(existsSync(barePath())).toBe(false);
      expect(existsSync(v2Path())).toBe(false);
      process.exitCode = 0;
    }
  });

  it('when --version -1 is a flag-shaped token, should still exit 1 and write nothing', async () => {
    // given: a negative value Commander treats as an unknown option
    // when: init is attempted
    // then: the CLI exits 1 and no handoff file exists
    let exitCode: number | undefined;
    try {
      await runInit(['--version', '-1']);
    } catch (error: unknown) {
      exitCode = (error as { exitCode?: number }).exitCode;
    }

    // Commander 15 accepts the leftover `-1` as an operand (the root still
    // swallows `--version`), so the subcommand's own catch reports the bad
    // value and sets exitCode instead of Commander throwing. The contract is
    // the same: exit 1 and nothing written.
    expect(exitCode ?? process.exitCode).toBe(1);
    expect(existsSync(barePath())).toBe(false);
    expect(existsSync(v2Path())).toBe(false);
  });
});

describe('a11y — explicit --version 1 is the same bare path', () => {
  it('when --version 1 is passed, should report handoff-<rid>.md', async () => {
    // given: an explicit v1
    // when: the handoff is initialised
    // then: the path is the bare one and no versioned file appears
    const text = await runInit(['--version', '1']);

    expect(envelope(text).data?.path).toBe(barePath());
    expect(existsSync(v2Path())).toBe(false);
  });

  it('when peaks --version runs at the root, should not reach the handoff writer', async () => {
    // given: the real root `-v, --version` option and an empty project
    // when: the bare version flag is parsed
    // then: the root handler ran and no handoff file was written
    const calls: string[] = [];
    const { io } = makeCapturedIo();
    const program = new Command();
    program.exitOverride();
    program.option('-v, --version', 'output the version number');
    program.action(() => {
      calls.push('root');
    });
    registerPrdCommands(program, io);
    process.argv = ['node', 'peaks', '--version'];

    await program.parseAsync(['--version'], { from: 'user' });

    expect(program.opts().version).toBe(true);
    expect(calls).toEqual(['root']);
    expect(existsSync(barePath())).toBe(false);
  });
});

describe('integration — the v2 body is hashed on its own', () => {
  it('when the v2 body differs, should carry a different hash from v1', async () => {
    // given: a v1 write and a v2 write with a different body
    // when: the hash of the v2 write is read
    // then: it is a sha256 and differs from the v1 hash
    await runInit([], 'v1 body\n');
    const v2Text = await runInit(['--version', '2'], 'v2 body\n');
    const v2Hash = envelope(v2Text).data?.hash;
    const v1Content = readFileSync(barePath(), 'utf8');
    const v1Hash = /handoffHash: "([a-f0-9]{64})"/.exec(v1Content)?.[1];
    expect(v2Hash).toMatch(/^[a-f0-9]{64}$/);
    expect(v2Hash).not.toBe(v1Hash);
  });
});
