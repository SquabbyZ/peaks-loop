// tests/unit/observability/first-pass-cli.test.ts
//
// WHY THIS FILE EXISTS. The projection has no reader until the command
// exists. This file drives `peaks observability first-pass` through the real
// commander tree over a real temp project tree, so the artifact written, the
// envelope printed, and the window scoping are measured end to end rather
// than inferred from the pure function.
//
// Dimensions:
//   - behavior:    the command projects a real stream into measured roles
//   - integration: the real metrics files, the artifact write, and its reread
//   - render:      the envelope keys and the spec carried verbatim
//   - a11y:        the insufficient-data warning explains the verdict

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createProgram } from '~/src/cli/program';
import { isInsidePath } from '~/src/shared/path-utils.js';
import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo, withEnv } from '../_setup/io.js';
import { check, cleanupRoots, makeRoot, move, seedStream } from './first-pass-fixture.js';

declareDimensions('tests/unit/observability/first-pass-cli.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

let root = '';

beforeEach(() => {
  root = makeRoot();
  withEnv('PEAKS_CALLER_ID', undefined);
  withEnv('CLAUDE_CODE_SESSION_ID', undefined);
  withEnv('HOME', root);
  withEnv('USERPROFILE', root);
});

afterEach(() => {
  cleanupRoots();
});

type Run = {
  envelope: Record<string, unknown>;
  stderr: string;
};

async function runFirstPass(args: readonly string[] = []): Promise<Run> {
  const { io, captured } = makeCapturedIo();
  const program = createProgram(io);
  program.exitOverride();
  await program.parseAsync([
    'node',
    'peaks',
    'observability',
    'first-pass',
    '--project',
    root,
    '--json',
    ...args
  ]);
  return {
    envelope: JSON.parse(captured.text()) as Record<string, unknown>,
    stderr: captured.stderrText()
  };
}

function dataOf(envelope: Record<string, unknown>): Record<string, unknown> {
  return (envelope['data'] ?? {}) as Record<string, unknown>;
}

describe('Scenario: behavior — the command measures the stream and writes the artifact', () => {
  it('when a stream holds a move and a passing check, should measure one first pass and write the runtime artifact', async () => {
    // given: one session whose stream records a move followed by a passing check
    // when:  peaks observability first-pass runs over the project
    // then:  one rd key is measured, the artifact is under _runtime, and no tracked dir is created
    seedStream(root, [
      move('rid-a', 'qa-handoff', '2026-12-02T00:00:00.000Z'),
      check('rid-a', 'qa-handoff', true, { ts: '2026-12-02T00:00:01.000Z' })
    ]);

    const { envelope } = await runFirstPass();
    const data = dataOf(envelope);
    const artifactPath = data['artifactPath'] as string;

    expect(data['signal']).toBe('role-first-pass');
    expect(data['measured']).toEqual({ events: 1, keys: 1 });
    expect(isInsidePath(artifactPath, join(root, '.peaks', '_runtime'))).toBe(true);
    expect(existsSync(join(root, '.peaks', 'observability', 'first-pass'))).toBe(false);
    const artifact = JSON.parse(readFileSync(artifactPath, 'utf8')) as Record<string, unknown>;
    expect(artifact['roles']).toEqual(data['roles']);
    expect(artifact['verdict']).toBe(data['verdict']);
  });

  it('when the command runs twice over the same stream, should write byte-identical artifacts', async () => {
    // given: a stream with a move, a pass and a blocked check
    // when:  the command runs twice
    // then:  the two artifact files are byte-identical
    seedStream(root, [
      move('rid-a', 'qa-handoff', '2026-12-02T00:00:00.000Z'),
      check('rid-a', 'qa-handoff', true, { ts: '2026-12-02T00:00:01.000Z' }),
      check('rid-b', 'verdict-issued', false, { role: 'qa', ts: '2026-12-02T00:00:02.000Z' }),
      move('rid-b', 'verdict-issued', '2026-12-02T00:00:03.000Z', { role: 'qa' })
    ]);

    const firstRun = await runFirstPass();
    const artifactPath = dataOf(firstRun.envelope)['artifactPath'] as string;
    const first = readFileSync(artifactPath, 'utf8');
    await runFirstPass();
    const second = readFileSync(artifactPath, 'utf8');

    expect(first).toBe(second);
  });

  it('when a window narrows the stream, should measure only the events inside it', async () => {
    // given: two keys recorded on different days
    // when:  the command runs with --from set past the first key
    // then:  only the in-window key is measured and the window records the bound
    seedStream(root, [
      check('rid-old', 'qa-handoff', true, { ts: '2026-11-01T00:00:00.000Z' }),
      check('rid-new', 'qa-handoff', true, { ts: '2026-12-02T00:00:00.000Z' })
    ]);
    const args = ['--from', '2026-12-01T00:00:00.000Z'];

    const { envelope } = await runFirstPass(args);
    const data = dataOf(envelope);

    expect(data['measured']).toEqual({ events: 1, keys: 1 });
    expect(data['window']).toEqual(
      expect.objectContaining({ from: '2026-12-01T00:00:00.000Z', to: null })
    );
  });

  it('when a window narrows the stream with --to, should measure only the events inside it', async () => {
    // given: two keys recorded on different days
    // when:  the command runs with --to set before the second key
    // then:  only the in-window key is measured and the window records the bound
    seedStream(root, [
      check('rid-old', 'qa-handoff', true, { ts: '2026-11-01T00:00:00.000Z' }),
      check('rid-new', 'qa-handoff', true, { ts: '2026-12-02T00:00:00.000Z' })
    ]);
    const args = ['--to', '2026-11-30T00:00:00.000Z'];

    const { envelope } = await runFirstPass(args);
    const data = dataOf(envelope);

    expect(data['measured']).toEqual({ events: 1, keys: 1 });
    expect((data['roles'] as Array<{ role: string }>)[0]?.role).toBe('rd');
    expect(data['window']).toEqual(
      expect.objectContaining({ from: null, to: '2026-11-30T00:00:00.000Z' })
    );
  });

  it('when a session is named, should read only that session stream', async () => {
    // given: two sessions that each recorded one passing check
    // when:  the command runs with --session scoping one of them
    // then:  only that session's key is measured
    seedStream(
      root,
      [check('rid-one', 'qa-handoff', true, { sessionId: 'session-one' })],
      'session-one'
    );
    seedStream(
      root,
      [check('rid-two', 'verdict-issued', true, { role: 'qa', sessionId: 'session-two' })],
      'session-two'
    );

    const { envelope } = await runFirstPass(['--session', 'session-one']);
    const data = dataOf(envelope);

    expect(data['measured']).toEqual({ events: 1, keys: 1 });
    expect((data['roles'] as Array<{ role: string }>)[0]?.role).toBe('rd');
    expect(data['window']).toEqual(expect.objectContaining({ sessionId: 'session-one' }));
  });
});

describe('Scenario: render — the envelope carries the spec and the measured buckets', () => {
  it('when a sufficient window is projected, should print every envelope key in the contract', async () => {
    // given: enough passing keys to clear the measured-key threshold
    // when:  the command runs
    // then:  signal, spec, window, measured, unmeasured, roles, verdict and artifactPath are all present
    const events = [];
    for (let i = 0; i < 30; i += 1) {
      events.push(check(`rid-${String(i)}`, 'qa-handoff', true, { ts: stamp(i) }));
    }
    seedStream(root, events);

    const { envelope } = await runFirstPass();
    const data = dataOf(envelope);

    expect(Object.keys(data).sort()).toEqual([
      'artifactPath',
      'measured',
      'roles',
      'signal',
      'spec',
      'unmeasured',
      'verdict',
      'window'
    ]);
    expect(data['spec']).toEqual({
      specVersion: 1,
      unmeasuredMaxShare: 0.2,
      measuredMinKeys: 30,
      improvementMinDeltaPp: 5
    });
  });
});

describe('Scenario: a11y — an insufficient window says why', () => {
  it('when the window is too small to measure, should report insufficient-data with a reason', async () => {
    // given: a single measured key, below the thirty-key threshold
    // when:  the command runs
    // then:  the verdict is insufficient-data and the warning names the reason
    seedStream(root, [check('rid-small', 'qa-handoff', true)]);

    const { envelope } = await runFirstPass();
    const data = dataOf(envelope);
    const warnings = (envelope['warnings'] as string[]).join(' ');

    expect(data['verdict']).toBe('insufficient-data');
    expect(warnings).toContain('insufficient-data');
    expect(warnings).toContain('measured keys 1');
  });
});

function stamp(index: number): string {
  return new Date(Date.UTC(2026, 11, 2, 0, 0, index)).toISOString();
}
