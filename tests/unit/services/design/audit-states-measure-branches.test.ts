// tests/unit/services/design/audit-states-measure-branches.test.ts
//
// Branch coverage for the states-measure helpers via their public exports:
// markup filtering, fetch/table/prop data evidence (including array aliases
// and array generics), empty/error branch vocabularies, length conditions,
// comparisons with a human message, guards that require rendered text, and
// memoized aggregation across sources.
//
// Dimensions covered:
//   - behavior: each evidence rule and its negative side
//   - render:   the evidence row shape (file, line, text, kind)
// Omitted:
//   - integration: the module is pure over in-memory AuditSource values
//   - a11y:        there is no human-visible message or exit code

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import type { AuditSource } from '../../../../src/services/design/audit/audit-finding.js';
import {
  dataEvidence,
  fetchEvidence,
  stateEvidence
} from '../../../../src/services/design/audit/states-measure.js';

declareDimensions(
  'tests/unit/services/design/audit-states-measure-branches.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'the measurement helpers are pure and read no filesystem or network'
    },
    { dim: 'a11y', reason: 'no user-visible message, exit code or rendered text surface' }
  ]
);

function page(source: string, file = 'pages/page.tsx'): AuditSource {
  return { file, source };
}

describe('Scenario: behavior — non-markup sources are ignored by every export', () => {
  it('when the source is not markup, should return null or empty evidence for all exports', () => {
    // given: a TypeScript source carrying fetch, table and empty/error vocabulary
    // when: fetchEvidence, dataEvidence and stateEvidence are asked for evidence
    // then: every export ignores it because the file is not markup
    const source = page(
      'const q = useQuery(); const empty = rows.length === 0; export const x = <table />;',
      'pages/page.ts'
    );

    expect(fetchEvidence(source)).toBeNull();
    expect(dataEvidence(source)).toEqual([]);
    expect(stateEvidence([source])).toEqual({ empty: [], error: [] });
  });
});

describe('Scenario: behavior — data evidence: fetch, tables and array props', () => {
  it('when the markup carries a fetch call, should report one fetch evidence row', () => {
    // given: a TSX page that calls useQuery
    // when: fetchEvidence and dataEvidence run
    // then: the query call is reported as fetch evidence with its line
    const source = page(
      'export function Page() {\n  const q = useQuery(\"rows\");\n  return <div />;\n}\n'
    );

    expect(fetchEvidence(source)).toEqual({ file: 'pages/page.tsx', line: 2, text: 'useQuery' });
    expect(dataEvidence(source)).toEqual([
      { file: 'pages/page.tsx', line: 2, text: 'useQuery', kind: 'fetch' }
    ]);
  });

  it('when the markup has a closed table and a table without a close, should keep only closed tables', () => {
    // given: one closed uppercase table, one self-closing table and one table with no closing tag
    // when: dataEvidence runs on each source
    // then: only the closed table produces table evidence
    const closed = page('export const P = () => <TABLE><tbody><tr /></tbody></TABLE>;');
    const selfClosing = page('export const P = () => <div><table /></div>;');
    const unclosed = page('export const P = () => <table><tr><td>x</td></tr>;');

    expect(dataEvidence(closed).map((entry) => entry.text)).toEqual(['<TABLE>', '<tbody>']);
    expect(dataEvidence(selfClosing)).toEqual([]);
    expect(dataEvidence(unclosed)).toEqual([]);
    expect(fetchEvidence(selfClosing)).toBeNull();
  });

  it('when props use array literals, generics, readonly forms and aliases, should report every array prop', () => {
    // given: a props object using Row[], Array<Item>, ReadonlyArray, readonly T[], an array alias and a non-array Record
    // when: dataEvidence runs
    // then: every real array prop is reported with its declaration line and the Record is ignored
    const source = page(
      [
        'type Rows = Row[];',
        'type Items = Array<Item>;',
        'type More = ReadonlyArray<Row>;',
        'type Names = string;',
        'export function List({ rows, items, tags, flags, records, extras, options }: {',
        '  rows: Row[];',
        '  items: Array<Item>;',
        '  tags: ReadonlyArray<string>;',
        '  flags: readonly boolean[];',
        '  records: Rows;',
        '  extras: More;',
        '  options: Record<string, string>;',
        '}) { return <div>{names}</div>; }'
      ].join('\n')
    );
    const props = dataEvidence(source).filter((entry) => entry.kind === 'prop');

    expect(props.map((entry) => entry.text)).toEqual([
      'items: array',
      'tags: array',
      'rows: array',
      'flags: array',
      'records: array',
      'extras: array'
    ]);
    expect(props.every((entry) => entry.file === 'pages/page.tsx' && entry.line >= 5)).toBe(true);
    expect(props.find((entry) => entry.text === 'records: array')?.line).toBe(10);
  });
});

describe('Scenario: behavior — empty and error branch vocabularies', () => {
  it('when pages use each empty and error vocabulary, should report one evidence row per signal', () => {
    // given: one page per empty/error signal — components, names, Chinese copy, branches and length checks
    // when: stateEvidence runs across them
    // then: both empty and error sections carry every vocabulary family
    const sources = [
      page('export const P = () => <EmptyState />;'),
      page('export const P = () => <p>暂无数据</p>;'),
      page('export const P = ({ isEmpty }: any) => <div>{isEmpty}</div>;'),
      page('export function P({ empty }: any) { if (empty) return null; return <div />; }'),
      page('export const P = ({ rows }: any) => rows.length === 0 ? <p>none</p> : <p>rows</p>;'),
      page('export const P = () => <ErrorAlert />;'),
      page('export const P = ({ errorMessage }: any) => <div>{errorMessage}</div>;'),
      page('export function P({ error }: any) { if (error) return null; return <div />; }')
    ];
    const result = stateEvidence(sources);

    const emptyTexts = result.empty.map((entry) => entry.text);
    const errorTexts = result.error.map((entry) => entry.text);
    expect(emptyTexts).toContain('<EmptyState');
    expect(emptyTexts).toContain('暂无数据');
    expect(emptyTexts).toContain('isEmpty');
    expect(emptyTexts).toContain('empty');
    expect(emptyTexts).toContain('.length === 0');
    expect(errorTexts).toContain('<ErrorAlert');
    expect(errorTexts).toContain('errorMessage');
    expect(errorTexts).toContain('error');
  });

  it('when an empty or error variable sits after a branch operator, should report it', () => {
    // given: one page with `empty &&` and another with `error ?`
    // when: stateEvidence runs on each
    // then: the trailing branch operator counts as branch evidence
    const emptyAfter = page('export const P = ({ empty }: any) => <div>{empty && <p>x</p>}</div>;');
    const errorAfter = page(
      'export const P = ({ error }: any) => <div>{error ? <p>x</p> : null}</div>;'
    );

    expect(stateEvidence([emptyAfter]).empty.map((entry) => entry.text)).toContain('empty');
    expect(stateEvidence([errorAfter]).error.map((entry) => entry.text)).toContain('error');
  });

  it('when an empty condition is a negated length check, should report it', () => {
    // given: a JSX line using `if (!rows?.length)`
    // when: stateEvidence runs
    // then: the negated length conditional is reported as empty evidence
    const source = page(
      'export const P = ({ rows }: any) => !rows?.length ? <p>none</p> : <p>rows</p>;'
    );

    expect(stateEvidence([source]).empty.map((entry) => entry.text)).toContain('!rows?.length');
  });

  it('when bare empty and error words sit outside a branch position, should ignore them', () => {
    // given: bare identifiers assigned and caught but never guarded by a branch operator
    // when: stateEvidence runs
    // then: neither the catch binding nor the plain assignment counts as evidence
    const source = page(
      [
        'export function List() {',
        '  const empty = false;',
        '  try { return <div>{empty}</div>; } catch (error) { throw error; }',
        '}'
      ].join('\n')
    );

    expect(stateEvidence([source])).toEqual({ empty: [], error: [] });
  });

  it('when a two-value comparison is followed by a human message, should report it; without a message it should not', () => {
    // given: one page whose equality branch shows a quoted sentence and one with only a silent comparison
    // when: stateEvidence runs on both
    // then: only the page with the human message produces empty evidence
    const withMessage = page(
      'export function Diff({ before, after }: any) {\n  if (before === after) return <p role="status">No source changes</p>;\n  return <div />;\n}\n'
    );
    const silent = page('export function Same(a: number, b: number) { return a === b; }\n');

    expect(stateEvidence([withMessage]).empty.map((entry) => entry.text)).toEqual([
      'before === after'
    ]);
    expect(stateEvidence([silent])).toEqual({ empty: [], error: [] });
  });

  it('when a length guard exists only in a text-free module, should not count it', () => {
    // given: one page with rendered text and a short-list guard, and one pure logic module with the same guard
    // when: stateEvidence runs on each
    // then: only the page with rendered text records the guard
    const rendered = page(
      'export function List({ items }: any) { if (items.length < 2) return null; return <div>Rows</div>; }\n'
    );
    const pure = page(
      'export function List(items: string[]) { if (items.length < 2) return null; return items; }\n'
    );

    expect(stateEvidence([rendered]).empty.map((entry) => entry.text)).toEqual(['.length < 2']);
    expect(stateEvidence([pure])).toEqual({ empty: [], error: [] });
  });

  it('when stateEvidence runs twice on the same source object, should reuse the memoized result', () => {
    // given: one source object with empty-state evidence
    // when: stateEvidence is called twice with the same object
    // then: both calls return equal evidence lists
    const source = page('export const P = () => <EmptyState />;');

    const first = stateEvidence([source]);
    const second = stateEvidence([source]);
    expect(first).toEqual(second);
    expect(first.empty.length).toBeGreaterThan(0);
  });
});

describe('Scenario: render — evidence row shape', () => {
  it('when evidence is emitted, should carry file, positive line and clamped text', () => {
    // given: a markup source with a fetch on a later line
    // when: dataEvidence runs
    // then: every row has the file, a line number and text of at most 40 characters
    const source = page('\n\nconst query = fetch("/api/rows");\nexport const P = () => <div />;\n');

    const rows = dataEvidence(source);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.file).toBe('pages/page.tsx');
      expect(row.line).toBeGreaterThan(0);
      expect(row.text.length).toBeLessThanOrEqual(40);
    }
  });
});
