// tests/unit/services/scan/orphan-export-orphans.test.ts
//
// Coverage for the export-orphan phase, the per-kind de-duplication helpers
// and the final report assembly: scope/strict/changed filtering, imported-name
// counting, sorting and counts.
//
// Dimensions covered: behavior, render.
// Omitted: integration (pure in-memory inputs, no filesystem or process edge),
// a11y (no human-facing error text or exit code; results are typed records).

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  buildOrphanReport,
  findExportOrphans
} from '../../../../src/services/scan/orphan-export-orphans.js';
import type {
  CliSubcommandOrphan,
  DocEndpointOrphan,
  ExportedSymbol,
  ImportOrphan
} from '../../../../src/services/scan/orphan-types.js';

declareDimensions(
  'tests/unit/services/scan/orphan-export-orphans.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'pure in-memory inputs; no filesystem or process edge'
    },
    {
      dim: 'a11y',
      reason: 'no human-facing error text or exit code; results are typed report records'
    }
  ]
);

function exported(
  name: string,
  sourceFile: string,
  line: number,
  kind: ExportedSymbol['kind'] = 'function'
): ExportedSymbol {
  return { name, kind, sourceFile, line };
}

function imported(
  importer: string,
  symbol: string,
  line: number,
  importedFrom = './mod.js'
): ImportOrphan {
  return { importedFrom, symbol, importer, line };
}

function cli(name: string, sourceFile: string, reason = 'unwired'): CliSubcommandOrphan {
  return { name, sourceFile, reason };
}

function doc(endpoint: string, declaredIn = 'README.md'): DocEndpointOrphan {
  return { endpoint, declaredIn };
}

describe('behavior — export orphan scope and counting filters', () => {
  it('when scope is all and an export has no importer entry, should report it as an orphan', () => {
    // given: three exports — one imported twice, one imported zero times and one absent from the map
    // when: export orphans are found in scope all
    // then: the imported symbol is omitted and both unimported symbols are reported
    const exports = [
      exported('used', 'src/a.ts', 1),
      exported('zero', 'src/a.ts', 2),
      exported('missing', 'src/b.ts', 3)
    ];
    const importedNameCount = new Map<string, number>([
      ['used', 2],
      ['zero', 0]
    ]);
    const orphans = findExportOrphans({
      allExports: exports,
      importedNameCount,
      scope: 'all',
      strict: false,
      changedSet: new Set<string>()
    });
    expect(orphans).toEqual([
      { name: 'zero', kind: 'function', sourceFile: 'src/a.ts', line: 2 },
      { name: 'missing', kind: 'function', sourceFile: 'src/b.ts', line: 3 }
    ]);
  });

  it('when scope is limited and not strict, should report only exports from changed files', () => {
    // given: exports in two files with only src/a.ts in the changed set
    // when: export orphans are found in working-tree scope
    // then: the unchanged file's export is skipped
    const exports = [exported('alpha', 'src/a.ts', 1), exported('beta', 'src/b.ts', 2)];
    const orphans = findExportOrphans({
      allExports: exports,
      importedNameCount: new Map<string, number>(),
      scope: 'working-tree',
      strict: false,
      changedSet: new Set<string>(['src/a.ts'])
    });
    expect(orphans.map((orphan) => orphan.name)).toEqual(['alpha']);
  });

  it('when strict is true in a limited scope, should ignore the changed set', () => {
    // given: two exports and an empty changed set with strict mode on
    // when: export orphans are found in git-diff scope with strict true
    // then: both exports are reported despite being outside the changed set
    const exports = [exported('alpha', 'src/a.ts', 1), exported('beta', 'src/b.ts', 2)];
    const orphans = findExportOrphans({
      allExports: exports,
      importedNameCount: new Map<string, number>(),
      scope: 'git-diff',
      strict: true,
      changedSet: new Set<string>()
    });
    expect(orphans.map((orphan) => orphan.name)).toEqual(['alpha', 'beta']);
  });
});

describe('render — orphan and report shapes', () => {
  it('when an export is orphaned, should expose exactly name, kind, sourceFile and line', () => {
    // given: one interface export with no imports
    // when: export orphans are found in scope all
    // then: the orphan record has the four report fields only
    const orphans = findExportOrphans({
      allExports: [exported('Shape', 'src/types.ts', 7, 'interface')],
      importedNameCount: new Map<string, number>(),
      scope: 'all',
      strict: false,
      changedSet: new Set<string>()
    });
    expect(orphans).toEqual([
      { name: 'Shape', kind: 'interface', sourceFile: 'src/types.ts', line: 7 }
    ]);
    expect(Object.keys(orphans[0] ?? {}).sort()).toEqual(['kind', 'line', 'name', 'sourceFile']);
  });

  it('when a report is assembled, should carry the top-level identity and warnings', () => {
    // given: arbitrary report metadata and empty orphan lists
    // when: the report is built
    // then: the metadata, zero counts and warnings are passed through
    const report = buildOrphanReport({
      projectRoot: '/proj',
      scannedAt: '2026-12-23T00:00:00.000Z',
      scope: 'working-tree',
      strict: false,
      warnings: ['one warning'],
      exportOrphans: [],
      importOrphans: [],
      cliSubcommandOrphans: [],
      docEndpointOrphans: []
    });
    expect(report).toEqual({
      projectRoot: '/proj',
      scannedAt: '2026-12-23T00:00:00.000Z',
      scope: 'working-tree',
      strict: false,
      counts: { export: 0, import: 0, cliSubcommand: 0, docEndpoint: 0 },
      exportOrphans: [],
      importOrphans: [],
      cliSubcommandOrphans: [],
      docEndpointOrphans: [],
      warnings: ['one warning']
    });
  });
});

describe('behavior — report de-duplication and sorting', () => {
  it('when orphan lists contain duplicates, should deduplicate each kind and sort the survivors', () => {
    // given: duplicate entries across all four kinds with unsorted inputs
    // when: the report is assembled from those lists
    // then: each kind keeps its first duplicate, sorts and reports the deduped count
    const report = buildOrphanReport({
      projectRoot: '/proj',
      scannedAt: '2026-12-23T00:00:00.000Z',
      scope: 'all',
      strict: true,
      warnings: ['w1', 'w2'],
      exportOrphans: [
        exported('zeta', 'src/z.ts', 1, 'const'),
        exported('alpha', 'src/a.ts', 2, 'function'),
        exported('zeta', 'src/z2.ts', 9, 'const')
      ],
      importOrphans: [
        imported('src/b.ts', 'A', 5, './x.js'),
        imported('src/b.ts', 'A', 5, './y.js'),
        imported('src/b.ts', 'B', 2, './x.js'),
        imported('src/a.ts', 'C', 9, './x.js')
      ],
      cliSubcommandOrphans: [cli('beta', 'b.ts'), cli('alpha', 'a.ts'), cli('beta', 'b2.ts')],
      docEndpointOrphans: [doc('/z', 'z.md'), doc('/a', 'a.md'), doc('/z', 'z2.md')]
    });
    expect(report.counts).toEqual({ export: 2, import: 3, cliSubcommand: 2, docEndpoint: 2 });
    expect(report.exportOrphans.map((orphan) => orphan.name)).toEqual(['alpha', 'zeta']);
    expect(report.exportOrphans[1]?.sourceFile).toBe('src/z.ts');
    expect(
      report.importOrphans.map((orphan) => `${orphan.importer}:${orphan.symbol}:${orphan.line}`)
    ).toEqual(['src/a.ts:C:9', 'src/b.ts:B:2', 'src/b.ts:A:5']);
    expect(report.cliSubcommandOrphans.map((orphan) => orphan.name)).toEqual(['alpha', 'beta']);
    expect(report.cliSubcommandOrphans[1]?.sourceFile).toBe('b.ts');
    expect(report.docEndpointOrphans.map((orphan) => orphan.endpoint)).toEqual(['/a', '/z']);
    expect(report.docEndpointOrphans[1]?.declaredIn).toBe('z.md');
    expect(report.warnings).toEqual(['w1', 'w2']);
  });
});
