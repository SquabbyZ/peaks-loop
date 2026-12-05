// tests/unit/prd/prd-blocks-resolution.test.ts
//
// F5/F9 (G24): `peaks prd check-blocks` resolves the PRD artifact through the
// shared request resolver, so the writer's numbered spelling
// (`prd/requests/005-<rid>.md`) is found as well as the bare `<rid>.md`. A
// missing or unreadable artifact carries a stable code and is never read as a
// pass.
//
// Dimensions covered:
//   - behavior:    resolution + the outcome code for each state
//   - integration: a real on-disk session tree under .peaks/_runtime
//   - render:      the report's artifactPath / findings shape
//   - a11y:        the stable code a --json consumer branches on

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../_setup/tmp-workspace.js';
import {
  checkPrdBlocks,
  type PrdBlocksReport
} from '../../../src/services/prd/prd-blocks-checker.js';

declareDimensions('tests/unit/prd/prd-blocks-resolution.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SESSION_ID = 'test-session';
const RID = '2026-12-06-governance-batch-4';

/** A PRD body that satisfies all three default-required blocks. */
const COMPLETE_BODY = [
  '## Goals',
  '',
  '- ship the governance batch so the workflow stops blocking on known defects',
  '',
  '## 业务场景',
  '',
  '- target users are LLM-driven coding workflows; the business flow is CLI verification.',
  '- 业务禁区: the red line and the human-nl-choice-only rule must not change.',
  '',
  '## 边界 case',
  '',
  '- a missing artifact must fail closed with a stable code, never pass silently.',
  '',
  '## UI 装配意图',
  '',
  '- machine-only CLI output; no page, route or component surface is involved here.',
  ''
].join('\n');

function seedPrdArtifact(root: string, fileName: string, body: string): string {
  const dir = join(root, '.peaks', '_runtime', SESSION_ID, 'prd', 'requests');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, fileName);
  writeFileSync(path, body, 'utf8');
  return path;
}

describe('Scenario: behavior — the shared resolver finds both filename spellings', () => {
  const ws = withTmpWorkspacePerTest('peaks-prd-blocks-');

  it('when the artifact carries the numbered prefix, should resolve it and pass', () => {
    // given: the writer's numbered spelling under the session's prd/requests
    // when: check-blocks reads the request id
    // then: the numbered file is found and every required block is satisfied
    seedPrdArtifact(ws().path, `005-${RID}.md`, COMPLETE_BODY);

    const report: PrdBlocksReport = checkPrdBlocks(ws().path, RID);

    expect(report.ok).toBe(true);
    expect(report.code).toBe('PRD_BLOCKS_OK');
    expect(report.artifactPath).toContain(`005-${RID}.md`);
  });

  it('when the artifact carries the bare request id, should resolve it too', () => {
    // given: the legacy bare spelling under the same directory
    // when: check-blocks reads the request id
    // then: the bare file is found and passes
    seedPrdArtifact(ws().path, `${RID}.md`, COMPLETE_BODY);

    const report = checkPrdBlocks(ws().path, RID);

    expect(report.ok).toBe(true);
    expect(report.code).toBe('PRD_BLOCKS_OK');
    expect(report.artifactPath).toContain(`${RID}.md`);
  });

  it('when no artifact exists, should fail closed with the not-found code', () => {
    // given: a session tree with no prd/requests artifact for the request id
    // when: check-blocks runs
    // then: it reports not-found, never a pass
    const report = checkPrdBlocks(ws().path, RID);

    expect(report.ok).toBe(false);
    expect(report.code).toBe('PRD_ARTIFACT_NOT_FOUND');
    expect(report.artifactPath).toBe('(not found)');
  });

  it('when the artifact exists but carries the required blocks nowhere, should name the incomplete code', () => {
    // given: an artifact with goals but none of the required design blocks
    // when: check-blocks runs
    // then: the file was read and the outcome is incomplete, not not-found
    seedPrdArtifact(ws().path, `001-${RID}.md`, '## Goals\n\n- something concrete but short\n');

    const report = checkPrdBlocks(ws().path, RID);

    expect(report.ok).toBe(false);
    expect(report.code).toBe('PRD_BLOCKS_INCOMPLETE');
    expect(report.artifactPath).toContain(`001-${RID}.md`);
  });
});

describe('Scenario: integration — an unreadable artifact is its own stable state', () => {
  const ws = withTmpWorkspacePerTest('peaks-prd-blocks-unreadable-');

  it('when the artifact path is a directory, should report unreadable rather than pass', () => {
    // given: a directory named like the artifact, so readFileSync throws
    // when: check-blocks reads it
    // then: the outcome is unreadable and the gate does not pass
    const dir = join(ws().path, '.peaks', '_runtime', SESSION_ID, 'prd', 'requests', `${RID}.md`);
    mkdirSync(dir, { recursive: true });

    const report = checkPrdBlocks(ws().path, RID);

    expect(report.ok).toBe(false);
    expect(report.code).toBe('PRD_ARTIFACT_UNREADABLE');
    expect(report.artifactPath).toContain(`${RID}.md`);
  });
});

describe('Scenario: render — the report names what it read', () => {
  const ws = withTmpWorkspacePerTest('peaks-prd-blocks-render-');

  it('when the numbered artifact is read, should carry four block findings', () => {
    // given: a complete numbered artifact
    // when: the report is produced
    // then: all four block rows are present and none carries an issue
    seedPrdArtifact(ws().path, `002-${RID}.md`, COMPLETE_BODY);

    const report = checkPrdBlocks(ws().path, RID);

    expect(report.findings).toHaveLength(4);
    expect(report.findings.every((finding) => finding.issues.length === 0)).toBe(true);
  });
});

describe('Scenario: a11y — the --json code is the branchable outcome', () => {
  const ws = withTmpWorkspacePerTest('peaks-prd-blocks-a11y-');

  it('when the artifact is absent, should expose a SCREAMING_SNAKE code', () => {
    // given: no artifact for the request id
    // when: the report is read as data
    // then: the code is the stable not-found token
    const report = checkPrdBlocks(ws().path, RID);

    expect(report.code).toBe('PRD_ARTIFACT_NOT_FOUND');
    expect(report.code).toMatch(/^PRD_[A-Z_]+$/);
  });
});
