// tests/unit/cli/commands/sediment-commands-dispatch.test.ts
//
// `runSediment` dispatch and error envelopes plus `registerSedimentCommands`:
// lazy skill command creation, existing skill reuse, unknown and prototype
// verbs, SYSTEM_PATH_FORBIDDEN, non-Error throws and the CLI action output.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv, type CapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';

declareDimensions('tests/unit/cli/commands/sediment-commands-dispatch.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const control = vi.hoisted(() => ({
  shouldThrow: false,
  throwValue: null as unknown
}));

vi.mock('../../../../src/cli/commands/sediment-pool-commands.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/cli/commands/sediment-pool-commands.js')>();
  return {
    ...actual,
    addSegment: (ctx: Parameters<typeof actual.addSegment>[0]) => {
      if (control.shouldThrow) throw control.throwValue;
      return actual.addSegment(ctx);
    }
  };
});

import {
  registerSedimentCommands,
  runSediment
} from '../../../../src/cli/commands/sediment-commands.js';

let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = undefined;
  control.shouldThrow = false;
  control.throwValue = null;
});

afterEach(() => {
  process.exitCode = savedExitCode;
});

describe('Scenario: behavior — runSediment dispatch', () => {
  const ws = withTmpWorkspacePerTest('peaks-sediment-dispatch-');

  it('when no verb or an unknown verb is given, should return UNKNOWN_VERB', async () => {
    // given: an empty argv tail, an unknown verb and a prototype property name
    // when: runSediment dispatches each one
    // then: all three return UNKNOWN_VERB and never touch exitCode
    const home = ws().path;
    await expect(runSediment([], { home })).resolves.toEqual({
      ok: false,
      error: 'UNKNOWN_VERB: '
    });
    await expect(runSediment(['nope'], { home })).resolves.toEqual({
      ok: false,
      error: 'UNKNOWN_VERB: nope'
    });
    await expect(runSediment(['toString'], { home })).resolves.toEqual({
      ok: false,
      error: 'UNKNOWN_VERB: toString'
    });
    expect(process.exitCode).toBeUndefined();
  });

  it('when a verb writes under a .system path, should return SYSTEM_PATH_FORBIDDEN', async () => {
    // given: an add-segment name that traverses into a .system directory
    // when: runSediment dispatches the real add-segment handler
    // then: the guard error is returned as an error envelope
    const home = ws().path;
    const result = await runSediment(['add-segment', '../.system/evil'], { home });
    expect(result.ok).toBe(false);
    expect(result.error).toContain('SYSTEM_PATH_FORBIDDEN');
    expect(process.exitCode).toBeUndefined();
  });

  it('when a verb throws Error, string or number, should stringify each message', async () => {
    // given: a handler that throws an Error, a string and a number in turn
    // when: runSediment dispatches add-segment for each
    // then: each thrown value becomes the envelope error string
    const home = ws().path;
    control.shouldThrow = true;
    control.throwValue = new Error('boom');
    await expect(runSediment(['add-segment', 'x'], { home })).resolves.toEqual({
      ok: false,
      error: 'boom'
    });
    control.throwValue = 'plain string';
    await expect(runSediment(['add-segment', 'x'], { home })).resolves.toEqual({
      ok: false,
      error: 'plain string'
    });
    control.throwValue = 42;
    await expect(runSediment(['add-segment', 'x'], { home })).resolves.toEqual({
      ok: false,
      error: '42'
    });
  });

  it('when the list verb runs on an empty pool, should return ok with an empty entry list', async () => {
    // given: a fresh sediment home
    // when: runSediment dispatches list
    // then: data is an empty entries array
    const home = ws().path;
    await expect(runSediment(['list'], { home })).resolves.toEqual({ ok: true, data: [] });
  });
});

describe('Scenario: render — registerSedimentCommands', () => {
  const ws = withTmpWorkspacePerTest('peaks-sediment-register-');

  function runCli(args: string[], home: string): Promise<CapturedIo> {
    withEnv('PEAKS_HOME', home);
    const { io, captured } = makeCapturedIo();
    const program = new Command();
    registerSedimentCommands(program, io);
    process.exitCode = undefined;
    return program
      .parseAsync(['skill', 'sediment', ...args], { from: 'user' })
      .then(() => captured);
  }

  it('when no skill command exists, should lazily create it with the default description', () => {
    // given: a fresh program without a skill command
    // when: registerSedimentCommands runs
    // then: a skill command is created carrying the sediment subcommand
    const { io } = makeCapturedIo();
    const program = new Command();
    registerSedimentCommands(program, io);
    const skill = program.commands.find((command) => command.name() === 'skill');
    expect(skill?.description()).toBe('Manage Peaks skills');
    expect(skill?.commands.map((command) => command.name())).toEqual(['sediment']);
    expect(skill?.commands[0]?.description()).toContain('Sediment pool operations');
  });

  it('when a skill command already exists, should reuse it unchanged', () => {
    // given: a program with a pre-registered skill command
    // when: registerSedimentCommands runs
    // then: the existing description stays and no duplicate skill is created
    const { io } = makeCapturedIo();
    const program = new Command();
    program.command('skill').description('custom skill');
    registerSedimentCommands(program, io);
    const skills = program.commands.filter((command) => command.name() === 'skill');
    expect(skills).toHaveLength(1);
    expect(skills[0]?.description()).toBe('custom skill');
    expect(skills[0]?.commands.map((command) => command.name())).toEqual(['sediment']);
  });

  it('when the registered list verb succeeds, should print an ok envelope with data', async () => {
    // given: an isolated PEAKS_HOME and the registered command
    // when: skill sediment list runs
    // then: stdout carries a single ok JSON envelope and exitCode stays unset
    const home = ws().path;
    const captured = await runCli(['list'], home);
    const parsed = JSON.parse(captured.text()) as { ok: boolean; data: unknown };
    expect(parsed).toEqual({ ok: true, data: [] });
    expect(process.exitCode).toBeUndefined();
    expect(captured.stderr).toEqual([]);
  });

  it('when the registered verb is unknown, should print the error envelope and exit 1', async () => {
    // given: an isolated PEAKS_HOME and an unknown verb
    // when: skill sediment definitely-unknown runs
    // then: stdout carries the error envelope and exitCode becomes 1
    const home = ws().path;
    const captured = await runCli(['definitely-unknown'], home);
    const parsed = JSON.parse(captured.text()) as { ok: boolean; error: string };
    expect(parsed).toEqual({ ok: false, error: 'UNKNOWN_VERB: definitely-unknown' });
    expect(process.exitCode).toBe(1);
  });
});
