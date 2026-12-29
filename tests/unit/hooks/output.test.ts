/**
 * Output-helper behaviour for the post-edit feedback path.
 *
 * `emitPostEditFeedback` is the PostToolUse feedback helper: stderr only, exit
 * code 2, nothing on stdout. It must NOT reuse `emitBlock`, whose stdout
 * carries a PreToolUse-shaped deny envelope.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo } from '../_setup/io.js';
import {
  emitHint,
  emitPostEditFeedback,
  HOOK_BLOCK_EXIT_CODE
} from '../../../src/services/hooks/output.js';

declareDimensions('tests/unit/hooks/output.test.ts', ['render', 'behavior', 'integration', 'a11y']);

afterEach(() => {
  process.exitCode = 0;
});

describe('render — emitPostEditFeedback output streams', () => {
  it('when a report is emitted, should write it to stderr only and nothing to stdout', () => {
    // given: a captured io pair
    // when: the helper emits a report
    // then: stdout stays empty and stderr carries the prefixed report
    const { io, captured } = makeCapturedIo();
    const result = emitPostEditFeedback(io, 'src/a.ts: 1 lint error(s)\n  1:1 rule-x bad');
    expect(captured.stdout).toEqual([]);
    expect(captured.stderr).toEqual(['peaks: src/a.ts: 1 lint error(s)\n  1:1 rule-x bad\n']);
    expect(result.reason).toBe('src/a.ts: 1 lint error(s)\n  1:1 rule-x bad');
    expect(result.stderr).toBe(captured.stderr[0]);
  });

  it('when an empty reason is emitted, should fall back to a default reason', () => {
    // given: a captured io pair
    // when: the helper emits an empty reason
    // then: a non-empty default is written to stderr and nothing to stdout
    const { io, captured } = makeCapturedIo();
    emitPostEditFeedback(io, '');
    expect(captured.stdout).toEqual([]);
    expect(captured.stderr.length).toBe(1);
    expect(captured.stderr[0]).toMatch(/^peaks: .+\n$/);
  });
});

describe('behavior — exit code and hint sibling', () => {
  it('when a report is emitted, should set exit code 2', () => {
    // given: a fresh process exit code
    // when: the helper emits a report
    // then: exit code is the hook block code (2)
    process.exitCode = 0;
    const { io } = makeCapturedIo();
    emitPostEditFeedback(io, 'lint error');
    expect(process.exitCode).toBe(HOOK_BLOCK_EXIT_CODE);
    expect(process.exitCode).toBe(2);
  });

  it('when emitHint runs beside it, should not change the exit code', () => {
    // given: a captured io pair
    // when: a hint is emitted
    // then: stderr only and exit code untouched
    process.exitCode = 0;
    const { io, captured } = makeCapturedIo();
    emitHint(io, 'diagnostic');
    expect(captured.stderr).toEqual(['diagnostic\n']);
    expect(process.exitCode).toBe(0);
  });
});

describe('integration — helper does not call emitBlock', () => {
  it('when the report is emitted, should carry no PreToolUse deny JSON', () => {
    // given: a captured io pair
    // when: the helper emits a report
    // then: no hookSpecificOutput / permissionDecision JSON appears anywhere
    const { io, captured } = makeCapturedIo();
    emitPostEditFeedback(io, 'lint error');
    const all = [...captured.stdout, ...captured.stderr].join('');
    expect(all).not.toContain('hookSpecificOutput');
    expect(all).not.toContain('permissionDecision');
  });
});

describe('a11y — human-visible message', () => {
  it('when the report is read by a model, should keep the message readable verbatim', () => {
    // given: a multi-line report
    // when: it is emitted
    // then: the reason is preserved verbatim after the prefix
    const { io, captured } = makeCapturedIo();
    emitPostEditFeedback(io, 'src/a.ts: 2 lint error(s)\n  3:5 no-unused-vars unused');
    expect(captured.stderr[0]).toBe(
      'peaks: src/a.ts: 2 lint error(s)\n  3:5 no-unused-vars unused\n'
    );
  });
});
