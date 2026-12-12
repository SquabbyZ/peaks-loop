// tests/unit/cli/commands/quality-knowledge-cli.test.ts
//
// The internal knowledge-base CLI: check/match on a ready base, a miss that
// exits 2 with the ask, and generation with a required knowledge directory.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { Command } from 'commander';
import { afterEach, describe, expect, it } from 'vitest';

import { makeCapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { registerQualityCommands } from '../../../../src/cli/commands/quality-commands.js';

type Envelope = {
  ok: boolean;
  code?: string;
  message?: string;
  data?: {
    status?: string;
    matched?: Array<{ path: string }>;
    evidencePath?: string;
  };
};

const INDEX = [
  '| keyword | doc |',
  '| --- | --- |',
  '| profile, user | interfaces/profile.md |',
  '| database, query | middleware/db.md |'
].join('\n');
const INTERFACE = [
  'kind: interface',
  '# Profile service',
  '## Purpose',
  'Read and update the profile.',
  '## Call method',
  'POST /v1/profile',
  '## Input fields',
  '- displayName: string, required',
  '## Output field tree',
  '- data.id: string'
].join('\n');
const DB = 'kind: middleware\n# DB\n## Query keywords\n- profile\n';

async function runJson(
  root: string,
  args: string[]
): Promise<{ exitCode: number | undefined; parsed: Envelope }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  program.configureOutput({
    writeOut: (text) => io.stdout(text),
    writeErr: (text) => io.stderr(text)
  });
  registerQualityCommands(program, io);
  await program.parseAsync([...args, '--project', root, '--json'], { from: 'user' });
  return {
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : undefined,
    parsed: JSON.parse(captured.text()) as Envelope
  };
}

function writeKb(root: string): void {
  const dir = join(root, 'kb');
  for (const [path, content] of Object.entries({
    'index.md': INDEX,
    'interfaces/profile.md': INTERFACE,
    'middleware/db.md': DB
  })) {
    const file = join(dir, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content, 'utf8');
  }
}

describe('peaks quality knowledge CLI', () => {
  const ws = withTmpWorkspacePerTest('peaks-knowledge-cli-');

  afterEach(() => {
    process.exitCode = undefined;
  });

  it('when the base is ready, should check it and exit 0', async () => {
    // given: a temp knowledge base
    // when: check runs
    // then: the status is ready and the exit is 0
    const root = ws().path;
    writeKb(root);
    const { exitCode, parsed } = await runJson(root, [
      'quality',
      'knowledge',
      'check',
      '--dir',
      'kb'
    ]);
    expect(exitCode).toBe(0);
    expect(parsed.data?.status).toBe('ready');
  });

  it('when a scenario matches a keyword, should return the doc', async () => {
    // given: a ready base and a profile scenario
    // when: match runs
    // then: the interface doc is returned
    const root = ws().path;
    writeKb(root);
    const { exitCode, parsed } = await runJson(root, [
      'quality',
      'knowledge',
      'match',
      '--scenario',
      'update the profile display name',
      '--dir',
      'kb'
    ]);
    expect(exitCode).toBe(0);
    expect(parsed.data?.matched?.map((doc) => doc.path)).toContain('interfaces/profile.md');
  });

  it('when no keyword matches, should exit 2 with the ask', async () => {
    // given: a ready base and an unrelated scenario
    // when: match runs
    // then: exit 2 with the plain-language ask, never a fabricated doc
    const root = ws().path;
    writeKb(root);
    const { exitCode, parsed } = await runJson(root, [
      'quality',
      'knowledge',
      'match',
      '--scenario',
      'send an invoice reminder',
      '--dir',
      'kb'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.ok).toBe(false);
    expect(parsed.code).toBe('QUALITY_KNOWLEDGE_NOT_RUN');
    expect(parsed.message).toContain("don't have that knowledge");
  });

  it('when generation requires a missing knowledge directory, should exit 2', async () => {
    // given: a requirement and a --knowledge path that does not exist
    // when: generate runs
    // then: it stops before generating with the knowledge code
    const root = ws().path;
    writeFileSync(join(root, 'req.md'), '# Profile update\n\nMaximum length 30.\n', 'utf8');
    const { exitCode, parsed } = await runJson(root, [
      'quality',
      'testcases',
      'generate',
      '--input',
      'req.md',
      '--knowledge',
      'missing-kb'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('QUALITY_KNOWLEDGE_NOT_RUN');
    expect(parsed.data?.evidencePath).toBeUndefined();
  });

  it('when generation uses a ready knowledge base, should record the match in evidence', async () => {
    // given: a requirement that routes to the profile doc and a ready base
    // when: generate runs with --knowledge
    // then: exit 0 and the evidence carries the matched doc
    const root = ws().path;
    writeKb(root);
    writeFileSync(
      join(root, 'req.md'),
      '# Profile update\n\nPOST /v1/profile\nMaximum length 30 characters.\nstates: draft, active, archived\n',
      'utf8'
    );
    const { exitCode, parsed } = await runJson(root, [
      'quality',
      'testcases',
      'generate',
      '--input',
      'req.md',
      '--knowledge',
      'kb'
    ]);
    expect(exitCode).toBe(0);
    const evidence = JSON.parse(
      readFileSync(join(root, parsed.data?.evidencePath ?? ''), 'utf8')
    ) as {
      knowledge?: { status: string };
    };
    expect(evidence.knowledge?.status).toBe('ready');
  });
});
