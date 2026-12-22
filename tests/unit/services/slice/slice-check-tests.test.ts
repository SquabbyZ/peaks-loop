// tests/unit/services/slice/slice-check-tests.test.ts
//
// Coverage for the slice unit-test stage: local vitest resolution, changed-vs-
// full argument construction, vitest summary parsing, pass/fail detail text
// and the structured stage data. A fake `node_modules/vitest/vitest.mjs` makes
// the child-process boundary deterministic.
//
// Dimensions:
//   - behavior:    mode/argument selection, count aggregation and exit mapping
//   - integration: local binary resolution and real subprocess execution
//   - render:      SliceCheckStage envelope and data shape
//   - a11y:        failure detail text, tail truncation and remediation copy

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { runUnitTests } from '../../../../src/services/slice/slice-check-tests.js';
import { BINARY_UNRESOLVED_CODE } from '../../../../src/services/slice/slice-check-runner.js';

declareDimensions('tests/unit/services/slice/slice-check-tests.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-slice-tests-'));
  roots.push(root);
  return root;
}

function installFakeVitest(root: string, source: string): string {
  const dir = join(root, 'node_modules', 'vitest');
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, 'vitest.mjs');
  writeFileSync(entry, source, 'utf8');
  return entry;
}

const CHANGED_PASS_SCRIPT = [
  "import { writeFileSync } from 'node:fs';",
  "import { join } from 'node:path';",
  "writeFileSync(join(process.cwd(), 'vitest-args.json'), JSON.stringify(process.argv.slice(2)));",
  "process.stdout.write('Test Files  2 passed (2)\\nTests  5 passed (5)\\nDuration  1.50s\\n');"
].join('\n');

const FULL_FAIL_SCRIPT = [
  "process.stdout.write('Tests  10 run\\nTests  3 failed\\nTests  2 skipped\\n' + Array.from({ length: 10 }, (_, i) => `line-${i + 4}`).join('\\n') + '\\n');",
  "process.stderr.write('stderr tail line\\n');",
  'process.exit(3);'
].join('\n');

const NO_OUTPUT_FAIL_SCRIPT = 'process.exit(2);';

const CLAMP_SCRIPT = [
  "process.stdout.write('Tests  1 failed\\nTests  2 skipped\\n');",
  'process.exit(1);'
].join('\n');

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — mode selection and summary aggregation', () => {
  it('when runTests is false, should run vitest --changed and report changed mode', async () => {
    // given: a project with a fake vitest that records its argv and prints a passing summary
    // when: runUnitTests is called with runTests false
    // then: the changed-only arguments are passed and the stage reports changed mode
    const root = tempRoot();
    installFakeVitest(root, CHANGED_PASS_SCRIPT);

    const stage = await runUnitTests(root, false);

    const recorded = JSON.parse(readFileSync(join(root, 'vitest-args.json'), 'utf8')) as string[];
    expect(recorded).toEqual(['run', '--changed', '--reporter=default', '--coverage=false']);
    expect(stage.name).toBe('unit-tests');
    expect(stage.description).toBe(
      'vitest run --changed (tests for git-changed files only, coverage off)'
    );
    expect(stage.status).toBe('pass');
    expect(stage.data).toEqual({
      tests: 5,
      passed: 5,
      failed: 0,
      skipped: 0,
      mode: 'changed',
      exitCode: 0
    });
  });

  it('when runTests is true and vitest fails with mixed buckets, should pass the full args and subtract counts', async () => {
    // given: a project with a fake vitest that prints 10 run, 3 failed, 2 skipped and exits 3
    // when: runUnitTests is called with runTests true
    // then: full-mode args are used and passed is 10 - 3 - 2 = 5
    const root = tempRoot();
    installFakeVitest(root, FULL_FAIL_SCRIPT);

    const stage = await runUnitTests(root, true);

    expect(stage.description).toBe('vitest run (full test suite, coverage off)');
    expect(stage.status).toBe('fail');
    expect(stage.data).toEqual({
      tests: 10,
      passed: 5,
      failed: 3,
      skipped: 2,
      mode: 'full',
      exitCode: 3
    });
  });

  it('when failed plus skipped counts exceed the total, should clamp passed at zero', async () => {
    // given: a fake vitest that prints only failed and skipped counts and exits 1
    // when: runUnitTests is called
    // then: tests is zero and passed is clamped to zero
    const root = tempRoot();
    installFakeVitest(root, CLAMP_SCRIPT);

    const stage = await runUnitTests(root, true);

    expect(stage.status).toBe('fail');
    expect(stage.data).toMatchObject({
      tests: 0,
      passed: 0,
      failed: 1,
      skipped: 2,
      exitCode: 1
    });
  });

  it('when vitest passes, should report the measured duration in the pass detail', async () => {
    // given: a project with a passing fake vitest
    // when: runUnitTests is called
    // then: the detail says all tests passed using the stage duration
    const root = tempRoot();
    installFakeVitest(root, CHANGED_PASS_SCRIPT);

    const stage = await runUnitTests(root, false);

    expect(stage.durationMs).toBeGreaterThanOrEqual(0);
    expect(stage.detail).toBe(`All tests passed in ${stage.durationMs}ms.`);
  });
});

describe('integration — binary resolution and subprocess failures', () => {
  it('when the local vitest entry is missing, should return an unresolved-binary failure', async () => {
    // given: a project root without node_modules/vitest/vitest.mjs
    // when: runUnitTests is called
    // then: the stage fails with the unresolved-binary code and the expected entry path
    const root = tempRoot();
    const expected = join(root, 'node_modules', 'vitest', 'vitest.mjs');

    const stage = await runUnitTests(root, true);

    expect(stage.name).toBe('unit-tests');
    expect(stage.description).toBe(`vitest: binary unresolved (${BINARY_UNRESOLVED_CODE})`);
    expect(stage.status).toBe('fail');
    expect(stage.durationMs).toBeGreaterThanOrEqual(0);
    expect(stage.data).toEqual({
      code: BINARY_UNRESOLVED_CODE,
      cli: 'vitest',
      expected
    });
  });

  it('when the child exits non-zero with no output, should report the exit code in data and detail', async () => {
    // given: a fake vitest that exits with code 2 and prints nothing
    // when: runUnitTests is called
    // then: the failure detail names exit code 2 and all counts are zero
    const root = tempRoot();
    installFakeVitest(root, NO_OUTPUT_FAIL_SCRIPT);

    const stage = await runUnitTests(root, false);

    expect(stage.status).toBe('fail');
    expect(stage.detail).toBe('vitest exited with code 2.');
    expect(stage.data).toEqual({
      tests: 0,
      passed: 0,
      failed: 0,
      skipped: 0,
      mode: 'changed',
      exitCode: 2
    });
  });

  it('when the child fails with long output, should include a head-and-tail excerpt in the detail', async () => {
    // given: a fake vitest that prints 13 stdout lines plus a stderr line and exits 3
    // when: runUnitTests is called
    // then: the detail is truncated to 12 lines with the head, tail and omitted-line marker
    const root = tempRoot();
    installFakeVitest(root, FULL_FAIL_SCRIPT);

    const stage = await runUnitTests(root, true);

    const detailLines = stage.detail.split('\n');
    expect(detailLines).toHaveLength(13);
    expect(detailLines[0]).toBe('Tests  10 run');
    expect(detailLines[1]).toBe('Tests  3 failed');
    expect(detailLines[2]).toBe('Tests  2 skipped');
    expect(detailLines[3]).toBe('... (2 more lines) ...');
    expect(detailLines[12]).toBe('stderr tail line');
  });
});

describe('render — stage envelope shapes', () => {
  it('when the stage passes, should render name, description, status, duration, detail and data', async () => {
    // given: a passing fake vitest
    // when: runUnitTests is called
    // then: the stage has exactly those six keys and a numeric duration
    const root = tempRoot();
    installFakeVitest(root, CHANGED_PASS_SCRIPT);

    const stage = await runUnitTests(root, false);

    expect(Object.keys(stage).sort()).toEqual([
      'data',
      'description',
      'detail',
      'durationMs',
      'name',
      'status'
    ]);
    expect(typeof stage.durationMs).toBe('number');
    expect(typeof stage.detail).toBe('string');
  });

  it('when the binary is unresolved, should still render the full stage envelope', async () => {
    // given: a root with no vitest entry
    // when: runUnitTests is called
    // then: the unresolved stage has the same six keys with a null-safe duration
    const root = tempRoot();

    const stage = await runUnitTests(root, false);

    expect(Object.keys(stage).sort()).toEqual([
      'data',
      'description',
      'detail',
      'durationMs',
      'name',
      'status'
    ]);
    expect(stage.status).toBe('fail');
  });
});

describe('a11y — actionable failure text', () => {
  it('when vitest is unresolved, should name the searched path and the install command', async () => {
    // given: a root with no local vitest entry
    // when: runUnitTests is called
    // then: the detail names the code, the binary, the exact path and pnpm install
    const root = tempRoot();
    const expected = join(root, 'node_modules', 'vitest', 'vitest.mjs');

    const stage = await runUnitTests(root, false);

    expect(stage.detail).toBe(
      `${BINARY_UNRESOLVED_CODE}: vitest not found at ${expected}. Install dependencies (pnpm install) so that entry exists.`
    );
    expect(stage.description).toContain(BINARY_UNRESOLVED_CODE);
  });

  it('when vitest fails silently, should explain the exit code a person can look up', async () => {
    // given: a fake vitest that exits 2 with empty output
    // when: runUnitTests is called
    // then: the detail states the exit code instead of an empty string
    const root = tempRoot();
    installFakeVitest(root, NO_OUTPUT_FAIL_SCRIPT);

    const stage = await runUnitTests(root, false);

    expect(stage.detail).toContain('vitest exited with code 2.');
  });
});
