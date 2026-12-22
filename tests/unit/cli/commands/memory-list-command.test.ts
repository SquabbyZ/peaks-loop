// tests/unit/cli/commands/memory-list-command.test.ts
//
// `peaks memory list` handler: index loading failures, kind filtering, empty
// notices, the opt-in --summary view, --pick fzf options/formatLine/parseLine
// branches and the project-root fallback.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

const control = vi.hoisted(() => ({
  pickedNames: null as null | string[],
  pickCalls: [] as Array<Record<string, unknown>>,
  loadError: null as unknown
}));

vi.mock('../../../../src/services/fuzzy-matching/fzf-pick-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/fuzzy-matching/fzf-pick-service.js')
    >();
  return {
    ...actual,
    pickFromList: async (options: {
      items: Array<{ name: string; kind: string; description: string }>;
      outputPath: string;
    }) => {
      control.pickCalls.push(options as unknown as Record<string, unknown>);
      const names = control.pickedNames;
      const picked =
        names === null ? options.items : options.items.filter((item) => names.includes(item.name));
      return { picked, outputPath: options.outputPath, fzfVersion: '0.50.0' };
    }
  };
});

vi.mock('../../../../src/services/memory/memory-search-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/memory/memory-search-service.js')
    >();
  return {
    ...actual,
    loadMemoryIndex: (projectRoot: string) => {
      if (control.loadError !== null) throw control.loadError;
      return actual.loadMemoryIndex(projectRoot);
    }
  };
});

import { runMemoryList } from '../../../../src/cli/commands/memory-list-command.js';
import type { MemoryListCommandOptions } from '../../../../src/cli/commands/memory-command-shared.js';
import type { MemoryIndexEntry } from '../../../../src/services/memory/memory-search-service.js';
import type { ProjectMemoryKind } from '../../../../src/services/memory/project-memory-service.js';

declareDimensions('tests/unit/cli/commands/memory-list-command.test.ts', [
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
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

const roots: string[] = [];
let savedExitCode: string | number | null | undefined;

function makeEntry(
  name: string,
  kind: ProjectMemoryKind,
  description = `${name} description`
): MemoryIndexEntry {
  return {
    name,
    kind,
    description,
    sourcePath: join('memory', `${name}.md`),
    sourceArtifact: null,
    updatedAt: '2026-01-01T00:00:00.000Z'
  };
}

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-memory-list-'));
  roots.push(root);
  return root;
}

function writeIndex(root: string, entries: readonly MemoryIndexEntry[]): void {
  const hot: Record<string, MemoryIndexEntry[]> = {};
  for (const entry of entries) {
    const list = hot[entry.kind] ?? [];
    list.push(entry);
    hot[entry.kind] = list;
  }
  const dir = join(root, '.peaks', 'memory');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'index.json'),
    JSON.stringify({
      version: 3,
      updatedAt: '2026-01-02T00:00:00.000Z',
      hot,
      cold: []
    }),
    'utf8'
  );
}

async function runList(options: MemoryListCommandOptions): Promise<{
  captured: CapturedIo;
  exitCode: number;
  envelope: Envelope;
}> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  await runMemoryList(io, options);
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  const envelope =
    options.json === true
      ? (JSON.parse(captured.stdout[0] as string) as Envelope)
      : ({} as Envelope);
  return { captured, exitCode, envelope };
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.pickedNames = null;
  control.pickCalls = [];
  control.loadError = null;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  control.pickedNames = null;
  control.pickCalls = [];
  control.loadError = null;
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

describe('(behavior) index loading failures', () => {
  it('when the memory index is missing, should emit INDEX_MISSING with the extract hint', async () => {
    // given: a temp project with no .peaks/memory/index.json
    // when: memory list runs with --json
    // then: INDEX_MISSING exits 1 with the projectRoot and the extract next action
    const root = makeProject();

    const run = await runList({ project: root, json: true });

    expect(run.exitCode).toBe(1);
    expect(run.envelope).toMatchObject({
      ok: false,
      command: 'memory.list',
      code: 'INDEX_MISSING',
      data: { projectRoot: resolve(root) },
      nextActions: ['Run `peaks memory extract` to build the index from memory/*.md files']
    });
    expect(run.envelope.message).toContain('memory index not found');
  });

  it('when the memory index is malformed, should surface INDEX_INVALID from the loader', async () => {
    // given: an index file containing invalid JSON
    // when: memory list runs with --json
    // then: the loader code is preserved and no code-specific action is added
    const root = makeProject();
    const dir = join(root, '.peaks', 'memory');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.json'), '{not-json', 'utf8');

    const run = await runList({ project: root, json: true });

    expect(run.exitCode).toBe(1);
    expect(run.envelope).toMatchObject({
      ok: false,
      command: 'memory.list',
      code: 'INDEX_INVALID',
      nextActions: []
    });
    expect(run.envelope.message).toContain('malformed memory index');
  });

  it('when the loader throws an error without a code, should fall back to MEMORY_LIST_FAILED', async () => {
    // given: the index loader overridden to throw a plain Error
    // when: memory list runs with --json
    // then: the fallback code is used and exit is 1
    const root = makeProject();
    control.loadError = new Error('unexpected loader failure');

    const run = await runList({ project: root, json: true });

    expect(run.exitCode).toBe(1);
    expect(run.envelope).toMatchObject({
      ok: false,
      command: 'memory.list',
      code: 'MEMORY_LIST_FAILED',
      message: 'unexpected loader failure'
    });
    expect(run.envelope.data).toEqual({ projectRoot: resolve(root) });
  });
});

describe('(behavior) listing and kind filtering', () => {
  it('when no kind filter is given, should list every entry with a null kindFilter', async () => {
    // given: an index with a decision and a rule entry
    // when: memory list runs with --json
    // then: the full entry array is returned, no picked keys appear and no notices fire
    const root = makeProject();
    const decision = makeEntry('mem-decision', 'decision');
    const rule = makeEntry('mem-rule', 'rule');
    writeIndex(root, [decision, rule]);

    const run = await runList({ project: root, json: true });

    expect(run.exitCode).toBe(0);
    expect(run.envelope).toMatchObject({
      ok: true,
      command: 'memory.list',
      data: {
        indexPath: join(resolve(root), '.peaks', 'memory', 'index.json'),
        version: 3,
        updatedAt: '2026-01-02T00:00:00.000Z',
        total: 2,
        kindFilter: null,
        entries: [decision, rule]
      },
      nextActions: []
    });
    expect('picked' in run.envelope.data).toBe(false);
  });

  it('when a valid kind is supplied, should filter entries and echo the kindFilter', async () => {
    // given: an index with a decision and a rule entry
    // when: memory list runs with --kind decision
    // then: only the decision entry is returned and total matches the filtered count
    const root = makeProject();
    const decision = makeEntry('mem-decision', 'decision');
    const rule = makeEntry('mem-rule', 'rule');
    writeIndex(root, [decision, rule]);

    const run = await runList({ project: root, kind: 'decision', json: true });

    expect(run.envelope.data).toMatchObject({
      total: 1,
      kindFilter: 'decision',
      entries: [decision]
    });
  });

  it('when an unknown kind is supplied, should ignore the filter and list all entries', async () => {
    // given: an index with two entries and a kind outside the vocabulary
    // when: memory list runs with --kind bogus
    // then: kindFilter is null and all entries are returned
    const root = makeProject();
    writeIndex(root, [makeEntry('mem-decision', 'decision'), makeEntry('mem-rule', 'rule')]);

    const run = await runList({ project: root, kind: 'bogus', json: true });

    expect(run.envelope.data).toMatchObject({ total: 2, kindFilter: null });
  });

  it('when the filtered result is empty, should add the no-entries notice', async () => {
    // given: an index with a decision entry and a rule kind filter
    // when: memory list runs with --kind rule
    // then: entries stay empty and the no-match notice is emitted
    const root = makeProject();
    writeIndex(root, [makeEntry('mem-decision', 'decision')]);

    const run = await runList({ project: root, kind: 'rule', json: true });

    expect(run.envelope.data).toMatchObject({ total: 0, entries: [], kindFilter: 'rule' });
    expect(run.envelope.nextActions).toEqual([
      'No entries match; run `peaks memory extract` to build the index from memory/*.md files.'
    ]);
  });
});

describe('(behavior) --summary view', () => {
  it('when --summary is passed, should emit bounded names without a picked section', async () => {
    // given: a filtered index with two rule entries
    // when: memory list runs with --summary and --kind rule
    // then: the summary view carries count and name labels and no picked fields
    const root = makeProject();
    writeIndex(root, [
      makeEntry('mem-decision', 'decision'),
      makeEntry('mem-rule-one', 'rule'),
      makeEntry('mem-rule-two', 'rule')
    ]);

    const run = await runList({ project: root, kind: 'rule', summary: true, json: true });

    expect(run.exitCode).toBe(0);
    const data = run.envelope.data;
    expect(data).toMatchObject({
      view: 'summary',
      total: 2,
      kindFilter: 'rule',
      entries: { count: 2, names: ['mem-rule-one (rule)', 'mem-rule-two (rule)'] }
    });
    expect('picked' in data).toBe(false);
    expect('pickedOutputPath' in data).toBe(false);
  });
});

describe('(integration) --pick branch and fzf option wiring', () => {
  it('when --pick is enabled, should pass items, formatLine, parseLine and fzf bin to pickFromList', async () => {
    // given: a deterministic index and one picked entry name
    // when: memory list runs with --pick, --kind and --fzf-bin
    // then: the picker receives the filtered entries and custom bin, and the envelope echoes picked data
    const root = makeProject();
    const decision = makeEntry(
      'mem-decision',
      'decision',
      'a long decision description that exceeds the sixty character preview limit for sure'
    );
    const rule = makeEntry('mem-rule', 'rule');
    writeIndex(root, [decision, rule]);
    control.pickedNames = ['mem-decision'];

    const run = await runList({
      project: root,
      kind: 'decision',
      pick: true,
      fzfBin: '/custom/fzf',
      json: true
    });

    expect(run.exitCode).toBe(0);
    expect(control.pickCalls).toHaveLength(1);
    const call = control.pickCalls[0] as {
      items: MemoryIndexEntry[];
      outputPath: string;
      meta: Record<string, unknown>;
      fzfBin?: string;
      projectRoot: string;
      multi: boolean;
      prompt: string;
      formatLine: (entry: MemoryIndexEntry) => string;
      parseLine: (line: string) => MemoryIndexEntry | null;
    };
    const expectedOutput = join(resolve(root), '.peaks', 'memory', 'picked.json');
    expect(call.items).toEqual([decision]);
    expect(call.outputPath).toBe(expectedOutput);
    expect(call.meta).toEqual({ kindFilter: 'decision', totalCandidates: 1 });
    expect(call.fzfBin).toBe('/custom/fzf');
    expect(call.projectRoot).toBe(resolve(root));
    expect(call.multi).toBe(true);
    expect(call.prompt).toBe('memory> ');
    expect(call.formatLine(decision)).toBe(
      `mem-decision | decision | ${decision.description.slice(0, 60)}`
    );
    expect(call.parseLine('mem-decision | decision | preview')).toEqual(decision);
    expect(call.parseLine(' | decision | preview')).toBeNull();
    expect(call.parseLine('unknown | decision | preview')).toBeNull();
    expect(call.parseLine('')).toBeNull();

    expect(run.envelope.data).toMatchObject({
      total: 1,
      kindFilter: 'decision',
      entries: [decision],
      picked: [decision],
      pickedOutputPath: expectedOutput,
      fzfVersion: '0.50.0'
    });
    expect(run.envelope.nextActions).toEqual([`Picked 1 entr(ies); written to ${expectedOutput}`]);
  });

  it('when --pick and --summary are combined without --fzf-bin, should omit fzfBin and summarize picked', async () => {
    // given: two entries, one selected, --summary and --pick with no custom fzf bin
    // when: memory list runs with --json
    // then: the picker gets no fzfBin key and the summary includes picked labels and path
    const root = makeProject();
    const decision = makeEntry('mem-decision', 'decision');
    const rule = makeEntry('mem-rule', 'rule');
    writeIndex(root, [decision, rule]);
    control.pickedNames = ['mem-decision'];

    const run = await runList({ project: root, pick: true, summary: true, json: true });

    expect(run.exitCode).toBe(0);
    const call = control.pickCalls[0] as Record<string, unknown>;
    expect('fzfBin' in call).toBe(false);
    const expectedOutput = join(resolve(root), '.peaks', 'memory', 'picked.json');
    expect(run.envelope.data).toMatchObject({
      view: 'summary',
      total: 2,
      kindFilter: null,
      entries: { count: 2, names: ['mem-decision (decision)', 'mem-rule (rule)'] },
      picked: { count: 1, names: ['mem-decision (decision)'] },
      pickedOutputPath: expectedOutput,
      fzfVersion: '0.50.0'
    });
    expect(run.envelope.nextActions).toEqual([`Picked 1 entr(ies); written to ${expectedOutput}`]);
  });

  it('when an empty index is picked, should emit both the picked and empty notices', async () => {
    // given: an index with no entries and --pick enabled
    // when: memory list runs with --json
    // then: the picker still writes an empty artifact and both next actions appear in order
    const root = makeProject();
    writeIndex(root, []);

    const run = await runList({ project: root, pick: true, json: true });

    expect(run.exitCode).toBe(0);
    const call = control.pickCalls[0] as { meta: Record<string, unknown>; items: unknown[] };
    expect(call.items).toEqual([]);
    expect(call.meta).toEqual({ kindFilter: null, totalCandidates: 0 });
    const expectedOutput = join(resolve(root), '.peaks', 'memory', 'picked.json');
    expect(run.envelope.data).toMatchObject({
      total: 0,
      entries: [],
      picked: [],
      pickedOutputPath: expectedOutput,
      fzfVersion: '0.50.0'
    });
    expect(run.envelope.nextActions).toEqual([
      `Picked 0 entr(ies); written to ${expectedOutput}`,
      'No entries match; run `peaks memory extract` to build the index from memory/*.md files.'
    ]);
  });
});

describe('(integration) project-root fallback', () => {
  it('when project is omitted in an empty workspace, should resolve to cwd', async () => {
    // given: a temp workspace used as cwd holding a minimal memory index
    // when: memory list runs without --project
    // then: the snapshot indexPath is rooted at the cwd
    const ws: TmpWorkspace = useTmpWorkspace('peaks-memory-list-cwd-');
    try {
      writeIndex(ws.path, []);
      const run = await runList({ json: true });

      expect(run.exitCode).toBe(0);
      expect(run.envelope.data.indexPath).toBe(join(ws.path, '.peaks', 'memory', 'index.json'));
    } finally {
      cleanupTmpWorkspace();
    }
  });
});

describe('(render) and (a11y) human output', () => {
  it('when memory list succeeds without --json, should print pretty data to stdout', async () => {
    // given: an index with one entry
    // when: memory list runs without --json
    // then: stdout contains the data block and stderr stays empty
    const root = makeProject();
    writeIndex(root, [makeEntry('mem-decision', 'decision')]);

    const run = await runList({ project: root });

    expect(run.exitCode).toBe(0);
    expect(run.captured.stderr).toEqual([]);
    expect(run.captured.text()).toContain('"total": 1');
    expect(run.captured.text()).toContain('"name": "mem-decision"');
  });

  it('when the index is missing without --json, should print the code and hint on stderr', async () => {
    // given: a temp project with no memory index
    // when: memory list runs without --json
    // then: stderr carries INDEX_MISSING and its next action with empty stdout
    const root = makeProject();

    const run = await runList({ project: root });

    expect(run.exitCode).toBe(1);
    expect(run.captured.stdout).toEqual([]);
    expect(run.captured.stderrText()).toContain('INDEX_MISSING:');
    expect(run.captured.stderrText()).toContain(
      '- Run `peaks memory extract` to build the index from memory/*.md files'
    );
  });
});
