// tests/unit/services/audit/enforcers/lint-reference-shape.test.ts
//
// Theme H/I/J reference-shape enforcers: structural headings, cross-reference
// resolution, self/orphan link detection, size caps and the top-of-file
// Overview requirement. Dimensions covered: behavior, render, integration, a11y.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../../_setup/4dim-template.js';
import {
  lintApplicableTaskLevels,
  lintCrossRefResolves,
  lintH1TitleRequired,
  lintH2CountLe12,
  lintLineCountLe800,
  lintNoOrphanLink,
  lintNoSelfReference,
  lintOverviewNearTop,
  lintSeeAlsoSection,
  type ReferenceFile
} from '../../../../../src/services/audit/enforcers/lint-reference-shape.js';

declareDimensions('tests/unit/services/audit/enforcers/lint-reference-shape.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeRef(body: string, overrides: Partial<ReferenceFile> = {}): ReferenceFile {
  return {
    skill: 'peaks-test',
    name: overrides.name ?? 'foo.md',
    path: overrides.path ?? 'skills/peaks-test/references/foo.md',
    body,
    lines: overrides.lines ?? body.split('\n')
  };
}

function makeTempDir(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-ref-shape-'));
  roots.push(root);
  return root;
}

describe('behavior — heading and declaration enforcers', () => {
  it('when the reference has an H1 title, should pass lintH1TitleRequired', () => {
    // given: a body with an H1 title and one without a space after hash
    // when: both are checked
    // then: only the spaced title passes
    expect(lintH1TitleRequired(makeRef('# Reference title\n'))).toEqual([]);
    expect(lintH1TitleRequired(makeRef('intro\n# Title\n'))).toEqual([]);
    expect(lintH1TitleRequired(makeRef('#NoSpace\n'))).toHaveLength(1);
    expect(lintH1TitleRequired(makeRef(''))).toHaveLength(1);
  });

  it('when H1 is missing, should report the H1 catalog hit at line 1', () => {
    // given: a body with no H1 title
    // when: checked
    // then: the exact hit shape names the rule, file and line
    const ref = makeRef('plain text\n');
    expect(lintH1TitleRequired(ref)).toEqual([
      {
        catalogId: 'rl-ref-h1-title-required-001',
        rule: 'every references/*.md starts with `# <title>`',
        file: ref.path,
        line: 1,
        matchedText: '(missing `# <title>` first-line heading)'
      }
    ]);
  });

  it('when applicableTaskLevels appears in any accepted spelling, should pass', () => {
    // given: four declarations accepted by the task-level pattern
    // when: each is checked
    // then: every accepted spelling passes
    const bodies = [
      '# T\napplicableTaskLevels: L1a, L2\n',
      '# T\ntask levels: all\n',
      '# T\nApplies to L2\n',
      '# T\nAPPLIES TO L4\n'
    ];
    for (const body of bodies) {
      expect(lintApplicableTaskLevels(makeRef(body))).toEqual([]);
    }
  });

  it('when no task-level declaration exists, should report the task-level hit', () => {
    // given: a body without a task-level declaration
    // when: checked
    // then: one hit with the task-level catalog id
    const ref = makeRef('# T\nnothing here\n');
    const hits = lintApplicableTaskLevels(ref);
    expect(hits).toHaveLength(1);
    expect(hits[0]?.catalogId).toBe('rl-ref-applicable-task-levels-declared-001');
    expect(hits[0]?.matchedText).toBe('(missing applicableTaskLevels declaration)');
  });

  it('when a See also, Related or References heading exists, should pass', () => {
    // given: each accepted section heading and a case variant
    // when: checked
    // then: every variant passes
    const bodies = ['## See also\n', '## Related material\n', '## References\n', '## see also\n'];
    for (const body of bodies) {
      expect(lintSeeAlsoSection(makeRef(body))).toEqual([]);
    }
  });

  it('when no See also heading exists, should report the See-also hit', () => {
    // given: a body with no cross-link heading
    // when: checked
    // then: one See-also hit is returned
    const ref = makeRef('## Summary\nonly summary\n');
    const hits = lintSeeAlsoSection(ref);
    expect(hits).toHaveLength(1);
    expect(hits[0]?.catalogId).toBe('rl-ref-see-also-section-001');
    expect(hits[0]?.line).toBe(1);
  });
});

describe('integration — cross-reference resolution against disk and siblings', () => {
  it('when a linked file exists on disk or in siblings, should resolve without hits', () => {
    // given: a references dir containing inside.md and a sibling name
    // when: cross-references are resolved
    // then: disk resolution and the siblings list both satisfy the links
    const root = makeTempDir();
    const refsDir = join(root, 'skill', 'references');
    mkdirSync(refsDir, { recursive: true });
    writeFileSync(join(refsDir, 'inside.md'), '# Inside\n', 'utf8');
    writeFileSync(join(root, 'skill', 'shared.md'), '# Shared\n', 'utf8');
    const body = [
      '[a](inside.md)',
      '[b](./inside.md#section)',
      '[c](../shared.md)',
      '[d](references/inside.md)',
      '[e](sibling.md)'
    ].join('\n');
    expect(lintCrossRefResolves(makeRef(body), refsDir, ['sibling.md'])).toEqual([]);
  });

  it('when a linked file is missing everywhere, should report its line and target', () => {
    // given: a body with a broken link on line 3
    // when: resolved without siblings
    // then: each broken target is reported with its own line number
    const root = makeTempDir();
    const refsDir = join(root, 'references');
    mkdirSync(refsDir, { recursive: true });
    const body = '# Title\nintro\nsee [x](missing.md#frag)\nand [y](../gone.md)\n';
    const hits = lintCrossRefResolves(makeRef(body), refsDir, []);
    expect(hits).toEqual([
      {
        catalogId: 'rl-ref-cross-ref-resolves-001',
        rule: 'every `../<file>.md` link from a reference resolves',
        file: 'skills/peaks-test/references/foo.md',
        line: 3,
        matchedText: 'missing.md'
      },
      {
        catalogId: 'rl-ref-cross-ref-resolves-001',
        rule: 'every `../<file>.md` link from a reference resolves',
        file: 'skills/peaks-test/references/foo.md',
        line: 4,
        matchedText: 'gone.md'
      }
    ]);
  });

  it('when a reference links to itself, should report the self-link line', () => {
    // given: bodies linking to foo.md exactly and with a section fragment
    // when: checked
    // then: each self-link produces one hit at its line
    const exact = makeRef('# T\nsee [self](foo.md)\n');
    const frag = makeRef('# T\n\n[self](foo.md#part)\n');
    expect(lintNoSelfReference(exact)).toEqual([
      {
        catalogId: 'rl-ref-no-self-reference-001',
        rule: 'no reference file links to itself',
        file: exact.path,
        line: 2,
        matchedText: '(self-link to foo.md)'
      }
    ]);
    expect(lintNoSelfReference(frag)[0]?.line).toBe(3);
  });

  it('when bodies and lines disagree about a self-link, should fall back to line 1', () => {
    // given: a body containing the link but lines lacking it
    // when: checked
    // then: findLine misses and the hit defaults to line 1
    const ref = makeRef('# T\n[self](foo.md)\n', { lines: ['# T'] });
    expect(lintNoSelfReference(ref)[0]?.line).toBe(1);
  });

  it('when a reference does not link to itself, should report no self-reference hit', () => {
    // given: a body linking to another reference
    // when: checked
    // then: no hit is returned
    expect(lintNoSelfReference(makeRef('# T\n[other](bar.md)\n'))).toEqual([]);
  });

  it('when links are http, bare anchors or known extensions, should skip them', () => {
    // given: links that the orphan heuristic deliberately ignores
    // when: checked
    // then: none is reported
    const body = [
      '[a](http.example)',
      '[b](anchor)',
      '[c](docs/readme.md)',
      '[d](data.json)',
      '[e](src/app.ts)'
    ].join('\n');
    expect(lintNoOrphanLink(makeRef(body))).toEqual([]);
  });

  it('when links target other paths with a slash or dot, should report orphan hits', () => {
    // given: links to a png, a bare filename with extension and a directory path
    // when: checked
    // then: each is reported at its line with the raw target
    const body = '[a](assets/logo.png)\n[b](file.png)\n[c](dir/sub)\n';
    const hits = lintNoOrphanLink(makeRef(body));
    expect(hits.map((entry) => [entry.line, entry.matchedText])).toEqual([
      [1, 'assets/logo.png'],
      [2, 'file.png'],
      [3, 'dir/sub']
    ]);
    expect(hits[0]?.catalogId).toBe('rl-ref-no-orphan-link-001');
  });
});

describe('render — size and structure caps report exact matched text', () => {
  it('when a reference has 800 lines, should pass lintLineCountLe800', () => {
    // given: a reference with exactly 800 lines
    // when: checked
    // then: the boundary passes
    const ref = makeRef('', { lines: Array.from({ length: 800 }, () => 'line') });
    expect(lintLineCountLe800(ref)).toEqual([]);
  });

  it('when a reference has 801 lines, should report the line-count hit', () => {
    // given: a reference with 801 lines
    // when: checked
    // then: one hit names the measured count
    const ref = makeRef('', { lines: Array.from({ length: 801 }, () => 'line') });
    const hits = lintLineCountLe800(ref);
    expect(hits).toHaveLength(1);
    expect(hits[0]?.catalogId).toBe('rl-ref-line-count-le-800-001');
    expect(hits[0]?.matchedText).toBe('(line count 801 > 800)');
    expect(hits[0]?.line).toBe(1);
  });

  it('when a reference has 12 H2 headings, should pass lintH2CountLe12', () => {
    // given: exactly 12 H2 headings and a non-heading line
    // when: checked
    // then: the boundary passes and a body with no H2 headings also passes
    const body = `${Array.from({ length: 12 }, (_, i) => `## H${String(i)}`).join('\n')}\n##`;
    expect(lintH2CountLe12(makeRef(body))).toEqual([]);
    expect(lintH2CountLe12(makeRef('# Only H1\nplain text\n'))).toEqual([]);
  });

  it('when a reference has 13 H2 headings, should report the H2-count hit', () => {
    // given: 13 H2 headings
    // when: checked
    // then: one hit names the measured count
    const body = Array.from({ length: 13 }, (_, i) => `## H${String(i)}`).join('\n');
    const hits = lintH2CountLe12(makeRef(body));
    expect(hits).toHaveLength(1);
    expect(hits[0]?.catalogId).toBe('rl-ref-h2-count-le-12-001');
    expect(hits[0]?.matchedText).toBe('(h2 count 13 > 12)');
  });
});

describe('a11y — long-reference Overview placement messages', () => {
  it('when a reference has 200 lines, should not require an Overview', () => {
    // given: a 200-line reference without an Overview
    // when: checked
    // then: the short-document exemption applies
    const ref = makeRef('', { lines: Array.from({ length: 200 }, () => 'text') });
    expect(lintOverviewNearTop(ref)).toEqual([]);
  });

  it('when a long reference has Overview within the first 30 lines, should pass', () => {
    // given: 201 lines with Overview at line 30
    // when: checked
    // then: the heading is near enough to pass
    const lines = Array.from({ length: 201 }, () => 'text');
    lines[29] = '## Overview';
    const ref = makeRef(lines.join('\n'), { lines });
    expect(lintOverviewNearTop(ref)).toEqual([]);
  });

  it('when a long reference has Overview only at line 31, should report the hit', () => {
    // given: 201 lines with Overview at line 31
    // when: checked
    // then: one hit explains the 30-line window
    const lines = Array.from({ length: 201 }, () => 'text');
    lines[30] = '## Overview';
    const ref = makeRef(lines.join('\n'), { lines });
    const hits = lintOverviewNearTop(ref);
    expect(hits).toHaveLength(1);
    expect(hits[0]?.catalogId).toBe('rl-ref-overview-section-near-top-001');
    expect(hits[0]?.rule).toContain('within the first 30 lines');
    expect(hits[0]?.matchedText).toBe('(missing `## Overview` near top of long reference)');
  });

  it('when a long reference has no Overview at all, should report the hit', () => {
    // given: 201 lines with no Overview heading
    // when: checked
    // then: one hit is returned at line 1
    const ref = makeRef('', { lines: Array.from({ length: 201 }, () => 'text') });
    const hits = lintOverviewNearTop(ref);
    expect(hits).toHaveLength(1);
    expect(hits[0]?.line).toBe(1);
  });
});
