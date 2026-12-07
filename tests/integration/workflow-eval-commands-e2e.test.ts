// tests/integration/workflow-eval-commands-e2e.test.ts
//
// P2-B.5 workflow/verdict/SOP/QA e2e — the `peaks workflow …` section.
//
// Split out of the single 677-line `workflow-eval-commands-e2e.test.ts` to
// bring every file in the suite under the 500-line raw cap for the root
// `tests/` tree. Its sibling is `workflow-eval-verdict-qa-commands-e2e.test.ts`
// (verdict / SOP / QA / final-review / reviewer); the shared spawn helper,
// envelope type and tmp-project lifecycle live in
// `_workflow-eval-commands-harness.ts`. No assertion was moved or removed by
// the split.

import { afterEach, describe, expect, test } from 'vitest';
import {
  EXISTING_RID,
  EXISTING_SESSION,
  REPO,
  bindSession,
  cleanupProjects,
  makeProject,
  parseEnvelope,
  runCli
} from './_workflow-eval-commands-harness.js';

afterEach(cleanupProjects);

// ============================================================================
// peaks workflow route (P2-B.5 workflow e2e)
// ============================================================================

describe('peaks workflow route (P2-B.5 workflow e2e)', () => {
  test('returns a structured dry-run envelope with routePolicy + modelRouting', () => {
    const result = runCli(
      [
        'workflow',
        'route',
        '--mode',
        'code',
        '--goal',
        'p2-b5 workflow route verify',
        '--dry-run',
        '--json'
      ],
      REPO
    );
    expect(result.code).toBe(0);
    const envelope = parseEnvelope(result);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('workflow.route');
    const data = envelope.data as {
      dryRun?: boolean;
      routePolicy?: string;
      goal?: string;
      mode?: string;
      modelRouting?: { strongestModel?: unknown; executionModel?: unknown };
    };
    expect(data.dryRun).toBe(true);
    expect(data.routePolicy).toBeTruthy();
    expect(data.mode).toBe('code');
    expect(data.goal).toContain('p2-b5');
    expect(data.modelRouting).toBeDefined();
    expect(data.modelRouting?.strongestModel).toBeDefined();
  });
});

// ============================================================================
// peaks workflow autonomous (P2-B.5 workflow e2e)
// ============================================================================

describe('peaks workflow autonomous (P2-B.5 workflow e2e)', () => {
  test('returns a structured autonomous plan envelope with goalPackage', () => {
    const result = runCli(
      [
        'workflow',
        'autonomous',
        '--mode',
        'code',
        '--goal',
        'p2-b5 autonomous verify',
        '--dry-run',
        '--json'
      ],
      REPO
    );
    expect(result.code).toBe(0);
    const envelope = parseEnvelope(result);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('workflow.autonomous');
    const data = envelope.data as {
      available?: boolean;
      behavior?: string;
      dryRun?: boolean;
      goal?: string;
      goalPackage?: {
        acceptanceCriteria?: ReadonlyArray<string>;
        nonGoals?: ReadonlyArray<string>;
      };
    };
    expect(data.dryRun).toBe(true);
    expect(data.goal).toContain('p2-b5');
    expect(data.goalPackage).toBeDefined();
    const goalPkg = data.goalPackage;
    expect(goalPkg?.acceptanceCriteria).toBeDefined();
    expect(goalPkg?.nonGoals).toBeDefined();
  });
});

// ============================================================================
// peaks workflow autonomous-resume init (P2-B.5 workflow e2e)
// ============================================================================

describe('peaks workflow autonomous-resume init (P2-B.5 workflow e2e)', () => {
  test('in a tmp project returns a structured initiative-scaffold envelope (no --apply)', () => {
    const project = makeProject('peaks-p2b5-workflow-resume-');
    // Default mode is dry-run; do NOT pass --apply (would write artifacts).
    const result = runCli(
      [
        'workflow',
        'autonomous-resume',
        'init',
        '--goal',
        'p2-b5 resume init verify',
        '--project',
        project,
        '--json'
      ],
      project
    );
    expect(result.code).toBe(0);
    const envelope = parseEnvelope(result);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('autonomous-resume.init');
    const data = envelope.data as {
      applied?: boolean;
      files?: ReadonlyArray<string>;
    };
    expect(data.applied).toBe(false);
    expect(Array.isArray(data.files)).toBe(true);
    expect((data.files ?? []).length).toBeGreaterThan(0);
  });
});

// ============================================================================
// peaks workflow plan detect-trigger (P2-B.5 workflow e2e)
// ============================================================================

describe('peaks workflow plan detect-trigger (P2-B.5 workflow e2e)', () => {
  test('returns a structured trigger-detection envelope for an existing rid', () => {
    const result = runCli(
      [
        'workflow',
        'plan',
        'detect-trigger',
        '--rid',
        EXISTING_RID,
        '--project',
        REPO,
        '--session-id',
        EXISTING_SESSION,
        '--json'
      ],
      REPO
    );
    expect(result.code).toBe(0);
    const envelope = parseEnvelope(result);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('workflow.plan.detect-trigger');
    const data = envelope.data as {
      triggered?: boolean;
      reason?: string;
    };
    expect(typeof data.triggered).toBe('boolean');
    expect(data.reason).toBeTruthy();
  });
});

// ============================================================================
// peaks workflow skip --dry-run (P2-B.5 workflow e2e)
// ============================================================================

describe('peaks workflow skip --dry-run (P2-B.5 workflow e2e)', () => {
  test('on a tmp project with a seed gate returns a structured DRY-RUN envelope (non-destructive)', () => {
    const project = makeProject('peaks-p2b5-workflow-skip-');
    bindSession(project);
    // --dry-run does not write skip state — safe to exercise without --apply.
    const result = runCli(
      [
        'workflow',
        'skip',
        '--rid',
        '2026-07-25-p2-b5-skip-fixture',
        '--project',
        project,
        '--gates',
        'QA',
        '--reason',
        'p2-b5 workflow e2e fixture --dry-run',
        '--dry-run',
        '--json'
      ],
      project
    );
    expect(result.stdout.length).toBeGreaterThan(0);
    const envelope = parseEnvelope(result);
    expect(envelope.command).toBe('workflow.skip');
    // The skip command is structured even when ok:false (NO_ACTIVE_SESSION). The
    // important contract is that the JSON envelope is well-formed and the data
    // shape includes `applied: false` (dry-run guarantee).
    const data = envelope.data as { applied?: boolean; dryRun?: boolean };
    expect(data.applied).toBe(false);
  });
});
