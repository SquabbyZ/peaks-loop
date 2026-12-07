import { join } from 'node:path';
import { isDirectory } from 'peaks-loop-shared/fs';
import { REQUEST_ID_PATTERN } from '../artifacts/request-artifact-service.js';
import type { SliceCheckOptions, SliceCheckResult, SliceCheckStage } from './slice-check-types.js';
import {
  runAuditRegression,
  runGateVerifyPipeline,
  runMockPlacement
} from './slice-check-gates.js';
import { runReviewFanout } from './slice-check-reviews.js';
import { runUnitTests } from './slice-check-tests.js';
import { runTypecheck } from './slice-check-typecheck.js';

// The stage implementations live in cohesive sibling modules; re-export the two
// named codes so every existing importer keeps reading them from this module.
export { BINARY_UNRESOLVED_CODE } from './slice-check-runner.js';
export { TYPECHECK_PREEXISTING_BASELINE } from './slice-check-typecheck.js';

async function resolveProjectRid(options: SliceCheckOptions): Promise<string> {
  const peaksRoot = join(options.projectRoot, '.peaks');
  if (!(await isDirectory(peaksRoot))) {
    throw new Error(`.peaks/ not found at ${options.projectRoot}. Run peaks workspace init first.`);
  }

  // explicit `--rid` option only. The `current-change` binding file is
  // gone; the CLI is the single source of truth for the rid.
  if (options.rid === undefined) {
    throw new Error(
      'No --rid supplied. Pass --rid <id> on the CLI to identify which slice to check.'
    );
  }
  const rid = options.rid;
  // The rid becomes a filename in `runReviewFanout`'s candidate list and a
  // directory segment in its `scopes` — both joined onto the project root. The
  // rid is the repo's own request-id shape, and `request-artifact-service.ts`
  // already refuses anything else; apply the same guard here rather than
  // probing paths a hostile `--rid` steers.
  if (!REQUEST_ID_PATTERN.test(rid)) {
    throw new Error(
      `Invalid request id: ${rid} (expected letters, digits, dots, underscores, or dashes)`
    );
  }
  return rid;
}

function skippedUnitTestsStage(): SliceCheckStage {
  return {
    name: 'unit-tests',
    description: 'vitest run (skipped per --skip-tests)',
    status: 'skipped',
    durationMs: 0,
    detail:
      'Skipped: --skip-tests was set. Use the peaks-test skill to run the full suite manually.'
  };
}

async function unitTestsStage(options: SliceCheckOptions): Promise<{
  stage: SliceCheckStage;
  mode: SliceCheckResult['unitTestsRunMode'];
}> {
  // Stage 2: unit-tests — by default changed-only suite, opt-in to full
  if (options.skipTests) {
    return { stage: skippedUnitTestsStage(), mode: 'skipped' };
  }
  const unitTests = await runUnitTests(options.projectRoot, options.runTests === true);
  // A unit-test stage failure is downgraded to `skipped` with a reason that
  // names the failure count and points to the long-term fix. It does NOT
  // affect the other stages. Only meaningful when the stage actually runs
  // (the skipped-tests branch above short-circuits it).
  if (options.allowPreExistingFailures === true && unitTests.status === 'fail') {
    const failureCount = (unitTests.data?.failed as number | undefined) ?? 0;
    return {
      stage: {
        name: 'unit-tests',
        description:
          `vitest run ${options.runTests === true ? '' : '--changed '} (overridden via --allow-pre-existing-failures)`.trim(),
        status: 'skipped',
        durationMs: unitTests.durationMs,
        detail: `pre-existing failures: ${failureCount} failing test(s) under coverage.exclude or unrelated to this slice; user opted in via --allow-pre-existing-failures. For the long-term fix, mark these tests .skip or move to coverage.exclude (see dogfood-2-f1-f4.md F17c).`,
        data: { ...(unitTests.data ?? {}), overriddenFrom: 'fail', failureCount }
      },
      mode: 'overridden'
    };
  }
  return { stage: unitTests, mode: options.runTests === true ? 'full' : 'changed' };
}

function buildNextActions(
  stages: readonly SliceCheckStage[],
  boundaryReady: boolean,
  rid: string
): string[] {
  const nextActions: string[] = [];
  if (!boundaryReady) {
    const failed = stages.filter((s) => s.status === 'fail');
    for (const f of failed) {
      nextActions.push(`Fix ${f.name}: ${f.detail.split('\n')[0]}`);
    }
  } else {
    nextActions.push(
      `peaks request transition ${rid} --role rd --state qa-handoff --confirm --project <path>`
    );
    nextActions.push(
      `peaks request transition ${rid} --role qa --state verdict-issued --confirm --project <path>`
    );
  }
  return nextActions;
}

export async function sliceCheck(options: SliceCheckOptions): Promise<SliceCheckResult> {
  const rid = await resolveProjectRid(options);
  const totalStart = Date.now();
  const stages: SliceCheckStage[] = [];

  // Stage 1: typecheck
  stages.push(await runTypecheck(options.projectRoot));

  const unitTests = await unitTestsStage(options);
  stages.push(unitTests.stage);
  const unitTestsRunMode = unitTests.mode;

  // Stage 3: 3-way review fanout check
  stages.push(await runReviewFanout(options.projectRoot, rid, options.refreshFanout));

  // Stage 4: gate verify-pipeline
  stages.push(await runGateVerifyPipeline(options.projectRoot, rid, rid));

  // Stage 5: mock-placement (L2.1 P0 #5) — refuse inline mock data in src/ or
  // skills/. Lifts changed files via `git diff --name-only HEAD`; falls back to
  // a warning when the diff is empty (e.g. a fresh tree). Lighter than the full
  // `peaks scan diff-vs-scope` and keeps the slice check self-contained.
  stages.push(await runMockPlacement(options.projectRoot));

  // Stage 6 (Slice #7 L2.4 P2-b): audit-regression — assert catalog integrity
  // (no orphan enforcers, no orphan catalog entries), catalog size lower bound,
  // and runtime budget. The stage runs `peaks audit red-lines` in-process (no
  // subprocess) and is gating: failure exits non-zero.
  stages.push(await runAuditRegression(options.projectRoot));

  const boundaryReady = stages.every((s) => s.status === 'pass' || s.status === 'skipped');

  return {
    projectRoot: options.projectRoot,
    rid,
    stages,
    unitTestsRunMode,
    boundaryReady,
    totalDurationMs: Date.now() - totalStart,
    nextActions: buildNextActions(stages, boundaryReady, rid)
  };
}
