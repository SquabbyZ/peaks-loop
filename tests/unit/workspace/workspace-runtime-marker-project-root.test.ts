// tests/unit/workspace/workspace-runtime-marker-project-root.test.ts
//
// Regression: `peaks workspace init --project .` in a truly empty directory
// (no `.git`, no package.json) creates `.peaks/_runtime/<sid>/session.json`
// but deliberately never writes `.peaks/config.json`. `findProjectRoot` only
// recognized the config marker or `.git`, so it returned null and the
// statusline rendered `Peaks ○ empty` with no project label even though the
// presence lease was active.
//
// The fix teaches `findProjectRoot` the workspace-runtime marker:
// `<dir>/.peaks/_runtime` must be a real directory inside the project AND at
// least one `<sid>/session.json` must exist. The HOME boundary still stops the
// walk, so a global `~/.peaks/_runtime` is never returned as a project root.
//
// Dimensions covered: behavior, integration, render.
// Omitted: a11y — the assertions are filesystem resolution and an ASCII
// statusline string; there is no user-facing CLI error surface here.

import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { declareDimensions } from '../_setup/4dim-template.js';

import { findPeaksWorkspaceRoot, findProjectRoot } from '~/src/services/config/config-safety';
import { buildStatusLineModel } from '~/src/services/skills/skill-statusline-service';
import { renderStatusLine } from '~/src/services/skills/skill-statusline-renderer';

declareDimensions(
  'tests/unit/workspace/workspace-runtime-marker-project-root.test.ts',
  ['behavior', 'integration', 'render'],
  [
    {
      dim: 'a11y',
      reason:
        'Assertions cover filesystem resolution and an ASCII render string; no CLI error text.'
    }
  ]
);

const SID = '2026-12-07-session-ab12cd';
const CALLER = '2a5dd5e9-2222-4222-8222-222222222222';
const NOW_MS = Date.parse('2026-12-07T12:00:00.000Z');

function makeRoot(): string {
  return mkdtempSync(join(tmpdir(), 'peaks-runtime-marker-'));
}

/** The one file `peaks workspace init` writes into the session dir. */
function writeSessionMetadata(projectRoot: string, sessionId: string): void {
  const sessionDir = join(projectRoot, '.peaks', '_runtime', sessionId);
  mkdirSync(sessionDir, { recursive: true });
  writeFileSync(
    join(sessionDir, 'session.json'),
    JSON.stringify({ sessionId, projectRoot }),
    'utf8'
  );
}

/**
 * The project-level binding `.peaks/_runtime/session.json` that
 * `getSessionIdCanonical` reads, the presence lease (session-dir discovery
 * stub + `leases/` file), and the per-session metadata the new marker requires.
 */
function writeActiveWorkspace(projectRoot: string, sessionId: string): void {
  const runtimeDir = join(projectRoot, '.peaks', '_runtime');
  mkdirSync(runtimeDir, { recursive: true });
  writeFileSync(
    join(runtimeDir, 'session.json'),
    JSON.stringify({ sessionId, projectRoot }),
    'utf8'
  );
  writeSessionMetadata(projectRoot, sessionId);
  const sessionDir = join(runtimeDir, sessionId);
  const leaseDir = join(sessionDir, 'leases');
  mkdirSync(leaseDir, { recursive: true });
  writeFileSync(
    join(sessionDir, `presence-${CALLER}-wf-001.json`),
    JSON.stringify({ stub: true }),
    'utf8'
  );
  writeFileSync(
    join(leaseDir, `presence-${CALLER}-wf-001.json`),
    JSON.stringify({
      callerId: CALLER,
      workflowId: 'wf-001',
      graphRef: 'graphs/wf-001.json',
      skill: 'peaks-code',
      depth: 0,
      startedAt: '2026-12-07T11:55:00.000Z',
      lastHeartbeat: '2026-12-07T11:59:00.000Z',
      status: 'running',
      mode: 'full-auto',
      schemaVersion: 1
    }),
    'utf8'
  );
}

describe('Scenario: behavior — a non-git workspace is a project root', () => {
  it('when a session layout exists, should resolve the directory that holds it', () => {
    // given: an empty non-git directory whose only marker is the session layout
    // when: the project root is resolved from the directory itself
    // then: the directory is returned (previously null → statusline "empty")
    const root = makeRoot();
    writeSessionMetadata(root, SID);
    try {
      const found = findProjectRoot(root);
      expect(found).toBe(resolve(root));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('when `_runtime` is an empty directory, should NOT treat it as a marker', () => {
    // given: `.peaks/_runtime/` with no `<sid>/session.json` anywhere
    // when: the project root is resolved
    // then: the bare runtime dir says nothing about being a project
    const root = makeRoot();
    mkdirSync(join(root, '.peaks', '_runtime'), { recursive: true });
    try {
      const found = findProjectRoot(root);
      expect(found).not.toBe(resolve(root));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('when a session dir has no session.json, should NOT treat it as a marker', () => {
    // given: a session-shaped dir containing only a leases/ child
    // when: the project root is resolved
    // then: the required `<sid>/session.json` file is what makes the marker
    const root = makeRoot();
    mkdirSync(join(root, '.peaks', '_runtime', SID, 'leases'), { recursive: true });
    try {
      const found = findProjectRoot(root);
      expect(found).not.toBe(resolve(root));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('when `.peaks` is a symlink, should refuse the marker', () => {
    // given: a workspace layout reachable only through a `.peaks` link
    // when: the project root is resolved
    // then: a linked `.peaks` is outside the containment posture — not a root
    const root = makeRoot();
    const realPeaks = join(root, 'real-peaks');
    mkdirSync(join(realPeaks, '_runtime', SID), { recursive: true });
    writeFileSync(join(realPeaks, '_runtime', SID, 'session.json'), '{}', 'utf8');
    symlinkSync(realPeaks, join(root, '.peaks'), process.platform === 'win32' ? 'junction' : 'dir');
    try {
      const found = findProjectRoot(root);
      expect(found).not.toBe(resolve(root));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('Scenario: integration — the HOME boundary still stops the walk', () => {
  it('when the home directory holds the layout, should NOT return home as a project root', () => {
    // given: a fake HOME holding the layout and a project-less child beneath it
    // when: resolution starts at the home dir and at the child
    // then: the HOME boundary wins over the global `~/.peaks/_runtime` layout
    const fakeHome = makeRoot();
    writeSessionMetadata(fakeHome, SID);
    const child = join(fakeHome, 'plain-dir');
    mkdirSync(child, { recursive: true });
    const previousHome = process.env.HOME;
    const previousProfile = process.env.USERPROFILE;
    process.env.HOME = fakeHome;
    process.env.USERPROFILE = fakeHome;
    try {
      const fromHome = findProjectRoot(fakeHome);
      const fromChild = findProjectRoot(child);
      expect(fromHome).not.toBe(resolve(fakeHome));
      expect(fromChild).not.toBe(resolve(fakeHome));
    } finally {
      if (previousHome === undefined) delete process.env.HOME;
      else process.env.HOME = previousHome;
      if (previousProfile === undefined) delete process.env.USERPROFILE;
      else process.env.USERPROFILE = previousProfile;
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });
});

describe('Scenario: render — the statusline finds the non-git workspace root', () => {
  it('when presence is active, should render the active skill and the project label', () => {
    // given: a non-git workspace with a session layout and a live presence lease
    // when: the statusline model is built from the harness cwd payload
    // then: active presence is surfaced WITH the project root — not "empty"
    const root = makeRoot();
    writeActiveWorkspace(root, SID);
    try {
      const model = buildStatusLineModel(
        { workspace: { current_dir: root }, session_id: 'outer', caller_id: CALLER },
        NOW_MS
      );
      expect(model.state).toBe('active');
      expect(model.projectRoot).toBe(resolve(root));
      const out = renderStatusLine(model, { capability: 'ascii' });
      expect(out).toContain('peaks-code');
      expect(out).toContain(basename(root));
      expect(out).not.toContain('empty');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('Scenario: integration — a nested git sub-app still resolves the enclosing workspace', () => {
  it('when launched from the workspace root with current_dir inside a git sub-app, should keep the workspace root', () => {
    // given: a non-git workspace root holding a session lease, and a nested git sub-app directory
    // when: the statusline and workspace resolver read the nested current_dir
    // then: both resolve the enclosing peaks workspace and the active presence is rendered
    const root = makeRoot();
    writeActiveWorkspace(root, SID);
    const subApp = join(root, 'sub-app');
    mkdirSync(join(subApp, '.git'), { recursive: true });
    try {
      expect(findPeaksWorkspaceRoot(subApp)).toBe(resolve(root));
      const model = buildStatusLineModel(
        {
          workspace: { project_dir: root, current_dir: subApp },
          session_id: 'outer',
          caller_id: CALLER
        },
        NOW_MS
      );
      expect(model.state).toBe('active');
      expect(model.projectRoot).toBe(resolve(root));
      expect(model.presence?.skill).toBe('peaks-code');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
