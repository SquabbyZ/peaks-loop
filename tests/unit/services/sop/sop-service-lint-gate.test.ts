// tests/unit/services/sop/sop-service-lint-gate.test.ts
//
// Lint rules for SOP gate manifests: gate id validation and uniqueness, phase
// binding, check shape requirements and the command-gate escalation refusal.
//
// Dimensions: behavior, render, a11y. Omitted: integration — the lint gate is
// a pure function over in-memory findings with no filesystem or process edge.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  lintGate,
  pushError,
  type GateLintContext
} from '../../../../src/services/sop/sop-service-lint-gate.js';
import type { SopLintFinding } from '../../../../src/services/sop/sop-service-types.js';
import type { SopGate } from '../../../../src/services/sop/sop-types.js';

declareDimensions(
  'tests/unit/services/sop/sop-service-lint-gate.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'pure in-memory lint function with no filesystem, process or environment edge'
    }
  ]
);

function makeContext(overrides: Partial<GateLintContext> = {}): GateLintContext {
  return {
    phases: new Set(['build', 'review']),
    seenGateIds: new Set<string>(),
    allowCommands: false,
    findings: [],
    ...overrides
  };
}

function gate(over: Record<string, unknown>): SopGate {
  return over as unknown as SopGate;
}

describe('(behavior) gate id acceptance', () => {
  it('when a gate has a valid unique id and known phase, should accept it without findings', () => {
    // given: a fully valid file-exists gate targeting a declared phase
    // when: lintGate runs against the phase set
    // then: the id is registered as seen and no finding is emitted
    const context = makeContext();
    lintGate(
      gate({ id: 'pre-build', phase: 'build', check: { type: 'file-exists', path: 'a' } }),
      0,
      context
    );
    expect(context.findings).toEqual([]);
    expect([...context.seenGateIds]).toEqual(['pre-build']);
  });

  it('when a gate id is missing, non-string or not lowercase kebab, should report INVALID_GATE_ID with a fallback label', () => {
    // given: three malformed gate ids at index 2
    // when: each gate is linted
    // then: each reports INVALID_GATE_ID labelled #2 or by its id, and nothing is registered
    const cases: unknown[] = [undefined, 42, 'Bad_Id'];
    for (const id of cases) {
      const context = makeContext();
      lintGate(gate({ id, phase: 'build', check: { type: 'file-exists', path: 'a' } }), 2, context);
      expect(context.findings).toHaveLength(1);
      expect(context.findings[0]?.code).toBe('INVALID_GATE_ID');
      expect(context.findings[0]?.gateId).toBe(typeof id === 'string' ? 'Bad_Id' : '#2');
      expect(context.seenGateIds.size).toBe(0);
    }
  });

  it('when a gate is null, should report INVALID_GATE_ID rather than throw', () => {
    // given: a null gate value at index four
    // when: lintGate is called
    // then: a single INVALID_GATE_ID finding labelled #4 is produced
    const context = makeContext();
    lintGate(null as unknown as SopGate, 4, context);
    expect(context.findings).toEqual([
      {
        code: 'INVALID_GATE_ID',
        message: 'Gate #4 has an invalid id (expected lowercase kebab)',
        gateId: '#4',
        severity: 'error'
      }
    ]);
  });

  it('when a gate id repeats an earlier gate, should report DUPLICATE_GATE_ID and skip further checks', () => {
    // given: a context whose seen set already contains the gate id
    // when: a gate with an unknown phase and broken check reuses that id
    // then: only the duplicate finding is emitted
    const context = makeContext({ seenGateIds: new Set(['build-check']) });
    lintGate(gate({ id: 'build-check', phase: 'ghost', check: null }), 1, context);
    expect(context.findings.map((f) => f.code)).toEqual(['DUPLICATE_GATE_ID']);
    expect(context.findings[0]?.gateId).toBe('build-check');
  });
});

describe('(behavior) phase and check validation', () => {
  it('when a gate phase is missing or undeclared, should report GATE_PHASE_UNKNOWN once', () => {
    // given: gates with an undeclared string phase, a missing phase and a numeric phase
    // when: each is linted
    // then: each emits only GATE_PHASE_UNKNOWN naming the stringified phase
    for (const phase of ['ghost', undefined, 7]) {
      const context = makeContext();
      lintGate(
        gate({ id: 'gate-one', phase, check: { type: 'file-exists', path: 'a' } }),
        0,
        context
      );
      expect(context.findings.map((f) => f.code)).toEqual(['GATE_PHASE_UNKNOWN']);
      expect(context.findings[0]?.message).toContain(String(phase));
      expect(context.seenGateIds.has('gate-one')).toBe(true);
    }
  });

  it('when a gate check is null, non-object, missing a type or has an unknown type, should report INVALID_CHECK_TYPE', () => {
    // given: four unusable check shapes
    // when: each gate is linted
    // then: each emits INVALID_CHECK_TYPE and no shape-specific error
    const checks: unknown[] = [null, 'file-exists', {}, { type: 'shell' }];
    for (const check of checks) {
      const context = makeContext();
      lintGate(gate({ id: 'gate-one', phase: 'build', check }), 0, context);
      expect(context.findings.map((f) => f.code)).toEqual(['INVALID_CHECK_TYPE']);
      expect(context.findings[0]?.message).toContain('file-exists | grep | command');
    }
  });

  it('when a file-exists check has a missing or empty path, should report CHECK_MISSING_FIELD', () => {
    // given: file-exists checks with an absent path, an empty path and a numeric path
    // when: each gate is linted
    // then: each emits CHECK_MISSING_FIELD naming the path field
    for (const path of [undefined, '', 5]) {
      const context = makeContext();
      lintGate(
        gate({ id: 'gate-one', phase: 'build', check: { type: 'file-exists', path } }),
        0,
        context
      );
      expect(context.findings.map((f) => f.code)).toEqual(['CHECK_MISSING_FIELD']);
      expect(context.findings[0]?.message).toContain('non-empty "path"');
    }
  });

  it('when a grep check lacks file or pattern, should report CHECK_MISSING_FIELD', () => {
    // given: grep checks with missing file, empty file, missing pattern and empty pattern
    // when: each gate is linted
    // then: each emits CHECK_MISSING_FIELD naming both required fields
    const checks = [
      { type: 'grep', pattern: 'x' },
      { type: 'grep', file: '', pattern: 'x' },
      { type: 'grep', file: 'a.ts' },
      { type: 'grep', file: 'a.ts', pattern: '' }
    ];
    for (const check of checks) {
      const context = makeContext();
      lintGate(gate({ id: 'gate-one', phase: 'build', check }), 0, context);
      expect(context.findings.map((f) => f.code)).toEqual(['CHECK_MISSING_FIELD']);
      expect(context.findings[0]?.message).toContain('non-empty "file" and "pattern"');
    }
  });

  it('when a grep or file-exists check is well formed, should emit no findings', () => {
    // given: a valid grep gate and a valid file-exists gate
    // when: both are linted
    // then: the findings list stays empty
    const context = makeContext();
    lintGate(
      gate({
        id: 'grep-gate',
        phase: 'review',
        check: { type: 'grep', file: 'a.ts', pattern: 'ok' }
      }),
      0,
      context
    );
    lintGate(
      gate({ id: 'file-gate', phase: 'build', check: { type: 'file-exists', path: 'b.ts' } }),
      1,
      context
    );
    expect(context.findings).toEqual([]);
  });

  it('when a command check run value is not a non-empty string array, should report CHECK_MISSING_FIELD', () => {
    // given: command checks with missing run, empty run, non-array run and a numeric element
    // when: each is linted with commands allowed
    // then: each emits only CHECK_MISSING_FIELD
    const runs: unknown[] = [undefined, [], 'npm test', ['npm', 2]];
    for (const run of runs) {
      const context = makeContext({ allowCommands: true });
      lintGate(
        gate({ id: 'cmd-gate', phase: 'build', check: { type: 'command', run } }),
        0,
        context
      );
      expect(context.findings.map((f) => f.code)).toEqual(['CHECK_MISSING_FIELD']);
      expect(context.findings[0]?.message).toContain('non-empty string array "run"');
    }
  });

  it('when a command gate is linted without allowCommands, should report COMMAND_NOT_ALLOWED', () => {
    // given: a valid command gate under the default disallowed context
    // when: lintGate runs
    // then: it reports COMMAND_NOT_ALLOWED and points at --allow-commands
    const context = makeContext();
    lintGate(
      gate({ id: 'cmd-gate', phase: 'build', check: { type: 'command', run: ['npm', 'test'] } }),
      0,
      context
    );
    expect(context.findings).toEqual([
      {
        code: 'COMMAND_NOT_ALLOWED',
        message:
          'Gate "cmd-gate" uses a command check; re-run with --allow-commands to permit command-type gates',
        gateId: 'cmd-gate',
        severity: 'error'
      }
    ]);
  });

  it('when a command gate is invalid and commands are disallowed, should report both findings in order', () => {
    // given: a command gate with an empty run array and allowCommands false
    // when: lintGate runs
    // then: CHECK_MISSING_FIELD is followed by COMMAND_NOT_ALLOWED
    const context = makeContext({ allowCommands: false });
    lintGate(
      gate({ id: 'cmd-gate', phase: 'build', check: { type: 'command', run: [] } }),
      0,
      context
    );
    expect(context.findings.map((f) => f.code)).toEqual([
      'CHECK_MISSING_FIELD',
      'COMMAND_NOT_ALLOWED'
    ]);
  });

  it('when a valid command gate is linted with commands allowed, should emit no findings', () => {
    // given: a well-formed command gate and allowCommands true
    // when: lintGate runs
    // then: the findings list remains empty
    const context = makeContext({ allowCommands: true });
    lintGate(
      gate({ id: 'cmd-gate', phase: 'build', check: { type: 'command', run: ['echo', 'ok'] } }),
      0,
      context
    );
    expect(context.findings).toEqual([]);
  });
});

describe('(render) finding shapes', () => {
  it('when pushError is called with and without a gate id, should append the matching finding shape', () => {
    // given: an empty findings array
    // when: one error is pushed without a gate id and one with a gate id
    // then: the first omits gateId and both carry error severity
    const findings: SopLintFinding[] = [];
    pushError(findings, 'CODE_A', 'message a');
    pushError(findings, 'CODE_B', 'message b', 'gate-2');
    expect(findings).toEqual([
      { code: 'CODE_A', message: 'message a', severity: 'error' },
      { code: 'CODE_B', message: 'message b', gateId: 'gate-2', severity: 'error' }
    ]);
    expect('gateId' in (findings[0] ?? {})).toBe(false);
  });

  it('when a phase error names an unknown phase, should render the phase via String()', () => {
    // given: a gate bound to a numeric phase
    // when: it is linted
    // then: the finding message quotes the stringified phase
    const context = makeContext();
    lintGate(
      gate({ id: 'phase-gate', phase: 9, check: { type: 'file-exists', path: 'a' } }),
      0,
      context
    );
    expect(context.findings[0]?.message).toBe('Gate "phase-gate" binds to unknown phase "9"');
  });
});

describe('(a11y) plain-language lint messages', () => {
  it('when a gate id is invalid, should tell the person the expected lowercase kebab format', () => {
    // given: a gate with an upper-case id
    // when: it is linted
    // then: the message names the gate label and the expected format
    const context = makeContext();
    lintGate(
      gate({ id: 'Build', phase: 'build', check: { type: 'file-exists', path: 'a' } }),
      0,
      context
    );
    expect(context.findings[0]?.message).toBe(
      'Gate Build has an invalid id (expected lowercase kebab)'
    );
  });

  it('when a gate id is duplicated, should quote the duplicate id in the message', () => {
    // given: a seen set that already holds the gate id
    // when: the same id appears again
    // then: the message quotes it so the author can find it
    const context = makeContext({ seenGateIds: new Set(['dup-gate']) });
    lintGate(
      gate({ id: 'dup-gate', phase: 'build', check: { type: 'file-exists', path: 'a' } }),
      0,
      context
    );
    expect(context.findings[0]?.message).toBe('Duplicate gate id "dup-gate"');
  });

  it('when a check type is unknown, should list the three allowed check types', () => {
    // given: a gate with an unknown check type
    // when: it is linted
    // then: the message names the gate and every permitted type
    const context = makeContext();
    lintGate(gate({ id: 'bad-check', phase: 'build', check: { type: 'nope' } }), 0, context);
    expect(context.findings[0]?.message).toBe(
      'Gate "bad-check" has an invalid or missing check type (expected file-exists | grep | command)'
    );
  });
});
