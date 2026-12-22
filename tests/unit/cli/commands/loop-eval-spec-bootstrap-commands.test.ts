// tests/unit/cli/commands/loop-eval-spec-bootstrap-commands.test.ts
//
// `peaks loop spec bootstrap` CLI integration: spec.yaml writing, termination
// strategies, overwrite guard, --force, lint refusal, path-safety failure and
// project-root fallback.
//
// Dimensions covered: integration (behavior/render/a11y are covered by
// loop-eval-spec-commands.test.ts).

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';

const control = vi.hoisted(() => ({
  resolveNullOrigin: null as null | { kind: 'project'; path: string } | { kind: 'missing' },
  resolveOriginOverride: null as null | 'missing' | 'global',
  throwResolve: false,
  projectRootOverride: undefined as string | null | undefined
}));

vi.mock('../../../../src/services/loop/spec-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/loop/spec-service.js')>();
  return {
    ...actual,
    resolveLoopSpec: (projectRoot: string, sid: string, rid: string) => {
      if (control.throwResolve) throw new Error('resolve boom');
      if (control.resolveNullOrigin !== null) {
        return { origin: control.resolveNullOrigin, spec: null };
      }
      const resolved = actual.resolveLoopSpec(projectRoot, sid, rid);
      if (control.resolveOriginOverride === 'missing') {
        return { origin: { kind: 'missing' as const }, spec: resolved.spec };
      }
      if (control.resolveOriginOverride === 'global') {
        return {
          origin: { kind: 'global' as const, path: '/global/spec.yaml' },
          spec: resolved.spec
        };
      }
      return resolved;
    }
  };
});

vi.mock('../../../../src/services/config/config-safety.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/config/config-safety.js')>();
  return {
    ...actual,
    findProjectRoot: (startPath: string): string | null => {
      if (control.projectRootOverride !== undefined) return control.projectRootOverride;
      return actual.findProjectRoot(startPath);
    }
  };
});

import { registerLoopSpecCommands } from '../../../../src/cli/commands/loop-eval-spec-commands.js';

declareDimensions(
  'tests/unit/cli/commands/loop-eval-spec-bootstrap-commands.test.ts',
  ['integration'],
  [
    {
      dim: 'behavior',
      reason:
        'show behavior lives in loop-eval-spec-commands.test.ts; bootstrap strategies are asserted through persisted output'
    },
    {
      dim: 'render',
      reason: 'human-readable output is covered by loop-eval-spec-commands.test.ts'
    },
    {
      dim: 'a11y',
      reason: 'human-facing failures are covered by loop-eval-spec-commands.test.ts'
    }
  ]
);

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: {
    rid?: string;
    sessionId?: string;
    projectRoot?: string;
    path?: string;
    origin?: { kind: string; path?: string };
    spec?: {
      termination: { strategy: string; maxCycles?: number };
      evaluators: unknown[];
      sla: unknown[];
    };
    lint?: { ok: boolean; errors: string[]; warnings: string[] };
    overwritten?: boolean;
  };
  warnings: string[];
  nextActions: string[];
};

const roots: string[] = [];
let savedExitCode: string | number | null | undefined;

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-loop-spec-'));
  roots.push(root);
  return root;
}

function specFilePath(root: string, sid: string, rid: string): string {
  return join(root, '.peaks', '_runtime', sid, 'loop', rid, 'spec.yaml');
}

async function runSpec(
  verb: 'show' | 'bootstrap',
  args: readonly string[]
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  registerLoopSpecCommands(program, io);
  const previousExitCode = process.exitCode;
  process.exitCode = 0;
  await program.parseAsync(['loop', 'spec', verb, ...args], { from: 'user' });
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  process.exitCode = previousExitCode;
  return { stdout: captured.text(), stderr: captured.stderrText(), exitCode };
}

function parseEnvelope(stdout: string): Envelope {
  return JSON.parse(stdout) as Envelope;
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  control.resolveNullOrigin = null;
  control.resolveOriginOverride = null;
  control.throwResolve = false;
  control.projectRootOverride = undefined;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

describe('(integration) loop spec bootstrap writes spec.yaml', () => {
  it('when bootstrapped with defaults, should write a valid monotonic spec and report it', async () => {
    // given: a temp project and a valid rid
    // when: loop spec bootstrap runs with --json
    // then: spec.yaml is written with five evaluators and bootstrap next actions
    const root = makeRoot();
    const result = await runSpec('bootstrap', [
      'req-10',
      '--session',
      's-10',
      '--project',
      root,
      '--json'
    ]);
    expect(result.exitCode).toBe(0);
    const path = specFilePath(root, 's-10', 'req-10');
    const envelope = parseEnvelope(result.stdout);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'loop.spec.bootstrap',
      data: {
        rid: 'req-10',
        sessionId: 's-10',
        projectRoot: root,
        path,
        overwritten: false,
        lint: { ok: true, errors: [], warnings: [] }
      }
    });
    expect(envelope.data.spec?.termination).toEqual({ strategy: 'monotonic-violation' });
    expect(envelope.data.spec?.evaluators).toHaveLength(5);
    expect(envelope.data.spec?.sla).toHaveLength(5);
    expect(envelope.nextActions).toEqual([
      `Run \`peaks loop spec lint ${path}\` to re-validate.`,
      'Then run `peaks loop run req-10 --session s-10` to execute the loop.'
    ]);
    expect(existsSync(path)).toBe(true);
    expect(readFileSync(path, 'utf8')).toContain('strategy: monotonic-violation');
  });

  it('when termination flags vary, should resolve the requested strategy and maxCycles', async () => {
    // given: a table of strategy/max-cycles flag combinations
    // when: loop spec bootstrap runs for each combination
    // then: each written spec has the expected termination block
    const cases: Array<{
      strategy?: string;
      maxCycles?: string;
      expected: { strategy: string; maxCycles?: number };
    }> = [
      { strategy: 'manual', expected: { strategy: 'manual' } },
      { strategy: 'max-cycles', expected: { strategy: 'max-cycles', maxCycles: 5 } },
      {
        strategy: 'max-cycles',
        maxCycles: '3',
        expected: { strategy: 'max-cycles', maxCycles: 3 }
      },
      {
        strategy: 'max-cycles',
        maxCycles: 'abc',
        expected: { strategy: 'max-cycles', maxCycles: 5 }
      },
      {
        strategy: 'max-cycles',
        maxCycles: '0',
        expected: { strategy: 'max-cycles', maxCycles: 5 }
      },
      {
        strategy: 'max-cycles',
        maxCycles: '-2',
        expected: { strategy: 'max-cycles', maxCycles: 1 }
      },
      {
        strategy: 'max-cycles',
        maxCycles: '2.9',
        expected: { strategy: 'max-cycles', maxCycles: 2 }
      },
      { strategy: 'unknown-mode', expected: { strategy: 'monotonic-violation' } }
    ];
    for (let i = 0; i < cases.length; i += 1) {
      const testCase = cases[i];
      if (testCase === undefined) continue;
      const root = makeRoot();
      const rid = `req-term-${i}`;
      const args = [rid, '--session', 's-term', '--project', root, '--json'];
      if (testCase.strategy !== undefined) args.push('--strategy', testCase.strategy);
      if (testCase.maxCycles !== undefined) args.push('--max-cycles', testCase.maxCycles);
      const result = await runSpec('bootstrap', args);
      expect(result.exitCode).toBe(0);
      expect(parseEnvelope(result.stdout).data.spec?.termination).toEqual(testCase.expected);
    }
  });

  it('when a spec already exists, should refuse without --force and name the path', async () => {
    // given: a spec already bootstrapped for req-11
    // when: loop spec bootstrap runs again without --force
    // then: SPEC_EXISTS_NEEDS_FORCE is emitted and the file is left unchanged
    const root = makeRoot();
    const first = await runSpec('bootstrap', [
      'req-11',
      '--session',
      's-11',
      '--project',
      root,
      '--json'
    ]);
    expect(first.exitCode).toBe(0);
    const path = specFilePath(root, 's-11', 'req-11');
    const before = readFileSync(path, 'utf8');
    const second = await runSpec('bootstrap', [
      'req-11',
      '--session',
      's-11',
      '--project',
      root,
      '--json'
    ]);
    expect(second.exitCode).toBe(1);
    const envelope = parseEnvelope(second.stdout);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'loop.spec.bootstrap',
      code: 'SPEC_EXISTS_NEEDS_FORCE',
      data: { rid: 'req-11', sessionId: 's-11', path }
    });
    expect(envelope.message).toContain(`spec.yaml already exists at ${path}`);
    expect(envelope.nextActions).toEqual([
      `Re-run with \`peaks loop spec bootstrap req-11 --session s-11 --force\` to overwrite.`,
      `Or edit \`${path}\` directly.`
    ]);
    expect(readFileSync(path, 'utf8')).toBe(before);
  });

  it('when --force is passed over an existing spec, should overwrite and report overwritten true', async () => {
    // given: an existing manual spec
    // when: loop spec bootstrap runs with --force and max-cycles 2
    // then: the file is rewritten and overwritten is true
    const root = makeRoot();
    await runSpec('bootstrap', [
      'req-12',
      '--session',
      's-12',
      '--project',
      root,
      '--strategy',
      'manual',
      '--json'
    ]);
    const result = await runSpec('bootstrap', [
      'req-12',
      '--session',
      's-12',
      '--project',
      root,
      '--strategy',
      'max-cycles',
      '--max-cycles',
      '2',
      '--force',
      '--json'
    ]);
    expect(result.exitCode).toBe(0);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope.data.overwritten).toBe(true);
    expect(envelope.data.spec?.termination).toEqual({ strategy: 'max-cycles', maxCycles: 2 });
    expect(readFileSync(specFilePath(root, 's-12', 'req-12'), 'utf8')).toContain('maxCycles: 2');
  });

  it('when the rid fails spec lint, should refuse to write with SPEC_LINT_FAILED', async () => {
    // given: an invalid rid containing uppercase and underscore
    // when: loop spec bootstrap runs with --json
    // then: SPEC_LINT_FAILED lists the rid error and no file is written
    const root = makeRoot();
    const result = await runSpec('bootstrap', [
      'Bad_Rid',
      '--session',
      's-13',
      '--project',
      root,
      '--json'
    ]);
    expect(result.exitCode).toBe(1);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'loop.spec.bootstrap',
      code: 'SPEC_LINT_FAILED',
      data: { rid: 'Bad_Rid' }
    });
    expect(envelope.message).toContain('rid "Bad_Rid" must match');
    expect(existsSync(specFilePath(root, 's-13', 'Bad_Rid'))).toBe(false);
  });

  it('when the session id is unsafe, should wrap the throw as LOOP_SPEC_BOOTSTRAP_FAILED', async () => {
    // given: a traversal-shaped session id
    // when: loop spec bootstrap runs with --json
    // then: the thrown guard error becomes the bootstrap failure envelope
    const root = makeRoot();
    const result = await runSpec('bootstrap', [
      'req-14',
      '--session',
      '../evil',
      '--project',
      root,
      '--json'
    ]);
    expect(result.exitCode).toBe(1);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'loop.spec.bootstrap',
      code: 'LOOP_SPEC_BOOTSTRAP_FAILED',
      data: { rid: 'req-14' }
    });
    expect(envelope.message).toContain('Invalid session id');
  });

  it('when --project is omitted and findProjectRoot succeeds, should write under that root', async () => {
    // given: findProjectRoot is mocked to return a temp root
    // when: loop spec bootstrap runs without --project
    // then: the written path sits inside the discovered root
    const root = makeRoot();
    control.projectRootOverride = root;
    const result = await runSpec('bootstrap', ['req-15', '--session', 's-15', '--json']);
    expect(result.exitCode).toBe(0);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope.data.projectRoot).toBe(root);
    expect(envelope.data.path).toBe(specFilePath(root, 's-15', 'req-15'));
  });
  it('when --project is omitted and findProjectRoot returns null, should fall back to cwd before the unsafe session guard', async () => {
    // given: findProjectRoot is mocked to return null and the session id is unsafe
    // when: loop spec bootstrap runs without --project
    // then: spec path resolution throws and the failure envelope is LOOP_SPEC_BOOTSTRAP_FAILED
    control.projectRootOverride = null;
    const result = await runSpec('bootstrap', ['req-16', '--session', '../evil', '--json']);
    expect(result.exitCode).toBe(1);
    expect(parseEnvelope(result.stdout).code).toBe('LOOP_SPEC_BOOTSTRAP_FAILED');
  });
});
