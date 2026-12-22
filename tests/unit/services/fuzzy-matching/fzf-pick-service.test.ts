// tests/unit/services/fuzzy-matching/fzf-pick-service.test.ts
//
// Behavior, render, integration, and a11y coverage for the fzf binary pick
// service. `node:child_process` is mocked (no interactive fzf process is ever
// spawned); filesystem artifacts are written under os.tmpdir() and cleaned up.

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  MIN_FZF_VERSION,
  pickFromList,
  type FzfPickOptions
} from '../../../../src/services/fuzzy-matching/fzf-pick-service.js';

const execFileSyncMock = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFileSync: execFileSyncMock }));

declareDimensions('tests/unit/services/fuzzy-matching/fzf-pick-service.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Item = { id: string };
type Outcome = { value?: unknown; error?: unknown };

const roots: string[] = [];

function artifactPath(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-fzf-pick-'));
  roots.push(root);
  return join(root, 'nested', 'picked.json');
}

function baseOptions(outputPath: string): FzfPickOptions<Item> {
  return {
    items: [{ id: 'a' }, { id: 'b' }],
    formatLine: (item) => item.id,
    parseLine: (line) => ({ id: line.trim() }),
    outputPath,
    meta: { rid: 'r1' },
    projectRoot: process.cwd()
  };
}

function readArtifact(outputPath: string): Record<string, unknown> {
  return JSON.parse(readFileSync(outputPath, 'utf8')) as Record<string, unknown>;
}

function mockFzf(version: Outcome, pick: Outcome = { value: '' }): void {
  execFileSyncMock.mockReset();
  execFileSyncMock.mockImplementation((_bin: string, args: readonly string[]) => {
    const outcome = args[0] === '--version' ? version : pick;
    if ('error' in outcome) throw outcome.error;
    return outcome.value;
  });
}

beforeEach(() => {
  execFileSyncMock.mockReset();
});

afterEach(() => {
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

describe('fzf-pick-service — behavior', () => {
  it('when no items are supplied, should write an empty artifact without spawning picker', async () => {
    // given: an empty item list and a mocked fzf version response
    // when: pickFromList runs
    // then: no picker spawn occurs, the formatLine hook is untouched, and picks are empty
    const outputPath = artifactPath();
    const formatLine = vi.fn((item: Item) => item.id);
    mockFzf({ value: '0.44.0\n' });
    const result = await pickFromList({ ...baseOptions(outputPath), items: [], formatLine });
    expect(result).toEqual({ picked: [], outputPath, fzfVersion: '0.44.0' });
    expect(execFileSyncMock).toHaveBeenCalledTimes(1);
    expect(formatLine).not.toHaveBeenCalled();
    expect(readArtifact(outputPath).picked).toEqual([]);
  });

  it('when the picker returns lines, should drop blanks, nulls, and duplicates', async () => {
    // given: stdout with blank lines, an unparseable line, and duplicate ids
    // when: pickFromList runs with a parseLine that drops "null"
    // then: only unique parseable items remain in first-seen order
    const outputPath = artifactPath();
    mockFzf({ value: '0.44.0' }, { value: 'a\n\n b \nnull\nb\na\n' });
    const result = await pickFromList({
      ...baseOptions(outputPath),
      parseLine: (line) => (line.trim() === 'null' ? null : { id: line.trim() })
    });
    expect(result.picked).toEqual([{ id: 'a' }, { id: 'b' }]);
  });

  it('when overrideStdin is provided, should parse it without spawning fzf picker', async () => {
    // given: an override stdin payload and a mocked version response
    // when: pickFromList runs
    // then: only the version probe is executed and picks come from the override
    const outputPath = artifactPath();
    mockFzf({ value: '0.39.0' });
    const result = await pickFromList({
      ...baseOptions(outputPath),
      overrideStdin: 'b\n'
    });
    expect(result.picked).toEqual([{ id: 'b' }]);
    expect(execFileSyncMock).toHaveBeenCalledTimes(1);
  });

  it('when picker exits with status 130, should resolve with empty picks', async () => {
    // given: the picker throws the Esc exit status object
    // when: pickFromList runs
    // then: the call resolves, not throws, and writes an empty picked artifact
    const outputPath = artifactPath();
    mockFzf({ value: '0.44.0' }, { error: { status: 130 } });
    const result = await pickFromList(baseOptions(outputPath));
    expect(result.picked).toEqual([]);
    expect(readArtifact(outputPath).picked).toEqual([]);
  });

  it('when picker fails with another error, should propagate it and write nothing', async () => {
    // given: the picker throws a generic failure
    // when: pickFromList runs
    // then: the error propagates and no artifact is created
    const outputPath = artifactPath();
    mockFzf({ value: '0.44.0' }, { error: new Error('picker crashed') });
    await expect(pickFromList(baseOptions(outputPath))).rejects.toThrow('picker crashed');
    expect(existsSync(outputPath)).toBe(false);
  });

  it('when multi, prompt, and preview options are set, should pass matching fzf args', async () => {
    // given: multi disabled, a custom prompt, preview enabled, and two items
    // when: pickFromList runs
    // then: the picker receives the expected flags in order and formatted input
    const outputPath = artifactPath();
    mockFzf({ value: '0.44.0' }, { value: 'a\n' });
    await pickFromList({
      ...baseOptions(outputPath),
      multi: false,
      prompt: 'choose> ',
      preview: true
    });
    expect(execFileSyncMock).toHaveBeenNthCalledWith(
      1,
      'fzf',
      ['--version'],
      expect.objectContaining({ shell: false, windowsHide: true })
    );
    expect(execFileSyncMock).toHaveBeenNthCalledWith(
      2,
      'fzf',
      ['--no-multi', '--prompt=choose> ', '--preview', 'cat'],
      expect.objectContaining({
        input: 'a\nb',
        cwd: process.cwd(),
        shell: false,
        windowsHide: true,
        timeout: 60_000
      })
    );
  });

  it('when optional flags are omitted, should default to multi with the default prompt', async () => {
    // given: only required options with a custom fzfBin
    // when: pickFromList runs
    // then: --multi and the default prompt are passed and the custom binary is used
    const outputPath = artifactPath();
    mockFzf({ value: '0.44.0' }, { value: '' });
    await pickFromList({ ...baseOptions(outputPath), fzfBin: '/fake/fzf' });
    expect(execFileSyncMock).toHaveBeenNthCalledWith(
      2,
      '/fake/fzf',
      ['--multi', '--prompt=pick> '],
      expect.anything()
    );
  });
});

describe('fzf-pick-service — render and integration', () => {
  it('when writing the picked artifact, should create nested dirs and embed metadata', async () => {
    // given: an output path whose parent directories do not exist
    // when: pickFromList runs
    // then: parent dirs are created and the JSON carries meta, timestamp, version, picks
    const outputPath = artifactPath();
    mockFzf({ value: '0.44.0' }, { value: 'a\n' });
    await pickFromList({
      ...baseOptions(outputPath),
      meta: { rid: 'r1', parentId: 'p9' }
    });
    expect(existsSync(dirname(outputPath))).toBe(true);
    const raw = readFileSync(outputPath, 'utf8');
    expect(raw.startsWith('{\n  "rid": "r1",')).toBe(true);
    const parsed = readArtifact(outputPath);
    expect(parsed.rid).toBe('r1');
    expect(parsed.parentId).toBe('p9');
    expect(parsed.fzfVersion).toBe('0.44.0');
    expect(parsed.picked).toEqual([{ id: 'a' }]);
    expect(parsed.pickedAt).toEqual(expect.any(String));
    expect(new Date(parsed.pickedAt as string).toISOString()).toBe(parsed.pickedAt);
  });

  it('when the artifact directory already exists, should overwrite the file in place', async () => {
    // given: an output file already containing stale content
    // when: pickFromList writes a fresh artifact
    // then: the previous content is replaced
    const outputPath = artifactPath();
    const first = baseOptions(outputPath);
    const dir = dirname(outputPath);
    const { mkdirSync } = await import('node:fs');
    mkdirSync(dir, { recursive: true });
    const { writeFileSync } = await import('node:fs');
    writeFileSync(outputPath, '{"stale":true}', 'utf8');
    mockFzf({ value: '0.44.0' }, { value: 'b\n' });
    await pickFromList(first);
    expect(readArtifact(outputPath).stale).toBeUndefined();
    expect(readArtifact(outputPath).picked).toEqual([{ id: 'b' }]);
  });
});

describe('fzf-pick-service — a11y / error messages', () => {
  it('when fzf is missing with ENOENT, should explain how to install it', async () => {
    // given: the version probe throws an ENOENT-coded error
    // when: pickFromList runs
    // then: the rejection includes the install hint and minimum version
    mockFzf({
      error: Object.assign(new Error('spawn fzf ENOENT'), { code: 'ENOENT' })
    });
    await expect(pickFromList(baseOptions(artifactPath()))).rejects.toThrow(
      `fzf binary not found. Install with: brew install fzf  (or apt: apt-get install fzf). fzf >= ${MIN_FZF_VERSION} is required for interactive list picking.`
    );
  });

  it('when fzf reports command not found, should explain how to install it', async () => {
    // given: the version probe throws a message-only command-not-found error
    // when: pickFromList runs
    // then: the same install hint is surfaced
    mockFzf({ error: new Error('fzf: command not found') });
    await expect(pickFromList(baseOptions(artifactPath()))).rejects.toThrow(
      /fzf binary not found\. Install with: brew install fzf/
    );
  });

  it('when the version probe fails with an unrelated error, should rethrow it', async () => {
    // given: the probe throws a permission error
    // when: pickFromList runs
    // then: the original error propagates unchanged
    mockFzf({ error: new Error('EACCES: permission denied') });
    await expect(pickFromList(baseOptions(artifactPath()))).rejects.toThrow(
      'EACCES: permission denied'
    );
  });

  it('when the version probe throws a non-object value, should rethrow it', async () => {
    // given: the probe throws a bare string
    // when: pickFromList runs
    // then: the rejection carries the original value
    mockFzf({ error: 'plain-string-failure' });
    await expect(pickFromList(baseOptions(artifactPath()))).rejects.toBe('plain-string-failure');
  });

  it('when the version probe throws an object without a message, should rethrow it', async () => {
    // given: the probe throws an object carrying only an unknown error code
    // when: pickFromList runs
    // then: the original object is rethrown unchanged
    mockFzf({ error: { code: 'EACCES' } });
    await expect(pickFromList(baseOptions(artifactPath()))).rejects.toEqual({ code: 'EACCES' });
  });

  it('when fzf is older than the minimum version, should reject with the version message', async () => {
    // given: a version probe returning 0.37.9
    // when: pickFromList runs
    // then: the rejection names both found and required versions
    mockFzf({ value: '0.37.9\n' });
    await expect(pickFromList(baseOptions(artifactPath()))).rejects.toThrow(
      'fzf version 0.37.9 is older than required 0.38'
    );
  });

  it('when fzf meets or exceeds the minimum version, should accept the first version line', async () => {
    // given: multi-line version output at exactly the minimum and a patch bump
    // when: pickFromList runs
    // then: the trimmed first line is reported as fzfVersion
    const firstPath = artifactPath();
    mockFzf({ value: '0.38\nnoise\n' });
    const atMin = await pickFromList(baseOptions(firstPath));
    expect(atMin.fzfVersion).toBe('0.38');
    const secondPath = artifactPath();
    mockFzf({ value: '0.44.1\n' });
    const newer = await pickFromList(baseOptions(secondPath));
    expect(newer.fzfVersion).toBe('0.44.1');
    const thirdPath = artifactPath();
    mockFzf({ value: '0.38.1\n' });
    const patch = await pickFromList(baseOptions(thirdPath));
    expect(patch.fzfVersion).toBe('0.38.1');
  });

  it('when the version string has fewer parts than the minimum, should reject it as older', async () => {
    // given: a short version string "0" and a minimum of 0.38
    // when: pickFromList runs
    // then: missing version parts count as zero and the version is rejected
    mockFzf({ value: '0\n' });
    await expect(pickFromList(baseOptions(artifactPath()))).rejects.toThrow(
      'fzf version 0 is older than required 0.38'
    );
  });
});
