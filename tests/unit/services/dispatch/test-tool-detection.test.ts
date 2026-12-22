// tests/unit/services/dispatch/test-tool-detection.test.ts
//
// Behavior coverage for the dispatch test-tool detection block and the pure
// test-command scope classifier: runner recognition, path-token extraction,
// flag/keyword skipping, and the PEAKS_FULL_TEST opt-in.
//
// Dimensions covered: behavior (classifier decisions), render (block text),
// a11y (decision reasons are human-readable sentences).
// Omitted: integration (pure function, no fs/process/env I/O beyond an
// injected env record).

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  TEST_TOOL_DETECTION_BLOCK,
  classifyTestCommand,
  formatTestToolDetection
} from '../../../../src/services/dispatch/test-tool-detection.js';

declareDimensions(
  'tests/unit/services/dispatch/test-tool-detection.test.ts',
  ['behavior', 'render', 'a11y'],
  [{ dim: 'integration', reason: 'pure module: no filesystem, process or clock I/O' }]
);

describe('render — the static test-tool detection block', () => {
  it('when the block is formatted, should return the canonical constant verbatim', () => {
    // given: the exported block constant
    // when: the formatter is invoked
    // then: the formatter returns the exact same string
    expect(formatTestToolDetection()).toBe(TEST_TOOL_DETECTION_BLOCK);
  });

  it('when the block is read, should carry the detection and scope rules', () => {
    // given: the canonical block text
    // when: its content is inspected
    // then: the mandatory headings, runner warning, scope opt-in and whole-tree tier appear
    expect(TEST_TOOL_DETECTION_BLOCK).toContain('## Test Tool Detection (mandatory)');
    expect(TEST_TOOL_DETECTION_BLOCK).toContain('do NOT invoke `npx <runner>`');
    expect(TEST_TOOL_DETECTION_BLOCK).toContain('## Test Scope (mandatory)');
    expect(TEST_TOOL_DETECTION_BLOCK).toContain('PEAKS_FULL_TEST=1');
    expect(TEST_TOOL_DETECTION_BLOCK).toContain('tests/unit/standards');
    expect(TEST_TOOL_DETECTION_BLOCK).toContain('PB-5');
  });
});

describe('behavior — classification of non-runner and malformed commands', () => {
  it('when the command is not a string, should classify it as unsupported', () => {
    // given: null and undefined passed as the command
    // when: the command is classified
    // then: it is unsupported with the not-a-string reason
    for (const bad of [null, undefined, 42]) {
      const decision = classifyTestCommand(bad as unknown as string, {});
      expect(decision.classification).toBe('unsupported');
      expect(decision.reason).toBe('command is not a string');
      expect(decision.extractedPath).toBeNull();
    }
  });

  it('when the command is not a vitest, jest or mocha invocation, should classify it as unsupported', () => {
    // given: ordinary shell commands that never name a runner
    // when: each is classified
    // then: each is unsupported with the runner-invocation reason
    for (const command of [
      'node scripts/build.js',
      'npm run build',
      'curl https://example.test',
      ''
    ]) {
      const decision = classifyTestCommand(command, {});
      expect(decision.classification).toBe('unsupported');
      expect(decision.reason).toBe('command is not a vitest/jest/mocha runner invocation');
    }
  });

  it('when a runner word appears inside a larger token, should fail to find a runner token', () => {
    // given: a command whose token merely contains "vitest" as a substring
    // when: the command is classified
    // then: no runner token matches and the command is unsupported
    const decision = classifyTestCommand('my-vitest-helper run tests/a.test.ts', {});
    expect(decision.classification).toBe('unsupported');
    expect(decision.reason).toBe('runner token not found in command');
  });
});

describe('behavior — bare runner invocation and the full-test opt-in', () => {
  it('when a bare vitest run has no path and no opt-in, should refuse it', () => {
    // given: `vitest run` with an empty env record
    // when: the command is classified
    // then: it is refused with no extracted path
    const decision = classifyTestCommand('vitest run', {});
    expect(decision.classification).toBe('refused');
    expect(decision.reason).toContain('bare runner invocation');
    expect(decision.extractedPath).toBeNull();
  });

  it('when the opt-in is exactly 1 or true, should classify the bare run as opt-in', () => {
    // given: PEAKS_FULL_TEST set to 1, then true
    // when: each bare command is classified
    // then: both are opt-in
    for (const flag of ['1', 'true']) {
      const decision = classifyTestCommand('./node_modules/.bin/vitest run', {
        PEAKS_FULL_TEST: flag
      });
      expect(decision.classification).toBe('opt-in');
      expect(decision.reason).toBe('bare run command with PEAKS_FULL_TEST=1 opt-in');
      expect(decision.extractedPath).toBeNull();
    }
  });

  it('when the opt-in has any other value, should still refuse the bare run', () => {
    // given: PEAKS_FULL_TEST values that are not 1 or true
    // when: the bare run is classified
    // then: every other value stays refused
    for (const flag of ['0', 'yes', 'TRUE', '']) {
      const decision = classifyTestCommand('jest', { PEAKS_FULL_TEST: flag });
      expect(decision.classification).toBe('refused');
    }
  });

  it('when flags and keywords follow the runner with no path, should refuse the command', () => {
    // given: a runner followed by keywords and flags only
    // when: the command is classified
    // then: no path tokens remain and the bare run is refused
    const decision = classifyTestCommand(
      'vitest coverage run test ci r t u watch c --coverage --reporter=dot',
      {}
    );
    expect(decision.classification).toBe('refused');
    expect(decision.extractedPath).toBeNull();
  });
});

describe('behavior — scoped commands and extracted paths', () => {
  it('when flags and keywords precede a single path, should classify it scoped to that path', () => {
    // given: a vitest run with flags, keywords and one path token
    // when: the command is classified
    // then: the path is extracted and the command is scoped
    const decision = classifyTestCommand(
      'vitest run watch --coverage test tests/unit/services/dispatch/foo.test.ts',
      {}
    );
    expect(decision.classification).toBe('scoped');
    expect(decision.reason).toBe('runner invocation scoped to 1 path token(s)');
    expect(decision.extractedPath).toBe('tests/unit/services/dispatch/foo.test.ts');
  });

  it('when several path tokens follow the runner, should count them and extract the first', () => {
    // given: two test paths after the runner
    // when: the command is classified
    // then: the count is two and the first path is extracted
    const decision = classifyTestCommand('jest tests/a.test.ts tests/b.test.ts', {});
    expect(decision.classification).toBe('scoped');
    expect(decision.reason).toBe('runner invocation scoped to 2 path token(s)');
    expect(decision.extractedPath).toBe('tests/a.test.ts');
  });

  it('when a double-quoted path contains spaces, should preserve it as one token', () => {
    // given: a double-quoted path with a space
    // when: the command is classified
    // then: the quoted token is preserved verbatim as the extracted path
    const decision = classifyTestCommand('vitest run "tests/unit/foo bar.test.ts"', {});
    expect(decision.classification).toBe('scoped');
    expect(decision.extractedPath).toBe('"tests/unit/foo bar.test.ts"');
  });

  it('when a single-quoted path contains spaces, should preserve it as one token', () => {
    // given: a single-quoted path with a space
    // when: the command is classified
    // then: the quoted token is preserved verbatim as the extracted path
    const decision = classifyTestCommand("mocha 'tests/unit/a b.test.ts'", {});
    expect(decision.classification).toBe('scoped');
    expect(decision.extractedPath).toBe("'tests/unit/a b.test.ts'");
  });

  it('when the runner carries a .cmd or .exe suffix, should still recognise it', () => {
    // given: uppercase runner names with Windows executable suffixes
    // when: each command is classified
    // then: the suffix is stripped and the command is scoped
    const cmdDecision = classifyTestCommand('VITEST.CMD run tests/a.test.ts', {});
    expect(cmdDecision.classification).toBe('scoped');
    expect(cmdDecision.extractedPath).toBe('tests/a.test.ts');

    const exeDecision = classifyTestCommand('node_modules/.bin/jest.exe run tests/b.test.ts', {});
    expect(exeDecision.classification).toBe('scoped');
    expect(exeDecision.extractedPath).toBe('tests/b.test.ts');
  });

  it('when the runner is reached through the local bin path, should classify it scoped', () => {
    // given: an invocation through ./node_modules/.bin/vitest with a path
    // when: the command is classified
    // then: it is scoped to the path token
    const decision = classifyTestCommand('./node_modules/.bin/vitest run tests/unit/a.test.ts', {});
    expect(decision.classification).toBe('scoped');
    expect(decision.extractedPath).toBe('tests/unit/a.test.ts');
  });

  it('when no env record is passed, should consult process.env for the opt-in', () => {
    // given: process.env.PEAKS_FULL_TEST temporarily set and then cleared
    // when: a bare runner is classified without an explicit env record
    // then: the default parameter reads process.env
    const previous = process.env.PEAKS_FULL_TEST;
    try {
      process.env.PEAKS_FULL_TEST = '1';
      expect(classifyTestCommand('vitest run').classification).toBe('opt-in');
      delete process.env.PEAKS_FULL_TEST;
      expect(classifyTestCommand('vitest run').classification).toBe('refused');
    } finally {
      if (previous === undefined) delete process.env.PEAKS_FULL_TEST;
      else process.env.PEAKS_FULL_TEST = previous;
    }
  });
});
