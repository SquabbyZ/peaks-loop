// tests/unit/cli/code-control-criterion.test.ts
//
// The `peaks code control criterion` surface: `list` reads a lane's criterion
// store and `promote` runs the promotion gate before anything is written. A
// refused promotion surfaces as exit code 2 and leaves the store untouched.
//
// Dimensions covered:
//   - behavior: an accepted promotion lands in the store as `active`
//   - a11y: the exit code a refused promotion surfaces as
//   - integration: list and promote read and write a real temp project root
// Dimensions omitted:
//   - render: output goes through an injected sink and no test asserts its shape

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Command } from 'commander';
import { describe, expect, it } from 'vitest';

import { registerCodeControlCriterionCommand } from '~/src/cli/commands/code-control-criterion-command.js';
import type { Criterion } from '~/src/services/control/criterion.js';
import { readCriterion } from '~/src/services/control/criterion-store.js';
import {
  emptyCriteriaBundle,
  hashCriteriaBundle,
  readCriteriaBundle
} from '~/src/services/control/criteria-registry.js';
import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/cli/code-control-criterion.test.ts',
  ['behavior', 'a11y', 'integration'],
  [{ dim: 'render', reason: 'output goes through an injected sink; no test asserts its shape' }]
);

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

/** A throwaway project root; the criterion store reads and writes under it. */
function tempRoot(): string {
  return mkdtempSync(join(tmpdir(), 'peaks-control-criterion-'));
}

/** Write a promotion input document inside `root` and return its path. */
function writeInputFile(root: string, document: unknown): string {
  const filePath = join(root, 'promotion.json');
  writeFileSync(filePath, JSON.stringify(document), 'utf8');
  return filePath;
}

/** The criterion command mounted under `peaks code control`. */
function makeProgram(): Command {
  const program = new Command();
  const code = program.command('code', { hidden: true });
  const control = code.command('control', { hidden: true });
  registerCodeControlCriterionCommand(control, {} as never);
  program.exitOverride();
  return program;
}

/** A promotion input that satisfies every gate condition. */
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

describe('Scenario: integration — criterion list reads a lane store', () => {
  it('when a lane has no stored criteria, should resolve without throwing', async () => {
    // given: a throwaway project root whose lane directory does not exist
    // when: criterion list runs for that lane
    // then: the parse resolves and nothing is raised
    const root = tempRoot();
    const program = makeProgram();

    await expect(
      program.parseAsync([
        'node',
        'peaks',
        'code',
        'control',
        'criterion',
        'list',
        '--lane',
        'alpha',
        '--project',
        root
      ])
    ).resolves.toBe(program);
  });
});

describe('Scenario: behavior — an accepted promotion is stored as active', () => {
  it('when two clearer tickets and one firing are supplied, should store the criterion as active', async () => {
    // given: a project root and a promotion input that meets every gate condition
    // when: criterion promote reads it
    // then: the parse resolves and the store holds the criterion as active
    const root = tempRoot();
    const inputFile = writeInputFile(root, validPromotion());
    const program = makeProgram();

    await expect(
      program.parseAsync([
        'node',
        'peaks',
        'code',
        'control',
        'criterion',
        'promote',
        '--lane',
        'alpha',
        '--input',
        inputFile,
        '--project',
        root
      ])
    ).resolves.toBe(program);

    expect(readCriterion(root, 'alpha', 'crit-001')).toMatchObject({ status: 'active' });
  });
});

describe('Scenario: integration — an accepted promotion rebuilds the lane bundle', () => {
  it('when a promotion is accepted, should carry the promoted id into the bundle with its own hash', async () => {
    // given: a project root and a promotion input that meets every gate condition
    // when: criterion promote reads it
    // then: the parse resolves, the store holds the criterion, and the lane bundle
    //       lists it under the version the sync hashes from the draft it writes
    const root = tempRoot();
    const inputFile = writeInputFile(root, validPromotion());
    const program = makeProgram();

    await expect(
      program.parseAsync([
        'node',
        'peaks',
        'code',
        'control',
        'criterion',
        'promote',
        '--lane',
        'alpha',
        '--input',
        inputFile,
        '--project',
        root
      ])
    ).resolves.toBe(program);

    expect(readCriterion(root, 'alpha', 'crit-001')).toMatchObject({ status: 'active' });

    const bundle = readCriteriaBundle(root, 'alpha');
    if (bundle === null) throw new Error('promotion left no lane bundle');
    expect(bundle.criteria).toContainEqual({
      id: 'crit-001',
      layer: 'implementation',
      status: 'active'
    });
    // The sync stamps the version as the hash of the draft it wrote, so the stamp
    // hashes back from that draft — a hand-written version could not.
    expect(bundle.version).toBe(
      hashCriteriaBundle({ ...bundle, version: emptyCriteriaBundle('alpha').version })
    );
  });
});

describe('Scenario: a11y — a refused promotion exits 2', () => {
  it('when the criterion support repeats the same rid, should reject with exit code 2', async () => {
    // given: a promotion input whose criterion lists rid-514 twice
    // when: criterion promote reads it
    // then: the parse rejects with commander's exit code 2 and nothing is written
    const root = tempRoot();
    const inputFile = writeInputFile(root, {
      ...(validPromotion() as object),
      criterion: { ...candidate, supportingTickets: ['rid-514', 'rid-514'] }
    });
    const program = makeProgram();

    await expect(
      program.parseAsync([
        'node',
        'peaks',
        'code',
        'control',
        'criterion',
        'promote',
        '--lane',
        'alpha',
        '--input',
        inputFile,
        '--project',
        root
      ])
    ).rejects.toMatchObject({ exitCode: 2 });

    expect(readCriterion(root, 'alpha', 'crit-001')).toBeNull();
  });
});
