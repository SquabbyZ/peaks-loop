// tests/unit/cli/commands/workflow-plan-helpers.test.ts
//
// The planning helpers shared by the workflow commands: workspace context
// readers, the context pre-step, doc fetcher construction, max-workers and
// code-mode validation, and goal validation.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

declareDimensions('tests/unit/cli/commands/workflow-plan-helpers.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const control = vi.hoisted(() => ({
  findRoot: null as string | null,
  findRootThrows: false,
  sessionId: null as string | null,
  sessionIdThrows: false,
  sessionDir: '/tmp/session-dir',
  workspace: null as unknown,
  workspaceThrows: false,
  artifactPath: '/tmp/artifact-root',
  artifactCalls: [] as unknown[],
  buildContextCalls: [] as unknown[],
  buildContextShouldFail: false,
  buildContextError: null as unknown
}));

vi.mock('../../../../src/services/config/config-safety.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/config/config-safety.js')>();
  return {
    ...actual,
    findProjectRoot: () => {
      if (control.findRootThrows) throw new Error('find root boom');
      return control.findRoot;
    }
  };
});

vi.mock('../../../../src/services/session/session-manager.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/session/session-manager.js')>();
  return {
    ...actual,
    getSessionId: () => {
      if (control.sessionIdThrows) throw new Error('session boom');
      return control.sessionId;
    }
  };
});

vi.mock('../../../../src/services/session/getSessionDir.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/session/getSessionDir.js')>();
  return {
    ...actual,
    getSessionDir: () => control.sessionDir
  };
});

vi.mock('../../../../src/services/config/config-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/config/config-service.js')>();
  return {
    ...actual,
    getWorkspaceConfigForPath: () => {
      if (control.workspaceThrows) throw new Error('workspace boom');
      return control.workspace as ReturnType<typeof actual.getWorkspaceConfigForPath>;
    }
  };
});

vi.mock('../../../../src/services/artifacts/workspace-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/artifacts/workspace-service.js')
    >();
  return {
    ...actual,
    getLocalArtifactPath: (workspace: Parameters<typeof actual.getLocalArtifactPath>[0]) => {
      control.artifactCalls.push(workspace);
      return control.artifactPath;
    }
  };
});

vi.mock('../../../../src/services/context/context-builder.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/context/context-builder.js')>();
  return {
    ...actual,
    buildContext: async (input: Parameters<typeof actual.buildContext>[0]) => {
      control.buildContextCalls.push(input);
      if (control.buildContextShouldFail) throw control.buildContextError;
      return {} as Awaited<ReturnType<typeof actual.buildContext>>;
    }
  };
});

import {
  buildDocFetcher,
  ensureContextForRd,
  getCurrentWorkspaceContext,
  getWorkflowWorkspaceContext,
  parseCodeMode,
  parseMaxWorkers,
  validatePlanningInput
} from '../../../../src/cli/commands/workflow-plan-helpers.js';

type Envelope = { ok: boolean; code?: string; message?: string; nextActions: string[] };

const roots: string[] = [];
let savedExitCode: typeof process.exitCode;
let savedCwd = '';
let stderrSpy: ReturnType<typeof vi.spyOn>;

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-workflow-helpers-'));
  roots.push(root);
  return root;
}

function parseEnvelope(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  savedCwd = process.cwd();
  process.exitCode = undefined;
  control.findRoot = null;
  control.findRootThrows = false;
  control.sessionId = null;
  control.sessionIdThrows = false;
  control.sessionDir = '/tmp/session-dir';
  control.workspace = null;
  control.workspaceThrows = false;
  control.artifactPath = '/tmp/artifact-root';
  control.artifactCalls = [];
  control.buildContextCalls = [];
  control.buildContextShouldFail = false;
  control.buildContextError = null;
  stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
});

afterEach(() => {
  process.exitCode = savedExitCode;
  if (process.cwd() !== savedCwd) process.chdir(savedCwd);
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('Scenario: integration — doc cache fetcher and context pre-step', () => {
  it('when a cached doc exists, should return its content and null when missing', async () => {
    // given: a temp workspace holding one cached doc under the session runtime
    // when: the built doc fetcher requests the cached and a missing dependency
    // then: the cached content is returned and the missing one resolves null
    const root = makeRoot();
    const cacheDir = join(root, '.peaks', '_runtime', 'sid-1', 'doc-cache');
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(join(cacheDir, 'dep@1.0.md'), 'cached body', 'utf8');
    process.chdir(root);
    const fetcher = buildDocFetcher('sid-1');
    await expect(fetcher('dep', '1.0')).resolves.toEqual({
      version: '1.0',
      excerpt: 'cached body'
    });
    await expect(fetcher('missing', '1.0')).resolves.toBeNull();
  });

  it('when buildContext succeeds, should forward the fixed rd inputs', async () => {
    // given: a mocked context builder that resolves
    // when: ensureContextForRd runs
    // then: the builder receives the goal, project, rd audience and out path
    await ensureContextForRd('ship the feature', '/project', 'sid-9');
    expect(control.buildContextCalls).toHaveLength(1);
    expect(control.buildContextCalls[0]).toMatchObject({
      goal: 'ship the feature',
      project: '/project',
      audience: 'peaks-rd',
      depsMode: 'locked',
      docBudgetTokens: 8000,
      out: '.peaks/_runtime/sid-9/context.json'
    });
    expect(typeof (control.buildContextCalls[0] as { fetcher: unknown }).fetcher).toBe('function');
    expect(stderrSpy).not.toHaveBeenCalled();
  });

  it('when buildContext fails with an Error, should warn and keep going', async () => {
    // given: a context builder that throws an Error
    // when: ensureContextForRd runs
    // then: the error message is written to stderr and the promise resolves
    control.buildContextShouldFail = true;
    control.buildContextError = new Error('collector exploded');
    await expect(ensureContextForRd('goal', '/project', 'sid-1')).resolves.toBeUndefined();
    expect(stderrSpy).toHaveBeenCalledWith(
      '[peaks-context] rd pre-step skipped: collector exploded\n'
    );
  });

  it('when buildContext fails with a non-Error, should warn with the generic message', async () => {
    // given: a context builder that rejects with a plain string
    // when: ensureContextForRd runs
    // then: stderr names the generic context build failure
    control.buildContextShouldFail = true;
    control.buildContextError = 'plain failure';
    await ensureContextForRd('goal', '/project', 'sid-1');
    expect(stderrSpy).toHaveBeenCalledWith(
      '[peaks-context] rd pre-step skipped: unknown context build failure\n'
    );
  });
});

describe('Scenario: behavior — workspace context readers', () => {
  it('when a session is bound, should return the session id and directory', () => {
    // given: a project root and an active session id
    // when: getCurrentWorkspaceContext runs
    // then: the session fields are returned
    control.findRoot = '/project';
    control.sessionId = 'sid-1';
    control.sessionDir = '/project/.peaks/_runtime/sid-1';
    expect(getCurrentWorkspaceContext()).toEqual({
      sessionId: 'sid-1',
      sessionDir: '/project/.peaks/_runtime/sid-1'
    });
  });

  it('when no session is bound, should return an empty context', () => {
    // given: findProjectRoot returning null and getSessionId returning null
    // when: getCurrentWorkspaceContext runs
    // then: it falls back to cwd and returns an empty object
    expect(getCurrentWorkspaceContext()).toEqual({});
  });

  it('when reading the session throws, should return an empty context', () => {
    // given: getSessionId throwing an error
    // when: getCurrentWorkspaceContext runs
    // then: the error is swallowed into an empty context
    control.findRoot = '/project';
    control.sessionIdThrows = true;
    expect(getCurrentWorkspaceContext()).toEqual({});
  });

  it('when a workspace covers the path, should include the workspace and artifact path', () => {
    // given: a workspace config matched for the project root
    // when: getWorkflowWorkspaceContext runs
    // then: the workspace and its local artifact path are returned
    const workspace = { workspaceId: 'ws-1', rootPath: '/project' };
    control.findRoot = '/project';
    control.workspace = workspace;
    control.artifactPath = '/project/.peaks/artifacts';
    expect(getWorkflowWorkspaceContext()).toEqual({
      projectRoot: '/project',
      workspace,
      artifactWorkspacePath: '/project/.peaks/artifacts'
    });
    expect(control.artifactCalls).toEqual([workspace]);
  });

  it('when no workspace matches, should return only the project root', () => {
    // given: no workspace matched and findProjectRoot returning null
    // when: getWorkflowWorkspaceContext runs
    // then: the cwd project root is returned without workspace fields
    expect(getWorkflowWorkspaceContext()).toEqual({ projectRoot: process.cwd() });
  });

  it('when reading the workspace config throws, should return an empty context', () => {
    // given: getWorkspaceConfigForPath throwing
    // when: getWorkflowWorkspaceContext runs
    // then: the error is swallowed into an empty object
    control.findRoot = '/project';
    control.workspaceThrows = true;
    expect(getWorkflowWorkspaceContext()).toEqual({});
  });
});

describe('Scenario: a11y — planning input validation', () => {
  it('when max-workers is a positive integer, should return it', () => {
    // given: a valid positive integer string
    // when: parseMaxWorkers runs
    // then: the number is returned without touching output or exit code
    const { io, captured } = makeCapturedIo();
    expect(parseMaxWorkers(io, 'workflow.plan', '4', true)).toBe(4);
    expect(captured.text()).toBe('');
    expect(process.exitCode).toBeUndefined();
  });

  it('when max-workers is not numeric, should reject with INVALID_MAX_WORKERS', () => {
    // given: a non-numeric max-workers value and JSON mode
    // when: parseMaxWorkers runs
    // then: it returns null, prints the failure code and exits 1
    const { io, captured } = makeCapturedIo();
    expect(parseMaxWorkers(io, 'workflow.plan', 'abc', true)).toBeNull();
    expect(parseEnvelope(captured)).toMatchObject({ ok: false, code: 'INVALID_MAX_WORKERS' });
    expect(process.exitCode).toBe(1);
  });

  it('when max-workers is zero, should reject as not positive', () => {
    // given: the integer zero
    // when: parseMaxWorkers runs
    // then: it returns null and exits 1
    const { io } = makeCapturedIo();
    expect(parseMaxWorkers(io, 'workflow.plan', '0', true)).toBeNull();
    expect(process.exitCode).toBe(1);
  });

  it('when the goal is blank, should throw and otherwise accept it', () => {
    // given: a whitespace-only goal and a real goal
    // when: validatePlanningInput runs on each
    // then: the blank goal throws and the real goal passes
    expect(() => validatePlanningInput('   ')).toThrow('Goal must be non-empty');
    expect(() => validatePlanningInput('ship it')).not.toThrow();
  });

  it('when --code-mode is used outside code mode, should reject it', () => {
    // given: mode product with a codeMode flag and JSON output
    // when: parseCodeMode runs
    // then: CODE_MODE_REQUIRES_CODE_WORKFLOW is printed and null is returned
    const { io, captured } = makeCapturedIo();
    expect(
      parseCodeMode(io, 'workflow.route', 'product', { codeMode: 'guided', asJson: true })
    ).toBeNull();
    expect(parseEnvelope(captured).code).toBe('CODE_MODE_REQUIRES_CODE_WORKFLOW');
    expect(process.exitCode).toBe(1);
  });

  it('when code mode is absent or has no codeMode value, should return undefined', () => {
    // given: product mode without codeMode and code mode without codeMode
    // when: parseCodeMode runs on both
    // then: neither prints anything and both return undefined
    const { io, captured } = makeCapturedIo();
    expect(
      parseCodeMode(io, 'workflow.route', 'product', { codeMode: undefined, asJson: true })
    ).toBeUndefined();
    expect(
      parseCodeMode(io, 'workflow.route', 'code', { codeMode: undefined, asJson: true })
    ).toBeUndefined();
    expect(captured.text()).toBe('');
  });

  it('when --code-mode has an unsupported value, should print UNSUPPORTED_CODE_MODE', () => {
    // given: mode code with an unrecognised codeMode
    // when: parseCodeMode runs
    // then: the unsupported code is printed and null is returned
    const { io, captured } = makeCapturedIo();
    expect(
      parseCodeMode(io, 'workflow.route', 'code', { codeMode: 'yolo', asJson: true })
    ).toBeNull();
    expect(parseEnvelope(captured).code).toBe('UNSUPPORTED_CODE_MODE');
    expect(process.exitCode).toBe(1);
  });

  it('when --code-mode is supported, should return the mode', () => {
    // given: mode code with the guided code mode
    // when: parseCodeMode runs
    // then: guided is returned and no envelope is printed
    const { io, captured } = makeCapturedIo();
    expect(parseCodeMode(io, 'workflow.route', 'code', { codeMode: 'guided', asJson: true })).toBe(
      'guided'
    );
    expect(captured.text()).toBe('');
    expect(process.exitCode).toBeUndefined();
  });
});
