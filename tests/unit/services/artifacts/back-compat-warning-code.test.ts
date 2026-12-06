// tests/unit/services/artifacts/back-compat-warning-code.test.ts
//
// Guard for rid `rid-mut-report-warning-surfacing` (session
// `2026-10-12-session-74bd69`). Two defects were measured on that session, and
// this file pins both:
//
//   1a. The gate computed its soft-pass warnings and the CALLER dropped them.
//       `checkPrerequisites` returned `ok: true, missing: 0, warnings: 2` for
//       `rd:qa-handoff`, and `transitionRequestArtifact` read
//       `prerequisiteResult.warnings` only inside its throw — so the array was
//       built, populated and lost one frame later on the SUCCESS path. A
//       reader of a successful transition concluded every prerequisite had
//       passed.
//   1b. The shared soft-pass branch emitted the LITERAL
//       `mut-report-missing-deprecated-in-v2.14.0` for ANY `backCompat`
//       prerequisite, so the warning attached to `rd/third-party-review.md`
//       carried the MUT report's code and a consumer filtering on that code
//       matched both artifacts.
//
// So the assertions below are deliberately not "a warning exists". They are:
//   - each code names its OWN artifact, and the live prerequisites that
//     carry `backCompat` get distinct codes
//   - the code is derived, so a `backCompat` prerequisite added later gets its
//     own code with no second edit — asserted on a synthetic requirement
//   - the MUT code is byte-identical to the one CHANGELOG v2.13.3 documents
//     (`mut-report-missing-deprecated-in-v2.14.0`), so the published code did
//     not move under a document that still names it
//   - the controls: a HARD prerequisite that is missing lands in `missing`,
//     never in `warnings`; and a transition with no requirements at all
//     reports an EMPTY warning list, so a non-empty one cannot be the
//     printer's always-something habit
//   - integration: a real `.peaks/_runtime/<sid>/` tree on disk, through the
//     real `transitionRequestArtifact`, asserting the two warnings reach the
//     SUCCESS result
//
// Dimensions covered:
//   - render:      the derived code's shape per prerequisite
//   - behavior:    which list a missing prerequisite lands in, soft vs hard
//   - integration: a real tmp session tree + a real rd:qa-handoff transition
//   - a11y:        omitted — the resolver returns an envelope; the CLI printer
//                  that renders it to a human is guarded in
//                  `tests/unit/cli/request-codegraph-autorefresh.test.ts`

import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { CLI_VERSION } from 'peaks-loop-shared/version';
import {
  checkPrerequisites,
  getPrerequisitesFor,
  type ArtifactPrerequisite
} from '../../../../src/services/artifacts/artifact-prerequisites.js';
import {
  backCompatWarningCode,
  compareReleaseVersions,
  missingPrerequisiteWarning
} from '../../../../src/services/artifacts/prerequisite-checks.js';
import { transitionRequestArtifact } from '../../../../src/services/artifacts/request-artifact-service.js';
import {
  makeProjectRoot,
  RID_A,
  seedCompleteSlice,
  SESSION_ID,
  sessionRootOf,
  writeArtifact
} from './_audit-artifact-rid-fixtures.js';

declareDimensions(
  'tests/unit/services/artifacts/back-compat-warning-code.test.ts',
  ['render', 'behavior', 'integration'],
  [
    {
      dim: 'a11y',
      reason:
        'the resolver returns an envelope; rendering it to a human is guarded in tests/unit/cli/request-codegraph-autorefresh.test.ts'
    }
  ]
);

const MUT_REPORT_BARE = 'mut/mut-report.json';
const THIRD_PARTY_REVIEW_SCOPED = 'rd/third-party-review-<rid>.md';
/** `checkPrerequisites` reports the rid-SUBSTITUTED path, never the placeholder. */
const THIRD_PARTY_REVIEW_WARNING_PATH = `rd/third-party-review-${RID_A}.md`;
/** The code CHANGELOG v2.13.3 documents for the MUT soft-block. Frozen here on
 *  purpose: this is a published code, so a change to the derivation has to
 *  fail a test and be reconciled with the docs rather than drift silently. */
const DOCUMENTED_MUT_CODE = 'mut-report-missing-deprecated-in-v2.14.0';
const THIRD_PARTY_REVIEW_CODE = 'third-party-review-<rid>-missing-deprecated-in-v2.15.0';
const DESIGN_CONFORMANCE_WARNING_PATH = `design/check-${RID_A}.md`;
const DESIGN_CONFORMANCE_CODE = 'check-<rid>-missing-deprecated-in-v4.4.0';
const QUALITY_CONTRACT_WARNING_PATH = `rd/quality-contract-${RID_A}.md`;
const QUALITY_CONTRACT_CODE = 'quality-contract-<rid>-missing-deprecated-in-v5.1.0';

/** The `rd:qa-handoff` FEATURE row, read from the shipped table rather than
 *  reconstructed — a copy would keep passing after the real table changed. */
function qaHandoffRequirements(): ReadonlyArray<ArtifactPrerequisite> {
  return getPrerequisitesFor('rd', 'qa-handoff', 'feature');
}

function findRequirement(relativePath: string): ArtifactPrerequisite {
  const found = qaHandoffRequirements().find(
    (prerequisite) => prerequisite.relativePath === relativePath
  );
  expect(found, `${relativePath} is not in the rd:qa-handoff row`).toBeDefined();
  return found as ArtifactPrerequisite;
}

describe('Scenario: render — each back-compat warning names its own artifact', () => {
  it('when a prerequisite soft-passes, should derive a code from its own filename and closing release', () => {
    // given: the two prerequisites marked backCompat in the shipped table
    // when: each one's warning code is derived
    // then: each names its own artifact and release — the defect was ONE code
    //       for both
    const mutCode = backCompatWarningCode(findRequirement(MUT_REPORT_BARE));
    const thirdPartyCode = backCompatWarningCode(findRequirement(THIRD_PARTY_REVIEW_SCOPED));
    expect(mutCode).toBe(DOCUMENTED_MUT_CODE);
    expect(thirdPartyCode).toBe(THIRD_PARTY_REVIEW_CODE);
    expect(mutCode).not.toBe(thirdPartyCode);
  });

  it('when every backCompat prerequisite in the table is considered, should give each a distinct code', () => {
    // given: every prerequisite the shipped table marks backCompat
    // when: their codes are collected
    // then: there are at least the two known ones and no code is shared
    //       (a shared code is the defect, not an accepted shape)
    const softRequirements = qaHandoffRequirements().filter(
      (prerequisite) => prerequisite.backCompat === true
    );
    const codes = softRequirements.map((prerequisite) => backCompatWarningCode(prerequisite));
    expect(softRequirements.length).toBeGreaterThanOrEqual(2);
    expect(new Set(codes).size).toBe(codes.length);
    for (const prerequisite of softRequirements) {
      expect(backCompatWarningCode(prerequisite)).toContain(
        prerequisite.relativePath.split('/').pop()?.split('.')[0] ?? ''
      );
    }
  });

  it('when a backCompat prerequisite is added later, should get its own code without a second edit', () => {
    // given: a prerequisite no table has today, marked soft with its own release
    // when: its code is derived by the same function the gate calls
    // then: it identifies its own artifact and names the declared release, and
    //       is neither of the two shipped codes
    const addedLater: ArtifactPrerequisite = {
      relativePath: 'qa/traceability.json',
      description: 'a prerequisite that does not exist yet',
      backCompat: true,
      backCompatUntil: 'v9.9.9'
    };
    const code = backCompatWarningCode(addedLater);
    expect(code).toBe('traceability-missing-deprecated-in-v9.9.9');
    expect(code).not.toBe(DOCUMENTED_MUT_CODE);
    expect(code).not.toBe(backCompatWarningCode(findRequirement(THIRD_PARTY_REVIEW_SCOPED)));
  });
});

describe('Scenario: behavior — soft is reported, hard still fails, and empty stays empty', () => {
  it('when every soft prerequisite is missing on a real tree, should warn without failing', async () => {
    // given: a session tree seeded with every HARD prereq and no soft one
    // when: the gate runs for rd:qa-handoff
    // then: each soft pass is reported with its own code and ok stays true
    const projectRoot = makeProjectRoot();
    seedCompleteSlice(projectRoot, RID_A);
    const result = await checkPrerequisites({
      projectRoot,
      sessionId: SESSION_ID,
      role: 'rd',
      newState: 'qa-handoff',
      requestType: 'feature',
      requestId: RID_A
    });
    expect(result.ok).toBe(true);
    expect(result.warnings.map((warning) => warning.path)).toEqual([
      THIRD_PARTY_REVIEW_WARNING_PATH,
      MUT_REPORT_BARE,
      DESIGN_CONFORMANCE_WARNING_PATH,
      QUALITY_CONTRACT_WARNING_PATH
    ]);
    expect(result.warnings.map((warning) => warning.code)).toEqual([
      THIRD_PARTY_REVIEW_CODE,
      DOCUMENTED_MUT_CODE,
      DESIGN_CONFORMANCE_CODE,
      QUALITY_CONTRACT_CODE
    ]);
  });

  it('when a HARD prerequisite is missing, should keep it in missing and out of the soft warnings', async () => {
    // given: a seeded tree with the karpathy review deleted (no backCompat flag)
    // when: the gate runs
    // then: the hard prereq fails the gate from missing, and no soft warning is
    //       attributed to it
    const projectRoot = makeProjectRoot();
    seedCompleteSlice(projectRoot, RID_A);
    rmSync(join(sessionRootOf(projectRoot), `rd/karpathy-review-${RID_A}.md`));
    const result = await checkPrerequisites({
      projectRoot,
      sessionId: SESSION_ID,
      role: 'rd',
      newState: 'qa-handoff',
      requestType: 'feature',
      requestId: RID_A
    });
    expect(result.ok).toBe(false);
    expect(result.missing.map((entry) => entry.path)).toContain(`rd/karpathy-review-${RID_A}.md`);
    expect(result.warnings.map((warning) => warning.path)).not.toContain(
      `rd/karpathy-review-${RID_A}.md`
    );
    expect(result.warnings.map((warning) => warning.path)).toEqual([
      THIRD_PARTY_REVIEW_WARNING_PATH,
      MUT_REPORT_BARE,
      DESIGN_CONFORMANCE_WARNING_PATH,
      QUALITY_CONTRACT_WARNING_PATH
    ]);
  });

  it('when the transition requires no artifacts, should report an empty warning list — the control arm', async () => {
    // given: chore has no rd:qa-handoff row, and feature does
    // when: the gate runs for both types
    // then: the empty list means nothing was required — not a silent printer
    const projectRoot = makeProjectRoot();
    const noRequirements = await checkPrerequisites({
      projectRoot,
      sessionId: SESSION_ID,
      role: 'rd',
      newState: 'qa-handoff',
      requestType: 'chore',
      requestId: RID_A
    });
    expect(qaHandoffRequirements().length).toBeGreaterThan(0);
    expect(noRequirements.warnings).toEqual([]);
    expect(noRequirements.missing).toEqual([]);
    expect(noRequirements.ok).toBe(true);
  });
});

// 9.2's remaining half. `backCompatUntil` is a DECLARED field on the row, and
// `backCompatWarningCode` already interpolates it into the warning code — so the
// release reached the warning but was never COMPARED to anything. The oldest two
// windows closed roughly twenty minors before this build, and the newest is still
// open, so the arms below pin the comparison in BOTH directions: a closed window
// reports its release, an open one reports no expiry. These cases read their
// expectations OUT OF THE TABLE: a test holding its own copy of a release would be
// a second place for the value to live.
describe('Scenario: behavior — a declared window is compared, not merely printed', () => {
  it('when each window is compared, should report expiry exactly where the window has closed', () => {
    // given: every prerequisite the shipped table marks backCompat
    // when: each one's soft-pass warning is derived
    // then: a row whose window is behind this build names its declared release
    //       and the build compared; a row whose window is still ahead reports no
    //       expiry — so a hardcoded verdict fails in one direction or the other
    const softRows = qaHandoffRequirements().filter(
      (prerequisite) => prerequisite.backCompat === true
    );
    const declared = softRows.map((prerequisite) => prerequisite.backCompatUntil);
    expect(softRows.length).toBeGreaterThanOrEqual(2);
    // The two P4 rows share one closing release (v4.7.0), so the DECLARED value
    // is not unique per artifact; the derived CODE must still be, and the arm
    // above pins that.
    expect(new Set(declared).size).toBeGreaterThanOrEqual(2);
    for (const prerequisite of softRows) {
      const until = prerequisite.backCompatUntil;
      expect(until, 'row declares no window').toBeDefined();
      const closed = compareReleaseVersions(CLI_VERSION, String(until)) >= 0;
      const warning = missingPrerequisiteWarning(prerequisite, prerequisite.relativePath);
      if (prerequisite.hardFailAfterWindow === true) {
        // A hard-fail row has NO warning once its window closes: the transition
        // gate's own hard branch is the verdict, so the helper returns null.
        expect(warning === null, `${prerequisite.relativePath}: hard-fail row`).toBe(closed);
        continue;
      }
      const expired = warning?.expiredWindow;
      expect(
        expired !== undefined,
        `${prerequisite.relativePath}: window ${String(until)} vs build ${CLI_VERSION}`
      ).toBe(closed);
      if (closed) {
        expect(expired).toContain(String(until));
        expect(expired).toContain(CLI_VERSION);
      }
    }
  });

  it('when a window is still open, should set no expiry and leave the other fields identical', () => {
    // given: ONE row, driven at two versions — before its window closes, and after
    // when: the warning is derived at each
    // then: path / code / message are byte-identical between the two, and only
    //       the expiry differs. That is the control: a producer that set the
    //       field unconditionally, or that changed what it already emitted,
    //       fails here rather than reading as coverage.
    const shipped = findRequirement(MUT_REPORT_BARE);
    const beforeWindow = missingPrerequisiteWarning(shipped, shipped.relativePath, 'v0.0.1');
    const pastWindow = missingPrerequisiteWarning(shipped, shipped.relativePath, CLI_VERSION);
    expect(beforeWindow?.expiredWindow).toBeUndefined();
    expect(pastWindow?.expiredWindow).toBeDefined();
    expect(pastWindow?.path).toBe(beforeWindow?.path);
    expect(pastWindow?.code).toBe(beforeWindow?.code);
    expect(pastWindow?.message).toBe(beforeWindow?.message);
  });

  it('when a window closes at the running release, should report it closed', () => {
    // given: a window whose declared release IS the release this build ships
    // when: the warning is derived
    // then: closed — the declared release is the one that removes the soft pass,
    //       so on that release there is none left (the boundary the comparison
    //       is allowed to get wrong in the permissive direction)
    const closingNow: ArtifactPrerequisite = {
      relativePath: 'qa/closing-now.json',
      description: 'a prerequisite whose window closes at this release',
      backCompat: true,
      backCompatUntil: CLI_VERSION
    };
    expect(missingPrerequisiteWarning(closingNow, closingNow.relativePath)?.expiredWindow).toBe(
      `${CLI_VERSION} (installed ${CLI_VERSION})`
    );
  });

  it('when the table moves a window, should derive the new one — the value is not copied', () => {
    // given: one shipped row, with its declared release moved to each side of
    //        the release this build ships
    // when: each copy's warning is derived
    // then: the expiry follows the DECLARED field — the release it names is the
    //       moved one, and a release still ahead of this build yields no expiry
    //       at all. A producer that pinned the release, or that reported the
    //       window without comparing it, fails on one of the two arms.
    const shipped = findRequirement(THIRD_PARTY_REVIEW_SCOPED);
    const closedEarlier = { ...shipped, backCompatUntil: 'v1.0.0' };
    const beyondThisBuild = { ...shipped, backCompatUntil: 'v9.9.9' };
    expect(
      missingPrerequisiteWarning(closedEarlier, closedEarlier.relativePath)?.expiredWindow
    ).toBe(`v1.0.0 (installed ${CLI_VERSION})`);
    expect(
      missingPrerequisiteWarning(beyondThisBuild, beyondThisBuild.relativePath)?.expiredWindow
    ).toBeUndefined();
  });
});

describe('Scenario: integration — a successful transition reports its soft passes', () => {
  const ws = withTmpWorkspacePerTest('peaks-backcompat-code-');

  it('when rd:qa-handoff succeeds with every soft artifact absent, should carry all warnings on the result', async () => {
    // given: a real rd artifact past draft plus every HARD prerequisite
    // when: the transition runs for real
    // then: it succeeded and the soft passes reached its result
    //       (the artifact is written past `draft` on purpose — the lint gate
    //        owns draft → any transition, and lint is not what this pins)
    writeArtifact(
      ws().path,
      `rd/requests/001-${RID_A}.md`,
      `# RD Request ${RID_A}\n\n- session: ${SESSION_ID}\n- state: implemented\n- type: feature\n`
    );
    seedCompleteSlice(ws().path, RID_A);
    const result = await transitionRequestArtifact({
      role: 'rd',
      requestId: RID_A,
      projectRoot: ws().path,
      newState: 'qa-handoff',
      sessionId: SESSION_ID,
      confirmed: true
    });
    expect(result?.state).toBe('qa-handoff');
    expect(result?.prerequisiteWarnings?.map((warning) => warning.path)).toEqual([
      THIRD_PARTY_REVIEW_WARNING_PATH,
      MUT_REPORT_BARE,
      DESIGN_CONFORMANCE_WARNING_PATH,
      QUALITY_CONTRACT_WARNING_PATH
    ]);
    expect(result?.prerequisiteWarnings?.map((warning) => warning.code)).toEqual([
      THIRD_PARTY_REVIEW_CODE,
      DOCUMENTED_MUT_CODE,
      DESIGN_CONFORMANCE_CODE,
      QUALITY_CONTRACT_CODE
    ]);
  });
});
