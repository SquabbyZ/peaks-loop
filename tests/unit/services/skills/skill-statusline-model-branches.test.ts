// tests/unit/services/skills/skill-statusline-model-branches.test.ts
//
// Branch coverage for the read-only statusline model helpers: 24h overlay
// file validation (missing/corrupt/wrong-shape/empty), cwd resolution from
// stdin shapes, stdin JSON parsing, caller-id precedence and compact-state
// resolution (null root, active binding, bad id swallowed).
//
// Dimensions:
//   - behavior:    parsing, precedence and validation outcomes
//   - integration: real temp session dirs and state/session files
//   - render:      returned model/overlay/cwd values
//   - a11y:        omitted — no user-visible text is produced by these helpers

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { tryGetSessionDir } from '../../../../src/services/session/getSessionDir.js';
import {
  parseStatusLineStdin,
  read24hOverlay,
  readCompactState,
  resolveCallerId,
  resolveCwdFromStdin,
  type StatusLineStdin
} from '../../../../src/services/skills/skill-statusline-model.js';

declareDimensions(
  'tests/unit/services/skills/skill-statusline-model-branches.test.ts',
  ['behavior', 'integration', 'render'],
  [
    {
      dim: 'a11y',
      reason: 'no user-visible text surface: helpers return structured values only'
    }
  ]
);

const roots: string[] = [];
let savedCallerEnv: string | undefined;

beforeEach(() => {
  savedCallerEnv = process.env['CLAUDE_CODE_SESSION_ID'];
  delete process.env['CLAUDE_CODE_SESSION_ID'];
});

afterEach(() => {
  if (savedCallerEnv === undefined) delete process.env['CLAUDE_CODE_SESSION_ID'];
  else process.env['CLAUDE_CODE_SESSION_ID'] = savedCallerEnv;
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeRoot(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function stateFileFor(root: string, sid: string): string {
  const resolved = tryGetSessionDir(root, sid);
  if (!resolved.ok) throw new Error('expected a valid session dir');
  mkdirSync(resolved.dir, { recursive: true });
  return join(resolved.dir, '24h-state.json');
}

describe('read24hOverlay', () => {
  it('when projectRoot is empty or sessionId is unsafe, should return null', () => {
    // given: an empty root and an unsafe traversal session id
    // when: read24hOverlay runs on each
    // then: both are rejected before any file read
    const root = makeRoot('peaks-model-overlay-badid-');
    expect(read24hOverlay('', 'sid')).toBeNull();
    expect(read24hOverlay(root, 'bad/id')).toBeNull();
  });

  it('when the state file is missing, should return null', () => {
    // given: a valid session id whose session dir has no state file
    // when: read24hOverlay runs
    // then: the missing file is treated as no overlay
    const root = makeRoot('peaks-model-overlay-missing-');
    expect(read24hOverlay(root, 'session-no-file')).toBeNull();
  });

  it('when the state file is corrupt or has a wrong shape, should return null', () => {
    // given: a series of malformed or non-object JSON payloads
    // when: read24hOverlay parses each
    // then: every payload yields null
    const root = makeRoot('peaks-model-overlay-shapes-');
    const sid = 'session-shapes';
    const path = stateFileFor(root, sid);
    const bodies = ['{broken', 'null', '42', '"text"', '[]', '{}', '{"state":5}', '{"state":""}'];

    for (const body of bodies) {
      writeFileSync(path, body, 'utf8');
      expect(read24hOverlay(root, sid)).toBeNull();
    }
  });

  it('when the state file carries a non-empty state string, should return the overlay', () => {
    // given: a valid state file with state 24H_ACTIVE
    // when: read24hOverlay parses it
    // then: the minimal overlay object is returned
    const root = makeRoot('peaks-model-overlay-ok-');
    const sid = 'session-ok';
    const path = stateFileFor(root, sid);
    writeFileSync(path, JSON.stringify({ state: '24H_ACTIVE', extra: true }), 'utf8');

    expect(read24hOverlay(root, sid)).toEqual({ state: '24H_ACTIVE' });
  });
});

describe('resolveCwdFromStdin', () => {
  it('when stdin is null, should fall back to process cwd', () => {
    // given: no parsed stdin payload
    // when: resolveCwdFromStdin runs
    // then: process.cwd is returned
    expect(resolveCwdFromStdin(null)).toBe(process.cwd());
  });

  it('when workspace.current_dir is set, should resolve it first', () => {
    // given: workspace current_dir and project_dir both present
    // when: resolveCwdFromStdin runs
    // then: current_dir wins and is resolved absolute
    const root = makeRoot('peaks-model-cwd-current-');
    const other = makeRoot('peaks-model-cwd-project-');
    const stdin: StatusLineStdin = {
      workspace: { current_dir: root, project_dir: other }
    };
    expect(resolveCwdFromStdin(stdin)).toBe(resolve(root));
  });

  it('when current_dir is omitted, should use workspace.project_dir', () => {
    // given: a workspace with only project_dir present
    // when: resolveCwdFromStdin runs
    // then: project_dir is resolved
    const root = makeRoot('peaks-model-cwd-project-only-');
    const stdin: StatusLineStdin = { workspace: { project_dir: root } };
    expect(resolveCwdFromStdin(stdin)).toBe(resolve(root));
  });

  it('when workspace.current_dir is empty, should skip it and prefer stdin.cwd', () => {
    // given: an empty current_dir, a project_dir, and a non-empty cwd
    // when: resolveCwdFromStdin runs
    // then: the empty current_dir does not fall through to project_dir, so cwd wins
    const root = makeRoot('peaks-model-cwd-empty-');
    const project = makeRoot('peaks-model-cwd-empty-project-');
    const stdin: StatusLineStdin = {
      workspace: { current_dir: '', project_dir: project },
      cwd: root
    };
    expect(resolveCwdFromStdin(stdin)).toBe(resolve(root));
  });

  it('when no usable directory is present, should return process cwd', () => {
    // given: a workspace with empty current_dir and empty cwd
    // when: resolveCwdFromStdin runs
    // then: the process cwd fallback is returned
    const stdin: StatusLineStdin = {
      workspace: { current_dir: '', project_dir: '/ignored' },
      cwd: ''
    };
    expect(resolveCwdFromStdin(stdin)).toBe(process.cwd());
  });

  it('when current_dir is a non-string value, should fall through to cwd', () => {
    // given: a malformed payload whose current_dir is a number and cwd is valid
    // when: resolveCwdFromStdin runs
    // then: the typeof guard drops current_dir and resolves cwd
    const root = makeRoot('peaks-model-cwd-typed-');
    const stdin = { workspace: { current_dir: 123 }, cwd: root } as unknown as StatusLineStdin;
    expect(resolveCwdFromStdin(stdin)).toBe(resolve(root));
  });
});

describe('parseStatusLineStdin', () => {
  it('when raw input is blank or invalid JSON, should return null', () => {
    // given: empty, whitespace-only and corrupt JSON strings
    // when: parseStatusLineStdin runs
    // then: all return null
    expect(parseStatusLineStdin('')).toBeNull();
    expect(parseStatusLineStdin('   \n\t ')).toBeNull();
    expect(parseStatusLineStdin('{not json')).toBeNull();
  });

  it('when JSON is a primitive, should return null', () => {
    // given: JSON encodings of null, number, string and boolean primitives
    // when: parseStatusLineStdin runs
    // then: every non-object payload is rejected
    for (const raw of ['null', '42', '"text"', 'true']) {
      expect(parseStatusLineStdin(raw)).toBeNull();
    }
  });

  it('when JSON is an object, should return the trimmed parse result', () => {
    // given: a valid stdin object surrounded by whitespace
    // when: parseStatusLineStdin runs
    // then: the parsed object is returned
    const raw = '  {"cwd":"/tmp/project","session_id":"abc"}  ';
    expect(parseStatusLineStdin(raw)).toEqual({ cwd: '/tmp/project', session_id: 'abc' });
  });
});

describe('resolveCallerId', () => {
  it('when caller_id is present, should prefer it over session_id and env', () => {
    // given: caller_id, session_id and CLAUDE_CODE_SESSION_ID all set
    // when: resolveCallerId runs
    // then: caller_id wins
    process.env['CLAUDE_CODE_SESSION_ID'] = 'env-sid';
    const stdin: StatusLineStdin = { caller_id: 'caller-1', session_id: 'session-1' };
    expect(resolveCallerId(stdin)).toBe('caller-1');
  });

  it('when caller_id is empty or non-string, should fall back to session_id', () => {
    // given: an empty caller_id and a numeric caller_id alongside a session_id
    // when: resolveCallerId runs on each
    // then: session_id is chosen in both cases
    expect(resolveCallerId({ caller_id: '', session_id: 'session-2' })).toBe('session-2');
    const numeric = { caller_id: 7, session_id: 'session-3' } as unknown as StatusLineStdin;
    expect(resolveCallerId(numeric)).toBe('session-3');
  });

  it('when stdin ids are absent, should fall back to the ambient env var', () => {
    // given: CLAUDE_CODE_SESSION_ID set and no usable stdin ids
    // when: resolveCallerId runs
    // then: the ambient env value is returned
    process.env['CLAUDE_CODE_SESSION_ID'] = 'env-fallback';
    expect(resolveCallerId(null)).toBe('env-fallback');
    expect(resolveCallerId({ session_id: '' })).toBe('env-fallback');
  });

  it('when no stdin id and no env value exist, should return null', () => {
    // given: no caller/session id and an unset (then empty) env var
    // when: resolveCallerId runs
    // then: null is returned in both cases
    expect(resolveCallerId(null)).toBeNull();
    process.env['CLAUDE_CODE_SESSION_ID'] = '';
    expect(resolveCallerId(null)).toBeNull();
  });
});

describe('readCompactState', () => {
  it('when projectRoot is null, should return the empty compact state', () => {
    // given: no bound project root
    // when: readCompactState runs
    // then: it returns the none state with zero cells
    expect(readCompactState(null, Date.now())).toEqual({ kind: 'none', filledCells: 0 });
  });

  it('when no session is bound, should delegate and return a none state', () => {
    // given: a real temp root with no session binding
    // when: readCompactState runs
    // then: getSessionIdCanonical yields null and the decision is none
    const root = makeRoot('peaks-model-compact-nosession-');
    const state = readCompactState(root, Date.now());
    expect(state.kind).toBe('none');
    expect(state.filledCells).toBe(0);
  });

  it('when a bound session id is invalid, should swallow the resolver throw', () => {
    // given: a session.json binding whose sessionId is not a single path segment
    // when: readCompactState delegates to the compact decision
    // then: the thrown id error is caught and the none state is returned
    const root = makeRoot('peaks-model-compact-badid-');
    const runtimeDir = join(root, '.peaks', '_runtime');
    mkdirSync(runtimeDir, { recursive: true });
    writeFileSync(
      join(runtimeDir, 'session.json'),
      JSON.stringify({ sessionId: 'bad/id', projectRoot: root }),
      'utf8'
    );

    expect(readCompactState(root, Date.now())).toEqual({ kind: 'none', filledCells: 0 });
  });

  it('when a valid session is bound, should delegate and return a compact state', () => {
    // given: a valid session binding with a session directory present
    // when: readCompactState runs
    // then: the delegated decision returns either none or a filled-cell state
    const root = makeRoot('peaks-model-compact-valid-');
    const sid = '2026-12-22-compact-valid';
    const runtimeDir = join(root, '.peaks', '_runtime');
    mkdirSync(runtimeDir, { recursive: true });
    writeFileSync(
      join(runtimeDir, 'session.json'),
      JSON.stringify({ sessionId: sid, projectRoot: root }),
      'utf8'
    );
    const resolved = tryGetSessionDir(root, sid);
    if (!resolved.ok) throw new Error('expected a valid session dir');
    mkdirSync(resolved.dir, { recursive: true });

    const state = readCompactState(root, Date.now());
    expect(typeof state.filledCells).toBe('number');
    expect(state.kind).toBe('none');
  });
});
