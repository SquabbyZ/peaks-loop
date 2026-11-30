// tests/unit/cli/code-control-criterion-surface.test.ts
//
// The observable surface the criterion commands present beyond their store
// effects: the help tree, the list/promote/reject/defer output, and the two
// paths where the bundle sync refuses after the store write. Each case names
// the behaviour a mutant breaks; the store effects stay in the sibling file.
//
// Dimensions covered:
//   - render: help text and the success output of every subcommand
//   - behavior: the store write survives a sync refusal
//   - a11y: refusal codes, exit codes and refusal text
//   - integration: real temp project roots, the real store and the real sync

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Command } from 'commander';
import { describe, expect, it, vi } from 'vitest';

import type { ProgramIO } from '~/src/cli/cli-helpers.js';
import { registerCodeControlCriterionCommand } from '~/src/cli/commands/code-control-criterion-command.js';
import type { Criterion } from '~/src/services/control/criterion.js';
import { readCriterion, writeCriterion } from '~/src/services/control/criterion-store.js';
import { readCriteriaBundle } from '~/src/services/control/criteria-registry.js';
import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo } from '../_setup/io.js';

declareDimensions('tests/unit/cli/code-control-criterion-surface.test.ts', [
  'render',
  'behavior',
  'a11y',
  'integration'
]);

const candidate: Criterion = {
  id: 'crit-001',
  statement: 'pin the project root before a gate reads it',
  layer: 'implementation',
  status: 'candidate',
  predicate: { kind: 'gate-fail-at-least', gateId: 'verify-pipeline', count: 2 },
  supportingTickets: ['rid-514', 'rid-515'],
  promotedAt: null,
  signature: null
};

function tempRoot(): string {
  return mkdtempSync(join(tmpdir(), 'peaks-control-criterion-surface-'));
}

function writeInputFile(root: string, document: unknown): string {
  const filePath = join(root, 'promotion.json');
  writeFileSync(filePath, JSON.stringify(document), 'utf8');
  return filePath;
}

function validPromotion(): unknown {
  return {
    criterion: candidate,
    tickets: [
      { rid: 'rid-514', layer: 'execution', clearer: true },
      { rid: 'rid-515', layer: 'design', clearer: true }
    ],
    wouldFireOn: ['rid-514'],
    signature: {
      decidedBy: 'SquabbyZ',
      decidedAt: '2026-11-29T00:00:00Z',
      verbatimChoice: 'promote this criterion'
    }
  };
}

/** The criterion command mounted under `peaks code control`. */
function makeProgram(io: ProgramIO = {} as never): Command {
  const program = new Command();
  const code = program.command('code', { hidden: true });
  const control = code.command('control', { hidden: true });
  registerCodeControlCriterionCommand(control, io);
  program.exitOverride();
  return program;
}

function criterionCommand(program: Command): Command {
  const code = program.commands.find((command) => command.name() === 'code');
  const control = code?.commands.find((command) => command.name() === 'control');
  const criterion = control?.commands.find((command) => command.name() === 'criterion');
  if (criterion === undefined) throw new Error('criterion command is not mounted');
  return criterion;
}

function optionDocs(command: Command): Array<[string, string]> {
  return command.options.map((option) => [option.flags, option.description] as [string, string]);
}

function promoteArgs(inputFile: string, root: string, json = false): string[] {
  const argv = ['node', 'peaks', 'code', 'control', 'criterion', 'promote'];
  argv.push('--lane', 'alpha', '--input', inputFile, '--project', root);
  return json ? [...argv, '--json'] : argv;
}

function listArgs(root: string, json = false): string[] {
  const argv = ['node', 'peaks', 'code', 'control', 'criterion', 'list'];
  argv.push('--lane', 'alpha', '--project', root);
  return json ? [...argv, '--json'] : argv;
}

function decisionArgs(verb: string, id: string, root: string, json = false): string[] {
  const argv = ['node', 'peaks', 'code', 'control', 'criterion', verb];
  argv.push('--lane', 'alpha', '--id', id, '--project', root);
  return json ? [...argv, '--json'] : argv;
}

describe('Scenario: render — the criterion surface documents its contract', () => {
  it('when the command tree is built, should document every subcommand and option', () => {
    // given: the criterion command mounted under peaks code control
    // when: each subcommand description and option is read
    // then: every documented phrase survives unchanged
    const criterion = criterionCommand(makeProgram());

    expect(criterion.name()).toBe('criterion');
    expect(criterion.description()).toBe(
      'List a lane’s criteria and record a human decision: promote, reject or defer'
    );
    const subs = new Map(criterion.commands.map((command) => [command.name(), command]));
    expect([...subs.keys()]).toEqual(['list', 'promote', 'reject', 'defer']);
    expect(subs.get('list')?.description()).toBe('Print every stored criterion in a lane');
    expect(subs.get('promote')?.description()).toBe(
      'Run the promotion gate on an input file and store the criterion'
    );
    expect(subs.get('reject')?.description()).toBe(
      'Retire a stored criterion and rebuild the lane bundle'
    );
    expect(subs.get('defer')?.description()).toBe(
      'Confirm a criterion is left for later without changing it'
    );
    expect(optionDocs(subs.get('list') as Command)).toEqual([
      ['--lane <lane>', 'lane id'],
      ['--project <path>', 'project root'],
      ['--json', 'emit machine-readable JSON']
    ]);
    expect(optionDocs(subs.get('promote') as Command)).toEqual([
      ['--lane <lane>', 'lane id'],
      ['--input <path>', 'path to the promotion input JSON file'],
      ['--project <path>', 'project root'],
      ['--json', 'emit machine-readable JSON']
    ]);
    expect(optionDocs(subs.get('reject') as Command)).toEqual([
      ['--lane <lane>', 'lane id'],
      ['--id <id>', 'criterion id'],
      ['--project <path>', 'project root'],
      ['--json', 'emit machine-readable JSON']
    ]);
    expect(optionDocs(subs.get('defer') as Command)).toEqual([
      ['--lane <lane>', 'lane id'],
      ['--id <id>', 'criterion id'],
      ['--project <path>', 'project root'],
      ['--json', 'emit machine-readable JSON']
    ]);
  });
});

describe('Scenario: render — criterion list prints the lane', () => {
  it('when two criteria are stored, should print one line per criterion in id order', async () => {
    // given: two stored criteria whose ids sort c-1 before c-2
    // when: criterion list runs without --json
    // then: one line per criterion is printed in id order
    const root = tempRoot();
    writeCriterion(root, 'alpha', { ...candidate, id: 'c-2', statement: 'second' });
    writeCriterion(root, 'alpha', { ...candidate, id: 'c-1', statement: 'first' });
    const { io, captured } = makeCapturedIo();

    await makeProgram(io).parseAsync(listArgs(root));

    expect(captured.stdout).toEqual(['c-1 candidate first\nc-2 candidate second\n']);
  });

  it('when --json is passed, should print the lane criteria as an ok envelope', async () => {
    // given: a stored criterion
    // when: criterion list runs with --json
    // then: the envelope is ok and carries the stored criterion
    const root = tempRoot();
    writeCriterion(root, 'alpha', candidate);
    const { io, captured } = makeCapturedIo();

    await makeProgram(io).parseAsync(listArgs(root, true));

    expect(JSON.parse(captured.text())).toEqual({
      ok: true,
      data: [readCriterion(root, 'alpha', 'crit-001')]
    });
  });

  it('when the lane is empty and --json is absent, should print nothing', async () => {
    // given: a lane with no stored criteria
    // when: criterion list runs without --json
    // then: no line is printed
    const root = tempRoot();
    const { io, captured } = makeCapturedIo();

    await makeProgram(io).parseAsync(listArgs(root));

    expect(captured.stdout).toEqual([]);
  });
});

describe('Scenario: render — promote prints its outcome', () => {
  it('when a promotion is accepted, should print only the id, or the envelope with --json', async () => {
    // given: a valid promotion input run once plainly and once with --json
    // when: criterion promote runs both times
    // then: the plain run prints the id and the json run carries the stored criterion
    const root = tempRoot();
    const inputFile = writeInputFile(root, validPromotion());
    const plain = makeCapturedIo();
    const json = makeCapturedIo();

    await makeProgram(plain.io).parseAsync(promoteArgs(inputFile, root));
    await makeProgram(json.io).parseAsync(promoteArgs(inputFile, root, true));

    expect(plain.captured.stdout).toEqual(['crit-001\n']);
    expect(JSON.parse(json.captured.text())).toEqual({
      ok: true,
      data: readCriterion(root, 'alpha', 'crit-001')
    });
  });
});

describe('Scenario: integration — a promotion is visible to list', () => {
  it('when a promotion is accepted, should list the promoted criterion in the lane', async () => {
    // given: a project root and a promotion input that meets every gate condition
    // when: criterion promote stores it and criterion list reads the lane back
    // then: the list output names the promoted id, status and statement
    const root = tempRoot();
    const inputFile = writeInputFile(root, validPromotion());
    const promoted = makeCapturedIo();
    const listed = makeCapturedIo();

    await makeProgram(promoted.io).parseAsync(promoteArgs(inputFile, root));
    await makeProgram(listed.io).parseAsync(listArgs(root));

    expect(listed.captured.stdout).toEqual([
      'crit-001 active pin the project root before a gate reads it\n'
    ]);
  });
});

describe('Scenario: render — reject prints its outcome', () => {
  it('when a candidate is rejected, should print the id, or the retired criterion with --json', async () => {
    // given: a candidate in the lane store run once plainly and once with --json
    // when: criterion reject runs both times
    // then: the plain run prints the id and the json run carries the retired criterion
    const root = tempRoot();
    writeCriterion(root, 'alpha', candidate);
    const plain = makeCapturedIo();
    const json = makeCapturedIo();

    await makeProgram(plain.io).parseAsync(decisionArgs('reject', 'crit-001', root));
    await makeProgram(json.io).parseAsync(decisionArgs('reject', 'crit-001', root, true));

    expect(plain.captured.stdout).toEqual(['crit-001\n']);
    expect(JSON.parse(json.captured.text())).toEqual({
      ok: true,
      data: { ...candidate, status: 'retired' }
    });
  });
});

describe('Scenario: render — defer prints its outcome', () => {
  it('when a candidate is deferred, should say so, or carry deferred true with --json', async () => {
    // given: a candidate in the lane store run once plainly and once with --json
    // when: criterion defer runs both times
    // then: the plain run names the deferral and the json run marks it true
    const root = tempRoot();
    writeCriterion(root, 'alpha', candidate);
    const plain = makeCapturedIo();
    const json = makeCapturedIo();

    await makeProgram(plain.io).parseAsync(decisionArgs('defer', 'crit-001', root));
    await makeProgram(json.io).parseAsync(decisionArgs('defer', 'crit-001', root, true));

    expect(plain.captured.stdout).toEqual(['crit-001 deferred\n']);
    expect(JSON.parse(json.captured.text())).toEqual({
      ok: true,
      data: { id: 'crit-001', deferred: true }
    });
  });
});

describe('Scenario: a11y — an unreadable promotion input exits 2', () => {
  it('when the input file does not exist, should refuse with CRITERION_INPUT_UNREADABLE', async () => {
    // given: a promotion input path that names no file
    // when: criterion promote runs
    // then: the parse rejects with exit code 2 and the input-unreadable code
    const root = tempRoot();
    const missing = join(root, 'missing.json');
    const program = makeProgram();

    await expect(program.parseAsync(promoteArgs(missing, root))).rejects.toMatchObject({
      exitCode: 2,
      code: 'CRITERION_INPUT_UNREADABLE',
      message: `cannot read criterion input: ${missing}`
    });
  });
});

describe('Scenario: a11y — a bundle sync failure keeps the store write', () => {
  it('when the bundle file cannot be written, should refuse with the inner message', async () => {
    // given: a valid promotion input and a directory occupying the bundle path
    // when: criterion promote runs
    // then: the refusal names the sync failure without an Error: prefix, and the
    //       stored criterion stays active because the write is not rolled back
    const root = tempRoot();
    const inputFile = writeInputFile(root, validPromotion());
    mkdirSync(join(root, '.peaks', 'control', 'criteria', 'alpha.json'), { recursive: true });
    const program = makeProgram();

    const error = await program.parseAsync(promoteArgs(inputFile, root)).catch((thrown) => thrown);

    expect(error).toMatchObject({ exitCode: 2, code: 'CRITERION_BUNDLE_SYNC_FAILED' });
    expect(error.message).toMatch(/^criterion stored but bundle sync failed: /);
    expect(error.message).not.toContain('Error: ');
    expect(error.message).toContain('alpha.json');
    expect(readCriterion(root, 'alpha', 'crit-001')).toMatchObject({ status: 'active' });
    expect(readCriteriaBundle(root, 'alpha')).toBeNull();
  });

  it('when the sync throws a string, should render that string verbatim', async () => {
    // given: a valid promotion input and a sync that throws a plain string
    // when: criterion promote runs through a freshly loaded command module
    // then: the refusal carries the string without an Error: prefix, and the
    //       store keeps the write
    const root = tempRoot();
    const inputFile = writeInputFile(root, validPromotion());
    vi.doMock('~/src/services/control/criteria-bundle-sync.js', () => ({
      syncCriteriaBundle: () => {
        throw 'plain-text failure';
      }
    }));
    vi.resetModules();
    const fresh = await import('~/src/cli/commands/code-control-criterion-command.js');
    vi.doUnmock('~/src/services/control/criteria-bundle-sync.js');
    const program = new Command();
    const code = program.command('code', { hidden: true });
    const control = code.command('control', { hidden: true });
    fresh.registerCodeControlCriterionCommand(control, {} as never);
    program.exitOverride();

    const error = await program.parseAsync(promoteArgs(inputFile, root)).catch((thrown) => thrown);

    expect(error).toMatchObject({ exitCode: 2, code: 'CRITERION_BUNDLE_SYNC_FAILED' });
    expect(error.message).toBe('criterion stored but bundle sync failed: plain-text failure');
    expect(readCriterion(root, 'alpha', 'crit-001')).toMatchObject({ status: 'active' });
  });
});
