// tests/unit/services/design/audit-report-markdown.test.ts
//
// The S7 audit's durable markdown and JSON renderers: score cells, read-gap
// summaries, render evidence, dimension table, page findings, top fixes,
// unmeasured/known-gap lists and JSON field sanitisation.
//
// Dimensions: render, behavior, a11y. Omitted: integration — pure renderers
// over in-memory report data; file writing lives in audit-report tests.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  AUDIT_JSON_SCHEMA_VERSION,
  renderAuditJson,
  renderAuditMarkdown
} from '../../../../src/services/design/audit/audit-report-markdown.js';
import type {
  AuditReport,
  AuditReportMeta
} from '../../../../src/services/design/audit/audit-report.js';
import type { AuditFinding } from '../../../../src/services/design/audit/audit-finding.js';
import type { DimensionScore } from '../../../../src/services/design/audit/audit-scoring.js';

declareDimensions(
  'tests/unit/services/design/audit-report-markdown.test.ts',
  ['render', 'behavior', 'a11y'],
  [
    {
      dim: 'integration',
      reason:
        'pure renderers over in-memory report data; file writing is covered by audit-report tests'
    }
  ]
);

const META: AuditReportMeta = { appRoot: '/app', rid: 'r1', generatedAt: '2026-12-22T00:00:00Z' };
const META_NO_RID: AuditReportMeta = { appRoot: '/app', generatedAt: '2026-12-22T00:00:00Z' };

function finding(overrides: Partial<AuditFinding> = {}): AuditFinding {
  return {
    dimension: 'spacing',
    severity: 'soft',
    file: 'src/a.tsx',
    line: 1,
    value: 'p-[13px]',
    expected: '12px',
    humanText: '间距不在刻度上',
    techText: 'src/a.tsx:1 spacing:p-[13px] off-ladder',
    ...overrides
  };
}

function dimension(overrides: Partial<DimensionScore> = {}): DimensionScore {
  return {
    dimension: 'spacing',
    score: 67,
    judged: true,
    distinctSites: 1,
    measured: 9,
    onContract: 6,
    hard: 0,
    soft: 1,
    unmeasured: 0,
    ...overrides
  };
}

type Usage = AuditReport['data']['render']['captures'][number];
function usage(overrides: Partial<Usage> = {}): Usage {
  return {
    capture: 'probe/full-page.png',
    slug: '/home',
    decoded: true,
    maskShare: 12.5,
    boundTo: 'pages/home.tsx',
    ...overrides
  };
}

type Fix = AuditReport['data']['topFixes'][number];
function fix(overrides: Partial<Fix> = {}): Fix {
  return {
    dimension: 'spacing',
    severity: 'soft',
    count: 1,
    sites: 1,
    humanText: '间距不在刻度上',
    techText: 'src/a.tsx:1 spacing:p-[13px] off-ladder',
    ...overrides
  };
}

type Unmeasured = AuditReport['data']['unmeasured'][number];
function unmeasured(overrides: Partial<Unmeasured> = {}): Unmeasured {
  return {
    dimension: 'spacing',
    file: 'src/a.tsx',
    line: 5,
    humanText: '无法判断的间距',
    techText: 'src/a.tsx:5 spacing:calc(4px * 2) unmeasured',
    ...overrides
  };
}

type Page = AuditReport['pages'][number];
function page(overrides: Partial<Page> = {}): Page {
  return {
    path: 'pages/home.tsx',
    score: 80,
    dimensions: [],
    findings: [finding()],
    ...overrides
  };
}

type ReportInput = {
  overall?: number | null;
  dimensions?: DimensionScore[];
  pages?: Page[];
  scope?: AuditReport['data']['scope'];
  state?: AuditReport['data']['state'];
  render?: AuditReport['data']['render'];
  topFixes?: AuditReport['data']['topFixes'];
  unmeasured?: AuditReport['data']['unmeasured'];
  knownGaps?: AuditReport['data']['knownGaps'];
  verdict?: AuditReport['data']['verdict'];
};
function makeReport(input: ReportInput = {}): AuditReport {
  const overall = input.overall === undefined ? 80 : input.overall;
  const dimensions = input.dimensions ?? [dimension()];
  const pages = input.pages ?? [page()];
  const scope = input.scope ?? {
    pageRoots: ['pages'],
    pageRootsDeclared: true,
    scored: 1,
    context: 0,
    valueFiles: 1,
    note: 'scored 1 page unit under pageRoots pages'
  };
  const state = input.state ?? { scored: [], skipped: [], readGaps: [], truncated: false };
  const render = input.render ?? { captures: [], gap: null, pageUnits: 0, pagesWithoutCapture: 0 };
  return {
    data: {
      contract: null,
      scope,
      state,
      render,
      pages,
      overall,
      dimensions,
      topFixes: input.topFixes ?? [],
      unmeasured: input.unmeasured ?? [],
      knownGaps: input.knownGaps ?? [],
      verdict: input.verdict ?? 'clean'
    },
    overall,
    dimensions,
    pages
  };
}
describe('(render) full markdown report', () => {
  it('when every report section is populated, should render all lines and branches', () => {
    // given: a findings report with low-sample/null/not-judged rows, captures, pages, fixes and gaps
    // when: renderAuditMarkdown runs
    // then: every section and both singular/plural variants render
    const report = makeReport({
      overall: 40,
      dimensions: [
        dimension(),
        dimension({ dimension: 'color', score: 0, lowSample: true }),
        dimension({ dimension: 'states', score: null, judged: true }),
        dimension({ dimension: 'contrast', score: null, judged: false, soft: 0 })
      ],
      scope: {
        pageRoots: ['pages'],
        pageRootsDeclared: true,
        scored: 2,
        context: 1,
        valueFiles: 3,
        note: 'scored 2 page units under pageRoots pages'
      },
      state: {
        scored: ['spacing', 'type'],
        skipped: ['states'],
        readGaps: [
          'src/a.tsx -> lodash/fp (not followed)',
          'src/b.tsx -> lodash/map (not followed)',
          'src/c.tsx -> @scope/pkg/sub (not followed)',
          'alias src/x'
        ],
        truncated: true
      },
      render: {
        captures: [
          usage(),
          usage({
            capture: 'bad.png',
            slug: null,
            decoded: false,
            maskShare: null,
            boundTo: null
          })
        ],
        gap: 'reader hit its 200-file cap',
        pageUnits: 3,
        pagesWithoutCapture: 2
      },
      pages: [
        page({
          path: 'pages/a.tsx',
          score: 80,
          truncated: true,
          findings: [
            finding(),
            finding({
              severity: 'hard',
              dimension: 'a11y',
              humanText: 'hard issue',
              techText: 'h'
            }),
            finding({ severity: 'unmeasured', humanText: 'gap', techText: 'g' })
          ]
        }),
        page({
          path: 'pages/b.tsx',
          score: 100,
          dimensions: [],
          findings: [finding({ severity: 'unmeasured' })]
        })
      ],
      topFixes: [
        fix({ count: 1, sites: 1, dimension: 'color', severity: 'hard' }),
        fix({ count: 2, sites: 3, dimension: 'spacing', severity: 'soft' })
      ],
      unmeasured: [unmeasured(), unmeasured({ dimension: 'color', file: 'src/b.tsx', line: 9 })],
      knownGaps: [
        { id: 'g1', text: 'known one', reason: 'because' },
        { id: 'g2', text: 'known two' }
      ],
      verdict: 'findings'
    });
    const markdown = renderAuditMarkdown(report, META);
    expect(markdown.startsWith('schemaVersion: 7\nrid: r1\ngeneratedAt: ')).toBe(true);
    expect(markdown).toContain('audit-verdict: findings');
    expect(markdown).toContain('- app root: /app');
    expect(markdown).toContain('- overall score: 40 (the worst page, never an average)');
    expect(markdown).toContain('- scope: scored 2 page units under pageRoots pages');
    expect(markdown).toContain(
      '- runtime state scored: spacing, type; skipped: states | read gaps: 4 gaps: 3 package imports (lodash, @scope/pkg); 1 other | truncated: yes'
    );
    expect(markdown).toContain('| spacing | 67 | 9 | 6 | 1 | 0 | 1 | 0 |');
    expect(markdown).toContain('| color | 0 (low sample) |');
    expect(markdown).toContain('| states | null |');
    expect(markdown).toContain('| contrast | not judged |');
    expect(markdown).toContain(
      '- probe/full-page.png — non-app mask 12.5% — bound to pages/home.tsx'
    );
    expect(markdown).toContain('- bad.png — refused (see the unmeasured gap) — bound to no page');
    expect(markdown).toContain(
      '- page units without a capture: 2 of 3 (their render dimensions are absent, not 0)'
    );
    expect(markdown).toContain('- capture read gap: reader hit its 200-file cap');
    expect(markdown).toContain('### pages/a.tsx — 80 (import closure truncated)');
    expect(markdown).toContain('- (hard) hard issue\n  `h`');
    expect(markdown).not.toContain('- (unmeasured)');
    expect(markdown).toContain('### pages/b.tsx — 100\n\n- no hard or soft findings');
    expect(markdown).toContain('1. hard × 1 view — color (1 site)');
    expect(markdown).toContain('2. soft × 2 views — spacing (3 sites)');
    expect(markdown).toContain('- known one (known gap: because)');
    expect(markdown).toContain('- known two (known gap: no source-readable signal)');
    expect(markdown).toContain('- spacing src/a.tsx:5 — 无法判断的间距');
    expect(markdown).toContain('  `src/a.tsx:5 spacing:calc(4px * 2) unmeasured`');
  });
  it('when a report has no scored UI, should render the not-a-UI verdict and empty sections', () => {
    // given: a not-a-ui-project report with every list empty and no rid
    // when: renderAuditMarkdown runs
    // then: no dimension/number is claimed and each empty section says so
    const report = makeReport({
      overall: null,
      dimensions: [],
      pages: [],
      render: { captures: [], gap: null, pageUnits: 0, pagesWithoutCapture: 0 },
      topFixes: [],
      unmeasured: [],
      knownGaps: [],
      verdict: 'not-a-ui-project'
    });
    const markdown = renderAuditMarkdown(report, META_NO_RID);
    expect(markdown).toContain('rid: (none)');
    expect(markdown).toContain('audit-verdict: not-a-ui-project');
    expect(markdown).toContain(
      '- verdict: not a UI project — no dimension is scored; this is neither 0 nor a pass.'
    );
    expect(markdown).toContain(
      'No dimension was scored: the app root has no UI source, so this is neither 0 nor a pass.'
    );
    expect(markdown).toContain(
      '- no capture was supplied: every render dimension is absent, not 0.'
    );
    expect(markdown).toContain(
      '- runtime state scored: default; skipped: none | read gaps: none | truncated: no'
    );
    expect(markdown).toContain('## Pages\n\n- (none)\n\n## Top 3 fixes');
    expect(markdown).toContain('## Top 3 fixes\n\n- (none)');
    expect(markdown).toContain('## Unmeasured\n\n- (none)');
  });
  it('when captures exist without a read gap, should omit the capture read gap line', () => {
    // given: a report with one capture and a null render gap
    // when: renderAuditMarkdown runs
    // then: the page-unit line renders and no capture read gap line appears
    const report = makeReport({
      render: {
        captures: [usage()],
        gap: null,
        pageUnits: 1,
        pagesWithoutCapture: 0
      }
    });
    const markdown = renderAuditMarkdown(report, META);
    expect(markdown).toContain('- page units without a capture: 0 of 1');
    expect(markdown).not.toContain('- capture read gap:');
  });
  it('when known gaps exist but unmeasured items are empty, should list gaps then none', () => {
    // given: one known gap with no reason and an empty unmeasured list
    // when: renderAuditMarkdown runs
    // then: the gap gets the default reason followed by the none marker
    const report = makeReport({ knownGaps: [{ id: 'g', text: 'gap text' }] });
    const markdown = renderAuditMarkdown(report, META);
    expect(markdown).toContain('- gap text (known gap: no source-readable signal)\n- (none)');
  });
});
describe('(behavior) read-gap summary branches', () => {
  it('when gap entries have no parseable package name, should omit the package list', () => {
    // given: one non-followed gap without a package arrow
    // when: renderAuditMarkdown renders the state line
    // then: the summary counts one package import without a parenthesised list
    const report = makeReport({
      state: { scored: [], skipped: [], readGaps: ['x (not followed)'], truncated: false }
    });
    const markdown = renderAuditMarkdown(report, META);
    expect(markdown).toContain(
      '- runtime state scored: default; skipped: none | read gaps: 1 gaps: 1 package imports | truncated: no'
    );
  });
  it('when only alias gaps exist, should summarize them as other', () => {
    // given: two alias gaps and no package imports
    // when: renderAuditMarkdown renders the state line
    // then: the summary shows two other gaps with no package imports part
    const report = makeReport({
      state: { scored: [], skipped: [], readGaps: ['alias a', 'alias b'], truncated: false }
    });
    const markdown = renderAuditMarkdown(report, META);
    expect(markdown).toContain('read gaps: 2 gaps: 2 other |');
  });
  it('when more than five packages appear, should cite only the five most frequent', () => {
    // given: six distinct package gaps with one occurrence each
    // when: renderAuditMarkdown renders the state line
    // then: the first five sorted names are listed and the sixth is omitted
    const readGaps = ['pkg-a', 'pkg-b', 'pkg-c', 'pkg-d', 'pkg-e', 'pkg-f'].map(
      (name) => `src/x -> ${name}/file (not followed)`
    );
    const report = makeReport({
      state: { scored: [], skipped: [], readGaps, truncated: false }
    });
    const markdown = renderAuditMarkdown(report, META);
    expect(markdown).toContain(
      'read gaps: 6 gaps: 6 package imports (pkg-a, pkg-b, pkg-c, pkg-d, pkg-e) |'
    );
    expect(markdown).not.toContain('pkg-f');
  });
});
describe('(a11y) report text sanitization', () => {
  it('when markdown fields carry control sequences, should strip them from every line', () => {
    // given: a report whose paths, capture, gap, note and read gap embed CSI sequences
    // when: renderAuditMarkdown runs
    // then: no control bytes survive and the printable text is reassembled
    const report = makeReport({
      scope: {
        pageRoots: ['pages'],
        pageRootsDeclared: true,
        scored: 1,
        context: 0,
        valueFiles: 1,
        note: 'scope\u001b[2Jnote'
      },
      state: {
        scored: ['spacing'],
        skipped: [],
        readGaps: ['src/x -> bad\u001b[31mpkg/file (not followed)'],
        truncated: false
      },
      render: {
        captures: [usage({ capture: 'cap\u001b[2J.png', boundTo: 'pages/home\u001b[31m.tsx' })],
        gap: 'gap\u001b[2Jtext',
        pageUnits: 1,
        pagesWithoutCapture: 0
      },
      pages: [
        page({ path: 'pages/a\u001b[2Jb.tsx', findings: [finding({ severity: 'unmeasured' })] })
      ],
      unmeasured: [unmeasured({ file: 'src/u\u001b[31mf.tsx' })]
    });
    const markdown = renderAuditMarkdown(report, META);
    expect(markdown).not.toContain('\u001b');
    expect(markdown).not.toContain('[2J');
    expect(markdown).not.toContain('[31m');
    expect(markdown).toContain('- scope: scopenote');
    expect(markdown).toContain(
      '- runtime state scored: spacing; skipped: none | read gaps: 1 gaps: 1 package imports (badpkg) | truncated: no'
    );
    expect(markdown).toContain('- cap.png — non-app mask 12.5% — bound to pages/home.tsx');
    expect(markdown).toContain('- capture read gap: gaptext');
    expect(markdown).toContain('### pages/ab.tsx — 80');
    expect(markdown).toContain('- spacing src/uf.tsx:5 —');
  });
  it('when JSON fields carry control sequences, should sanitize every file field and keep nulls', () => {
    // given: hostile page/finding/unmeasured/capture/state fields plus a null gap variant
    // when: renderAuditJson runs
    // then: every string is stripped and the document has no raw control byte
    const report = makeReport({
      overall: 50,
      state: {
        scored: ['spacing'],
        skipped: [],
        readGaps: ['clean\u001b[31mgap'],
        truncated: true
      },
      render: {
        captures: [
          usage({
            capture: 'cap\u001b[2J.png',
            slug: 'slug\u001b[31mx',
            boundTo: 'pages/home\u001b[2J.tsx'
          }),
          usage({ capture: 'bad.png', slug: null, boundTo: null, decoded: false, maskShare: null })
        ],
        gap: 'gap\u001b[2Jtext',
        pageUnits: 2,
        pagesWithoutCapture: 1
      },
      pages: [
        page({
          path: 'pages/a\u001b[2Jb.tsx',
          findings: [finding({ file: 'src/f\u001b[31m.tsx' })]
        })
      ],
      unmeasured: [unmeasured({ file: 'unm\u001b[2Jf.tsx' })],
      topFixes: [fix()],
      knownGaps: [{ id: 'g', text: 'gap text' }],
      verdict: 'findings'
    });
    const document = renderAuditJson(report, META);
    expect(document.schemaVersion).toBe(AUDIT_JSON_SCHEMA_VERSION);
    expect(document.rid).toBe('r1');
    expect(document.overall).toBe(50);
    expect(document.pages[0]?.path).toBe('pages/ab.tsx');
    expect(document.pages[0]?.findings[0]?.file).toBe('src/f.tsx');
    expect(document.unmeasured[0]?.file).toBe('unmf.tsx');
    expect(document.render.captures[0]).toMatchObject({
      capture: 'cap.png',
      slug: 'slugx',
      boundTo: 'pages/home.tsx',
      decoded: true,
      maskShare: 12.5
    });
    expect(document.render.captures[1]).toMatchObject({
      capture: 'bad.png',
      slug: null,
      boundTo: null,
      decoded: false,
      maskShare: null
    });
    expect(document.render.gap).toBe('gaptext');
    expect(document.state.readGaps).toEqual(['cleangap']);
    expect(JSON.stringify(document)).not.toContain('\u001b');

    const withNulls = renderAuditJson(
      makeReport({
        render: {
          captures: [usage({ slug: null, boundTo: null })],
          gap: null,
          pageUnits: 1,
          pagesWithoutCapture: 0
        }
      }),
      META_NO_RID
    );
    expect(withNulls.rid).toBeNull();
    expect(withNulls.render.gap).toBeNull();
    expect(withNulls.render.captures[0]?.slug).toBeNull();
    expect(withNulls.render.captures[0]?.boundTo).toBeNull();
  });
});
