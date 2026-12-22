// tests/unit/services/capability-guard-runner/j01-contract.test.ts
//
// Behaviour coverage for the J01 super-command routing guard contract: the six
// NL routing fixtures, the routed-skill invariant, source-file probes, the
// baseline-row errors and both the pass and fail envelope shapes. The child
// process seam is mocked so no real CLI is spawned.
//
// Dimensions covered: behavior, integration, render, a11y.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { writeBaselineFile } from '../../../../src/services/capability-baseline/store.js';
import type {
  CapabilityBaselineFile,
  CapabilityBaselineRow,
  JourneyId
} from '../../../../src/services/capability-baseline/types.js';
import { runJ01Contract } from '../../../../src/services/capability-guard-runner/contracts/J01.js';
import type {
  GuardContext,
  GuardContract
} from '../../../../src/services/capability-guard-runner/types.js';

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return { ...actual, execFileSync: vi.fn() };
});

declareDimensions('tests/unit/services/capability-guard-runner/j01-contract.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SESSION = '2026-12-22-j01-unit';
const FALLBACK_ARTIFACT = 'tests/integration/super-command-routing.test.ts';
const INVARIANT =
  'every NL fixture routes through the super-command surface and the envelope names the chosen skill';
const REASON = 'J01 invariant broken: super-command routing deviates from the frozen baseline';

const execMock = vi.mocked(execFileSync);
const roots: string[] = [];
const originalBinOverride = process.env.PEAKS_BIN_OVERRIDE;

type ExecFn = (file: string, args?: readonly string[], options?: unknown) => Buffer;

function setExec(fn: ExecFn): void {
  execMock.mockImplementation(fn as unknown as typeof execFileSync);
}

function json(value: unknown): Buffer {
  return Buffer.from(JSON.stringify(value), 'utf8');
}

function writeText(root: string, rel: string, text: string): void {
  const path = join(root, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, 'utf8');
}

function buildContract(): GuardContract {
  return {
    journeyId: 'J01',
    kind: 'cli-envelope',
    source: { baselineRow: 'J01', invariant: INVARIANT },
    execute: runJ01Contract,
    evidence: {
      kind: 'cli-envelope',
      artifact: 'tests/integration/capability-guard/J01-cli-envelope.test.ts'
    }
  };
}

function contextFor(root: string): GuardContext {
  return {
    projectRoot: root,
    sessionId: SESSION,
    contract: buildContract(),
    baselineInvariant: INVARIANT
  };
}

function makeProject(
  sourceFiles: readonly string[],
  existing: readonly string[] = [],
  rowJourney: JourneyId = 'J01'
): GuardContext {
  const root = mkdtempSync(join(tmpdir(), 'peaks-j01-unit-'));
  roots.push(root);
  for (const rel of existing) writeText(root, rel, 'export const present = true;\n');
  const row: CapabilityBaselineRow = {
    journeyId: rowJourney,
    intent: 'super-command routes natural language to a chosen skill',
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
  return contextFor(root);
}

beforeEach(() => {
  execMock.mockReset();
  delete process.env.PEAKS_BIN_OVERRIDE;
});

afterEach(() => {
  if (originalBinOverride === undefined) delete process.env.PEAKS_BIN_OVERRIDE;
  else process.env.PEAKS_BIN_OVERRIDE = originalBinOverride;
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

describe('Scenario: integration — the six fixtures drive the child-process seam', () => {
  it('when every fixture returns a routed skill, should pass and call node with the default bin', async () => {
    // given: a project with all baseline source files present and a successful route envelope
    // when: the J01 contract runs
    // then: six fixture calls are made with the guard caller id and the contract passes
    const ctx = makeProject(
      ['src/a.ts', 'src/b.ts', 'src/c.ts'],
      ['src/a.ts', 'src/b.ts', 'src/c.ts']
    );
    const seen: Array<{
      file: string;
      args: readonly string[];
      options: { cwd?: unknown; env?: Record<string, string>; windowsHide?: unknown };
    }> = [];
    setExec((file, args = [], options) => {
      seen.push({
        file,
        args,
        options: options as { cwd?: unknown; env?: Record<string, string>; windowsHide?: unknown }
      });
      return json({ ok: true, data: { routedSkill: 'peaks-code' } });
    });

    const result = await runJ01Contract(ctx);

    expect(result).toEqual({
      journeyId: 'J01',
      contract: 'cli-envelope',
      status: 'pass',
      artifactPath: 'src/c.ts'
    });
    expect(seen).toHaveLength(6);
    expect(seen.map((call) => call.args.slice(1).join(' '))).toEqual([
      'make implement a CLI parser',
      'make refactor the service',
      'make write a blog article',
      'learn author an SOP checklist',
      'check run red-lines audit',
      'run execute a workflow'
    ]);
    for (const call of seen) {
      expect(call.file).toBe('node');
      expect(call.args[0]).toBe(join(ctx.projectRoot, 'bin', 'peaks.js'));
      expect(call.options.cwd).toBe(ctx.projectRoot);
      expect(call.options.windowsHide).toBe(true);
      expect(call.options.env?.PEAKS_CALLER_ID).toBe(`guard-J01-${SESSION}`);
    }
  });

  it('when PEAKS_BIN_OVERRIDE is set and files are under three, should use the override and fallback', async () => {
    // given: a bin override env var and a baseline row with only one source file
    // when: the contract runs with every envelope ok
    // then: the override path is executed and the fallback artifact path is reported
    process.env.PEAKS_BIN_OVERRIDE = 'custom/peaks-bin.js';
    const ctx = makeProject(['src/only.ts'], ['src/only.ts']);
    const bins: string[] = [];
    setExec((_file, args = []) => {
      bins.push(args[0] ?? '');
      return json({ ok: true, data: { routedSkill: 'peaks-code' } });
    });

    const result = await runJ01Contract(ctx);

    expect(result.status).toBe('pass');
    expect(result.artifactPath).toBe(FALLBACK_ARTIFACT);
    expect(new Set(bins)).toEqual(new Set(['custom/peaks-bin.js']));
  });
});

describe('Scenario: behavior — failures, thrown processes and missing routed skills', () => {
  it('when envelopes fail, throw or omit a routed skill, should fail with the probe detail', async () => {
    // given: six fixtures covering ok=false, malformed JSON, empty skill, missing data and a throw
    // when: the J01 contract runs
    // then: the failed probes name each failure and the missing source file
    const ctx = makeProject(['src/a.ts', 'src/missing.ts'], ['src/a.ts']);
    setExec((_file, args = []) => {
      const input = args[2] ?? '';
      if (input === 'implement a CLI parser') {
        return json({ ok: true, data: { routedSkill: 'peaks-code' } });
      }
      if (input === 'refactor the service') return json({ ok: false });
      if (input === 'write a blog article') return Buffer.from('not-json', 'utf8');
      if (input === 'author an SOP checklist') return json({ ok: true, data: { routedSkill: '' } });
      if (input === 'run red-lines audit') return json({ ok: true, data: {} });
      throw new Error(`boom-${'x'.repeat(200)}`);
    });

    const result = await runJ01Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.artifactPath).toBe(FALLBACK_ARTIFACT);
    expect(result.diff?.before).toBe(INVARIANT);
    expect(result.diff?.reason).toBe(REASON);
    const after = result.diff?.after ?? '';
    expect(after).toContain('baseline sourceFiles present (2)');
    expect(after).toContain('all 6 NL routing cases return ok');
    expect(after).toContain('make refactor the service: ok=false');
    expect(after).toContain('execute a workflow: boom-');
    expect(after).not.toContain('x'.repeat(150));
    expect(after).not.toContain('the envelope names the routed skill');
  });

  it('when every envelope is ok but no routedSkill is named, should fail only the routed probe', async () => {
    // given: all six fixtures returning ok without a routedSkill
    // when: the J01 contract runs
    // then: the routed probe alone fails with the zero-of-six detail
    const ctx = makeProject(['src/a.ts'], ['src/a.ts']);
    setExec(() => json({ ok: true, data: {} }));

    const result = await runJ01Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toBe('the envelope names the routed skill (0/6)');
    expect(result.diff?.before).toBe(INVARIANT);
    expect(result.diff?.reason).toBe(REASON);
  });

  it('when the baseline is unreadable or lacks the row, should throw before spawning', async () => {
    // given: a root without a baseline and a baseline holding only a J02 row
    // when: the J01 contract runs against each
    // then: requireBaselineRow throws a descriptive error and no process is spawned
    const emptyRoot = mkdtempSync(join(tmpdir(), 'peaks-j01-nobaseline-'));
    roots.push(emptyRoot);
    await expect(runJ01Contract(contextFor(emptyRoot))).rejects.toThrow(/baseline unreadable at/);
    const wrongRow = makeProject(['src/a.ts'], ['src/a.ts'], 'J02');
    await expect(runJ01Contract(wrongRow)).rejects.toThrow(
      /baseline row J01 is not in the frozen baseline/
    );
    expect(execMock).not.toHaveBeenCalled();
  });
});

describe('Scenario: render — pass and fail envelope key shapes', () => {
  it('when the contract passes, should expose only the four pass keys', async () => {
    // given: a project and mock where every route envelope is ok with a skill
    // when: the J01 contract returns
    // then: the result carries only journeyId, contract, status and artifactPath
    const ctx = makeProject(['src/a.ts'], ['src/a.ts']);
    setExec(() => json({ ok: true, data: { routedSkill: 'peaks-code' } }));

    const result = await runJ01Contract(ctx);

    expect(Object.keys(result).sort()).toEqual(['artifactPath', 'contract', 'journeyId', 'status']);
  });

  it('when the contract fails, should expose the four keys plus a three-field diff', async () => {
    // given: a project and mock where every route envelope is ok=false
    // when: the J01 contract returns a failure
    // then: the result has status fail and diff with before, after and reason
    const ctx = makeProject(['src/a.ts'], ['src/a.ts']);
    setExec(() => json({ ok: false }));

    const result = await runJ01Contract(ctx);

    expect(Object.keys(result).sort()).toEqual([
      'artifactPath',
      'contract',
      'diff',
      'journeyId',
      'status'
    ]);
    expect(Object.keys(result.diff ?? {}).sort()).toEqual(['after', 'before', 'reason']);
  });
});

describe('Scenario: a11y — failures explain the invariant and remediation', () => {
  it('when a failure is reported, should name the invariant and the frozen-baseline reason', async () => {
    // given: a project whose six fixtures all return ok=false
    // when: the J01 contract fails
    // then: before/after/reason are readable text naming the invariant and each failure
    const ctx = makeProject(['src/a.ts'], ['src/a.ts']);
    setExec(() => json({ ok: false }));

    const result = await runJ01Contract(ctx);

    expect(result.diff?.before).toBe(INVARIANT);
    expect(result.diff?.reason).toBe(REASON);
    expect(result.diff?.after).toContain('make implement a CLI parser: ok=false');
  });
});
