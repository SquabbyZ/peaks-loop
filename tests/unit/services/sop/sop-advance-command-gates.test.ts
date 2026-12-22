// tests/unit/services/sop/sop-advance-command-gates.test.ts
//
// Coverage for SOP gate evaluation during advancement: grep gates (match,
// absent, stripMeta, escape/missing/invalid pattern) and command gates
// (permission, exit-code expectations, empty run, spawn failure, timeout,
// unknown check type).
//
// Dimensions covered: behavior, integration, a11y.
// Omitted: render — gate verdicts are structured errors with no formatted output surface.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  SopGateBlockedError,
  advanceSop
} from '../../../../src/services/sop/sop-advance-service.js';
import type { SopGate, SopManifest } from '../../../../src/services/sop/sop-types.js';

declareDimensions(
  'tests/unit/services/sop/sop-advance-command-gates.test.ts',
  ['behavior', 'integration', 'a11y'],
  [
    {
      dim: 'render',
      reason: 'gate verdicts are structured errors with no formatted output surface'
    }
  ]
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
  const root = mkdtempSync(join(tmpdir(), 'peaks-sop-gates-'));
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

function writeSop(root: string, id: string, manifest: SopManifest): void {
  writeAt(root, join('.peaks', 'sops', id, 'sop.json'), JSON.stringify(manifest, null, 2));
}

function makeManifest(id: string, phases: string[], gates: SopGate[] = []): SopManifest {
  return { id, name: id, phases, gates };
}

describe('Scenario: integration — grep and command gates', () => {
  it('when a grep gate matches, should pass; when it misses, should fail with reason', async () => {
    // given: a document containing hello world and a grep gate on it
    // when: advanceSop evaluates a passing pattern and then a missing pattern
    // then: the first advances and the second reports the not-found reason
    const root = makeProject();
    writeAt(root, 'doc.txt', 'hello world');
    writeSop(
      root,
      'pass-sop',
      makeManifest(
        'pass-sop',
        ['a'],
        [{ id: 'g', phase: 'a', check: { type: 'grep', file: 'doc.txt', pattern: 'hello' } }]
      )
    );
    writeSop(
      root,
      'fail-sop',
      makeManifest(
        'fail-sop',
        ['a'],
        [{ id: 'g', phase: 'a', check: { type: 'grep', file: 'doc.txt', pattern: 'nope' } }]
      )
    );

    const pass = await advanceSop({ projectRoot: root, id: 'pass-sop', toPhase: 'a' });
    expect(pass.applied).toBe(true);

    const error = (await advanceSop({ projectRoot: root, id: 'fail-sop', toPhase: 'a' }).catch(
      (e: unknown) => e
    )) as SopGateBlockedError;
    expect(error.blockedGates).toEqual([
      { gateId: 'g', result: 'fail', reason: 'pattern "nope" not found in "doc.txt"' }
    ]);
  });

  it('when a grep gate is absent mode, should pass on clean content and fail on found content', async () => {
    // given: one clean file and one file containing TODO
    // when: an absent:true grep gate runs against each
    // then: the clean file passes and the TODO file reports the must-be-absent reason
    const root = makeProject();
    writeAt(root, 'clean.txt', 'all good');
    writeAt(root, 'dirty.txt', 'TODO: fix later');
    writeSop(
      root,
      'clean-sop',
      makeManifest(
        'clean-sop',
        ['a'],
        [
          {
            id: 'g',
            phase: 'a',
            check: { type: 'grep', file: 'clean.txt', pattern: 'TODO', absent: true }
          }
        ]
      )
    );
    writeSop(
      root,
      'dirty-sop',
      makeManifest(
        'dirty-sop',
        ['a'],
        [
          {
            id: 'g',
            phase: 'a',
            check: { type: 'grep', file: 'dirty.txt', pattern: 'TODO', absent: true }
          }
        ]
      )
    );

    const pass = await advanceSop({ projectRoot: root, id: 'clean-sop', toPhase: 'a' });
    expect(pass.applied).toBe(true);

    const error = (await advanceSop({ projectRoot: root, id: 'dirty-sop', toPhase: 'a' }).catch(
      (e: unknown) => e
    )) as SopGateBlockedError;
    expect(error.blockedGates[0]?.reason).toBe(
      'pattern "TODO" must be absent but was found in "dirty.txt"'
    );
  });

  it('when stripMeta is enabled, should ignore matches inside comments and fences', async () => {
    // given: a file whose only TODO mentions sit in html comment, fence and block comment
    // when: an absent:true stripMeta:true grep gate runs
    // then: the gate passes because meta content is stripped
    const root = makeProject();
    writeAt(
      root,
      'post.md',
      'Body text\n<!-- TODO -->\n```\nTODO in fence\n```\n/* TODO block */\n'
    );
    writeSop(
      root,
      'demo',
      makeManifest(
        'demo',
        ['a'],
        [
          {
            id: 'g',
            phase: 'a',
            check: { type: 'grep', file: 'post.md', pattern: 'TODO', absent: true, stripMeta: true }
          }
        ]
      )
    );

    const result = await advanceSop({ projectRoot: root, id: 'demo', toPhase: 'a' });

    expect(result.applied).toBe(true);
  });

  it('when a grep file escapes, is missing or has an invalid pattern, should block', async () => {
    // given: three grep gates exercising escape, missing file and invalid regex
    // when: advanceSop evaluates each
    // then: each is blocked with its specific reason
    const root = makeProject();
    const gates: SopGate[] = [
      { id: 'escape', phase: 'a', check: { type: 'grep', file: '../x.txt', pattern: 'a' } },
      { id: 'missing', phase: 'a', check: { type: 'grep', file: 'none.txt', pattern: 'a' } },
      { id: 'badre', phase: 'a', check: { type: 'grep', file: 'doc.txt', pattern: '[' } }
    ];
    writeAt(root, 'doc.txt', 'content');
    writeSop(root, 'demo', makeManifest('demo', ['a'], gates));

    const error = (await advanceSop({ projectRoot: root, id: 'demo', toPhase: 'a' }).catch(
      (e: unknown) => e
    )) as SopGateBlockedError;

    expect(error.blockedGates).toEqual([
      { gateId: 'escape', result: 'blocked', reason: 'file "../x.txt" escapes the project root' },
      { gateId: 'missing', result: 'blocked', reason: 'file "none.txt" cannot be read' },
      { gateId: 'badre', result: 'blocked', reason: 'invalid grep pattern "["' }
    ]);
  });

  it('when a command gate runs without allowCommands, should block', async () => {
    // given: a command gate and options with no allowCommands flag
    // when: advanceSop evaluates the gate
    // then: it is blocked with the allow-commands reason
    const root = makeProject();
    writeSop(
      root,
      'demo',
      makeManifest(
        'demo',
        ['a'],
        [{ id: 'cmd', phase: 'a', check: { type: 'command', run: [process.execPath, '-e', '0'] } }]
      )
    );

    const error = (await advanceSop({ projectRoot: root, id: 'demo', toPhase: 'a' }).catch(
      (e: unknown) => e
    )) as SopGateBlockedError;

    expect(error.blockedGates).toEqual([
      { gateId: 'cmd', result: 'blocked', reason: 'command checks require --allow-commands' }
    ]);
  });

  it('when allowCommands is true and the command exits zero, should pass', async () => {
    // given: a command gate running a node one-liner that exits zero
    // when: advanceSop runs with allowCommands and commandTimeoutMs supplied
    // then: the gate passes and the phase advances
    const root = makeProject();
    writeSop(
      root,
      'demo',
      makeManifest(
        'demo',
        ['a'],
        [
          {
            id: 'cmd',
            phase: 'a',
            check: { type: 'command', run: [process.execPath, '-e', 'process.exit(0)'] }
          }
        ]
      )
    );

    const result = await advanceSop({
      projectRoot: root,
      id: 'demo',
      toPhase: 'a',
      allowCommands: true,
      commandTimeoutMs: 5000
    });

    expect(result.applied).toBe(true);
  });

  it('when a command exits non-zero with default expectations, should fail', async () => {
    // given: a command gate whose command exits 1
    // when: advanceSop evaluates it with allowCommands
    // then: it fails and reports the exit code and expectation flag
    const root = makeProject();
    writeSop(
      root,
      'demo',
      makeManifest(
        'demo',
        ['a'],
        [
          {
            id: 'cmd',
            phase: 'a',
            check: { type: 'command', run: [process.execPath, '-e', 'process.exit(1)'] }
          }
        ]
      )
    );

    const error = (await advanceSop({
      projectRoot: root,
      id: 'demo',
      toPhase: 'a',
      allowCommands: true
    }).catch((e: unknown) => e)) as SopGateBlockedError;

    expect(error.blockedGates).toEqual([
      { gateId: 'cmd', result: 'fail', reason: 'command exited 1 (expectExitZero=true)' }
    ]);
  });

  it('when expectExitZero is false, should invert pass and fail verdicts', async () => {
    // given: one gate expecting non-zero exit and one expecting zero exit
    // when: each runs a command exiting 1 and a command exiting 0 respectively
    // then: the non-zero exit passes and the zero exit fails
    const root = makeProject();
    writeSop(
      root,
      'nonzero-sop',
      makeManifest(
        'nonzero-sop',
        ['a'],
        [
          {
            id: 'cmd',
            phase: 'a',
            check: {
              type: 'command',
              run: [process.execPath, '-e', 'process.exit(1)'],
              expectExitZero: false
            }
          }
        ]
      )
    );
    writeSop(
      root,
      'zero-sop',
      makeManifest(
        'zero-sop',
        ['a'],
        [
          {
            id: 'cmd',
            phase: 'a',
            check: {
              type: 'command',
              run: [process.execPath, '-e', 'process.exit(0)'],
              expectExitZero: false
            }
          }
        ]
      )
    );

    const pass = await advanceSop({
      projectRoot: root,
      id: 'nonzero-sop',
      toPhase: 'a',
      allowCommands: true
    });
    expect(pass.applied).toBe(true);

    const error = (await advanceSop({
      projectRoot: root,
      id: 'zero-sop',
      toPhase: 'a',
      allowCommands: true
    }).catch((e: unknown) => e)) as SopGateBlockedError;
    expect(error.blockedGates).toEqual([
      { gateId: 'cmd', result: 'fail', reason: 'command exited 0 (expectExitZero=false)' }
    ]);
  });

  it('when a command gate has an empty run or missing binary, should block', async () => {
    // given: one gate with an empty run array and one with a non-existent binary
    // when: advanceSop evaluates them with allowCommands
    // then: both are blocked with their specific reasons
    const root = makeProject();
    writeSop(
      root,
      'empty-sop',
      makeManifest(
        'empty-sop',
        ['a'],
        [{ id: 'empty', phase: 'a', check: { type: 'command', run: [] } }]
      )
    );
    writeSop(
      root,
      'missing-sop',
      makeManifest(
        'missing-sop',
        ['a'],
        [
          {
            id: 'missing',
            phase: 'a',
            check: { type: 'command', run: [join(root, 'no-such-binary-xyz')] }
          }
        ]
      )
    );

    const emptyError = (await advanceSop({
      projectRoot: root,
      id: 'empty-sop',
      toPhase: 'a',
      allowCommands: true
    }).catch((e: unknown) => e)) as SopGateBlockedError;
    expect(emptyError.blockedGates).toEqual([
      { gateId: 'empty', result: 'blocked', reason: 'command gate has no executable' }
    ]);

    const missingError = (await advanceSop({
      projectRoot: root,
      id: 'missing-sop',
      toPhase: 'a',
      allowCommands: true
    }).catch((e: unknown) => e)) as SopGateBlockedError;
    expect(missingError.blockedGates[0]?.result).toBe('blocked');
    expect(missingError.blockedGates[0]?.reason).toMatch(/^command could not be run \(/);
  });

  it('when a command exceeds its timeout, should block with a timeout reason', async () => {
    // given: a command that sleeps far longer than the configured timeout
    // when: advanceSop evaluates it with allowCommands and a 150ms timeout
    // then: the gate is blocked and names the timeout value
    const root = makeProject();
    writeSop(
      root,
      'demo',
      makeManifest(
        'demo',
        ['a'],
        [
          {
            id: 'slow',
            phase: 'a',
            check: { type: 'command', run: [process.execPath, '-e', 'setTimeout(() => {}, 5000)'] }
          }
        ]
      )
    );

    const error = (await advanceSop({
      projectRoot: root,
      id: 'demo',
      toPhase: 'a',
      allowCommands: true,
      commandTimeoutMs: 150
    }).catch((e: unknown) => e)) as SopGateBlockedError;

    expect(error.blockedGates).toEqual([
      { gateId: 'slow', result: 'blocked', reason: 'command timed out after 150ms' }
    ]);
  }, 15_000);

  it('when a gate check has an unknown type, should block with the unknown-check reason', async () => {
    // given: an unvalidated manifest whose gate check has a mystery type
    // when: advanceSop evaluates the gate
    // then: the evaluator returns blocked with the unknown check type reason
    const root = makeProject();
    const manifest = {
      id: 'demo',
      name: 'demo',
      phases: ['a'],
      gates: [{ id: 'mystery', phase: 'a', check: { type: 'mystery' } }]
    } as unknown as SopManifest;
    writeSop(root, 'demo', manifest);

    const error = (await advanceSop({ projectRoot: root, id: 'demo', toPhase: 'a' }).catch(
      (e: unknown) => e
    )) as SopGateBlockedError;

    expect(error.blockedGates).toEqual([
      { gateId: 'mystery', result: 'blocked', reason: 'unknown check type' }
    ]);
  });
});
