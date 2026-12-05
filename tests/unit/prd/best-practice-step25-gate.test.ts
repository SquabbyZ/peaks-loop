// tests/unit/prd/best-practice-step25-gate.test.ts
//
// F12 (G25): a `prd:handed-off` transition must leave Step 2.5 evidence — a
// best-practice scan artifact OR a recorded skip. Neither present is a NAMED
// warning (`PRD_BEST_PRACTICE_SCAN_MISSING`), never a silent pass and never a
// hard gate (the PRD risk note asks for the warning form so existing flows
// keep moving).
//
// Dimensions covered:
//   - behavior:    the three evidence states (scan / skip / absent)
//   - integration: the warning rides the real `checkPrerequisites` result
//   - render:      the warning names the artifact class
//   - a11y:        the stable code a consumer branches on

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../_setup/tmp-workspace.js';
import {
  BEST_PRACTICE_STEP25_MISSING_CODE,
  findBestPracticeStep25Evidence
} from '../../../src/services/prd/best-practice-step25.js';
import { checkPrerequisites } from '../../../src/services/artifacts/artifact-prerequisites.js';

declareDimensions('tests/unit/prd/best-practice-step25-gate.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SESSION_ID = 'test-session';
const RID = '2026-12-06-governance-batch-4';
const PRD_BODY =
  '## Goals\n\n- ship the governance batch\n\n## Acceptance criteria\n\n- AC-1 passes\n';

function seedPrd(root: string): void {
  const dir = join(root, '.peaks', '_runtime', SESSION_ID, 'prd', 'requests');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `005-${RID}.md`), PRD_BODY, 'utf8');
}

function writeBestPractice(root: string, relative: string, body: string): void {
  const path = join(root, 'best-practice', relative);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, body, 'utf8');
}

describe('Scenario: behavior — the three evidence states are told apart', () => {
  const ws = withTmpWorkspacePerTest('peaks-step25-evidence-');

  it('when no best-practice directory exists, should report absent', () => {
    // given: a project with no Step 2.5 record
    // when: the evidence is read
    // then: the state is absent and names no path
    const evidence = findBestPracticeStep25Evidence(ws().path);

    expect(evidence.kind).toBe('absent');
    expect(evidence.path).toBeNull();
  });

  it('when a recommendation artifact exists, should report a scan', () => {
    // given: a best-practice table at the primary path
    // when: the evidence is read
    // then: the state is scan and the path names the artifact
    writeBestPractice(
      ws().path,
      '2026-12-06-batch-4.md',
      '# Best-Practice Scan\n\n- recommendation\n'
    );

    const evidence = findBestPracticeStep25Evidence(ws().path);

    expect(evidence.kind).toBe('scan');
    expect(evidence.path).toContain('2026-12-06-batch-4.md');
  });

  it('when a SKIPPED refusal is recorded, should report a skip', () => {
    // given: a refusal carrying the SKIPPED marker under skipped/
    // when: the evidence is read
    // then: the state is skip, not absent and not a real scan
    writeBestPractice(ws().path, 'skipped/2026-12-06-batch-4.md', '> SKIPPED — synthetic lookup\n');

    const evidence = findBestPracticeStep25Evidence(ws().path);

    expect(evidence.kind).toBe('skip');
    expect(evidence.path).toContain(join('skipped', '2026-12-06-batch-4.md'));
  });
});

describe('Scenario: integration — the handed-off gate warns by name', () => {
  const ws = withTmpWorkspacePerTest('peaks-step25-gate-');

  it('when no scan or skip exists, should warn with the stable code', async () => {
    // given: a valid PRD artifact and no best-practice record
    // when: the prd:handed-off prerequisites are checked
    // then: the absent evidence is a named warning, not a failure
    seedPrd(ws().path);

    const result = await checkPrerequisites({
      projectRoot: ws().path,
      sessionId: SESSION_ID,
      role: 'prd',
      newState: 'handed-off',
      requestId: RID,
      requestType: 'feature',
      emitEvents: false
    });

    expect(result.ok).toBe(true);
    expect(result.warnings.map((warning) => warning.code)).toContain(
      BEST_PRACTICE_STEP25_MISSING_CODE
    );
  });

  it('when a scan artifact exists, should not emit the missing warning', async () => {
    // given: a valid PRD artifact and a recorded scan
    // when: the prerequisites are checked
    // then: no Step 2.5 warning is present
    seedPrd(ws().path);
    writeBestPractice(
      ws().path,
      '2026-12-06-batch-4.md',
      '# Best-Practice Scan\n\n- recommendation\n'
    );

    const result = await checkPrerequisites({
      projectRoot: ws().path,
      sessionId: SESSION_ID,
      role: 'prd',
      newState: 'handed-off',
      requestId: RID,
      requestType: 'feature',
      emitEvents: false
    });

    expect(result.warnings.map((warning) => warning.code)).not.toContain(
      BEST_PRACTICE_STEP25_MISSING_CODE
    );
  });

  it('when a recorded skip exists, should not emit the missing warning', async () => {
    // given: a valid PRD artifact and a recorded SKIPPED refusal
    // when: the prerequisites are checked
    // then: the skip satisfies Step 2.5 and no missing warning is present
    seedPrd(ws().path);
    writeBestPractice(ws().path, 'skipped/2026-12-06-batch-4.md', '> SKIPPED — synthetic lookup\n');

    const result = await checkPrerequisites({
      projectRoot: ws().path,
      sessionId: SESSION_ID,
      role: 'prd',
      newState: 'handed-off',
      requestId: RID,
      requestType: 'feature',
      emitEvents: false
    });

    expect(result.warnings.map((warning) => warning.code)).not.toContain(
      BEST_PRACTICE_STEP25_MISSING_CODE
    );
  });
});

describe('Scenario: render — the warning names the artifact class', () => {
  const ws = withTmpWorkspacePerTest('peaks-step25-render-');

  it('when the warning is emitted, should name best-practice and the scan command', async () => {
    // given: the absent state through the real checker
    // when: the warning is read
    // then: its text names the best-practice artifact class and the repair
    seedPrd(ws().path);
    const result = await checkPrerequisites({
      projectRoot: ws().path,
      sessionId: SESSION_ID,
      role: 'prd',
      newState: 'handed-off',
      requestId: RID,
      requestType: 'feature',
      emitEvents: false
    });
    const warning = result.warnings.find(
      (entry) => entry.code === BEST_PRACTICE_STEP25_MISSING_CODE
    );

    expect(warning?.path).toContain('best-practice');
    expect(warning?.message).toContain('Step 2.5');
    expect(warning?.message).toContain('peaks best-practice-scan');
  });
});

describe('Scenario: a11y — the code is stable and branchable', () => {
  it('should publish a SCREAMING_SNAKE code constant', () => {
    // given: the warning code exported by the service
    // when: its spelling is read
    // then: it is a stable token a consumer can filter on
    expect(BEST_PRACTICE_STEP25_MISSING_CODE).toBe('PRD_BEST_PRACTICE_SCAN_MISSING');
  });
});
