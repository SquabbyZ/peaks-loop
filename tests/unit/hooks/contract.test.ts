/**
 * Cross-platform contract for the hook output helpers and the post-edit
 * command's emission discipline: LF only, no stdout on the post-edit path, the
 * only non-zero exit is 2 through `emitPostEditFeedback`, and no direct
 * stdout/stderr writes in the hook command or service.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo } from '../_setup/io.js';
import { emitPostEditFeedback, HOOK_BLOCK_EXIT_CODE } from '../../../src/services/hooks/output.js';

declareDimensions('tests/unit/hooks/contract.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const REPO_ROOT = join(__dirname, '..', '..', '..');

const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform');

function withPlatform<T>(value: NodeJS.Platform, fn: () => T): T {
  Object.defineProperty(process, 'platform', { value, configurable: true });
  try {
    return fn();
  } finally {
    if (originalPlatform !== undefined) {
      Object.defineProperty(process, 'platform', originalPlatform);
    }
  }
}

afterEach(() => {
  process.exitCode = 0;
});

describe('render — platform-independent bytes', () => {
  it('when emitted on darwin, linux and win32, should produce identical LF bytes', () => {
    // given: the same report
    const reason = 'src/a.ts: 1 lint error(s)\n  1:1 rule-x bad';
    // when: emitted on each platform
    const outputs = (['darwin', 'linux', 'win32'] as NodeJS.Platform[]).map((platform) =>
      withPlatform(platform, () => {
        process.exitCode = 0;
        const { io, captured } = makeCapturedIo();
        emitPostEditFeedback(io, reason);
        return { stdout: captured.stdout, stderr: captured.stderr.join('') };
      })
    );
    // then: all three are identical, stdout-empty, LF-only
    for (const output of outputs) {
      expect(output.stdout).toEqual([]);
      expect(output.stderr).toBe(`peaks: ${reason}\n`);
      expect(output.stderr.endsWith('\n')).toBe(true);
      expect(output.stderr.includes('\r')).toBe(false);
    }
  });
});

describe('behavior — exit-code contract', () => {
  it('when a report is emitted, should be the only non-zero exit code (2)', () => {
    // given: a captured io pair
    process.exitCode = 0;
    const { io } = makeCapturedIo();
    // when: the helper emits a report
    emitPostEditFeedback(io, 'bad');
    // then: exit 2, the pinned block code
    expect(HOOK_BLOCK_EXIT_CODE).toBe(2);
    expect(process.exitCode).toBe(2);
  });
});

describe('integration — emission discipline in hook sources', () => {
  const sources = [
    'src/cli/commands/hooks-post-edit-command.ts',
    'src/services/hooks/post-edit-hook.ts',
    'src/services/hooks/post-edit-report.ts'
  ];

  it('when the post-edit sources are read, should contain no direct stdout/stderr writes', () => {
    // given: the post-edit command and service sources
    for (const rel of sources) {
      const source = readFileSync(join(REPO_ROOT, rel), 'utf8');
      // when: direct write calls are searched
      // then: every emission goes through output.ts helpers
      expect(source, rel).not.toMatch(/process\.stdout\.write|process\.stderr\.write/);
      expect(source, rel).not.toMatch(/\bio\.stdout\b|\bio\.stderr\b/);
    }
  });

  it('when the post-edit sources are read, should set no exit code outside emitPostEditFeedback', () => {
    // given: the post-edit command and service sources
    for (const rel of sources) {
      const source = readFileSync(join(REPO_ROOT, rel), 'utf8');
      // when: exit-code assignments / process.exit calls are searched
      // then: none exist — the helper owns the only non-zero exit
      expect(source, rel).not.toMatch(/process\.exitCode\s*=/);
      expect(source, rel).not.toMatch(/process\.exit\(/);
    }
  });
});

describe('a11y — the model reads the stderr reason', () => {
  it('when the report is emitted, should keep the whole reason after the prefix', () => {
    // given: a report naming file, rule and line
    const { io, captured } = makeCapturedIo();
    const report = 'src/a.ts: 1 lint error(s)\n  2:1 no-console unexpected console';
    // when: it is emitted
    emitPostEditFeedback(io, report);
    // then: the stderr text carries the report verbatim
    expect(captured.stderrText()).toContain(report);
  });
});
