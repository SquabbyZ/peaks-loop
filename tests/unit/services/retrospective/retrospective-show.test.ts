// tests/unit/services/retrospective/retrospective-show.test.ts
//
// Behaviour, filesystem and message coverage for `showRetrospective`:
// request validation, index lookup, format selection, artifact synthesis,
// missing/unreadable artifacts and header rendering.
//
// Dimensions:
//   - behavior:    format selection, warnings and header composition
//   - integration: index.json and artifact reads against temp workspaces
//   - render:      success/error envelope shapes and exact body assembly
//   - a11y:        refusal messages, hints and warning text

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  loadRetrospectiveIndex,
  showRetrospective,
  type RetrospectiveEntry,
  type RetrospectiveShowOptions,
  type RetrospectiveShowResult
} from '../../../../src/services/retrospective/retrospective-show.js';

declareDimensions('tests/unit/services/retrospective/retrospective-show.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-retro-show-'));
  roots.push(root);
  return root;
}

function validEntry(overrides: Partial<RetrospectiveEntry> = {}): RetrospectiveEntry {
  return {
    id: 'retro-1',
    sessionId: 'sess-1',
    type: 'feature',
    title: 'Terminal discovery',
    summary: 'Added cross-terminal discovery.',
    outcome: 'shipped',
    keyDecisions: ['use file locks'],
    lessonsLearned: 2,
    artifactPaths: ['.peaks/runtime/a.md'],
    updatedAt: '2026-12-20T10:00:00.000Z',
    ...overrides
  };
}

function writeIndex(root: string, entries: readonly RetrospectiveEntry[]): void {
  const dir = join(root, '.peaks', 'retrospective');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.json'), JSON.stringify({ version: 1, entries }), 'utf8');
}

function writeArtifact(root: string, relativePath: string, content: string): void {
  const absolute = join(root, relativePath);
  mkdirSync(join(absolute, '..'), { recursive: true });
  writeFileSync(absolute, content, 'utf8');
}

function expectFailure(result: RetrospectiveShowResult) {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected a failing retrospective show result');
  return result;
}

function expectSuccess(result: RetrospectiveShowResult) {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(`unexpected failure: ${result.message}`);
  return result;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — request validation and lookup refusals', () => {
  it('when the id is empty, whitespace or not a string, should return INVALID_REQUEST', () => {
    // given: a project root and four invalid id values
    // when: showRetrospective is called with each
    // then: every call fails with INVALID_REQUEST before touching the index
    const root = tempRoot();
    const ids: unknown[] = ['', '   ', '\t\n', null];
    for (const id of ids) {
      const result = expectFailure(
        showRetrospective({ projectRoot: root, id } as unknown as RetrospectiveShowOptions)
      );
      expect(result.code, String(id)).toBe('INVALID_REQUEST');
      expect(result.projectRoot).toBe(resolve(root));
      expect(result.hint).toBeUndefined();
    }
  });

  it('when the index is missing or invalid JSON, should return INDEX_MISSING with a migrate hint', () => {
    // given: one root with no index file and one with malformed JSON
    // when: showRetrospective is called
    // then: both fail INDEX_MISSING with the loader warning and the migrate hint
    const missingRoot = tempRoot();
    const missing = expectFailure(showRetrospective({ projectRoot: missingRoot, id: 'retro-1' }));
    expect(missing.code).toBe('INDEX_MISSING');
    expect(missing.message).toContain('no retrospective index');
    expect(missing.hint).toContain('peaks retrospective migrate --apply');
    expect(missing.projectRoot).toBe(resolve(missingRoot));

    const brokenRoot = tempRoot();
    const dir = join(brokenRoot, '.peaks', 'retrospective');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.json'), '{broken', 'utf8');
    const broken = expectFailure(showRetrospective({ projectRoot: brokenRoot, id: 'retro-1' }));
    expect(broken.code).toBe('INDEX_MISSING');
    expect(broken.message).toContain('is not valid JSON');
  });

  it('when the id is absent from a valid index, should return NOT_FOUND with the index hint', () => {
    // given: an index containing only retro-1
    // when: showRetrospective asks for another id
    // then: the result is NOT_FOUND and names the id and listing command
    const root = tempRoot();
    writeIndex(root, [validEntry({ artifactPaths: [] })]);

    const result = expectFailure(showRetrospective({ projectRoot: root, id: 'missing-id' }));

    expect(result.code).toBe('NOT_FOUND');
    expect(result.message).toBe('retrospective entry not found: missing-id');
    expect(result.hint).toContain('peaks retrospective index --json');
    expect(result.projectRoot).toBe(resolve(root));
  });

  it('when an entry has no artifactPaths, should succeed with the index summary and a warning', () => {
    // given: an entry with no artifacts, no slice, empty decisions and an empty summary
    // when: it is shown in pretty format
    // then: the body is just the header and one warning explains the fallback
    const root = tempRoot();
    const entry = validEntry({
      title: 'Minimal',
      keyDecisions: [],
      summary: '',
      lessonsLearned: 0,
      artifactPaths: []
    });
    writeIndex(root, [entry]);

    const result = expectSuccess(
      showRetrospective({ projectRoot: root, id: 'retro-1', format: 'pretty' })
    );

    expect(result.format).toBe('pretty');
    expect(result.warnings).toEqual(['entry has no artifactPaths; body is the index summary only']);
    expect(result.body).toBe(
      [
        '# Minimal',
        '',
        '- id: retro-1',
        '- session: sess-1',
        '- type: feature',
        '- outcome: shipped',
        '- updatedAt: 2026-12-20T10:00:00.000Z',
        '- lessonsLearned: 0',
        ''
      ].join('\n')
    );
  });

  it('when format is omitted or compact, should apply compact formatting by default', () => {
    // given: an entry whose artifact contains trailing spaces, extra blank lines and a decorative rule
    // when: it is shown without a format and explicitly with compact format
    // then: compact formatting strips the noise while pretty preserves it
    const root = tempRoot();
    const raw = 'alpha   \n\n\n\n\n---\n\n\nbeta  \n';
    const entry = validEntry({ artifactPaths: ['artifact.md'] });
    writeIndex(root, [entry]);
    writeArtifact(root, 'artifact.md', raw);

    const defaulted = expectSuccess(showRetrospective({ projectRoot: root, id: 'retro-1' }));
    const explicitCompact = expectSuccess(
      showRetrospective({ projectRoot: root, id: 'retro-1', format: 'compact' })
    );
    const pretty = expectSuccess(
      showRetrospective({ projectRoot: root, id: 'retro-1', format: 'pretty' })
    );

    expect(defaulted.format).toBe('compact');
    expect(explicitCompact.format).toBe('compact');
    expect(defaulted.body).toBe(explicitCompact.body);
    expect(defaulted.body).not.toContain('alpha   ');
    expect(defaulted.body).not.toContain('beta  ');
    expect(defaulted.body).not.toContain('\n\n\n');
    expect(pretty.format).toBe('pretty');
    expect(pretty.body).toContain(raw);
    expect(pretty.body).not.toBe(defaulted.body);
  });
});

describe('integration — index and artifact filesystem reads', () => {
  it('when multiple artifacts exist, should concatenate them in order with a rule separator', () => {
    // given: an index entry with sliceId, decisions, summary and two artifact files
    // when: it is shown in pretty format
    // then: the body contains the header, key decisions, summary and both sections in order
    const root = tempRoot();
    const entry = validEntry({
      sliceId: 'slice-7',
      keyDecisions: ['first decision', 'second decision'],
      summary: 'A concise summary.',
      lessonsLearned: 3,
      artifactPaths: ['.peaks/runtime/a.md', 'notes/b.md']
    });
    writeIndex(root, [entry]);
    writeArtifact(root, '.peaks/runtime/a.md', 'alpha content\n');
    writeArtifact(root, 'notes/b.md', 'beta content\n');

    const result = expectSuccess(
      showRetrospective({ projectRoot: root, id: 'retro-1', format: 'pretty' })
    );

    const header = [
      '# Terminal discovery',
      '',
      '- id: retro-1',
      '- session: sess-1',
      '- slice: slice-7',
      '- type: feature',
      '- outcome: shipped',
      '- updatedAt: 2026-12-20T10:00:00.000Z',
      '- lessonsLearned: 3',
      '',
      '## Key Decisions',
      '',
      '- first decision',
      '- second decision',
      '',
      '## Summary',
      '',
      'A concise summary.',
      ''
    ].join('\n');
    expect(result.body).toBe(
      `${header}\n\n## .peaks/runtime/a.md\n\nalpha content\n\n\n---\n\n## notes/b.md\n\nbeta content\n`
    );
    expect(result.warnings).toEqual([]);
    expect(result.entry).toEqual(entry);
  });

  it('when a referenced artifact is missing, should warn and show the no-artifacts note', () => {
    // given: an entry pointing at a file that does not exist
    // when: it is shown in pretty format
    // then: the call still succeeds, warns with the relative path and names the fallback body
    const root = tempRoot();
    writeIndex(root, [validEntry({ artifactPaths: ['missing.md'] })]);

    const result = expectSuccess(
      showRetrospective({ projectRoot: root, id: 'retro-1', format: 'pretty' })
    );

    expect(result.warnings).toEqual(['artifact missing on disk: missing.md']);
    expect(result.body).toContain('# Terminal discovery');
    expect(result.body).toContain('_No artifacts available; only the index summary is shown._');
    expect(result.body).not.toContain('## missing.md');
  });

  it('when some artifacts are missing and others exist, should keep only the readable sections', () => {
    // given: an entry listing a missing artifact followed by a present one
    // when: it is shown in pretty format
    // then: the warning names the missing path and the body carries only the present section
    const root = tempRoot();
    writeIndex(root, [validEntry({ artifactPaths: ['missing.md', 'present.md'] })]);
    writeArtifact(root, 'present.md', 'present body');

    const result = expectSuccess(
      showRetrospective({ projectRoot: root, id: 'retro-1', format: 'pretty' })
    );

    expect(result.warnings).toEqual(['artifact missing on disk: missing.md']);
    expect(result.body).not.toContain('_No artifacts available');
    expect(result.body).toContain('## present.md\n\npresent body');
    expect(result.body).not.toContain('## missing.md');
  });

  it('when an artifact path is a directory, should warn that the read failed', () => {
    // given: a directory occupying an artifact path so readFileSync throws
    // when: the entry is shown in pretty format
    // then: the warning names the path and the read error, and the body falls back to the summary note
    const root = tempRoot();
    mkdirSync(join(root, 'dir-art'), { recursive: true });
    writeIndex(root, [validEntry({ artifactPaths: ['dir-art'] })]);

    const result = expectSuccess(
      showRetrospective({ projectRoot: root, id: 'retro-1', format: 'pretty' })
    );

    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toMatch(/^failed to read dir-art: .+/);
    expect(result.body).toContain('_No artifacts available; only the index summary is shown._');
  });
});

describe('render — result envelope shapes', () => {
  it('when a show succeeds, should expose exactly the success envelope fields', () => {
    // given: a valid entry with one readable artifact
    // when: it is shown with default format
    // then: the envelope carries ok, root, format, entry, body and warnings
    const root = tempRoot();
    writeIndex(root, [validEntry({ artifactPaths: ['a.md'] })]);
    writeArtifact(root, 'a.md', 'body');

    const result = expectSuccess(showRetrospective({ projectRoot: root, id: 'retro-1' }));

    expect(Object.keys(result).sort()).toEqual([
      'body',
      'entry',
      'format',
      'ok',
      'projectRoot',
      'warnings'
    ]);
    expect(result.projectRoot).toBe(resolve(root));
    expect(result.format).toBe('compact');
  });

  it('when a show fails, should expose ok, code, message, hint and resolved projectRoot', () => {
    // given: a root with no index
    // when: an id is shown
    // then: the error envelope has the documented keys and no success fields
    const root = tempRoot();

    const result = expectFailure(showRetrospective({ projectRoot: root, id: 'retro-1' }));

    expect(Object.keys(result).sort()).toEqual(['code', 'hint', 'message', 'ok', 'projectRoot']);
    expect('body' in result).toBe(false);
    expect('entry' in result).toBe(false);
  });

  it('when the module is imported, should re-export the index loader', () => {
    // given: the retrospective-show module
    // when: the re-exported loader is called on an empty temp root
    // then: it returns the index loader envelope with no source
    const root = tempRoot();
    const index = loadRetrospectiveIndex(root);

    expect(typeof loadRetrospectiveIndex).toBe('function');
    expect(index.source).toBeNull();
    expect(index.entries).toEqual([]);
  });
});

describe('a11y — messages, hints and warnings', () => {
  it('when the id is missing, should explain that a non-empty id is required', () => {
    // given: an empty id string
    // when: the show is requested
    // then: the message tells the caller a non-empty id argument is required
    const root = tempRoot();

    const result = expectFailure(showRetrospective({ projectRoot: root, id: '' }));

    expect(result.message).toBe('retrospective show requires a non-empty <id> argument');
  });

  it('when the index is missing, should tell the person how to build it', () => {
    // given: a temp root with no retrospective index
    // when: the show is requested
    // then: both the message and hint name the migrate command
    const root = tempRoot();

    const result = expectFailure(showRetrospective({ projectRoot: root, id: 'retro-1' }));

    expect(result.message).toContain('run `peaks retrospective migrate --apply`');
    expect(result.hint).toBe('run `peaks retrospective migrate --apply` to build the index');
  });

  it('when an artifact read fails, should include the read error in the warning', () => {
    // given: an artifact path that is a directory
    // when: the entry is shown
    // then: the warning starts with the failed-to-read prefix and carries the OS error message
    const root = tempRoot();
    mkdirSync(join(root, 'dir-art'), { recursive: true });
    writeIndex(root, [validEntry({ artifactPaths: ['dir-art'] })]);

    const result = expectSuccess(
      showRetrospective({ projectRoot: root, id: 'retro-1', format: 'pretty' })
    );

    const warning = result.warnings[0] ?? '';
    expect(warning.startsWith('failed to read dir-art: ')).toBe(true);
    expect(warning.length).toBeGreaterThan('failed to read dir-art: '.length);
  });
});
