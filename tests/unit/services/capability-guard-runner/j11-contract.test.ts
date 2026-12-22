// tests/unit/services/capability-guard-runner/j11-contract.test.ts
//
// Branch coverage for the J11 doctor-tree contract: check-module census,
// executable-line stripping on the legacy shim, re-export-only detection,
// missing baseline sources and proposal generation from a frozen finding.
//
// Dimensions covered: behavior, integration, a11y.
// Dimensions omitted:
//   - render: the contract returns a structured result envelope, not rendered text.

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
import { PLUGINS } from '../../../../src/services/doctor/doctor-service/plugin-registry.js';
import { runJ11Contract } from '../../../../src/services/capability-guard-runner/contracts/J11.js';
import type {
  GuardContract,
  GuardContext
} from '../../../../src/services/capability-guard-runner/types.js';

declareDimensions(
  'tests/unit/services/capability-guard-runner/j11-contract.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'the contract returns a structured result envelope, not text' }]
);

const CHECKS_DIR = ['src', 'services', 'doctor', 'doctor-service', 'checks'];
const SHIM_REL = 'src/services/doctor/doctor-service.ts';
const SOURCE_REL = 'src/services/doctor/doctor-service/index.ts';
const FALLBACK_ARTIFACT = 'src/services/doctor/doctor-service/index.ts';
const VALID_SHIM = "export * from './doctor-service/index.js';\n";

const roots: string[] = [];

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

interface ProjectOptions {
  readonly sourceFiles?: ReadonlyArray<string>;
  readonly existing?: ReadonlyArray<string>;
  readonly checkCount?: number;
  readonly withChecksDir?: boolean;
  readonly extraCheckFiles?: Readonly<Record<string, string>>;
  readonly shim?: string | null;
  readonly baselineRows?: ReadonlyArray<CapabilityBaselineRow>;
}

function rowFor(sourceFiles: ReadonlyArray<string>): CapabilityBaselineRow {
  return {
    journeyId: 'J11',
    intent: 'doctor checks are a code-driven fixed registry',
    observable: { inputs: [], outputs: [], errors: [] },
    invariants: [],
    forbiddenChanges: [],
    sourceFiles
  };
}

function makeProject(options: ProjectOptions = {}): GuardContext {
  const root = mkdtempSync(join(tmpdir(), 'peaks-j11-unit-'));
  roots.push(root);
  const sourceFiles = options.sourceFiles ?? [SOURCE_REL];
  for (const rel of options.existing ?? sourceFiles) writeFile(root, rel, 'export {};\n');
  if (options.withChecksDir !== false) {
    const count = options.checkCount ?? PLUGINS.length;
    for (let index = 0; index < count; index += 1) {
      writeFile(
        root,
        join(...CHECKS_DIR, `check-${String(index)}.ts`),
        'export const check = {};\n'
      );
    }
  }
  for (const [name, content] of Object.entries(options.extraCheckFiles ?? {})) {
    writeFile(root, join(...CHECKS_DIR, name), content);
  }
  if (options.shim !== null) {
    writeFile(root, SHIM_REL, options.shim ?? VALID_SHIM);
  }
  const baselineFile: CapabilityBaselineFile = {
    schemaVersion: '2026-08-03',
    version: 'test',
    signedBy: 'SquabbyZ',
    signedAt: '2026-12-22T00:00:00.000Z',
    rows: options.baselineRows ?? [rowFor(sourceFiles)]
  };
  writeBaselineFile({ projectRoot: root, file: baselineFile });
  const contract: GuardContract = {
    journeyId: 'J11',
    kind: 'cli-output-golden',
    source: { baselineRow: 'J11', invariant: 'doctor checks are a fixed registry' },
    execute: runJ11Contract,
    evidence: {
      kind: 'cli-output-golden',
      artifact: 'tests/integration/capability-guard/J11-doctor-cli-snapshot.test.ts'
    }
  };
  return {
    projectRoot: root,
    sessionId: '2026-12-22-j11-unit',
    contract,
    baselineInvariant: 'doctor checks are a fixed registry'
  };
}

describe('behavior — doctor tree invariants', () => {
  it('when checks match the plugin registry and the shim is re-export only, should pass', async () => {
    // given: one check module per plugin and a shim whose comments hide logic words
    // when: when checks match the plugin registry and the shim is re-export only
    // then: the result should pass
    const ctx = makeProject({
      shim: [
        '/* function notReal() { return 1; } */',
        "export { runDoctor } from './doctor-service/index.js'; // if (x) return 1",
        ''
      ].join('\n'),
      extraCheckFiles: { 'notes.md': 'not a module\n' }
    });

    const result = await runJ11Contract(ctx);

    expect(result).toEqual({
      journeyId: 'J11',
      contract: 'cli-output-golden',
      status: 'pass',
      artifactPath: SOURCE_REL
    });
  });

  it('when the baseline row has no source files, should pass with the fallback artifact', async () => {
    // given: a row with an empty sourceFiles list
    // when: when the baseline row has no source files
    // then: the result should pass with the fallback artifact
    const ctx = makeProject({ sourceFiles: [] });

    const result = await runJ11Contract(ctx);

    expect(result.status).toBe('pass');
    expect(result.artifactPath).toBe(FALLBACK_ARTIFACT);
  });

  it('when the checks directory is missing, should fail the registry census probe', async () => {
    // given: no checks directory and a valid re-export shim
    // when: when the checks directory is missing
    // then: the result should fail the registry census probe
    const ctx = makeProject({ withChecksDir: false });

    const result = await runJ11Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toContain(
      `the plugin registry enumerates every check module (${String(PLUGINS.length)} plugins / 0 checks)`
    );
  });

  it('when extra check modules exist, should fail because the registry count differs', async () => {
    // given: one check module when the registry declares more
    // when: when extra check modules exist
    // then: the result should fail because the registry count differs
    const ctx = makeProject({ checkCount: 1 });

    const result = await runJ11Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toContain(`(${String(PLUGINS.length)} plugins / 1 checks)`);
  });

  it('when the legacy shim is missing, should fail the re-export-only probe', async () => {
    // given: checks are complete but the legacy doctor-service shim is absent
    // when: when the legacy shim is missing
    // then: the result should fail the re-export-only probe
    const ctx = makeProject({ shim: null });

    const result = await runJ11Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toContain('the legacy doctor-service.ts shim holds no logic');
  });

  it('when the shim holds executable logic, should fail and name the offending lines', async () => {
    // given: a shim with a function body and a const assignment
    // when: when the shim holds executable logic
    // then: the result should fail and name the offending lines
    const ctx = makeProject({
      shim: [
        "export { runDoctor } from './doctor-service/index.js';",
        'function helper() { return 1; }',
        'const extra = 2;',
        ''
      ].join('\n')
    });

    const result = await runJ11Contract(ctx);

    expect(result.status).toBe('fail');
    const after = result.diff?.after ?? '';
    expect(after).toContain('3 executable lines');
    expect(after).toContain('with logic:');
  });

  it('when the shim has executable lines but no re-export, should fail the re-export-only probe', async () => {
    // given: a shim that imports a module without re-exporting anything
    // when: when the shim has executable lines but no re-export
    // then: the result should fail the re-export-only probe
    const ctx = makeProject({ shim: "import { runDoctor } from './doctor-service/index.js';\n" });

    const result = await runJ11Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toContain('(1 executable lines, 0 with logic)');
  });

  it('when the shim is comment-only, should treat it as zero executable lines', async () => {
    // given: a shim containing only a block comment
    // when: when the shim is comment-only
    // then: the result should treat it as zero executable lines
    const ctx = makeProject({ shim: '/* export * from "./doctor-service/index.js"; */\n' });

    const result = await runJ11Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toContain('(0 executable lines, 0 with logic)');
  });

  it('when a baseline source file is missing, should fail with the missing-source probe', async () => {
    // given: one present source file and one that does not exist
    // when: when a baseline source file is missing
    // then: the result should fail with the missing-source probe
    const ctx = makeProject({
      sourceFiles: [SOURCE_REL, 'src/services/doctor/gone.ts'],
      existing: [SOURCE_REL]
    });

    const result = await runJ11Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.artifactPath).toBe(SOURCE_REL);
    expect(result.diff?.after).toBe('baseline sourceFiles present (2)');
  });
});

describe('integration — baseline lookup refusals', () => {
  it('when the baseline file is absent, should reject naming the unreadable baseline', async () => {
    // given: a project whose openspec baseline directory was removed
    // when: when the baseline file is absent
    // then: the result should reject naming the unreadable baseline
    const ctx = makeProject();
    rmSync(join(ctx.projectRoot, 'openspec'), { recursive: true, force: true });

    await expect(runJ11Contract(ctx)).rejects.toThrow('baseline unreadable');
  });

  it('when the baseline lacks the J11 row, should reject naming the missing row', async () => {
    // given: a baseline holding only a J02 row
    // when: when the baseline lacks the J11 row
    // then: the result should reject naming the missing row
    const ctx = makeProject({
      baselineRows: [{ ...rowFor([SOURCE_REL]), journeyId: 'J02' }]
    });

    await expect(runJ11Contract(ctx)).rejects.toThrow(
      'baseline row J11 is not in the frozen baseline'
    );
  });
});

describe('a11y — failure explanation text', () => {
  it('when the contract fails, should carry the invariant and broken promise text', async () => {
    // given: a project with no checks directory
    // when: when the contract fails
    // then: the result should carry the invariant and broken promise text
    const ctx = makeProject({ withChecksDir: false, sourceFiles: [] });

    const result = await runJ11Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.artifactPath).toBe(FALLBACK_ARTIFACT);
    expect(result.diff?.before).toBe(
      'doctor checks are a code-driven fixed-registry tree and openspec changes come from real findings'
    );
    expect(result.diff?.reason).toBe(
      'J11 invariant broken: the doctor check registry or the finding-to-change conversion no longer holds'
    );
  });
});
