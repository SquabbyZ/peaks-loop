// tests/unit/cli/commands/skill-readiness-commands.test.ts
//
// `peaks skill lint|ready --category loop-engineering-readiness`: SKILL.md path
// resolution, readiness envelopes (passing / advisory / failing / missing),
// CLI error mapping and the existing-`skill`-parent registration rule.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

declareDimensions('tests/unit/cli/commands/skill-readiness-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

import {
  LOOP_ENGINEERING_READINESS_CATEGORY,
  registerSkillLoopEngineeringReadinessCommands,
  resolveSkillMdPath,
  runReadinessLint
} from '../../../../src/cli/commands/skill-loop-engineering-readiness-commands.js';

type Envelope = {
  ok: boolean;
  command?: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  nextActions: string[];
};

const PASSING_TEXT = [
  '# peaks-demo',
  '',
  'Follow `.peaks/standards/loop-engineering-guidelines.md`.'
].join('\n');

const ADVISORY_TEXT = [
  '# peaks-demo',
  '',
  'Follow `.peaks/standards/loop-engineering-guidelines.md`.',
  '',
  'Should I update this slice?'
].join('\n');

const FAILING_TEXT = [
  '# peaks-broken',
  '',
  'Run `peaks custom-verb` to do the thing.',
  'Edit the manifest before continuing.'
].join('\n');

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

function writeSkill(dirName: string, content: string): string {
  const dir = join(ws.path, dirName);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), content, 'utf8');
  return dir;
}

async function runCli(
  args: readonly string[],
  configure?: (program: Command) => void
): Promise<{ captured: CapturedIo; exitCode: number; program: Command }> {
  const { io, captured } = makeCapturedIo();
  process.exitCode = 0;
  const program = new Command('peaks');
  program.exitOverride();
  configure?.(program);
  registerSkillLoopEngineeringReadinessCommands(program, io);
  await program.parseAsync(args, { from: 'user' });
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  return { captured, exitCode, program };
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.stdout.join('\n')) as Envelope;
}

beforeEach(() => {
  ws = useTmpWorkspace('peaks-skill-readiness-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

describe('(behavior) resolveSkillMdPath and runReadinessLint', () => {
  it('when the path is missing or not a SKILL.md file, should return null', () => {
    // given: a missing path, a non-SKILL markdown file and an empty directory
    // when: resolveSkillMdPath inspects each
    // then: every non-matching path resolves to null
    const notes = join(ws.path, 'notes.md');
    writeFileSync(notes, '# notes\n', 'utf8');
    const emptyDir = join(ws.path, 'empty');
    mkdirSync(emptyDir, { recursive: true });

    expect(resolveSkillMdPath(join(ws.path, 'missing'))).toBeNull();
    expect(resolveSkillMdPath(notes)).toBeNull();
    expect(resolveSkillMdPath(emptyDir)).toBeNull();
  });

  it('when given a skill directory or direct SKILL.md path, should resolve the file', () => {
    // given: a skill directory containing SKILL.md and the file path itself
    // when: resolveSkillMdPath inspects both
    // then: both return the absolute SKILL.md path
    const dir = writeSkill('peaks-demo', PASSING_TEXT);
    const file = join(dir, 'SKILL.md');

    expect(resolveSkillMdPath(dir)).toBe(resolve(file));
    expect(resolveSkillMdPath(file)).toBe(resolve(file));
  });

  it('when no SKILL.md can be resolved, should return the missing envelope', () => {
    // given: a path with no SKILL.md behind it
    // when: runReadinessLint runs
    // then: SKILL_FILE_NOT_FOUND is returned with the raw path echoed
    const raw = join(ws.path, 'missing');
    expect(runReadinessLint(raw)).toEqual({
      ok: false,
      code: 'SKILL_FILE_NOT_FOUND',
      message: `could not resolve SKILL.md from --path ${raw}`,
      data: { path: raw, category: LOOP_ENGINEERING_READINESS_CATEGORY, findings: [] },
      nextActions: ['Pass a directory containing SKILL.md or a direct path to a SKILL.md file.']
    });
  });

  it('when the SKILL.md passes all rules, should return the clean ok envelope', () => {
    // given: a skill that references the guideline with no findings
    // when: runReadinessLint runs against the directory
    // then: SKILL_READINESS_OK is returned with no findings
    const dir = writeSkill('peaks-demo', PASSING_TEXT);
    const envelope = runReadinessLint(dir);

    expect(envelope).toMatchObject({
      ok: true,
      code: 'SKILL_READINESS_OK',
      message: 'SKILL.md passes the Loop Engineering readiness lint',
      data: {
        path: resolve(join(dir, 'SKILL.md')),
        category: LOOP_ENGINEERING_READINESS_CATEGORY,
        findings: []
      }
    });
    expect(envelope.nextActions).toHaveLength(2);
  });

  it('when only plain-language findings exist, should stay ok and report advisories', () => {
    // given: a skill whose judgment question carries a bare internal term
    // when: runReadinessLint runs
    // then: ok is true and the message counts the advisory findings
    const dir = writeSkill('peaks-advisory', ADVISORY_TEXT);
    const envelope = runReadinessLint(dir);

    expect(envelope.ok).toBe(true);
    expect(envelope.code).toBe('SKILL_READINESS_OK');
    expect(envelope.message).toContain('1 advisory plain-language finding(s) reported');
    expect(envelope.data.findings).toHaveLength(1);
    expect(envelope.data.findings[0]).toContain('plain-language-at-judgment:');
  });

  it('when a hard rule fails, should return the failed envelope with findings', () => {
    // given: a skill missing the guideline and introducing a verb and manifest edit
    // when: runReadinessLint runs
    // then: SKILL_READINESS_FAILED lists every blocking finding
    const dir = writeSkill('peaks-broken', FAILING_TEXT);
    const envelope = runReadinessLint(dir);

    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('SKILL_READINESS_FAILED');
    expect(envelope.message).toContain('SKILL.md failed the Loop Engineering readiness lint');
    expect(envelope.data.findings).toEqual(
      expect.arrayContaining([
        expect.stringContaining('missing-guideline-reference:'),
        expect.stringContaining('cli-verb-bypass:'),
        expect.stringContaining('json-hand-authoring:')
      ])
    );
    expect(envelope.nextActions).toHaveLength(3);
  });
});

describe('(integration) command registration', () => {
  it('when no skill parent exists, should create it with lint and ready verbs', async () => {
    // given: a fresh program with no skill command
    // when: the registration runs and lint executes in JSON mode
    // then: one skill parent owns lint and ready and the lint succeeds
    const dir = writeSkill('peaks-demo', PASSING_TEXT);
    const { captured, exitCode, program } = await runCli([
      'skill',
      'lint',
      '--path',
      dir,
      '--json'
    ]);

    const skillParents = program.commands.filter((command) => command.name() === 'skill');
    expect(skillParents).toHaveLength(1);
    expect(skillParents[0]?.commands.map((command) => command.name())).toEqual(['lint', 'ready']);
    expect(exitCode).toBe(0);
    expect(envelopeOf(captured)).toMatchObject({
      ok: true,
      command: 'skill.lint',
      data: { category: LOOP_ENGINEERING_READINESS_CATEGORY, findings: [] }
    });
  });

  it('when a skill parent already exists, should reuse it and run the ready alias', async () => {
    // given: a program that pre-registered its own skill command
    // when: registration runs and the ready alias executes in JSON mode
    // then: the custom parent is preserved and no duplicate skill command is added
    const dir = writeSkill('peaks-demo', PASSING_TEXT);
    const { captured, exitCode, program } = await runCli(
      ['skill', 'ready', '--path', dir, '--json'],
      (existingProgram) => {
        existingProgram.command('skill').description('custom skill parent');
      }
    );

    const skillParents = program.commands.filter((command) => command.name() === 'skill');
    expect(skillParents).toHaveLength(1);
    expect(skillParents[0]?.description()).toBe('custom skill parent');
    expect(exitCode).toBe(0);
    expect(envelopeOf(captured).ok).toBe(true);
  });
});

describe('(render) readiness output shapes', () => {
  it('when --json is omitted, should print data JSON and next actions to stdout', async () => {
    // given: a passing skill directory
    // when: the ready alias runs without --json
    // then: stdout carries the data JSON and the allow next line, stderr stays empty
    const dir = writeSkill('peaks-demo', PASSING_TEXT);
    const { captured, exitCode } = await runCli(['skill', 'ready', '--path', dir]);

    const text = captured.stdout.join('\n');
    expect(exitCode).toBe(0);
    expect(text).toContain('"category": "loop-engineering-readiness"');
    expect(text).toContain(
      'next: The skill is allowed to participate in Loop Engineering (crystallization / evolution).'
    );
    expect(captured.stderr).toEqual([]);
  });

  it('when the lint fails in JSON mode, should emit the failed envelope and exit 1', async () => {
    // given: a skill with blocking findings
    // when: lint runs with --json
    // then: exit code is 1 and the envelope carries SKILL_READINESS_FAILED
    const dir = writeSkill('peaks-broken', FAILING_TEXT);
    const { captured, exitCode } = await runCli(['skill', 'lint', '--path', dir, '--json']);

    expect(exitCode).toBe(1);
    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      command: 'skill.lint',
      code: 'SKILL_READINESS_FAILED'
    });
  });
});

describe('(a11y) readiness CLI failures', () => {
  it('when --category is unknown, should fail UNKNOWN_LINT_CATEGORY in JSON mode', async () => {
    // given: a lint call with a category other than loop-engineering-readiness
    // when: lint runs with --json
    // then: UNKNOWN_LINT_CATEGORY names the allowed category and exits 1
    const dir = writeSkill('peaks-demo', PASSING_TEXT);
    const { captured, exitCode } = await runCli([
      'skill',
      'lint',
      '--category',
      'other',
      '--path',
      dir,
      '--json'
    ]);

    expect(exitCode).toBe(1);
    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      code: 'UNKNOWN_LINT_CATEGORY',
      message: `only --category ${LOOP_ENGINEERING_READINESS_CATEGORY} is implemented in M6`,
      data: { category: 'other' },
      nextActions: [`Pass --category ${LOOP_ENGINEERING_READINESS_CATEGORY}.`]
    });
  });

  it('when --category is unknown without --json, should print the hint on stderr', async () => {
    // given: an unknown category and no JSON flag
    // when: lint runs
    // then: stdin stays empty while stderr names the code and the hint
    const dir = writeSkill('peaks-demo', PASSING_TEXT);
    const { captured, exitCode } = await runCli([
      'skill',
      'lint',
      '--category',
      'other',
      '--path',
      dir
    ]);

    expect(exitCode).toBe(1);
    expect(captured.stdout).toEqual([]);
    expect(captured.stderrText()).toContain(
      `UNKNOWN_LINT_CATEGORY: only --category ${LOOP_ENGINEERING_READINESS_CATEGORY} is implemented in M6`
    );
    expect(captured.stderrText()).toContain(
      `- Pass --category ${LOOP_ENGINEERING_READINESS_CATEGORY}.`
    );
  });

  it('when --path is empty, should fail MISSING_PATH', async () => {
    // given: the default category with an empty --path value
    // when: lint runs in JSON mode
    // then: MISSING_PATH is returned with exit code 1
    const { captured, exitCode } = await runCli([
      'skill',
      'lint',
      '--category',
      LOOP_ENGINEERING_READINESS_CATEGORY,
      '--path',
      '',
      '--json'
    ]);

    expect(exitCode).toBe(1);
    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      code: 'MISSING_PATH',
      message: '--path <skill-dir> is required',
      data: { category: LOOP_ENGINEERING_READINESS_CATEGORY },
      nextActions: ['Pass --path pointing at a peaks-* skill directory containing SKILL.md.']
    });
  });

  it('when reading SKILL.md throws, should fail SKILL_READINESS_ERROR', async () => {
    // given: a directory whose SKILL.md entry is itself a directory
    // when: lint runs in JSON mode
    // then: the catch maps the read error to SKILL_READINESS_ERROR and exit 1
    const dir = join(ws.path, 'peaks-broken-read');
    mkdirSync(join(dir, 'SKILL.md'), { recursive: true });

    const { captured, exitCode } = await runCli(['skill', 'lint', '--path', dir, '--json']);

    expect(exitCode).toBe(1);
    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'skill.lint',
      code: 'SKILL_READINESS_ERROR',
      data: { path: dir },
      nextActions: ['Verify the path is readable.']
    });
    expect(envelope.message).toBeTruthy();
  });
});
