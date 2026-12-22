// tests/unit/cli/commands/loop-eval-spec-commands.test.ts
//
// `peaks loop spec show` CLI: spec resolution, missing-spec failures,
// lint-failure surfacing, origin overrides, project-root fallback, JSON vs
// human output and unexpected-error envelopes. Bootstrap integration lives in
// loop-eval-spec-bootstrap-commands.test.ts.
//
// Dimensions covered: behavior, render, a11y (integration omitted: covered by
// loop-eval-spec-bootstrap-commands.test.ts).

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  'tests/unit/cli/commands/loop-eval-spec-commands.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'bootstrap write integration lives in loop-eval-spec-bootstrap-commands.test.ts'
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

function writeSpec(root: string, sid: string, rid: string, raw: string): string {
  const dir = join(root, '.peaks', '_runtime', sid, 'loop', rid);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'spec.yaml');
  writeFileSync(file, raw, 'utf8');
  return file;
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

describe('(behavior) loop spec show', () => {
  it('when no spec exists, should fail with SPEC_NOT_FOUND and a bootstrap hint', async () => {
    // given: a temp project with no spec for req-1
    // when: loop spec show runs with --json
    // then: SPEC_NOT_FOUND names the expected path and prints a bootstrap next action
    const root = makeRoot();
    const result = await runSpec('show', [
      'req-1',
      '--session',
      's-1',
      '--project',
      root,
      '--json'
    ]);
    expect(result.exitCode).toBe(1);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'loop.spec.show',
      code: 'SPEC_NOT_FOUND',
      data: { rid: 'req-1', sessionId: 's-1' }
    });
    expect(envelope.message).toBe('no spec.yaml at .peaks/_runtime/s-1/loop/req-1/spec.yaml');
    expect(envelope.nextActions).toEqual([
      `Create one via \`peaks loop spec bootstrap req-1 --session s-1 --project ${root}\`.`
    ]);
  });

  it('when a spec exists, should return its origin, parsed spec and lint report', async () => {
    // given: a project whose spec was bootstrapped
    // when: loop spec show runs with --json
    // then: the envelope carries the project origin and a clean lint report
    const root = makeRoot();
    await runSpec('bootstrap', ['req-2', '--session', 's-2', '--project', root, '--json']);
    const result = await runSpec('show', [
      'req-2',
      '--session',
      's-2',
      '--project',
      root,
      '--json'
    ]);
    expect(result.exitCode).toBe(0);
    const envelope = parseEnvelope(result.stdout);
    const path = specFilePath(root, 's-2', 'req-2');
    expect(envelope).toMatchObject({
      ok: true,
      command: 'loop.spec.show',
      data: {
        rid: 'req-2',
        sessionId: 's-2',
        projectRoot: root,
        origin: { kind: 'project', path },
        lint: { ok: true, errors: [], warnings: [] }
      }
    });
    expect(envelope.data.spec?.termination.strategy).toBe('monotonic-violation');
    expect(envelope.nextActions).toEqual([
      `Edit \`${path}\` and re-run \`peaks loop spec lint <file>\`.`
    ]);
  });

  it('when the spec fails lint, should still print the report but exit 1', async () => {
    // given: a spec whose SLA names an undeclared evaluator
    // when: loop spec show runs with --json
    // then: lint.ok is false, the error is listed, and the process exits 1
    const root = makeRoot();
    writeSpec(
      root,
      's-3',
      'req-3',
      '---\nschemaVersion: 1\nevaluators:\n  - kind: karpathy\nsla:\n  - evaluator: code-review, maxScore: 0.7\ntermination:\n  strategy: manual\n'
    );
    const result = await runSpec('show', [
      'req-3',
      '--session',
      's-3',
      '--project',
      root,
      '--json'
    ]);
    expect(result.exitCode).toBe(1);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.lint?.ok).toBe(false);
    expect(envelope.data.lint?.errors).toContain(
      'sla.evaluator "code-review" is not declared in evaluators[]'
    );
  });

  it('when a missing spec resolves from a non-missing origin, should name the path as unknown', async () => {
    // given: resolveLoopSpec returns a null spec with a project origin
    // when: loop spec show runs with --json
    // then: the message falls back to the unknown path wording
    const root = makeRoot();
    control.resolveNullOrigin = { kind: 'project', path: '/somewhere/spec.yaml' };
    const result = await runSpec('show', [
      'req-4',
      '--session',
      's-4',
      '--project',
      root,
      '--json'
    ]);
    expect(result.exitCode).toBe(1);
    expect(parseEnvelope(result.stdout).message).toBe('no spec.yaml at unknown');
  });

  it('when the resolved origin is not project, should emit the generic edit hint', async () => {
    // given: a valid spec whose resolved origin is reported as global
    // when: loop spec show runs with --json
    // then: the next action falls back to the <spec> placeholder
    const root = makeRoot();
    await runSpec('bootstrap', ['req-5', '--session', 's-5', '--project', root, '--json']);
    control.resolveOriginOverride = 'global';
    const result = await runSpec('show', [
      'req-5',
      '--session',
      's-5',
      '--project',
      root,
      '--json'
    ]);
    expect(result.exitCode).toBe(0);
    expect(parseEnvelope(result.stdout).nextActions).toEqual([
      'Edit `<spec>` and re-run `peaks loop spec lint <file>`.'
    ]);
  });

  it('when resolveLoopSpec throws, should print LOOP_SPEC_SHOW_FAILED and exit 1', async () => {
    // given: resolveLoopSpec throws an unexpected error
    // when: loop spec show runs with --json
    // then: the failure envelope carries the error message and rid
    const root = makeRoot();
    control.throwResolve = true;
    const result = await runSpec('show', [
      'req-6',
      '--session',
      's-6',
      '--project',
      root,
      '--json'
    ]);
    expect(result.exitCode).toBe(1);
    expect(parseEnvelope(result.stdout)).toMatchObject({
      ok: false,
      command: 'loop.spec.show',
      code: 'LOOP_SPEC_SHOW_FAILED',
      message: 'resolve boom',
      data: { rid: 'req-6' }
    });
  });

  it('when --project is omitted and findProjectRoot succeeds, should resolve against that root', async () => {
    // given: findProjectRoot is mocked to return a temp root
    // when: loop spec show runs without --project
    // then: the bootstrap hint uses the discovered root
    const root = makeRoot();
    control.projectRootOverride = root;
    const result = await runSpec('show', ['req-7', '--session', 's-7', '--json']);
    expect(result.exitCode).toBe(1);
    expect(parseEnvelope(result.stdout).nextActions[0]).toContain(`--project ${root}`);
  });

  it('when --project is omitted and findProjectRoot returns null, should fall back to cwd', async () => {
    // given: findProjectRoot is mocked to return null
    // when: loop spec show runs without --project
    // then: the command still resolves and reports SPEC_NOT_FOUND
    control.projectRootOverride = null;
    const result = await runSpec('show', ['req-missing-cwd-xyz', '--session', 's-8', '--json']);
    expect(result.exitCode).toBe(1);
    expect(parseEnvelope(result.stdout).code).toBe('SPEC_NOT_FOUND');
  });
});

describe('(render) human-readable spec output', () => {
  it('when show runs without --json on a missing spec, should print instructions on stdout nothing to stderr', async () => {
    // given: a temp project with no spec
    // when: loop spec show runs without --json
    // then: stderr carries the failure code and bootstrap hint
    const root = makeRoot();
    const result = await runSpec('show', ['req-r1', '--session', 's-r1', '--project', root]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('SPEC_NOT_FOUND:');
    expect(result.stderr).toContain(
      `- Create one via \`peaks loop spec bootstrap req-r1 --session s-r1 --project ${root}\`.`
    );
  });

  it('when bootstrap runs without --json, should print the data block and next actions', async () => {
    // given: a temp project
    // when: loop spec bootstrap runs without --json
    // then: stdout carries the data JSON and both next: lines
    const root = makeRoot();
    const result = await runSpec('bootstrap', ['req-r2', '--session', 's-r2', '--project', root]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('"rid": "req-r2"');
    expect(result.stdout).toContain('next: Run `peaks loop spec lint');
    expect(result.stderr).toBe('');
  });
});

describe('(a11y) human-facing failure output', () => {
  it('when resolveLoopSpec throws without --json, should print LOOP_SPEC_SHOW_FAILED on stderr', async () => {
    // given: resolveLoopSpec throws
    // when: loop spec show runs without --json
    // then: stderr carries the code, message and hint while exiting 1
    const root = makeRoot();
    control.throwResolve = true;
    const result = await runSpec('show', ['req-a1', '--session', 's-a1', '--project', root]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('LOOP_SPEC_SHOW_FAILED: resolve boom');
    expect(result.stderr).toContain('- Verify the rid and session binding.');
  });

  it('when bootstrap throws on an unsafe session without --json, should print the code and hint', async () => {
    // given: an unsafe session id
    // when: loop spec bootstrap runs without --json
    // then: stderr carries LOOP_SPEC_BOOTSTRAP_FAILED and its hint
    const root = makeRoot();
    const result = await runSpec('bootstrap', [
      'req-a2',
      '--session',
      'bad/sid',
      '--project',
      root
    ]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('LOOP_SPEC_BOOTSTRAP_FAILED:');
    expect(result.stderr).toContain('- Verify the rid, session, and strategy flag.');
  });
});
