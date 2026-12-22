// tests/unit/cli/commands/reinject-command.test.ts
//
// `peaks session reinject --project <path>`: project-root validation, budget
// parsing, card construction, the verbatim stdout card path, the --json
// diagnostic envelope, the silence-on-failure contract and the session-group
// registration guard.
//
// Dimensions covered: behavior, render, integration, a11y.

import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

type CardInput = {
  readonly projectRoot: string;
  readonly sessionId?: string | null | undefined;
  readonly budgetBytes?: number | undefined;
};

const control = vi.hoisted(() => ({
  rootThrowEnabled: false,
  rootThrow: null as unknown,
  cardThrowEnabled: false,
  cardThrow: null as unknown,
  cardText: 'MOCK CARD' as string | null,
  cardInputs: [] as CardInput[]
}));

vi.mock('../../../../src/services/config/config-safety.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/config/config-safety.js')>();
  return {
    ...actual,
    resolveCanonicalProjectRootStrict: (startPath: string) => {
      if (control.rootThrowEnabled) throw control.rootThrow;
      return actual.resolveCanonicalProjectRootStrict(startPath);
    }
  };
});

vi.mock('../../../../src/services/context/post-compact-reinjection.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/context/post-compact-reinjection.js')
    >();
  return {
    ...actual,
    buildPostCompactReinjectionCard: (input: CardInput) => {
      control.cardInputs.push({
        projectRoot: input.projectRoot,
        sessionId: input.sessionId,
        budgetBytes: input.budgetBytes
      });
      if (control.cardThrowEnabled) throw control.cardThrow;
      if (control.cardText !== null) {
        return {
          ok: true,
          text: control.cardText,
          bytes: Buffer.byteLength(control.cardText, 'utf8'),
          budgetBytes: input.budgetBytes ?? actual.POST_COMPACT_REINJECTION_BYTE_BUDGET,
          sessionId: 'sess-card',
          emittedRanks: [0, 1],
          droppedRanks: [],
          unresolved: []
        };
      }
      return actual.buildPostCompactReinjectionCard(input);
    }
  };
});

import {
  buildReinjectResult,
  registerReinjectCommand,
  runReinjectAction
} from '../../../../src/cli/commands/reinject-command.js';

declareDimensions('tests/unit/cli/commands/reinject-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-reinject-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.rootThrowEnabled = false;
  control.rootThrow = null;
  control.cardThrowEnabled = false;
  control.cardThrow = null;
  control.cardText = 'MOCK CARD';
  control.cardInputs.length = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

function parseJson(captured: CapturedIo): Record<string, unknown> {
  const last = captured.stdout.at(-1) ?? '{}';
  return JSON.parse(last) as Record<string, unknown>;
}

describe('(behavior) buildReinjectResult validation', () => {
  it('when project is empty or whitespace, should return empty-project', () => {
    // given: an empty string and a whitespace-only project value
    // when: buildReinjectResult runs for each
    // then: both report empty-project without touching the card builder
    const empty = buildReinjectResult({ project: '' });
    const blank = buildReinjectResult({ project: '   ' });
    expect(empty).toMatchObject({
      ok: false,
      reason: 'empty-project',
      message: '--project <path> is required and must be non-empty'
    });
    expect(blank).toMatchObject({ ok: false, reason: 'empty-project' });
    expect(control.cardInputs).toHaveLength(0);
  });

  it('when project does not exist, should report invalid-project-root with the reason', () => {
    // given: a path under the workspace that was never created
    // when: buildReinjectResult runs
    // then: the InvalidProjectRootError is mapped to invalid-project-root
    const missing = join(ws.path, 'does-not-exist');
    const result = buildReinjectResult({ project: missing });
    expect(result).toMatchObject({ ok: false, reason: 'invalid-project-root' });
    if (!result.ok) {
      expect(result.message).toContain('is not a usable project root');
      expect(result.message).toContain('non-existent');
    }
    expect(control.cardInputs).toHaveLength(0);
  });

  it('when project resolution throws a generic Error, should report unreadable-project-root', () => {
    // given: the root resolver throwing an Error
    // when: buildReinjectResult runs
    // then: the error message is surfaced under unreadable-project-root
    control.rootThrowEnabled = true;
    control.rootThrow = new Error('root exploded');
    const result = buildReinjectResult({ project: ws.path });
    expect(result).toMatchObject({
      ok: false,
      reason: 'unreadable-project-root',
      message: 'root exploded'
    });
  });

  it('when project resolution throws a non-Error value, should stringify it', () => {
    // given: the root resolver throwing a raw string
    // when: buildReinjectResult runs
    // then: the string is preserved as the message
    control.rootThrowEnabled = true;
    control.rootThrow = 'raw root failure';
    const result = buildReinjectResult({ project: ws.path });
    expect(result).toMatchObject({
      ok: false,
      reason: 'unreadable-project-root',
      message: 'raw root failure'
    });
  });

  it('when budget-bytes is negative or non-integer, should refuse it', () => {
    // given: three non-integer or negative budget spellings
    // when: buildReinjectResult runs with a valid project root
    // then: each is refused instead of coerced and the card builder never runs
    const negative = buildReinjectResult({ project: ws.path, budgetBytes: '-1' });
    const text = buildReinjectResult({ project: ws.path, budgetBytes: 'abc' });
    const fraction = buildReinjectResult({ project: ws.path, budgetBytes: '1.5' });
    expect(negative).toMatchObject({ ok: false, reason: 'invalid-project-root' });
    expect(text).toMatchObject({ ok: false, reason: 'invalid-project-root' });
    expect(fraction).toMatchObject({ ok: false, reason: 'invalid-project-root' });
    if (!text.ok) expect(text.message).toContain('must be a non-negative integer, got abc');
    expect(control.cardInputs).toHaveLength(0);
  });

  it('when budget-bytes is omitted, should build the card with no explicit budget', () => {
    // given: a valid workspace and an injected card text
    // when: buildReinjectResult runs without budget-bytes
    // then: the card builder receives no budget and the result carries the card
    const result = buildReinjectResult({ project: ws.path });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.card.text).toBe('MOCK CARD');
      expect(result.card.budgetBytes).toBe(3072);
    }
    expect(control.cardInputs).toHaveLength(1);
    expect(control.cardInputs[0]?.budgetBytes).toBeUndefined();
  });

  it('when budget-bytes is a non-negative integer, should pass it to the card builder', () => {
    // given: a numeric budget and a valid workspace
    // when: buildReinjectResult runs
    // then: the parsed number reaches the card builder, including zero
    const result = buildReinjectResult({ project: ws.path, budgetBytes: '12' });
    const zero = buildReinjectResult({ project: ws.path, budgetBytes: '0' });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.card.budgetBytes).toBe(12);
    expect(zero.ok).toBe(true);
    if (zero.ok) expect(zero.card.budgetBytes).toBe(0);
    expect(control.cardInputs.map((input) => input.budgetBytes)).toEqual([12, 0]);
  });
});

describe('(integration) runReinjectAction IO edge', () => {
  it('when json is requested on a skip, should print the skipped failure envelope and exit 0', () => {
    // given: an empty project path with --json
    // when: runReinjectAction runs
    // then: a failure envelope is printed with the skip code and exitCode 0
    const { io, captured } = makeCapturedIo();
    const outcome = runReinjectAction({ project: '', json: true }, io);
    expect(outcome).toEqual({ exitCode: 0 });
    const envelope = parseJson(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'session.reinject',
      code: 'REINJECT_SKIPPED_EMPTY_PROJECT',
      data: { project: '' }
    });
    expect(captured.stderrText()).toBe('');
  });

  it('when json is requested on a card, should emit the full diagnostic payload', () => {
    // given: a valid workspace and an injected card text
    // when: runReinjectAction runs with --json
    // then: the ok envelope carries the card metadata and text
    control.cardText = 'HELLO';
    const { io, captured } = makeCapturedIo();
    const outcome = runReinjectAction({ project: ws.path, json: true }, io);
    expect(outcome).toEqual({ exitCode: 0 });
    const envelope = parseJson(captured);
    expect(envelope).toMatchObject({ ok: true, command: 'session.reinject' });
    expect(envelope['data']).toMatchObject({
      sessionId: 'sess-card',
      budgetBytes: 3072,
      bytes: 5,
      emittedRanks: [0, 1],
      droppedRanks: [],
      unresolved: [],
      card: 'HELLO'
    });
  });

  it('when json is requested with budget-bytes, should echo the overridden budget', () => {
    // given: a valid workspace and an explicit budget
    // when: runReinjectAction runs with --json
    // then: the envelope reports the overridden budget value
    const { io, captured } = makeCapturedIo();
    runReinjectAction({ project: ws.path, json: true, budgetBytes: '64' }, io);
    const data = parseJson(captured)['data'] as Record<string, unknown>;
    expect(data['budgetBytes']).toBe(64);
    expect(control.cardInputs.at(-1)?.budgetBytes).toBe(64);
  });

  it('when json is omitted on a card, should print the card text verbatim', () => {
    // given: a valid workspace and a card text
    // when: runReinjectAction runs without --json
    // then: stdout receives only the raw card text and exitCode is 0
    control.cardText = 'HELLO WORLD';
    const { io, captured } = makeCapturedIo();
    const outcome = runReinjectAction({ project: ws.path }, io);
    expect(outcome).toEqual({ exitCode: 0 });
    expect(captured.text()).toBe('HELLO WORLD');
    expect(captured.stderrText()).toBe('');
  });

  it('when the card throws during a json run, should report unreadable-project-root', () => {
    // given: the card builder throwing an Error
    // when: runReinjectAction runs with --json
    // then: the outer catch converts it into a skipped envelope with the message
    control.cardThrowEnabled = true;
    control.cardThrow = new Error('card exploded');
    const { io, captured } = makeCapturedIo();
    const outcome = runReinjectAction({ project: ws.path, json: true }, io);
    expect(outcome).toEqual({ exitCode: 0 });
    expect(parseJson(captured)).toMatchObject({
      ok: false,
      code: 'REINJECT_SKIPPED_UNREADABLE_PROJECT_ROOT',
      message: 'card exploded',
      data: { project: ws.path }
    });
  });

  it('when the card throws a non-Error during a json run, should stringify the message', () => {
    // given: the card builder throwing a raw string
    // when: runReinjectAction runs with --json
    // then: the string becomes the envelope message
    control.cardThrowEnabled = true;
    control.cardThrow = 'raw card failure';
    const { io, captured } = makeCapturedIo();
    runReinjectAction({ project: ws.path, json: true }, io);
    expect(parseJson(captured)).toMatchObject({
      ok: false,
      code: 'REINJECT_SKIPPED_UNREADABLE_PROJECT_ROOT',
      message: 'raw card failure'
    });
  });

  it('when registered under a session group, should render the real card for a temp project', async () => {
    // given: a session Commander group and a real empty temp project
    // when: session reinject runs through the registered command
    // then: the real card builder produces non-empty stdout and exitCode stays 0
    control.cardText = null;
    const { io, captured } = makeCapturedIo();
    const program = new Command();
    program.exitOverride();
    program.command('session');
    registerReinjectCommand(program, io);
    await program.parseAsync(['session', 'reinject', '--project', ws.path], { from: 'user' });
    expect(captured.text().length).toBeGreaterThan(0);
    expect(control.cardInputs).toHaveLength(1);
    expect(typeof control.cardInputs[0]?.projectRoot).toBe('string');
  });

  it('when registered with --json and --budget-bytes, should parse the options through', async () => {
    // given: a session Commander group
    // when: session reinject runs with --json --budget-bytes 64
    // then: the ok envelope carries the parsed budget
    const { io, captured } = makeCapturedIo();
    const program = new Command();
    program.exitOverride();
    program.command('session');
    registerReinjectCommand(program, io);
    await program.parseAsync(
      ['session', 'reinject', '--project', ws.path, '--json', '--budget-bytes', '64'],
      { from: 'user' }
    );
    const envelope = parseJson(captured);
    expect(envelope).toMatchObject({ ok: true, command: 'session.reinject' });
    expect((envelope['data'] as Record<string, unknown>)['budgetBytes']).toBe(64);
  });
});

describe('(render) registration guard and envelope', () => {
  it('when the session group was not registered first, should throw a clear error', () => {
    // given: a bare Commander program with no session command
    // when: registerReinjectCommand runs
    // then: it throws explaining autoRegisterAllCommands must run first
    const { io } = makeCapturedIo();
    const program = new Command();
    expect(() => registerReinjectCommand(program, io)).toThrow('session group not registered');
  });

  it('when the card text is empty on the verbatim path, should print nothing', () => {
    // given: a card with an empty text body
    // when: runReinjectAction runs without --json
    // then: stdout stays empty and exitCode is 0
    control.cardText = '';
    const { io, captured } = makeCapturedIo();
    const outcome = runReinjectAction({ project: ws.path }, io);
    expect(outcome).toEqual({ exitCode: 0 });
    expect(captured.stdout).toEqual([]);
    expect(captured.stderr).toEqual([]);
  });
});

describe('(a11y) silent failure contract', () => {
  it('when a non-json run is skipped, should print nothing and exit 0', () => {
    // given: an empty project path without --json
    // when: runReinjectAction runs
    // then: neither stdout nor stderr receives text and exitCode is 0
    const { io, captured } = makeCapturedIo();
    const outcome = runReinjectAction({ project: '' }, io);
    expect(outcome).toEqual({ exitCode: 0 });
    expect(captured.stdout).toEqual([]);
    expect(captured.stderr).toEqual([]);
  });

  it('when the card builder throws on a non-json run, should still print nothing', () => {
    // given: the card builder throwing during the hook path
    // when: runReinjectAction runs without --json
    // then: the failure is silent and exitCode remains 0
    control.cardThrowEnabled = true;
    control.cardThrow = new Error('hook failure');
    const { io, captured } = makeCapturedIo();
    const outcome = runReinjectAction({ project: ws.path }, io);
    expect(outcome).toEqual({ exitCode: 0 });
    expect(captured.stdout).toEqual([]);
    expect(captured.stderr).toEqual([]);
  });

  it('when the registered command runs, should not alter process.exitCode on success', async () => {
    // given: a session command run with a valid project
    // when: the Commander action finishes
    // then: process.exitCode stays at its zero baseline
    const { io } = makeCapturedIo();
    const program = new Command();
    program.exitOverride();
    program.command('session');
    registerReinjectCommand(program, io);
    await program.parseAsync(['session', 'reinject', '--project', ws.path], { from: 'user' });
    expect(process.exitCode).toBe(0);
  });
});
