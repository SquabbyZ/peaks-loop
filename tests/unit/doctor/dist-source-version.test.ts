// tests/unit/doctor/dist-source-version.test.ts
//
// Focused unit test for the `build:dist-version-matches-source` doctor
// check. `CLI_VERSION` now ships from the workspace package
// `peaks-loop-shared`, so the built value lives at
// `packages/peaks-loop-shared/dist/version.js` (with the linked-install
// fallback `node_modules/peaks-loop-shared/dist/version.js`) — never at
// the retired root-level `dist/shared/version.js`.
//
// FOUR OUTCOMES, AND ALL FOUR ARE ROWS:
//   - workspace package dist present + matching source  → PASS, names the path
//   - only node_modules dist present + matching source  → PASS (fallback)
//   - neither dist present                              → INFORMATIONAL (ok: true)
//   - dist present but stale                            → FAIL (ok: false)
//
// Every project root is a temp directory; the real repository is never read.
//
// Dimensions covered: render, behavior, integration, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  check as distSourceVersionCheck,
  compareDistVersion
} from '~/src/services/doctor/doctor-service/checks/dist-source-version';
import type {
  DoctorCheck,
  DoctorContext,
  DoctorOptions
} from '~/src/services/doctor/doctor-service/types';
import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions('tests/unit/doctor/dist-source-version.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const SOURCE_VERSION = '5.0.14';
const WORKSPACE_DIST = join('packages', 'peaks-loop-shared', 'dist', 'version.js');
const LINKED_DIST = join('node_modules', 'peaks-loop-shared', 'dist', 'version.js');
const REAL_PATH = 'packages/peaks-loop-shared/dist/version.js';

const temps: string[] = [];

afterEach(() => {
  for (const temp of temps.splice(0)) {
    rmSync(temp, { recursive: true, force: true });
  }
});

function makeTempRoot(label: string): string {
  const root = mkdtempSync(join(tmpdir(), `peaks-dist-version-${label}-`));
  temps.push(root);
  return root;
}

function writeSourcePackageJson(root: string, version = SOURCE_VERSION): void {
  writeFileSync(join(root, 'package.json'), `${JSON.stringify({ version })}\n`, 'utf8');
}

function writeDistVersion(root: string, relativePath: string, version: string): void {
  const distPath = join(root, relativePath);
  mkdirSync(dirname(distPath), { recursive: true });
  writeFileSync(distPath, `export const CLI_VERSION = '${version}';\n`, 'utf8');
}

/** Minimal DoctorContext — this check only reads `projectRootResolver`. */
function makeContext(projectRoot: string | null, options: DoctorOptions = {}): DoctorContext {
  return {
    options,
    registry: { skills: [], failures: [] },
    skills: [],
    schemaRoot: '',
    presence: null,
    workspaceInitialized: false,
    statusLineInstalled: false,
    platform: process.platform,
    resolvedL3Root: '',
    projectRootResolver: () => projectRoot,
    isValidSessionId: () => true,
    accumulatedChecks: []
  };
}

function runCheck(projectRoot: string | null): readonly DoctorCheck[] {
  return distSourceVersionCheck.run(makeContext(projectRoot)) as readonly DoctorCheck[];
}

function only(checkList: readonly DoctorCheck[]): DoctorCheck {
  const [row] = checkList;
  if (row === undefined) throw new Error('expected one check');
  return row;
}

describe('(behavior) compareDistVersion resolves the shared package dist', () => {
  it('when the workspace package dist exists, should read it and match source', () => {
    // given: a project whose built shared package holds the source version
    const root = makeTempRoot('workspace');
    writeSourcePackageJson(root);
    writeDistVersion(root, WORKSPACE_DIST, SOURCE_VERSION);

    // when: the comparison runs
    const result = compareDistVersion({ projectRoot: root });

    // then: the dist is readable, matches, and carries the version
    expect(result).toEqual({
      dist: SOURCE_VERSION,
      source: SOURCE_VERSION,
      match: true,
      distReadable: true
    });
  });

  it('when only the node_modules link exists, should fall back to it and match', () => {
    // given: a linked install with no workspace build
    const root = makeTempRoot('linked');
    writeSourcePackageJson(root);
    writeDistVersion(root, LINKED_DIST, SOURCE_VERSION);

    // when: the comparison runs
    const result = compareDistVersion({ projectRoot: root });

    // then: the fallback path is read and matches
    expect(result.match).toBe(true);
    expect(result.distReadable).toBe(true);
    expect(result.dist).toBe(SOURCE_VERSION);
  });

  it('when both paths exist, should prefer the workspace package copy', () => {
    // given: a workspace copy and a linked copy that disagree
    const root = makeTempRoot('precedence');
    writeSourcePackageJson(root);
    writeDistVersion(root, WORKSPACE_DIST, SOURCE_VERSION);
    writeDistVersion(root, LINKED_DIST, '0.0.1');

    // when: the comparison runs
    const result = compareDistVersion({ projectRoot: root });

    // then: the workspace copy wins and matches
    expect(result.dist).toBe(SOURCE_VERSION);
    expect(result.match).toBe(true);
  });

  it('when neither path exists, should report the dist as unreadable', () => {
    // given: a fresh clone with no build output
    const root = makeTempRoot('absent');
    writeSourcePackageJson(root);

    // when: the comparison runs
    const result = compareDistVersion({ projectRoot: root });

    // then: dist is absent, so the informational state applies
    expect(result).toEqual({
      dist: null,
      source: SOURCE_VERSION,
      match: false,
      distReadable: false
    });
  });

  it('when the shared package dist is stale, should report a mismatch', () => {
    // given: a built version that is behind the source package.json
    const root = makeTempRoot('stale');
    writeSourcePackageJson(root);
    writeDistVersion(root, WORKSPACE_DIST, '5.0.13');

    // when: the comparison runs
    const result = compareDistVersion({ projectRoot: root });

    // then: the dist is readable but does not match
    expect(result.distReadable).toBe(true);
    expect(result.match).toBe(false);
  });
});

describe('(render) dist-source-version row shape', () => {
  it('when the check runs, should emit exactly one row with the build id', () => {
    // given: a project with a matching workspace build
    const root = makeTempRoot('render');
    writeSourcePackageJson(root);
    writeDistVersion(root, WORKSPACE_DIST, SOURCE_VERSION);

    // when: the check runs
    const rows = runCheck(root);

    // then: exactly one row is emitted with the expected id
    expect(rows).toHaveLength(1);
    expect(only(rows).id).toBe('build:dist-version-matches-source');
  });
});

describe('(a11y) dist-source-version messages', () => {
  it('when dist is absent, should stay informational and name the real path', () => {
    // given: a fresh clone
    const root = makeTempRoot('absent-message');

    // when: the check runs
    const row = only(runCheck(root));

    // then: it is not red, and the remedy names the shared package dist
    expect(row.ok).toBe(true);
    expect(row.message).toContain(REAL_PATH);
    expect(row.message).not.toContain('dist/shared/version.js');
  });

  it('when dist matches, should say the shared package ships the version', () => {
    // given: a matching workspace build
    const root = makeTempRoot('match-message');
    writeSourcePackageJson(root);
    writeDistVersion(root, WORKSPACE_DIST, SOURCE_VERSION);

    // when: the check runs
    const row = only(runCheck(root));

    // then: the pass row names the path and the version
    expect(row.ok).toBe(true);
    expect(row.message).toContain(REAL_PATH);
    expect(row.message).toContain(SOURCE_VERSION);
  });

  it('when dist is stale, should fail and point at the shared package source', () => {
    // given: a stale workspace build
    const root = makeTempRoot('stale-message');
    writeSourcePackageJson(root);
    writeDistVersion(root, WORKSPACE_DIST, '5.0.13');

    // when: the check runs
    const row = only(runCheck(root));

    // then: the red row names both the built path and the source file
    expect(row.ok).toBe(false);
    expect(row.message).toContain(REAL_PATH);
    expect(row.message).toContain('packages/peaks-loop-shared/src/version.ts');
  });
});

describe('(integration) dist-source-version filesystem boundary', () => {
  it('when the project root cannot be resolved, should stay informational', () => {
    // given: a context whose resolver returns no root
    // when: the check runs
    const row = only(runCheck(null));

    // then: no filesystem read happens and the row is not red
    expect(row.ok).toBe(true);
    expect(row.message).toContain(REAL_PATH);
  });
});
