// tests/unit/cli/commands/code-control-slice-setpoint.test.ts
//
// The `peaks code control slice` setpoint surface: `declare` accepts exactly
// one setpoint form and stores the frozen brief, and `show` reports whether the
// brief's bytes still match the declaration, what it declared before, and the
// legacy `unset` read.
//
// Dimensions covered: render (the emitted envelope and the human line),
// behavior (declare/show transitions), a11y (refusal exit codes and codes) and
// integration (the store reads and writes under a throwaway project root).

import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { PREFIX, capture, makeProgram } from '../_code-control-helpers.js';
import { runCli } from '../../../integration/_cli-helper.js';
import { declareDimensions } from '../../_setup/4dim-template.js';

declareDimensions('tests/unit/cli/commands/code-control-slice-setpoint.test.ts', [
  'render',
  'behavior',
  'a11y',
  'integration'
]);

function tempRoot(): string {
  return mkdtempSync(join(tmpdir(), 'peaks-slice-setpoint-cli-'));
}

function writeBrief(root: string, relativePath: string, content: string): void {
  const filePath = join(root, ...relativePath.split('/'));
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, 'utf8');
}

function sha256(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

/** `slice declare` arguments with a mandatory discovery point and setpoint. */
function declareArgs(root: string, rid: string, setpointArgs: string[]): string[] {
  return [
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
    root,
    '--json',
    ...setpointArgs
  ];
}

/** `slice show` arguments for one rid. */
function showArgs(root: string, rid: string): string[] {
  return [...PREFIX, 'slice', 'show', '--rid', rid, '--project', root, '--json'];
}

describe('Scenario: behavior — declare stores exactly one setpoint form', () => {
  it('when a brief is declared, should freeze its path and sha256 in the envelope', async () => {
    // given: a project root with a brief file
    // when: slice declare runs with --setpoint pointing at that brief
    // then: the emitted declaration carries the repo-relative path and the digest
    const root = tempRoot();
    const content = '# Brief\n\nShip the slice.\n';
    writeBrief(root, 'docs/brief.md', content);
    const sink = capture();
    const program = makeProgram(sink.write);

    await program.parseAsync(declareArgs(root, 'rid-1', ['--setpoint', 'docs/brief.md']));

    const payload = JSON.parse(sink.text()) as {
      ok: boolean;
      data: { setpoint: { kind: string; path: string; sha256: string } };
    };
    expect(payload.ok).toBe(true);
    expect(payload.data.setpoint).toMatchObject({
      kind: 'brief',
      path: 'docs/brief.md',
      sha256: sha256(content)
    });
  });

  it('when no upstream brief exists, should store none with its reason', async () => {
    // given: a project root with no brief
    // when: slice declare runs with --setpoint none and a reason
    // then: the stored setpoint is none and keeps the reason
    const root = tempRoot();
    const sink = capture();
    const program = makeProgram(sink.write);

    await program.parseAsync(
      declareArgs(root, 'rid-2', ['--setpoint', 'none', '--setpoint-reason', 'greenfield'])
    );

    const payload = JSON.parse(sink.text()) as {
      data: { setpoint: { kind: string; reason: string } };
    };
    expect(payload.data.setpoint).toMatchObject({ kind: 'none', reason: 'greenfield' });
  });
});

describe('Scenario: integration — show reports drift and the recorded history', () => {
  it('when the brief is edited after declaration, should report setpointState changed', async () => {
    // given: a declared brief that is then edited
    // when: slice show reads the declaration back
    // then: the stored digest still matches the declaration and the state is changed
    const root = tempRoot();
    writeBrief(root, 'docs/brief.md', 'first bytes');
    await makeProgram().parseAsync(declareArgs(root, 'rid-3', ['--setpoint', 'docs/brief.md']));
    writeBrief(root, 'docs/brief.md', 'second bytes');

    const sink = capture();
    await makeProgram(sink.write).parseAsync(showArgs(root, 'rid-3'));

    const payload = JSON.parse(sink.text()) as {
      data: { setpoint: { sha256: string }; setpointState: string; setpointHistory: unknown[] };
    };
    expect(payload.data.setpoint.sha256).toBe(sha256('first bytes'));
    expect(payload.data.setpointState).toBe('changed');
    expect(payload.data.setpointHistory).toEqual([]);
  });

  it('when the same rid is re-declared with a new brief, should append the old setpoint once', async () => {
    // given: a rid declared against one brief, then against a different brief
    // when: slice show reads the second declaration
    // then: the history holds the first setpoint exactly once
    const root = tempRoot();
    writeBrief(root, 'docs/brief.md', 'first bytes');
    await makeProgram().parseAsync(declareArgs(root, 'rid-4', ['--setpoint', 'docs/brief.md']));
    writeBrief(root, 'docs/brief.md', 'second bytes');
    await makeProgram().parseAsync(declareArgs(root, 'rid-4', ['--setpoint', 'docs/brief.md']));

    const sink = capture();
    await makeProgram(sink.write).parseAsync(showArgs(root, 'rid-4'));

    const payload = JSON.parse(sink.text()) as {
      data: {
        setpoint: { sha256: string };
        setpointState: string;
        setpointHistory: Array<{ kind: string; sha256: string }>;
      };
    };
    expect(payload.data.setpoint.sha256).toBe(sha256('second bytes'));
    expect(payload.data.setpointState).toBe('frozen');
    expect(payload.data.setpointHistory).toHaveLength(1);
    expect(payload.data.setpointHistory[0]).toMatchObject({
      kind: 'brief',
      sha256: sha256('first bytes')
    });
  });

  it('when the brief is unchanged and re-declared, should not duplicate the history', async () => {
    // given: a rid declared twice against the same brief bytes
    // when: slice show reads the declaration
    // then: the history stays empty because replaying a declaration is not a change
    const root = tempRoot();
    writeBrief(root, 'docs/brief.md', 'stable bytes');
    await makeProgram().parseAsync(declareArgs(root, 'rid-5', ['--setpoint', 'docs/brief.md']));
    await makeProgram().parseAsync(declareArgs(root, 'rid-5', ['--setpoint', 'docs/brief.md']));

    const sink = capture();
    await makeProgram(sink.write).parseAsync(showArgs(root, 'rid-5'));

    const payload = JSON.parse(sink.text()) as {
      data: { setpointState: string; setpointHistory: unknown[] };
    };
    expect(payload.data.setpointState).toBe('frozen');
    expect(payload.data.setpointHistory).toEqual([]);
  });

  it('when a legacy declaration has no setpoint, should show unset without refusing', async () => {
    // given: a declaration document written before setpoints existed
    // when: slice show reads it
    // then: the setpoint is unset and the state is unset
    const root = tempRoot();
    const legacy = { rid: 'rid-6', kind: 'execution', discoveryPoint: 'tests pass' };
    writeBrief(root, '.peaks/control/slices/rid-6.json', JSON.stringify(legacy));

    const sink = capture();
    await makeProgram(sink.write).parseAsync(showArgs(root, 'rid-6'));

    const payload = JSON.parse(sink.text()) as {
      data: { setpoint: { kind: string }; setpointState: string; setpointHistory: unknown[] };
    };
    expect(payload.data.setpoint).toEqual({ kind: 'unset' });
    expect(payload.data.setpointState).toBe('unset');
    expect(payload.data.setpointHistory).toEqual([]);
  });

  it('when show runs without --json, should print the human setpoint line', async () => {
    // given: a declared none setpoint
    // when: slice show runs without --json
    // then: one line names the setpoint and its state
    const root = tempRoot();
    await makeProgram().parseAsync(
      declareArgs(root, 'rid-7', ['--setpoint', 'none', '--setpoint-reason', 'no brief'])
    );
    const sink = capture();

    await makeProgram(sink.write).parseAsync([
      ...PREFIX,
      'slice',
      'show',
      '--rid',
      'rid-7',
      '--project',
      root
    ]);

    expect(sink.text()).toBe('rid=rid-7 setpoint=none setpointState=none history=0\n');
  });
});

describe('Scenario: a11y — an incomplete setpoint form is refused', () => {
  it('when neither setpoint form is given, should refuse with EMPTY_SETPOINT_PATH', async () => {
    // given: a program and a throwaway project root
    // when: slice declare runs without --setpoint
    // then: the parse rejects with exit code 2 and the empty-path code
    const root = tempRoot();
    const program = makeProgram();

    await expect(
      program.parseAsync([
        ...PREFIX,
        'slice',
        'declare',
        '--rid',
        'rid-8',
        '--kind',
        'execution',
        '--discovery-point',
        'tests pass',
        '--project',
        root
      ])
    ).rejects.toMatchObject({ exitCode: 2, code: 'EMPTY_SETPOINT_PATH' });
  });

  it('when setpoint none has no reason, should refuse with MISSING_SETPOINT_REASON', async () => {
    // given: a program and a throwaway project root
    // when: slice declare runs with --setpoint none and no reason
    // then: the parse rejects with exit code 2 and the missing-reason code
    const root = tempRoot();
    const program = makeProgram();

    await expect(
      program.parseAsync(declareArgs(root, 'rid-9', ['--setpoint', 'none']))
    ).rejects.toMatchObject({ exitCode: 2, code: 'MISSING_SETPOINT_REASON' });
  });

  it('when the brief path is blank, should refuse with EMPTY_SETPOINT_PATH', async () => {
    // given: a program and a throwaway project root
    // when: slice declare runs with a whitespace-only --setpoint
    // then: the parse rejects with exit code 2 and the empty-path code
    const root = tempRoot();
    const program = makeProgram();

    await expect(
      program.parseAsync(declareArgs(root, 'rid-10', ['--setpoint', '   ']))
    ).rejects.toMatchObject({ exitCode: 2, code: 'EMPTY_SETPOINT_PATH' });
  });

  it('when a parent-directory brief path is given, should refuse with SETPOINT_UNSAFE', async () => {
    // given: a program and a throwaway project root
    // when: slice declare runs with a traversal path
    // then: the parse rejects with exit code 2 and the unsafe-path code
    const root = tempRoot();
    const program = makeProgram();

    await expect(
      program.parseAsync(declareArgs(root, 'rid-11', ['--setpoint', '../outside.md']))
    ).rejects.toMatchObject({ exitCode: 2, code: 'SETPOINT_UNSAFE' });
  });

  it('when a missing brief path is given, should refuse with SETPOINT_MISSING', async () => {
    // given: a program and a throwaway project root with no brief
    // when: slice declare runs with a path that does not exist
    // then: the parse rejects with exit code 2 and the missing-file code
    const root = tempRoot();
    const program = makeProgram();

    await expect(
      program.parseAsync(declareArgs(root, 'rid-12', ['--setpoint', 'docs/absent.md']))
    ).rejects.toMatchObject({ exitCode: 2, code: 'SETPOINT_MISSING' });
  });
});

describe('Scenario: integration — the wrapper surfaces the named refusal', () => {
  it('when the shared runner refuses none without a reason, should keep the code and exit 2', async () => {
    // given: a throwaway project root and the shared in-process CLI runner
    // when: slice declare runs with --setpoint none and no reason through the runner
    // then: stderr carries the named envelope and the process exits 2
    const root = tempRoot();
    const result = await runCli(
      [
        'code',
        'control',
        'slice',
        'declare',
        '--rid',
        'rid-13',
        '--kind',
        'execution',
        '--discovery-point',
        'tests pass',
        '--setpoint',
        'none',
        '--project',
        root,
        '--json'
      ],
      root
    );

    expect(result.code).toBe(2);
    const envelope = JSON.parse(result.stderr) as { code: string; command: string };
    expect(envelope.code).toBe('MISSING_SETPOINT_REASON');
    expect(envelope.command).toBe('code control slice declare');
  });

  it('when the shared runner declares a valid setpoint, should still exit 0', async () => {
    // given: a throwaway project root and the shared in-process CLI runner
    // when: slice declare runs with --setpoint none and a reason
    // then: the envelope is ok and the process exits 0
    const root = tempRoot();
    const result = await runCli(
      [
        'code',
        'control',
        'slice',
        'declare',
        '--rid',
        'rid-14',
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
      ],
      root
    );

    expect(result.code).toBe(0);
    const payload = JSON.parse(result.stdout) as {
      ok: boolean;
      data: { setpoint: { kind: string; reason: string } };
    };
    expect(payload.ok).toBe(true);
    expect(payload.data.setpoint).toMatchObject({ kind: 'none', reason: 'no upstream brief' });
  });
});
