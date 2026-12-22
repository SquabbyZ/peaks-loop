// tests/unit/services/scan/api-surface-format.test.ts
//
// Markdown rendering for the API-surface inventory report: header, the four
// sections, per-kind entry line shapes (CLI, service, type, constant) and the
// truncation counter line.
//
// Dimensions covered: behavior, render, a11y (human-readable report lines).
// Omitted: integration — pure string formatter over an in-memory report object.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { formatApiSurfaceMarkdown } from '../../../../src/services/scan/api-surface-format.js';
import type { ApiSurfaceReport } from '../../../../src/services/scan/api-surface-types.js';

declareDimensions(
  'tests/unit/services/scan/api-surface-format.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'pure string formatter over an in-memory report object; no fs or process edge'
    }
  ]
);

function report(overrides: Partial<ApiSurfaceReport> = {}): ApiSurfaceReport {
  return {
    projectRoot: '/repo',
    scannedAt: '2026-01-01T00:00:00.000Z',
    counts: { cli: 1, service: 1, type: 1, constant: 1 },
    cli: [{ name: 'demo', description: 'demo command', sourceFile: 'src/cli/demo.ts' }],
    service: [
      {
        name: 'runThing',
        kind: 'function',
        isAsync: true,
        sourceFile: 'src/services/thing.ts',
        line: 3
      }
    ],
    type: [{ name: 'Thing', kind: 'interface', sourceFile: 'src/services/thing.ts', line: 9 }],
    constant: [{ name: 'LIMIT', sourceFile: 'src/services/thing.ts', line: 12 }],
    warnings: [],
    ...overrides
  };
}

describe('behavior — report header and section counts', () => {
  it('when a report is formatted, should render the header with project, timestamp and counts', () => {
    // given: a report with one entry in each section
    // when: it is formatted with default options
    // then: the header names the project root, scan time and all four counts
    const lines = formatApiSurfaceMarkdown(report()).split('\n');

    expect(lines[0]).toBe('## API surface inventory');
    expect(lines).toContain('**Project:** /repo');
    expect(lines).toContain('**Generated:** 2026-01-01T00:00:00.000Z');
    expect(lines).toContain('**Counts:** cli=1 service=1 type=1 constant=1');
  });

  it('when a report is empty, should still render all four section headings with zero counts', () => {
    // given: a report with empty arrays and zero counts
    // when: it is formatted
    // then: every section heading appears with (0) and no entries
    const text = formatApiSurfaceMarkdown(
      report({
        counts: { cli: 0, service: 0, type: 0, constant: 0 },
        cli: [],
        service: [],
        type: [],
        constant: []
      })
    );

    expect(text).toContain('### CLI subcommands (0)');
    expect(text).toContain('### Service exports (0)');
    expect(text).toContain('### Public types (0)');
    expect(text).toContain('### Module constants (0)');
    expect(text).not.toContain('- ... and');
  });
});

describe('render — entry line formats per section', () => {
  it('when entries are rendered, should format CLI, service, type and constant lines distinctly', () => {
    // given: a report with one CLI, one async service, one type and one constant entry
    // when: it is formatted
    // then: each section uses its own backtick and metadata shape
    const text = formatApiSurfaceMarkdown(report());

    expect(text).toContain('- `peaks demo` — demo command');
    expect(text).toContain('- `src/services/thing.ts:runThing` — async function');
    expect(text).toContain('- `Thing` — `interface` (from `src/services/thing.ts`)');
    expect(text).toContain('- `LIMIT` — `const` (from `src/services/thing.ts`)');
  });

  it('when service entries include sync and async variants, should mark only async entries', () => {
    // given: two service entries, one async and one sync class
    // when: the report is formatted
    // then: the async keyword appears before the kind only on the first
    const text = formatApiSurfaceMarkdown(
      report({
        counts: { cli: 0, service: 2, type: 0, constant: 0 },
        cli: [],
        type: [],
        constant: [],
        service: [
          {
            name: 'go',
            kind: 'function',
            isAsync: true,
            sourceFile: 'src/a.ts',
            line: 1
          },
          {
            name: 'Maker',
            kind: 'class',
            isAsync: false,
            sourceFile: 'src/b.ts',
            line: 2
          }
        ]
      })
    );

    expect(text).toContain('- `src/a.ts:go` — async function');
    expect(text).toContain('- `src/b.ts:Maker` — class');
    expect(text).not.toContain('sync class');
  });

  it('when a type entry omits its kind, should fall back to the const label', () => {
    // given: a type section entry whose optional kind is absent
    // when: the report is formatted
    // then: the entry line renders `const` as the kind label
    const entry = { name: 'Bare', sourceFile: 'src/bare.ts', line: 4 } as {
      name: string;
      sourceFile: string;
      line: number;
      kind?: string;
    };
    const text = formatApiSurfaceMarkdown(
      report({
        counts: { cli: 0, service: 0, type: 1, constant: 0 },
        cli: [],
        service: [],
        constant: [],
        type: [entry as never]
      })
    );

    expect(text).toContain('- `Bare` — `const` (from `src/bare.ts`)');
  });
});

describe('behavior — truncated counts and options', () => {
  it('when truncation leaves more entries, should append a more line per truncated section', () => {
    // given: a report with one CLI entry but a truncated count of four, and exact counts elsewhere
    // when: formatted with truncatedCounts
    // then: only the CLI section prints the missing count
    const text = formatApiSurfaceMarkdown(report(), {
      maxPerKind: 1,
      truncatedCounts: { cli: 4, service: 1, type: 1, constant: 1 }
    });

    expect(text).toContain('- ... and 3 more');
    expect(text.match(/- \.\.\. and \d+ more/g)).toHaveLength(1);
  });

  it('when a truncated count is below the rendered length, should not print a negative more line', () => {
    // given: a truncated count smaller than the number of rendered entries
    // when: the report is formatted
    // then: the more line is suppressed because only positive remainders print
    const text = formatApiSurfaceMarkdown(report(), {
      truncatedCounts: { cli: 0, service: 0, type: 0, constant: 0 }
    });

    expect(text).not.toContain('- ... and');
  });

  it('when options are omitted, should render every entry without truncation', () => {
    // given: a report with default options
    // when: the report is formatted
    // then: all entries appear and no truncation line exists
    const text = formatApiSurfaceMarkdown(report());

    expect(text).toContain('- `peaks demo` — demo command');
    expect(text).not.toContain('more');
  });
});
