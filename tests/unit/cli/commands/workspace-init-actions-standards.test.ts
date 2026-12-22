// tests/unit/cli/commands/workspace-init-actions-standards.test.ts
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

declareDimensions('tests/unit/cli/commands/workspace-init-actions-standards.test.ts', [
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

describe('init-actions — settings, hooks and lease sweep', () => {
  it('when settings materialize in each action state, should emit matching actions', async () => {
    // given: each combination of settings and offline-template outcomes
    // when: each report shape is collected
    // then: the action text matches the materialization state
    const cases: Array<{
      action: 'written' | 'refreshed' | 'already-current' | 'skipped';
      offline: 'written' | 'refreshed' | 'already-current';
    }> = [
      { action: 'written', offline: 'written' },
      { action: 'refreshed', offline: 'refreshed' },
      { action: 'already-current', offline: 'already-current' },
      { action: 'skipped', offline: 'already-current' }
    ];

    for (const item of cases) {
      const report = makeReport({
        claudeSettings: {
          action: item.action,
          path: '.claude/settings.local.json',
          offlineTemplate: { action: item.offline, path: '.peaks/.claude-settings-template.json' }
        }
      });
      const parts = await collectInitEnvelope(makeCtx({ report }));

      const materialized = hasAction(parts.nextActions, 'Materialized .claude/settings.local.json');
      const skipped = hasAction(parts.nextActions, 'Skipped .claude/settings.local.json');
      expect(materialized).toBe(item.action === 'written' || item.action === 'refreshed');
      expect(skipped).toBe(item.action === 'skipped');
      expect(
        hasAction(parts.nextActions, 'Self-healed .peaks/.claude-settings-template.json')
      ).toBe(item.offline === 'refreshed');
      expect(hasAction(parts.nextActions, 'Wrote .peaks/.claude-settings-template.json')).toBe(
        item.offline === 'written'
      );
    }
  });

  it('when hooks install is explicitly skipped, should record the marker and skip action', async () => {
    // given: a fresh project and installHooks skip
    // when: the envelope is collected
    // then: the first-decision skip is recorded and announced
    const ctx = makeCtx();

    const parts = await collectInitEnvelope(ctx);

    expect(parts.hooksOutcome).toEqual({
      decision: 'skipped',
      action: 'first-decision',
      scope: 'project',
      reason: 'explicit-skip'
    });
    expect(
      hasAction(parts.nextActions, 'Skipped peaks-managed hook install for this project')
    ).toBe(true);
    expect(existsSync(join(ctx.projectRoot, '.peaks', '.peaks-init-hooks-decision.json'))).toBe(
      true
    );
  });

  it('when hooks mode is omitted in json mode, should auto-install as a first decision', async () => {
    // given: a fresh project, json mode and no explicit installHooks mode
    // when: the envelope is collected
    // then: auto install runs and the normal install action is emitted
    const root = makeProject();
    const ctx = makeCtx({
      projectRoot: root,
      options: { project: root, json: true, claudeHooks: false }
    });

    const parts = await collectInitEnvelope(ctx);

    expect(parts.hooksOutcome.decision).toBe('installed');
    expect(parts.hooksOutcome.action).toBe('first-decision');
    expect(parts.hooksOutcome.reason).toBe('json-mode');
    expect(hasAction(parts.nextActions, 'Installed the peaks-managed PreToolUse hooks')).toBe(true);
  });

  it('when the marker says installed but hooks are missing, should reinstall and announce it', async () => {
    // given: a project with an installed marker but no installed hooks
    // when: the envelope is collected
    // then: hooks are reinstalled and the reinstall-specific action is emitted
    const root = makeProject();
    writeDecisionMarker(root, 'installed');
    const ctx = makeCtx({
      projectRoot: root,
      options: { project: root, json: false, installHooks: 'skip', claudeHooks: false }
    });

    const parts = await collectInitEnvelope(ctx);

    expect(parts.hooksOutcome.action).toBe('reinstalled');
    expect(parts.hooksOutcome.reason).toBe('marker-said-installed-hooks-missing');
    expect(hasAction(parts.nextActions, 'Re-installed the peaks-managed PreToolUse hooks')).toBe(
      true
    );
  });

  it('when a skipped marker already exists, should honor it without a hooks action', async () => {
    // given: a project with a skipped decision marker
    // when: the envelope is collected with an explicit auto mode that is ignored
    // then: the marker wins and no hooks install/skip action is emitted
    const root = makeProject();
    writeDecisionMarker(root, 'skipped');

    const parts = await collectInitEnvelope(
      makeCtx({
        projectRoot: root,
        options: { project: root, json: false, installHooks: 'auto', claudeHooks: false }
      })
    );

    expect(parts.hooksOutcome).toEqual({
      decision: 'skipped',
      action: 'marker-honored',
      scope: 'project'
    });
    expect(hasAction(parts.nextActions, 'peaks-managed hook')).toBe(false);
  });

  it('when the lease sweep removes stale leases, should add a removal warning', async () => {
    // given: a lease sweep reporting two removals
    // when: the envelope is collected
    // then: the sweep sees the canonical trigger and warns about removals
    const root = makeProject();
    control.gc = () => ({ removed: 2, retained: 3 });
    const ctx = makeCtx({ projectRoot: root });

    const parts = await collectInitEnvelope(ctx);

    expect(control.gcCalls).toEqual([{ projectRoot: root, trigger: 'workspace-init' }]);
    expect(parts.warnings).toContain(
      'Stale lease sweep removed 2 lease(s) for the canonical project (retained 3).'
    );
  });

  it('when the lease sweep removes nothing, should stay silent', async () => {
    // given: a lease sweep reporting zero removals
    // when: the envelope is collected
    // then: there is no lease sweep warning
    control.gc = () => ({ removed: 0, retained: 4 });

    const parts = await collectInitEnvelope(makeCtx());

    expect(hasAction(parts.warnings, 'Stale lease sweep')).toBe(false);
  });

  it('when the lease sweep throws, should surface the error as a warning', async () => {
    // given: a lease sweep that throws
    // when: the envelope is collected
    // then: the failure becomes a warning rather than aborting init
    control.gc = () => {
      throw new Error('gc exploded');
    };

    const parts = await collectInitEnvelope(makeCtx());

    expect(parts.warnings).toContain('lease sweep failed: gc exploded');
  });
});

describe('init-actions — standards, project scan and outcomes', () => {
  it('when standards are missing, should warn once per session and mark the session', async () => {
    // given: a report with missing standards and a session with no marker
    // when: the envelope is collected twice in the same session
    // then: the first warns and the marker suppresses the second
    const root = makeProject();
    const ctx = makeCtx({ projectRoot: root, sessionId: 'sid-standards' });
    ctx.report = makeReport({
      standardsMissing: {
        missing: true,
        path: join(root, '.peaks', 'standards'),
        remediation: 'standards remediation hint',
        language: 'typescript'
      }
    });

    const first = await collectInitEnvelope(ctx);
    const second = await collectInitEnvelope(ctx);

    expect(first.warnings).toContain('standards remediation hint');
    expect(hasAction(first.nextActions, 'Run `peaks workspace init --init-standards')).toBe(true);
    expect(hasStandardsCheckedMarker(root, 'sid-standards')).toBe(true);
    expect(second.warnings).not.toContain('standards remediation hint');
    expect(hasAction(second.nextActions, 'peaks workspace init --init-standards')).toBe(false);
  });

  it('when standards are present, should not warn and should not write a marker', async () => {
    // given: a report with standardsMissing.missing false
    // when: the envelope is collected
    // then: there is no standards warning and no marker file
    const root = makeProject();
    const ctx = makeCtx({ projectRoot: root, sessionId: 'sid-present' });

    const parts = await collectInitEnvelope(ctx);

    expect(hasAction(parts.warnings, 'standards remediation')).toBe(false);
    expect(hasStandardsCheckedMarker(root, 'sid-present')).toBe(false);
  });

  it('when standards were auto-applied, should report written and kept counts', async () => {
    // given: a report carrying standardsApplied
    // when: the envelope is collected
    // then: the scaffold action names the language and both counts
    const report = makeReport({
      standardsApplied: {
        language: 'typescript',
        writtenFiles: ['a.md', 'b.md'],
        skippedFiles: ['c.md']
      }
    });

    const parts = await collectInitEnvelope(makeCtx({ report }));

    console.log('DEBUG_ACTIONS', parts.nextActions);
    expect(hasAction(parts.nextActions, 'Auto-applied .claude/rules/typescript/ scaffold')).toBe(
      true
    );
    expect(hasAction(parts.nextActions, 'wrote 2 file(s), kept 1 existing file(s)')).toBe(true);
  });

  it('when project scan errors, should warn and not announce a bootstrap', async () => {
    // given: a non-null projectScanError
    // when: the envelope is collected
    // then: the error appears as a warning and no bootstrapped action is present
    const parts = await collectInitEnvelope(makeCtx({ projectScanError: 'scan exploded' }));

    expect(parts.warnings).toContain('project-scan bootstrap failed: scan exploded');
    expect(hasAction(parts.nextActions, 'Bootstrapped .peaks/project-scan/')).toBe(false);
  });

  it('when project scan returns a refreshWarning, should warn instead of claiming a creation', async () => {
    // given: an envelope with both created true and a refreshWarning
    // when: the envelope is collected
    // then: the warning wins and no bootstrap action is pushed
    const envelope = {
      created: true,
      skipped: false,
      refreshed: false,
      templatesBooted: 0,
      templatesSkipped: 0,
      projectScanPath: '/tmp/project-scan.md',
      refreshWarning: 'cannot refresh machine fields',
      durationMs: 3
    };

    const parts = await collectInitEnvelope(makeCtx({ projectScanEnvelope: envelope }));

    expect(parts.warnings).toContain('cannot refresh machine fields');
    expect(hasAction(parts.nextActions, 'Bootstrapped .peaks/project-scan/')).toBe(false);
  });

  it('when project scan creates the tree, should announce counts; when skipped, should stay silent', async () => {
    // given: a created envelope and a skipped existing envelope
    // when: each envelope is collected
    // then: only the created call emits the bootstrap action
    const created = {
      created: true,
      skipped: false,
      refreshed: false,
      templatesBooted: 5,
      templatesSkipped: 1,
      projectScanPath: '/tmp/project-scan.md',
      durationMs: 2
    };
    const skipped = {
      ...created,
      created: false,
      skipped: true,
      templatesBooted: 0,
      templatesSkipped: 5
    };

    const createdParts = await collectInitEnvelope(makeCtx({ projectScanEnvelope: created }));
    const skippedParts = await collectInitEnvelope(makeCtx({ projectScanEnvelope: skipped }));

    expect(hasAction(createdParts.nextActions, 'Bootstrapped .peaks/project-scan/')).toBe(true);
    expect(hasAction(createdParts.nextActions, '5 file(s) written, 1 preserved.')).toBe(true);
    expect(hasAction(skippedParts.nextActions, 'Bootstrapped .peaks/project-scan/')).toBe(false);
  });

  it('when collected with --no-claude-hooks, should return null threshold, noop codegraph and disclaimer', async () => {
    // given: default ctx options with claudeHooks false and a noop codegraph dir
    // when: the envelope is collected
    // then: outcomes are surfaced structurally and the suppressed write is named
    const parts = await collectInitEnvelope(makeCtx());

    expect(parts.harnessThresholdOutcome).toBeNull();
    expect(parts.codegraphAutoOutcome).toEqual({ status: 'noop' });
    expect(
      hasAction(
        parts.nextActions,
        'The harness auto-compact threshold (window + percent) was NOT written'
      )
    ).toBe(true);
  });
});
