// tests/unit/services/scan/existing-system-service.test.ts
//
// Branch-focused coverage for the existing-system scanner: style directory
// walking, Less/Sass/CSS/Tailwind token extraction, token categorization,
// component/service/hook convention sampling and the archetype skip path.
//
// Dimensions:
//   - behavior:    extraction, categorization, naming classification and caps
//   - render:      the ExistingSystemReport shape and skip reason
//   - integration: real temp project trees and file mtimes
//   - a11y:        OMITTED — the scan returns structured report data only

import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { scanExistingSystem } from '../../../../src/services/scan/existing-system-service.js';

declareDimensions(
  'tests/unit/services/scan/existing-system-service.test.ts',
  ['behavior', 'render', 'integration'],
  [{ dim: 'a11y', reason: 'the service returns a structured report with no rendered UI' }]
);

let base: string;
let root: string;

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'peaks-existing-system-'));
  root = join(base, 'project');
  mkdirSync(root, { recursive: true });
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

function seedFile(projectRoot: string, rel: string, content: string): string {
  const full = join(projectRoot, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, 'utf8');
  return full;
}

function seedLegacyBaseline(projectRoot: string): void {
  seedFile(
    projectRoot,
    'package.json',
    JSON.stringify({ name: 'fixture', dependencies: { react: '^18.0.0' } })
  );
  for (let index = 0; index < 20; index += 1) {
    seedFile(projectRoot, `src/pages/page${index}.ts`, 'export const page = 1;\n');
  }
}

describe('behavior — style token extraction and categorization', () => {
  it('when a legacy project has every style source, should categorize tokens and merge inconsistencies', async () => {
    // given: a legacy project with Less, SCSS, Sass, CSS, theme and Tailwind sources
    // when: the existing-system scan runs
    // then: the archetype is legacy, every source kind is reported and hidden dirs are skipped
    seedLegacyBaseline(root);
    seedFile(
      root,
      'src/styles/a.less',
      '@primary-color: #111;\n@gap-md: 8px;\n@unknown-token: x;\n--font-size: 12px;\n'
    );
    seedFile(root, 'src/styles/empty.less', '// no variables here\n');
    seedFile(
      root,
      'src/styles/b.scss',
      '$radius-sm: 4px;\n:root {\n  --primary-color: #222;\n  --primary-color: #333;\n}\n'
    );
    seedFile(root, 'src/styles/no-vars.scss', '// nothing\n');
    seedFile(root, 'src/styles/c.sass', '$gap-md: 12px;\n$radius-lg: 999px;\n');
    seedFile(
      root,
      'src/styles/d.css',
      '@theme {\n  --font-heading: 20px;\n  --color-brand: #fff;\n}\n'
    );
    seedFile(root, 'src/styles/e.css', ':root { --spacing-lg: 16px; --unknown-x: 1; }\n');
    seedFile(root, 'src/styles/f.css', 'body { color: red; }\n');
    seedFile(root, 'src/styles/readme.txt', 'ignored\n');
    seedFile(root, 'src/styles/.hidden/hidden.css', ':root { --color-hidden: 1; }\n');
    seedFile(root, 'src/styles/node_modules/pkg.css', ':root { --color-pkg: 1; }\n');
    seedFile(root, 'src/styles/nested/deep/g.css', ':root { --color-nested: 2; }\n');
    seedFile(root, 'styles/root.css', ':root { --radius-root: 2px; }\n');
    seedFile(
      root,
      'tailwind.config.js',
      "module.exports = { theme: { extend: { colors: { brand: '#123456', primary: '#abcdef' } } } };\n"
    );

    const report = await scanExistingSystem({ projectRoot: root });

    expect(report.archetype).toBe('legacy-frontend');
    expect(report.scanned).toBe(true);
    expect(report.scanSkippedReason).toBeUndefined();
    const sources = report.visualTokens.sources.map((source) => `${source.path}:${source.kind}`);
    expect(sources).toEqual(
      expect.arrayContaining([
        'src/styles/a.less:less-vars',
        'src/styles/a.less:css-vars',
        'src/styles/b.scss:sass-vars',
        'src/styles/c.sass:sass-vars',
        'src/styles/d.css:theme-file',
        'src/styles/e.css:css-vars',
        'src/styles/nested/deep/g.css:css-vars',
        'styles/root.css:css-vars',
        'tailwind.config.js:tailwind-config'
      ])
    );
    expect(sources.some((source) => source.includes('.hidden'))).toBe(false);
    expect(sources.some((source) => source.includes('node_modules'))).toBe(false);
    expect(sources.some((source) => source.includes('readme.txt'))).toBe(false);

    // then: tokens land in the four categories and unknown tokens are dropped
    const namesOf = (tokens: readonly { name: string }[]): string[] =>
      tokens.map((token) => token.name);
    expect(namesOf(report.visualTokens.colors)).toEqual(
      expect.arrayContaining(['primary-color', '--color-brand', '--color-nested', 'primary'])
    );
    expect(namesOf(report.visualTokens.spacing)).toEqual(
      expect.arrayContaining(['gap-md', '--spacing-lg'])
    );
    expect(namesOf(report.visualTokens.typography)).toEqual(
      expect.arrayContaining(['--font-size', '--font-heading'])
    );
    expect(namesOf(report.visualTokens.radii)).toEqual(
      expect.arrayContaining(['radius-sm', 'radius-lg', '--radius-root'])
    );
    const categorized = [
      ...report.visualTokens.colors,
      ...report.visualTokens.spacing,
      ...report.visualTokens.typography,
      ...report.visualTokens.radii
    ].map((token) => token.name);
    expect(categorized).not.toContain('unknown-token');
    expect(categorized).not.toContain('--unknown-x');

    // then: differing values for the same token name are reported as inconsistencies
    expect(report.conventions.hookConvention.inconsistencies).toEqual([]);
    expect(
      report.inconsistencies.some((issue) =>
        issue.includes('token "gap-md" has 2 different values across sources')
      )
    ).toBe(true);
    expect(
      report.inconsistencies.some((issue) =>
        issue.includes('token "--primary-color" has 2 different values across sources')
      )
    ).toBe(true);
  });
});

describe('behavior — component naming and convention samples', () => {
  it('when component names are kebab-case, mixed, unrecognizable or absent, should classify each', async () => {
    // given: four legacy projects differing only in their component file names
    // when: each project is scanned
    // then: every naming class is reported and absent dirs stay null
    const cases: ReadonlyArray<{
      key: string;
      files: readonly string[];
      expected: 'kebab-case' | 'mixed' | 'unknown';
    }> = [
      { key: 'kebab', files: ['my-button.tsx'], expected: 'kebab-case' },
      { key: 'mixed', files: ['Button.tsx', 'my-card.tsx'], expected: 'mixed' },
      { key: 'unknown', files: ['foo_bar.tsx'], expected: 'unknown' },
      { key: 'absent', files: [], expected: 'unknown' }
    ];
    const projects = cases.map((entry) => {
      const projectRoot = join(base, entry.key);
      mkdirSync(projectRoot, { recursive: true });
      seedLegacyBaseline(projectRoot);
      for (const file of entry.files) {
        seedFile(projectRoot, `src/components/${file}`, 'export const x = 1;\n');
      }
      return projectRoot;
    });

    const reports = await Promise.all(
      projects.map((projectRoot) => scanExistingSystem({ projectRoot }))
    );

    reports.forEach((report, index) => {
      expect(report.archetype).toBe('legacy-frontend');
      expect(report.conventions.componentNaming).toBe(cases[index]?.expected);
      expect(report.conventions.serviceDir).toBeNull();
      expect(report.conventions.hookDir).toBeNull();
      expect(report.visualTokens.sources).toEqual([]);
    });

    // then: only the absent case has no component directory
    expect(reports[0]?.conventions.componentDir).toBe('src/components');
    expect(reports[3]?.conventions.componentDir).toBeNull();
    expect(reports[3]?.conventions.samples).toEqual([]);
  });
});

describe('behavior — caps, mtime ordering and sample kinds', () => {
  it('when maxTokens and maxSamplesPerKind are set, should cap tokens and keep newest files', async () => {
    // given: a legacy project with five color tokens and four components at distinct mtimes
    // when: the scan runs with maxTokens=2 and maxSamplesPerKind=2
    // then: tokens dedupe then cap at two, and samples are the two newest components
    seedLegacyBaseline(root);
    seedFile(
      root,
      'src/styles/tokens.css',
      ':root { --color-one: 1; --color-one: 1; --color-two: 2; --color-three: 3; --color-four: 4; --color-five: 5; }\n'
    );
    const componentTimes: ReadonlyArray<[string, number]> = [
      ['Newest.tsx', 4000],
      ['Middle.tsx', 3000],
      ['Old.tsx', 2000],
      ['Oldest.tsx', 1000]
    ];
    for (const [name, seconds] of componentTimes) {
      const full = seedFile(
        root,
        `src/components/${name}`,
        'export const Component = () => null;\n'
      );
      const when = new Date(seconds * 1000);
      utimesSync(full, when, when);
    }

    const report = await scanExistingSystem({
      projectRoot: root,
      maxTokens: 2,
      maxSamplesPerKind: 2
    });

    expect(report.visualTokens.colors.map((token) => token.name)).toEqual([
      '--color-one',
      '--color-two'
    ]);
    expect(report.visualTokens.spacing).toEqual([]);
    expect(report.visualTokens.typography).toEqual([]);
    expect(report.visualTokens.radii).toEqual([]);
    expect(report.conventions.samples.map((sample) => sample.path)).toEqual([
      'src/components/Newest.tsx',
      'src/components/Middle.tsx'
    ]);
    expect(report.conventions.samples.map((sample) => sample.kind)).toEqual([
      'component',
      'component'
    ]);
    expect(report.conventions.componentNaming).toBe('PascalCase');
  });

  it('when component, service and hook directories all exist, should report samples for each kind', async () => {
    // given: a legacy project with nested component, service and hook files
    // when: the scan runs with default caps
    // then: directories and renamed samples are reported with POSIX paths
    seedLegacyBaseline(root);
    seedFile(root, 'src/components/Button.tsx', 'export const Button = () => null;\n');
    seedFile(root, 'src/components/forms/Input.vue', '<template />\n');
    seedFile(root, 'src/components/Card.jsx', 'export default {};\n');
    seedFile(root, 'src/components/notes.txt', 'ignored\n');
    seedFile(root, 'src/components/.Hidden.tsx', 'ignored\n');
    seedFile(root, 'src/components/node_modules/Widget.tsx', 'ignored\n');
    seedFile(root, 'src/components/Button.spec.ts', 'ignored\n');
    seedFile(root, 'src/services/api.ts', 'export const api = 1;\n');
    seedFile(root, 'src/services/user.js', 'export const user = 1;\n');
    seedFile(root, 'src/services/nested/deep.ts', 'export const deep = 1;\n');
    seedFile(root, 'src/services/style.css', 'ignored\n');
    seedFile(
      root,
      'src/hooks/useAuth.ts',
      'export function useAuth() {\n  return { data: null };\n}\n'
    );
    seedFile(
      root,
      'src/hooks/useData.js',
      'export function useData() {\n  return { data: null };\n}\n'
    );
    seedFile(root, 'src/hooks/README.md', 'ignored\n');

    const report = await scanExistingSystem({ projectRoot: root });

    expect(report.conventions.componentDir).toBe('src/components');
    expect(report.conventions.serviceDir).toBe('src/services');
    expect(report.conventions.hookDir).toBe('src/hooks');
    expect(report.conventions.componentNaming).toBe('PascalCase');
    expect(report.conventions.samples.map((sample) => `${sample.kind}:${sample.path}`)).toEqual(
      expect.arrayContaining([
        'component:src/components/Button.tsx',
        'component:src/components/forms/Input.vue',
        'service:src/services/api.ts',
        'service:src/services/nested/deep.ts',
        'hook:src/hooks/useAuth.ts'
      ])
    );
    expect(report.conventions.samples.some((sample) => sample.path.includes('\\'))).toBe(false);
    for (const ignored of [
      'notes.txt',
      '.Hidden.tsx',
      'node_modules/Widget.tsx',
      'Button.spec.ts',
      'style.css',
      'README.md'
    ]) {
      expect(report.conventions.samples.some((sample) => sample.path.includes(ignored))).toBe(
        false
      );
    }
  });
});

describe('render — skipped reports for non-legacy archetypes', () => {
  it('when a greenfield project has hooks, should skip extraction but keep hook inconsistencies', async () => {
    // given: a fresh react/vite project with three hooks (two objects and one tuple)
    // when: the existing-system scan runs
    // then: the envelope is skipped with a reason and only hook inconsistencies survive
    seedFile(
      root,
      'package.json',
      JSON.stringify({ name: 'fixture', dependencies: { react: '^18.0.0', vite: '^5.0.0' } })
    );
    seedFile(
      root,
      'src/hooks/useUsers0.ts',
      'export function useUsers0() {\n  return { data: null };\n}\n'
    );
    seedFile(
      root,
      'src/hooks/useUsers1.ts',
      'export function useUsers1() {\n  return { data: null };\n}\n'
    );
    seedFile(
      root,
      'src/hooks/useLegacy.ts',
      'export function useLegacy() {\n  return [data];\n}\n'
    );

    const report = await scanExistingSystem({ projectRoot: root });

    expect(report.archetype).toBe('greenfield');
    expect(report.scanned).toBe(false);
    expect(report.scanSkippedReason).toBe(
      'archetype=greenfield — extraction only runs on legacy projects'
    );
    expect(report.visualTokens).toEqual({
      colors: [],
      spacing: [],
      typography: [],
      radii: [],
      sources: []
    });
    expect(report.conventions.componentNaming).toBe('unknown');
    expect(report.conventions.componentDir).toBeNull();
    expect(report.conventions.serviceDir).toBeNull();
    expect(report.conventions.hookDir).toBeNull();
    expect(report.conventions.samples).toEqual([]);
    expect(report.conventions.hookConvention.directories).toHaveLength(1);
    expect(report.inconsistencies).toEqual(report.conventions.hookConvention.inconsistencies);
    expect(report.inconsistencies.length).toBeGreaterThan(0);
  });

  it('when a project has no package.json, should return an unknown skipped report', async () => {
    // given: an empty project tree with no manifest or hook directory
    // when: the existing-system scan runs
    // then: the archetype is unknown and extraction is skipped cleanly
    const report = await scanExistingSystem({ projectRoot: root });

    expect(report.archetype).toBe('unknown');
    expect(report.scanned).toBe(false);
    expect(report.scanSkippedReason).toBe(
      'archetype=unknown — extraction only runs on legacy projects'
    );
    expect(report.conventions.hookConvention).toEqual({ directories: [], inconsistencies: [] });
    expect(report.inconsistencies).toEqual([]);
  });
});
