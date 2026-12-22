// tests/unit/cli/commands/quality-testcase-knowledge-generation.test.ts
//
// Knowledge-base branch coverage for `peaks quality testcases generate`:
// required missing directory, ready-but-no-keyword-match, explicit matching,
// default-path matching, optional mismatch, and empty-gap fallback messages.
// All filesystem work happens under os.tmpdir().
//
// Dimensions covered: behavior, integration.
// Omitted: render (the JSON evidence is parsed as data), a11y (same envelopes
// as the generate command test, which asserts plain output).

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { registerQualityCommands } from '../../../../src/cli/commands/quality-commands.js';

const knowledgeControl = vi.hoisted(() => ({
  report: null as null | Record<string, unknown>,
  match: null as null | Record<string, unknown>
}));

vi.mock('../../../../src/services/quality/quality-knowledge-load.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/quality/quality-knowledge-load.js')
    >();
  return {
    ...actual,
    loadKnowledge: (input: Parameters<typeof actual.loadKnowledge>[0]) =>
      (knowledgeControl.report ?? actual.loadKnowledge(input)) as ReturnType<
        typeof actual.loadKnowledge
      >,
    matchKnowledge: (report: Parameters<typeof actual.matchKnowledge>[0], text: string) =>
      (knowledgeControl.match ?? actual.matchKnowledge(report, text)) as ReturnType<
        typeof actual.matchKnowledge
      >
  };
});

declareDimensions(
  'tests/unit/cli/commands/quality-testcase-knowledge-generation.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the JSON evidence is parsed as data, not rendered' },
    { dim: 'a11y', reason: 'the same CLI envelopes are asserted in the generate command test' }
  ]
);

type Envelope = {
  ok: boolean;
  code?: string;
  message?: string;
  data?: { evidencePath?: string };
};

type KnowledgeEvidence = {
  knowledge?: { status?: string; matched?: Array<{ path: string }> } | null;
};

const REQUIREMENT = [
  '# Login API',
  '',
  'POST /login',
  '',
  'The username has a max length of 10 characters.',
  'states: draft, active, archived',
  '',
  'The UI page has a login form; performance latency matters.'
].join('\n');

const SECOND_REQUIREMENT = [
  '# Warehouse checks',
  '',
  'GET /inventory',
  '',
  'Maximum count 20 items.',
  'states: new, packed, shipped'
].join('\n');

const KB_INDEX = [
  '| keyword | doc |',
  '| --- | --- |',
  '| login, profile | interfaces/login.md |'
].join('\n');
const KB_DOC = [
  'kind: interface',
  '# Login service',
  '## Purpose',
  'Read the login form.',
  '## Input fields',
  '- username: string, required'
].join('\n');

const ws = withTmpWorkspacePerTest('peaks-testcase-knowledge-');

afterEach(() => {
  process.exitCode = undefined;
  knowledgeControl.report = null;
  knowledgeControl.match = null;
});

function writeAt(root: string, relativePath: string, content: string): void {
  const full = join(root, relativePath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, 'utf8');
}

function writeKb(root: string, dir: string): void {
  writeAt(root, join(dir, 'index.md'), KB_INDEX);
  writeAt(root, join(dir, 'interfaces', 'login.md'), KB_DOC);
}

async function runJson(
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
  await program.parseAsync([...args, '--json'], { from: 'user' });
  return {
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : undefined,
    parsed: JSON.parse(captured.text()) as Envelope
  };
}

function evidenceOf(root: string, evidencePath: string | undefined): KnowledgeEvidence {
  if (evidencePath === undefined) throw new Error('expected an evidence path');
  return JSON.parse(readFileSync(join(root, evidencePath), 'utf8')) as KnowledgeEvidence;
}

describe('(integration) knowledge base routes', () => {
  it('when a required knowledge directory is missing, should report knowledge not run', async () => {
    // given: a requirement and an explicit knowledge directory that does not exist
    // when: generate runs
    // then: the knowledge error carries the plain-language ask from the loader
    const root = ws().path;
    writeAt(root, 'req.md', REQUIREMENT);
    const { exitCode, parsed } = await runJson([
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
    expect(parsed.message).toContain("I don't have that knowledge yet");
  });

  it('when a required knowledge base has no matching keyword, should report knowledge not run', async () => {
    // given: a ready knowledge base whose keywords do not match the requirement
    // when: generate runs against the warehouse requirement
    // then: the no-route ask is surfaced as the knowledge error
    const root = ws().path;
    writeAt(root, 'req.md', SECOND_REQUIREMENT);
    writeKb(root, 'kb');
    const { exitCode, parsed } = await runJson([
      'quality',
      'testcases',
      'generate',
      '--input',
      'req.md',
      '--knowledge',
      'kb'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('QUALITY_KNOWLEDGE_NOT_RUN');
    expect(parsed.message).toContain('no index keyword matches the scenario');
  });

  it('when an explicit knowledge base matches, should record the match in evidence', async () => {
    // given: a ready knowledge base with a login route and a login requirement
    // when: generate runs with --knowledge
    // then: the evidence carries the matched knowledge status
    const root = ws().path;
    writeAt(root, 'req.md', REQUIREMENT);
    writeKb(root, 'kb');
    const { exitCode, parsed } = await runJson([
      'quality',
      'testcases',
      'generate',
      '--input',
      'req.md',
      '--knowledge',
      'kb'
    ]);
    expect(exitCode).toBe(0);
    const evidence = evidenceOf(root, parsed.data?.evidencePath);
    expect(evidence.knowledge?.status).toBe('ready');
    expect(evidence.knowledge?.matched?.map((doc) => doc.path)).toContain('interfaces/login.md');
  });

  it('when the default knowledge base matches, should use it automatically', async () => {
    // given: a ready knowledge base at the default project path
    // when: generate runs without a --knowledge flag
    // then: the requirement text matches the route and evidence records it
    const root = ws().path;
    writeAt(root, 'req.md', REQUIREMENT);
    writeKb(root, join('.peaks', 'quality', 'knowledge'));
    const { exitCode, parsed } = await runJson([
      'quality',
      'testcases',
      'generate',
      '--input',
      'req.md'
    ]);
    expect(exitCode).toBe(0);
    const evidence = evidenceOf(root, parsed.data?.evidencePath);
    expect(evidence.knowledge?.status).toBe('ready');
  });

  it('when the optional default knowledge base does not match, should proceed without it', async () => {
    // given: a ready default knowledge base with no route for the requirement
    // when: generate runs without a --knowledge flag
    // then: generation proceeds and the evidence knowledge is null
    const root = ws().path;
    writeAt(root, 'req.md', SECOND_REQUIREMENT);
    writeKb(root, join('.peaks', 'quality', 'knowledge'));
    const { parsed } = await runJson(['quality', 'testcases', 'generate', '--input', 'req.md']);
    const evidence = evidenceOf(root, parsed.data?.evidencePath);
    expect(evidence.knowledge).toBeNull();
  });

  it('when a loader returns empty gaps, should fall back to the default ask messages', async () => {
    // given: a not-ready report with no gaps and then a matching failure with no gaps
    // when: generate runs with a required knowledge flag in both cases
    // then: the default plain-language fallbacks are used
    const root = ws().path;
    writeAt(root, 'req.md', REQUIREMENT);
    knowledgeControl.report = { status: 'not-run', root: 'kb', docs: [], rules: [], gaps: [] };
    const first = await runJson([
      'quality',
      'testcases',
      'generate',
      '--input',
      'req.md',
      '--knowledge',
      'kb'
    ]);
    expect(first.parsed.code).toBe('QUALITY_KNOWLEDGE_NOT_RUN');
    expect(first.parsed.message).toBe('the knowledge base is not ready');

    knowledgeControl.report = { status: 'ready', root: 'kb', docs: [], rules: [], gaps: [] };
    knowledgeControl.match = { status: 'not-run', matched: [], keywords: [], gaps: [] };
    const second = await runJson([
      'quality',
      'testcases',
      'generate',
      '--input',
      'req.md',
      '--knowledge',
      'kb'
    ]);
    expect(second.parsed.code).toBe('QUALITY_KNOWLEDGE_NOT_RUN');
    expect(second.parsed.message).toBe('no knowledge matches the requirement');
  });
});
