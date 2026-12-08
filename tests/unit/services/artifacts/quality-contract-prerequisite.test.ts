// tests/unit/services/artifacts/quality-contract-prerequisite.test.ts
//
// 5.0.5 makes the pre-code feedforward quality contract an `rd:qa-handoff`
// artifact (`rd/quality-contract-<rid>.md`) without retroactively deadlocking
// the rids already in flight under the 5.0.x line.
//
// Three claims are pinned, each with a control that fails if the mechanism is
// weakened:
//   - the row carries the eight literal markers and declares the v5.1.0 window;
//   - BELOW the window a missing file is the named `QUALITY_CONTRACT_GRACE`
//     warning (ok stays true), and AT/ABOVE it the same missing file is a hard
//     `absent` entry — one row, two verdicts chosen by the installed release;
//   - a present but empty contract is a `body` refusal, never a pass.
// The integration arms run the REAL template/lint pair: a pristine
// `request init --role rd` warns on the placeholder section, and filling it
// clears the warning. The RD request section and the artifact are separate
// surfaces; the lint guards the former, the prerequisite guards the latter.
//
// Dimensions covered: render / behavior / integration / a11y.

import { readFileSync, writeFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import {
  checkPrerequisites,
  getPrerequisitesFor,
  type ArtifactPrerequisite,
  type RequestType
} from '../../../../src/services/artifacts/artifact-prerequisites.js';
import { lintRequestArtifact } from '../../../../src/services/artifacts/artifact-lint-service.js';
import { createRequestArtifact } from '../../../../src/services/artifacts/request-artifact-service.js';
import {
  makeProjectRoot,
  RID_A,
  seedCompleteSlice,
  SESSION_ID,
  writeArtifact
} from './_audit-artifact-rid-fixtures.js';

declareDimensions('tests/unit/services/artifacts/quality-contract-prerequisite.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const CONTRACT_RELATIVE = 'rd/quality-contract-<rid>.md';
const CONTRACT_PATH = `rd/quality-contract-${RID_A}.md`;
/** The two sides of the declared window. */
const BEFORE_WINDOW = 'v5.0.4';
const AT_WINDOW = 'v5.1.0';
const FIELDS = ['scope', 'inputs', 'outputs', 'size budget', 'states', 'tests first', 'non-goals'];

/** A body that satisfies every declared marker. */
const COMPLETE_CONTRACT = [
  `# Quality contract — ${RID_A}`,
  '',
  '## Quality contract',
  '',
  ...FIELDS.map((field) => `- ${field}: written for this slice`),
  ''
].join('\n');

function qualityRow(requestType: RequestType): ArtifactPrerequisite | undefined {
  return getPrerequisitesFor('rd', 'qa-handoff', requestType).find(
    (prerequisite) => prerequisite.relativePath === CONTRACT_RELATIVE
  );
}

async function gateAt(
  projectRoot: string,
  installedVersion: string,
  requestType: RequestType = 'feature',
  requestId: string = RID_A
) {
  return checkPrerequisites({
    projectRoot,
    sessionId: SESSION_ID,
    role: 'rd',
    newState: 'qa-handoff',
    requestType,
    requestId,
    installedVersion
  });
}

describe('Scenario: render — the row and its markers are declared once per code table', () => {
  it('when the feature table is read, should carry the row with every field and the v5.1.0 window', () => {
    // given: the shipped rd:qa-handoff table for a feature slice
    // when: the quality-contract row is read off it
    // then: the path, the eight markers and the closing release are exactly
    //       what the gate reads
    const row = qualityRow('feature');
    expect(row).toBeDefined();
    expect(row?.mustContain).toEqual(['## Quality contract', ...FIELDS]);
    expect(row?.headingMustContain).toEqual(['Quality contract']);
    expect(row?.backCompat).toBe(true);
    expect(row?.backCompatUntil).toBe('v5.1.0');
    expect(row?.hardFailAfterWindow).toBe(true);
  });

  it('when bugfix hands off, should carry the row; docs should carry none', () => {
    // given: one code table and one minimal table
    // when: each is filtered by the declared path
    // then: the code slice owes the contract and the docs slice does not
    expect(qualityRow('bugfix')).toBeDefined();
    expect(qualityRow('docs')).toBeUndefined();
  });
});

describe('Scenario: behavior — one row, two verdicts chosen by the installed release', () => {
  it('when the installed release is below the window, should warn with QUALITY_CONTRACT_GRACE', async () => {
    // given: a complete legacy slice with no quality contract on disk
    // when: the gate runs at a 5.0.x build
    // then: the file is a named grace warning, not a hard entry, and ok stays true
    const projectRoot = makeProjectRoot();
    seedCompleteSlice(projectRoot, RID_A, { qualityContract: false });

    const result = await gateAt(projectRoot, BEFORE_WINDOW);

    const warning = result.warnings.find((entry) => entry.path === CONTRACT_PATH);
    expect(result.ok).toBe(true);
    expect(warning?.code).toBe('quality-contract-<rid>-missing-deprecated-in-v5.1.0');
    expect(warning?.message).toContain('QUALITY_CONTRACT_GRACE');
    expect(result.missing.map((entry) => entry.path)).not.toContain(CONTRACT_PATH);
  });

  it('when the installed release reaches the window, should block the handoff by name', async () => {
    // given: the same slice and no quality contract
    // when: the gate runs AT the closing release
    // then: the file is a hard absent entry and it is no longer a warning
    const projectRoot = makeProjectRoot();
    seedCompleteSlice(projectRoot, RID_A, { qualityContract: false });

    const result = await gateAt(projectRoot, AT_WINDOW);

    expect(result.ok).toBe(false);
    expect(result.missing).toContainEqual(
      expect.objectContaining({ path: CONTRACT_PATH, kind: 'absent' })
    );
    expect(result.warnings.map((entry) => entry.path)).not.toContain(CONTRACT_PATH);
  });

  it('when the contract exists but is empty, should refuse it as a body violation', async () => {
    // given: an empty file at the declared path
    // when: the gate runs at the closing release
    // then: it is a body refusal, so the file's existence alone is never a pass
    const projectRoot = makeProjectRoot();
    seedCompleteSlice(projectRoot, RID_A, { qualityContract: false });
    writeArtifact(projectRoot, CONTRACT_PATH, '');

    const result = await gateAt(projectRoot, AT_WINDOW);

    expect(result.missing).toContainEqual(
      expect.objectContaining({ path: CONTRACT_PATH, kind: 'body' })
    );
  });

  it('when the contract carries every field, should pass at the closing release', async () => {
    // given: a body with the heading and all seven field markers
    // when: the gate runs at the closing release
    // then: the path is neither missing nor warned about
    const projectRoot = makeProjectRoot();
    seedCompleteSlice(projectRoot, RID_A, { qualityContract: false });
    writeArtifact(projectRoot, CONTRACT_PATH, COMPLETE_CONTRACT);

    const result = await gateAt(projectRoot, AT_WINDOW);

    expect(result.missing.map((entry) => entry.path)).not.toContain(CONTRACT_PATH);
    expect(result.warnings.map((entry) => entry.path)).not.toContain(CONTRACT_PATH);
    expect(result.ok).toBe(true);
  });

  it('when two in-flight rids are judged at a 5.0.x build, should not deadlock either', async () => {
    // given: two complete legacy slices, neither carrying a contract
    // when: each is gated at a 5.0.x build
    // then: both stay open and the ONLY quality-contract entry is the grace warning
    const projectRoot = makeProjectRoot();
    const secondRid = '2026-12-06-governance-batch-4';
    seedCompleteSlice(projectRoot, RID_A, { qualityContract: false });
    seedCompleteSlice(projectRoot, secondRid, { qualityContract: false });

    for (const rid of [RID_A, secondRid]) {
      const result = await gateAt(projectRoot, BEFORE_WINDOW, 'feature', rid);
      const scopedPath = `rd/quality-contract-${rid}.md`;
      expect(result.ok, rid).toBe(true);
      expect(
        result.missing.map((entry) => entry.path),
        rid
      ).not.toContain(scopedPath);
      expect(
        result.warnings.some((entry) => entry.path === scopedPath),
        rid
      ).toBe(true);
    }
  });
});

describe('Scenario: integration — init writes the section, lint warns until it is filled', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-contract-');
  const RID = '2026-12-07-quality-contract';
  // A non-date session id: `createRequestArtifact` refuses a date-shaped id
  // unless that session dir exists, and this fixture needs no real session.
  const LINT_SESSION = 'test-session-quality-contract';

  async function initRd(): Promise<string> {
    const created = await createRequestArtifact({
      role: 'rd',
      requestId: RID,
      projectRoot: ws().path,
      sessionId: LINT_SESSION,
      apply: true
    });
    return created.path;
  }

  it('when init runs, should write the Quality contract section with every field', async () => {
    // given: a fresh project
    // when: request init --role rd writes the artifact
    // then: the section and its seven field prompts are present
    const path = await initRd();
    const content = readFileSync(path, 'utf8');

    expect(content).toContain('## Quality contract');
    for (const field of FIELDS) expect(content).toContain(`- ${field}: ...`);
  });

  it('when the placeholder section is linted, should warn with the stable code', async () => {
    // given: the pristine template
    // when: request lint runs
    // then: the only finding is the non-blocking quality-contract warning
    await initRd();
    const report = await lintRequestArtifact({
      projectRoot: ws().path,
      role: 'rd',
      requestId: RID,
      sessionId: LINT_SESSION
    });

    expect(report?.ok).toBe(true);
    expect(report?.findings.map((finding) => finding.code)).toEqual([
      'RD_QUALITY_CONTRACT_MISSING'
    ]);
    expect(report?.findings[0]?.severity).toBe('warning');
  });

  it('when the fields are filled, should clear the warning', async () => {
    // given: the same artifact with the placeholder values replaced
    // when: request lint runs again
    // then: no finding remains — the warning tracked the placeholders, not init
    const path = await initRd();
    const filled = readFileSync(path, 'utf8').replace(
      /^- (scope|inputs|outputs|size budget|states|tests first|non-goals): \.\.\.$/gm,
      '- $1: written for this slice'
    );
    writeFileSync(path, filled, 'utf8');

    const report = await lintRequestArtifact({
      projectRoot: ws().path,
      role: 'rd',
      requestId: RID,
      sessionId: LINT_SESSION
    });

    expect(report?.findings).toEqual([]);
  });

  it('when the section is removed, should warn that it is absent', async () => {
    // given: an artifact whose Quality contract section was deleted
    // when: request lint runs
    // then: the same stable code reports the missing section
    const path = await initRd();
    const withoutSection = readFileSync(path, 'utf8').replace(
      /## Quality contract[\s\S]*?(?=\n## )/,
      ''
    );
    writeFileSync(path, withoutSection, 'utf8');

    const report = await lintRequestArtifact({
      projectRoot: ws().path,
      role: 'rd',
      requestId: RID,
      sessionId: LINT_SESSION
    });

    const finding = report?.findings.find(
      (candidate) => candidate.code === 'RD_QUALITY_CONTRACT_MISSING'
    );
    expect(finding?.severity).toBe('warning');
    expect(finding?.reason).toContain('no `## Quality contract` section');
  });
});

describe('Scenario: a11y — the warning names the artifact and the window', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-contract-text-');

  it('when the contract is missing below the window, should name the path and the closing release', async () => {
    // given: a complete slice with no quality contract
    // when: the grace warning is produced
    // then: the message carries the path, the marker and the release a reader acts on
    seedCompleteSlice(ws().path, RID_A, { qualityContract: false });
    const result = await gateAt(ws().path, BEFORE_WINDOW);
    const warning = result.warnings.find((entry) => entry.path === CONTRACT_PATH);

    expect(warning?.path).toContain('rd/quality-contract-');
    expect(warning?.message).toContain('QUALITY_CONTRACT_GRACE');
    expect(warning?.message).toContain('v5.1.0');
  });
});
