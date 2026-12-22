// tests/unit/services/scan/orphan-import-orphans.test.ts
//
// Behavior and render coverage for the import-side orphan scan phases:
// `findImportOrphans` (imports of symbols a source no longer exports) and
// `countImportedNames` (the usage map that decides which exports have a
// consumer). Covers scope filters, missing content, unresolvable imports,
// aliased imports, re-exports and side-effect imports.
//
// Dimensions covered: behavior, render.
// Omitted: integration (pure in-memory maps and virtual paths, no fs/process
// edge), a11y (no human-facing error text or exit codes; results are typed
// report records).

import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  countImportedNames,
  findImportOrphans,
  type ImportOrphanScan
} from '../../../../src/services/scan/orphan-import-orphans.js';
import { resolveImportPath } from '../../../../src/services/scan/orphan-symbols.js';
import type { ExportedSymbol } from '../../../../src/services/scan/orphan-types.js';

declareDimensions(
  'tests/unit/services/scan/orphan-import-orphans.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'pure in-memory maps and virtual paths; no filesystem or process edge'
    },
    {
      dim: 'a11y',
      reason: 'no human-facing error text or exit code; results are typed report records'
    }
  ]
);

const ROOT = join(process.cwd(), 'fake-orphan-import-root');

function resolved(importer: string, from: string): string {
  const path = resolveImportPath(importer, from, ROOT);
  if (path === null) throw new Error(`expected ${from} from ${importer} to resolve`);
  return path;
}

function exported(name: string): ExportedSymbol {
  return { name, kind: 'const', sourceFile: 'src/utils.ts', line: 1 };
}

function scanInput(over: Partial<ImportOrphanScan> = {}): ImportOrphanScan {
  return {
    files: [],
    fileContents: new Map<string, string>(),
    exportBySource: new Map<string, ExportedSymbol[]>(),
    changedSet: new Set<string>(),
    scope: 'all',
    projectRoot: ROOT,
    ...over
  };
}

describe('(behavior) findImportOrphans scope, missing files and resolution', () => {
  it('when scope is working-tree or git-diff, should scan only changed files and all should scan every file', () => {
    // given: two files with unresolved imports and only src/a.ts in the changed set
    // when: findImportOrphans runs under each scope
    // then: limited scopes report only a.ts while all reports both files
    const input = scanInput({
      files: ['src/a.ts', 'src/b.ts'],
      fileContents: new Map([
        ['src/a.ts', "import { MissingA } from './a-mod.js';\n"],
        ['src/b.ts', "import { MissingB } from './b-mod.js';\n"]
      ]),
      exportBySource: new Map([
        [resolved('src/a.ts', './a-mod.js'), [exported('Other')]],
        [resolved('src/b.ts', './b-mod.js'), [exported('Keep')]]
      ]),
      changedSet: new Set(['src/a.ts']),
      scope: 'working-tree'
    });

    const working = findImportOrphans(input);
    const gitDiff = findImportOrphans({ ...input, scope: 'git-diff' });
    const all = findImportOrphans({ ...input, scope: 'all' });

    expect(working).toEqual([
      { importedFrom: './a-mod.js', symbol: 'MissingA', importer: 'src/a.ts', line: 1 }
    ]);
    expect(gitDiff).toEqual(working);
    expect(all.map((entry) => entry.importer)).toEqual(['src/a.ts', 'src/b.ts']);
    expect(all.map((entry) => entry.symbol)).toEqual(['MissingA', 'MissingB']);
  });

  it('when a file has missing or empty content and an unresolvable import, should skip it', () => {
    // given: files absent from the map, an empty entry, bare/escaping specifiers and an unknown source
    // when: findImportOrphans runs across every file
    // then: only the resolvable unknown import is reported
    const input = scanInput({
      files: ['src/absent.ts', 'src/empty.ts', 'src/bare.ts', 'src/known.ts', 'src/unknown.ts'],
      fileContents: new Map([
        ['src/empty.ts', ''],
        [
          'src/bare.ts',
          "import { Ghost } from 'pkg';\nimport { Away } from '../../../outside.js';\n"
        ],
        ['src/known.ts', "import { Lost } from './mod.js';\n"],
        ['src/unknown.ts', "import { Missing } from './unknown.js';\n"]
      ]),
      exportBySource: new Map([[resolved('src/known.ts', './mod.js'), []]])
    });

    const orphans = findImportOrphans(input);

    expect(orphans).toEqual([
      { importedFrom: './mod.js', symbol: 'Lost', importer: 'src/known.ts', line: 1 },
      { importedFrom: './unknown.js', symbol: 'Missing', importer: 'src/unknown.ts', line: 1 }
    ]);
  });

  it('when imports combine exported and missing symbols with aliases, should report only the missing names', () => {
    // given: a file importing a known symbol, an aliased unknown symbol and a later missing import
    // when: findImportOrphans runs against a source exporting only Known
    // then: aliases are normalized to the original name and only missing symbols are reported
    const content = [
      "import { Known, Unknown as Renamed } from './mod.js';",
      'const gap = 1;',
      "import { OtherMissing } from './mod.js';"
    ].join('\n');
    const input = scanInput({
      files: ['src/a.ts'],
      fileContents: new Map([['src/a.ts', content]]),
      exportBySource: new Map([[resolved('src/a.ts', './mod.js'), [exported('Known')]]])
    });

    const orphans = findImportOrphans(input);

    expect(orphans).toEqual([
      { importedFrom: './mod.js', symbol: 'Unknown', importer: 'src/a.ts', line: 1 },
      { importedFrom: './mod.js', symbol: 'OtherMissing', importer: 'src/a.ts', line: 3 }
    ]);
  });

  it('when no files are supplied, should return an empty orphan list', () => {
    // given: an empty file list
    // when: findImportOrphans runs
    // then: no orphan records are produced
    expect(findImportOrphans(scanInput())).toEqual([]);
  });
});

describe('(behavior) countImportedNames usage map', () => {
  it('when files contain named imports and re-exports, should count every referenced symbol across files', () => {
    // given: two files referencing overlapping symbols plus files without usable content
    // when: countImportedNames runs
    // then: named imports, aliased imports and both re-export forms accumulate per symbol
    const input = {
      files: ['src/a.ts', 'src/b.ts', 'src/absent.ts', 'src/empty.ts'],
      fileContents: new Map([
        [
          'src/a.ts',
          [
            "import { alpha, beta as b } from './mod.js';",
            "export { gamma, alpha } from './mod.js';",
            "export type { Delta } from './types';",
            "import 'pkg';"
          ].join('\n')
        ],
        ['src/b.ts', "import { alpha } from './mod.js';\n"],
        ['src/empty.ts', '']
      ]),
      exportBySource: new Map<string, ExportedSymbol[]>(),
      projectRoot: ROOT
    };

    const counts = countImportedNames(input);

    expect(counts.get('alpha')).toBe(3);
    expect(counts.get('beta')).toBe(1);
    expect(counts.get('gamma')).toBe(1);
    expect(counts.get('Delta')).toBe(1);
    expect(counts.size).toBe(4);
  });

  it('when a file side-effect imports relative modules, should count every export once per import', () => {
    // given: repeated relative side-effect imports, a bare import, an escaping import and an unknown module
    // when: countImportedNames runs
    // then: only the resolved relative modules contribute, each export once per statement
    const modKey = resolved('src/a.ts', './side.js');
    const input = {
      files: ['src/a.ts'],
      fileContents: new Map([
        [
          'src/a.ts',
          [
            "import './side.js';",
            "import './side.js';",
            "import 'pkg';",
            "import '../../../outside.js';",
            "import './unknown.js';"
          ].join('\n')
        ]
      ]),
      exportBySource: new Map<string, ExportedSymbol[]>([
        [modKey, [exported('one'), exported('two')]]
      ]),
      projectRoot: ROOT
    };

    const counts = countImportedNames(input);

    expect(counts.get('one')).toBe(2);
    expect(counts.get('two')).toBe(2);
    expect(counts.size).toBe(2);
  });

  it('when a file imports only defaults or namespaces and other files lack content, should return an empty map', () => {
    // given: default and namespace imports plus files with no usable content
    // when: countImportedNames runs
    // then: no named-import counts are recorded
    const input = {
      files: ['src/defaults.ts', 'src/absent.ts', 'src/empty.ts'],
      fileContents: new Map([
        ['src/defaults.ts', "import Default from './mod.js';\nimport * as ns from './mod.js';\n"],
        ['src/empty.ts', '']
      ]),
      exportBySource: new Map<string, ExportedSymbol[]>(),
      projectRoot: ROOT
    };

    const counts = countImportedNames(input);

    expect(counts.size).toBe(0);
    expect([...counts.entries()]).toEqual([]);
  });
});

describe('(render) orphan and usage-map shapes', () => {
  it('when an orphan is returned, should expose exactly the importedFrom, symbol, importer and line fields', () => {
    // given: a single unresolved named import on line 2
    // when: findImportOrphans runs
    // then: the returned record has exactly the documented keys and values
    const input = scanInput({
      files: ['src/page.ts'],
      fileContents: new Map([['src/page.ts', "const x = 1;\nimport { Gone } from './gone.js';\n"]]),
      exportBySource: new Map([[resolved('src/page.ts', './gone.js'), []]])
    });

    const orphan = findImportOrphans(input)[0];

    expect(orphan).toEqual({
      importedFrom: './gone.js',
      symbol: 'Gone',
      importer: 'src/page.ts',
      line: 2
    });
    expect(Object.keys(orphan ?? {}).sort()).toEqual([
      'importedFrom',
      'importer',
      'line',
      'symbol'
    ]);
  });

  it('when names are counted, should return a Map keyed by symbol name with numeric counts', () => {
    // given: one file importing the same symbol twice
    // when: countImportedNames runs
    // then: the Map holds the symbol with the accumulated numeric count
    const counts = countImportedNames({
      files: ['src/a.ts'],
      fileContents: new Map([
        ['src/a.ts', "import { dup } from './x.js';\nimport { dup } from './x.js';\n"]
      ]),
      exportBySource: new Map<string, ExportedSymbol[]>(),
      projectRoot: ROOT
    });

    expect(counts).toBeInstanceOf(Map);
    expect([...counts.entries()]).toEqual([['dup', 2]]);
    expect(typeof counts.get('dup')).toBe('number');
  });
});
