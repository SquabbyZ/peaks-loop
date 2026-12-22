// tests/unit/services/audit/enforcers/resume-detection.test.ts
//
// Behaviour coverage for the resume-detection enforcer: the session-binding
// file check, rd request-state discovery across files, the resumable-state
// set, malformed rd directories, and the fail-soft read-error path.
//
// Dimensions covered: behavior, integration, render.
// Omitted:
//   a11y — the module returns a typed result and renders no user surface.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../../_setup/4dim-template.js';
import { checkResume } from '../../../../../src/services/audit/enforcers/resume-detection.js';

declareDimensions(
  'tests/unit/services/audit/enforcers/resume-detection.test.ts',
  ['behavior', 'integration', 'render'],
  [
    {
      dim: 'a11y',
      reason: 'returns a typed result record and renders no user-facing surface'
    }
  ]
);

const SESSION_ID = '2026-12-23-session-resume';
const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-resume-detection-'));
  roots.push(root);
  return root;
}

function sessionDir(root: string): string {
  return join(root, '.peaks', '_runtime', SESSION_ID);
}

function writeSessionBinding(root: string): void {
  mkdirSync(sessionDir(root), { recursive: true });
  writeFileSync(join(sessionDir(root), 'session.json'), '{"peakSessionId":"x"}', 'utf8');
}

function writeRequest(root: string, name: string, body: string): string {
  const dir = join(sessionDir(root), 'rd', 'requests');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name);
  writeFileSync(path, body, 'utf8');
  return path;
}

describe('(behavior) session-binding and request-state discovery', () => {
  it('when nothing exists, should report no binding and no request state', () => {
    // given: a bare temp project with no .peaks directory
    // when: resume detection runs
    // then: neither binding nor request state is found and resume is denied
    const root = makeRoot();

    const result = checkResume({ projectRoot: root, sessionId: SESSION_ID });

    expect(result.sessionBindingExists).toBe(false);
    expect(result.requestState).toBeNull();
    expect(result.requestStatePath).toBe('');
    expect(result.canResume).toBe(false);
    expect(result.sessionBindingPath.endsWith(join(SESSION_ID, 'session.json'))).toBe(true);
  });

  it('when binding exists but rd/requests is missing, should deny resume with a null state', () => {
    // given: only the session-binding file exists
    // when: resume detection runs
    // then: binding is found but there is no request state to resume
    const root = makeRoot();
    writeSessionBinding(root);

    const result = checkResume({ projectRoot: root, sessionId: SESSION_ID });

    expect(result.sessionBindingExists).toBe(true);
    expect(result.requestState).toBeNull();
    expect(result.canResume).toBe(false);
  });

  it('when rd/requests holds only non-markdown files, should skip them and find no state', () => {
    // given: a text file and an empty markdown file in the requests dir
    // when: resume detection runs
    // then: neither file yields a state and resume stays denied
    const root = makeRoot();
    writeSessionBinding(root);
    writeRequest(root, 'notes.txt', 'state: implemented');
    writeRequest(root, 'empty.md', 'no state line here');

    const result = checkResume({ projectRoot: root, sessionId: SESSION_ID });

    expect(result.requestState).toBeNull();
    expect(result.requestStatePath).toBe('');
    expect(result.canResume).toBe(false);
  });

  it('when a markdown request lacks state, should continue to the next request that has one', () => {
    // given: a state-less markdown request followed by a request carrying a state
    // when: resume detection runs
    // then: the second file supplies the state and its path is reported
    const root = makeRoot();
    writeSessionBinding(root);
    writeRequest(root, 'a-no-state.md', '# request without state');
    const statePath = writeRequest(root, 'b-with-state.md', '---\nstate: spec-locked\n---\n');

    const result = checkResume({ projectRoot: root, sessionId: SESSION_ID });

    expect(result.requestState).toBe('spec-locked');
    expect(result.requestStatePath).toBe(statePath);
    expect(result.canResume).toBe(true);
  });

  it('when the state is resumable and binding exists, should allow resume', () => {
    // given: three separate projects, one per resumable state
    // when: resume detection runs
    // then: each resumable state is accepted
    const states = ['spec-locked', 'implemented', 'qa-handoff'];
    for (const state of states) {
      const root = makeRoot();
      writeSessionBinding(root);
      writeRequest(root, 'req.md', `state: ${state}`);

      const result = checkResume({ projectRoot: root, sessionId: SESSION_ID });

      expect(result.requestState).toBe(state);
      expect(result.canResume).toBe(true);
    }
  });

  it('when the state is not resumable, should deny resume even with a binding', () => {
    // given: binding present and a request in a non-resumable state
    // when: resume detection runs
    // then: the state is reported but resume is denied
    const root = makeRoot();
    writeSessionBinding(root);
    writeRequest(root, 'req.md', 'state: implemented-but-pending');

    const result = checkResume({ projectRoot: root, sessionId: SESSION_ID });

    expect(result.requestState).toBe('implemented-but-pending');
    expect(result.canResume).toBe(false);
  });

  it('when a resumable state exists but the binding is absent, should still deny resume', () => {
    // given: a resumable request state but no session.json
    // when: resume detection runs
    // then: the state is read, yet binding absence blocks resume
    const root = makeRoot();
    writeRequest(root, 'req.md', 'state: qa-handoff');

    const result = checkResume({ projectRoot: root, sessionId: SESSION_ID });

    expect(result.sessionBindingExists).toBe(false);
    expect(result.requestState).toBe('qa-handoff');
    expect(result.canResume).toBe(false);
  });

  it('when a .md request path is a directory, should swallow the read error and deny resume', () => {
    // given: a directory named like a markdown request so reading it throws
    // when: resume detection runs
    // then: the read failure is ignored and no state is recorded
    const root = makeRoot();
    writeSessionBinding(root);
    const dir = join(sessionDir(root), 'rd', 'requests', 'broken.md');
    mkdirSync(dir, { recursive: true });

    const result = checkResume({ projectRoot: root, sessionId: SESSION_ID });

    expect(result.requestState).toBeNull();
    expect(result.requestStatePath).toBe('');
    expect(result.canResume).toBe(false);
  });
});

describe('(render) result record shape', () => {
  it('when a resumable request is read, should expose the binding and request paths', () => {
    // given: one supported session binding and matching request
    // when: resume detection runs
    // then: the result exposes canonical binding path and the resolved request path
    const root = makeRoot();
    writeSessionBinding(root);
    const requestPath = writeRequest(root, 'req.md', 'state: implemented');

    const result = checkResume({ projectRoot: root, sessionId: SESSION_ID });

    expect(Object.keys(result).sort()).toEqual([
      'canResume',
      'requestState',
      'requestStatePath',
      'sessionBindingExists',
      'sessionBindingPath'
    ]);
    expect(result.sessionBindingPath).toBe(join(sessionDir(root), 'session.json'));
    expect(result.requestStatePath).toBe(requestPath);
  });
});
