// tests/unit/services/sop/sop-advance-bypass-lookup.test.ts
//
// Coverage for SOP advance bypass/dry-run semantics and project-vs-global
// manifest lookup.
//
// Dimensions covered: behavior, integration, a11y.
// Omitted: render — results are structured objects with no formatted output surface.

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  SopAdvanceError,
  SopGateBlockedError,
  advanceSop,
  readSopState
} from '../../../../src/services/sop/sop-advance-service.js';
import { sopStatePath } from '../../../../src/services/sop/sop-paths.js';
import type { SopGate, SopManifest } from '../../../../src/services/sop/sop-types.js';

declareDimensions(
  'tests/unit/services/sop/sop-advance-bypass-lookup.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'results are structured objects with no formatted output surface' }]
);

const roots: string[] = [];
const originalPeaksHome = process.env.PEAKS_HOME;

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
  if (originalPeaksHome === undefined) {
    delete process.env.PEAKS_HOME;
  } else {
    process.env.PEAKS_HOME = originalPeaksHome;
  }
});

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-sop-bypass-'));
  roots.push(root);
  process.env.PEAKS_HOME = join(root, 'home');
  return root;
}

function writeAt(base: string, rel: string, content: string): string {
  const abs = join(base, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
  return abs;
}

function writeSop(
  root: string,
  id: string,
  manifest: SopManifest,
  scope: 'project' | 'global' = 'project'
): void {
  const rel =
    scope === 'project'
      ? join('.peaks', 'sops', id, 'sop.json')
      : join('home', 'sops', id, 'sop.json');
  writeAt(root, rel, JSON.stringify(manifest, null, 2));
}

function makeManifest(id: string, phases: string[], gates: SopGate[] = []): SopManifest {
  return { id, name: id, phases, gates };
}

function seedState(root: string, id: string, state: unknown): void {
  writeAt(root, join('.peaks', 'sop-state', id, 'state.json'), JSON.stringify(state));
}

describe('Scenario: behavior — bypass and dry-run', () => {
  it('when allowIncomplete is true with a reason, should bypass skipped order and gates', async () => {
    // given: a three-phase SOP with a failing gate on phase three and fresh state
    // when: advanceSop targets phase three with allowIncomplete and a reason
    // then: it applies bypassed, skips gate checks, and records the reason in history
    const root = makeProject();
    writeSop(
      root,
      'demo',
      makeManifest(
        'demo',
        ['one', 'two', 'three'],
        [{ id: 'g-missing', phase: 'three', check: { type: 'file-exists', path: 'missing.txt' } }]
      )
    );

    const result = await advanceSop({
      projectRoot: root,
      id: 'demo',
      toPhase: 'three',
      allowIncomplete: true,
      reason: 'merging hotfix'
    });

    expect(result).toEqual({
      id: 'demo',
      phase: 'three',
      bypassed: true,
      previousPhase: null,
      applied: true
    });
    const state = await readSopState(root, 'demo');
    expect(state).toEqual({
      currentPhase: 'three',
      history: [{ phase: 'three', bypassed: true, reason: 'merging hotfix' }]
    });
  });

  it('when allowIncomplete is true without a reason, should omit the reason field from history', async () => {
    // given: a two-phase SOP and existing history
    // when: advanceSop bypasses into phase two with no reason
    // then: the appended entry has either phase and bypassed only
    const root = makeProject();
    writeSop(root, 'demo', makeManifest('demo', ['one', 'two']));
    seedState(root, 'demo', {
      currentPhase: 'one',
      history: [{ phase: 'one', bypassed: false }]
    });

    await advanceSop({ projectRoot: root, id: 'demo', toPhase: 'two', allowIncomplete: true });

    const state = await readSopState(root, 'demo');
    expect(state.currentPhase).toBe('two');
    expect(state.history).toEqual([
      { phase: 'one', bypassed: false },
      { phase: 'two', bypassed: true }
    ]);
    expect('reason' in (state.history[1] ?? {})).toBe(false);
  });

  it('when dryRun is true with passing gates, should return applied false and write no state', async () => {
    // given: a passing file-exists gate on the first phase
    // when: advanceSop runs with dryRun true
    // then: the result previews applied false and no state file is created
    const root = makeProject();
    writeAt(root, 'exists.txt', 'ok');
    writeSop(
      root,
      'demo',
      makeManifest(
        'demo',
        ['a'],
        [{ id: 'g', phase: 'a', check: { type: 'file-exists', path: 'exists.txt' } }]
      )
    );

    const result = await advanceSop({ projectRoot: root, id: 'demo', toPhase: 'a', dryRun: true });

    expect(result).toEqual({
      id: 'demo',
      phase: 'a',
      bypassed: false,
      previousPhase: null,
      applied: false
    });
    expect(existsSync(sopStatePath(root, 'demo'))).toBe(false);
  });

  it('when dryRun is true and a gate fails, should still throw the blocked error', async () => {
    // given: a failing gate on the first phase
    // when: advanceSop runs with dryRun true
    // then: the gate evaluation still blocks the preview
    const root = makeProject();
    writeSop(
      root,
      'demo',
      makeManifest(
        'demo',
        ['a'],
        [{ id: 'g', phase: 'a', check: { type: 'file-exists', path: 'missing.txt' } }]
      )
    );

    await expect(
      advanceSop({ projectRoot: root, id: 'demo', toPhase: 'a', dryRun: true })
    ).rejects.toBeInstanceOf(SopGateBlockedError);
    expect(existsSync(sopStatePath(root, 'demo'))).toBe(false);
  });

  it('when dryRun is true with allowIncomplete, should preview bypassed without writing', async () => {
    // given: a two-phase SOP and fresh state
    // when: advanceSop dry-runs to phase two with allowIncomplete
    // then: bypassed is true, applied is false and no state file is written
    const root = makeProject();
    writeSop(root, 'demo', makeManifest('demo', ['one', 'two']));

    const result = await advanceSop({
      projectRoot: root,
      id: 'demo',
      toPhase: 'two',
      allowIncomplete: true,
      dryRun: true
    });

    expect(result).toEqual({
      id: 'demo',
      phase: 'two',
      bypassed: true,
      previousPhase: null,
      applied: false
    });
    expect(existsSync(sopStatePath(root, 'demo'))).toBe(false);
  });
});

describe('Scenario: integration — project vs global SOP lookup', () => {
  it('when only a global manifest exists, should advance using it', async () => {
    // given: a SOP manifest written only under the PEAKS_HOME global layer
    // when: advanceSop runs for that id
    // then: it resolves the global manifest and advances
    const root = makeProject();
    writeSop(root, 'global-sop', makeManifest('global-sop', ['first', 'second']), 'global');

    const result = await advanceSop({ projectRoot: root, id: 'global-sop', toPhase: 'first' });

    expect(result.phase).toBe('first');
    expect(result.applied).toBe(true);
  });

  it('when both project and global manifests exist, should prefer the project one', async () => {
    // given: global and project manifests with different phase declarations
    // when: advanceSop targets the global-only phase
    // then: the project manifest wins and rejects the undeclared phase
    const root = makeProject();
    writeSop(root, 'demo', makeManifest('demo', ['global-only']), 'global');
    writeSop(root, 'demo', makeManifest('demo', ['local-phase']), 'project');

    const error = await advanceSop({ projectRoot: root, id: 'demo', toPhase: 'global-only' }).catch(
      (e: unknown) => e
    );

    expect(error).toBeInstanceOf(SopAdvanceError);
    expect((error as SopAdvanceError).code).toBe('INVALID_PHASE');
  });
});
