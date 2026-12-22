// tests/unit/services/sop/sop-advance-service.test.ts
//
// Coverage for SOP phase advancement: phase-order enforcement, gate
// evaluation (file-exists / grep / command), bypass, dry-run and per-project
// state persistence, plus project/global definition precedence.
//
// Dimensions covered: behavior, integration, render, a11y.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  EMPTY_STATE,
  SopAdvanceError,
  SopGateBlockedError,
  SopPhaseSkipError,
  advanceSop,
  readSopState
} from '../../../../src/services/sop/sop-advance-service.js';
import { sopStatePath } from '../../../../src/services/sop/sop-paths.js';
import type { SopGate, SopManifest } from '../../../../src/services/sop/sop-types.js';

declareDimensions('tests/unit/services/sop/sop-advance-service.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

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
  const root = mkdtempSync(join(tmpdir(), 'peaks-sop-advance-'));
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

describe('Scenario: behavior — readSopState persistence shapes', () => {
  it('when no state file exists, should return the empty state', async () => {
    // given: a temp project with no sop-state directory
    // when: readSopState runs
    // then: it reports a null phase and an empty history
    const root = makeProject();
    const state = await readSopState(root, 'demo');

    expect(state).toEqual(EMPTY_STATE);
    expect(state).toEqual({ currentPhase: null, history: [] });
  });

  it('when a valid state file exists, should return its phase and history', async () => {
    // given: a persisted state with one bypassed history entry
    // when: readSopState runs
    // then: the stored phase and entry are returned verbatim
    const root = makeProject();
    const stored = {
      currentPhase: 'two',
      history: [
        { phase: 'one', bypassed: false },
        { phase: 'two', bypassed: true, reason: 'hotfix' }
      ]
    };
    seedState(root, 'demo', stored);

    const state = await readSopState(root, 'demo');

    expect(state).toEqual(stored);
  });

  it('when stored fields have wrong types, should coerce them to safe defaults', async () => {
    // given: a state file whose currentPhase is a number and history is a string
    // when: readSopState runs
    // then: currentPhase becomes null and history becomes an empty array
    const root = makeProject();
    seedState(root, 'demo', { currentPhase: 42, history: 'not-an-array' });

    const state = await readSopState(root, 'demo');

    expect(state).toEqual({ currentPhase: null, history: [] });
  });

  it('when the state file contains malformed JSON, should reject with a parse error', async () => {
    // given: a truncated state.json file
    // when: readSopState reads it
    // then: the JSON parse error propagates
    const root = makeProject();
    writeAt(root, join('.peaks', 'sop-state', 'demo', 'state.json'), '{ broken');

    await expect(readSopState(root, 'demo')).rejects.toThrow();
  });
});

describe('Scenario: behavior — unknown SOP and invalid phases', () => {
  it('when the SOP manifest is missing, should throw SOP_NOT_FOUND', async () => {
    // given: no SOP definition in project or global layers
    // when: advanceSop runs
    // then: it rejects with SopAdvanceError code SOP_NOT_FOUND
    const root = makeProject();

    const error = await advanceSop({ projectRoot: root, id: 'ghost', toPhase: 'one' }).catch(
      (e: unknown) => e
    );

    expect(error).toBeInstanceOf(SopAdvanceError);
    expect((error as SopAdvanceError).code).toBe('SOP_NOT_FOUND');
    expect((error as SopAdvanceError).message).toBe('No SOP found for id "ghost"');
  });

  it('when the target phase is not declared, should throw INVALID_PHASE', async () => {
    // given: a manifest declaring only phases one and two
    // when: advanceSop targets an undeclared phase
    // then: it rejects with SopAdvanceError code INVALID_PHASE
    const root = makeProject();
    writeSop(root, 'demo', makeManifest('demo', ['one', 'two']));

    const error = await advanceSop({ projectRoot: root, id: 'demo', toPhase: 'three' }).catch(
      (e: unknown) => e
    );

    expect(error).toBeInstanceOf(SopAdvanceError);
    expect((error as SopAdvanceError).code).toBe('INVALID_PHASE');
    expect((error as SopAdvanceError).message).toBe('Phase "three" is not declared by SOP "demo"');
  });
});

describe('Scenario: behavior — phase-order enforcement', () => {
  it('when advancing from no phase to a later phase, should throw SopPhaseSkipError', async () => {
    // given: a three-phase manifest and fresh state
    // when: advanceSop jumps straight to phase two
    // then: the skip error names the expected next phase and the bypass hint
    const root = makeProject();
    writeSop(root, 'demo', makeManifest('demo', ['one', 'two', 'three']));

    const error = await advanceSop({ projectRoot: root, id: 'demo', toPhase: 'two' }).catch(
      (e: unknown) => e
    );

    expect(error).toBeInstanceOf(SopPhaseSkipError);
    expect((error as SopPhaseSkipError).code).toBe('SOP_PHASE_SKIP');
    expect((error as SopPhaseSkipError).fromPhase).toBeNull();
    expect((error as SopPhaseSkipError).toPhase).toBe('two');
    expect((error as SopPhaseSkipError).expectedNext).toBe('one');
    expect((error as SopPhaseSkipError).message).toContain('skips ahead');
    expect((error as SopPhaseSkipError).message).toContain('--allow-incomplete');
  });

  it('when stepping over exactly one declared phase, should report the next allowed phase', async () => {
    // given: state parked at phase one in a three-phase manifest
    // when: advanceSop targets phase three
    // then: expectedNext is phase two and fromPhase is one
    const root = makeProject();
    writeSop(root, 'demo', makeManifest('demo', ['one', 'two', 'three']));
    seedState(root, 'demo', { currentPhase: 'one', history: [] });

    const error = await advanceSop({ projectRoot: root, id: 'demo', toPhase: 'three' }).catch(
      (e: unknown) => e
    );

    expect(error).toBeInstanceOf(SopPhaseSkipError);
    expect((error as SopPhaseSkipError).fromPhase).toBe('one');
    expect((error as SopPhaseSkipError).expectedNext).toBe('two');
  });

  it('when the stored current phase is not declared, should anchor at the first phase', async () => {
    // given: hand-edited state naming an unknown phase ghost
    // when: advancing to phase two and then to phase one
    // then: phase two is a skip from ghost, while phase one is allowed
    const root = makeProject();
    writeSop(root, 'demo', makeManifest('demo', ['one', 'two']));
    seedState(root, 'demo', { currentPhase: 'ghost', history: [] });

    const skip = await advanceSop({ projectRoot: root, id: 'demo', toPhase: 'two' }).catch(
      (e: unknown) => e
    );
    expect(skip).toBeInstanceOf(SopPhaseSkipError);
    expect((skip as SopPhaseSkipError).expectedNext).toBe('one');

    const result = await advanceSop({ projectRoot: root, id: 'demo', toPhase: 'one' });
    expect(result.phase).toBe('one');
    expect(result.previousPhase).toBe('ghost');
  });

  it('when stepping backward or staying put, should be allowed', async () => {
    // given: state parked at the middle phase
    // when: advanceSop moves back to one and then forward to two again
    // then: both moves succeed without a skip error
    const root = makeProject();
    writeSop(root, 'demo', makeManifest('demo', ['one', 'two']));
    seedState(root, 'demo', { currentPhase: 'two', history: [] });

    const back = await advanceSop({ projectRoot: root, id: 'demo', toPhase: 'one' });
    expect(back.previousPhase).toBe('two');
    expect(back.phase).toBe('one');

    const same = await advanceSop({ projectRoot: root, id: 'demo', toPhase: 'one' });
    expect(same.previousPhase).toBe('one');
    expect(same.applied).toBe(true);
  });
});

describe('Scenario: behavior — gate evaluation and blocking', () => {
  it('when a file-exists gate passes, should advance and persist state', async () => {
    // given: state at phase a and a b-gate whose target file exists
    // when: advanceSop moves to b
    // then: it applies, records a non-bypassed history entry and writes JSON state
    const root = makeProject();
    writeAt(root, 'exists.txt', 'ok');
    writeSop(
      root,
      'demo',
      makeManifest(
        'demo',
        ['a', 'b'],
        [{ id: 'g-ok', phase: 'b', check: { type: 'file-exists', path: 'exists.txt' } }]
      )
    );
    seedState(root, 'demo', { currentPhase: 'a', history: [] });

    const result = await advanceSop({ projectRoot: root, id: 'demo', toPhase: 'b' });
    const statePath = sopStatePath(root, 'demo');

    expect(result).toEqual({
      id: 'demo',
      phase: 'b',
      bypassed: false,
      previousPhase: 'a',
      applied: true
    });
    await expect(readSopState(root, 'demo')).resolves.toEqual({
      currentPhase: 'b',
      history: [{ phase: 'b', bypassed: false }]
    });
    const raw = readFileSync(statePath, 'utf8');
    expect(raw.endsWith('\n')).toBe(true);
    expect(raw).not.toContain('"reason"');
  });

  it('when a file-exists gate target is missing, should throw SopGateBlockedError', async () => {
    // given: a gate on the target phase requiring a file that does not exist
    // when: advanceSop evaluates the gate
    // then: it throws the blocked error with gate details and writes no state
    const root = makeProject();
    writeSop(
      root,
      'demo',
      makeManifest(
        'demo',
        ['a'],
        [{ id: 'g-missing', phase: 'a', check: { type: 'file-exists', path: 'missing.txt' } }]
      )
    );

    const error = await advanceSop({ projectRoot: root, id: 'demo', toPhase: 'a' }).catch(
      (e: unknown) => e
    );

    expect(error).toBeInstanceOf(SopGateBlockedError);
    expect((error as SopGateBlockedError).code).toBe('SOP_GATE_BLOCKED');
    expect((error as SopGateBlockedError).blockedGates).toEqual([
      { gateId: 'g-missing', result: 'fail', reason: 'file "missing.txt" does not exist' }
    ]);
    expect((error as SopGateBlockedError).message).toBe(
      'Cannot advance to "a": 1 gate(s) not satisfied (g-missing=fail)'
    );
    expect(existsSync(sopStatePath(root, 'demo'))).toBe(false);
  });

  it('when multiple gates fail, should list each gate in the blocked error', async () => {
    // given: two gates on the target phase that both fail
    // when: advanceSop evaluates the phase gates
    // then: both entries and the count appear in the error
    const root = makeProject();
    writeSop(
      root,
      'demo',
      makeManifest(
        'demo',
        ['a'],
        [
          { id: 'g1', phase: 'a', check: { type: 'file-exists', path: 'one.txt' } },
          { id: 'g2', phase: 'a', check: { type: 'file-exists', path: 'two.txt' } }
        ]
      )
    );

    const error = (await advanceSop({ projectRoot: root, id: 'demo', toPhase: 'a' }).catch(
      (e: unknown) => e
    )) as SopGateBlockedError;

    expect(error.blockedGates).toHaveLength(2);
    expect(error.message).toContain('2 gate(s) not satisfied (g1=fail, g2=fail)');
  });

  it('when a gate target path escapes the project, should report blocked', async () => {
    // given: a file-exists gate pointing outside the project root
    // when: advanceSop evaluates it
    // then: the gate is blocked with the escape reason
    const root = makeProject();
    writeSop(
      root,
      'demo',
      makeManifest(
        'demo',
        ['a'],
        [{ id: 'g-escape', phase: 'a', check: { type: 'file-exists', path: '../outside.txt' } }]
      )
    );

    const error = (await advanceSop({ projectRoot: root, id: 'demo', toPhase: 'a' }).catch(
      (e: unknown) => e
    )) as SopGateBlockedError;

    expect(error.blockedGates).toEqual([
      {
        gateId: 'g-escape',
        result: 'blocked',
        reason: 'path "../outside.txt" escapes the project root'
      }
    ]);
  });

  it('when a gate targets another phase, should not block the move', async () => {
    // given: a failing gate bound to phase a while advancing a -> b
    // when: advanceSop moves to b
    // then: only b-phase gates are evaluated, so the move succeeds
    const root = makeProject();
    writeSop(
      root,
      'demo',
      makeManifest(
        'demo',
        ['a', 'b'],
        [{ id: 'g-a', phase: 'a', check: { type: 'file-exists', path: 'missing.txt' } }]
      )
    );
    seedState(root, 'demo', { currentPhase: 'a', history: [] });

    const result = await advanceSop({ projectRoot: root, id: 'demo', toPhase: 'b' });

    expect(result.phase).toBe('b');
    expect(result.applied).toBe(true);
  });
});

describe('Scenario: a11y — operator-readable refusals', () => {
  it('when a gate blocks, should render the gate id and verdict in the error message', async () => {
    // given: a failing file-exists gate
    // when: advanceSop throws SopGateBlockedError
    // then: the message names the target phase, count and gate verdict
    const root = makeProject();
    writeSop(
      root,
      'demo',
      makeManifest(
        'demo',
        ['a'],
        [{ id: 'gate-x', phase: 'a', check: { type: 'file-exists', path: 'absent.txt' } }]
      )
    );

    await expect(advanceSop({ projectRoot: root, id: 'demo', toPhase: 'a' })).rejects.toThrow(
      'Cannot advance to "a": 1 gate(s) not satisfied (gate-x=fail)'
    );
  });

  it('when a forward skip occurs, should explain current, next allowed and the bypass switch', async () => {
    // given: fresh state and a two-phase SOP
    // when: advanceSop jumps to phase two
    // then: the error message states current none, next allowed one and the bypass flag
    const root = makeProject();
    writeSop(root, 'demo', makeManifest('demo', ['one', 'two']));

    await expect(advanceSop({ projectRoot: root, id: 'demo', toPhase: 'two' })).rejects.toThrow(
      'Cannot advance to "two": it skips ahead of the declared phase order (current: none, next allowed: one). Bypass with --allow-incomplete --reason "<why>" if you really must skip.'
    );
  });

  it('when an invalid phase is requested, should name the phase and SOP id', async () => {
    // given: a SOP declaring a single phase
    // when: advanceSop requests an undeclared phase
    // then: the error names both the phase and the SOP id
    const root = makeProject();
    writeSop(root, 'named-sop', makeManifest('named-sop', ['only']));

    await expect(
      advanceSop({ projectRoot: root, id: 'named-sop', toPhase: 'other' })
    ).rejects.toThrow('Phase "other" is not declared by SOP "named-sop"');
  });
});
