// tests/unit/services/sop/sop-check-service-coverage.test.ts
//
// SOP gate evaluation: meta stripping, file-exists / grep / command checks,
// command permission, timeout and spawn-failure branches. The child process is
// mocked so no real binary runs; targets live in a temp project root.
//
// Dimensions covered: behavior, integration (real temp files),
// a11y (human-readable blocked/fail reasons).
// Omitted: render — verdicts are structured objects with no formatted output.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ execFileSync: vi.fn() }));

vi.mock('node:child_process', () => ({ execFileSync: mocks.execFileSync }));

import { declareDimensions } from '../../_setup/4dim-template.js';
import { evaluateGate, stripMetaForGrep } from '../../../../src/services/sop/sop-check-service.js';
import type { SopGate } from '../../../../src/services/sop/sop-types.js';

declareDimensions(
  'tests/unit/services/sop/sop-check-service-coverage.test.ts',
  ['behavior', 'integration', 'a11y'],
  [
    {
      dim: 'render',
      reason: 'verdicts are structured objects with no formatted output surface'
    }
  ]
);

const roots: string[] = [];
const originalPeaksHome = process.env.PEAKS_HOME;

beforeEach(() => {
  mocks.execFileSync.mockReset();
});

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
  if (originalPeaksHome === undefined) delete process.env.PEAKS_HOME;
  else process.env.PEAKS_HOME = originalPeaksHome;
});

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-sop-check-'));
  roots.push(root);
  process.env.PEAKS_HOME = join(root, 'home');
  return root;
}

function writeFileAt(root: string, rel: string, content: string): string {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
  return abs;
}

function gateOf(check: SopGate['check'], id = 'g1'): SopGate {
  return { id, phase: 'review', check };
}

describe('behavior — stripMetaForGrep removes meta and keeps unclosed markers', () => {
  it('when HTML comments are present, should remove them including multi-line ones', () => {
    // given: content with a single-line and a multi-line HTML comment
    // when: stripMetaForGrep runs
    // then: both comments disappear and surrounding text remains
    const result = stripMetaForGrep('a<!-- x -->b\n<!--\nsecret\n-->c');

    expect(result).toBe('ab\nc');
  });

  it('when C-style block comments are present, should remove them', () => {
    // given: content with a block comment around a marker word
    // when: stripMetaForGrep runs
    // then: the comment is stripped and the rest is kept
    expect(stripMetaForGrep('before /* SECRET */ after')).toBe('before  after');
  });

  it('when a closed fenced code block is present, should remove it', () => {
    // given: content with a fenced block containing the marker word
    // when: stripMetaForGrep runs
    // then: the fence and body are removed while surrounding lines stay
    const input = 'intro\n```ts\nconst SECRET = 1;\n```\noutro\n';

    expect(stripMetaForGrep(input)).toBe('intro\noutro\n');
  });

  it('when a fence or block comment is unclosed, should leave it untouched', () => {
    // given: content with an unclosed fence and an unclosed block comment
    // when: stripMetaForGrep runs
    // then: conservative fail-safe keeps the marker searchable
    const unclosedFence = 'start\n```js\nSECRET\n';
    const unclosedComment = 'start /* SECRET\n';

    expect(stripMetaForGrep(unclosedFence)).toBe(unclosedFence);
    expect(stripMetaForGrep(unclosedComment)).toBe(unclosedComment);
  });
});

describe('integration — file-exists and grep checks over temp files', () => {
  it('when the target file exists, should pass the file-exists gate', () => {
    // given: a project containing README.md
    // when: a file-exists gate targets README.md
    // then: the verdict is pass with no reason
    const root = makeProject();
    writeFileAt(root, 'README.md', '# hi');

    expect(evaluateGate(root, gateOf({ type: 'file-exists', path: 'README.md' }))).toEqual({
      result: 'pass'
    });
  });

  it('when the target file is missing, should fail with a not-exist reason', () => {
    // given: a project with no README.md
    // when: a file-exists gate targets README.md
    // then: the verdict is fail and names the missing path
    const root = makeProject();

    const verdict = evaluateGate(root, gateOf({ type: 'file-exists', path: 'README.md' }));

    expect(verdict.result).toBe('fail');
    expect(verdict.reason).toBe('file "README.md" does not exist');
  });

  it('when a file-exists target escapes the project root, should block it', () => {
    // given: a gate targeting a parent-directory path
    // when: evaluateGate runs
    // then: the escape guard blocks the check
    const root = makeProject();

    const verdict = evaluateGate(root, gateOf({ type: 'file-exists', path: '../outside.txt' }));

    expect(verdict).toEqual({
      result: 'blocked',
      reason: 'path "../outside.txt" escapes the project root'
    });
  });

  it('when a grep pattern is present, should pass; when absent, should fail with reason', () => {
    // given: a doc containing hello
    // when: grep gates ask for hello and for missing
    // then: the first passes and the second reports not found
    const root = makeProject();
    writeFileAt(root, 'doc.txt', 'hello world');

    expect(
      evaluateGate(root, gateOf({ type: 'grep', file: 'doc.txt', pattern: 'hello' })).result
    ).toBe('pass');
    const missing = evaluateGate(root, gateOf({ type: 'grep', file: 'doc.txt', pattern: 'nope' }));
    expect(missing).toEqual({
      result: 'fail',
      reason: 'pattern "nope" not found in "doc.txt"'
    });
  });

  it('when a grep gate is in absent mode, should pass on clean content and fail on a hit', () => {
    // given: one clean file and one file containing TODO
    // when: absent grep gates run on each
    // then: only the clean file passes and the hit carries the absent reason
    const root = makeProject();
    writeFileAt(root, 'clean.txt', 'all good');
    writeFileAt(root, 'dirty.txt', 'TODO: fix');

    expect(
      evaluateGate(root, gateOf({ type: 'grep', file: 'clean.txt', pattern: 'TODO', absent: true }))
        .result
    ).toBe('pass');
    expect(
      evaluateGate(root, gateOf({ type: 'grep', file: 'dirty.txt', pattern: 'TODO', absent: true }))
    ).toEqual({
      result: 'fail',
      reason: 'pattern "TODO" must be absent but was found in "dirty.txt"'
    });
  });

  it('when stripMeta is true, should ignore a pattern that appears only in a comment', () => {
    // given: a file mentioning SECRET only inside an HTML comment and one mentioning it in prose
    // when: grep gates with stripMeta true run
    // then: the comment hit is stripped while the prose hit still matches
    const root = makeProject();
    writeFileAt(root, 'comment.md', '<!-- SECRET -->\npublic text');
    writeFileAt(root, 'prose.md', 'this SECRET is real');

    const stripped = evaluateGate(
      root,
      gateOf({ type: 'grep', file: 'comment.md', pattern: 'SECRET', stripMeta: true })
    );
    expect(stripped.result).toBe('fail');
    expect(
      evaluateGate(
        root,
        gateOf({ type: 'grep', file: 'prose.md', pattern: 'SECRET', stripMeta: true })
      ).result
    ).toBe('pass');
    expect(
      evaluateGate(root, gateOf({ type: 'grep', file: 'comment.md', pattern: 'SECRET' })).result
    ).toBe('pass');
  });

  it('when a grep target is missing, escapes, or holds an invalid pattern, should block', () => {
    // given: a project with one file
    // when: grep gates exercise missing file, escaping path and bad regex
    // then: each is blocked with its specific reason
    const root = makeProject();
    writeFileAt(root, 'doc.txt', 'content');

    expect(evaluateGate(root, gateOf({ type: 'grep', file: 'missing.txt', pattern: 'x' }))).toEqual(
      { result: 'blocked', reason: 'file "missing.txt" cannot be read' }
    );
    expect(evaluateGate(root, gateOf({ type: 'grep', file: '../x.txt', pattern: 'x' }))).toEqual({
      result: 'blocked',
      reason: 'file "../x.txt" escapes the project root'
    });
    expect(evaluateGate(root, gateOf({ type: 'grep', file: 'doc.txt', pattern: '[' }))).toEqual({
      result: 'blocked',
      reason: 'invalid grep pattern "["'
    });
  });

  it('when a grep target is a directory, should block with the unreadable reason', () => {
    // given: a grep target naming a directory instead of a file
    // when: evaluateGate attempts to read it
    // then: the read failure is a blocked verdict, not a thrown error
    const root = makeProject();
    mkdirSync(join(root, 'folder'), { recursive: true });

    const verdict = evaluateGate(root, gateOf({ type: 'grep', file: 'folder', pattern: 'x' }));

    expect(verdict).toEqual({ result: 'blocked', reason: 'file "folder" cannot be read' });
  });
});

describe('behavior — command gate permission, exit-code and failure branches', () => {
  it('when commands are not allowed, should block without spawning', () => {
    // given: a command gate evaluated without allowCommands
    // when: evaluateGate runs
    // then: it is blocked and no child process is spawned
    const verdict = evaluateGate('.', gateOf({ type: 'command', run: ['node', '-v'] }));

    expect(verdict).toEqual({
      result: 'blocked',
      reason: 'command checks require --allow-commands'
    });
    expect(mocks.execFileSync).not.toHaveBeenCalled();
  });

  it('when the command argv is empty, should block with no-executable reason', () => {
    // given: an allowed command gate whose run list is empty
    // when: evaluateGate runs
    // then: it is blocked before spawning
    const verdict = evaluateGate('.', gateOf({ type: 'command', run: [] }), {
      allowCommands: true
    });

    expect(verdict).toEqual({ result: 'blocked', reason: 'command gate has no executable' });
    expect(mocks.execFileSync).not.toHaveBeenCalled();
  });

  it('when the command exits zero with expectExitZero default, should pass with default timeout', () => {
    // given: an allowed command gate and a successful spawn
    // when: evaluateGate runs without a timeout override
    // then: it passes and spawns with the default 30s timeout and hidden window
    const root = makeProject();
    mocks.execFileSync.mockReturnValue(Buffer.from('ok'));

    const verdict = evaluateGate(root, gateOf({ type: 'command', run: ['node', '-v'] }), {
      allowCommands: true
    });

    expect(verdict).toEqual({ result: 'pass' });
    expect(mocks.execFileSync).toHaveBeenCalledWith('node', ['-v'], {
      cwd: resolve(root),
      timeout: 30_000,
      stdio: 'ignore',
      windowsHide: true
    });
  });

  it('when the command exits non-zero, should fail when zero is expected and pass when not', () => {
    // given: a command that fails with exit status 2
    // when: evaluated with default expectExitZero and with expectExitZero false
    // then: the two expectations produce opposite verdicts
    mocks.execFileSync.mockImplementation(() => {
      throw Object.assign(new Error('failed'), { status: 2 });
    });

    expect(
      evaluateGate('.', gateOf({ type: 'command', run: ['x'] }), { allowCommands: true })
    ).toEqual({
      result: 'fail',
      reason: 'command exited 2 (expectExitZero=true)'
    });
    expect(
      evaluateGate('.', gateOf({ type: 'command', run: ['x'], expectExitZero: false }), {
        allowCommands: true
      })
    ).toEqual({ result: 'pass' });
  });

  it('when a non-zero-expected command exits zero, should fail with the reason', () => {
    // given: a command that exits zero while expectExitZero is false
    // when: evaluateGate runs
    // then: the verdict is fail with exit 0 and expectExitZero=false
    mocks.execFileSync.mockReturnValue(Buffer.from(''));

    const verdict = evaluateGate(
      '.',
      gateOf({ type: 'command', run: ['x'], expectExitZero: false }),
      { allowCommands: true, commandTimeoutMs: 1234 }
    );

    expect(verdict).toEqual({
      result: 'fail',
      reason: 'command exited 0 (expectExitZero=false)'
    });
    expect(mocks.execFileSync).toHaveBeenCalledWith(
      'x',
      [],
      expect.objectContaining({ timeout: 1234 })
    );
  });

  it('when the command times out via ETIMEDOUT or killed, should block with the timeout reason', () => {
    // given: two failure shapes a timeout can surface as
    // when: each is thrown from the spawn call
    // then: both are blocked and name the timeout budget used
    mocks.execFileSync.mockImplementationOnce(() => {
      throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' });
    });
    mocks.execFileSync.mockImplementationOnce(() => {
      throw Object.assign(new Error('killed'), { killed: true });
    });

    expect(
      evaluateGate('.', gateOf({ type: 'command', run: ['x'] }), {
        allowCommands: true,
        commandTimeoutMs: 4321
      })
    ).toEqual({ result: 'blocked', reason: 'command timed out after 4321ms' });
    expect(
      evaluateGate('.', gateOf({ type: 'command', run: ['x'] }), { allowCommands: true })
    ).toEqual({ result: 'blocked', reason: 'command timed out after 30000ms' });
  });

  it('when the spawn fails without a status, should block and format the error code', () => {
    // given: spawn failures carrying a string code, a number code, and a non-scalar code
    // when: each command gate is evaluated
    // then: the reason formats scalars as-is and falls back to spawn error otherwise
    mocks.execFileSync.mockImplementationOnce(() => {
      throw Object.assign(new Error('missing'), { code: 'ENOENT' });
    });
    mocks.execFileSync.mockImplementationOnce(() => {
      throw Object.assign(new Error('denied'), { code: 13 });
    });
    mocks.execFileSync.mockImplementationOnce(() => {
      throw Object.assign(new Error('weird'), { code: { nested: true } });
    });

    expect(
      evaluateGate('.', gateOf({ type: 'command', run: ['x'] }), { allowCommands: true })
    ).toEqual({ result: 'blocked', reason: 'command could not be run (ENOENT)' });
    expect(
      evaluateGate('.', gateOf({ type: 'command', run: ['x'] }), { allowCommands: true })
    ).toEqual({ result: 'blocked', reason: 'command could not be run (13)' });
    expect(
      evaluateGate('.', gateOf({ type: 'command', run: ['x'] }), { allowCommands: true })
    ).toEqual({ result: 'blocked', reason: 'command could not be run (spawn error)' });
  });

  it('when the check type is unknown, should block with the unknown-type reason', () => {
    // given: a gate carrying a check type outside the union
    // when: evaluateGate runs
    // then: the default switch branch blocks it
    const badGate = gateOf({ type: 'mystery' } as unknown as SopGate['check']);

    expect(evaluateGate('.', badGate)).toEqual({
      result: 'blocked',
      reason: 'unknown check type'
    });
  });
});
