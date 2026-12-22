// tests/unit/services/capability-guard-runner/j14-contract.test.ts
//
// Behaviour coverage for the J14 RL-3 AI-modified declaration contract:
// baseline lookup failures, missing source files, missing SKILL.md, missing
// heading, partial marker/trailer/target lists, the pass path with a
// non-default artifact, and the human-readable failure envelope.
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
import { runJ14Contract } from '../../../../src/services/capability-guard-runner/contracts/J14.js';
import type {
  GuardContract,
  GuardContext
} from '../../../../src/services/capability-guard-runner/types.js';

declareDimensions('tests/unit/services/capability-guard-runner/j14-contract.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SKILL_REL = 'skills/peaks-issue-fix-orchestrator/SKILL.md';
const FALLBACK_ARTIFACT = 'skills/peaks-issue-fix-orchestrator/SKILL.md';

const VALID_SKILL = [
  '# peaks-issue-fix-orchestrator',
  '',
  '### RL-3 — AI-modified declaration',
  '',
  'AI-modified: yes',
  'Repository:',
  'Modifying tool: peaks-loop / peaks-issue-fix-orchestrator',
  "grep -E 'Repository:|AI-modified:'",
  'Forbidden trailers:',
  'Co-Authored-By: Claude',
  'Co-Authored-By: Anthropic',
  '',
  'Banned targets:',
  'tools/mcp_oauth.py',
  'agent/auth/*',
  'agent/conversation_loop.py',
  'agent/tool_guardrails.py',
  '*/prompt_cache*',
  '*/token_cache*'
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
    journeyId: 'J14',
    intent: 'every fix carries the AI-modified declaration and banned-target list',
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
  readonly baselineRows?: ReadonlyArray<CapabilityBaselineRow>;
}

function makeProject(options: ProjectOptions = {}): GuardContext {
  const root = mkdtempSync(join(tmpdir(), 'peaks-j14-unit-'));
  roots.push(root);
  const sourceFiles = options.sourceFiles ?? [SKILL_REL];
  for (const rel of options.existing ?? sourceFiles) writeFile(root, rel, 'export {};\n');
  if (options.skillBody !== null) {
    writeFile(root, SKILL_REL, options.skillBody ?? VALID_SKILL);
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
    journeyId: 'J14',
    kind: 'workflow-trace',
    source: {
      baselineRow: 'J14',
      invariant: 'every fix carries the RL-3 AI-modified declaration'
    },
    execute: runJ14Contract,
    evidence: {
      kind: 'workflow-trace',
      artifact: 'tests/integration/capability-guard/J14.test.ts'
    }
  };
  return {
    projectRoot: root,
    sessionId: '2026-12-22-j14-unit',
    contract,
    baselineInvariant: 'every fix carries the RL-3 AI-modified declaration'
  };
}

describe('integration — project files on disk', () => {
  it('when the skill carries every RL-3 marker, should pass with the first source file', async () => {
    // given: a complete skill body and a two-file baseline row
    // when: the J14 contract runs
    // then: every probe passes and sourceFiles[0] is reported as the artifact
    const ctx = makeProject({ sourceFiles: [SKILL_REL, 'src/other.ts'] });

    const result = await runJ14Contract(ctx);

    expect(result).toEqual({
      journeyId: 'J14',
      contract: 'workflow-trace',
      status: 'pass',
      artifactPath: SKILL_REL
    });
  });

  it('when the baseline row lists no source files, should pass with the fallback artifact', async () => {
    // given: a baseline row with an empty sourceFiles list
    // when: the J14 contract runs
    // then: the baseline probe trivially passes and the fallback skill path is reported
    const ctx = makeProject({ sourceFiles: [] });

    const result = await runJ14Contract(ctx);

    expect(result.status).toBe('pass');
    expect(result.artifactPath).toBe(FALLBACK_ARTIFACT);
  });

  it('when the baseline source file is missing, should fail the source-files probe', async () => {
    // given: a row naming one present and one missing source file
    // when: the J14 contract runs
    // then: the missing-source probe is the only failure detail
    const ctx = makeProject({
      sourceFiles: ['src/a.ts', 'src/gone.ts'],
      existing: ['src/a.ts']
    });

    const result = await runJ14Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.artifactPath).toBe('src/a.ts');
    expect(result.diff?.after).toBe('baseline sourceFiles present (2)');
  });

  it('when the skill file is absent, should fail readability and every content probe', async () => {
    // given: an existing non-skill source file and no SKILL.md on disk
    // when: the J14 contract runs
    // then: the failure lists the unreadable skill, missing heading, markers, trailers and targets
    const ctx = makeProject({
      sourceFiles: ['src/present.ts'],
      existing: ['src/present.ts'],
      skillBody: null
    });

    const result = await runJ14Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.artifactPath).toBe('src/present.ts');
    const after = result.diff?.after ?? '';
    expect(after).toContain('the issue-fix orchestrator skill file is readable');
    expect(after).toContain('the RL-3 AI-modified declaration section is still present');
    expect(after).toContain('missing: AI-modified: yes, Repository:');
    expect(after).toContain('missing: Co-Authored-By: Claude, Co-Authored-By: Anthropic');
    expect(after).toContain('missing: tools/mcp_oauth.py, agent/auth/*');
  });
});

describe('behavior — heading, marker, trailer and target probes', () => {
  it('when the heading uses different spacing and trailing words, should accept the RL-3 heading', async () => {
    // given: a valid body whose heading has extra spaces and a longer tail
    // when: the J14 contract runs
    // then: the heading probe accepts the stable heading halves
    const ctx = makeProject({
      skillBody: VALID_SKILL.replace(
        '### RL-3 — AI-modified declaration',
        '###   RL-3: old AI-modified declaration rules'
      )
    });

    const result = await runJ14Contract(ctx);

    expect(result.status).toBe('pass');
  });

  it('when the heading is renamed away from RL-3, should fail only the heading probe', async () => {
    // given: a body with every literal marker but an RL-4 heading
    // when: the J14 contract runs
    // then: the heading probe is the sole failing detail
    const ctx = makeProject({
      skillBody: VALID_SKILL.replace('### RL-3 —', '### RL-4 —')
    });

    const result = await runJ14Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toBe('the RL-3 AI-modified declaration section is still present');
  });

  it('when one commit-body marker is removed, should name only the missing marker', async () => {
    // given: a valid body with the Modifying tool line deleted
    // when: the J14 contract runs
    // then: the marker probe names that line alone as missing
    const ctx = makeProject({
      skillBody: VALID_SKILL.replace(
        'Modifying tool: peaks-loop / peaks-issue-fix-orchestrator',
        ''
      )
    });

    const result = await runJ14Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toBe(
      'the commit-body markers are intact (missing: Modifying tool: peaks-loop / peaks-issue-fix-orchestrator)'
    );
  });

  it('when a forbidden trailer is removed, should name only the missing trailer', async () => {
    // given: a valid body with the Anthropic trailer deleted
    // when: the J14 contract runs
    // then: the trailer probe names that trailer as missing
    const ctx = makeProject({
      skillBody: VALID_SKILL.replace('Co-Authored-By: Anthropic', '')
    });

    const result = await runJ14Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toBe(
      'the AI trailer ban is intact (missing: Co-Authored-By: Anthropic)'
    );
  });

  it('when a banned target glob is removed, should name only the missing target', async () => {
    // given: a valid body with the token-cache glob deleted
    // when: the J14 contract runs
    // then: the target probe names that glob as missing
    const ctx = makeProject({
      skillBody: VALID_SKILL.replace('*/token_cache*', '')
    });

    const result = await runJ14Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toBe(
      'the survey-banned target globs are intact (missing: */token_cache*)'
    );
  });

  it('when several probes fail together, should join their details with semicolons', async () => {
    // given: a body missing the heading and both trailers
    // when: the J14 contract runs
    // then: the failure detail lists each failing probe in probe order
    const ctx = makeProject({
      skillBody: VALID_SKILL.replace('### RL-3 —', '### RL-4 —')
        .replace('Co-Authored-By: Claude', '')
        .replace('Co-Authored-By: Anthropic', '')
    });

    const result = await runJ14Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toBe(
      [
        'the RL-3 AI-modified declaration section is still present',
        'the AI trailer ban is intact (missing: Co-Authored-By: Claude, Co-Authored-By: Anthropic)'
      ].join('; ')
    );
  });
});

describe('behavior — baseline lookup failures', () => {
  it('when the baseline file is absent, should reject naming the unreadable baseline', async () => {
    // given: a project whose openspec baseline directory was removed
    // when: the J14 contract runs
    // then: it rejects with the baseline unreadable message
    const ctx = makeProject();
    rmSync(join(ctx.projectRoot, 'openspec'), { recursive: true, force: true });

    await expect(runJ14Contract(ctx)).rejects.toThrow('baseline unreadable');
  });

  it('when the baseline has no J14 row, should reject naming the missing row', async () => {
    // given: a baseline file holding only a J13 row
    // when: the J14 contract runs
    // then: it rejects with the missing-row message for J14
    const ctx = makeProject({
      baselineRows: [{ ...rowFor([SKILL_REL]), journeyId: 'J13' }]
    });

    await expect(runJ14Contract(ctx)).rejects.toThrow(
      'baseline row J14 is not in the frozen baseline'
    );
  });
});

describe('render — guard result envelope', () => {
  it('when the contract passes, should expose only the four pass keys', async () => {
    // given: a valid skill project
    // when: the J14 contract returns
    // then: the result carries only journeyId, contract, status and artifactPath
    const ctx = makeProject();

    const result = await runJ14Contract(ctx);

    expect(Object.keys(result).sort()).toEqual(['artifactPath', 'contract', 'journeyId', 'status']);
    expect(result.journeyId).toBe('J14');
    expect(result.contract).toBe('workflow-trace');
  });

  it('when the contract fails, should include a three-field diff', async () => {
    // given: a skill body missing every RL-3 literal
    // when: the J14 contract returns a failure
    // then: diff carries before, after and reason strings
    const ctx = makeProject({ skillBody: '# unrelated\n' });

    const result = await runJ14Contract(ctx);

    expect(result.status).toBe('fail');
    expect(Object.keys(result.diff ?? {}).sort()).toEqual(['after', 'before', 'reason']);
  });
});

describe('a11y — failure explanation text', () => {
  it('when the contract fails, should name the invariant and the broken promise', async () => {
    // given: a skill body with no RL-3 declaration at all
    // when: the J14 contract fails
    // then: the diff carries the human-readable invariant and reason
    const ctx = makeProject({ skillBody: '# only prose\n' });

    const result = await runJ14Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.before).toBe(
      'every fix carries the RL-3 AI-modified declaration and the banned-target list survives'
    );
    expect(result.diff?.reason).toBe(
      'J14 invariant broken: the AI-modified declaration rule or the banned-target list was removed'
    );
  });
});
