// tests/unit/services/artifacts/api-db-prerequisite-gate.test.ts
//
// P4 (`api-db-standards`): the workflow gate demands an API contract summary and
// a DB schema summary at `rd:qa-handoff`, each with an escape hatch so a slice
// with no API or DB surface is not deadlocked.
//
// THE WINDOW IS THE HARD PART. Both rows ship inside a one-minor back-compat
// window that closes at v4.7.0. Inside it a missing file is a named
// `prerequisiteWarnings` entry (never a silent pass); once the window closes it
// is a hard `PREREQUISITES_MISSING` failure. The arms below drive BOTH sides of
// that boundary through the injected `installedVersion`, the same seam
// `missingPrerequisiteWarning` and the commit-leg gate already expose.
//
// Dimensions: render (the table contract), behavior (body markers + window),
// integration (a real session tree through the real gate and refusal printer),
// a11y (the refusal envelope a producer reads).

import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  checkPrerequisites,
  getPrerequisitesFor,
  type ArtifactPrerequisite
} from '../../../../src/services/artifacts/artifact-prerequisites.js';
import { missingPrerequisiteWarning } from '../../../../src/services/artifacts/prerequisite-checks.js';
import { PrerequisitesNotSatisfiedError } from '../../../../src/services/artifacts/request-artifact-state-helpers.js';
import { transitionRequestArtifact } from '../../../../src/services/artifacts/request-artifact-service.js';
import { reportTransitionFailure } from '../../../../src/cli/commands/request-transition-failures.js';
import {
  makeProjectRoot,
  RID_A,
  seedCompleteSlice,
  SESSION_ID,
  writeArtifact
} from './_audit-artifact-rid-fixtures.js';

declareDimensions(
  'tests/unit/services/artifacts/api-db-prerequisite-gate.test.ts',
  ['render', 'behavior', 'integration', 'a11y'],
  []
);

const API_PATH = 'api/contract-<rid>.md';
const DB_PATH = 'db/schema-<rid>.md';
const API_RESOLVED = `api/contract-${RID_A}.md`;
const DB_RESOLVED = `db/schema-${RID_A}.md`;
/** The release that closes the one-minor window both rows declare. */
const WINDOW_CLOSE = 'v4.7.0';
/** The release that ships the rows — the window is still open here. */
const WINDOW_OPEN = 'v4.6.3';

function qaHandoffRows(): ReadonlyArray<ArtifactPrerequisite> {
  return getPrerequisitesFor('rd', 'qa-handoff', 'feature');
}

function row(relativePath: string): ArtifactPrerequisite {
  const found = qaHandoffRows().find((candidate) => candidate.relativePath === relativePath);
  expect(found, `${relativePath} is not in the rd:qa-handoff feature row`).toBeDefined();
  return found as ArtifactPrerequisite;
}

async function gateAt(projectRoot: string, installedVersion: string) {
  return checkPrerequisites({
    projectRoot,
    sessionId: SESSION_ID,
    role: 'rd',
    newState: 'qa-handoff',
    requestType: 'feature',
    requestId: RID_A,
    emitEvents: false,
    installedVersion
  });
}

afterEach(() => {
  process.exitCode = undefined;
});

describe('Scenario: render — the table carries both summaries with an escape hatch', () => {
  it('when the feature handoff row is read, should list both artifacts and their markers', () => {
    // given: the shipped rd:qa-handoff FEATURE row
    // when: the two P4 prerequisites are looked up
    // then: each is present with the exact mustContainAny escape hatch
    expect(row(API_PATH).mustContainAny).toEqual(['## Endpoints', 'N/A — no api surface']);
    expect(row(DB_PATH).mustContainAny).toEqual(['## Tables', 'N/A — no db surface']);
  });

  it('when refactor hands off, should carry both rows through the feature-table alias', () => {
    // given: REFACTOR_TABLE is a reference to FEATURE_TABLE
    // when: the refactor row is read
    // then: both artifacts are demanded without a second wiring edit
    const paths = getPrerequisitesFor('rd', 'qa-handoff', 'refactor').map(
      (candidate) => candidate.relativePath
    );
    expect(paths).toContain(API_PATH);
    expect(paths).toContain(DB_PATH);
  });
});

describe('Scenario: behavior — the body markers decide pass or fail', () => {
  it('when both summaries carry a marker, should pass the gate with neither path unmet', async () => {
    // given: a complete slice whose two P4 artifacts use the no-surface stub
    // when: the real gate runs
    // then: neither path is missing or warned about
    const root = makeProjectRoot();
    seedCompleteSlice(root, RID_A);
    const result = await gateAt(root, WINDOW_CLOSE);
    expect(result.ok).toBe(true);
    expect(result.missing.map((entry) => entry.path)).toEqual([]);
  });

  it('when a summary exists without either marker, should report it as a body failure', async () => {
    // given: an API file that names neither `## Endpoints` nor the stub
    // when: the real gate runs
    // then: the path is unmet with `kind: body`, so the producer knows the file exists
    const root = makeProjectRoot();
    seedCompleteSlice(root, RID_A);
    writeArtifact(root, API_RESOLVED, '# API notes\n\nNo sections at all.\n');
    const result = await gateAt(root, WINDOW_CLOSE);
    expect(result.ok).toBe(false);
    expect(result.missing).toContainEqual(
      expect.objectContaining({ path: API_RESOLVED, kind: 'body' })
    );
  });
});

describe('Scenario: behavior — the one-minor window closes into a hard failure', () => {
  it('when the window is open, should warn with a code derived per artifact', async () => {
    // given: a tree with neither P4 artifact and the 4.6.3 build that ships the rows
    // when: the gate runs
    // then: each missing file is a named warning, not a silent pass
    const root = makeProjectRoot();
    const result = await gateAt(root, WINDOW_OPEN);
    const warningPaths = result.warnings.map((warning) => warning.path);
    expect(warningPaths).toContain(API_RESOLVED);
    expect(warningPaths).toContain(DB_RESOLVED);
    expect(result.warnings.find((w) => w.path === API_RESOLVED)?.code).toBe(
      'contract-<rid>-missing-deprecated-in-v4.7.0'
    );
    expect(result.warnings.find((w) => w.path === DB_RESOLVED)?.code).toBe(
      'schema-<rid>-missing-deprecated-in-v4.7.0'
    );
  });

  it('when the window has closed, should report both paths as hard missing entries', async () => {
    // given: the same tree, and a build at the closing release
    // when: the gate runs
    // then: the soft pass is gone — both paths are hard requirements
    const root = makeProjectRoot();
    const result = await gateAt(root, WINDOW_CLOSE);
    const missingPaths = result.missing.map((entry) => entry.path);
    expect(result.ok).toBe(false);
    expect(missingPaths).toContain(API_RESOLVED);
    expect(missingPaths).toContain(DB_RESOLVED);
  });

  it('when a row declares hardFailAfterWindow, should turn its warning into null at the close', () => {
    // given: the shipped P4 rows and one release on each side of the boundary
    // when: the warning helper is called with each version
    // then: open yields the warning, closed yields null (the caller's hard branch)
    const api = row(API_PATH);
    expect(missingPrerequisiteWarning(api, API_PATH, WINDOW_OPEN)).not.toBeNull();
    expect(missingPrerequisiteWarning(api, API_PATH, WINDOW_CLOSE)).toBeNull();
  });
});

describe('Scenario: integration — the refusal envelope names both artifacts', () => {
  it('when the gate is hard-failing, should exit 1 with PREREQUISITES_MISSING and both paths', async () => {
    // given: the real gate result at the closing release
    // when: the CLI refusal arm renders it
    // then: exit code 1 and data.missing carry both P4 paths
    const root = makeProjectRoot();
    const gate = await gateAt(root, WINDOW_CLOSE);
    const error = new PrerequisitesNotSatisfiedError({
      role: 'rd',
      newState: 'qa-handoff',
      sessionId: SESSION_ID,
      missing: gate.missing,
      warnings: gate.warnings
    });
    const { io, captured } = makeCapturedIo();
    reportTransitionFailure(
      io,
      { role: 'rd', project: root, state: 'qa-handoff', json: true },
      RID_A,
      error
    );
    const envelope = JSON.parse(captured.text()) as {
      code: string;
      data: { missing: Array<{ path: string }> };
    };
    expect(process.exitCode).toBe(1);
    expect(envelope.code).toBe('PREREQUISITES_MISSING');
    expect(envelope.data.missing.map((entry) => entry.path)).toEqual(
      expect.arrayContaining([API_RESOLVED, DB_RESOLVED])
    );
  });

  it('when --allow-incomplete is set, should bypass and record the unmet prerequisite', async () => {
    // given: a complete slice with one hard prerequisite deleted
    // when: the transition runs with the bypass and a reason
    // then: it succeeds and the bypassed result still names the missing artifact
    const root = makeProjectRoot();
    seedCompleteSlice(root, RID_A);
    rmSync(join(root, '.peaks', '_runtime', SESSION_ID, `rd/karpathy-review-${RID_A}.md`));
    writeArtifact(
      root,
      `rd/requests/001-${RID_A}.md`,
      `# RD Request ${RID_A}\n\n- session: ${SESSION_ID}\n- state: implemented\n- type: feature\n`
    );
    const result = await transitionRequestArtifact({
      role: 'rd',
      requestId: RID_A,
      projectRoot: root,
      newState: 'qa-handoff',
      sessionId: SESSION_ID,
      allowIncomplete: true,
      reason: 'recorded bypass for the P4 gate arm',
      confirmed: true
    });
    expect(result?.state).toBe('qa-handoff');
    expect(result?.bypassedPrerequisites?.missing.map((entry) => entry.path)).toContain(
      `rd/karpathy-review-${RID_A}.md`
    );
  });

  it('when both summaries satisfy the gate, should transition to qa-handoff cleanly', async () => {
    // given: a complete slice including the two P4 artifacts
    // when: the real transition runs inside the window
    // then: it succeeds, nothing is bypassed, and neither P4 path warned
    const root = makeProjectRoot();
    seedCompleteSlice(root, RID_A);
    writeArtifact(
      root,
      `rd/requests/001-${RID_A}.md`,
      `# RD Request ${RID_A}\n\n- session: ${SESSION_ID}\n- state: implemented\n- type: feature\n`
    );
    const result = await transitionRequestArtifact({
      role: 'rd',
      requestId: RID_A,
      projectRoot: root,
      newState: 'qa-handoff',
      sessionId: SESSION_ID,
      confirmed: true
    });
    expect(result?.state).toBe('qa-handoff');
    expect(result?.bypassedPrerequisites).toBeUndefined();
    const warned = (result?.prerequisiteWarnings ?? []).map((warning) => warning.path);
    expect(warned).not.toContain(API_RESOLVED);
    expect(warned).not.toContain(DB_RESOLVED);
  });
});
