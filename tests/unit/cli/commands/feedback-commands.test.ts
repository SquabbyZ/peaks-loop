// tests/unit/cli/commands/feedback-commands.test.ts
//
// `peaks feedback promote` through the real command registration against a
// temporary project: path resolution, previews, layer choices, invalid layer,
// real layer-A promotion, not-effective layer B/C reports and the catch path
// for a contradictory notToPromote declaration.
//
// Dimensions covered: behavior, render, integration, a11y.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import { registerFeedbackCommands } from '../../../../src/cli/commands/feedback-commands.js';

declareDimensions('tests/unit/cli/commands/feedback-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-feedback-cmd-');
  savedExitCode = process.exitCode;
  process.exitCode = undefined;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

function writeMemory(
  root: string,
  name: string,
  options: { kind?: 'feedback' | 'observation'; extra?: string[] } = {}
): string {
  const dir = join(root, '.peaks', 'memory');
  mkdirSync(dir, { recursive: true });
  const lines = ['---', `name: ${name}`, 'description: fixture rule'];
  if (options.kind === 'observation') lines.push('type: observation');
  else lines.push('metadata:', '  type: feedback');
  lines.push(...(options.extra ?? []), '---', 'Rule body.');
  const path = join(dir, `${name}.md`);
  writeFileSync(path, `${lines.join('\n')}\n`, 'utf8');
  return path;
}

function writeCanonicalSession(root: string, sessionId: string): void {
  const runtime = join(root, '.peaks', '_runtime');
  mkdirSync(runtime, { recursive: true });
  writeFileSync(
    join(runtime, 'session.json'),
    JSON.stringify({ sessionId, projectRoot: root }),
    'utf8'
  );
}

async function runFeedback(args: readonly string[]): Promise<{
  stdout: string;
  stderr: string;
  exitCode: number;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerFeedbackCommands(program, io);
  await program.parseAsync(['feedback', ...args], { from: 'user' });
  return {
    stdout: captured.text(),
    stderr: captured.stderrText(),
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

describe('(behavior) promote previews and layer choices', () => {
  it('when --dry-run is passed in JSON mode, should preview all three layer stubs', async () => {
    // given: a feedback memory referenced by bare name
    // when: feedback promote runs with --dry-run --json
    // then: the envelope lists three previews with dryRun true
    writeMemory(ws.path, 'rule-one');
    const result = await runFeedback([
      'promote',
      'rule-one',
      '--project',
      ws.path,
      '--dry-run',
      '--json'
    ]);
    const envelope = JSON.parse(result.stdout) as {
      ok: boolean;
      command: string;
      data: { dryRun: boolean; name: string; previews: Array<{ layer: string }> };
      nextActions: string[];
    };
    expect(result.exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('feedback.promote');
    expect(envelope.data.dryRun).toBe(true);
    expect(envelope.data.name).toBe('rule-one');
    expect(envelope.data.previews.map((preview) => preview.layer)).toEqual(['A', 'B', 'C']);
    expect(envelope.nextActions[0]).toContain('Preview generated for feedback "rule-one"');
  });

  it('when --dry-run is given a relative .md path in human mode, should resolve it under the project', async () => {
    // given: a feedback memory at a project-relative .md path
    // when: feedback promote runs with that path and --dry-run without --json
    // then: the preview data and the re-run hint are printed
    writeMemory(ws.path, 'rule-two');
    const result = await runFeedback([
      'promote',
      '.peaks/memory/rule-two.md',
      '--project',
      ws.path,
      '--dry-run'
    ]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('"dryRun": true');
    expect(result.stdout).toContain('next: Re-run with --layer <A|B|C> to apply');
  });

  it('when --dry-run is given an absolute .md path, should use it directly', async () => {
    // given: an absolute path to a feedback memory
    // when: feedback promote runs with the absolute path and --dry-run --json
    // then: the preview succeeds for that memory
    const absolute = writeMemory(ws.path, 'rule-three');
    const result = await runFeedback([
      'promote',
      absolute,
      '--project',
      ws.path,
      '--dry-run',
      '--json'
    ]);
    const envelope = JSON.parse(result.stdout) as { ok: boolean; data: { name: string } };
    expect(result.exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.name).toBe('rule-three');
  });

  it('when no --layer is passed in JSON mode, should return the three layer options', async () => {
    // given: a feedback memory
    // when: feedback promote runs without --layer and with --json
    // then: the envelope has layer null and three options
    writeMemory(ws.path, 'rule-one');
    const result = await runFeedback(['promote', 'rule-one', '--project', ws.path, '--json']);
    const envelope = JSON.parse(result.stdout) as {
      ok: boolean;
      data: { name: string; layer: null; options: Array<{ layer: string }> };
      nextActions: string[];
    };
    expect(result.exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.name).toBe('rule-one');
    expect(envelope.data.layer).toBeNull();
    expect(envelope.data.options.map((option) => option.layer)).toEqual(['A', 'B', 'C']);
    expect(envelope.nextActions).toContain(
      'No --layer passed. Choose one of A / B / C and re-run.'
    );
  });

  it('when no --layer is passed in human mode, should print the layer choices and next actions', async () => {
    // given: a feedback memory
    // when: feedback promote runs without --layer and without --json
    // then: stdout shows layer null and the first next action line
    writeMemory(ws.path, 'rule-one');
    const result = await runFeedback(['promote', 'rule-one', '--project', ws.path]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('"layer": null');
    expect(result.stdout).toContain('next: No --layer passed.');
  });

  it('when --layer is unknown in JSON mode, should fail with INVALID_LAYER', async () => {
    // given: a feedback memory and the layer value Z
    // when: feedback promote runs with --layer Z --json
    // then: the envelope names INVALID_LAYER and exit code is 1
    writeMemory(ws.path, 'rule-one');
    const result = await runFeedback([
      'promote',
      'rule-one',
      '--project',
      ws.path,
      '--layer',
      'Z',
      '--json'
    ]);
    const envelope = JSON.parse(result.stdout) as {
      ok: boolean;
      code: string;
      message: string;
      data: { provided: string };
      nextActions: string[];
    };
    expect(result.exitCode).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('INVALID_LAYER');
    expect(envelope.message).toContain('--layer must be one of A | B | C (got "Z")');
    expect(envelope.data.provided).toBe('Z');
    expect(envelope.nextActions).toContain('Pass --layer A | B | C');
  });

  it('when --layer is unknown in human mode, should write INVALID_LAYER to stderr', async () => {
    // given: a feedback memory and the layer value Z
    // when: feedback promote runs with --layer Z without --json
    // then: stderr names INVALID_LAYER and exit code is 1
    writeMemory(ws.path, 'rule-one');
    const result = await runFeedback(['promote', 'rule-one', '--project', ws.path, '--layer', 'Z']);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('INVALID_LAYER:');
  });
});

describe('(render) not-a-feedback-memory refusals', () => {
  it('when the memory is not feedback in JSON mode, should emit NOT_A_FEEDBACK_MEMORY', async () => {
    // given: a memory whose frontmatter kind is observation
    // when: feedback promote runs with --json
    // then: the envelope is NOT_A_FEEDBACK_MEMORY with the resolved memory path
    writeMemory(ws.path, 'note', { kind: 'observation' });
    const result = await runFeedback(['promote', 'note', '--project', ws.path, '--json']);
    const envelope = JSON.parse(result.stdout) as {
      ok: boolean;
      code: string;
      message: string;
      data: { memoryFile: string; memoryPath: string };
      nextActions: string[];
    };
    expect(result.exitCode).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('NOT_A_FEEDBACK_MEMORY');
    expect(envelope.message).toContain('note is not a feedback memory');
    expect(envelope.data.memoryFile).toBe('note');
    expect(envelope.data.memoryPath).toContain(join('.peaks', 'memory', 'note.md'));
    expect(envelope.nextActions.join('\n')).toContain(
      'Verify the file is at .peaks/memory/<name>.md'
    );
  });

  it('when an absolute POSIX-shaped path is passed, should resolve it directly and fail in human mode', async () => {
    // given: a POSIX-absolute .md path that does not exist
    // when: feedback promote runs without --json
    // then: the path is taken as-is and the failure is written to stderr
    const result = await runFeedback([
      'promote',
      '/no-such-feedback/rule.md',
      '--project',
      ws.path
    ]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('NOT_A_FEEDBACK_MEMORY:');
    expect(result.stderr).toContain('/no-such-feedback/rule.md');
  });
});

describe('(integration) layer promotion writes artifacts', () => {
  it('when promoting to layer A with a bound session, should write marker, sidecar, registry and envelope', async () => {
    // given: a feedback memory and a canonical session binding
    // when: feedback promote runs with --layer A --promoted-by tester --json
    // then: the envelope is effective and every artifact exists under the session id
    const memoryPath = writeMemory(ws.path, 'rule-alpha');
    writeCanonicalSession(ws.path, 'sid-fb');
    const result = await runFeedback([
      'promote',
      'rule-alpha',
      '--project',
      ws.path,
      '--layer',
      'A',
      '--promoted-by',
      'tester',
      '--json'
    ]);
    const envelope = JSON.parse(result.stdout) as {
      ok: boolean;
      data: {
        name: string;
        layer: string;
        effective: boolean;
        promotedBy: string;
        generatedFiles: string[];
      };
    };
    expect(result.exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.name).toBe('rule-alpha');
    expect(envelope.data.layer).toBe('A');
    expect(envelope.data.effective).toBe(true);
    expect(envelope.data.promotedBy).toBe('tester');
    expect(readFileSync(memoryPath, 'utf8')).toContain('<!-- peaks-feedback-promoted: layer=A -->');
    expect(existsSync(memoryPath.replace(/\.md$/, '.promotion.json'))).toBe(true);
    expect(existsSync(join(ws.path, '.peaks', 'sops', 'registry.json'))).toBe(true);
    expect(existsSync(join(ws.path, '.peaks', 'sops', 'feedback-rule-alpha', 'sop.json'))).toBe(
      true
    );
    expect(
      existsSync(
        join(ws.path, '.peaks', '_runtime', 'sid-fb', 'rd', 'feedback-promote-rule-alpha.json')
      )
    ).toBe(true);
  });

  it('when promoting to layer A without a session in human mode, should use defaults and print the result', async () => {
    // given: a feedback memory and no session binding
    // when: feedback promote runs with --layer A without --json or --promoted-by
    // then: promotedBy defaults, the envelope uses unknown-sid and stdout prints the result
    writeMemory(ws.path, 'rule-beta');
    const result = await runFeedback([
      'promote',
      'rule-beta',
      '--project',
      ws.path,
      '--layer',
      'A'
    ]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('"effective": true');
    expect(result.stdout).toContain('"promotedBy": "peaks-rd fork agent"');
    expect(result.stdout).toContain(
      'next: Promoted feedback "rule-beta" to layer A (peaks-sop gate).'
    );
    expect(
      existsSync(
        join(ws.path, '.peaks', '_runtime', 'unknown-sid', 'rd', 'feedback-promote-rule-beta.json')
      )
    ).toBe(true);
  });

  it('when a layer B artifact is absent, should report PROMOTION_NOT_EFFECTIVE in JSON and exit 1', async () => {
    // given: a feedback memory and no hook registration artifact
    // when: feedback promote runs with --layer B --json
    // then: the envelope is not effective and names the missing artifact
    writeMemory(ws.path, 'rule-b');
    const result = await runFeedback([
      'promote',
      'rule-b',
      '--project',
      ws.path,
      '--layer',
      'B',
      '--json'
    ]);
    const envelope = JSON.parse(result.stdout) as {
      ok: boolean;
      code: string;
      message: string;
      data: { effective: boolean };
      nextActions: string[];
    };
    expect(result.exitCode).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('PROMOTION_NOT_EFFECTIVE');
    expect(envelope.message).toContain('layer B is not backed by its artifact');
    expect(envelope.data.effective).toBe(false);
    expect(envelope.nextActions.join('\n')).toContain(
      'Apply the snippet to the file(s) named above, then re-run promote to record it.'
    );
  });

  it('when layer C is not effective in human mode, should point at source-code registration', async () => {
    // given: a feedback memory and no mode-gate registration
    // when: feedback promote runs with --layer C without --json
    // then: stderr names PROMOTION_NOT_EFFECTIVE and the layer-C next action
    writeMemory(ws.path, 'rule-c');
    const result = await runFeedback(['promote', 'rule-c', '--project', ws.path, '--layer', 'C']);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('PROMOTION_NOT_EFFECTIVE:');
    expect(result.stderr).toContain(
      'Layer C lives in source code: register the hard-floor category'
    );
  });

  it('when the memory declares notToPromote, should catch the throw and emit PROMOTE_FAILED', async () => {
    // given: a feedback memory with a valid notToPromote declaration
    // when: feedback promote runs with --layer A --json
    // then: the contradiction is caught and reported as PROMOTE_FAILED
    writeMemory(ws.path, 'rule-closed', {
      extra: [
        'scope: non-actionable',
        'notToPromote: non-actionable',
        'notToPromoteReason: "context only"'
      ]
    });
    const result = await runFeedback([
      'promote',
      'rule-closed',
      '--project',
      ws.path,
      '--layer',
      'A',
      '--json'
    ]);
    const envelope = JSON.parse(result.stdout) as {
      ok: boolean;
      code: string;
      message: string;
      data: { memoryFile: string };
      nextActions: string[];
    };
    expect(result.exitCode).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('PROMOTE_FAILED');
    expect(envelope.message).toContain('notToPromote');
    expect(envelope.data.memoryFile).toBe('rule-closed');
    expect(envelope.nextActions).toContain('Verify the file is a feedback memory and re-run');
  });

  it('when --project is omitted and the cwd is a project root, should resolve from the cwd', async () => {
    // given: a project marker and a memory in the current working directory
    // when: feedback promote runs without --project
    // then: the memory is found relative to the cwd and the preview succeeds
    writeMemory(ws.path, 'rule-cwd');
    writeFileSync(join(ws.path, '.peaks', 'config.json'), '{}', 'utf8');
    const result = await runFeedback(['promote', 'rule-cwd', '--dry-run', '--json']);
    const envelope = JSON.parse(result.stdout) as { ok: boolean; data: { name: string } };
    expect(result.exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.name).toBe('rule-cwd');
  });

  it('when --project is omitted and no project marker exists, should fall back to cwd', async () => {
    // given: a memory in the cwd with no .peaks/config.json marker
    // when: feedback promote runs without --project
    // then: the fallback cwd resolves the memory and the preview succeeds
    writeMemory(ws.path, 'rule-nowhere');
    const result = await runFeedback(['promote', 'rule-nowhere', '--dry-run', '--json']);
    const envelope = JSON.parse(result.stdout) as { ok: boolean; data: { name: string } };
    expect(result.exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.name).toBe('rule-nowhere');
  });

  it('when check-unpromoted runs, should delegate to the check command', async () => {
    // given: a feedback memory with no promotion marker
    // when: feedback check-unpromoted runs with --project and --json
    // then: the envelope reports one unpromoted memory and exit code 0
    writeMemory(ws.path, 'rule-check');
    const result = await runFeedback(['check-unpromoted', '--project', ws.path, '--json']);
    const envelope = JSON.parse(result.stdout) as {
      ok: boolean;
      command: string;
      data: { count: number };
    };
    expect(result.exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('feedback.check-unpromoted');
    expect(envelope.data.count).toBe(1);
  });
});

describe('(a11y) registration and guidance text', () => {
  it('when registered, should describe promote and check-unpromoted with their required options', () => {
    // given: a fresh program and captured io
    // when: registerFeedbackCommands registers the feedback commands
    // then: promote requires memory-file and check-unpromoted requires --project
    const { io } = makeCapturedIo();
    const program = new Command();
    registerFeedbackCommands(program, io);
    const feedback = program.commands.find((c) => c.name() === 'feedback');
    const promote = feedback?.commands.find((c) => c.name() === 'promote');
    const check = feedback?.commands.find((c) => c.name() === 'check-unpromoted');
    expect(promote?.registeredArguments[0]?.required).toBe(true);
    expect(promote?.options.map((o) => o.long)).toEqual(
      expect.arrayContaining(['--layer', '--project', '--promoted-by', '--dry-run', '--json'])
    );
    expect(check?.options.find((o) => o.long === '--project')?.mandatory).toBe(true);
    expect(check?.description()).toContain('verify-pipeline');
  });

  it('when the layer choice is printed, should describe what each layer enforces', async () => {
    // given: a feedback memory
    // when: feedback promote runs without --layer or --json
    // then: stdout names each layer and its enforcement surface
    writeMemory(ws.path, 'rule-one');
    const result = await runFeedback(['promote', 'rule-one', '--project', ws.path]);
    expect(result.stdout).toContain('A: append to sops/*.md (procedural rules)');
    expect(result.stdout).toContain(
      'C: extend HardFloorCategory in mode-gate.ts (always pauses regardless of mode)'
    );
  });
});
