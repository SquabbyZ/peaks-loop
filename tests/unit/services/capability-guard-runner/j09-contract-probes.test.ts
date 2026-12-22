// tests/unit/services/capability-guard-runner/j09-contract-probes.test.ts
//
// Branch coverage for the J09 probe branches that the healthy real path never
// reaches: SOP services throwing unrecognized errors, reserved/traversal checks
// that do not match, a clean registration that throws, and a lint failure that
// still writes registry.json.
//
// Dimensions covered: behavior, render, a11y.
// Omitted: integration (the SOP service boundary is mocked; the real path is
// asserted in j09-contract.test.ts).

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

const mocks = vi.hoisted(() => ({
  initSop: vi.fn(),
  registerSop: vi.fn()
}));

vi.mock('../../../../src/services/sop/sop-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/sop/sop-service.js')>();
  return { ...actual, initSop: mocks.initSop };
});

vi.mock('../../../../src/services/sop/sop-registry-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/sop/sop-registry-service.js')>();
  return { ...actual, registerSop: mocks.registerSop };
});

import { SopRegisterError } from '../../../../src/services/sop/sop-registry-service.js';
import { runJ09Contract } from '../../../../src/services/capability-guard-runner/contracts/J09.js';

declareDimensions(
  'tests/unit/services/capability-guard-runner/j09-contract-probes.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'SOP services are mocked; real paths live in j09-contract.test.ts'
    }
  ]
);

const SOURCE_FILE = 'src/services/sop/sop-service.ts';
const FALLBACK_ARTIFACT = 'src/services/sop/sop-service.ts';
const INVARIANT = 'SOP ids are pattern-guarded and lint gates registration';
const FAIL_BEFORE = 'SOP ids are pattern-guarded and lintSop() gates registerSop()';

const roots: string[] = [];

beforeEach(() => {
  mocks.initSop.mockReset();
  mocks.registerSop.mockReset();
});

afterEach(() => {
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // Windows open-handle race; the temp dir is reapable either way.
    }
  }
});

function writeFile(root: string, rel: string, content: string): void {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
}

function registryPath(root: string): string {
  return join(root, '.peaks', 'sops', 'registry.json');
}

function writeRegistry(root: string): void {
  const path = registryPath(root);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, '{}\n', 'utf8');
}

function makeProject(sourceFiles: ReadonlyArray<string>): GuardContext {
  const root = mkdtempSync(join(tmpdir(), 'peaks-j09-probe-'));
  roots.push(root);
  for (const rel of sourceFiles) writeFile(root, rel, 'export {};\n');
  const row: CapabilityBaselineRow = {
    journeyId: 'J09',
    intent: 'SOP ids are pattern-guarded and lint gates registration',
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
    journeyId: 'J09',
    kind: 'sop-register',
    source: { baselineRow: 'J09', invariant: INVARIANT },
    execute: runJ09Contract,
    evidence: { kind: 'sop-register', artifact: 'tests/integration/capability-guard/J09.test.ts' }
  };
  return {
    projectRoot: root,
    sessionId: '2026-12-22-j09-probe',
    contract,
    baselineInvariant: INVARIANT
  };
}

describe('behavior — unrecognized SOP service failures', () => {
  it('when initSop and registerSop fail without recognizable messages, should fail every id and registration probe', async () => {
    // given: initSop rejects id guards with generic errors and registerSop rejects with a long generic error
    // when: the J09 contract runs
    // then: each failing probe is named, the register error is truncated to 140 chars, and the missing manifest falls back to a stub
    mocks.initSop.mockImplementation(async (options: { id: string }) => {
      if (options.id === 'guard-demo') return undefined as never;
      throw new Error('boom');
    });
    mocks.registerSop
      .mockRejectedValueOnce(new Error('x'.repeat(200)))
      .mockRejectedValueOnce(new Error('dirty-unrecognized'));

    const result = await runJ09Contract(makeProject([SOURCE_FILE]));

    expect(result.status).toBe('fail');
    expect(result.artifactPath).toBe(SOURCE_FILE);
    const after = result.diff?.after ?? '';
    expect(after).toContain('reserved ids are refused (refused: none)');
    expect(after).toContain("initSop refuses '../escape'");
    expect(after).toContain(
      `a clean SOP registers and writes registry.json [Error: ${'x'.repeat(140)}]`
    );
    expect(after).not.toContain('x'.repeat(141));
    expect(after).toContain('a manifest that fails lint is refused with SOP_INVALID (saw Error)');
    expect(after).not.toContain('baseline sourceFiles present');
    expect(after).not.toContain('lint failure halts registration');
    expect(mocks.initSop).toHaveBeenCalledTimes(4);
    expect(mocks.registerSop).toHaveBeenCalledTimes(2);
  });

  it('when the id guards reject with matching errors, should pass reserved and traversal checks', async () => {
    // given: initSop rejects reserved ids and traversal with recognizable messages
    // when: the J09 contract runs with a clean registration that still writes registry.json before throwing
    // then: only the registry-written-on-lint-failure probe fails
    mocks.initSop.mockImplementation(async (options: { id: string }) => {
      if (options.id === 'peaks-x' || options.id === 'peaks') {
        throw new Error('reserved built-in namespace');
      }
      if (options.id === '../escape') throw new Error('invalid sop id');
      return undefined as never;
    });
    mocks.registerSop
      .mockImplementationOnce(async (options: { projectRoot: string }) => {
        writeRegistry(options.projectRoot);
        return { applied: true } as never;
      })
      .mockImplementationOnce(async (options: { projectRoot: string }) => {
        writeRegistry(options.projectRoot);
        throw new SopRegisterError('SOP_INVALID', 'lint failed');
      });

    const result = await runJ09Contract(makeProject([SOURCE_FILE]));

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toBe(
      'lint failure halts registration before registry.json is written'
    );
    expect(result.diff?.reason).toBe(
      'J09 invariant broken: the SOP id guard or the lint-before-register ordering no longer holds'
    );
    expect(mocks.registerSop).toHaveBeenCalledTimes(2);
  });

  it('when the dirty registration throws a different SopRegisterError code, should report that code and fall back for the artifact', async () => {
    // given: a clean registration writes registry.json, then a SOP_CONFLICT error is thrown without rewriting it
    // when: the J09 contract runs with an empty sourceFiles baseline row
    // then: the dirty probe names SOP_CONFLICT and the fallback artifact path is returned
    mocks.initSop.mockImplementation(async (options: { id: string }) => {
      if (options.id === 'peaks-x' || options.id === 'peaks') throw new Error('reserved');
      if (options.id === '../escape') throw new Error('invalid sop id');
      return undefined as never;
    });
    mocks.registerSop
      .mockImplementationOnce(async (options: { projectRoot: string }) => {
        writeRegistry(options.projectRoot);
        return { applied: true } as never;
      })
      .mockImplementationOnce(async () => {
        throw new SopRegisterError('SOP_CONFLICT', 'conflict');
      });

    const result = await runJ09Contract(makeProject([]));

    expect(result.status).toBe('fail');
    expect(result.artifactPath).toBe(FALLBACK_ARTIFACT);
    expect(result.diff?.after).toBe(
      'a manifest that fails lint is refused with SOP_INVALID (saw SOP_CONFLICT)'
    );
    expect(result.diff?.before).toBe(FAIL_BEFORE);
  });
});
