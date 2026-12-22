// tests/unit/services/design/audit-pages-branches.test.ts
//
// Branch coverage for the design page loop: page scope filtering and bounds,
// page source cache hits/misses/oversize/escapes, import-closure gaps, render
// frame binding by route and slug, value/context file accounting, and
// runtime-state derivation from the CSS variable table.
//
// Dimensions covered: behavior, integration (real temp tree), render (page and
// runtime envelopes), a11y (read-gap text naming why a file was skipped).

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  auditPages,
  DEFAULT_MAX_PAGES,
  pagePaths,
  PAGE_EXTENSIONS,
  runtimeState,
  type AuditRuntimeState,
  type PageLoop
} from '../../../../src/services/design/audit/audit-pages.js';
import type { AuditSource } from '../../../../src/services/design/audit/audit-finding.js';
import { buildVariableTable } from '../../../../src/services/design/audit/css-variables.js';
import {
  createSourceCache,
  type SourceCache
} from '../../../../src/services/design/audit/source-cache.js';
import type { RenderFrame } from '../../../../src/services/design/audit/render/render-audit.js';
import { buildPavedRoad, type PavedRoadFile } from '../../../../src/services/design/paved-road.js';

declareDimensions('tests/unit/services/design/audit-pages-branches.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-audit-pages-'));
  roots.push(root);
  return root;
}

function write(root: string, file: string, text: string): void {
  const absolute = join(root, file);
  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, text, 'utf8');
}

function frameForPatch(capture: string, route: string | null, slug: string | null): RenderFrame {
  return {
    capture,
    route,
    slug,
    background: 'unknown',
    palette: { ok: false, reason: 'test frame' }
  };
}

function emptyState(): AuditRuntimeState {
  return { scored: [], skipped: [], readGaps: [], truncated: false };
}

function makeLoop(root: string, overrides: Partial<PageLoop> = {}): PageLoop {
  const paved =
    overrides.paved ?? buildPavedRoad({ pageRoots: ['src/pages'], componentEntrypoints: [] });
  return {
    appRoot: root,
    paths: [],
    cssFiles: new Map<string, AuditSource>(),
    paved,
    contract: { color: undefined, pairs: [] },
    variables: new Map(),
    styles: [],
    aliases: [],
    render: [],
    cache: createSourceCache(root),
    state: emptyState(),
    context: new Set<string>(),
    valueFiles: new Set<string>(),
    ...overrides
  };
}

function scopeWith(
  root: string,
  overrides: Partial<Parameters<typeof pagePaths>[0]> = {}
): Parameters<typeof pagePaths>[0] {
  return {
    appRoot: root,
    roots: ['src'],
    declaredRoots: true,
    exclude: [],
    cssFiles: new Map(),
    ...overrides
  };
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function markupTree(): string {
  const root = tempRoot();
  write(root, 'src/index.tsx', 'export const Root = () => <main>root</main>;\n');
  write(root, 'src/feature/index.tsx', 'export const Feature = () => <div>feature</div>;\n');
  write(root, 'src/components/Card.tsx', 'export const Card = () => <div>card</div>;\n');
  write(root, 'src/pages/home.tsx', 'export const Home = () => <main>home</main>;\n');
  write(root, 'src/pages/index.tsx', 'export const PageIndex = () => <main>index</main>;\n');
  write(root, 'src/pages/home.test.tsx', 'export const Test = () => <div>test</div>;\n');
  write(root, 'src/excluded/skip.tsx', 'export const Skip = () => <div>skip</div>;\n');
  write(root, 'other/Outside.tsx', 'export const Outside = () => <div>outside</div>;\n');
  write(root, 'styles/theme.css', '.a { padding: 4px; }\n');
  write(root, 'styles/theme.test.css', '.a { padding: 4px; }\n');
  return root;
}

describe('behavior — pagePaths scope filtering and route-entry derivation', () => {
  it('when a page root is declared, should keep only route entries and non-test stylesheets', () => {
    // given: a tree with route entries, a component, a feature index, a test file, and styles
    // when: page paths are derived with declaredRoots and an exclude
    // then: only route entries survive along with the non-test stylesheet
    const root = markupTree();
    const cssFiles = new Map<string, AuditSource>([
      ['styles/theme.css', { file: 'styles/theme.css', source: '.a { padding: 4px; }\n' }],
      ['styles/theme.test.css', { file: 'styles/theme.test.css', source: '.a {}\n' }]
    ]);
    const paths = pagePaths(
      scopeWith(root, {
        roots: ['src'],
        declaredRoots: true,
        exclude: ['src/excluded'],
        cssFiles
      })
    );
    expect(paths).toEqual([
      'src/index.tsx',
      'src/pages/home.tsx',
      'src/pages/index.tsx',
      'styles/theme.css'
    ]);
  });

  it('when no page root is declared, should keep every non-test UI source under the roots', () => {
    // given: the same tree with declaredRoots false
    // when: page paths are derived with gaps sink supplied
    // then: components and feature modules are kept, tests/excluded/outside dropped
    const root = markupTree();
    const gaps: string[] = [];
    const paths = pagePaths(
      scopeWith(root, { roots: ['src'], declaredRoots: false, exclude: ['src/excluded'] }),
      { gaps }
    );
    expect(paths).toEqual([
      'src/components/Card.tsx',
      'src/feature/index.tsx',
      'src/index.tsx',
      'src/pages/home.tsx',
      'src/pages/index.tsx'
    ]);
    expect(gaps).toEqual([]);
  });

  it('when page count exceeds the bound, should slice and report the gap', () => {
    // given: a tree with several pages and a two-page bound with a gaps sink
    // when: page paths are derived
    // then: the prefix is returned and the truncation line names the bound
    const root = markupTree();
    const gaps: string[] = [];
    const paths = pagePaths(scopeWith(root, { roots: ['src'], declaredRoots: false }), {
      gaps,
      maxPages: 2
    });
    expect(paths).toHaveLength(2);
    expect(gaps).toEqual(['page units stopped at the 2-page bound (6 found)']);
  });

  it('when the bound is hit without a gaps sink, should still slice without throwing', () => {
    // given: the same tree and a one-page bound with no gaps array
    // when: page paths are derived
    // then: one page is returned
    const root = markupTree();
    const paths = pagePaths(scopeWith(root, { roots: ['src'], declaredRoots: false }), {
      maxPages: 1
    });
    expect(paths).toHaveLength(1);
    expect(DEFAULT_MAX_PAGES).toBe(2000);
  });

  it('when the page extensions constant is read, should include the four markup families', () => {
    // given: the declared extension set
    // when: inspected
    // then: tsx, jsx, vue and svelte are page units
    expect([...PAGE_EXTENSIONS].sort()).toEqual(['.jsx', '.svelte', '.tsx', '.vue']);
  });
});

describe('integration — auditPages reads a real tree and binds captures', () => {
  it('when pages import components and packages, should record context, value files and gaps', () => {
    // given: a temp app with a page importing a component, a package, and an alias
    // when: the page loop audits each unit
    // then: every unit is audited, the closure file is context, and gaps are recorded
    const root = tempRoot();
    const homeSource: AuditSource = {
      file: 'src/pages/home.tsx',
      source:
        "import React from 'react';\nimport { Missing } from '@/missing/Thing';\n" +
        "import { Card } from '../components/Card';\n" +
        'export const Home = () => <main><Card /></main>;\n'
    };
    write(root, 'src/pages/home.tsx', homeSource.source);
    write(
      root,
      'src/components/Card.tsx',
      'export const Card = () => <div className="p-4">card</div>;\n'
    );
    write(root, 'src/components/Standalone.tsx', 'export const S = () => <div />;\n');
    const cssSource: AuditSource = { file: 'styles/theme.css', source: '.a { padding: 4px; }\n' };
    const loop = makeLoop(root, {
      paths: ['src/pages/home.tsx', 'src/components/Standalone.tsx', 'styles/theme.css'],
      cssFiles: new Map([['styles/theme.css', cssSource]]),
      styles: [cssSource],
      aliases: [{ pattern: '@/*', targets: ['./src/*'], baseDir: '' }],
      render: [
        frameForPatch('captures/other.png', '/none', null),
        frameForPatch('captures/home.png', '/home', null)
      ]
    });
    const pages = auditPages(loop);
    expect(pages.map((page) => page.path)).toEqual([
      'src/pages/home.tsx',
      'src/components/Standalone.tsx',
      'styles/theme.css'
    ]);
    const home = pages.find((page) => page.path === 'src/pages/home.tsx');
    expect(home?.capture).toBe('captures/home.png');
    expect(home?.truncated).toBe(false);
    const standalone = pages.find((page) => page.path === 'src/components/Standalone.tsx');
    expect(standalone).not.toHaveProperty('capture');
    expect(loop.context.has('src/components/Card.tsx')).toBe(true);
    expect(loop.valueFiles.has('src/pages/home.tsx')).toBe(true);
    expect(loop.valueFiles.has('src/components/Card.tsx')).toBe(true);
    expect(loop.valueFiles.has('styles/theme.css')).toBe(true);
    expect(loop.state.readGaps.join('\n')).toContain('react (not followed)');
    expect(loop.state.readGaps.join('\n')).toContain('alias src/pages/home.tsx -> @/missing/Thing');
  });

  it('when a page route matches a capture slug, should bind the frame by suffix', () => {
    // given: an about page and a host-prefixed capture slug
    // when: the page loop audits the page
    // then: the slug capture is bound to the page
    const root = tempRoot();
    const aboutSource: AuditSource = {
      file: 'src/pages/about.tsx',
      source: 'export const About = () => <main>about</main>;\n'
    };
    write(root, 'src/pages/about.tsx', aboutSource.source);
    const loop = makeLoop(root, {
      paths: ['src/pages/about.tsx'],
      render: [
        frameForPatch('captures/unrelated.png', '/other', null),
        frameForPatch('captures/about.png', '/zzz', '127-0-0-1-7421-about')
      ]
    });
    const pages = auditPages(loop);
    expect(pages[0]?.capture).toBe('captures/about.png');
  });

  it('when the page source cache reports oversize, escape, or missing, should skip the page with gaps', () => {
    // given: a fake cache returning each non-read outcome for a distinct path
    // when: the page loop runs
    // then: no page is produced and every reason is named
    const root = tempRoot();
    const cache: SourceCache = {
      locate: () => ({ kind: 'missing' }),
      read: (path: string) => {
        if (path.includes('huge')) {
          return { kind: 'oversize', file: path, bytes: 999_999_999 };
        }
        if (path.includes('link')) return { kind: 'escapes', file: path };
        return { kind: 'missing' };
      }
    };
    const loop = makeLoop(root, {
      paths: ['src/pages/huge.tsx', 'src/pages/link.tsx', 'src/pages/gone.tsx'],
      cache
    });
    const pages = auditPages(loop);
    expect(pages).toEqual([]);
    expect(loop.state.readGaps).toEqual([
      'src/pages/huge.tsx (larger than its source byte cap)',
      'src/pages/huge.tsx (unreadable)',
      'src/pages/link.tsx (symlink escapes app root)',
      'src/pages/link.tsx (unreadable)',
      'src/pages/gone.tsx (unreadable)'
    ]);
  });

  it('when an import escapes the app root, should fold the escape into read gaps', () => {
    // given: a page whose relative import resolves through a fake escaping cache
    // when: the page loop runs
    // then: the page is audited with no imports and the escape is recorded
    const root = tempRoot();
    const source: AuditSource = {
      file: 'src/pages/escape.tsx',
      source: "import { X } from './escape';\nexport const A = () => <div />;\n"
    };
    const cache: SourceCache = {
      locate: (path: string) => ({ kind: 'escapes', file: path }),
      read: (path: string) =>
        path === 'src/pages/escape.tsx' ? { kind: 'read', source } : { kind: 'missing' }
    };
    const loop = makeLoop(root, { paths: ['src/pages/escape.tsx'], cache });
    const pages = auditPages(loop);
    expect(pages).toHaveLength(1);
    expect(loop.context.size).toBe(0);
    expect(loop.state.readGaps.join('\n')).toContain('symlink escapes app root');
  });
});

describe('render — AuditPage and runtimeState envelopes', () => {
  it('when an audited page is returned, should expose findings, judgements, judged and truncated', () => {
    // given: a single simple page with no capture
    // when: the page loop audits it
    // then: the page envelope has the documented keys and no capture
    const root = tempRoot();
    const source: AuditSource = {
      file: 'src/pages/simple.tsx',
      source: 'export const Simple = () => <main><h1>Title</h1></main>;\n'
    };
    write(root, 'src/pages/simple.tsx', source.source);
    const loop = makeLoop(root, { paths: ['src/pages/simple.tsx'] });
    const pages = auditPages(loop);
    expect(Object.keys(pages[0] ?? {}).sort()).toEqual([
      'findings',
      'judged',
      'judgements',
      'path',
      'truncated'
    ]);
    expect(pages[0]?.judgements).toHaveProperty('spacing');
    expect(pages[0]?.judgements).toHaveProperty('type');
    expect(pages[0]?.judgements).toHaveProperty('color');
  });

  it('when runtime state is derived, should score single-value states and skip conflicting ones', () => {
    // given: variable definitions with unique, state-dependent, multi-value and root entries
    // when: runtime state is computed with a truncated and a healthy CSS project
    // then: unique-state variables are scored, other states are skipped and gaps are sorted
    const definitions = [
      {
        name: '--used',
        value: '4px',
        selector: '[data-theme="dark"]',
        state: 'dark',
        file: 'a.css',
        line: 1
      },
      {
        name: '--used',
        value: '4px',
        selector: '[data-theme="dark"]',
        state: 'dark',
        file: 'a.css',
        line: 2
      },
      {
        name: '--compact',
        value: '8px',
        selector: '[data-density="compact"]',
        state: 'compact',
        file: 'a.css',
        line: 3
      },
      { name: '--root', value: '12px', selector: ':root', state: null, file: 'a.css', line: 4 },
      {
        name: '--multi',
        value: '4px',
        selector: '[data-theme="light"]',
        state: 'light',
        file: 'a.css',
        line: 5
      },
      {
        name: '--multi',
        value: '8px',
        selector: '[data-theme="light"]',
        state: 'light',
        file: 'a.css',
        line: 6
      },
      {
        name: '--two-states',
        value: '16px',
        selector: '[data-theme="light"]',
        state: 'light',
        file: 'a.css',
        line: 7
      },
      {
        name: '--two-states',
        value: '16px',
        selector: '[data-theme="dark"]',
        state: 'dark',
        file: 'a.css',
        line: 8
      }
    ];
    const variables = buildVariableTable(definitions);
    const truncated = runtimeState({
      variables,
      skipped: ['z-css.css', 'a-css.css'],
      truncated: true
    });
    const healthy = runtimeState({ variables, skipped: [], truncated: false });
    expect(truncated.scored).toEqual(['compact', 'dark']);
    expect(truncated.skipped).toEqual(['light']);
    expect(truncated.truncated).toBe(true);
    expect(truncated.readGaps).toEqual([
      'a-css.css',
      'stylesheet walk stopped at its file bound',
      'z-css.css'
    ]);
    expect(healthy.truncated).toBe(false);
    expect(healthy.skipped).toEqual(['light']);
    expect(healthy.readGaps).toEqual([]);
  });
});

describe('a11y — read gaps explain skipped files in plain terms', () => {
  it('when an imported file escapes the root, should name the symlink reason in read gaps', () => {
    // given: the escape fixture built above
    // when: the page loop audits it
    // then: the human-readable gap names the symlink escape
    const root = tempRoot();
    const source: AuditSource = {
      file: 'src/pages/escape2.tsx',
      source: "import { X } from './escape';\nexport const A = () => <div />;\n"
    };
    const cache: SourceCache = {
      locate: (path: string) => ({ kind: 'escapes', file: path }),
      read: (path: string) =>
        path === 'src/pages/escape2.tsx' ? { kind: 'read', source } : { kind: 'missing' }
    };
    const loop = makeLoop(root, { paths: ['src/pages/escape2.tsx'], cache });
    auditPages(loop);
    expect(loop.state.readGaps.some((gap) => gap.includes('symlink escapes app root'))).toBe(true);
  });

  it('when the stylesheet walk was truncated, should surface the bound line in read gaps', () => {
    // given: a variable table with a skipped file and truncated stylesheet state
    // when: runtime state is computed
    // then: the gap list names the stylesheet file bound
    const variables = buildVariableTable([
      { name: '--x', value: '4px', selector: ':root', state: null, file: 'x.css', line: 1 }
    ]);
    const state = runtimeState({ variables, skipped: ['x.css'], truncated: true });
    expect(state.readGaps).toContain('stylesheet walk stopped at its file bound');
    expect(state.scored).toEqual([]);
  });
});
