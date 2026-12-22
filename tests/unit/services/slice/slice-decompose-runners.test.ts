// tests/unit/services/slice/slice-decompose-runners.test.ts
//
// `defaultCodegraphRunner()`: query/affected/status parsing, tolerating odd
// upstream rows, malformed JSON fallbacks, and the ENOENT -> npx fallback
// path through the injected child-process/resolver seams.
//
// Dimensions: behavior, render (returned envelope shapes), integration
// (mock child-process spawn boundary), a11y (structured fallback values).

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
vi.mock('../../../../src/services/lint/npx-resolver.js', () => ({
  resolveNpxInvocation: vi.fn()
}));
vi.mock('../../../../src/services/web/daemon-supervisor.js', () => ({
  cliEntryPath: vi.fn(() => '/fake/cli/index.ts'),
  interpreterArgs: vi.fn((entry: string) => ['--fake-loader', entry])
}));
vi.mock('../../../../src/shared/json-parse.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../src/shared/json-parse.js')>();
  return { ...actual, parseJson: vi.fn(actual.parseJson) };
});

const { execFileSync } = await import('node:child_process');
const { resolveNpxInvocation } = await import('../../../../src/services/lint/npx-resolver.js');
const { cliEntryPath, interpreterArgs } =
  await import('../../../../src/services/web/daemon-supervisor.js');
const { parseJson } = await import('../../../../src/shared/json-parse.js');
const { defaultCodegraphRunner } =
  await import('../../../../src/services/slice/slice-decompose-runners.js');

import { declareDimensions } from '../../_setup/4dim-template.js';

declareDimensions('tests/unit/services/slice/slice-decompose-runners.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const execMock = vi.mocked(execFileSync);
const npxMock = vi.mocked(resolveNpxInvocation);
const parseJsonMock = vi.mocked(parseJson);
const cliEntryMock = vi.mocked(cliEntryPath);
const interpreterMock = vi.mocked(interpreterArgs);

function stdoutOf(value: unknown): never {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return Buffer.from(text) as never;
}

function execReturns(value: unknown): void {
  execMock.mockReturnValue(stdoutOf(value));
}

function execThrows(code: string): void {
  execMock.mockImplementationOnce(() => {
    throw Object.assign(new Error(`spawn failed: ${code}`), { code });
  });
}

function lastExecCall(): { command: string; args: string[]; options: Record<string, unknown> } {
  const calls = execMock.mock.calls;
  const call = calls[calls.length - 1] as unknown as [string, string[], Record<string, unknown>];
  return { command: call[0], args: [...call[1]], options: call[2] };
}

beforeEach(() => {
  execMock.mockReset();
  npxMock.mockReset();
  parseJsonMock.mockClear();
  cliEntryMock.mockClear();
  interpreterMock.mockClear();
});

describe('(behavior) queryCodegraph through defaultCodegraphRunner', () => {
  it('when codegraph query returns hits, should map node fields and filter empty file paths', async () => {
    // given: a query response with two valid hits, one empty filePath and one non-node entry
    // when: query is called with a project path containing spaces
    // then: mapped hits keep node fields, default score to 0 and drop empties
    const rows = [
      { node: { id: 'fn:1', kind: 'function', name: 'alpha', filePath: 'src/a.ts' }, score: 0.9 },
      { node: { id: 'fn:2', kind: 'class', name: 'Beta', filePath: 'src/b.ts' } },
      { node: { id: 'fn:3', kind: 'function', name: 'empty', filePath: '' } },
      { other: true }
    ];
    execReturns(rows);
    const runner = defaultCodegraphRunner();
    const hits = await runner.query('alpha', '/proj with space');
    expect(hits).toEqual([
      { id: 'fn:1', kind: 'function', name: 'alpha', filePath: 'src/a.ts', score: 0.9 },
      { id: 'fn:2', kind: 'class', name: 'Beta', filePath: 'src/b.ts', score: 0 }
    ]);
    expect(cliEntryMock).toHaveBeenCalledTimes(1);
    expect(interpreterMock).toHaveBeenCalledWith('/fake/cli/index.ts');
    const call = lastExecCall();
    expect(call.command).toBe(process.execPath);
    expect(call.args).toEqual([
      '--fake-loader',
      '/fake/cli/index.ts',
      'codegraph',
      'query',
      'alpha',
      '--json',
      '--project',
      '/proj with space'
    ]);
    expect(call.options).toMatchObject({
      cwd: '/proj with space',
      timeout: 60_000,
      maxBuffer: 32 * 1024 * 1024,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
  });

  it('when upstream rows carry unusual values, should coerce them and drop malformed entries', async () => {
    // given: a crafted parsed array with null/primitive entries and odd node field types
    // when: query parses the crafted rows
    // then: malformed entries are dropped and coercions cover each JSON value kind
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    const crafted: unknown[] = [
      null,
      42,
      'text',
      { other: 1 },
      { node: null },
      { node: { id: 10n, kind: Symbol('kind'), name: () => 'fn', filePath: 'src/big.ts' } },
      {
        node: { id: circular, kind: null, name: 42, filePath: 'src/obj.ts' },
        score: '2.5'
      },
      { node: { id: true, kind: false, name: 'n', filePath: { a: 1 } }, score: 3 },
      {
        node: {
          id: { toJSON: () => undefined },
          kind: 'file',
          name: 'tojson',
          filePath: 'src/tojson.ts'
        }
      },
      { node: { id: 'drop', kind: 'function', name: 'empty', filePath: '' } }
    ];
    parseJsonMock.mockReturnValueOnce(crafted as never);
    execReturns('ignored-by-stubbed-parse');
    const runner = defaultCodegraphRunner();
    const hits = await runner.query('text', '/proj');
    expect(hits).toEqual([
      { id: '10', kind: 'Symbol(kind)', name: '', filePath: 'src/big.ts', score: 0 },
      { id: '', kind: 'unknown', name: '42', filePath: 'src/obj.ts', score: 2.5 },
      { id: 'true', kind: 'false', name: 'n', filePath: '{"a":1}', score: 3 },
      { id: '', kind: 'file', name: 'tojson', filePath: 'src/tojson.ts', score: 0 }
    ]);
  });

  it('when query output is malformed or spawn fails, should return an empty hit list', async () => {
    // given: a runner whose spawn returns broken JSON, wrong-shape JSON, then throws
    // when: each query call runs
    // then: every failure collapses to an empty hit list without invoking the npx fallback
    const runner = defaultCodegraphRunner();
    execReturns('not-json');
    expect(await runner.query('a', '/p')).toEqual([]);
    execReturns({ not: 'an array' });
    expect(await runner.query('a', '/p')).toEqual([]);
    execMock.mockReset();
    execThrows('EACCES');
    expect(await runner.query('a', '/p')).toEqual([]);
    expect(npxMock).not.toHaveBeenCalled();
  });

  it('when the peaks CLI spawn hits ENOENT, should retry through the npx resolver without project flags', async () => {
    // given: the first spawn throws ENOENT and the fallback npx spawn succeeds
    // when: query runs and falls back to the npx invocation
    // then: the resolver receives the args with --project and its value dropped
    execMock.mockClear();
    execMock.mockImplementationOnce(() => {
      throw Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' });
    });
    execReturns([{ node: { id: '1', kind: 'file', name: 'a', filePath: 'src/a.ts' }, score: 1 }]);
    npxMock.mockReturnValue({
      command: 'npx',
      args: ['codegraph', 'query', 'alpha', '--json'],
      baseEnv: { PATH: '/bin' }
    });
    const runner = defaultCodegraphRunner();
    const hits = await runner.query('alpha', '/proj with space');
    expect(hits).toEqual([{ id: '1', kind: 'file', name: 'a', filePath: 'src/a.ts', score: 1 }]);
    expect(npxMock).toHaveBeenCalledWith(['codegraph', 'query', 'alpha', '--json']);
    expect(execMock).toHaveBeenCalledTimes(2);
    const second = lastExecCall();
    expect(second.command).toBe('npx');
    expect(second.args).toEqual(['codegraph', 'query', 'alpha', '--json']);
    expect(second.options.env).toEqual({ PATH: '/bin' });
    expect(second.options.cwd).toBe('/proj with space');
  });

  it('when fallback args contain an inline --project= spelling, should drop it too', async () => {
    // given: a query text that begins with --project= and an ENOENT first spawn
    // when: query runs with the inline spelling in the argv
    // then: the inline project option and the separate pair are both filtered out
    execMock.mockImplementationOnce(() => {
      throw Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' });
    });
    execReturns([]);
    npxMock.mockReturnValue({
      command: 'npx',
      args: ['codegraph', 'query', '--json'],
      baseEnv: {}
    });
    const runner = defaultCodegraphRunner();
    await runner.query('--project=inline', '/p');
    expect(npxMock).toHaveBeenCalledWith(['codegraph', 'query', '--json']);
  });

  it('when the fallback spawn also fails, should return an empty hit list', async () => {
    // given: the first spawn returns ENOENT and the resolver fallback spawn throws
    // when: query runs through both failure paths
    // then: the outer catch collapses the failure to an empty result
    execThrows('ENOENT');
    execThrows('EACCES');
    npxMock.mockReturnValue({ command: 'npx', args: ['codegraph'], baseEnv: {} });
    const runner = defaultCodegraphRunner();
    const hits = await runner.query('alpha', '/p');
    expect(hits).toEqual([]);
    expect(npxMock).toHaveBeenCalledTimes(1);
  });
});

describe('(render) affectedCodegraph result envelope', () => {
  it('when codegraph affected returns full or partial fields, should apply defaults', async () => {
    // given: responses with all fields, no fields, and only affected/total fields
    // when: affected is called for each response
    // then: supplied fields are verbatim and missing fields fall back to input/empty/zero
    const runner = defaultCodegraphRunner();
    execReturns({
      changedFiles: ['a.ts'],
      affectedTests: ['a.test.ts'],
      totalDependentsTraversed: 7
    });
    expect(await runner.affected(['a.ts', 'b.ts'], '/proj')).toEqual({
      changedFiles: ['a.ts'],
      affectedTests: ['a.test.ts'],
      totalDependentsTraversed: 7
    });
    const call = lastExecCall();
    expect(call.args.slice(2)).toEqual([
      'codegraph',
      'affected',
      'a.ts',
      'b.ts',
      '--json',
      '--project',
      '/proj'
    ]);
    expect(call.options.cwd).toBe('/proj');
    execReturns({});
    expect(await runner.affected(['a.ts'], '/proj')).toEqual({
      changedFiles: ['a.ts'],
      affectedTests: [],
      totalDependentsTraversed: 0
    });
    execReturns({ affectedTests: ['x.test.ts'], totalDependentsTraversed: 2 });
    expect(await runner.affected(['a.ts'], '/proj')).toEqual({
      changedFiles: ['a.ts'],
      affectedTests: ['x.test.ts'],
      totalDependentsTraversed: 2
    });
  });

  it('when affected output is invalid JSON, wrong shape or spawn fails, should fall back to inputs', async () => {
    // given: a runner whose affected spawn yields invalid JSON, bad schema, then throws
    // when: affected is called for each failure
    // then: every failure falls back to the input files with empty tests and zero dependents
    const runner = defaultCodegraphRunner();
    const fallback = { changedFiles: ['x.ts'], affectedTests: [], totalDependentsTraversed: 0 };
    execReturns('{bad');
    expect(await runner.affected(['x.ts'], '/p')).toEqual(fallback);
    execReturns({ changedFiles: 'not-an-array' });
    expect(await runner.affected(['x.ts'], '/p')).toEqual(fallback);
    execMock.mockReset();
    execThrows('EACCES');
    expect(await runner.affected(['x.ts'], '/p')).toEqual(fallback);
  });
});

describe('(integration) statusCodegraph parsing through child-process mock', () => {
  it('when status reports nodes, edges and db size, should parse all three values', async () => {
    // given: status stdout with thousands separators and a decimal MB size
    // when: status is queried
    // then: the counts are parsed and marked indexed
    execReturns('Nodes: 1,234\nEdges: 56\nDB Size: 3.5 MB\n');
    const runner = defaultCodegraphRunner();
    const result = await runner.status('/proj');
    expect(result).toEqual({
      indexed: true,
      nodes: 1234,
      edges: 56,
      dbMB: 3.5,
      freshness: 'indexed'
    });
    const call = lastExecCall();
    expect(call.args.slice(2)).toEqual(['codegraph', 'status', '--project', '/proj']);
  });

  it('when status omits Edges or DB Size lines, should default the missing counts to zero', async () => {
    // given: a status stdout with only a Nodes line, then one with Nodes and Edges
    // when: status is queried for each output
    // then: missing Edges and DB Size default to zero and indexing still reports indexed
    const runner = defaultCodegraphRunner();
    execReturns('Nodes: 42\n');
    expect(await runner.status('/proj')).toEqual({
      indexed: true,
      nodes: 42,
      edges: 0,
      dbMB: 0,
      freshness: 'indexed'
    });
    execReturns('Nodes: 7\nEdges: 8\n');
    expect(await runner.status('/proj')).toEqual({
      indexed: true,
      nodes: 7,
      edges: 8,
      dbMB: 0,
      freshness: 'indexed'
    });
  });

  it('when status output lacks Nodes or spawn fails, should report an unindexed database', async () => {
    // given: stdout with no Nodes line, then a failing spawn
    // when: status is queried for each failure
    // then: both produce the unindexed shape with zero counts
    const runner = defaultCodegraphRunner();
    execReturns('Index is up to date\n');
    const unindexed = { indexed: false, nodes: 0, edges: 0, dbMB: 0, freshness: 'unindexed' };
    expect(await runner.status('/proj')).toEqual(unindexed);
    execMock.mockReset();
    execThrows('EACCES');
    expect(await runner.status('/proj')).toEqual(unindexed);
  });
});
