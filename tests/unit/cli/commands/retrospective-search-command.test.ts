// tests/unit/cli/commands/retrospective-search-command.test.ts
//
// `peaks retrospective search`: filter predicates, option forwarding, envelope
// rendering and the failure envelope for INDEX_MISSING / EMPTY_QUERY / generic
// errors. Driven through the registered Commander command plus the exported
// `runRetrospectiveSearch` handler.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Command } from 'commander';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

const control = vi.hoisted(() => ({
  throwError: null as Error | null
}));

vi.mock(
  '../../../../src/services/retrospective/retrospective-search-service.js',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('../../../../src/services/retrospective/retrospective-search-service.js')
      >();
    return {
      ...actual,
      searchRetrospective: (input: Parameters<typeof actual.searchRetrospective>[0]) => {
        if (control.throwError !== null) throw control.throwError;
        return actual.searchRetrospective(input);
      }
    };
  }
);

import {
  registerRetrospectiveSearchCommand,
  runRetrospectiveSearch
} from '../../../../src/cli/commands/retrospective-search-command.js';
import type { RetrospectiveEntry } from '../../../../src/services/retrospective/retrospective-index.js';

declareDimensions('tests/unit/cli/commands/retrospective-search-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data?: Record<string, unknown>;
  nextActions: string[];
  warnings: string[];
};

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-retro-search-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.throwError = null;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  control.throwError = null;
  cleanupTmpWorkspace();
});

function entry(overrides: Partial<RetrospectiveEntry>): RetrospectiveEntry {
  return {
    id: 'retro-1',
    sessionId: 'sess-1',
    type: 'feature',
    title: 'Terminal discovery',
    summary: 'Added cross-terminal discovery.',
    outcome: 'shipped',
    keyDecisions: [],
    lessonsLearned: 0,
    artifactPaths: [],
    updatedAt: '2026-12-20T10:00:00.000Z',
    ...overrides
  };
}

function writeIndex(entries: RetrospectiveEntry[]): void {
  const dir = join(ws.path, '.peaks', 'retrospective');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'index.json'),
    JSON.stringify({ version: 1, updatedAt: '2026-12-20T00:00:00.000Z', entries }),
    'utf8'
  );
}

function defaultEntries(): RetrospectiveEntry[] {
  return [
    entry({}),
    entry({
      id: 'retro-2',
      sessionId: 'sess-2',
      type: 'bugfix',
      title: 'Terminal lock fix',
      summary: 'Fixed terminal lock bug.',
      outcome: 'blocked'
    })
  ];
}

async function runSearch(
  args: readonly string[]
): Promise<{ envelope: Envelope; stdout: string; stderr: string; exitCode: number }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  registerRetrospectiveSearchCommand(program, io);
  await program.parseAsync(['search', ...args], { from: 'user' });
  const stdout = captured.text();
  return {
    envelope:
      stdout.trim().startsWith('{') && stdout.includes('"command"')
        ? (JSON.parse(stdout) as Envelope)
        : {
            ok: true,
            command: '',
            data: JSON.parse(stdout) as Record<string, unknown>,
            nextActions: [],
            warnings: []
          },
    stdout,
    stderr: captured.stderrText(),
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

describe('(behavior) retrospective search filters', () => {
  it('when no optional filters are supplied, should pass only the query and cwd project root', async () => {
    // given: an index with two entries and the workspace as cwd
    // when: search runs with --json and no --project/--type/--outcome/--limit
    // then: both entries match and the resolved project root is the cwd workspace
    writeIndex(defaultEntries());
    const result = await runSearch(['terminal', '--json']);
    expect(result.exitCode).toBe(0);
    expect(result.envelope.ok).toBe(true);
    expect(result.envelope.command).toBe('retrospective.search');
    expect(result.envelope.data).toMatchObject({
      query: 'terminal',
      total: 2,
      warnings: []
    });
    expect((result.envelope.data?.['matches'] as unknown[]).length).toBe(2);
  });

  it('when valid type, outcome, limit and project options are supplied, should compose every filter', async () => {
    // given: an index holding one feature/shipped and one bugfix/blocked entry
    // when: search asks for type=bugfix, outcome=blocked, limit=1 and an explicit project
    // then: only the matching bugfix entry is returned with the numeric limit applied
    writeIndex(defaultEntries());
    const result = await runSearch([
      'terminal',
      '--type',
      'bugfix',
      '--outcome',
      'blocked',
      '--limit',
      '1',
      '--project',
      ws.path,
      '--json'
    ]);
    expect(result.exitCode).toBe(0);
    expect(result.envelope.ok).toBe(true);
    expect(result.envelope.data?.['total']).toBe(1);
    const matches = result.envelope.data?.['matches'] as Array<{
      id: string;
      type: string;
      outcome: string;
    }>;
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({ id: 'retro-2', type: 'bugfix', outcome: 'blocked' });
  });

  it('when invalid type and outcome values are supplied, should ignore them and render human output', async () => {
    // given: an index with two entries and no --json flag
    // when: search passes unknown type/outcome vocabularies and a project path
    // then: both filters drop out, both entries match, and data is printed without a failure code
    writeIndex(defaultEntries());
    const result = await runSearch([
      'terminal',
      '--type',
      'not-a-type',
      '--outcome',
      'not-an-outcome',
      '--project',
      ws.path
    ]);
    expect(result.exitCode).toBe(0);
    expect(result.envelope.ok).toBe(true);
    expect(result.envelope.data?.['total']).toBe(2);
    expect(result.stderr).toBe('');
  });
});

describe('(a11y) retrospective search failures', () => {
  it('when the index is missing, should fail with INDEX_MISSING and a build-index suggestion', async () => {
    // given: a workspace with no retrospective index
    // when: search runs with --json
    // then: the failure envelope names INDEX_MISSING and tells the caller how to build the index
    const result = await runSearch(['terminal', '--project', ws.path, '--json']);
    expect(result.exitCode).toBe(1);
    expect(result.envelope).toMatchObject({
      ok: false,
      command: 'retrospective.search',
      code: 'INDEX_MISSING',
      nextActions: ['Build a retrospective index.json in .peaks/retrospective/'],
      data: { projectRoot: resolve(ws.path), query: 'terminal' }
    });
  });

  it('when the query is empty, should fail with EMPTY_QUERY and point at the index command', async () => {
    // given: a workspace with a valid index
    // when: search runs with an empty query string
    // then: the failure carries EMPTY_QUERY and the index-list suggestion
    writeIndex(defaultEntries());
    const result = await runSearch(['', '--project', ws.path, '--json']);
    expect(result.exitCode).toBe(1);
    expect(result.envelope).toMatchObject({
      ok: false,
      code: 'EMPTY_QUERY',
      nextActions: ['Use `peaks retrospective index` to list all entries']
    });
  });

  it('when search throws a plain error with no code, should fall back to RETROSPECTIVE_SEARCH_FAILED', async () => {
    // given: the search service throws an error without a structured code
    // when: runRetrospectiveSearch handles the failure with --json
    // then: the envelope uses the fallback code and has no suggestions
    writeIndex(defaultEntries());
    control.throwError = new Error('unexpected search boom');
    const { io, captured } = makeCapturedIo();
    runRetrospectiveSearch(io, { query: 'terminal', project: ws.path, json: true });
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(process.exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'retrospective.search',
      code: 'RETROSPECTIVE_SEARCH_FAILED',
      message: 'unexpected search boom',
      nextActions: [],
      data: { projectRoot: resolve(ws.path), query: 'terminal' }
    });
  });

  it('when the index JSON is malformed, should fail with INDEX_INVALID and no suggestions', async () => {
    // given: an index file containing invalid JSON
    // when: search runs against that project
    // then: the structured INDEX_INVALID code surfaces with exitCode 1
    const dir = join(ws.path, '.peaks', 'retrospective');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.json'), '{ not json', 'utf8');
    const result = await runSearch(['terminal', '--project', ws.path, '--json']);
    expect(result.exitCode).toBe(1);
    expect(result.envelope.code).toBe('INDEX_INVALID');
    expect(result.envelope.nextActions).toEqual([]);
    expect(result.envelope.message).toContain('malformed retrospective index');
  });
});
