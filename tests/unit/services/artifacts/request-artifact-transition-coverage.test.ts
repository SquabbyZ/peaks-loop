// tests/unit/services/artifacts/request-artifact-transition-coverage.test.ts
//
// Behaviour + branch coverage for `transitionRequestArtifact`: option
// validation, artifact resolution with/without a session id, the gate order
// (state order, prerequisites, type sanity, lint, RD gates), the
// `--allow-incomplete` bypass, clock/createdAt/reason note composition, and
// the on-disk status rewrite. Real temp projects, including one real git repo
// for the type-sanity mismatch arm.
//
// Dimensions covered: behavior, integration, render, a11y.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { transitionRequestArtifact } from '../../../../src/services/artifacts/request-artifact-transition.js';
import {
  LintGateError,
  PrerequisitesNotSatisfiedError,
  TypeSanityViolationError
} from '../../../../src/services/artifacts/request-artifact-state-helpers.js';
import type { RequestArtifactRole } from '../../../../src/services/artifacts/artifact-templates.js';
import type { RequestArtifactState } from '../../../../src/services/artifacts/request-artifact-state-helpers.js';
import { NOT_A_GIT_REPOSITORY_WARNING } from '../../../../src/services/artifacts/rd-transition-git-skip.js';

declareDimensions('tests/unit/services/artifacts/request-artifact-transition-coverage.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SESSION_ID = '2026-12-23-session-transition';
const RID = 'rid-transition';
const TS = '2026-12-23T01:02:03.000Z';
const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeRoot(prefix = 'peaks-transition-'): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function seed(
  root: string,
  role: RequestArtifactRole,
  options: {
    state: string;
    type?: string | null;
    created?: string | null;
    prose?: string;
    rid?: string;
  }
): string {
  const lines = ['# Request fixture', '', `- session: ${SESSION_ID}`];
  if (options.created !== null && options.created !== undefined) {
    lines.push(`- created: ${options.created}`);
  }
  if (options.type !== null) lines.push(`- type: ${options.type ?? 'docs'}`);
  lines.push(
    '',
    '## Status',
    '',
    `- state: ${options.state}`,
    '',
    '## Notes',
    '',
    options.prose ?? 'Concrete behavior notes.'
  );
  const path = join(
    root,
    '.peaks',
    '_runtime',
    SESSION_ID,
    role,
    'requests',
    `001-${options.rid ?? RID}.md`
  );
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, lines.join('\n'), 'utf8');
  return path;
}

function initGitRepo(root: string): void {
  const git = (...args: string[]): void => {
    execFileSync('git', ['-C', root, ...args], { stdio: 'pipe', windowsHide: true });
  };
  git('init', '-q');
  git('config', 'user.email', 'fixture@example.invalid');
  git('config', 'user.name', 'fixture');
  git('config', 'commit.gpgsign', 'false');
  writeFileSync(join(root, 'README.md'), '# fixture\n', 'utf8');
  git('add', 'README.md');
  git('commit', '-q', '-m', 'init');
}

describe('Scenario: behavior — option validation rejects malformed requests', () => {
  it('when the role is unknown, should throw naming the expected roles', async () => {
    // given: a transition request with an unknown role
    // when: transitionRequestArtifact runs
    // then: it rejects before touching the filesystem
    const root = makeRoot();
    await expect(
      transitionRequestArtifact({
        role: 'bogus' as unknown as RequestArtifactRole,
        requestId: RID,
        projectRoot: root,
        newState: 'draft'
      })
    ).rejects.toThrow('Invalid role: bogus (expected prd, ui, rd, qa, sc, design)');
  });

  it('when the request id is malformed, should throw naming the id', async () => {
    // given: a transition request whose request id carries a space
    // when: transitionRequestArtifact runs
    // then: it rejects with the request-id format error
    const root = makeRoot();
    await expect(
      transitionRequestArtifact({
        role: 'prd',
        requestId: 'bad id',
        projectRoot: root,
        newState: 'draft'
      })
    ).rejects.toThrow(
      'Invalid request id: bad id (expected letters, digits, dots, underscores, or dashes)'
    );
  });

  it('when the state is not allowed for the role, should throw listing the allowed states', async () => {
    // given: a prd transition to an rd-only state
    // when: transitionRequestArtifact runs
    // then: it rejects with the allowed-state list
    const root = makeRoot();
    await expect(
      transitionRequestArtifact({
        role: 'prd',
        requestId: RID,
        projectRoot: root,
        newState: 'implemented' as RequestArtifactState
      })
    ).rejects.toThrow(
      'Invalid state for role prd: implemented (expected one of draft, confirmed-by-user, handed-off, blocked)'
    );
  });

  it('when the artifact is missing, should return null with or without a session id', async () => {
    // given: empty project roots with and without an explicit session id
    // when: transitionRequestArtifact resolves the missing artifact
    // then: both lookups return null
    const root = makeRoot();
    const withSession = await transitionRequestArtifact({
      role: 'prd',
      requestId: 'rid-missing',
      projectRoot: root,
      sessionId: SESSION_ID,
      newState: 'confirmed-by-user'
    });
    const withoutSession = await transitionRequestArtifact({
      role: 'prd',
      requestId: 'rid-missing',
      projectRoot: root,
      newState: 'confirmed-by-user'
    });
    expect(withSession).toBeNull();
    expect(withoutSession).toBeNull();
  });
});

describe('Scenario: integration — successful transitions rewrite the status block', () => {
  it('when a prd draft is confirmed with a clock and reason, should update the file and result', async () => {
    // given: a clean prd draft with a created line and an explicit session id
    // when: transitionRequestArtifact confirms it with a fixed clock and reason
    // then: state, note, timestamp, metadata and on-disk content all agree
    const root = makeRoot();
    const path = seed(root, 'prd', {
      state: 'draft',
      type: 'docs',
      created: '2026-12-20T00:00:00.000Z'
    });
    const result = await transitionRequestArtifact({
      role: 'prd',
      requestId: RID,
      projectRoot: root,
      sessionId: SESSION_ID,
      newState: 'confirmed-by-user',
      clock: () => TS,
      reason: 'approved by owner'
    });
    expect(result).not.toBeNull();
    expect(result).toMatchObject({
      state: 'confirmed-by-user',
      previousState: 'draft',
      createdAt: '2026-12-20T00:00:00.000Z',
      requestType: 'docs',
      requestTypeSource: 'declared'
    });
    expect(result?.content).toContain('- state: confirmed-by-user');
    expect(result?.content).toContain(`- last update: ${TS}`);
    expect(result?.content).toContain(`- transition note (${TS}): approved by owner`);
    expect(readFileSync(path, 'utf8')).toBe(result?.content);
  });

  it('when session id, clock, reason and created are absent, should use defaults and scan runtime', async () => {
    // given: a clean prd draft with no created line, resolved by scanning runtime
    // when: transitionRequestArtifact confirms it with no optional inputs
    // then: it finds the artifact, stamps a default clock and adds no note
    const root = makeRoot();
    seed(root, 'prd', { state: 'draft', type: 'docs', created: null });
    const result = await transitionRequestArtifact({
      role: 'prd',
      requestId: RID,
      projectRoot: root,
      newState: 'confirmed-by-user'
    });
    expect(result?.state).toBe('confirmed-by-user');
    expect(result?.previousState).toBe('draft');
    expect('createdAt' in (result ?? {})).toBe(false);
    expect(result?.content).toContain('- last update: ');
    expect(result?.content).not.toContain('transition note');
    expect(result?.content).toMatch(/- last update: \d{4}-\d{2}-\d{2}T/);
  });

  it('when the reason is an empty string, should omit the transition note', async () => {
    // given: a clean prd draft and an empty reason string
    // when: transitionRequestArtifact confirms it with clock and empty reason
    // then: the status is rewritten without a transition note
    const root = makeRoot();
    seed(root, 'prd', { state: 'draft', type: 'docs', created: null });
    const result = await transitionRequestArtifact({
      role: 'prd',
      requestId: RID,
      projectRoot: root,
      sessionId: SESSION_ID,
      newState: 'confirmed-by-user',
      clock: () => TS,
      reason: ''
    });
    expect(result?.state).toBe('confirmed-by-user');
    expect(result?.content).toContain(`- last update: ${TS}`);
    expect(result?.content).not.toContain('transition note');
  });
});

describe('Scenario: behavior — prerequisite, lint and type-sanity gates', () => {
  it('when a prerequisite is missing, should refuse and leave the artifact unchanged', async () => {
    // given: a qa artifact at running with no test-cases or test-report prerequisites
    // when: transitionRequestArtifact moves it to verdict-issued without the bypass
    // then: it throws PrerequisitesNotSatisfiedError and the file stays at running
    const root = makeRoot();
    const path = seed(root, 'qa', { state: 'running', type: null });
    let caught: unknown;
    try {
      await transitionRequestArtifact({
        role: 'qa',
        requestId: RID,
        projectRoot: root,
        sessionId: SESSION_ID,
        newState: 'verdict-issued'
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(PrerequisitesNotSatisfiedError);
    const error = caught as PrerequisitesNotSatisfiedError;
    expect(error.code).toBe('PREREQUISITES_MISSING');
    expect(error.role).toBe('qa');
    expect(error.newState).toBe('verdict-issued');
    expect(error.missing.length).toBeGreaterThan(0);
    expect(error.warnings).toEqual([]);
    expect(readFileSync(path, 'utf8')).toContain('- state: running');
  });

  it('when the bypass is set, should pass missing prerequisites and record the bypass', async () => {
    // given: the same qa artifact without its prerequisites
    // when: transitionRequestArtifact moves it with --allow-incomplete and a reason
    // then: it succeeds, records the bypassed result, and writes the combined note
    const root = makeRoot();
    seed(root, 'qa', { state: 'running', type: null });
    const result = await transitionRequestArtifact({
      role: 'qa',
      requestId: RID,
      projectRoot: root,
      sessionId: SESSION_ID,
      newState: 'verdict-issued',
      allowIncomplete: true,
      reason: 'force qa',
      clock: () => TS
    });
    expect(result?.state).toBe('verdict-issued');
    expect(result?.previousState).toBe('running');
    expect(result?.requestTypeSource).toBe('default');
    expect(result?.bypassedPrerequisites?.ok).toBe(false);
    expect(result?.bypassedPrerequisites?.missing.length).toBeGreaterThan(0);
    expect(result?.content).toContain('force qa | bypassed prerequisites (');
  });

  it('when lint finds an error leaving draft, should throw LintGateError with the findings', async () => {
    // given: a prd draft carrying an unfilled placeholder line
    // when: transitionRequestArtifact confirms it without the bypass
    // then: it throws LintGateError naming the path and leaves the file untouched
    const root = makeRoot();
    const path = seed(root, 'prd', {
      state: 'draft',
      type: 'docs',
      created: null,
      prose: '<unfilled>'
    });
    let caught: unknown;
    try {
      await transitionRequestArtifact({
        role: 'prd',
        requestId: RID,
        projectRoot: root,
        sessionId: SESSION_ID,
        newState: 'confirmed-by-user'
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(LintGateError);
    const error = caught as LintGateError;
    expect(error.code).toBe('LINT_GATE_FAILED');
    expect(error.path).toBe(path);
    expect(error.errorCount).toBeGreaterThan(0);
    expect(error.findings.some((finding) => finding.reason.includes('placeholder'))).toBe(true);
    expect(error.message).toContain('Fix lint errors or use --allow-incomplete to bypass.');
    expect(readFileSync(path, 'utf8')).toContain('- state: draft');
  });

  it('when the bypass is set on a draft, should skip the lint gate and forward jump', async () => {
    // given: a prd draft with a placeholder and missing handoff prerequisites
    // when: transitionRequestArtifact jumps to handed-off with --allow-incomplete
    // then: the order, prerequisite and lint gates are bypassed together
    const root = makeRoot();
    seed(root, 'prd', { state: 'draft', type: null, created: null, prose: '<unfilled>' });
    const result = await transitionRequestArtifact({
      role: 'prd',
      requestId: RID,
      projectRoot: root,
      sessionId: SESSION_ID,
      newState: 'handed-off',
      allowIncomplete: true,
      reason: 'bypass all',
      clock: () => TS
    });
    expect(result?.state).toBe('handed-off');
    expect(result?.previousState).toBe('draft');
    expect(result?.bypassedPrerequisites).toBeDefined();
    expect(result?.content).toContain('bypass all | bypassed prerequisites (');
    expect(result?.content).toContain('<unfilled>');
  });

  it('when type sanity is consistent on a non-git project, should allow the prd handoff', async () => {
    // given: a prd at confirmed-by-user in a project without git
    // when: transitionRequestArtifact hands off with a type-sanity check
    // then: the skipped git check reads as consistent and the move lands
    const root = makeRoot();
    seed(root, 'prd', { state: 'confirmed-by-user', type: 'docs', created: null });
    const result = await transitionRequestArtifact({
      role: 'prd',
      requestId: RID,
      projectRoot: root,
      sessionId: SESSION_ID,
      newState: 'handed-off',
      allowIncomplete: true,
      typeSanityCheck: { projectRoot: root, declaredType: 'docs' },
      clock: () => TS
    });
    expect(result?.state).toBe('handed-off');
    expect(result?.previousState).toBe('confirmed-by-user');
  });

  it('when type sanity disagrees with a real git diff, should throw TypeSanityViolationError', async () => {
    // given: a git repo with an untracked docs file and a prd declaring feature
    // when: transitionRequestArtifact hands off with that type-sanity check
    // then: it refuses and leaves the artifact at confirmed-by-user
    const root = makeRoot('peaks-transition-git-');
    initGitRepo(root);
    const path = seed(root, 'prd', {
      state: 'confirmed-by-user',
      type: 'feature',
      created: null
    });
    mkdirSync(join(root, 'docs'), { recursive: true });
    writeFileSync(join(root, 'docs', 'guide.md'), '# guide\n', 'utf8');
    let caught: unknown;
    try {
      await transitionRequestArtifact({
        role: 'prd',
        requestId: RID,
        projectRoot: root,
        sessionId: SESSION_ID,
        newState: 'handed-off',
        allowIncomplete: true,
        typeSanityCheck: { projectRoot: root, declaredType: 'feature' },
        clock: () => TS
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(TypeSanityViolationError);
    const error = caught as TypeSanityViolationError;
    expect(error.code).toBe('TYPE_SANITY_VIOLATION');
    expect(error.declaredType).toBe('feature');
    expect(error.suggestedTypes).toEqual(['docs']);
    expect(error.rationale).toContain('disagrees with the changed files');
    expect(readFileSync(path, 'utf8')).toContain('- state: confirmed-by-user');
  });
});

describe('Scenario: integration — RD gates run only for RD gate phases', () => {
  it('when role is rd and a type check is supplied, should skip the prd-only type gate', async () => {
    // given: an rd at spec-locked in a non-git project with a type-sanity check
    // when: transitionRequestArtifact moves it to implemented
    // then: the prd-only type gate is skipped and the non-git RD skip note is written
    const root = makeRoot('peaks-transition-rd-');
    seed(root, 'rd', { state: 'spec-locked', type: 'docs', created: null });
    const result = await transitionRequestArtifact({
      role: 'rd',
      requestId: RID,
      projectRoot: root,
      sessionId: SESSION_ID,
      newState: 'implemented',
      typeSanityCheck: { projectRoot: root, declaredType: 'docs' },
      clock: () => TS
    });
    expect(result?.state).toBe('implemented');
    expect(result?.previousState).toBe('spec-locked');
    expect(result?.content).toContain(NOT_A_GIT_REPOSITORY_WARNING);
  });

  it('when rd moves to a non-gate phase, should not run the RD transition gates', async () => {
    // given: an rd draft in a non-git project with a clean body
    // when: transitionRequestArtifact moves it one step to spec-locked
    // then: it succeeds without the non-git skip note
    const root = makeRoot('peaks-transition-rd-step-');
    seed(root, 'rd', { state: 'draft', type: 'chore', created: null });
    const result = await transitionRequestArtifact({
      role: 'rd',
      requestId: RID,
      projectRoot: root,
      sessionId: SESSION_ID,
      newState: 'spec-locked',
      reason: 'start work',
      clock: () => TS
    });
    expect(result?.state).toBe('spec-locked');
    expect(result?.previousState).toBe('draft');
    expect(result?.content).toContain(`- transition note (${TS}): start work`);
    expect(result?.content).not.toContain(NOT_A_GIT_REPOSITORY_WARNING);
  });
});
