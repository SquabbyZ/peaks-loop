// `peaks reviewer run` must put the slice in front of the model. These arms
// drive the real CLI handler and capture the prompt the provider receives, so
// a schema-valid but hollow context cannot regress silently.

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Command } from 'commander';

import { registerReviewerCommands } from '../../../../src/cli/commands/reviewer-commands.js';
import type { ReviewerConfig } from '../../../../src/services/reviewer/reviewer-config.js';

type Capture = { stdout: string; stderr: string };

const roots: string[] = [];
let configPath: string;
let projectRoot: string;
let prompts: string[];

function makeIo(): { io: { stdout(s: string): void; stderr(s: string): void }; capture: Capture } {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return {
    io: { stdout: (s) => stdout.push(s), stderr: (s) => stderr.push(s) },
    capture: {
      get stdout() {
        return stdout.join('');
      },
      get stderr() {
        return stderr.join('');
      }
    }
  };
}

function tempRoot(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function writeConfig(overrides: Partial<ReviewerConfig> = {}): void {
  const config: ReviewerConfig = {
    providers: [
      { name: 'ollama', model: 'llama3.2:8b' },
      { name: 'ollama', model: 'qwen2.5:7b' }
    ],
    selection: 'round-robin',
    rdProviderName: null,
    requireDistinctModelFamily: true,
    fallbackOnError: 'skip',
    schemaPath: 'schemas/reviewer-envelope.schema.json',
    ...overrides
  };
  writeFileSync(configPath, JSON.stringify({ reviewer: config }), 'utf8');
}

function writeAt(relative: string, body: string): void {
  const path = join(projectRoot, relative);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body, 'utf8');
}

function stubProvider(): void {
  const verdict = {
    reviewerId: 'third-party-reviewer-v2.14.0',
    modelId: 'llama3.2:8b',
    modelFamily: 'llama',
    passed: true,
    violations: [],
    gateAction: 'allow',
    reason: 'no findings'
  };
  vi.stubGlobal('fetch', async (_url: string, init?: { body?: unknown }) => {
    prompts.push(typeof init?.body === 'string' ? init.body : '');
    return {
      ok: true,
      status: 200,
      json: async () => ({ message: { content: JSON.stringify(verdict) } })
    };
  });
}

async function runCli(args: string[]): Promise<Capture> {
  const { io, capture } = makeIo();
  const program = new Command();
  registerReviewerCommands(program, io);
  await program.parseAsync(args, { from: 'user' });
  return capture;
}

function dataOf(capture: Capture): Record<string, unknown> {
  const envelope = JSON.parse(capture.stdout) as Record<string, unknown>;
  return envelope['data'] as Record<string, unknown>;
}

function promptText(): string {
  const raw = prompts[0] ?? '{}';
  const parsed = JSON.parse(raw) as { messages?: Array<{ content?: unknown }> };
  return typeof parsed.messages?.[0]?.content === 'string' ? parsed.messages[0].content : '';
}

beforeEach(() => {
  configPath = join(tempRoot('reviewer-wiring-config-'), 'config.json');
  projectRoot = tempRoot('reviewer-wiring-project-');
  prompts = [];
  process.exitCode = undefined;
});

afterEach(() => {
  process.exitCode = undefined;
  vi.unstubAllGlobals();
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

describe('peaks reviewer run — the prompt carries the slice', () => {
  it('when the session holds a request and handoff, should send both to the provider', async () => {
    // Given: a configured reviewer and a session with real slice artifacts
    // When:  the run command executes
    // Then:  the provider prompt holds the request body and the handoff body
    writeConfig();
    writeAt(
      join('.peaks', '_runtime', 's1', 'rd', 'requests', '001-r1.md'),
      '# RD request\nREQ-MARKER\n'
    );
    writeAt(
      join('.peaks', '_runtime', 's1', 'prd', 'handoff-r1.md'),
      '# Handoff\nHANDOFF-MARKER\n'
    );
    stubProvider();
    const capture = await runCli([
      'reviewer',
      'run',
      '--rid',
      'r1',
      '--project',
      projectRoot,
      '--session-id',
      's1',
      '--config',
      configPath,
      '--json'
    ]);

    expect(promptText()).toContain('REQ-MARKER');
    expect(promptText()).toContain('HANDOFF-MARKER');
    const data = dataOf(capture);
    const context = data['context'] as Record<string, unknown>;
    expect(context['present']).toContain('rd-request');
    expect(context['present']).toContain('prd-handoff');
    expect(data['distinctness']).toBe('not-checked');
  });

  it('when the karpathy family equals the reviewer family, should refuse the verdict', async () => {
    // Given: a karpathy review declaring the same family as the llama provider
    // When:  the run command executes
    // Then:  the envelope is a refusal and no green verdict is reported
    writeConfig();
    writeAt(
      join('.peaks', '_runtime', 's1', 'rd', 'karpathy-review-r1.md'),
      '## Karpathy-Gate\n- modelFamily: llama\n'
    );
    stubProvider();
    const capture = await runCli([
      'reviewer',
      'run',
      '--rid',
      'r1',
      '--project',
      projectRoot,
      '--session-id',
      's1',
      '--config',
      configPath,
      '--json'
    ]);

    const data = dataOf(capture);
    const envelope = data['envelope'] as Record<string, unknown>;
    expect(data['distinctness']).toBe('same-family-refused');
    expect(envelope['passed']).toBe(false);
    expect(envelope['gateAction']).toBe('warn');
    expect(String(envelope['reason'])).toContain('equals the RD/karpathy family');
  });

  it('when sources are missing, should still run and name the absences', async () => {
    // Given: an empty project root (no request, handoff, or git repository)
    // When:  the run command executes
    // Then:  the run succeeds and the context metadata lists what was absent
    writeConfig();
    stubProvider();
    const capture = await runCli([
      'reviewer',
      'run',
      '--rid',
      'r1',
      '--project',
      projectRoot,
      '--session-id',
      's1',
      '--config',
      configPath,
      '--json'
    ]);

    const envelope = JSON.parse(capture.stdout) as Record<string, unknown>;
    expect(envelope['ok']).toBe(true);
    const context = dataOf(capture)['context'] as Record<string, unknown>;
    const absent = context['absent'] as string[];
    expect(absent.join(' ')).toContain('rd-request');
    expect(absent.join(' ')).toContain('git-diff');
    expect(String((dataOf(capture)['envelope'] as Record<string, unknown>)['reason'])).toContain(
      'context absent:'
    );
  });

  it('when a same-family verdict is requested with --write, should refuse to persist it', async () => {
    // Given: the same-family refusal and --write
    // When:  the run command executes
    // Then:  the command reports written false and no artifact is created
    writeConfig();
    writeAt(
      join('.peaks', '_runtime', 's1', 'rd', 'karpathy-review-r1.md'),
      '## Karpathy-Gate\n- modelFamily: llama\n'
    );
    stubProvider();
    const capture = await runCli([
      'reviewer',
      'run',
      '--rid',
      'r1',
      '--write',
      '--project',
      projectRoot,
      '--session-id',
      's1',
      '--config',
      configPath,
      '--json'
    ]);

    const data = dataOf(capture);
    expect(data['written']).toBe(false);
    expect(String(data['writeSkippedReason'])).toContain('equals the RD/karpathy family');
    expect(
      existsSync(join(projectRoot, '.peaks', '_runtime', 's1', 'rd', 'third-party-review-r1.json'))
    ).toBe(false);
  });
});
