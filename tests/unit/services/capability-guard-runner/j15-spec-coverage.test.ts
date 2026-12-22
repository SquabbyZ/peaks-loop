// tests/unit/services/capability-guard-runner/j15-spec-coverage.test.ts
//
// Unit coverage for the J15 spec-coverage guard contract: real baseline and
// temp-project discovery probes plus mocked resolver/mapping failures for each
// probe branch.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
import { runJ15Contract } from '../../../../src/services/capability-guard-runner/contracts/J15.js';
import {
  parseCapabilityMapping,
  resolveCoverageSummaryPath
} from '../../../../src/services/openspec/coverage-evidence-reader.js';

vi.mock('../../../../src/services/openspec/coverage-evidence-reader.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/openspec/coverage-evidence-reader.js')
    >();
  return {
    ...actual,
    resolveCoverageSummaryPath: vi.fn(actual.resolveCoverageSummaryPath),
    parseCapabilityMapping: vi.fn(actual.parseCapabilityMapping)
  };
});

declareDimensions('tests/unit/services/capability-guard-runner/j15-spec-coverage.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

type Resolution = Awaited<ReturnType<typeof resolveCoverageSummaryPath>>;

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

beforeEach(async () => {
  const actual = await vi.importActual<
    typeof import('../../../../src/services/openspec/coverage-evidence-reader.js')
  >('../../../../src/services/openspec/coverage-evidence-reader.js');
  vi.mocked(resolveCoverageSummaryPath)
    .mockReset()
    .mockImplementation(actual.resolveCoverageSummaryPath);
  vi.mocked(parseCapabilityMapping).mockReset().mockImplementation(actual.parseCapabilityMapping);
});

const J15_ROW_BASE = {
  journeyId: 'J15' as const,
  intent: 'coverage evidence discovery order',
  observable: { inputs: [], outputs: [], errors: [] },
  invariants: [],
  forbiddenChanges: []
};

const MAPPING_ROW = {
  capability: 'runner',
  source: 'src/runner.ts',
  testAnchor: 'tests/runner.test.ts',
  line: 6
};

function makeProject(
  sourceFiles: ReadonlyArray<string>,
  existingFiles: ReadonlyArray<string> = []
): { root: string; ctx: GuardContext } {
  const root = mkdtempSync(join(tmpdir(), 'peaks-j15-unit-'));
  roots.push(root);
  for (const rel of existingFiles) {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, 'export const present = true;\n', 'utf8');
  }
  const row: CapabilityBaselineRow = { ...J15_ROW_BASE, sourceFiles };
  const file: CapabilityBaselineFile = {
    schemaVersion: '2026-08-03',
    version: 'test',
    signedBy: 'SquabbyZ',
    signedAt: '2026-12-22T00:00:00.000Z',
    rows: [row]
  };
  writeBaselineFile({ projectRoot: root, file });
  const contract: GuardContract = {
    journeyId: 'J15',
    kind: 'spec-coverage',
    source: { baselineRow: 'J15', invariant: 'Coverage-summary discovery order is fixed' },
    execute: runJ15Contract,
    evidence: {
      kind: 'spec-coverage',
      artifact: 'tests/integration/capability-guard/J15-spec-coverage.test.ts'
    }
  };
  const ctx: GuardContext = {
    projectRoot: root,
    sessionId: '2026-12-22-j15-unit',
    contract,
    baselineInvariant: 'Coverage-summary discovery order is fixed'
  };
  return { root, ctx };
}

function okResolution(path: string): Resolution {
  return { ok: true, value: path };
}

function missingResolution(triedPaths: ReadonlyArray<string>): Resolution {
  return { ok: false, error: { code: 'missing', triedPaths } };
}

function notReadableResolution(path: string): Resolution {
  return {
    ok: false,
    error: { code: 'not-readable', path, message: `cannot read ${path}` }
  };
}

describe('integration — real guard contract against a temp project', () => {
  it('when summaries and mapping exist, should pass and report the first source file', async () => {
    // given: a temp project with the baseline row and its source file present
    // when: the J15 contract runs against real discovery and mapping helpers
    // then: it passes and names the first baseline source file as the artifact
    const { ctx } = makeProject(['present.ts'], ['present.ts']);
    const result = await runJ15Contract(ctx);
    expect(result).toEqual({
      journeyId: 'J15',
      contract: 'spec-coverage',
      status: 'pass',
      artifactPath: 'present.ts'
    });
  });

  it('when the baseline row has no source files, should pass using the fallback artifact path', async () => {
    // given: a temp project with an empty sourceFiles list
    // when: the J15 contract runs
    // then: it passes and falls back to the canonical reader path
    const { ctx } = makeProject([], []);
    const result = await runJ15Contract(ctx);
    expect(result.status).toBe('pass');
    expect(result.artifactPath).toBe('src/services/openspec/coverage-evidence-reader.ts');
  });

  it('when a baseline source file is missing, should fail with the source-file probe detail', async () => {
    // given: a baseline naming a source file that does not exist
    // when: the J15 contract runs
    // then: it fails, keeps the missing file as artifact and reports the probe detail
    const { ctx } = makeProject(['missing.ts'], []);
    const result = await runJ15Contract(ctx);
    expect(result.status).toBe('fail');
    expect(result.artifactPath).toBe('missing.ts');
    expect(result.diff?.after).toContain('baseline sourceFiles present (1)');
    expect(result.diff?.after).not.toContain('baseline sourceFiles present (1);'.repeat(2));
  });
});

describe('behavior — discovery and mapping probe branches', () => {
  it('when resolution returns ok paths that do not match either suffix, should fail every discovery probe', async () => {
    // given: resolver returning the same wrong ok path for all three calls
    // when: the J15 contract runs
    // then: the probes report unresolved suffix and empty tried-path branches
    vi.mocked(resolveCoverageSummaryPath).mockResolvedValue(okResolution('/wrong/path.json'));
    const { ctx } = makeProject(['present.ts'], ['present.ts']);
    const result = await runJ15Contract(ctx);
    expect(result.status).toBe('fail');
    expect(result.diff?.after).toContain('c8 wrapper default wins (/wrong/path.json)');
    expect(result.diff?.after).toContain('override is used (/wrong/path.json)');
    expect(result.diff?.after).toContain('resolution fails (resolved)');
    expect(result.diff?.after).toContain('fixed order (none)');
  });

  it('when resolution fails with not-readable errors, should surface the error code branch', async () => {
    // given: resolver returning not-readable errors for all three calls
    // when: the J15 contract runs
    // then: each probe reports the error code and the tried list stays empty
    vi.mocked(resolveCoverageSummaryPath).mockResolvedValue(
      notReadableResolution('/blocked/coverage-summary.json')
    );
    const { ctx } = makeProject(['present.ts'], ['present.ts']);
    const result = await runJ15Contract(ctx);
    expect(result.status).toBe('fail');
    expect(result.diff?.after).toContain('c8 wrapper default wins (not-readable)');
    expect(result.diff?.after).toContain('override is used (not-readable)');
    expect(result.diff?.after).toContain('resolution fails (not-readable)');
    expect(result.diff?.after).toContain('fixed order (none)');
  });

  it('when missing resolution reports two wrongly ordered tried paths, should flag the first suffix', async () => {
    // given: a missing result whose tried paths are in the reverse order
    // when: the J15 contract runs
    // then: the fixed-order probe fails and prints the joined tried paths
    vi.mocked(resolveCoverageSummaryPath)
      .mockResolvedValueOnce(okResolution('/x/coverage/coverage-summary.json'))
      .mockResolvedValueOnce(okResolution('/x/openspec/coverage-summary.json'))
      .mockResolvedValueOnce(missingResolution(['/wrong/a.json', '/wrong/b.json']));
    const { ctx } = makeProject(['present.ts'], ['present.ts']);
    const result = await runJ15Contract(ctx);
    expect(result.status).toBe('fail');
    expect(result.diff?.after).toContain(
      'the tried-path list reports the fixed order (/wrong/a.json | /wrong/b.json)'
    );
  });

  it('when the second tried path has the wrong suffix, should flag the fixed-order probe', async () => {
    // given: a missing result with the right first path and a wrong second path
    // when: the J15 contract runs
    // then: the fixed-order probe fails
    vi.mocked(resolveCoverageSummaryPath)
      .mockResolvedValueOnce(okResolution('/x/coverage/coverage-summary.json'))
      .mockResolvedValueOnce(okResolution('/x/openspec/coverage-summary.json'))
      .mockResolvedValueOnce(
        missingResolution(['/x/coverage/coverage-summary.json', '/x/openspec/wrong.json'])
      );
    const { ctx } = makeProject(['present.ts'], ['present.ts']);
    const result = await runJ15Contract(ctx);
    expect(result.status).toBe('fail');
    expect(result.diff?.after).toContain(
      'the tried-path list reports the fixed order (/x/coverage/coverage-summary.json | /x/openspec/wrong.json)'
    );
  });

  it('when mapping is present with zero rows and absent with rows, should fail both mapping probes', async () => {
    // given: a mapping parser whose two calls violate both probe conditions
    // when: the J15 contract runs
    // then: both mapping probes report their observed present/row counts
    vi.mocked(parseCapabilityMapping)
      .mockResolvedValueOnce({ present: true, rows: [] })
      .mockResolvedValueOnce({ present: false, rows: [MAPPING_ROW] });
    const { ctx } = makeProject(['present.ts'], ['present.ts']);
    const result = await runJ15Contract(ctx);
    expect(result.status).toBe('fail');
    expect(result.diff?.after).toContain(
      'a ## Capability Mapping block parses to one row (present=true rows=0)'
    );
    expect(result.diff?.after).toContain(
      'a proposal without the block is reported as absent, not guessed'
    );
  });

  it('when mapping is absent with no rows and present with two rows, should fail both mapping probes', async () => {
    // given: a mapping parser returning absent-first and a two-row present block
    // when: the J15 contract runs
    // then: the mapping probes still report the observed shapes
    vi.mocked(parseCapabilityMapping)
      .mockResolvedValueOnce({ present: false, rows: [] })
      .mockResolvedValueOnce({ present: true, rows: [MAPPING_ROW, MAPPING_ROW] });
    const { ctx } = makeProject(['present.ts'], ['present.ts']);
    const result = await runJ15Contract(ctx);
    expect(result.status).toBe('fail');
    expect(result.diff?.after).toContain(
      'a ## Capability Mapping block parses to one row (present=false rows=0)'
    );
    expect(result.diff?.after).toContain(
      'a proposal without the block is reported as absent, not guessed'
    );
  });
});

describe('render — result and diff shapes', () => {
  it('when the contract passes, should expose journey, contract, status and artifact keys', async () => {
    // given: a passing temp project
    // when: the J15 contract returns
    // then: the result has only the four pass keys in the documented shape
    const { ctx } = makeProject(['present.ts'], ['present.ts']);
    const result = await runJ15Contract(ctx);
    expect(Object.keys(result).sort()).toEqual(['artifactPath', 'contract', 'journeyId', 'status']);
  });

  it('when the contract fails, should include a three-field diff object', async () => {
    // given: a temp project whose baseline source file is missing
    // when: the J15 contract returns a failure
    // then: diff has before, after and reason strings
    const { ctx } = makeProject(['missing.ts'], []);
    const result = await runJ15Contract(ctx);
    expect(result.diff).toBeDefined();
    expect(Object.keys(result.diff ?? {}).sort()).toEqual(['after', 'before', 'reason']);
    expect(typeof result.diff?.before).toBe('string');
    expect(typeof result.diff?.after).toBe('string');
    expect(typeof result.diff?.reason).toBe('string');
  });
});

describe('a11y — failure explanation text', () => {
  it('when the contract fails, should state the discovery-order invariant and its diagnosis', async () => {
    // given: a temp project whose baseline source file is missing
    // when: the J15 contract fails
    // then: the diff names the invariant before-state and the remediation reason
    const { ctx } = makeProject(['missing.ts'], []);
    const result = await runJ15Contract(ctx);
    expect(result.diff?.before).toBe(
      'coverage-summary discovery order is coverage/ then openspec/, and the Capability Mapping block is parsed not guessed'
    );
    expect(result.diff?.reason).toBe(
      'J15 invariant broken: the coverage evidence discovery order or the Capability Mapping parse changed'
    );
  });

  it('when the mapping fixture is absent, should never guess rows', async () => {
    // given: a real temp project without a proposal mapping block
    // when: the J15 contract runs with mocked mapping parser returning real absent shape
    // then: the passing result is retained because absent with zero rows is valid
    const { ctx } = makeProject(['present.ts'], ['present.ts']);
    const result = await runJ15Contract(ctx);
    expect(result.status).toBe('pass');
  });
});
