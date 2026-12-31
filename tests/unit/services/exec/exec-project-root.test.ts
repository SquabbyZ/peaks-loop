// tests/unit/services/exec/exec-project-root.test.ts
//
// Default project-root resolution for `peaks exec` when a nested project has
// its own `.peaks` and an ancestor root owns the active outer session: ancestor
// preference via a strictly newer outer-session cache, conservative fallbacks,
// explicit `--project`, session/outDir targeting, and the outside-root hint.
// Dimensions covered: behavior, integration, render, a11y.

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import type { ProgramIO } from '../../../../src/cli/cli-helpers.js';
import { runExecCliAction } from '../../../../src/services/exec/exec-cli-action.js';
import { parseExecManifest } from '../../../../src/services/exec/exec-manifest.js';
import {
  findNearestPeaksRoot,
  resolveExecProjectRoot
} from '../../../../src/services/exec/exec-project-root.js';
import { ExecInputError } from '../../../../src/services/exec/exec-types.js';

declareDimensions('tests/unit/services/exec/exec-project-root.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-exec-root-'));
  roots.push(root);
  return root;
}

function initPeaks(root: string, sessionId: string): void {
  mkdirSync(join(root, '.peaks', '_runtime'), { recursive: true });
  writeFileSync(join(root, '.peaks', 'config.json'), '{}\n', 'utf8');
  setSession(root, sessionId);
}

function setSession(root: string, sessionId: string): void {
  writeFileSync(
    join(root, '.peaks', '_runtime', 'session.json'),
    JSON.stringify({ sessionId, projectRoot: root }),
    'utf8'
  );
}

/** Mark a root only through the session layout (no `.peaks/config.json`). */
function initWorkspaceLayout(root: string, sessionId: string): void {
  mkdirSync(join(root, '.peaks', '_runtime', sessionId), { recursive: true });
  writeFileSync(
    join(root, '.peaks', '_runtime', sessionId, 'session.json'),
    JSON.stringify({ sessionId, projectRoot: root }),
    'utf8'
  );
  setSession(root, sessionId);
}

function setOuterCache(root: string, outerSessionId: string, capturedAt: string): void {
  writeFileSync(
    join(root, '.peaks', '_runtime', '.outer-session-cache.json'),
    JSON.stringify({ outerSessionId, capturedAt }),
    'utf8'
  );
}

function writeManifest(root: string, name: string, value: unknown): string {
  const path = join(root, name);
  writeFileSync(path, JSON.stringify(value), 'utf8');
  return path;
}

function captureIo(): { io: ProgramIO; stdout: () => string } {
  const out: string[] = [];
  return {
    io: {
      stdout: (text: string) => out.push(text),
      stderr: () => undefined
    },
    stdout: () => out.join('\n')
  };
}

function readEvents(root: string, sessionId: string): Array<Record<string, unknown>> {
  const path = join(root, '.peaks', '_runtime', sessionId, 'metrics', 'slices.jsonl');
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

type NestedFixture = {
  readonly ancestor: string;
  readonly nested: string;
  readonly nestedCwd: string;
};

function nestedFixture(): NestedFixture {
  const ancestor = makeRoot();
  initPeaks(ancestor, 'ancestor-session');
  const nested = join(ancestor, 'subapp');
  mkdirSync(join(nested, '.peaks', '_runtime'), { recursive: true });
  writeFileSync(join(nested, '.peaks', 'config.json'), '{}\n', 'utf8');
  setSession(nested, 'nested-stale-session');
  const nestedCwd = join(nested, 'src');
  mkdirSync(nestedCwd, { recursive: true });
  return { ancestor, nested, nestedCwd };
}

function restoreEnv(key: 'HOME' | 'USERPROFILE', value: string | undefined): void {
  if (value === undefined) {
    delete process.env[key];
    return;
  }
  process.env[key] = value;
}

function withHomeEnv(home: string, run: () => void): void {
  const savedHome = process.env.HOME;
  const savedProfile = process.env.USERPROFILE;
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  try {
    run();
  } finally {
    restoreEnv('HOME', savedHome);
    restoreEnv('USERPROFILE', savedProfile);
  }
}

type HomeBoundaryFixture = {
  readonly base: string;
  readonly home: string;
  readonly work: string;
};

/** A `.peaks` root at `base` with a temp home and a work dir nested inside it. */
function homeBoundaryFixture(name: string): HomeBoundaryFixture {
  const base = makeRoot();
  mkdirSync(join(base, '.peaks', '_runtime'), { recursive: true });
  writeFileSync(join(base, '.peaks', 'config.json'), '{}\n', 'utf8');
  setSession(base, name);
  const home = join(base, 'home');
  const work = join(home, 'work');
  mkdirSync(work, { recursive: true });
  return { base, home, work };
}

function invalidError(text: string, projectRoot: string): ExecInputError {
  let caught: unknown;
  try {
    parseExecManifest(text, projectRoot);
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ExecInputError);
  return caught as ExecInputError;
}

afterEach(() => {
  while (roots.length > 0) {
    rmSync(roots.pop() as string, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100
    });
  }
});

describe('(behavior) default project-root selection', () => {
  it('when an ancestor has a newer outer cache than a nested project, should resolve to the ancestor', () => {
    // given: nested project with a stale session and no cache; ancestor with a fresh cache
    // when: the default exec root is resolved from inside the nested project
    // then: the ancestor root wins
    const { ancestor, nestedCwd } = nestedFixture();
    setOuterCache(ancestor, 'outer-active', '2026-12-31T08:52:43Z');
    expect(resolveExecProjectRoot(nestedCwd)).toBe(ancestor);
  });

  it('when roots are marked only by their session layout, should still prefer the ancestor', () => {
    // given: nested and ancestor roots carrying only `.peaks/_runtime/<sid>/session.json`
    // when: the ancestor has a fresh outer cache and the default root is resolved from nested
    // then: the ancestor root wins without a `.peaks/config.json` marker
    const ancestor = makeRoot();
    initWorkspaceLayout(ancestor, 'ancestor-active');
    const nested = join(ancestor, 'subapp');
    initWorkspaceLayout(nested, 'nested-stale');
    const nestedCwd = join(nested, 'src');
    mkdirSync(nestedCwd, { recursive: true });
    setOuterCache(ancestor, 'outer-active', '2026-12-31T08:52:43Z');
    expect(resolveExecProjectRoot(nestedCwd)).toBe(ancestor);
  });

  it('when the nested project has the newest outer cache, should keep the nested root', () => {
    // given: both roots have caches and the nested cache capturedAt is newer
    // when: the default exec root is resolved from inside the nested project
    // then: the nested root wins (standalone behavior preserved)
    const { ancestor, nested, nestedCwd } = nestedFixture();
    setOuterCache(ancestor, 'outer-ancestor', '2026-12-31T08:00:00Z');
    setOuterCache(nested, 'outer-nested', '2026-12-31T08:52:43Z');
    expect(resolveExecProjectRoot(nestedCwd)).toBe(nested);
  });

  it('when neither root has an outer cache or timestamps tie, should keep the nearest root', () => {
    // given: no caches in one fixture and equal capturedAt in another
    // when: each default exec root is resolved
    // then: the nearest `.peaks` root is returned
    const noCache = nestedFixture();
    expect(resolveExecProjectRoot(noCache.nestedCwd)).toBe(noCache.nested);
    const tied = nestedFixture();
    setOuterCache(tied.ancestor, 'outer-a', '2026-12-31T08:52:43Z');
    setOuterCache(tied.nested, 'outer-b', '2026-12-31T08:52:43Z');
    expect(resolveExecProjectRoot(tied.nestedCwd)).toBe(tied.nested);
  });

  it('when an outer cache is malformed or partial, should fall back to the nearest root without crashing', () => {
    // given: malformed ancestor caches and a malformed nested cache with a valid ancestor
    // when: each default exec root is resolved
    // then: resolution stays on today's nearest-root behavior
    const badAncestor = nestedFixture();
    writeFileSync(
      join(badAncestor.ancestor, '.peaks', '_runtime', '.outer-session-cache.json'),
      '{not-json',
      'utf8'
    );
    expect(resolveExecProjectRoot(badAncestor.nestedCwd)).toBe(badAncestor.nested);
    const partialAncestor = nestedFixture();
    writeFileSync(
      join(partialAncestor.ancestor, '.peaks', '_runtime', '.outer-session-cache.json'),
      JSON.stringify({ outerSessionId: 'outer-only' }),
      'utf8'
    );
    expect(resolveExecProjectRoot(partialAncestor.nestedCwd)).toBe(partialAncestor.nested);
    const badNested = nestedFixture();
    setOuterCache(badNested.ancestor, 'outer-ancestor', '2026-12-31T08:52:43Z');
    writeFileSync(
      join(badNested.nested, '.peaks', '_runtime', '.outer-session-cache.json'),
      JSON.stringify({ outerSessionId: 'x', capturedAt: 'not-a-date' }),
      'utf8'
    );
    expect(resolveExecProjectRoot(badNested.nestedCwd)).toBe(badNested.nested);
  });

  it('when the ancestor has no `.peaks`, should keep the nested root unchanged', () => {
    // given: a nested project under an ancestor that is not a peaks project
    // when: the default exec root is resolved
    // then: the nested root is returned
    const outer = makeRoot();
    const nested = join(outer, 'subapp');
    initPeaks(nested, 'nested-session');
    expect(resolveExecProjectRoot(nested)).toBe(nested);
  });
});

describe('(integration) explicit project, session targeting and event placement', () => {
  it('when a task cwd is inside the ancestor root, should run and record the event in the ancestor session', async () => {
    // given: nested stale binding, ancestor fresh outer cache and a manifest whose task runs in the ancestor
    // when: the exec action runs from the nested cwd without `--project`
    // then: the run succeeds and only the ancestor session records the exec-run event
    const { ancestor, nested, nestedCwd } = nestedFixture();
    setOuterCache(ancestor, 'outer-active', '2026-12-31T08:52:43Z');
    const manifest = writeManifest(ancestor, 'run.json', {
      schemaVersion: 1,
      tasks: [
        {
          id: 'run',
          cwd: ancestor,
          argv: [process.execPath, '-e', 'console.log("ok")'],
          timeoutMs: 10000
        }
      ]
    });
    const captured = captureIo();
    const exitCode = await runExecCliAction(
      captured.io,
      { manifest, runner: 'node', json: true },
      { cwd: nestedCwd }
    );
    expect(exitCode).toBe(0);
    const envelope = JSON.parse(captured.stdout()) as { ok: boolean; data: { outDir: string } };
    expect(envelope.ok).toBe(true);
    expect(envelope.data.outDir).toContain(
      `${join(ancestor, '.peaks', '_runtime', 'ancestor-session')}`
    );
    const events = readEvents(ancestor, 'ancestor-session');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ category: 'exec-run', sessionId: 'ancestor-session' });
    expect(readEvents(nested, 'nested-stale-session')).toHaveLength(0);
  });

  it('when --project is explicit, should win regardless of outer caches', async () => {
    // given: an ancestor with a fresh outer cache and a manifest
    // when: the action runs from the nested cwd with an explicit project
    // then: the chosen project and its session win for both directions
    const { ancestor, nested, nestedCwd } = nestedFixture();
    setOuterCache(ancestor, 'outer-active', '2026-12-31T08:52:43Z');
    const manifest = writeManifest(ancestor, 'dry.json', {
      schemaVersion: 1,
      tasks: [{ id: 'dry', argv: ['echo'], timeoutMs: 1000 }]
    });
    const nestedRun = captureIo();
    await runExecCliAction(
      nestedRun.io,
      { manifest, project: nested, dryRun: true, json: true },
      { cwd: nestedCwd }
    );
    const nestedEnvelope = JSON.parse(nestedRun.stdout()) as { data: { outDir: string } };
    expect(nestedEnvelope.data.outDir).toContain(
      join(nested, '.peaks', '_runtime', 'nested-stale-session')
    );
    setOuterCache(nested, 'outer-nested', '2026-12-31T09:00:00Z');
    const ancestorRun = captureIo();
    await runExecCliAction(
      ancestorRun.io,
      { manifest, project: ancestor, dryRun: true, json: true },
      { cwd: nestedCwd }
    );
    const ancestorEnvelope = JSON.parse(ancestorRun.stdout()) as { data: { outDir: string } };
    expect(ancestorEnvelope.data.outDir).toContain(
      join(ancestor, '.peaks', '_runtime', 'ancestor-session')
    );
  });
});

describe('(render) outside-root cwd error envelope', () => {
  it('when a task cwd sits in an ancestor project, should name that candidate and hint --project', async () => {
    // given: project root = nested project and a task cwd moved into the ancestor root
    // when: the manifest is parsed and the action renders the failure
    // then: the error keeps EXEC_MANIFEST_INVALID and names the ancestor plus a --project hint
    const { ancestor, nested } = nestedFixture();
    const text = JSON.stringify({
      schemaVersion: 1,
      tasks: [{ id: 'outside', cwd: ancestor, argv: ['echo'] }]
    });
    const error = invalidError(text, nested);
    expect(error.code).toBe('EXEC_MANIFEST_INVALID');
    expect(error.message).toContain('tasks[0].cwd must stay inside the project root');
    expect(error.message).toContain(ancestor);
    expect(error.nextActions?.join('\n')).toContain(`peaks exec --project ${ancestor}`);
    const manifest = writeManifest(nested, 'outside.json', JSON.parse(text));
    const captured = captureIo();
    const exitCode = await runExecCliAction(
      captured.io,
      { manifest, project: nested, json: true },
      { cwd: nested }
    );
    expect(exitCode).toBe(1);
    const envelope = JSON.parse(captured.stdout()) as {
      ok: boolean;
      code: string;
      nextActions: string[];
    };
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('EXEC_MANIFEST_INVALID');
    expect(envelope.nextActions.join('\n')).toContain(`--project ${ancestor}`);
  });
});

describe('(behavior) home boundary stops the ancestor walk', () => {
  it('when the home env uses the native spelling and the walk the temp spelling, should stop at home', () => {
    // given: a `.peaks` root above a temp home, with the home env in its native (long) spelling
    // when: findNearestPeaksRoot and resolveExecProjectRoot start below the temp-spelled home
    // then: the walk stops at home and no root above it is hinted or collected
    const { home, work } = homeBoundaryFixture('native-home');
    withHomeEnv(realpathSync.native(home), () => {
      expect(findNearestPeaksRoot(work)).toBeNull();
      expect(resolveExecProjectRoot(work)).toBe(work);
    });
  });

  it('when the home env arrives through a symlinked spelling, should stop at home', () => {
    // given: a `.peaks` root above a real home dir plus a symlink alias for that home
    // when: the walk starts below the real home while the home env names the symlink
    // then: the walk still stops at home and never collects the root above it
    const { base, home, work } = homeBoundaryFixture('symlink-home');
    const linkedHome = join(base, 'linked-home');
    symlinkSync(home, linkedHome, process.platform === 'win32' ? 'junction' : 'dir');
    withHomeEnv(linkedHome, () => {
      expect(findNearestPeaksRoot(work)).toBeNull();
      expect(resolveExecProjectRoot(work)).toBe(work);
    });
  });

  it('when the home env differs only by letter case, should still stop at home', () => {
    // given: a `.peaks` root above a temp home spelled in upper case on a case-insensitive platform
    // when: the walk starts below the lower-case spelling of that home
    // then: the home boundary stops the walk before any root above it
    const { home, work } = homeBoundaryFixture('case-home');
    const caseSensitive = process.platform !== 'win32' && process.platform !== 'darwin';
    withHomeEnv(caseSensitive ? home : home.toUpperCase(), () => {
      expect(findNearestPeaksRoot(work)).toBeNull();
      expect(resolveExecProjectRoot(work)).toBe(work);
    });
  });
});

describe('(a11y) clean outside-root error without a candidate', () => {
  it('when a task cwd is outside with no peaks root, should keep the plain message without a hint', () => {
    // given: a nested project root and a task cwd in an unrelated temp directory
    // when: the manifest is parsed
    // then: the message stays the plain outside-root error and carries no nextActions hint
    const { nested } = nestedFixture();
    const outsider = makeRoot();
    const text = JSON.stringify({
      schemaVersion: 1,
      tasks: [{ id: 'outside', cwd: outsider, argv: ['echo'] }]
    });
    const error = invalidError(text, nested);
    expect(error.code).toBe('EXEC_MANIFEST_INVALID');
    expect(error.message).toBe('tasks[0].cwd must stay inside the project root');
    expect(error.nextActions).toBeUndefined();
  });
});
