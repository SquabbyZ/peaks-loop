// tests/unit/services/capability-guard-runner/j03-contract.test.ts
//
// Unit coverage for the J03 silent-catch ratchet contract: real detector
// scripts in a temp project, malformed detector output, missing detector and
// missing baseline files, plus result/diff shapes and failure text.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { writeBaselineFile } from '../../../../src/services/capability-baseline/store.js';
import type {
  CapabilityBaselineFile,
  CapabilityBaselineRow
} from '../../../../src/services/capability-baseline/types.js';
import { runJ03Contract } from '../../../../src/services/capability-guard-runner/contracts/J03.js';
import type {
  GuardContract,
  GuardContext
} from '../../../../src/services/capability-guard-runner/types.js';

declareDimensions('tests/unit/services/capability-guard-runner/j03-contract.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const DETECTOR_REL = ['scripts', 'lint', 'silent-warning-detector.mjs'];

interface ProjectOptions {
  readonly sourceFiles: ReadonlyArray<string>;
  readonly existing?: ReadonlyArray<string>;
  readonly detector?: string | null;
  readonly detectorAsDirectory?: boolean;
}

function writeFile(root: string, rel: string, content: string): void {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
}

function makeProject(options: ProjectOptions): { root: string; ctx: GuardContext } {
  const root = mkdtempSync(join(tmpdir(), 'peaks-j03-unit-'));
  roots.push(root);
  for (const rel of options.existing ?? []) writeFile(root, rel, 'export const present = true;\n');
  if (options.detectorAsDirectory === true) {
    mkdirSync(join(root, ...DETECTOR_REL), { recursive: true });
  } else if (options.detector !== undefined && options.detector !== null) {
    writeFile(root, DETECTOR_REL.join('/'), options.detector);
  }
  const row: CapabilityBaselineRow = {
    journeyId: 'J03',
    intent: 'silent-catch counts stay at or below the frozen ceilings',
    observable: { inputs: [], outputs: [], errors: [] },
    invariants: [],
    forbiddenChanges: [],
    sourceFiles: options.sourceFiles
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
    journeyId: 'J03',
    kind: 'hook-assertion',
    source: { baselineRow: 'J03', invariant: 'no silent-catch reintroduced' },
    execute: runJ03Contract,
    evidence: { kind: 'hook-assertion', artifact: 'tests/integration/capability-guard/J03.test.ts' }
  };
  const ctx: GuardContext = {
    projectRoot: root,
    sessionId: '2026-12-22-j03-unit',
    contract,
    baselineInvariant: 'no silent-catch reintroduced'
  };
  return { root, ctx };
}

function okDetector(summary = 'catch-return-null=0, empty-catch=59', scanned = '767'): string {
  return [
    `console.log('[silent-warning-detector] summary: ${summary}');`,
    `console.log('scanned ${scanned} files');`
  ].join('\n');
}

const CEILING_TEXT = JSON.stringify({ 'catch-return-null': 41, 'empty-catch': 59 });
const FALLBACK_ARTIFACT = 'src/services/final-review/final-review-service.ts';

describe('integration — real detector scripts in a temp project', () => {
  it('when counts stay at or below the ceiling, should pass and name the second source file', async () => {
    // given: a project whose detector reports counts at the frozen ceilings
    // when: the J03 contract runs
    // then: it passes and selects sourceFiles[1] as the artifact
    const { ctx } = makeProject({
      sourceFiles: ['src/a.ts', 'src/b.ts'],
      existing: ['src/a.ts', 'src/b.ts'],
      detector: okDetector()
    });

    const result = await runJ03Contract(ctx);

    expect(result).toEqual({
      journeyId: 'J03',
      contract: 'hook-assertion',
      status: 'pass',
      artifactPath: 'src/b.ts'
    });
  });

  it('when the detector reports counts above the ceiling, should fail with each overflow pair', async () => {
    // given: a project whose detector reports both rules over their ceilings
    // when: the J03 contract runs
    // then: it fails and names both "count > ceiling" pairs in the diff detail
    const { ctx } = makeProject({
      sourceFiles: ['src/a.ts', 'src/b.ts'],
      existing: ['src/a.ts', 'src/b.ts'],
      detector: okDetector('catch-return-null=42, empty-catch=60')
    });

    const result = await runJ03Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.artifactPath).toBe('src/b.ts');
    expect(result.diff?.after).toContain('catch-return-null: 42 > 41');
    expect(result.diff?.after).toContain('empty-catch: 60 > 59');
  });

  it('when a baseline source file is missing, should fail and keep the baseline artifact path', async () => {
    // given: a baseline row naming a file that does not exist on disk
    // when: the J03 contract runs
    // then: the missing-source probe fails while the detector probes pass
    const { ctx } = makeProject({
      sourceFiles: ['src/a.ts', 'src/gone.ts'],
      existing: ['src/a.ts'],
      detector: okDetector()
    });

    const result = await runJ03Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.artifactPath).toBe('src/gone.ts');
    expect(result.diff?.after).toBe('baseline sourceFiles present (2)');
  });
});

describe('behavior — malformed detector output and missing pieces', () => {
  it('when the detector prints no summary or scan line, should report unparseable counts and no scan', async () => {
    // given: a detector that prints neither the summary line nor the file count
    // when: the J03 contract runs
    // then: the scan and counts probes fail while unparseable counts skip the drift check
    const { ctx } = makeProject({
      sourceFiles: ['src/a.ts', 'src/b.ts'],
      existing: ['src/a.ts', 'src/b.ts'],
      detector: "console.log('nothing useful here');"
    });

    const result = await runJ03Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toContain('the AST guard scanned files (none)');
    expect(result.diff?.after).toContain('the AST guard reported per-rule counts (unparseable)');
    expect(result.diff?.after).not.toContain('no silent-catch rule count grew');
    expect(result.diff?.after).not.toContain('every ratcheted rule was reported');
  });

  it('when the summary has malformed pairs and scanned zero files, should skip bad pairs and fail the scan probe', async () => {
    // given: a summary with one unparseable pair and a zero file count
    // when: the J03 contract runs
    // then: valid pairs parse and only the scanned-files probe fails
    const { ctx } = makeProject({
      sourceFiles: ['src/a.ts', 'src/b.ts'],
      existing: ['src/a.ts', 'src/b.ts'],
      detector: okDetector('catch-return-null=1, bogus pair, empty-catch=2', '0')
    });

    const result = await runJ03Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toBe('the AST guard scanned files (0)');
  });

  it('when the summary omits a ratcheted rule, should report the missing rule name', async () => {
    // given: a detector summary that only reports catch-return-null
    // when: the J03 contract runs
    // then: the missing-rules probe names empty-catch and fails
    const { ctx } = makeProject({
      sourceFiles: ['src/a.ts', 'src/b.ts'],
      existing: ['src/a.ts', 'src/b.ts'],
      detector: okDetector('catch-return-null=5', '3')
    });

    const result = await runJ03Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toBe('every ratcheted rule was reported (missing: empty-catch)');
  });

  it('when the detector is absent, should fail and fall back to the canonical artifact path', async () => {
    // given: a project with only one source file and no detector script
    // when: the J03 contract runs
    // then: it fails, names the detector probe, and uses the fallback artifact
    const { ctx } = makeProject({
      sourceFiles: ['src/only.ts'],
      existing: ['src/only.ts'],
      detector: null
    });

    const result = await runJ03Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.artifactPath).toBe(FALLBACK_ARTIFACT);
    expect(result.diff?.after).toContain('the repository AST guard is present');
    expect(result.diff?.after).toContain('the AST guard scanned files (none)');
  });

  it('when the detector path is a directory, should treat its empty output as unparseable', async () => {
    // given: a directory standing in for the detector script path
    // when: the J03 contract runs
    // then: detector presence passes but stdout parsing fails
    const { ctx } = makeProject({
      sourceFiles: ['src/a.ts', 'src/b.ts'],
      existing: ['src/a.ts', 'src/b.ts'],
      detectorAsDirectory: true
    });

    const result = await runJ03Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toContain('the AST guard reported per-rule counts (unparseable)');
    expect(result.diff?.after).not.toContain('the repository AST guard is present');
  });

  it('when sourceFiles is empty, should pass using the fallback artifact path', async () => {
    // given: a baseline row with an empty sourceFiles list and a good detector
    // when: the J03 contract runs
    // then: it passes and falls back to the canonical final-review path
    const { ctx } = makeProject({ sourceFiles: [], detector: okDetector() });

    const result = await runJ03Contract(ctx);

    expect(result.status).toBe('pass');
    expect(result.artifactPath).toBe(FALLBACK_ARTIFACT);
  });

  it('when the baseline file is missing, should reject with a readable baseline error', async () => {
    // given: a temp project with no capability baseline on disk
    // when: the J03 contract runs
    // then: it rejects naming the unreadable baseline path and code
    const { root, ctx } = makeProject({ sourceFiles: [], detector: okDetector() });
    rmSync(join(root, 'openspec'), { recursive: true, force: true });

    await expect(runJ03Contract(ctx)).rejects.toThrow('baseline unreadable');
  });
});

describe('render — guard result envelope shapes', () => {
  it('when the contract passes, should expose only the four pass keys', async () => {
    // given: a passing temp project
    // when: the J03 contract returns
    // then: the result carries journeyId, contract, status and artifactPath only
    const { ctx } = makeProject({
      sourceFiles: ['src/a.ts', 'src/b.ts'],
      existing: ['src/a.ts', 'src/b.ts'],
      detector: okDetector()
    });

    const result = await runJ03Contract(ctx);

    expect(Object.keys(result).sort()).toEqual(['artifactPath', 'contract', 'journeyId', 'status']);
  });

  it('when the contract fails, should include a three-field diff object', async () => {
    // given: a project whose detector is missing
    // when: the J03 contract returns a failure
    // then: diff contains before, after and reason strings
    const { ctx } = makeProject({
      sourceFiles: ['src/a.ts', 'src/b.ts'],
      existing: ['src/a.ts', 'src/b.ts'],
      detector: null
    });

    const result = await runJ03Contract(ctx);

    expect(Object.keys(result.diff ?? {}).sort()).toEqual(['after', 'before', 'reason']);
    expect(typeof result.diff?.before).toBe('string');
    expect(typeof result.diff?.after).toBe('string');
    expect(typeof result.diff?.reason).toBe('string');
  });
});

describe('a11y — failure explanation text', () => {
  it('when the contract fails, should name the ceiling invariant and remediation reason', async () => {
    // given: a project whose detector reports a grown count
    // when: the J03 contract fails
    // then: the diff states the ceiling before-state and the invariant-broken reason
    const { ctx } = makeProject({
      sourceFiles: ['src/a.ts', 'src/b.ts'],
      existing: ['src/a.ts', 'src/b.ts'],
      detector: okDetector('catch-return-null=99, empty-catch=0')
    });

    const result = await runJ03Contract(ctx);

    expect(result.diff?.before).toBe(
      `silent-catch violation counts stay at or below ${CEILING_TEXT}`
    );
    expect(result.diff?.reason).toBe(
      'J03 invariant broken: a silent-catch or fake-green pattern was reintroduced under src/**'
    );
  });
});
