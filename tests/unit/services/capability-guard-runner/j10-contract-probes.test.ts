// tests/unit/services/capability-guard-runner/j10-contract-probes.test.ts
//
// Branch coverage for the J10 hook-install probes when the hook service
// returns degraded shapes: outside-project settings, pre-existing files,
// duplicate and empty sentinels, non-applied runs and mismatched re-plans.
//
// Dimensions covered: behavior, render.
// Omitted: integration (the hook service is mocked), a11y (the failure text
// is asserted in the real contract test).

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { writeBaselineFile } from '../../../../src/services/capability-baseline/store.js';
import type {
  CapabilityBaselineFile,
  CapabilityBaselineRow
} from '../../../../src/services/capability-baseline/types.js';
import type {
  GuardContract,
  GuardContext
} from '../../../../src/services/capability-guard-runner/types.js';

vi.mock('../../../../src/services/skills/hooks-settings-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/skills/hooks-settings-service.js')
    >();
  return {
    ...actual,
    planHookInstall: vi.fn(),
    applyHookInstall: vi.fn()
  };
});

import {
  applyHookInstall,
  planHookInstall
} from '../../../../src/services/skills/hooks-settings-service.js';
import { runJ10Contract } from '../../../../src/services/capability-guard-runner/contracts/J10.js';

declareDimensions(
  'tests/unit/services/capability-guard-runner/j10-contract-probes.test.ts',
  ['behavior', 'render'],
  [
    { dim: 'integration', reason: 'the hook settings service is mocked' },
    { dim: 'a11y', reason: 'failure text is asserted in the real contract test' }
  ]
);

const roots: string[] = [];
const FALLBACK_ARTIFACT = 'src/services/skills/hooks-settings-service.ts';

afterEach(() => {
  vi.mocked(planHookInstall).mockReset();
  vi.mocked(applyHookInstall).mockReset();
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // Windows open-handle race; the temp dir is reapable either way.
    }
  }
});

function makeProject(sourceFiles: ReadonlyArray<string>): GuardContext {
  const root = mkdtempSync(join(tmpdir(), 'peaks-j10-probe-'));
  roots.push(root);
  const row: CapabilityBaselineRow = {
    journeyId: 'J10',
    intent: 'hook install is plan-then-apply and idempotent',
    observable: { inputs: [], outputs: [], errors: [] },
    invariants: [],
    forbiddenChanges: [],
    sourceFiles
  };
  const file: CapabilityBaselineFile = {
    schemaVersion: '2026-08-03',
    version: 'test',
    signedBy: 'SquabbyZ',
    signedAt: '2026-12-22T00:00:00.000Z',
    rows: [row]
  };
  writeBaselineFile({ projectRoot: root, file });
  const contract: GuardContract = {
    journeyId: 'J10',
    kind: 'hook-assertion',
    source: { baselineRow: 'J10', invariant: 'hook install is plan-then-apply' },
    execute: runJ10Contract,
    evidence: { kind: 'hook-assertion', artifact: 'tests/integration/capability-guard/J10.test.ts' }
  };
  return {
    projectRoot: root,
    sessionId: '2026-12-22-j10-probe',
    contract,
    baselineInvariant: 'hook install is plan-then-apply'
  };
}

describe('behavior — degraded plan and apply probes', () => {
  it('when the plan targets a path outside the project and apply never writes, should fail every apply-side probe', async () => {
    // given: mocked plan/apply returning an outside settings path, stale exists flags and non-applied runs
    // when: the J10 contract runs with an empty sourceFiles row
    // then: the contract fails, falls back for the artifact, and names each broken probe
    let planCalls = 0;
    vi.mocked(planHookInstall).mockImplementation((_scope, projectRoot) => {
      planCalls += 1;
      const root = String(projectRoot);
      const settingsPath = join(dirname(root), `outside-${basename(root)}.json`);
      const otherSettingsPath = join(root, '.claude', 'other.json');
      if (planCalls === 1) {
        return {
          settingsPath,
          exists: true,
          alreadyInstalled: true,
          entryTargets: [{ settingsPath: otherSettingsPath, sentinel: 'X' }]
        } as never;
      }
      return {
        settingsPath,
        exists: true,
        alreadyInstalled: false,
        entryTargets: []
      } as never;
    });
    vi.mocked(applyHookInstall)
      .mockReturnValueOnce({ applied: false } as never)
      .mockReturnValueOnce({ applied: true } as never);

    const result = await runJ10Contract(makeProject([]));

    expect(result.status).toBe('fail');
    expect(result.artifactPath).toBe(FALLBACK_ARTIFACT);
    const after = result.diff?.after ?? '';
    expect(after).toContain('the plan targets a settings file inside the project');
    expect(after).toContain('a fresh project reports exists=false / alreadyInstalled=false');
    expect(after).toContain('apply reports applied=true');
    expect(after).toContain('apply writes the settings file');
    expect(after).toContain('the plan enumerates managed hook entries (0)');
    expect(after).toContain('apply installs every managed entry exactly once (counts=none)');
    expect(after).toContain('a second apply is a no-op (applied=true, first sentinel count=-1)');
    expect(after).toContain('a duplicate apply does not duplicate the entry (count=-1)');
    expect(after).toContain('the plan reports alreadyInstalled=true after a successful apply');
    expect(planCalls).toBe(2);
  });

  it('when settings already exist with duplicate and empty sentinels, should fail read-only, uniqueness and idempotence probes', async () => {
    // given: mocked plan that creates a settings file containing two sentinel copies, plus an empty sentinel
    // when: the J10 contract runs
    // then: the read-only, apply, uniqueness and duplicate-count probes fail while apply-side write passes
    vi.mocked(planHookInstall).mockImplementation((_scope, projectRoot) => {
      const root = String(projectRoot);
      const settingsPath = join(root, '.claude', 'settings.json');
      mkdirSync(dirname(settingsPath), { recursive: true });
      writeFileSync(settingsPath, 'SS', 'utf8');
      return {
        settingsPath,
        exists: true,
        alreadyInstalled: true,
        entryTargets: [
          { settingsPath, sentinel: 'S' },
          { settingsPath, sentinel: '' }
        ]
      } as never;
    });
    vi.mocked(applyHookInstall).mockReturnValue({ applied: false } as never);

    const result = await runJ10Contract(makeProject(['src/a.ts']));

    expect(result.status).toBe('fail');
    const after = result.diff?.after ?? '';
    expect(after).toContain('a fresh project reports exists=false / alreadyInstalled=false');
    expect(after).toContain('planning does not create the settings file');
    expect(after).toContain('apply reports applied=true');
    expect(after).toContain('apply installs every managed entry exactly once (counts=2,0)');
    expect(after).toContain('a duplicate apply does not duplicate the entry (count=2)');
    expect(after).not.toContain('apply writes the settings file');
    expect(after).not.toContain('a second apply is a no-op');
    expect(after).not.toContain('the plan reports alreadyInstalled=true after a successful apply');
  });
});

describe('render — mocked failure envelope shape', () => {
  it('when the mocked probes fail, should keep the artifact and a three-field diff', async () => {
    // given: mocked plan/apply returning an outside path and non-applied runs
    // when: the J10 contract returns a failure
    // then: the envelope carries the fallback artifact and the three-field diff
    vi.mocked(planHookInstall).mockImplementation((_scope, projectRoot) => {
      const root = String(projectRoot);
      const settingsPath = join(dirname(root), `outside-${basename(root)}.json`);
      return {
        settingsPath,
        exists: true,
        alreadyInstalled: false,
        entryTargets: []
      } as never;
    });
    vi.mocked(applyHookInstall).mockReturnValue({ applied: false } as never);

    const result = await runJ10Contract(makeProject([]));

    expect(result.status).toBe('fail');
    expect(result.artifactPath).toBe(FALLBACK_ARTIFACT);
    expect(Object.keys(result.diff ?? {}).sort()).toEqual(['after', 'before', 'reason']);
    expect(result.diff?.before).toBe(
      'planHookInstall() produces a reviewable plan before applyHookInstall() writes, and re-applying is a no-op'
    );
  });
});
