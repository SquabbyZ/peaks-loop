// tests/unit/cli/commands/evolution-verdict-commands.test.ts
//
// `peaks evolution mark-keep` and `peaks evolution revert`: success envelopes,
// delta/confirmation integrity refusals, proposal-not-found and unexpected
// error arms, plus the registered Commander option surface.
//
// Dimensions covered: behavior, integration, render, a11y.

import { Command } from 'commander';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import { withEvolutionDb } from '../../../../src/cli/commands/evolution-command-shared.js';
import {
  registerMarkKeepCommand,
  registerRevertCommand,
  runMarkKeep,
  runRevert
} from '../../../../src/cli/commands/evolution-verdict-commands.js';

declareDimensions('tests/unit/cli/commands/evolution-verdict-commands.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data?: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

const roots: string[] = [];
let savedExitCode: string | number | null | undefined;

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-evolution-verdict-'));
  roots.push(root);
  return root;
}

function seedProposal(root: string, before: number, after: number): string {
  return withEvolutionDb(root, (svc) =>
    svc.createProposal({
      target_kind: 'loop',
      target_release_id: 'loop-1',
      optimization_dimension: 'clarity',
      before_score: before,
      after_score: after,
      score_delta_min: 1,
      author_id: 'author-1',
      single_object: true,
      single_optimization_dimension: true
    })
  ).id;
}

function parseJson(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

async function runCli(
  argv: readonly string[]
): Promise<{ captured: CapturedIo; exitCode: number }> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  const evolution = program.command('evolution');
  registerMarkKeepCommand(evolution, io);
  registerRevertCommand(evolution, io);
  await program.parseAsync(['evolution', ...argv], { from: 'user' });
  return { captured, exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0 };
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

describe('(behavior) runMarkKeep outcomes', () => {
  it('when a proposal clears the delta and carries confirmation, should mark it keep', () => {
    // given: a proposal whose score delta meets the threshold
    // when: runMarkKeep is called with a confirmation pointer as JSON
    // then: the envelope reports keep with the delta and pointer and leaves exit code 0
    const root = makeRoot();
    const id = seedProposal(root, 5, 9);
    const { io, captured } = makeCapturedIo();

    runMarkKeep({ proposal: id, userConfirmation: 'pick-keep', project: root, json: true }, io);

    expect(process.exitCode).toBe(0);
    expect(parseJson(captured)).toMatchObject({
      ok: true,
      command: 'evolution.mark-keep',
      data: {
        proposalId: id,
        verdict: 'keep',
        user_confirmation_pointer: 'pick-keep',
        score_delta: 4,
        score_delta_min: 1
      },
      warnings: [],
      nextActions: []
    });
  });

  it('when the confirmation pointer is blank, should refuse with the missing-confirmation code', () => {
    // given: a keep-eligible proposal and an empty pointer
    // when: runMarkKeep is called
    // then: the integrity failure envelope exits 1 and names the missing confirmation
    const root = makeRoot();
    const id = seedProposal(root, 5, 9);
    const { io, captured } = makeCapturedIo();

    runMarkKeep({ proposal: id, userConfirmation: '', project: root, json: true }, io);

    expect(process.exitCode).toBe(1);
    expect(parseJson(captured)).toMatchObject({
      ok: false,
      command: 'evolution.mark-keep',
      code: 'EVOLUTION_MISSING_USER_CONFIRMATION',
      nextActions: ['Re-shape the proposal or the score so score_delta >= score_delta_min.']
    });
    expect(parseJson(captured).data?.['findings']).toEqual([
      { path: 'user_confirmation_pointer', message: "required for verdict='keep'" }
    ]);
  });

  it('when the score delta is below the minimum, should refuse with the below-threshold code', () => {
    // given: a proposal whose delta is only 0.2 against a minimum of 1
    // when: runMarkKeep is called with a confirmation pointer
    // then: the integrity failure envelope reports EVOLUTION_DELTA_BELOW_THRESHOLD and exits 1
    const root = makeRoot();
    const id = seedProposal(root, 5, 5.2);
    const { io, captured } = makeCapturedIo();

    runMarkKeep({ proposal: id, userConfirmation: 'pick-keep', project: root, json: true }, io);

    expect(process.exitCode).toBe(1);
    expect(parseJson(captured)).toMatchObject({
      ok: false,
      code: 'EVOLUTION_DELTA_BELOW_THRESHOLD'
    });
  });

  it('when the proposal id does not exist, should print the not-found envelope', () => {
    // given: an empty evolution database
    // when: runMarkKeep targets an unknown proposal id
    // then: the envelope names EVOLUTION_PROPOSAL_NOT_FOUND and exit code is 1
    const root = makeRoot();
    const { io, captured } = makeCapturedIo();

    runMarkKeep(
      { proposal: 'eval-00000000', userConfirmation: 'pick-keep', project: root, json: true },
      io
    );

    expect(process.exitCode).toBe(1);
    expect(parseJson(captured)).toMatchObject({
      ok: false,
      command: 'evolution.mark-keep',
      code: 'EVOLUTION_PROPOSAL_NOT_FOUND',
      message: "proposal 'eval-00000000' not found",
      data: { proposalId: 'eval-00000000' },
      nextActions: ['Verify the proposal id.']
    });
  });

  it('when the database path cannot be opened, should print the generic mark-keep failure', () => {
    // given: a project path that is a regular file rather than a directory
    // when: runMarkKeep tries to bootstrap .peaks under it
    // then: the unexpected error becomes EVOLUTION_MARK_KEEP_FAILED and exits 1
    const root = makeRoot();
    const blocker = join(root, 'not-a-dir');
    writeFileSync(blocker, 'x', 'utf8');
    const { io, captured } = makeCapturedIo();

    runMarkKeep(
      { proposal: 'eval-00000000', userConfirmation: 'pick-keep', project: blocker, json: true },
      io
    );

    expect(process.exitCode).toBe(1);
    expect(parseJson(captured)).toMatchObject({
      ok: false,
      command: 'evolution.mark-keep',
      code: 'EVOLUTION_MARK_KEEP_FAILED',
      data: { proposalId: 'eval-00000000' }
    });
  });
});

describe('(behavior) runRevert outcomes', () => {
  it('when a proposal exists and a pointer is supplied, should revert and echo the pointer', () => {
    // given: a proposal row in the project state database
    // when: runRevert is called with a confirmation pointer as JSON
    // then: the envelope reports revert with the pointer and exit code remains 0
    const root = makeRoot();
    const id = seedProposal(root, 5, 9);
    const { io, captured } = makeCapturedIo();

    runRevert({ proposal: id, userConfirmation: 'pick-revert', project: root, json: true }, io);

    expect(process.exitCode).toBe(0);
    expect(parseJson(captured)).toMatchObject({
      ok: true,
      command: 'evolution.revert',
      data: {
        proposalId: id,
        verdict: 'revert',
        user_confirmation_pointer: 'pick-revert'
      },
      warnings: [],
      nextActions: []
    });
  });

  it('when no pointer is supplied, should revert and report a null pointer', () => {
    // given: a proposal row and no optional user confirmation pointer
    // when: runRevert is called
    // then: the envelope reports the revert with a null pointer
    const root = makeRoot();
    const id = seedProposal(root, 5, 9);
    const { io, captured } = makeCapturedIo();

    runRevert({ proposal: id, project: root, json: true }, io);

    expect(parseJson(captured).data).toMatchObject({
      proposalId: id,
      verdict: 'revert',
      user_confirmation_pointer: null
    });
  });

  it('when the proposal id does not exist, should print the not-found envelope', () => {
    // given: an empty evolution database
    // when: runRevert targets an unknown proposal id
    // then: the envelope names EVOLUTION_PROPOSAL_NOT_FOUND and exit code is 1
    const root = makeRoot();
    const { io, captured } = makeCapturedIo();

    runRevert({ proposal: 'eval-00000000', project: root, json: true }, io);

    expect(process.exitCode).toBe(1);
    expect(parseJson(captured)).toMatchObject({
      ok: false,
      command: 'evolution.revert',
      code: 'EVOLUTION_PROPOSAL_NOT_FOUND',
      data: { proposalId: 'eval-00000000' },
      nextActions: ['Verify the proposal id.']
    });
  });

  it('when the project path is unusable, should print the generic revert failure', () => {
    // given: a project path that is a regular file
    // when: runRevert attempts to open the state database
    // then: the error becomes EVOLUTION_REVERT_FAILED and exits 1
    const root = makeRoot();
    const blocker = join(root, 'not-a-dir');
    writeFileSync(blocker, 'x', 'utf8');
    const { io, captured } = makeCapturedIo();

    runRevert({ proposal: 'eval-00000000', project: blocker, json: true }, io);

    expect(process.exitCode).toBe(1);
    expect(parseJson(captured)).toMatchObject({
      ok: false,
      command: 'evolution.revert',
      code: 'EVOLUTION_REVERT_FAILED',
      data: { proposalId: 'eval-00000000' }
    });
  });
});

describe('(render) registered commander actions', () => {
  it('when mark-keep runs through Commander with --json, should print the success envelope', async () => {
    // given: a seedable project and the registered evolution parent
    // when: the CLI parses evolution mark-keep with the json flag
    // then: the captured stdout is an ok envelope for the keep verdict
    const root = makeRoot();
    const id = seedProposal(root, 5, 9);

    const { captured, exitCode } = await runCli([
      'mark-keep',
      '--proposal',
      id,
      '--user-confirmation',
      'pick-cli',
      '--project',
      root,
      '--json'
    ]);

    expect(exitCode).toBe(0);
    expect(parseJson(captured)).toMatchObject({
      ok: true,
      command: 'evolution.mark-keep',
      data: { proposalId: id, verdict: 'keep', user_confirmation_pointer: 'pick-cli' }
    });
  });

  it('when revert runs through Commander without --json or pointer, should print data JSON', async () => {
    // given: a proposal row and the registered evolution parent
    // when: the CLI parses evolution revert with no optional flags
    // then: the stdout is the data JSON with a null pointer and exit code is 0
    const root = makeRoot();
    const id = seedProposal(root, 5, 9);

    const { captured, exitCode } = await runCli(['revert', '--proposal', id, '--project', root]);

    expect(exitCode).toBe(0);
    expect(JSON.parse(captured.text()) as Record<string, unknown>).toMatchObject({
      proposalId: id,
      verdict: 'revert',
      user_confirmation_pointer: null
    });
    expect(captured.text()).toContain('\n');
  });

  it('when mark-keep omits --user-confirmation in human mode, should print the refusal on stderr', async () => {
    // given: a keep-eligible proposal and no confirmation option
    // when: the CLI parses evolution mark-keep without --json
    // then: stderr carries the integrity code and exit code is 1
    const root = makeRoot();
    const id = seedProposal(root, 5, 9);

    const { captured, exitCode } = await runCli(['mark-keep', '--proposal', id, '--project', root]);

    expect(exitCode).toBe(1);
    expect(captured.text()).toBe('');
    expect(captured.stderrText()).toContain('EVOLUTION_MISSING_USER_CONFIRMATION:');
    expect(captured.stderrText()).toContain('- Re-shape the proposal');
  });
});
