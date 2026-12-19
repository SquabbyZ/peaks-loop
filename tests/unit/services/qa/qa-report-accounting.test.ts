// tests/unit/services/qa/qa-report-accounting.test.ts
//
// Deterministic QA report accounting: parse test-case blocks, parse the
// report accounting block, recompute counts, reconcile and emit the four-state
// conclusion. Dimensions covered: render, behavior, integration;
// a11y omitted — pure service over files, no user-facing output of its own.

import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  auditQaReport,
  evaluateQaReport,
  hasResidualRisksSection,
  parseAccountingBlock,
  parseTestCases,
  qaReportAuditPath
} from '../../../../src/services/qa/qa-report-accounting.js';

declareDimensions(
  'tests/unit/services/qa/qa-report-accounting.test.ts',
  ['render', 'behavior', 'integration'],
  [{ dim: 'a11y', reason: 'pure parsing service; human-facing exit codes live in the CLI test' }]
);

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function tc(id: string, status: string, evidence = 'log.txt:12'): string {
  return `## Test Case: ${id} demo case\n- **Category:** unit\n- **Status:** ${status}\n- **Evidence:** ${evidence}\n\n`;
}

function report(accounting: string, extra = ''): string {
  return `# Report\n\n## QA accounting\n${accounting}\n\n## Test execution\nok\n${extra}`;
}

function accounting(pass: number, total = pass): string {
  return [
    `- total: ${total}`,
    `- pass: ${pass}`,
    '- fail: 0',
    '- blocked: 0',
    '- skipped: 0',
    '- pending: 0'
  ].join('\n');
}

function evaluate(cases: string, reportText: string) {
  return evaluateQaReport({
    rid: 'r1',
    testCasesText: cases,
    testReportText: reportText,
    testCasesPath: '.peaks/_runtime/s/qa/test-cases/r1.md',
    testReportPath: '.peaks/_runtime/s/qa/test-reports/r1.md'
  });
}

describe('(render) parsed structures and result shape', () => {
  it('when valid markdown is supplied, should expose the full result fields', () => {
    // given: two passing cases and a matching accounting block
    // when: the pure evaluator runs
    // then: every documented result field is present with typed values
    const result = evaluate(tc('TC-01', 'pass') + tc('TC-02', 'pass'), report(accounting(2)));
    expect(Object.keys(result).sort()).toEqual(
      [
        'conclusion',
        'declared',
        'evidence',
        'gateFailures',
        'mismatches',
        'recomputed',
        'rid'
      ].sort()
    );
    expect(result.recomputed).toEqual({
      total: 2,
      pass: 2,
      fail: 0,
      blocked: 0,
      skipped: 0,
      pending: 0
    });
    expect(result.declared).toEqual({
      total: 2,
      pass: 2,
      fail: 0,
      blocked: 0,
      skipped: 0,
      pending: 0
    });
    expect(result.evidence).toEqual({
      testCasesPath: '.peaks/_runtime/s/qa/test-cases/r1.md',
      testReportPath: '.peaks/_runtime/s/qa/test-reports/r1.md',
      testCasesRead: true,
      testReportRead: true,
      residualRisksRecorded: false
    });
  });

  it('when status lines vary in case and spacing, should still parse them', () => {
    // given: test-case blocks with upper-case and bold-free status markers
    // when: the test-case parser runs
    // then: both statuses normalize to the canonical lower-case value
    const parsed = parseTestCases(
      '## test case: tc-01 demo\n- status: PASS\n- evidence: e\n\n' +
        '## Test Case: TC-02\n- **Status:**  Skipped  \n- **Evidence:** e2\n'
    );
    expect(parsed.cases.map((c) => c.status)).toEqual(['pass', 'skipped']);
    expect(parsed.gateFailures).toEqual([]);
  });
});

describe('(behavior) parsing rules', () => {
  it('when a case has no status, should record a missing-status failure', () => {
    // given: a test-case block without a Status line
    // when: the parser runs
    // then: a missing-status gate failure names the case id
    const parsed = parseTestCases('## Test Case: TC-01 demo\n- **Evidence:** e\n');
    expect(parsed.cases[0]?.status).toBeNull();
    expect(parsed.gateFailures).toContain('missing-status:TC-01');
  });

  it('when a case has an invalid status, should record an invalid-status failure', () => {
    // given: a test-case block with an unknown status value
    // when: the parser runs
    // then: an invalid-status failure carries the case id and raw value
    const parsed = parseTestCases(tc('TC-03', 'maybe'));
    expect(parsed.cases[0]?.status).toBeNull();
    expect(parsed.gateFailures).toContain('invalid-status:TC-03:maybe');
  });

  it('when the accounting block is missing, should report accounting-missing', () => {
    // given: a report with no QA accounting heading
    // when: the accounting parser runs
    // then: the single failure is accounting-missing and every count is null
    const parsed = parseAccountingBlock('# Report\n\n## Summary\npass\n');
    expect(parsed.gateFailures).toEqual(['accounting-missing']);
    expect(parsed.declared.total).toBeNull();
  });

  it('when accounting lines are missing, duplicated or non-numeric, should flag each', () => {
    // given: a block with a duplicate pass line, a bad total and a missing key
    // when: the accounting parser runs
    // then: each defect is reported and the bad keys stay null
    const parsed = parseAccountingBlock(
      '## QA accounting\n- total: lots\n- pass: 2\n- pass: 3\n- fail: 0\n- blocked: 0\n- skipped: 0\n'
    );
    expect(parsed.gateFailures).toContain('accounting-number-invalid:total:lots');
    expect(parsed.gateFailures).toContain('accounting-line-duplicate:pass');
    expect(parsed.gateFailures).toContain('accounting-line-missing:pending');
    expect(parsed.declared.total).toBeNull();
    expect(parsed.declared.pass).toBeNull();
  });

  it('when residual risks has content, should detect it; empty section should not count', () => {
    // given: one report with a non-empty residual section and one with an empty section
    // when: the residual-risk detector runs on both
    // then: only the non-empty section is recorded
    expect(hasResidualRisksSection('# R\n## Residual risks\n- flaky retry\n')).toBe(true);
    expect(hasResidualRisksSection('# R\n## Residual risks\n\n## Next\nx\n')).toBe(false);
  });
});

describe('(behavior) the four conclusions and their guards', () => {
  it('when every case passes with evidence and counts match, should conclude go', () => {
    // given: two passing cases with evidence and a matching accounting block
    // when: the evaluator runs
    // then: the conclusion is go with no mismatches or gate failures
    const result = evaluate(tc('TC-01', 'pass') + tc('TC-02', 'pass'), report(accounting(2)));
    expect(result.conclusion).toBe('go');
    expect(result.mismatches).toEqual([]);
    expect(result.gateFailures).toEqual([]);
  });

  it('when counts match but one case is skipped, should conclude go-with-risk', () => {
    // given: one pass, one skipped and matching declared counts
    // when: the evaluator runs
    // then: skipped is not counted as pass and the conclusion is go-with-risk
    const text = report(
      '- total: 2\n- pass: 1\n- fail: 0\n- blocked: 0\n- skipped: 1\n- pending: 0'
    );
    const result = evaluate(tc('TC-01', 'pass') + tc('TC-02', 'skipped'), text);
    expect(result.recomputed.pass).toBe(1);
    expect(result.recomputed.skipped).toBe(1);
    expect(result.conclusion).toBe('go-with-risk');
  });

  it('when all cases pass but residual risks are recorded, should conclude go-with-risk', () => {
    // given: all passing cases and a non-empty Residual risks section
    // when: the evaluator runs
    // then: the recorded residual risk yields go-with-risk
    const text = report(accounting(1), '\n## Residual risks\n- network test is manual\n');
    const result = evaluate(tc('TC-01', 'pass'), text);
    expect(result.evidence.residualRisksRecorded).toBe(true);
    expect(result.conclusion).toBe('go-with-risk');
  });

  it('when a case fails or is blocked, should conclude no-go', () => {
    // given: a failing case with matching declared counts
    // when: the evaluator runs
    // then: the conclusion is no-go
    const failText = report(
      '- total: 1\n- pass: 0\n- fail: 1\n- blocked: 0\n- skipped: 0\n- pending: 0'
    );
    expect(evaluate(tc('TC-01', 'fail'), failText).conclusion).toBe('no-go');
    const blockedText =
      '- total: 1\n- pass: 0\n- fail: 0\n- blocked: 1\n- skipped: 0\n- pending: 0';
    expect(evaluate(tc('TC-01', 'blocked'), report(blockedText)).conclusion).toBe('no-go');
  });

  it('when a declared count differs from the recomputed count, should record a mismatch and no-go', () => {
    // given: one passing case but the report claims two passes
    // when: the evaluator runs
    // then: a pass mismatch is recorded and the conclusion is no-go
    const result = evaluate(
      tc('TC-01', 'pass'),
      report('- total: 2\n- pass: 2\n- fail: 0\n- blocked: 0\n- skipped: 0\n- pending: 0')
    );
    expect(result.mismatches).toEqual([
      { key: 'total', declared: 2, recomputed: 1 },
      { key: 'pass', declared: 2, recomputed: 1 }
    ]);
    expect(result.conclusion).toBe('no-go');
  });

  it('when the accounting block is missing, should conclude pending', () => {
    // given: a passing test-case file and a report without accounting
    // when: the evaluator runs
    // then: the conclusion is pending, never go
    const result = evaluate(tc('TC-01', 'pass'), '# Report\n\n## Summary\nok\n');
    expect(result.gateFailures).toContain('accounting-missing');
    expect(result.conclusion).toBe('pending');
  });

  it('when a pass lacks evidence, should conclude pending', () => {
    // given: a passing case with an empty Evidence field
    // when: the evaluator runs
    // then: a pass-without-evidence gate failure yields pending
    const result = evaluate(tc('TC-01', 'pass', ''), report(accounting(1)));
    expect(result.gateFailures).toContain('pass-without-evidence:TC-01');
    expect(result.conclusion).toBe('pending');
  });

  it('when a case is pending or has missing/invalid status, should conclude pending', () => {
    // given: a pending case, a statusless case and an invalid-status case
    // when: the evaluator runs on each
    // then: all three conclude pending
    expect(
      evaluate(
        tc('TC-01', 'pending'),
        report('- total: 1\n- pass: 0\n- fail: 0\n- blocked: 0\n- skipped: 0\n- pending: 1')
      ).conclusion
    ).toBe('pending');
    expect(
      evaluate('## Test Case: TC-01\n- **Evidence:** e\n', report(accounting(0, 1))).conclusion
    ).toBe('pending');
    expect(evaluate(tc('TC-01', 'bogus'), report(accounting(0, 1))).conclusion).toBe('pending');
  });

  it('when an input file is unreadable, should conclude pending', () => {
    // given: null bodies standing for unreadable files
    // when: the evaluator runs
    // then: unreadable failures are recorded and the conclusion is pending
    const result = evaluateQaReport({
      rid: 'r1',
      testCasesText: null,
      testReportText: null,
      testCasesPath: 'a.md',
      testReportPath: 'b.md'
    });
    expect(result.gateFailures).toContain('test-cases-unreadable');
    expect(result.gateFailures).toContain('test-report-unreadable');
    expect(result.conclusion).toBe('pending');
  });

  it('when a fail coexists with missing evidence, should prefer no-go', () => {
    // given: a failing case, a passing case without evidence and no accounting block
    // when: the evaluator runs
    // then: the no-go rule wins over pending
    const result = evaluate(tc('TC-01', 'fail') + tc('TC-02', 'pass', ''), '# Report\n');
    expect(result.conclusion).toBe('no-go');
  });

  it('when there are zero test cases, should conclude pending', () => {
    // given: an empty test-cases file and a zeroed matching accounting block
    // when: the evaluator runs
    // then: no-test-cases makes the conclusion pending
    const result = evaluate('# QA Test Cases\nno blocks\n', report(accounting(0, 0)));
    expect(result.gateFailures).toContain('no-test-cases');
    expect(result.conclusion).toBe('pending');
  });
});

describe('(behavior) hardening guards', () => {
  it('when a block has duplicate Status lines, should flag duplicate-status and stay pending', () => {
    // given: a block that declares pass and then fail
    // when: the evaluator runs with matching declared counts
    // then: duplicate-status is reported and the conclusion is pending, not go
    const cases =
      '## Test Case: TC-01 demo\n- **Status:** pass\n- **Status:** fail\n- **Evidence:** e\n';
    const result = evaluate(cases, report(accounting(1)));
    expect(result.gateFailures).toContain('duplicate-status:TC-01');
    expect(result.conclusion).toBe('pending');
  });

  it('when invalid status or accounting values are huge with control chars, should sanitize echoes', () => {
    // given: an oversized noisy status value and an oversized noisy accounting number
    // when: each parser runs
    // then: echoed failures are truncated and contain no control characters
    const noisy = `${'x'.repeat(200)}\u0001\u0007`;
    const parsedCases = parseTestCases(
      `## Test Case: TC-01 demo\n- **Status:** ${noisy}\n- **Evidence:** e\n`
    );
    const statusFailure =
      parsedCases.gateFailures.find((item) => item.startsWith('invalid-status:TC-01:')) ?? '';
    expect(statusFailure).toContain('...');
    expect(statusFailure.length).toBeLessThanOrEqual(120);
    expect(statusFailure.includes('\u0007')).toBe(false);
    const parsedAccounting = parseAccountingBlock(
      `## QA accounting\n- total: ${'9'.repeat(200)}\u0001\n- pass: 0\n- fail: 0\n- blocked: 0\n- skipped: 0\n- pending: 0\n`
    );
    const accountingFailure =
      parsedAccounting.gateFailures.find((item) =>
        item.startsWith('accounting-number-invalid:total:')
      ) ?? '';
    expect(accountingFailure).toContain('...');
    expect(accountingFailure.length).toBeLessThanOrEqual(130);
    expect(accountingFailure.includes('\u0001')).toBe(false);
  });

  it('when two malformed headings are adjacent, should assign distinct placeholder ids', () => {
    // given: two adjacent Test Case headings without a TC id
    // when: the parser runs
    // then: each block gets a unique placeholder id and its own failure
    const parsed = parseTestCases(
      '## Test Case:\n- Status: pass\n- Evidence: e\n## Test Case:\n- Status: pass\n- Evidence: e\n'
    );
    expect(parsed.cases.map((item) => item.id)).toEqual(['TC-?1', 'TC-?2']);
    expect(parsed.gateFailures).toContain('missing-case-id:TC-?1');
    expect(parsed.gateFailures).toContain('missing-case-id:TC-?2');
  });

  it('when headings or fields sit inside fenced code blocks, should skip them', () => {
    // given: a real passing case followed by a fenced fake failing case
    // when: the parser and evaluator run
    // then: only the real case counts and the conclusion is go
    const cases =
      '## Test Case: TC-01 demo\n- **Status:** pass\n- **Evidence:** e\n\n```md\n## Test Case: TC-99 fake\n- **Status:** fail\n```\n';
    const parsed = parseTestCases(cases);
    expect(parsed.cases).toHaveLength(1);
    expect(parsed.cases[0]?.status).toBe('pass');
    expect(parsed.gateFailures).toEqual([]);
    expect(evaluate(cases, report(accounting(1))).conclusion).toBe('go');
  });

  it('when accounting headings are fenced or duplicated outside fences, should ignore or flag them', () => {
    // given: one report with a fenced fake block and one with two real blocks
    // when: each parser/evaluator runs
    // then: the fenced block is ignored and the duplicate heading yields pending
    const fenced = `${report(accounting(1))}\n\`\`\`\n## QA accounting\n- total: 9\n\`\`\`\n`;
    const fencedParsed = parseAccountingBlock(fenced);
    expect(fencedParsed.declared.total).toBe(1);
    expect(fencedParsed.gateFailures).toEqual([]);
    const duplicate = `# R\n## QA accounting\n${accounting(1)}\n## QA accounting\n${accounting(1)}\n`;
    const result = evaluate(tc('TC-01', 'pass'), duplicate);
    expect(result.gateFailures).toContain('accounting-heading-duplicate');
    expect(result.conclusion).toBe('pending');
  });
});

describe('(integration) reading from the session runtime', () => {
  it('when files exist under the session runtime, should read and audit them', () => {
    // given: a temp project with test-cases and test-reports files for one rid
    // when: auditQaReport runs for that rid
    // then: it reads both files and returns go with evidence paths set
    const root = mkdtempSync(join(tmpdir(), 'peaks-qa-account-'));
    roots.push(root);
    const base = join(root, '.peaks', '_runtime', 'sid-1', 'qa');
    mkdirSync(join(base, 'test-cases'), { recursive: true });
    mkdirSync(join(base, 'test-reports'), { recursive: true });
    writeFileSync(join(base, 'test-cases', 'rid-1.md'), tc('TC-01', 'pass'), 'utf8');
    writeFileSync(join(base, 'test-reports', 'rid-1.md'), report(accounting(1)), 'utf8');

    const result = auditQaReport({ projectRoot: root, sessionId: 'sid-1', rid: 'rid-1' });
    expect(result.conclusion).toBe('go');
    expect(result.evidence.testCasesRead).toBe(true);
    expect(result.evidence.testReportRead).toBe(true);
    expect(result.evidence.testCasesPath).toBe('.peaks/_runtime/sid-1/qa/test-cases/rid-1.md');
  });

  it('when the files are absent, should conclude pending without throwing', () => {
    // given: a temp project with no session runtime files
    // when: auditQaReport runs
    // then: both read flags are false and the conclusion is pending
    const root = mkdtempSync(join(tmpdir(), 'peaks-qa-account-'));
    roots.push(root);
    const result = auditQaReport({ projectRoot: root, sessionId: 'sid-2', rid: 'missing' });
    expect(result.evidence.testCasesRead).toBe(false);
    expect(result.evidence.testReportRead).toBe(false);
    expect(result.conclusion).toBe('pending');
  });

  it('when session id or rid attempts path traversal, should throw', () => {
    // given: a temp project and unsafe session-id / rid values
    // when: auditQaReport runs with each value
    // then: it throws an invalid-path error instead of reading outside
    const root = mkdtempSync(join(tmpdir(), 'peaks-qa-account-'));
    roots.push(root);
    expect(() => auditQaReport({ projectRoot: root, sessionId: '../x', rid: 'r' })).toThrow(
      'Invalid session id'
    );
    expect(() => auditQaReport({ projectRoot: root, sessionId: 's', rid: 'a/b' })).toThrow(
      'Invalid rid'
    );
  });

  it('when the qa directory links outside the project, should refuse reads without reading outside', () => {
    // given: an outside directory holding a passing case/report pair linked as the session qa dir
    // when: auditQaReport runs
    // then: both reads are refused with path-escape failures and the conclusion is pending
    const root = mkdtempSync(join(tmpdir(), 'peaks-qa-account-'));
    const outside = mkdtempSync(join(tmpdir(), 'peaks-qa-outside-'));
    roots.push(root, outside);
    mkdirSync(join(outside, 'test-cases'), { recursive: true });
    mkdirSync(join(outside, 'test-reports'), { recursive: true });
    writeFileSync(join(outside, 'test-cases', 'rid-1.md'), tc('TC-01', 'pass'), 'utf8');
    writeFileSync(join(outside, 'test-reports', 'rid-1.md'), report(accounting(1)), 'utf8');
    mkdirSync(join(root, '.peaks', '_runtime', 'sid-link'), { recursive: true });
    const linkType = process.platform === 'win32' ? 'junction' : 'dir';
    symlinkSync(outside, join(root, '.peaks', '_runtime', 'sid-link', 'qa'), linkType);

    const result = auditQaReport({ projectRoot: root, sessionId: 'sid-link', rid: 'rid-1' });
    expect(result.conclusion).toBe('pending');
    expect(result.evidence.testCasesRead).toBe(false);
    expect(result.gateFailures).toContain('test-cases-path-escape');
    expect(result.gateFailures).toContain('test-report-path-escape');
  });

  it('when qaReportAuditPath receives unsafe segments or a linked qa dir, should throw', () => {
    // given: a temp project whose session qa directory is linked outside
    // when: qaReportAuditPath is called with unsafe segments and with a safe rid
    // then: each call throws instead of returning a path
    const root = mkdtempSync(join(tmpdir(), 'peaks-qa-account-'));
    const outside = mkdtempSync(join(tmpdir(), 'peaks-qa-outside-'));
    roots.push(root, outside);
    mkdirSync(join(root, '.peaks', '_runtime', 'sid-link'), { recursive: true });
    const linkType = process.platform === 'win32' ? 'junction' : 'dir';
    symlinkSync(outside, join(root, '.peaks', '_runtime', 'sid-link', 'qa'), linkType);

    expect(() => qaReportAuditPath(root, 'a/b', 'rid-1')).toThrow('Invalid session id');
    expect(() => qaReportAuditPath(root, 'sid', '../x')).toThrow('Invalid rid');
    expect(() => qaReportAuditPath(root, 'sid-link', 'rid-1')).toThrow(
      'escapes the session qa directory'
    );
  });
});
