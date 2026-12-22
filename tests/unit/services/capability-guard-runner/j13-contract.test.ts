// tests/unit/services/capability-guard-runner/j13-contract.test.ts
//
// Behaviour coverage for the J13 content-pipeline contract: baseline lookup
// failures, missing source files, missing SKILL.md, missing stage anchors or
// tone gate, recursive skill-file walking and forbidden peaks-code imports.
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
import { runJ13Contract } from '../../../../src/services/capability-guard-runner/contracts/J13.js';
import type {
  GuardContract,
  GuardContext
} from '../../../../src/services/capability-guard-runner/types.js';

declareDimensions('tests/unit/services/capability-guard-runner/j13-contract.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const FALLBACK_ARTIFACT = 'skills/peaks-content/SKILL.md';
const SKILL_REL = 'skills/peaks-content/SKILL.md';

const VALID_SKILL = [
  '# peaks-content',
  '',
  '- draft: bee-content-draft',
  '- edit: bee-content-edit',
  '- publish: bee-content-publish',
  '- archive: bee-content-archive',
  '',
  'Tone gate runs between draft and edit.'
].join('\n');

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

function rowFor(sourceFiles: ReadonlyArray<string>): CapabilityBaselineRow {
  return {
    journeyId: 'J13',
    intent: 'content skill reuses loop-engineering primitives',
    observable: { inputs: [], outputs: [], errors: [] },
    invariants: [],
    forbiddenChanges: [],
    sourceFiles
  };
}

interface ProjectOptions {
  readonly sourceFiles?: ReadonlyArray<string>;
  readonly existing?: ReadonlyArray<string>;
  readonly skillBody?: string | null;
  readonly extraFiles?: Readonly<Record<string, string>>;
  readonly baselineRows?: ReadonlyArray<CapabilityBaselineRow>;
}

function makeProject(options: ProjectOptions = {}): GuardContext {
  const root = mkdtempSync(join(tmpdir(), 'peaks-j13-unit-'));
  roots.push(root);
  const sourceFiles = options.sourceFiles ?? [SKILL_REL];
  for (const rel of options.existing ?? sourceFiles) writeFile(root, rel, 'export {};\n');
  if (options.skillBody !== null) {
    writeFile(root, SKILL_REL, options.skillBody ?? VALID_SKILL);
  }
  for (const [rel, content] of Object.entries(options.extraFiles ?? {})) {
    writeFile(root, rel, content);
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
    journeyId: 'J13',
    kind: 'workflow-trace',
    source: { baselineRow: 'J13', invariant: 'content skill imports no peaks-code internals' },
    execute: runJ13Contract,
    evidence: { kind: 'workflow-trace', artifact: 'tests/integration/capability-guard/J13.test.ts' }
  };
  return {
    projectRoot: root,
    sessionId: '2026-12-22-j13-unit',
    contract,
    baselineInvariant: 'content skill imports no peaks-code internals'
  };
}

describe('integration — real skill directory walk', () => {
  it('when the skill and nested files are valid, should pass and walk nested directories', async () => {
    // given: a complete skill directory with a nested reference importing only local code
    // when: the J13 contract runs
    // then: every probe passes and sourceFiles[0] is the artifact
    const ctx = makeProject({
      sourceFiles: [SKILL_REL, 'src/other.ts'],
      extraFiles: {
        'skills/peaks-content/references/guide.md': "import { helper } from './helper.js';\n"
      }
    });

    const result = await runJ13Contract(ctx);

    expect(result).toEqual({
      journeyId: 'J13',
      contract: 'workflow-trace',
      status: 'pass',
      artifactPath: SKILL_REL
    });
  });

  it('when the baseline row has no sourceFiles, should pass with the fallback artifact', async () => {
    // given: a baseline row with an empty sourceFiles list
    // when: the J13 contract runs
    // then: the contract passes and falls back to the canonical SKILL.md path
    const ctx = makeProject({ sourceFiles: [] });

    const result = await runJ13Contract(ctx);

    expect(result.status).toBe('pass');
    expect(result.artifactPath).toBe(FALLBACK_ARTIFACT);
  });

  it('when the skill directory is absent, should fail all content probes', async () => {
    // given: a project with baseline files but no skills/peaks-content directory
    // when: the J13 contract runs
    // then: the failure lists unreadable skill, missing stages, missing tone gate and empty dir
    const ctx = makeProject({
      sourceFiles: ['src/present.ts'],
      existing: ['src/present.ts'],
      skillBody: null
    });
    rmSync(join(ctx.projectRoot, 'skills'), { recursive: true, force: true });

    const result = await runJ13Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.artifactPath).toBe('src/present.ts');
    expect(result.diff?.after).toContain('the peaks-content skill file is readable');
    expect(result.diff?.after).toContain('missing: draft,edit,publish,archive');
    expect(result.diff?.after).toContain('the tone gate is still declared between draft and edit');
    expect(result.diff?.after).toContain('the skill directory is non-empty (0 files)');
  });

  it('when a baseline source file is missing, should fail with the missing-source probe', async () => {
    // given: a baseline row naming one present and one missing source file
    // when: the J13 contract runs
    // then: the missing-source probe fails while the content probes pass
    const ctx = makeProject({
      sourceFiles: ['src/a.ts', 'src/gone.ts'],
      existing: ['src/a.ts']
    });

    const result = await runJ13Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.artifactPath).toBe('src/a.ts');
    expect(result.diff?.after).toBe('baseline sourceFiles present (2)');
  });
});

describe('behavior — stage anchors, tone gate and forbidden imports', () => {
  it('when stages are missing from the skill body, should name the missing stages', async () => {
    // given: a skill body anchoring only draft and publish
    // when: the J13 contract runs
    // then: the failure reports edit and archive as missing
    const ctx = makeProject({
      skillBody: '# peaks-content\n- bee-content-draft\n- bee-content-publish\nTone gate\n'
    });

    const result = await runJ13Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toContain('missing: edit,archive');
    expect(result.diff?.after).not.toContain('skill file is readable');
  });

  it('when the tone gate is lowercase, should fail the tone-gate probe', async () => {
    // given: a skill body with all four stages but a lowercase tone gate phrase
    // when: the J13 contract runs
    // then: only the tone-gate probe fails
    const ctx = makeProject({
      skillBody: VALID_SKILL.replace('Tone gate', 'tone gate')
    });

    const result = await runJ13Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toBe('the tone gate is still declared between draft and edit');
  });

  it('when skill files import peaks-code internals, should name every offending file', async () => {
    // given: nested and top-level skill files with four forbidden import spellings
    // when: the J13 contract runs
    // then: each offending specifier is listed and the boundary probe fails
    const ctx = makeProject({
      skillBody: [
        VALID_SKILL,
        "import { tool } from 'peaks-code';",
        "import { other } from '../../peaks-code/foo.js';",
        "const svc = require('./src/services/foo.js');",
        "import cli from './src/cli/bar.js';",
        "import safe from './safe.js';",
        'const plain = 1;'
      ].join('\n'),
      extraFiles: {
        'skills/peaks-content/references/guide.md': "import x from 'peaks-code/x.js';\n"
      }
    });

    const result = await runJ13Contract(ctx);

    expect(result.status).toBe('fail');
    const after = result.diff?.after ?? '';
    expect(after).toContain('no skill file imports peaks-code internals');
    expect(after).toContain('→ peaks-code');
    expect(after).toContain('../../peaks-code/foo.js');
    expect(after).toContain('./src/services/foo.js');
    expect(after).toContain('./src/cli/bar.js');
    expect(after).toContain('references/guide.md → peaks-code/x.js');
    expect(after).not.toContain('./safe.js');
    expect(after).not.toContain('plain');
  });
});

describe('behavior — baseline lookup failures', () => {
  it('when the baseline file is absent, should reject naming the unreadable baseline', async () => {
    // given: a project with the openspec baseline directory removed
    // when: the J13 contract runs
    // then: it rejects with the baseline unreadable message
    const ctx = makeProject();
    rmSync(join(ctx.projectRoot, 'openspec'), { recursive: true, force: true });

    await expect(runJ13Contract(ctx)).rejects.toThrow('baseline unreadable');
  });

  it('when the baseline has no J13 row, should reject naming the missing row', async () => {
    // given: a baseline file holding only a J02 row
    // when: the J13 contract runs
    // then: it rejects with the missing-row message
    const ctx = makeProject({
      baselineRows: [
        {
          ...rowFor([SKILL_REL]),
          journeyId: 'J02'
        }
      ]
    });

    await expect(runJ13Contract(ctx)).rejects.toThrow(
      'baseline row J13 is not in the frozen baseline'
    );
  });
});

describe('render — guard result envelope shapes', () => {
  it('when the contract passes, should expose only the four pass keys', async () => {
    // given: a valid skill project
    // when: the J13 contract returns
    // then: the result carries only journeyId, contract, status and artifactPath
    const ctx = makeProject();

    const result = await runJ13Contract(ctx);

    expect(Object.keys(result).sort()).toEqual(['artifactPath', 'contract', 'journeyId', 'status']);
    expect(result.journeyId).toBe('J13');
    expect(result.contract).toBe('workflow-trace');
  });

  it('when the contract fails, should include a three-field diff', async () => {
    // given: a skill body missing every stage
    // when: the J13 contract returns a failure
    // then: diff carries before, after and reason strings
    const ctx = makeProject({ skillBody: 'Tone gate\n' });

    const result = await runJ13Contract(ctx);

    expect(result.status).toBe('fail');
    expect(Object.keys(result.diff ?? {}).sort()).toEqual(['after', 'before', 'reason']);
    expect(typeof result.diff?.before).toBe('string');
    expect(typeof result.diff?.reason).toBe('string');
  });
});

describe('a11y — failure explanation text', () => {
  it('when the contract fails, should name the content invariant and broken promise', async () => {
    // given: a skill body with no stage anchors or tone gate
    // when: the J13 contract fails
    // then: the diff carries the human-readable invariant and reason
    const ctx = makeProject({ skillBody: 'only prose\n' });

    const result = await runJ13Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.before).toBe(
      'peaks-content declares its four stages and imports no peaks-code internals'
    );
    expect(result.diff?.reason).toBe(
      'J13 invariant broken: the content pipeline stages or the peaks-code boundary changed'
    );
  });
});
