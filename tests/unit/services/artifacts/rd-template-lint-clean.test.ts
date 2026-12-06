// tests/unit/services/artifacts/rd-template-lint-clean.test.ts
//
// F22 (G26): `peaks request init --role rd` must produce a minimal artifact with
// no lint ERROR. The RD template used to carry `<path>` / `<percent>`
// placeholder tokens under the prose sections, so the PRISTINE template failed
// `peaks request lint` and the `rd:draft -> spec-locked` transition refused a
// producer that had done nothing wrong.
//
// 5.0.5 adds ONE non-blocking finding to the pristine template on purpose: the
// `## Quality contract` section ships with `...` field values, so
// `RD_QUALITY_CONTRACT_MISSING` warns until the writer fills it. A warning does
// not feed `ok` (only error-severity findings do), so the transition stays open.
//
// The lint placeholder RULE is unchanged (the preserved behavior): a manually
// added unfilled `changedPath: <path>` still fails. Only the template stopped
// shipping tokens it could not fill.
//
// Dimensions covered:
//   - behavior:    the pristine artifact has no error finding; allow-incomplete still needs a reason
//   - integration: a real on-disk init -> lint round-trip
//   - render:      the rendered body still carries the Changed paths heading
//   - a11y:        the refusal code a caller reads

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { lintRequestArtifact } from '../../../../src/services/artifacts/artifact-lint-service.js';
import { createRequestArtifact } from '../../../../src/services/artifacts/request-artifact-service.js';
import { runTransitionPreflight } from '../../../../src/cli/commands/request-transition-preflight.js';

declareDimensions('tests/unit/services/artifacts/rd-template-lint-clean.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SESSION_ID = 'test-session';
const RID = '2026-12-06-governance-batch-4';

async function initRd(root: string): Promise<void> {
  await createRequestArtifact({
    role: 'rd',
    requestId: RID,
    projectRoot: root,
    sessionId: SESSION_ID,
    apply: true
  });
}

describe('Scenario: behavior — the pristine RD artifact is lint-clean', () => {
  const ws = withTmpWorkspacePerTest('peaks-rd-template-');

  it('when the RD template is initialized and linted, should report no error findings', async () => {
    // given: the artifact `request init --role rd` writes
    // when: it is linted with the unchanged placeholder rules
    // then: the pristine template is non-blocking — its only finding is the
    //       advisory quality-contract warning, and `ok` stays true
    await initRd(ws().path);

    const report = await lintRequestArtifact({
      projectRoot: ws().path,
      role: 'rd',
      requestId: RID,
      sessionId: SESSION_ID
    });

    expect(report?.ok).toBe(true);
    expect(report?.findings.filter((finding) => finding.severity === 'error')).toEqual([]);
    expect(report?.findings.map((finding) => finding.code)).toEqual([
      'RD_QUALITY_CONTRACT_MISSING'
    ]);
  });

  it('when a writer adds an unfilled changedPath token, should still refuse it', async () => {
    // given: the same artifact with a hand-added placeholder under Changed paths
    // when: it is linted
    // then: the placeholder rule still fires (the rule itself did not weaken)
    const { writeFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    await initRd(ws().path);
    const path = join(
      ws().path,
      '.peaks',
      '_runtime',
      SESSION_ID,
      'rd',
      'requests',
      `001-${RID}.md`
    );
    const { readFileSync } = await import('node:fs');
    writeFileSync(path, `${readFileSync(path, 'utf8')}\nchangedPath: <path>\n`, 'utf8');

    const report = await lintRequestArtifact({
      projectRoot: ws().path,
      role: 'rd',
      requestId: RID,
      sessionId: SESSION_ID
    });

    expect(report?.ok).toBe(false);
    expect(report?.findings.some((finding) => finding.text.startsWith('changedPath:'))).toBe(true);
  });
});

describe('Scenario: integration — a real init writes a resolvable artifact', () => {
  const ws = withTmpWorkspacePerTest('peaks-rd-template-init-');

  it('when init runs with --apply, should write the artifact under the session', async () => {
    // given: a fresh project
    // when: request init --role rd --apply runs
    // then: the artifact is on disk in the session's rd/requests directory
    const created = await createRequestArtifact({
      role: 'rd',
      requestId: RID,
      projectRoot: ws().path,
      sessionId: SESSION_ID,
      apply: true
    });

    expect(created.applied).toBe(true);
    expect(created.path).toContain(RID);
    const report = await lintRequestArtifact({
      projectRoot: ws().path,
      role: 'rd',
      requestId: RID,
      sessionId: SESSION_ID
    });
    expect(report).not.toBeNull();
  });
});

describe('Scenario: render — the template still asks for the declaration', () => {
  const ws = withTmpWorkspacePerTest('peaks-rd-template-render-');

  it('when the template is initialized, should carry the Changed paths heading', async () => {
    // given: the rendered RD artifact
    // when: its body is read
    // then: the heading that switches the declaration on is present
    const created = await createRequestArtifact({
      role: 'rd',
      requestId: RID,
      projectRoot: ws().path,
      sessionId: SESSION_ID
    });

    expect(created.content).toContain('## Changed paths');
    expect(created.content).not.toContain('changedPath: <path>');
  });
});

describe('Scenario: a11y — a bypass still names the missing reason', () => {
  const ws = withTmpWorkspacePerTest('peaks-rd-template-bypass-');

  it('when allow-incomplete is passed without a reason, should refuse by name', async () => {
    // given: a real RD artifact and no --reason
    // when: the transition preflight runs with allow-incomplete
    // then: it refuses with BYPASS_REASON_REQUIRED
    await initRd(ws().path);
    const { io, captured } = makeCapturedIo();

    const preflight = await runTransitionPreflight(io, RID, 'rd', {
      role: 'rd',
      state: 'spec-locked',
      project: ws().path,
      allowIncomplete: true,
      json: true
    });

    expect(preflight.proceed).toBe(false);
    expect(process.exitCode).toBe(1);
    const envelope = JSON.parse(captured.text()) as { code?: string };
    expect(envelope.code).toBe('BYPASS_REASON_REQUIRED');
    process.exitCode = undefined;
  });
});
