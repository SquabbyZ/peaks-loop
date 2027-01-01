// tests/unit/cli/commands/request-transition-failures.test.ts
//
// The typed failure arms of `peaks request transition`: every error class maps
// to its own printer and exit code, InvalidArgumentError is re-thrown, and the
// soft-warning expiry clause renders both directions.
//
// Dimensions covered: behavior, integration, render, a11y.

import { InvalidArgumentError } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import {
  FileSizeViolationError,
  LintGateError,
  PrerequisitesNotSatisfiedError,
  TypeSanityViolationError
} from '../../../../src/services/artifacts/request-artifact-service.js';
import { StateOrderViolationError } from '../../../../src/services/artifacts/request-state-order.js';
import { TypeCorroborationViolationError } from '../../../../src/services/artifacts/rd-transition-gates.js';
import { ConfirmationRequiredError } from '../../../../src/services/mode/mode-enforcement.js';
import {
  reportTransitionFailure,
  softWarningExpiryClause
} from '../../../../src/cli/commands/request-transition-failures.js';
import type { RequestTransitionOptions } from '../../../../src/cli/commands/request-command-options.js';

declareDimensions('tests/unit/cli/commands/request-transition-failures.test.ts', [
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

const OPTIONS: RequestTransitionOptions = {
  role: 'rd',
  project: 'C:/project',
  state: 'implemented',
  json: true
};
const RID = 'rid-100';
let savedExitCode: string | number | null | undefined;

function parseJson(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

function report(
  error: unknown,
  options: RequestTransitionOptions = OPTIONS
): { envelope: Envelope; captured: CapturedIo; exitCode: number } {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  reportTransitionFailure(io, options, RID, error);
  return {
    envelope: captured.text() === '' ? ({} as Envelope) : parseJson(captured),
    captured,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
});

describe('(behavior) reportTransitionFailure dispatches by error class', () => {
  it('when an InvalidArgumentError is passed, should re-throw it untouched', () => {
    // given: a Commander invalid-argument error
    // when: reportTransitionFailure is called
    // then: the exact error escapes and nothing is printed or exited
    const error = new InvalidArgumentError('bad --state');
    const { io, captured } = makeCapturedIo();
    let caught: unknown;
    try {
      reportTransitionFailure(io, OPTIONS, RID, error);
    } catch (thrown) {
      caught = thrown;
    }
    expect(caught).toBe(error);
    expect(process.exitCode).toBe(0);
    expect(captured.text()).toBe('');
    expect(captured.stderrText()).toBe('');
  });

  it('when prerequisites are missing with soft warnings, should print every next action', () => {
    // given: a prerequisites error with one missing entry and warnings with and without expiry
    // when: reportTransitionFailure prints the JSON envelope
    // then: the envelope sanitises the warning text and renders both expiry directions
    const error = new PrerequisitesNotSatisfiedError({
      role: 'rd',
      newState: 'implemented',
      sessionId: 'sid-1',
      missing: [
        { path: 'rd/design-handoff.md', description: 'design handoff must exist', kind: 'absent' }
      ],
      warnings: [
        {
          path: 'mut/mut-report.json',
          code: 'MUT_REPORT',
          message: 'missing\nreport',
          expiredWindow: '5.0.0'
        },
        { path: 'qa/report.md', code: 'SOFT', message: 'window open' }
      ]
    });

    const { envelope, exitCode } = report(error);

    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'request.transition',
      code: 'PREREQUISITES_MISSING',
      data: { role: 'rd', newState: 'implemented', sessionId: 'sid-1' }
    });
    expect(envelope.nextActions).toEqual([
      'Satisfy rd/design-handoff.md: design handoff must exist',
      'Soft-blocked (v2.13.3 back-compat window): mut/mut-report.json — missing?report — past expiry: 5.0.0',
      'Soft-blocked (v2.13.3 back-compat window): qa/report.md — window open',
      'Once every unmet requirement above is met, rerun this transition.',
      'For exceptional cases (docs-only / config-only change), bypass with: --allow-incomplete --reason "<justification>"'
    ]);
  });

  it('when a lint gate error is passed, should list each finding with its line and reason', () => {
    // given: a lint gate error with one finding carrying a control character
    // when: reportTransitionFailure prints the JSON envelope
    // then: the finding line is sanitised and both remedies are listed
    const error = new LintGateError(
      'rd',
      'implemented',
      [{ line: 3, text: 'TODO\nfix', reason: 'unresolved placeholder' }],
      'C:/project/rd/req.md'
    );

    const { envelope, exitCode } = report(error);

    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'LINT_GATE_FAILED',
      data: {
        role: 'rd',
        newState: 'implemented',
        path: 'C:/project/rd/req.md',
        errorCount: 1
      }
    });
    expect(envelope.nextActions[0]).toBe('Line 3: TODO?fix — unresolved placeholder');
    expect(envelope.nextActions).toContain(
      'Run `peaks request lint <rid> --role <role> --project <path>` to see details.'
    );
  });

  it('when a state-order error is unreadable, should tell the operator to restore the state line', () => {
    // given: an unreadable state-order violation
    // when: reportTransitionFailure prints the JSON envelope
    // then: the first next action restores the state line and data carries the skipped list
    const error = new StateOrderViolationError('rd', 'unknown', 'implemented', {
      kind: 'unreadable',
      skipped: [],
      next: null
    });

    const { envelope, exitCode } = report(error);

    expect(exitCode).toBe(1);
    expect(envelope.code).toBe('STATE_ORDER_UNREADABLE');
    expect(envelope.data).toMatchObject({
      role: 'rd',
      from: 'unknown',
      newState: 'implemented',
      skipped: []
    });
    expect(envelope.nextActions[0]).toBe(
      "Restore the artifact's '- state:' line: an unreadable state fails this gate closed"
    );
  });

  it('when a state-order jump lists skipped states, should name the next legal state', () => {
    // given: a jump from draft to qa-handoff skipping two states
    // when: reportTransitionFailure prints the JSON envelope
    // then: the message names the first skipped state as the legal next step
    const error = new StateOrderViolationError('rd', 'draft', 'qa-handoff', {
      kind: 'jump',
      skipped: ['spec-locked', 'implemented'],
      next: 'spec-locked'
    });

    const { envelope, exitCode } = report(error);

    expect(exitCode).toBe(1);
    expect(envelope.code).toBe('STATE_ORDER_JUMP');
    expect(envelope.nextActions[0]).toBe(
      "Walk the states in order — from 'draft' the next legal state is 'spec-locked'"
    );
  });

  it('when a state-order jump has no skipped entries, should fall back to the target state', () => {
    // given: a jump violation whose skipped list is empty
    // when: reportTransitionFailure prints the JSON envelope
    // then: the next action names the target state instead of undefined
    const error = new StateOrderViolationError('rd', 'draft', 'qa-handoff', {
      kind: 'jump',
      skipped: [],
      next: null
    });

    const { envelope } = report(error);

    expect(envelope.nextActions[0]).toContain("the next legal state is 'qa-handoff'");
  });

  it('when a type sanity error is passed, should suggest the likely correct types', () => {
    // given: a type sanity violation with two suggested types
    // when: reportTransitionFailure prints the JSON envelope
    // then: the first next action joins the suggestions with a pipe
    const error = new TypeSanityViolationError('docs', ['bugfix', 'feature'], 'files are tests');

    const { envelope, exitCode } = report(error);

    expect(exitCode).toBe(1);
    expect(envelope.code).toBe('TYPE_SANITY_VIOLATION');
    expect(envelope.data).toEqual({
      declaredType: 'docs',
      suggestedTypes: ['bugfix', 'feature'],
      rationale: 'files are tests'
    });
    expect(envelope.nextActions[0]).toBe(
      'Re-classify the request — likely correct type: bugfix | feature'
    );
  });

  it('when file-size violations include created and grown files, should render both sentences', () => {
    // given: one file created over the cap and one that grew from a previous size
    // when: reportTransitionFailure prints the JSON envelope
    // then: each violation gets its matching sentence in order
    const error = new FileSizeViolationError([
      { file: 'src/a.ts', lines: 340, cap: 300, previousLines: null },
      { file: 'src/b.ts', lines: 350, cap: 300, previousLines: 320 }
    ]);

    const { envelope, exitCode } = report(error);

    expect(exitCode).toBe(1);
    expect(envelope.code).toBe('FILE_SIZE_VIOLATION');
    expect(envelope.data).toEqual({ violations: error.violations });
    expect(envelope.nextActions).toEqual([
      'Split src/a.ts (340 lines) below its 300-line cap — this change created it over the cap',
      'Split src/b.ts back below its 300-line cap, or at least down to the 320 lines it had at the base ref (grew +30)',
      'Or bypass with: --allow-incomplete --reason "<justification>"'
    ]);
  });

  it('when a type corroboration error is passed, should carry its declared type and kind', () => {
    // given: a source-touched corroboration violation for a docs request
    // when: reportTransitionFailure prints the JSON envelope
    // then: the envelope carries declaredType, kind and the bypass hint
    const error = new TypeCorroborationViolationError('docs', {
      ok: false,
      kind: 'source-touched',
      message: 'docs request touched product source'
    });

    const { envelope, exitCode } = report(error);

    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'TYPE_CORROBORATION_VIOLATION',
      data: { declaredType: 'docs', kind: 'source-touched' },
      nextActions: ['Or bypass with: --allow-incomplete --reason "<justification>"']
    });
  });

  it('when confirmation is required, should print the confirmation envelope with next actions', () => {
    // given: a confirmation-required error for rd:qa-handoff in assisted mode
    // when: reportTransitionFailure prints the JSON envelope
    // then: the data names the role, request id, transition key and mode
    const error = new ConfirmationRequiredError('rd:qa-handoff', 'assisted');

    const { envelope, exitCode } = report(error);

    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'CONFIRMATION_REQUIRED',
      data: {
        role: 'rd',
        requestId: RID,
        transitionKey: 'rd:qa-handoff',
        mode: 'assisted'
      }
    });
    expect(envelope.nextActions).toEqual([...error.nextActions]);
  });

  it('when an unknown error is thrown, should print the generic transition failure', () => {
    // given: a plain Error that matches none of the typed classes
    // when: reportTransitionFailure prints the JSON envelope
    // then: the fallback code and retry hint are printed and exit code is 1
    const { envelope, exitCode } = report(new Error('boom'));

    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'request.transition',
      code: 'REQUEST_TRANSITION_FAILED',
      message: 'boom',
      data: { role: 'rd', requestId: RID },
      nextActions: ['Check role, request id, state, and project path before retrying']
    });
  });
});

describe('(render) softWarningExpiryClause and human output', () => {
  it('when the warning has no expiredWindow, should render an empty clause', () => {
    // given: a warning without an expiry field
    // when: softWarningExpiryClause is built
    // then: the clause is empty
    expect(softWarningExpiryClause({})).toBe('');
  });

  it('when the warning carries an expiredWindow with a newline, should sanitise it', () => {
    // given: an expired window string holding a raw newline
    // when: softWarningExpiryClause is built
    // then: the newline is replaced with a question mark behind the separator
    expect(softWarningExpiryClause({ expiredWindow: 'v1\n2' })).toBe(' — past expiry: v1?2');
  });

  it('when a failure prints without --json, should write the code and actions to stderr', () => {
    // given: a plain error and options with json false
    // when: reportTransitionFailure prints in human mode
    // then: stdout stays empty, stderr has the code and hint, and exit code is 1
    const { captured, exitCode } = report(new Error('boom'), { ...OPTIONS, json: false });

    expect(exitCode).toBe(1);
    expect(captured.text()).toBe('');
    expect(captured.stderrText()).toContain('REQUEST_TRANSITION_FAILED: boom');
    expect(captured.stderrText()).toContain(
      '- Check role, request id, state, and project path before retrying'
    );
  });
});
