// tests/unit/services/prd/project-scan-body-tables.test.ts
//
// Markdown body-table refreshers: library version cells and appended rows,
// tech-stack placeholder filling, heading/table boundary handling and
// untouched prose.
//
// Dimensions covered: behavior, render.
// Omitted:
//   - integration: pure string transforms with no filesystem, env or clock
//   - a11y: no user-facing error text or exit code is produced

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  refreshLibraryVersionsTable,
  refreshTechStackTable
} from '../../../../src/services/prd/project-scan-body-tables.js';

declareDimensions(
  'tests/unit/services/prd/project-scan-body-tables.test.ts',
  ['behavior', 'render'],
  [
    { dim: 'integration', reason: 'pure string transform with no filesystem, env or clock' },
    { dim: 'a11y', reason: 'returns markdown strings only; no error text or exit code' }
  ]
);

describe('(behavior) library versions table', () => {
  it('when the heading is absent or only similar, should leave the body unchanged', () => {
    // given: bodies with no Library versions heading and a level-three lookalike
    // when: the table refresh runs
    // then: each body is returned byte-for-byte
    const plain = '# Scan\n\nNo table here.\n';
    const lookalike = '### Library versions\n| Package | Version |\n| --- | --- |\n';
    expect(refreshLibraryVersionsTable(plain, { typescript: '^5.0.0' })).toBe(plain);
    expect(refreshLibraryVersionsTable(lookalike, { typescript: '^5.0.0' })).toBe(lookalike);
  });

  it('when the heading has no following table, should leave the body unchanged', () => {
    // given: a heading followed by another heading, and a heading at end of body
    // when: the table refresh runs
    // then: neither body is rewritten
    const laterHeading = '## Library versions\n\n## Next section\n| Package | Version |\n';
    const noRows = '## Library versions\n\nJust prose.\n';
    expect(refreshLibraryVersionsTable(laterHeading, { typescript: '^5.0.0' })).toBe(laterHeading);
    expect(refreshLibraryVersionsTable(noRows, { typescript: '^5.0.0' })).toBe(noRows);
  });

  it('when rows exist, should rewrite known versions, skip non-package rows and append missing sorted rows', () => {
    // given: a table with backticked, bare, prose, unknown and separator rows
    // when: versions include typescript, react and an absent vitest
    // then: only matching rows change and vitest is appended in its neighbours width
    const body = [
      '# Scan',
      'prose before',
      '## Library versions',
      '',
      '| Package | Version | Notes |',
      '| --- | --- | --- |',
      '| `typescript` | `^5.0.0` | pinned |',
      '| react | 18.0.0 | bare cell |',
      '| not a package | 1.0.0 | skip |',
      '| `unlisted` | `1.0.0` | keep |',
      '',
      '## After',
      'tail'
    ].join('\n');
    const expected = [
      '# Scan',
      'prose before',
      '## Library versions',
      '',
      '| Package | Version | Notes |',
      '| --- | --- | --- |',
      '| `typescript` | `^5.9.0` | pinned |',
      '| react | ^19.0.0 | bare cell |',
      '| not a package | 1.0.0 | skip |',
      '| `unlisted` | `1.0.0` | keep |',
      '| `vitest` | `^3.0.0` | |',
      '',
      '## After',
      'tail'
    ].join('\n');
    expect(
      refreshLibraryVersionsTable(body, {
        typescript: '^5.9.0',
        react: '^19.0.0',
        vitest: '^3.0.0'
      })
    ).toBe(expected);
  });

  it('when several packages are missing, should append them in sorted order', () => {
    // given: a table carrying one package and versions adding three more
    // when: the table refresh runs
    // then: appended rows follow the existing row in alphabetical package order
    const body = [
      '## Library versions',
      '| Package | Version |',
      '| --- | --- |',
      '| pkg | 1.0.0 |'
    ].join('\n');
    const result = refreshLibraryVersionsTable(body, {
      pkg: '1.0.0',
      zebra: '1.0.0',
      alpha: '2.0.0',
      middle: '3.0.0'
    });
    expect(result.split('\n').slice(3)).toEqual([
      '| pkg | 1.0.0 |',
      '| `alpha` | `2.0.0` |',
      '| `middle` | `3.0.0` |',
      '| `zebra` | `1.0.0` |'
    ]);
  });

  it('when a row lacks a version cell or has an empty first cell, should normalise by its own shape', () => {
    // given: a one-cell package row and a row whose first cell is blank
    // when: the version is refreshed
    // then: the one-cell row gains the version cell and the blank-first row is unchanged
    const body = [
      '## Library versions',
      '| Package | Version |',
      '| --- | --- |',
      '| typescript |',
      '|  | 1.0.0 |'
    ].join('\n');
    const result = refreshLibraryVersionsTable(body, { typescript: '^5.9.0' });
    expect(result.split('\n')).toEqual([
      '## Library versions',
      '| Package | Version |',
      '| --- | --- |',
      '| typescript | ^5.9.0 |',
      '|  | 1.0.0 |'
    ]);
  });

  it('when no version matches and every package is seen, should keep the table as-is', () => {
    // given: a table whose packages are absent from the versions map
    // when: the table refresh runs with an empty map
    // then: the body is unchanged
    const body = '## Library versions\n| Package | Version |\n| --- | --- |\n| `a` | 1.0.0 |\n';
    expect(refreshLibraryVersionsTable(body, {})).toBe(body);
  });
});

describe('(render) tech stack table', () => {
  it('when the heading is absent or has no rows, should leave the body unchanged', () => {
    // given: a body with no Tech stack heading and one with just a heading and prose
    // when: the tech stack refresh runs
    // then: both bodies are returned unchanged
    const absent = '# Scan\n| Language |  |\n';
    expect(refreshTechStackTable(absent, { language: 'TypeScript' })).toBe(absent);
    const proseOnly = '## Tech stack\nNo table here.';
    expect(refreshTechStackTable(proseOnly, { language: 'TypeScript' })).toBe(proseOnly);
  });

  it('when cells are empty or placeholders, should fill only matched known labels', () => {
    // given: a table with empty, placeholder and filled cells plus unknown labels
    // when: techStack supplies all four known keys
    // then: placeholders fill, authored prose and unknown labels stay untouched
    const body = [
      '## Tech stack',
      'Intro prose.',
      '| Item | Value |',
      '| --- | --- |',
      '| Language |  |',
      '| Package manager | `—` |',
      '| Node runtime | unknown |',
      '| Build | `tsc -p tsconfig.build.json` |',
      '| Linter |  |'
    ].join('\n');
    const expected = [
      '## Tech stack',
      'Intro prose.',
      '| Item | Value |',
      '| --- | --- |',
      '| Language | TypeScript |',
      '| Package manager | pnpm |',
      '| Node runtime | Node 22 |',
      '| Build | `tsc -p tsconfig.build.json` |',
      '| Linter |  |'
    ].join('\n');
    expect(
      refreshTechStackTable(body, {
        language: 'TypeScript',
        packageManager: 'pnpm',
        runtime: 'Node 22',
        buildTool: 'tsc'
      })
    ).toBe(expected);
  });

  it('when placeholder spellings vary, should treat each placeholder as fillable and keep real values', () => {
    // given: Language rows with empty, parenthesis, n/a, dash, emphasis and real values
    // when: the tech stack refresh runs with a language value
    // then: every placeholder is filled and the real value is preserved
    const body = [
      '## Tech stack',
      '| Language | n/a |',
      '| Language | (empty) |',
      '| Language | — |',
      '| Language | **** |',
      '| Language | plain |',
      '| Language |'
    ].join('\n');
    const result = refreshTechStackTable(body, { language: 'TypeScript' });
    expect(result.split('\n')).toEqual([
      '## Tech stack',
      '| Language | TypeScript |',
      '| Language | TypeScript |',
      '| Language | TypeScript |',
      '| Language | TypeScript |',
      '| Language | plain |',
      '| Language | TypeScript |'
    ]);
  });

  it('when a label has no derived value, should keep the authored cell', () => {
    // given: a table row whose label matches but techStack lacks the key
    // when: the refresh runs with an empty map
    // then: the placeholder cell remains untouched
    const body = '## Tech stack\n| Node runtime |  |';
    expect(refreshTechStackTable(body, {})).toBe(body);
  });

  it('when a blank line or next heading follows the table, should stop rewriting at that boundary', () => {
    // given: a tech stack table followed by a blank line and another table, and one followed by a heading
    // when: the refresh runs
    // then: rows outside the bounded table are untouched
    const blankBoundary = ['## Tech stack', '', '| Language |  |', '', '| Build |  |'].join('\n');
    expect(refreshTechStackTable(blankBoundary, { buildTool: 'tsc' })).toBe(blankBoundary);
    const filledBlank = refreshTechStackTable(blankBoundary, { language: 'TypeScript' });
    expect(filledBlank.split('\n')).toEqual([
      '## Tech stack',
      '',
      '| Language | TypeScript |',
      '',
      '| Build |  |'
    ]);
    const headingBoundary = [
      '## Tech stack',
      '| Language |  |',
      '## Notes',
      '| Language |  |'
    ].join('\n');
    const filledHeading = refreshTechStackTable(headingBoundary, { language: 'TypeScript' });
    expect(filledHeading.split('\n')).toEqual([
      '## Tech stack',
      '| Language | TypeScript |',
      '## Notes',
      '| Language |  |'
    ]);
  });

  it('when a heading immediately follows the tech stack heading, should keep the body unchanged', () => {
    // given: an empty Tech stack heading directly followed by another heading
    // when: the refresh runs
    // then: there are no rows to rewrite and the body is identical
    const body = '## Tech stack\n## Notes';
    expect(refreshTechStackTable(body, { language: 'TypeScript' })).toBe(body);
  });
});

describe('(behavior) library versions runtime edge cases', () => {
  it('when a versions key holds an undefined value, should append an empty version cell', () => {
    // given: a versions map with a key whose runtime value is undefined
    // when: the missing package is appended to the table
    // then: the row renders with an empty backticked version cell
    const body = '## Library versions\n| Package | Version |\n| --- | --- |\n| `a` | `1.0.0` |';
    const versions = { a: '1.0.0', ghost: undefined } as unknown as Record<string, string>;
    const result = refreshLibraryVersionsTable(body, versions);
    expect(result.split('\n')).toEqual([
      '## Library versions',
      '| Package | Version |',
      '| --- | --- |',
      '| `a` | `1.0.0` |',
      '| `ghost` | `` |'
    ]);
  });
});
