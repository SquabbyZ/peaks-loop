// tests/unit/services/qa/qa-report-accounting-parse-branches.test.ts
//
// Remaining branch families for the pure QA-report parsers: empty status
// values, block-ending headings, duplicate evidence, tilde fences, fenced
// accounting content and residual-risk fences.
//
// Dimensions covered: render, behavior, a11y.
// Omitted: integration — pure string parsing with no filesystem or process IO.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  hasResidualRisksSection,
  parseAccountingBlock,
  parseTestCases
} from '../../../../src/services/qa/qa-report-accounting-parse.js';

declareDimensions(
  'tests/unit/services/qa/qa-report-accounting-parse-branches.test.ts',
  ['render', 'behavior', 'a11y'],
  [{ dim: 'integration', reason: 'pure string parsing with no filesystem or process IO' }]
);

describe('Scenario: behavior — test-case status and evidence edge cases', () => {
  it('when a status line is present but empty, should report missing-status', () => {
    // given: a case whose status bullet has no value
    // when: parseTestCases scans the block
    // then: the case status stays null and missing-status names the case
    const parsed = parseTestCases('## Test Case: TC-01 demo\n- **Status:**\n- **Evidence:** e\n');
    expect(parsed.cases).toEqual([{ id: 'TC-01', status: null, evidence: 'e' }]);
    expect(parsed.gateFailures).toEqual(['missing-status:TC-01']);
  });

  it('when statuses carry trailing periods, should strip them and parse the value', () => {
    // given: a status with an ASCII period and one with a Chinese period
    // when: parseTestCases runs
    // then: both normalize to the canonical status
    const parsed = parseTestCases(
      '## Test Case: TC-01 a\n- status: pass.\n' + '## Test Case: TC-02 b\n- status: BLOCKED。\n'
    );
    expect(parsed.cases.map((item) => item.status)).toEqual(['pass', 'blocked']);
    expect(parsed.gateFailures).toEqual([]);
  });

  it('when an invalid status contains a delete control character, should sanitize it', () => {
    // given: an invalid status shaped like a long value containing DEL
    // when: parseTestCases builds the invalid-status failure
    // then: DEL is replaced by a space and the echo stays bounded
    const parsed = parseTestCases(
      `## Test Case: TC-01\n- status: ${'a'.repeat(70)}\u007f${'b'.repeat(40)}\n`
    );
    const failure = parsed.gateFailures.find((item) => item.startsWith('invalid-status:'));
    expect(failure).toBeDefined();
    expect(failure?.includes('\u007f')).toBe(false);
    expect(failure?.endsWith('...')).toBe(true);
  });

  it('when a case has two evidence lines, should keep the first evidence only', () => {
    // given: a case with two evidence bullets
    // when: parseTestCases runs
    // then: the first non-empty evidence wins and the second is ignored
    const parsed = parseTestCases(
      '## Test Case: TC-01\n- status: pass\n- evidence: first.log:1\n- evidence: second.log:2\n'
    );
    expect(parsed.cases[0]?.evidence).toBe('first.log:1');
  });

  it('when another level-two heading follows a case, should flush the case at the heading', () => {
    // given: a passing case followed by a non-case heading and prose
    // when: parseTestCases runs
    // then: the case is closed at the heading and the prose is ignored
    const parsed = parseTestCases(
      '## Test Case: TC-01\n- status: pass\n- evidence: e\n## Notes\n- status: fail\n'
    );
    expect(parsed.cases).toEqual([{ id: 'TC-01', status: 'pass', evidence: 'e' }]);
    expect(parsed.gateFailures).toEqual([]);
  });

  it('when headings sit inside a tilde fence, should ignore them', () => {
    // given: a real case followed by a tilde-fenced fake case
    // when: parseTestCases runs
    // then: only the real case is parsed
    const parsed = parseTestCases(
      '## Test Case: TC-01\n- status: pass\n- evidence: e\n~~~md\n## Test Case: TC-99\n~~~\n'
    );
    expect(parsed.cases.map((item) => item.id)).toEqual(['TC-01']);
  });
});

describe('Scenario: render — parsed structures carry the documented fields', () => {
  it('when accounting lines are fenced, should ignore the fenced block contents', () => {
    // given: an accounting block where a fenced fake pass line sits after total
    // when: parseAccountingBlock runs
    // then: the fake line is masked and every declared count is still read
    const markdown = [
      '## QA accounting',
      '- total: 1',
      '```',
      '- pass: 9',
      '```',
      '- pass: 1',
      '- fail: 0',
      '- blocked: 0',
      '- skipped: 0',
      '- pending: 0'
    ].join('\n');
    const parsed = parseAccountingBlock(markdown);
    expect(parsed.declared).toEqual({
      total: 1,
      pass: 1,
      fail: 0,
      blocked: 0,
      skipped: 0,
      pending: 0
    });
    expect(parsed.gateFailures).toEqual([]);
  });

  it('when the accounting heading is inside a fence, should report accounting-missing', () => {
    // given: a fenced fake accounting block and no real one
    // when: parseAccountingBlock runs
    // then: the masked heading is invisible and accounting-missing is returned
    const parsed = parseAccountingBlock('```\n## QA accounting\n- total: 3\n```\n');
    expect(parsed.gateFailures).toEqual(['accounting-missing']);
  });
});

describe('Scenario: a11y — residual-risk fences and missing-section diagnostics', () => {
  it('when no residual heading exists, should return false', () => {
    // given: a report with only a test-execution section
    // when: hasResidualRisksSection runs
    // then: the missing heading is reported as no section
    expect(hasResidualRisksSection('# Report\n## Test execution\nok\n')).toBe(false);
  });

  it('when a residual heading is inside a fence, should ignore it', () => {
    // given: a fenced fake residual heading with content
    // when: hasResidualRisksSection runs
    // then: the fenced heading is not treated as the section start
    const markdown = '```\n## Residual risks\n- fake\n```\n# Report\nok\n';
    expect(hasResidualRisksSection(markdown)).toBe(false);
  });

  it('when a fenced fake heading precedes a real residual section, should find the real one', () => {
    // given: a fenced heading, then a real residual heading with a risk bullet
    // when: hasResidualRisksSection runs
    // then: the real section is recognized as non-empty
    const markdown = '```\ncode\n```\n## Residual risks\n- real risk\n';
    expect(hasResidualRisksSection(markdown)).toBe(true);
  });

  it('when a residual section holds only empty fenced lines, should return false', () => {
    // given: a residual section whose fence body is empty and then another heading
    // when: hasResidualRisksSection runs
    // then: the blank in-fence line does not count as content
    const markdown = '## Residual risks\n```\n\n```\n## Next\nx\n';
    expect(hasResidualRisksSection(markdown)).toBe(false);
  });

  it('when a residual section has non-empty content inside a fence, should return true', () => {
    // given: a residual section with a code block containing a non-empty line
    // when: hasResidualRisksSection runs
    // then: non-blank fenced content marks the section non-empty
    const markdown = '## Residual risks\n```\n- flaky retry\r\n```\n';
    expect(hasResidualRisksSection(markdown)).toBe(true);
  });
});
