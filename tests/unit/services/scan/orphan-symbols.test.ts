// tests/unit/services/scan/orphan-symbols.test.ts
//
// Behavior coverage for the text-level symbol index behind the orphan scan:
// export declaration scanning, import/re-export parsing, relative import
// resolution, and tech-doc endpoint extraction.
//
// Dimensions covered: behavior.
// Omitted: render (no rendered output; helpers return typed arrays/maps),
// integration (pure string/path helpers, no fs or process access),
// a11y (no human-facing error text or exit codes).

import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  buildExportIndex,
  exportSourceIndex,
  extractTechDocEndpoints,
  resolveImportPath,
  scanExportsInFile,
  scanNamedImportsInFile,
  scanReExportsInFile
} from '../../../../src/services/scan/orphan-symbols.js';

declareDimensions(
  'tests/unit/services/scan/orphan-symbols.test.ts',
  ['behavior'],
  [
    { dim: 'render', reason: 'no rendered output; helpers return typed arrays/maps' },
    { dim: 'integration', reason: 'pure string and path helpers, no fs or process access' },
    { dim: 'a11y', reason: 'no human-facing error text or exit codes' }
  ]
);

describe('orphan-symbols — export scanning', () => {
  it('when a file declares every export form, should scan kinds in pattern order with lines', () => {
    // given: a source file with all supported export declarations
    // when: scanExportsInFile runs
    // then: every named declaration is reported in pattern order with its line
    const content = [
      'export async function alpha() {}',
      'export class Beta {}',
      'export interface Gamma {}',
      'export type Delta = string;',
      'export enum Epsilon { A }',
      'export const zeta = 1;',
      'export default function eta() {}',
      'export default class Theta {}',
      'export default function () {}',
      'const hidden = 1;'
    ].join('\n');
    const result = scanExportsInFile(content, 'src/a.ts');
    expect(result).toEqual([
      { name: 'alpha', kind: 'function', sourceFile: 'src/a.ts', line: 1 },
      { name: 'Beta', kind: 'class', sourceFile: 'src/a.ts', line: 2 },
      { name: 'Gamma', kind: 'interface', sourceFile: 'src/a.ts', line: 3 },
      { name: 'Delta', kind: 'type', sourceFile: 'src/a.ts', line: 4 },
      { name: 'Epsilon', kind: 'enum', sourceFile: 'src/a.ts', line: 5 },
      { name: 'zeta', kind: 'const', sourceFile: 'src/a.ts', line: 6 },
      { name: 'eta', kind: 'function', sourceFile: 'src/a.ts', line: 7 },
      { name: 'Theta', kind: 'class', sourceFile: 'src/a.ts', line: 8 }
    ]);
  });

  it('when a file has no exports, should return an empty symbol list', () => {
    // given: a file containing only private declarations and indented exports
    // when: scanExportsInFile runs
    // then: no symbols are reported
    const content = ['const a = 1;', '  export function nested() {}', 'function local() {}'].join(
      '\n'
    );
    expect(scanExportsInFile(content, 'src/none.ts')).toEqual([]);
  });

  it('when building an index from files, should skip files missing from the content map', () => {
    // given: a file list where one file has no content entry
    // when: buildExportIndex runs
    // then: only files with content contribute symbols
    const contents = new Map<string, string>([
      ['src/a.ts', 'export const one = 1;'],
      ['src/b.ts', 'export function two() {}']
    ]);
    const index = buildExportIndex(['src/a.ts', 'src/missing.ts', 'src/b.ts'], contents);
    expect(index).toEqual([
      { name: 'one', kind: 'const', sourceFile: 'src/a.ts', line: 1 },
      { name: 'two', kind: 'function', sourceFile: 'src/b.ts', line: 1 }
    ]);
  });

  it('when grouping symbols by source, should preserve declaration order per file', () => {
    // given: an export index spanning two source files
    // when: exportSourceIndex runs
    // then: each file maps to its symbols in original order
    const all = [
      { name: 'a', kind: 'const' as const, sourceFile: 'src/a.ts', line: 1 },
      { name: 'b', kind: 'function' as const, sourceFile: 'src/b.ts', line: 1 },
      { name: 'c', kind: 'class' as const, sourceFile: 'src/a.ts', line: 3 }
    ];
    const grouped = exportSourceIndex(all);
    expect([...grouped.keys()]).toEqual(['src/a.ts', 'src/b.ts']);
    expect(grouped.get('src/a.ts')?.map((s) => s.name)).toEqual(['a', 'c']);
    expect(grouped.get('src/b.ts')?.map((s) => s.name)).toEqual(['b']);
  });
});

describe('orphan-symbols — imports and re-exports', () => {
  it('when scanning named imports, should strip aliases, skip blanks, and track lines', () => {
    // given: a file with aliased, multiline, and empty named imports
    // when: scanNamedImportsInFile runs
    // then: symbols are normalized and line numbers refer to the import start
    const content = [
      "import { a, b as c } from './x.js';",
      'const between = 1;',
      "import {\n  foo,\n  bar as baz,\n  qux,\n} from 'pkg';",
      "import { } from './empty';",
      "import type { T } from './typed';"
    ].join('\n');
    const imports = scanNamedImportsInFile(content);
    expect(imports).toEqual([
      { symbols: ['a', 'b'], from: './x.js', line: 1 },
      { symbols: ['foo', 'bar', 'qux'], from: 'pkg', line: 3 },
      { symbols: [], from: './empty', line: 8 }
    ]);
  });

  it('when resolving a relative import, should prefer the .ts candidate and reject escapes', () => {
    // given: a project root and several relative and bare specifiers
    // when: resolveImportPath runs
    // then: relative paths normalize to project-relative .ts paths, others return null
    const root = join(process.cwd(), 'fake-orphan-root');
    expect(resolveImportPath('src/a.ts', 'node:fs', root)).toBeNull();
    expect(resolveImportPath('src/a.ts', 'pkg/sub', root)).toBeNull();
    expect(resolveImportPath('src/a.ts', './util.js', root)).toBe(join('src', 'util.ts'));
    expect(resolveImportPath('src/a.ts', './util.ts', root)).toBe(join('src', 'util.ts'));
    expect(resolveImportPath('src/deep/a.ts', '../shared/thing', root)).toBe(
      join('src', 'shared', 'thing.ts')
    );
    expect(resolveImportPath('src/a.ts', './dir', root)).toBe(join('src', 'dir.ts'));
    expect(resolveImportPath('src/a.ts', '../../../outside', root)).toBeNull();
  });

  it('when scanning re-exports, should resolve relative sources and keep bare sources null', () => {
    // given: a file with named and type re-exports from relative and bare sources
    // when: scanReExportsInFile runs
    // then: each symbol is emitted with its line and resolved relative path
    const root = join(process.cwd(), 'fake-orphan-root');
    const content = [
      "export { a, b as c } from './mod.js';",
      'const gap = 1;',
      "export { x } from 'pkg';",
      "export type { T } from './types';"
    ].join('\n');
    const entries = scanReExportsInFile(content, 'src/out.ts', root);
    expect(entries).toEqual([
      {
        symbol: 'a',
        from: './mod.js',
        line: 1,
        resolvedFrom: join('src', 'mod.ts')
      },
      {
        symbol: 'b',
        from: './mod.js',
        line: 1,
        resolvedFrom: join('src', 'mod.ts')
      },
      { symbol: 'x', from: 'pkg', line: 3, resolvedFrom: null },
      {
        symbol: 'T',
        from: './types',
        line: 4,
        resolvedFrom: join('src', 'types.ts')
      }
    ]);
  });
});

describe('orphan-symbols — tech-doc endpoints', () => {
  it('when a tech doc lists endpoints, should extract deduplicated peaks calls from the section only', () => {
    // given: a doc with the inventory section and a later unrelated section
    // when: extractTechDocEndpoints runs
    // then: calls are deduplicated in first-seen order and other sections are ignored
    const content = [
      '# Doc',
      '',
      '## Existing API / Component Inventory',
      '',
      '- `peaks scan orphan`',
      '- `peaks scan`',
      '- `peaks memory list --pick`',
      '- `peaks scan orphan`',
      '',
      '## Other Section',
      '',
      '- `peaks ignored thing`'
    ].join('\n');
    expect(extractTechDocEndpoints(content)).toEqual([
      'peaks scan orphan',
      'peaks scan',
      'peaks memory list'
    ]);
  });

  it('when a doc has no inventory section, should return no endpoints', () => {
    // given: a doc without the API inventory heading
    // when: extractTechDocEndpoints runs
    // then: an empty list is returned
    expect(extractTechDocEndpoints('# Doc\n\n## Intro\n\npeaks scan')).toEqual([]);
  });

  it('when the inventory section is empty, should return no endpoints', () => {
    // given: the inventory heading followed immediately by another heading
    // when: extractTechDocEndpoints runs
    // then: nothing is extracted from the empty block
    const content = '## Existing API / Component Inventory\n\n## Next\n\npeaks scan';
    expect(extractTechDocEndpoints(content)).toEqual([]);
  });
});
