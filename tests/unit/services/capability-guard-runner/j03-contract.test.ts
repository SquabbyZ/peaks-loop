// tests/unit/services/capability-guard-runner/j03-contract.test.ts
//
// Unit coverage for the J03 silent-catch ratchet contract: real detector
// scripts in a temp project emitting the `--json` envelope, fail-closed
// handling of malformed envelopes, missing detector and missing baseline
// files, plus result/diff shapes and failure text.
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

/**
 * A detector stub that emits the `--json` envelope. It exits 3 without output
 * when `--json` is not passed, so every arm also pins that J03 asks for the
 * machine-readable envelope rather than parsing the human-text report.
 */
function jsonDetector(envelope: Record<string, unknown>, exitCode = 0): string {
  const payload = JSON.stringify(JSON.stringify(envelope));
  const lines = [
    "import { writeSync } from 'node:fs';",
    "if (!process.argv.includes('--json')) process.exit(3);",
    `writeSync(1, ${payload});`
  ];
  if (exitCode !== 0) lines.push(`process.exit(${String(exitCode)});`);
  return lines.join('\n');
}

const CLEAN_ENVELOPE: Record<string, unknown> = {
  ok: true,
  scannedFiles: 767,
  violationCount: 0,
  byRule: {},
  violations: []
};

const HUMAN_TEXT_CLEAN = [
  "import { writeSync } from 'node:fs';",
  "writeSync(1, '[silent-warning-detector] scanned 767 files\\n');",
  "writeSync(1, '[silent-warning-detector] OK — no silent-warning anti-patterns detected\\n');"
].join('\n');

const CEILING_TEXT = JSON.stringify({ 'catch-return-null': 0, 'empty-catch': 0 });
const FALLBACK_ARTIFACT = 'src/services/final-review/final-review-service.ts';

describe('integration — real detector scripts in a temp project', () => {
  it('when the envelope reports an empty byRule, should pass and name the second source file', async () => {
    // given: a project whose detector emits a clean `--json` envelope
    // when: the J03 contract runs
    // then: it passes and selects sourceFiles[1] as the artifact
    const { ctx } = makeProject({
      sourceFiles: ['src/a.ts', 'src/b.ts'],
      existing: ['src/a.ts', 'src/b.ts'],
      detector: jsonDetector(CLEAN_ENVELOPE)
    });

    const result = await runJ03Contract(ctx);

    expect(result).toEqual({
      journeyId: 'J03',
      contract: 'hook-assertion',
      status: 'pass',
      artifactPath: 'src/b.ts'
    });
  });

  it('when the envelope reports rule counts above zero, should fail with each overflow pair', async () => {
    // given: a clean baseline project and a detector reporting both rules above 0
    // when: the J03 contract runs
    // then: it fails and names both "count > 0" pairs in the diff detail
    const { ctx } = makeProject({
      sourceFiles: ['src/a.ts', 'src/b.ts'],
      existing: ['src/a.ts', 'src/b.ts'],
      detector: jsonDetector({
        ok: false,
        scannedFiles: 767,
        violationCount: 3,
        byRule: { 'catch-return-null': 1, 'empty-catch': 2 },
        violations: []
      })
    });

    const result = await runJ03Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.artifactPath).toBe('src/b.ts');
    expect(result.diff?.after).toContain('catch-return-null: 1 > 0');
    expect(result.diff?.after).toContain('empty-catch: 2 > 0');
  });

  it('when the detector exits 1 but still prints the envelope, should read stdout and fail on the count', async () => {
    // given: a detector that reports one violation and exits 1 after writing stdout
    // when: the J03 contract runs
    // then: the envelope is still parsed and the refused swallow fails the contract
    const { ctx } = makeProject({
      sourceFiles: ['src/a.ts', 'src/b.ts'],
      existing: ['src/a.ts', 'src/b.ts'],
      detector: jsonDetector(
        {
          ok: false,
          scannedFiles: 767,
          violationCount: 1,
          byRule: { 'catch-return-null': 1 },
          violations: []
        },
        1
      )
    });

    const result = await runJ03Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toBe(
      'no silent-catch rule count grew past its ceiling (catch-return-null: 1 > 0)'
    );
  });

  it('when a baseline source file is missing, should fail and keep the baseline artifact path', async () => {
    // given: a baseline row naming a file that does not exist on disk
    // when: the J03 contract runs
    // then: the missing-source probe fails while the detector probes pass
    const { ctx } = makeProject({
      sourceFiles: ['src/a.ts', 'src/gone.ts'],
      existing: ['src/a.ts'],
      detector: jsonDetector(CLEAN_ENVELOPE)
    });

    const result = await runJ03Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.artifactPath).toBe('src/gone.ts');
    expect(result.diff?.after).toBe('baseline sourceFiles present (2)');
  });

  it('when a ratcheted rule is absent from byRule, should count it as zero and pass', async () => {
    // given: an envelope that names only catch-return-null (empty-catch omitted)
    // when: the J03 contract runs
    // then: the omitted rule reads as 0, mirroring the push gate's `byRule[rule] ?? 0`
    const { ctx } = makeProject({
      sourceFiles: ['src/a.ts', 'src/b.ts'],
      existing: ['src/a.ts', 'src/b.ts'],
      detector: jsonDetector({ ok: true, scannedFiles: 5, byRule: { 'catch-return-null': 0 } })
    });

    const result = await runJ03Contract(ctx);

    expect(result.status).toBe('pass');
    expect(result.artifactPath).toBe('src/b.ts');
  });
});

describe('behavior — malformed envelopes and missing pieces', () => {
  it('when the detector prints human text instead of JSON, should fail every envelope probe', async () => {
    // given: a detector that prints the clean human-text report with no summary line
    // when: the J03 contract runs
    // then: parse, scan, counts and drift probes all fail instead of reading zero
    const { ctx } = makeProject({
      sourceFiles: ['src/a.ts', 'src/b.ts'],
      existing: ['src/a.ts', 'src/b.ts'],
      detector: HUMAN_TEXT_CLEAN
    });

    const result = await runJ03Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toContain(
      'the AST guard emitted a parseable JSON report (unparseable)'
    );
    expect(result.diff?.after).toContain('the AST guard scanned files (none)');
    expect(result.diff?.after).toContain(
      'the AST guard reported per-rule counts (byRule not an object)'
    );
    expect(result.diff?.after).toContain(
      'no silent-catch rule count grew past its ceiling (unscored (byRule not an object))'
    );
  });

  it('when scannedFiles is zero, should fail only the scan probe and name the zero', async () => {
    // given: a clean envelope whose scannedFiles is 0
    // when: the J03 contract runs
    // then: the scan probe fails with the measured zero
    const { ctx } = makeProject({
      sourceFiles: ['src/a.ts', 'src/b.ts'],
      existing: ['src/a.ts', 'src/b.ts'],
      detector: jsonDetector({ ok: true, scannedFiles: 0, byRule: {} })
    });

    const result = await runJ03Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toBe('the AST guard scanned files (0)');
  });

  it('when scannedFiles is a string, should fail the scan probe as no count', async () => {
    // given: an envelope whose scannedFiles is the string "2387"
    // when: the J03 contract runs
    // then: the non-integer count fails the scan probe instead of passing through
    const { ctx } = makeProject({
      sourceFiles: ['src/a.ts', 'src/b.ts'],
      existing: ['src/a.ts', 'src/b.ts'],
      detector: jsonDetector({ ok: true, scannedFiles: '2387', byRule: {} })
    });

    const result = await runJ03Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toBe('the AST guard scanned files (none)');
  });

  it('when byRule is missing, should fail the counts and drift probes', async () => {
    // given: an envelope with a valid scannedFiles but no byRule field
    // when: the J03 contract runs
    // then: counts are not trusted and the drift probe reports them unscored
    const { ctx } = makeProject({
      sourceFiles: ['src/a.ts', 'src/b.ts'],
      existing: ['src/a.ts', 'src/b.ts'],
      detector: jsonDetector({ ok: true, scannedFiles: 767 })
    });

    const result = await runJ03Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toBe(
      'the AST guard reported per-rule counts (byRule not an object); ' +
        'no silent-catch rule count grew past its ceiling (unscored (byRule not an object))'
    );
  });

  it('when byRule is an array, should treat it as a non-object and fail', async () => {
    // given: an envelope whose byRule is an array rather than a rule map
    // when: the J03 contract runs
    // then: the array is refused instead of reading as an empty rule map
    const { ctx } = makeProject({
      sourceFiles: ['src/a.ts', 'src/b.ts'],
      existing: ['src/a.ts', 'src/b.ts'],
      detector: jsonDetector({ ok: true, scannedFiles: 767, byRule: [] })
    });

    const result = await runJ03Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toContain(
      'the AST guard reported per-rule counts (byRule not an object)'
    );
  });

  it('when a per-rule count is not an integer, should name the malformed rule', async () => {
    // given: an envelope whose catch-return-null value is the string "x"
    // when: the J03 contract runs
    // then: the malformed rule is named and the drift probe stays unscored
    const { ctx } = makeProject({
      sourceFiles: ['src/a.ts', 'src/b.ts'],
      existing: ['src/a.ts', 'src/b.ts'],
      detector: jsonDetector({
        ok: true,
        scannedFiles: 767,
        byRule: { 'catch-return-null': 'x' }
      })
    });

    const result = await runJ03Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toBe(
      'the AST guard reported per-rule counts (malformed: catch-return-null); ' +
        'no silent-catch rule count grew past its ceiling (unscored (malformed: catch-return-null))'
    );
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
    expect(result.diff?.after).toContain(
      'the AST guard emitted a parseable JSON report (unparseable)'
    );
    expect(result.diff?.after).not.toContain('the repository AST guard is present');
  });

  it('when sourceFiles is empty, should pass using the fallback artifact path', async () => {
    // given: a baseline row with an empty sourceFiles list and a clean envelope
    // when: the J03 contract runs
    // then: it passes and falls back to the canonical final-review path
    const { ctx } = makeProject({ sourceFiles: [], detector: jsonDetector(CLEAN_ENVELOPE) });

    const result = await runJ03Contract(ctx);

    expect(result.status).toBe('pass');
    expect(result.artifactPath).toBe(FALLBACK_ARTIFACT);
  });

  it('when the baseline file is missing, should reject with a readable baseline error', async () => {
    // given: a temp project with no capability baseline on disk
    // when: the J03 contract runs
    // then: it rejects naming the unreadable baseline path and code
    const { root, ctx } = makeProject({ sourceFiles: [], detector: jsonDetector(CLEAN_ENVELOPE) });
    rmSync(join(root, 'openspec'), { recursive: true, force: true });

    await expect(runJ03Contract(ctx)).rejects.toThrow('baseline unreadable');
  });
});

describe('render — guard result envelope shapes', () => {
  it('when the contract passes, should expose only the four pass keys', async () => {
    // given: a passing temp project with a clean envelope
    // when: the J03 contract returns
    // then: the result carries journeyId, contract, status and artifactPath only
    const { ctx } = makeProject({
      sourceFiles: ['src/a.ts', 'src/b.ts'],
      existing: ['src/a.ts', 'src/b.ts'],
      detector: jsonDetector(CLEAN_ENVELOPE)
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
  it('when the contract fails, should name the zero ceiling invariant and remediation reason', async () => {
    // given: a project whose detector reports one reintroduced swallow
    // when: the J03 contract fails
    // then: the diff states the zero-ceiling before-state and the invariant-broken reason
    const { ctx } = makeProject({
      sourceFiles: ['src/a.ts', 'src/b.ts'],
      existing: ['src/a.ts', 'src/b.ts'],
      detector: jsonDetector({
        ok: false,
        scannedFiles: 767,
        violationCount: 1,
        byRule: { 'catch-return-null': 1 },
        violations: []
      })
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
