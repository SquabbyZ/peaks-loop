// tests/unit/cli/code-control-criterion.test.ts
//
// The `peaks code control criterion` surface: `list` reads a lane's criterion
// store and `promote` runs the promotion gate before anything is written. A
// refused promotion surfaces as exit code 2 and leaves the store untouched.
// `reject` retires a stored criterion; `defer` confirms "not now" and changes
// nothing.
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
import { readCriterion, writeCriterion } from '~/src/services/control/criterion-store.js';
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

/** The argv for a criterion decision on lane `alpha`. */
function decisionArgs(verb: string, id: string, root: string): string[] {
  return [
    'node',
    'peaks',
    'code',
    'control',
    'criterion',
    verb,
    '--lane',
    'alpha',
    '--id',
    id,
    '--project',
    root
  ];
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
  it('when the criterion support repeats the same rid, should name every unmet condition', async () => {
    // given: a promotion input whose criterion lists rid-514 twice
    // when: criterion promote reads it
    // then: the parse rejects with exit code 2, the refusal code, and both unmet
    //       conditions joined by ", ", and nothing is written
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
    ).rejects.toMatchObject({
      exitCode: 2,
      code: 'CRITERION_PROMOTION_REFUSED',
      message: 'criterion promotion refused: NOT_ENOUGH_SUPPORT, DUPLICATE_SUPPORT'
    });

    expect(readCriterion(root, 'alpha', 'crit-001')).toBeNull();
  });
});

describe('Scenario: behavior — a reject retires the criterion', () => {
  it('when a stored candidate is rejected, should retire it and leave it out of the bundle', async () => {
    // given: a candidate in the lane store
    // when: criterion reject runs for its id
    // then: the store holds it retired, unchanged otherwise, and the lane bundle
    //       does not list it
    const root = tempRoot();
    writeCriterion(root, 'alpha', candidate);
    const program = makeProgram();

    await expect(program.parseAsync(decisionArgs('reject', 'crit-001', root))).resolves.toBe(
      program
    );

    expect(readCriterion(root, 'alpha', 'crit-001')).toEqual({ ...candidate, status: 'retired' });
    const bundle = readCriteriaBundle(root, 'alpha');
    if (bundle === null) throw new Error('reject left no lane bundle');
    expect(bundle.criteria.map((ref) => ref.id)).not.toContain('crit-001');
  });
});

describe('Scenario: behavior — a defer changes nothing', () => {
  it('when a stored candidate is deferred, should resolve and leave it a candidate', async () => {
    // given: a candidate in the lane store
    // when: criterion defer runs for its id
    // then: the parse resolves and the stored criterion is byte-for-byte unchanged
    const root = tempRoot();
    writeCriterion(root, 'alpha', candidate);
    const program = makeProgram();

    await expect(program.parseAsync(decisionArgs('defer', 'crit-001', root))).resolves.toBe(
      program
    );

    expect(readCriterion(root, 'alpha', 'crit-001')).toEqual(candidate);
  });
});

describe('Scenario: behavior — a defer writes no lane bundle', () => {
  it('when a stored candidate is deferred, should leave the lane bundle absent', async () => {
    // given: a candidate in the lane store and no lane bundle
    // when: criterion defer runs for its id
    // then: the parse resolves and no bundle file is created
    const root = tempRoot();
    writeCriterion(root, 'alpha', candidate);
    const program = makeProgram();

    await expect(program.parseAsync(decisionArgs('defer', 'crit-001', root))).resolves.toBe(
      program
    );

    expect(readCriteriaBundle(root, 'alpha')).toBeNull();
  });
});

describe('Scenario: a11y — rejecting an unknown id exits 2', () => {
  it('when no criterion is stored for the id, should reject with CRITERION_NOT_FOUND', async () => {
    // given: a lane with no stored criterion for the id
    // when: criterion reject runs for that id
    // then: the parse rejects with exit code 2, the not-found code and the id
    const root = tempRoot();
    const program = makeProgram();

    await expect(
      program.parseAsync(decisionArgs('reject', 'crit-404', root))
    ).rejects.toMatchObject({
      exitCode: 2,
      code: 'CRITERION_NOT_FOUND',
      message: 'no criterion "crit-404" stored in lane "alpha"'
    });

    expect(readCriterion(root, 'alpha', 'crit-404')).toBeNull();
  });
});

describe('Scenario: a11y — deferring an unknown id exits 2', () => {
  it('when no criterion is stored for the id, should refuse without confirming a deferral', async () => {
    // given: a lane with no stored criterion for the id
    // when: criterion defer runs for that id
    // then: the parse rejects with exit code 2, the not-found code and the id
    const root = tempRoot();
    const program = makeProgram();

    await expect(program.parseAsync(decisionArgs('defer', 'crit-404', root))).rejects.toMatchObject(
      {
        exitCode: 2,
        code: 'CRITERION_NOT_FOUND',
        message: 'no criterion "crit-404" stored in lane "alpha"'
      }
    );

    expect(readCriterion(root, 'alpha', 'crit-404')).toBeNull();
  });
});
