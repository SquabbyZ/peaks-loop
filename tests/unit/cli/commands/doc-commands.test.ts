// tests/unit/cli/commands/doc-commands.test.ts
//
// `peaks doc generate-skill` and `peaks doc changelog-suggest` through their
// registered Commander surface: the command scan, stdout and file output,
// write failures, project-root fallbacks and a real git log range.
//
// Dimensions covered: behavior, render, integration, a11y.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import { registerDocCommands } from '../../../../src/cli/commands/doc-commands.js';

declareDimensions('tests/unit/cli/commands/doc-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-doc-commands-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

async function runDoc(args: readonly string[]): Promise<{
  captured: CapturedIo;
  exitCode: number;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerDocCommands(program, io);
  await program.parseAsync(['doc', ...args], { from: 'user' });
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  return { captured, exitCode };
}

function writeCommandsDir(dir: string): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'alpha.ts'),
    "program.command('alpha').description('Alpha description')\n",
    'utf8'
  );
  writeFileSync(
    join(dir, 'beta.js'),
    "program.command('beta').description('Beta description')\n",
    'utf8'
  );
  writeFileSync(join(dir, 'notes.txt'), "program.command('ghost')\n", 'utf8');
}

describe('(behavior) generate-skill command scan and output modes', () => {
  it('when a commands directory is scanned in JSON mode, should render one section with sorted commands', async () => {
    // given: a temporary project (package.json makes findProjectRoot resolve) and two command files
    // when: doc generate-skill runs without --project in JSON mode
    // then: the markdown lists both commands and excludes the non-code file
    writeFileSync(join(ws.path, 'package.json'), '{"name":"doc-fixture"}', 'utf8');
    const commandsDir = join(ws.path, 'commands');
    writeCommandsDir(commandsDir);
    const { captured, exitCode } = await runDoc([
      'generate-skill',
      '--name',
      'demo-skill',
      '--from',
      commandsDir,
      '--json'
    ]);
    const envelope = JSON.parse(captured.text()) as {
      ok: boolean;
      command: string;
      data: { projectRoot: string; markdown: string; sections: number };
    };
    expect(exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('doc.generate-skill');
    expect(envelope.data.projectRoot).toBe(ws.path);
    expect(envelope.data.sections).toBe(1);
    expect(envelope.data.markdown).toContain('# demo-skill');
    expect(envelope.data.markdown).toContain('- `peaks alpha` — Alpha description');
    expect(envelope.data.markdown).toContain('- `peaks beta` — Beta description');
    expect(envelope.data.markdown).not.toContain('ghost');
    expect(envelope.data.markdown.indexOf('peaks alpha')).toBeLessThan(
      envelope.data.markdown.indexOf('peaks beta')
    );
  });

  it('when --json is omitted on the stdout path, should print the data payload and next action', async () => {
    // given: an explicit project root and a commands directory without package markers
    // when: doc generate-skill runs in text mode with --project
    // then: stdout carries the data JSON and a next-action line
    const commandsDir = join(ws.path, 'commands-text');
    writeCommandsDir(commandsDir);
    const { captured, exitCode } = await runDoc([
      'generate-skill',
      '--name',
      'text-skill',
      '--from',
      commandsDir,
      '--project',
      ws.path
    ]);
    const payload = JSON.parse(captured.stdout[0] as string) as {
      projectRoot: string;
      markdown: string;
      sections: number;
    };
    expect(exitCode).toBe(0);
    expect(resolve(payload.projectRoot)).toBe(resolve(ws.path));
    expect(payload.sections).toBe(1);
    expect(payload.markdown).toContain('text-skill');
    expect(captured.stdout[1]).toContain('next: Generated 1 section(s).');
  });

  it('when no project marker exists, should fall back to the current working directory', async () => {
    // given: an empty workspace and a missing command directory
    // when: doc generate-skill runs without --project
    // then: the resolved project root is the current working directory and sections are empty
    const { captured, exitCode } = await runDoc([
      'generate-skill',
      '--name',
      'empty-skill',
      '--from',
      join(ws.path, 'missing'),
      '--json'
    ]);
    const envelope = JSON.parse(captured.text()) as {
      ok: boolean;
      data: { projectRoot: string; sections: number };
    };
    expect(exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.projectRoot).toBe(process.cwd());
    expect(envelope.data.sections).toBe(0);
  });
});

describe('(render) generate-skill file output and envelopes', () => {
  it('when --output names a nested file, should create parents and write the markdown', async () => {
    // given: a commands directory and a nested output path in text mode
    // when: doc generate-skill runs with --output
    // then: the file exists with the markdown and stdout reports bytes and path
    const commandsDir = join(ws.path, 'commands-file');
    writeCommandsDir(commandsDir);
    const output = join(ws.path, 'docs', 'nested', 'SKILL.md');
    const { captured, exitCode } = await runDoc([
      'generate-skill',
      '--name',
      'file-skill',
      '--from',
      commandsDir,
      '--output',
      output,
      '--project',
      ws.path
    ]);
    const payload = JSON.parse(captured.stdout[0] as string) as {
      projectRoot: string;
      output: string;
      sections: number;
      bytes: number;
    };
    expect(exitCode).toBe(0);
    expect(existsSync(output)).toBe(true);
    expect(readFileSync(output, 'utf8')).toContain('# file-skill');
    expect(payload.output).toBe(output);
    expect(payload.sections).toBe(1);
    expect(payload.bytes).toBe(readFileSync(output, 'utf8').length);
    expect(captured.stdout.join('\n')).toContain(`next: Wrote ${payload.bytes} bytes to ${output}`);
  });

  it('when --output cannot be written in JSON mode, should emit WRITE_FAILED with exit 1', async () => {
    // given: --output pointing at an existing directory
    // when: doc generate-skill runs with --json
    // then: the failure envelope names WRITE_FAILED and process.exitCode is 1
    const commandsDir = join(ws.path, 'commands-fail');
    writeCommandsDir(commandsDir);
    const outputDir = join(ws.path, 'already-a-dir');
    mkdirSync(outputDir, { recursive: true });
    const { captured, exitCode } = await runDoc([
      'generate-skill',
      '--name',
      'fail-skill',
      '--from',
      commandsDir,
      '--output',
      outputDir,
      '--project',
      ws.path,
      '--json'
    ]);
    const envelope = JSON.parse(captured.text()) as {
      ok: boolean;
      command: string;
      code: string;
      message: string;
      data: { projectRoot: string };
    };
    expect(exitCode).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.command).toBe('doc.generate-skill');
    expect(envelope.code).toBe('WRITE_FAILED');
    expect(envelope.message.length).toBeGreaterThan(0);
    expect(resolve(envelope.data.projectRoot)).toBe(resolve(ws.path));
    expect(captured.stderr).toEqual([]);
  });

  it('when registered, should expose the required options on both doc subcommands', () => {
    // given: an empty Commander program
    // when: registerDocCommands runs
    // then: generate-skill requires --name/--from and changelog-suggest requires --since
    const { io } = makeCapturedIo();
    const program = new Command();
    registerDocCommands(program, io);
    const doc = program.commands.find((candidate) => candidate.name() === 'doc');
    const generate = doc?.commands.find((candidate) => candidate.name() === 'generate-skill');
    const changelog = doc?.commands.find((candidate) => candidate.name() === 'changelog-suggest');
    expect(generate?.options.find((option) => option.long === '--name')?.mandatory).toBe(true);
    expect(generate?.options.find((option) => option.long === '--from')?.mandatory).toBe(true);
    expect(generate?.options.find((option) => option.long === '--json')).toBeDefined();
    expect(changelog?.options.find((option) => option.long === '--since')?.mandatory).toBe(true);
  });
});

describe('(integration) changelog-suggest over git and non-git projects', () => {
  it('when the git range contains a conventional commit, should categorize it in markdown', async () => {
    // given: a temp git repo with a base commit and one feature commit
    // when: doc changelog-suggest runs since the base commit in JSON mode
    // then: the entry count is one and the markdown has a Feat group
    const git = (args: readonly string[]): string =>
      execFileSync('git', args, {
        cwd: ws.path,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true
      }).trim();
    git(['init']);
    git([
      '-c',
      'user.name=Doc Test',
      '-c',
      'user.email=doc@example.com',
      'commit',
      '--allow-empty',
      '-m',
      'chore: base'
    ]);
    const base = git(['rev-parse', 'HEAD']);
    git([
      '-c',
      'user.name=Doc Test',
      '-c',
      'user.email=doc@example.com',
      'commit',
      '--allow-empty',
      '-m',
      'feat: add docs'
    ]);
    const { captured, exitCode } = await runDoc([
      'changelog-suggest',
      '--since',
      base,
      '--project',
      ws.path,
      '--json'
    ]);
    const envelope = JSON.parse(captured.text()) as {
      ok: boolean;
      data: { projectRoot: string; since: string; entryCount: number; markdown: string };
    };
    expect(exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.entryCount).toBe(1);
    expect(envelope.data.since).toBe(base);
    expect(envelope.data.markdown).toContain('## [Unreleased]');
    expect(envelope.data.markdown).toContain('### Feat');
    expect(envelope.data.markdown).toContain('- add docs');
  });

  it('when the reference is unresolvable, should return an empty changelog and exit 0', async () => {
    // given: a non-git workspace and text mode
    // when: doc changelog-suggest runs with a made-up ref
    // then: the service falls back to no entries and prints the no-changes markdown
    const { captured, exitCode } = await runDoc([
      'changelog-suggest',
      '--since',
      'HEAD',
      '--project',
      ws.path
    ]);
    const payload = JSON.parse(captured.stdout[0] as string) as {
      entryCount: number;
      markdown: string;
    };
    expect(exitCode).toBe(0);
    expect(payload.entryCount).toBe(0);
    expect(payload.markdown).toContain('(no changes since the reference)');
    expect(captured.stdout[1]).toBe('next: Parsed 0 commit(s) since HEAD.');
  });

  it('when --project is omitted, should resolve the project root from the current directory', async () => {
    // given: a non-git temp workspace with no project markers
    // when: doc changelog-suggest runs without --project in JSON mode
    // then: projectRoot falls back to process.cwd() and the result is still ok
    const { captured, exitCode } = await runDoc(['changelog-suggest', '--since', 'HEAD', '--json']);
    const envelope = JSON.parse(captured.text()) as {
      ok: boolean;
      data: { projectRoot: string; entryCount: number };
    };
    expect(exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.projectRoot).toBe(process.cwd());
    expect(envelope.data.entryCount).toBe(0);
  });
});

describe('(a11y) failure readability and exit status', () => {
  it('when the output path is a directory without --json, should name WRITE_FAILED on stderr', async () => {
    // given: --output pointing at a directory and no --json option
    // when: doc generate-skill runs
    // then: stderr carries the WRITE_FAILED failure and the exit code is 1
    const commandsDir = join(ws.path, 'commands-a11y');
    writeCommandsDir(commandsDir);
    const outputDir = join(ws.path, 'dir-target');
    mkdirSync(outputDir, { recursive: true });
    const { captured, exitCode } = await runDoc([
      'generate-skill',
      '--name',
      'a11y-skill',
      '--from',
      commandsDir,
      '--output',
      outputDir,
      '--project',
      ws.path
    ]);
    expect(exitCode).toBe(1);
    expect(captured.stderrText()).toContain('WRITE_FAILED:');
    expect(captured.stdout).toEqual([]);
  });
});
