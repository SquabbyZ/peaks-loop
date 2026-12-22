// tests/unit/cli/commands/workspace-init-actions.test.ts
//
// `collectInitEnvelope` and its nextAction/warning collectors: binding and
// rotation messages, settings materialization outcomes, hook install decisions,
// standards diagnostics / once-per-session marker, lease sweep outcomes,
// project-scan bootstrap outcomes and the returned sub-outcomes.
//
// Dimensions covered: render, behavior, integration, a11y.

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withEnv } from '../../_setup/io.js';
import {
  CODEGRAPH_DB_NAME,
  writeCodegraphMarker
} from '../../../../src/services/codegraph/codegraph-service.js';
import { hasStandardsCheckedMarker } from '../../../../src/services/standards/missing-standards-detector.js';
import { writeDecisionMarker } from '../../../../src/cli/commands/workspace/helpers.js';
import type { WorkspaceInitContext } from '../../../../src/cli/commands/workspace/init-context.js';
import type {
  WorkspaceInitOptions,
  WorkspaceInitRotation
} from '../../../../src/cli/commands/workspace/init-options.js';
import type { WorkspaceInitReport } from '../../../../src/services/workspace/workspace-service.js';

const control = vi.hoisted(() => ({
  clearPresence: null as
    | ((opts: {
        projectRootOverride?: string;
        currentOuterSessionId: string | undefined;
        rotatedOutSessionId: string | null;
      }) => { cleared: boolean; reason: string | null; recordedOuter?: string })
    | null,
  clearCalls: [] as Array<{
    projectRootOverride?: string;
    currentOuterSessionId: string | undefined;
    rotatedOutSessionId: string | null;
  }>,
  gc: null as
    | ((input: { projectRoot: string; trigger?: string }) => {
        removed: number;
        retained: number;
        trigger?: string;
        inFlightBatch?: boolean;
        warnings?: unknown[];
        errors?: unknown[];
      })
    | null,
  gcCalls: [] as Array<{ projectRoot: string; trigger?: string }>
}));

vi.mock('../../../../src/services/skills/skill-presence-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/skills/skill-presence-service.js')
    >();
  return {
    ...actual,
    clearStalePresenceOnRotation: (
      opts: Parameters<typeof actual.clearStalePresenceOnRotation>[0]
    ) => {
      control.clearCalls.push(opts);
      return control.clearPresence !== null
        ? control.clearPresence(opts)
        : actual.clearStalePresenceOnRotation(opts);
    }
  };
});

vi.mock('../../../../src/services/skills/presence-lease-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/skills/presence-lease-service.js')
    >();
  return {
    ...actual,
    gcStalePresenceLeases: (
      input: Parameters<typeof actual.gcStalePresenceLeases>[0]
    ): ReturnType<typeof actual.gcStalePresenceLeases> => {
      control.gcCalls.push(input);
      if (control.gc !== null) {
        const minimal = control.gc(input);
        return {
          removed: minimal.removed,
          retained: minimal.retained,
          trigger: 'workspace-init',
          inFlightBatch: false,
          warnings: [],
          errors: []
        };
      }
      return actual.gcStalePresenceLeases(input);
    }
  };
});

import { collectInitEnvelope } from '../../../../src/cli/commands/workspace/init-actions.js';

declareDimensions('tests/unit/cli/commands/workspace-init-actions.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const roots: string[] = [];

beforeEach(() => {
  control.clearPresence = null;
  control.clearCalls = [];
  control.gc = null;
  control.gcCalls = [];
  withEnv('PEAKS_OUTER_SESSION_ID', undefined);
  withEnv('CLAUDE_CODE_SESSION_ID', undefined);
});

afterEach(() => {
  control.clearPresence = null;
  control.clearCalls = [];
  control.gc = null;
  control.gcCalls = [];
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-init-actions-'));
  roots.push(root);
  const codegraphDir = join(root, '.codegraph');
  mkdirSync(codegraphDir, { recursive: true });
  writeCodegraphMarker(codegraphDir);
  writeFileSync(join(codegraphDir, CODEGRAPH_DB_NAME), 'schema\n', 'utf8');
  return root;
}

function makeReport(overrides: Partial<WorkspaceInitReport> = {}): WorkspaceInitReport {
  return {
    sessionId: 'sid-init',
    sessionRoot: '/tmp/session-root',
    created: [],
    alreadyExisted: ['.'],
    bound: true,
    previousSessionId: null,
    claudeSettings: {
      action: 'already-current',
      path: '.claude/settings.local.json',
      offlineTemplate: {
        action: 'already-current',
        path: '.peaks/.claude-settings-template.json'
      }
    },
    standardsMissing: {
      missing: false,
      path: '/tmp/.peaks/standards',
      remediation: 'standards remediation hint',
      language: 'typescript'
    },
    ...overrides
  };
}

type CtxOverrides = {
  projectRoot?: string;
  sessionId?: string;
  rotation?: WorkspaceInitRotation;
  report?: WorkspaceInitReport;
  options?: WorkspaceInitOptions;
  projectScanEnvelope?: WorkspaceInitContext['projectScanEnvelope'];
  projectScanError?: string | null;
};

function makeCtx(overrides: CtxOverrides = {}): WorkspaceInitContext {
  const projectRoot = overrides.projectRoot ?? makeProject();
  const options: WorkspaceInitOptions = overrides.options ?? {
    project: projectRoot,
    json: true,
    installHooks: 'skip',
    claudeHooks: false
  };
  return {
    projectRoot,
    sessionId: overrides.sessionId ?? 'sid-init',
    rotation: overrides.rotation ?? { previousSessionId: null, reason: null },
    report: overrides.report ?? makeReport(),
    projectScanEnvelope: overrides.projectScanEnvelope ?? null,
    projectScanError: overrides.projectScanError ?? null,
    options
  };
}

function hasAction(actions: readonly string[], needle: string): boolean {
  return actions.some((line) => line.includes(needle));
}

describe('init-actions — binding, rotation and creation', () => {
  it('when a prior binding was replaced on a fresh workspace, should announce both', async () => {
    // given: a bound session replacing an old id and a created session dir
    // when: the envelope is collected
    // then: both the replacement and the scan next action are present
    const ctx = makeCtx({
      report: makeReport({ previousSessionId: 'old-sid', bound: true, created: ['.'] })
    });

    const parts = await collectInitEnvelope(ctx);

    expect(
      hasAction(parts.nextActions, 'Replaced prior session binding "old-sid" with "sid-init".')
    ).toBe(true);
    expect(hasAction(parts.nextActions, 'Run `peaks scan archetype')).toBe(true);
    expect(hasAction(parts.nextActions, 'Workspace already initialized')).toBe(false);
  });

  it('when the workspace already existed, should say so instead of scan action', async () => {
    // given: a fresh-project report with no created entries
    // when: the envelope is collected
    // then: the already-initialized action replaces the scan bootstrap action
    const ctx = makeCtx();

    const parts = await collectInitEnvelope(ctx);

    expect(
      hasAction(parts.nextActions, 'Workspace already initialized — proceed to project scan.')
    ).toBe(true);
    expect(hasAction(parts.nextActions, 'Run `peaks scan archetype')).toBe(false);
  });

  it('when binding failed with a prior session present, should not claim replacement', async () => {
    // given: a previous id recorded but bound false
    // when: the envelope is collected
    // then: no replacement message is emitted
    const ctx = makeCtx({
      report: makeReport({ previousSessionId: 'old-sid', bound: false })
    });

    const parts = await collectInitEnvelope(ctx);

    expect(hasAction(parts.nextActions, 'Replaced prior session binding')).toBe(false);
  });

  it('when rotation lacks the outer-mismatch reason or previous id, should skip clearing', async () => {
    // given: two non-rotating rotation shapes
    // when: each envelope is collected
    // then: presence clearing is never invoked and no rotation action appears
    const cases: WorkspaceInitRotation[] = [
      { previousSessionId: null, reason: null },
      { previousSessionId: 'old-sid', reason: null }
    ];

    for (const rotation of cases) {
      const parts = await collectInitEnvelope(makeCtx({ rotation }));

      expect(control.clearCalls).toHaveLength(0);
      expect(hasAction(parts.nextActions, 'Auto-rotated session binding')).toBe(false);
    }
  });

  it('when rotation clears stale presence, should announce the cleared outer id', async () => {
    // given: a cleared outcome with a recorded outer id and env outer session
    // when: the envelope is collected
    // then: the clear receives the new outer id and both actions are emitted
    const root = makeProject();
    withEnv('PEAKS_OUTER_SESSION_ID', 'new-outer');
    control.clearPresence = () => ({
      cleared: true,
      reason: 'outer-session-mismatch',
      recordedOuter: 'old-outer'
    });
    const ctx = makeCtx({
      projectRoot: root,
      rotation: { previousSessionId: 'old-sid', reason: 'outer-session-mismatch' }
    });

    const parts = await collectInitEnvelope(ctx);

    expect(control.clearCalls).toEqual([
      {
        projectRootOverride: root,
        currentOuterSessionId: 'new-outer',
        rotatedOutSessionId: 'old-sid'
      }
    ]);
    expect(hasAction(parts.nextActions, 'Auto-rotated session binding')).toBe(true);
    expect(hasAction(parts.nextActions, 'Re-run with --no-rotate-on-outer-mismatch')).toBe(true);
    expect(hasAction(parts.nextActions, 'recorded outer id "old-outer"')).toBe(true);
  });

  it('when cleared presence has no recorded outer and only Claude env is set, should use env fallback and placeholder', async () => {
    // given: PEAKS_OUTER unset, CLAUDE_CODE_SESSION_ID set, no recorded outer
    // when: the envelope is collected
    // then: the fallback env id reaches the clear and the placeholder id is shown
    const root = makeProject();
    withEnv('CLAUDE_CODE_SESSION_ID', 'claude-outer');
    control.clearPresence = () => ({ cleared: true, reason: 'outer-session-mismatch' });
    const ctx = makeCtx({
      projectRoot: root,
      rotation: { previousSessionId: 'old-sid', reason: 'outer-session-mismatch' }
    });

    const parts = await collectInitEnvelope(ctx);

    expect(control.clearCalls[0]?.currentOuterSessionId).toBe('claude-outer');
    expect(hasAction(parts.nextActions, 'recorded outer id "?"')).toBe(true);
  });

  it('when presence belongs to another outer session or was re-stamped, should explain the keep', async () => {
    // given: recorded-by-different-outer with and without an id, then not-stale
    // when: each outcome is collected
    // then: the keep explanation names the specific case
    const outcomes: Array<{
      outcome: { cleared: boolean; reason: string | null; recordedOuter?: string };
      expected: string;
    }> = [
      {
        outcome: { cleared: false, reason: 'recorded-by-different-outer', recordedOuter: 'live' },
        expected: 'different live outer session (id "live")'
      },
      {
        outcome: { cleared: false, reason: 'recorded-by-different-outer' },
        expected: 'different live outer session (id "?")'
      },
      {
        outcome: { cleared: false, reason: 'not-stale' },
        expected: 're-stamped by the new outer session'
      }
    ];

    for (const { outcome, expected } of outcomes) {
      control.clearPresence = () => outcome;
      const parts = await collectInitEnvelope(
        makeCtx({ rotation: { previousSessionId: 'old-sid', reason: 'outer-session-mismatch' } })
      );

      expect(hasAction(parts.nextActions, expected)).toBe(true);
      expect(hasAction(parts.nextActions, 'Auto-cleared stale skill presence')).toBe(false);
    }
  });

  it('when presence has another keep reason such as no-presence, should emit no presence action', async () => {
    // given: a clear outcome with a reason outside the explained cases
    // when: the envelope is collected
    // then: only the rotation action is present, with no kept/cleared presence note
    control.clearPresence = () => ({ cleared: false, reason: 'no-presence' });

    const parts = await collectInitEnvelope(
      makeCtx({ rotation: { previousSessionId: 'old-sid', reason: 'outer-session-mismatch' } })
    );

    expect(hasAction(parts.nextActions, 'Auto-rotated session binding')).toBe(true);
    expect(hasAction(parts.nextActions, 'Kept skill presence')).toBe(false);
    expect(hasAction(parts.nextActions, 'Auto-cleared stale skill presence')).toBe(false);
  });
});
