// tests/unit/cli/code-control.test.ts
//
// The `peaks code control` command surface (`src/cli/commands/
// code-control-commands.ts`): the declared command tree, the emitted envelopes,
// and the exit codes a refusal surfaces as. The store behind it is exercised by
// `tests/unit/cli/code-control-store.test.ts`.
//
// Dimensions covered: render (the emitted envelope and the declared CLI
// surface), a11y (the exit code and message a refusal surfaces as) and
// integration (the command module re-evaluated after a registry reset). The
// store's behavior and filesystem round trips live in the sibling suite.

import { Command } from 'commander';
import { describe, expect, it, vi } from 'vitest';

import {
  PREFIX,
  aContract,
  capture,
  makeProgram,
  optionOf,
  subcommand,
  tempRoot
} from './_code-control-helpers.js';
import { writeControlContract } from '~/src/services/control/contract-store.js';
import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/cli/code-control.test.ts',
  ['render', 'a11y', 'integration'],
  [
    {
      dim: 'behavior',
      reason: 'the store verdicts and round trips live in code-control-store.test.ts'
    }
  ]
);

describe('Scenario: render — the control group declares its surface and emits envelopes', () => {
  it('when the control group is registered, should declare every command and option literally', () => {
    // given: the program with the control group registered
    // when: the command tree is read
    // then: every description, flag and option description is the declared one
    const program = makeProgram();
    const control = subcommand(subcommand(program, 'code'), 'control');
    expect(control.description()).toBe('Control-loop declarations: lane contracts and slice kinds');

    const contract = subcommand(control, 'contract');
    expect(contract.description()).toBe('Declare and read the control contract of a lane');
    const set = subcommand(contract, 'set');
    expect(set.description()).toBe('Declare the control contract of a lane');
    expect(set.options.map((option) => option.flags)).toEqual([
      '--lane <lane>',
      '--quantity <quantity>',
      '--constraint <constraint>',
      '--cost <cost>',
      '--project <path>',
      '--json'
    ]);
    expect(set.options.map((option) => option.description)).toEqual([
      'lane id (a safe path segment)',
      'the quantity under control',
      'the constraint the lane runs under',
      'the cost of a wrong outcome',
      'project root (defaults to current directory)',
      'emit machine-readable JSON'
    ]);

    const show = subcommand(contract, 'show');
    expect(show.description()).toBe('Print the control contract declared for a lane');
    expect(show.options.map((option) => option.flags)).toEqual([
      '--lane <lane>',
      '--project <path>',
      '--json'
    ]);
    expect(optionOf(show, '--lane <lane>').description).toBe('lane id (a safe path segment)');
    expect(optionOf(show, '--project <path>').description).toBe(
      'project root (defaults to current directory)'
    );
    expect(optionOf(show, '--json').description).toBe('emit machine-readable JSON');

    const slice = subcommand(control, 'slice');
    expect(slice.description()).toBe('Declare and read a slice declaration');
    const declare = subcommand(slice, 'declare');
    expect(declare.description()).toBe(
      'Validate a slice declaration and store it under the project'
    );
    expect(declare.options.map((option) => option.flags)).toEqual([
      '--rid <rid>',
      '--kind <kind>',
      '--discovery-point <text>',
      '--question <text>',
      '--time-box <minutes>',
      '--setpoint <path>',
      '--setpoint-reason <text>',
      '--project <path>',
      '--json'
    ]);
    expect(declare.options.map((option) => option.description)).toEqual([
      'slice request id',
      'the shape of the slice',
      'execution: where the outcome is discovered',
      'exploration: the question the slice answers',
      'exploration: the time budget in minutes',
      'the idea brief the slice implements, or "none"',
      'why no upstream brief exists (with --setpoint none)',
      'project root (defaults to current directory)',
      'emit machine-readable JSON'
    ]);

    const sliceShow = subcommand(slice, 'show');
    expect(sliceShow.description()).toBe('Print a stored slice declaration and its setpoint drift');
    expect(sliceShow.options.map((option) => option.flags)).toEqual([
      '--rid <rid>',
      '--project <path>',
      '--json'
    ]);
  });

  it('when contract set runs without --json, should emit indented JSON with a trailing newline', async () => {
    // given: a program with a captured stdout sink and a throwaway project root
    // when: contract set declares a lane's contract
    // then: the envelope is pretty JSON and carries every derived field
    const root = tempRoot();
    const sink = capture();
    const program = makeProgram(sink.write);

    await program.parseAsync([
      ...PREFIX,
      'contract',
      'set',
      '--lane',
      'peaks-code',
      '--quantity',
      'correctness',
      '--constraint',
      'single slice',
      '--cost',
      'needs-discovery',
      '--project',
      root
    ]);

    const text = sink.text();
    expect(text.endsWith('\n')).toBe(true);
    expect(text).toContain('\n  "ok": true');
    const payload = JSON.parse(text) as { ok: boolean; data: Record<string, unknown> };
    expect(payload.ok).toBe(true);
    expect(payload.data).toMatchObject({
      lane: 'peaks-code',
      controlledQuantity: 'correctness',
      constraint: 'single slice',
      failureCost: 'needs-discovery',
      evidenceDensity: 'pre-and-post'
    });
    expect(payload.data.declaredAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
    expect(payload.data.criteriaSetVersion).toMatch(/^[0-9a-f]{16}$/);
  });

  it('when contract set runs with --json, should emit one compact JSON line', async () => {
    // given: a program with a captured stdout sink and a throwaway project root
    // when: contract set declares a lane's contract with --json
    // then: the envelope is a single compact line with no indentation
    const root = tempRoot();
    const sink = capture();
    const program = makeProgram(sink.write);

    await program.parseAsync([
      ...PREFIX,
      'contract',
      'set',
      '--lane',
      'compact-lane',
      '--quantity',
      'information-gain',
      '--constraint',
      'bounded',
      '--cost',
      'irreversible',
      '--project',
      root,
      '--json'
    ]);

    const text = sink.text();
    expect(text).toMatch(/^\{"ok":true,"data":\{/);
    expect(text).not.toContain('\n  ');
    expect(text.split('\n')).toHaveLength(2);
    const payload = JSON.parse(text) as { data: Record<string, unknown> };
    expect(payload.data.evidenceDensity).toBe('pre-independent-full');
  });

  it('when a contract is stored and then shown, should emit the stored contract', async () => {
    // given: a stored contract and a captured stdout sink
    // when: contract show reads the lane back with --json
    // then: the emitted data is exactly the stored contract
    const root = tempRoot();
    const stored = aContract({ lane: 'shown-lane' });
    writeControlContract(root, 'shown-lane', stored);

    const sink = capture();
    const program = makeProgram(sink.write);
    await program.parseAsync([
      ...PREFIX,
      'contract',
      'show',
      '--lane',
      'shown-lane',
      '--project',
      root,
      '--json'
    ]);

    const payload = JSON.parse(sink.text()) as { ok: boolean; data: unknown };
    expect(payload.ok).toBe(true);
    expect(payload.data).toEqual(stored);
  });

  it('when a slice is declared, should emit the stored declaration', async () => {
    // given: a throwaway project root and a captured stdout sink
    // when: slice declare stores an execution declaration
    // then: the envelope carries the declaration that was written
    const root = tempRoot();
    const sink = capture();
    const program = makeProgram(sink.write);

    await program.parseAsync([
      ...PREFIX,
      'slice',
      'declare',
      '--rid',
      'rid-9',
      '--kind',
      'execution',
      '--discovery-point',
      'tests pass',
      '--setpoint',
      'none',
      '--setpoint-reason',
      'no upstream brief',
      '--project',
      root,
      '--json'
    ]);

    const payload = JSON.parse(sink.text()) as { ok: boolean; data: unknown };
    expect(payload.ok).toBe(true);
    expect(payload.data).toMatchObject({
      rid: 'rid-9',
      kind: 'execution',
      discoveryPoint: 'tests pass',
      setpoint: { kind: 'none', reason: 'no upstream brief' }
    });
  });
});

describe('Scenario: a11y — refusals surface as exit codes and messages', () => {
  it('when an execution slice omits its discovery point, should reject with exit code 2', async () => {
    // given: a program with the control group registered and a throwaway project root
    // when: slice declare runs with --kind execution and no --discovery-point
    // then: the parse rejects with commander's exit code 2
    const root = tempRoot();
    const program = makeProgram();

    await expect(
      program.parseAsync([
        ...PREFIX,
        'slice',
        'declare',
        '--rid',
        'rid-1',
        '--kind',
        'execution',
        '--project',
        root
      ])
    ).rejects.toMatchObject({ exitCode: 2 });
  });

  it('when an execution slice gives a whitespace-only discovery point, should reject with exit code 2', async () => {
    // given: a program with the control group registered and a throwaway project root
    // when: slice declare runs with a discovery point that is only spaces
    // then: the parse rejects with exit code 2 and names the empty field
    const root = tempRoot();
    const program = makeProgram();

    const error = await program
      .parseAsync([
        ...PREFIX,
        'slice',
        'declare',
        '--rid',
        'rid-1',
        '--kind',
        'execution',
        '--discovery-point',
        '   ',
        '--project',
        root
      ])
      .then(
        () => null,
        (cause: unknown) => cause
      );

    expect(error).toMatchObject({ exitCode: 2, code: 'INVALID_SLICE_DECLARATION' });
    expect((error as Error).message).toContain('invalid slice declaration: EMPTY_DISCOVERY_POINT');
  });

  it('when an exploration slice omits its question, should reject and name MISSING_QUESTION', async () => {
    // given: a program and a throwaway project root
    // when: slice declare runs with --kind exploration and no --question
    // then: the parse rejects with exit code 2 and names the missing field
    const root = tempRoot();
    const program = makeProgram();

    const error = await program
      .parseAsync([
        ...PREFIX,
        'slice',
        'declare',
        '--rid',
        'rid-2',
        '--kind',
        'exploration',
        '--time-box',
        '10',
        '--project',
        root
      ])
      .then(
        () => null,
        (cause: unknown) => cause
      );

    expect(error).toMatchObject({ exitCode: 2, code: 'INVALID_SLICE_DECLARATION' });
    expect((error as Error).message).toContain('invalid slice declaration: MISSING_QUESTION');
  });

  it('when an exploration slice has a zero or non-numeric time box, should reject with INVALID_TIME_BOX', async () => {
    // given: a program and a throwaway project root
    // when: slice declare runs with a time box of 0, then of "abc"
    // then: each parse rejects with exit code 2 and names INVALID_TIME_BOX
    const root = tempRoot();

    for (const timeBox of ['0', 'abc']) {
      const program = makeProgram();
      const error = await program
        .parseAsync([
          ...PREFIX,
          'slice',
          'declare',
          '--rid',
          'rid-3',
          '--kind',
          'exploration',
          '--question',
          'which loop?',
          '--time-box',
          timeBox,
          '--project',
          root
        ])
        .then(
          () => null,
          (cause: unknown) => cause
        );

      expect(error).toMatchObject({ exitCode: 2, code: 'INVALID_SLICE_DECLARATION' });
      expect((error as Error).message).toContain('invalid slice declaration: INVALID_TIME_BOX');
    }
  });

  it('when a slice rid is not a safe path segment, should reject with exit code 2', async () => {
    // given: a program and a throwaway project root
    // when: slice declare runs with a rid containing a separator, then with "." and ".."
    // then: every parse rejects with exit code 2 and names the unsafe segment
    const root = tempRoot();

    for (const rid of ['a/b', '.', '..']) {
      const program = makeProgram();
      const error = await program
        .parseAsync([
          ...PREFIX,
          'slice',
          'declare',
          '--rid',
          rid,
          '--kind',
          'execution',
          '--discovery-point',
          'tests pass',
          '--project',
          root
        ])
        .then(
          () => null,
          (cause: unknown) => cause
        );

      expect(error).toMatchObject({ exitCode: 2, code: 'INVALID_SLICE_DECLARATION' });
      expect((error as Error).message).toContain('rid must be a safe path segment');
    }
  });

  it('when a lane has no contract, should reject contract show with exit code 1 and a named code', async () => {
    // given: a program and a throwaway project root with no contract
    // when: contract show runs for an undeclared lane
    // then: the parse rejects with exit code 1 and names the missing lane
    const root = tempRoot();
    const program = makeProgram();

    const error = await program
      .parseAsync([
        ...PREFIX,
        'contract',
        'show',
        '--lane',
        'absent-lane',
        '--project',
        root,
        '--json'
      ])
      .then(
        () => null,
        (cause: unknown) => cause
      );

    expect(error).toMatchObject({ exitCode: 1, code: 'CONTROL_CONTRACT_MISSING' });
    expect((error as Error).message).toContain('absent-lane');
  });

  it('when contract show is given no project, should fall back to the cwd and still refuse', async () => {
    // given: a program and no --project option
    // when: contract show runs for a lane that is absent from the cwd project
    // then: the parse rejects with the same named missing-contract error
    const program = makeProgram();

    const error = await program
      .parseAsync([...PREFIX, 'contract', 'show', '--lane', 'rid-534-absent-lane', '--json'])
      .then(
        () => null,
        (cause: unknown) => cause
      );

    expect(error).toMatchObject({ exitCode: 1, code: 'CONTROL_CONTRACT_MISSING' });
  });
});

describe('Scenario: integration — a re-evaluated command module keeps its module-scope rules', () => {
  it('when the command module is re-imported, should still refuse an unsafe slice rid', async () => {
    // given: a reset module registry and a throwaway project root
    // when: the control group is registered afresh and slice declare runs with an unsafe rid
    // then: the parse still rejects with the named declaration error
    vi.resetModules();
    const fresh = await import('~/src/cli/commands/code-control-commands.js');
    const program = new Command();
    const code = program.command('code', { hidden: true });
    fresh.registerCodeControlCommands(code, {} as never);
    program.exitOverride();

    const error = await program
      .parseAsync([
        ...PREFIX,
        'slice',
        'declare',
        '--rid',
        'a/b',
        '--kind',
        'execution',
        '--discovery-point',
        'tests pass',
        '--project',
        tempRoot()
      ])
      .then(
        () => null,
        (cause: unknown) => cause
      );

    expect(error).toMatchObject({ exitCode: 2, code: 'INVALID_SLICE_DECLARATION' });
    expect((error as Error).message).toContain('rid must be a safe path segment');
  });
});
