// tests/unit/services/standards/project-context.test.ts
//
// Coverage for project stack detection: component-library detectors, CSS /
// build-tool / legacy-signal detection, labels and the project context shape.
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  buildToolLabel,
  componentLibraryLabel,
  cssFrameworkLabel,
  detectComponentLibrary,
  detectProjectContext
} from '../../../../src/services/standards/project-context.js';

declareDimensions('tests/unit/services/standards/project-context.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-project-context-'));
  roots.push(root);
  return root;
}

function writeFile(root: string, relativePath: string, content = ''): void {
  const full = join(root, relativePath);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, content, 'utf8');
}

function writePackage(root: string, pkg: Record<string, unknown>): void {
  writeFile(root, 'package.json', JSON.stringify(pkg));
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — component library detection', () => {
  it('when a package signal is present, should detect each supported component library', () => {
    // given: dependency maps for every supported library signal
    // when: each map is run through the detector
    // then: the expected library name and optional major version are returned in order
    const root = tempRoot();
    const cases: Array<{ deps: Record<string, string>; expected: Record<string, unknown> }> = [
      { deps: { antd: '^5.0.0' }, expected: { name: 'antd', majorVersion: '5' } },
      { deps: { antd: 'latest' }, expected: { name: 'antd' } },
      {
        deps: { antd: '4.24.0', '@ant-design/pro-components': '^2' },
        expected: { name: 'antd-pro', majorVersion: '4', hasProSuite: true }
      },
      {
        deps: { antd: '5.1.0', '@ant-design/pro-layout': '^7' },
        expected: { name: 'antd-pro', majorVersion: '5', hasProSuite: true }
      },
      {
        deps: { antd: 'next', '@ant-design/pro-layout': '^7' },
        expected: { name: 'antd-pro', hasProSuite: true }
      },
      { deps: { '@mui/material': '^5.14.0' }, expected: { name: 'mui', majorVersion: '5' } },
      { deps: { '@mui/material': 'latest' }, expected: { name: 'mui' } },
      { deps: { 'element-plus': '^2' }, expected: { name: 'element-plus' } },
      { deps: { 'element-ui': '^2' }, expected: { name: 'element-ui' } },
      { deps: { '@arco-design/web-react': '^2' }, expected: { name: 'arco' } },
      { deps: { 'tdesign-react': '^1' }, expected: { name: 'tdesign' } },
      { deps: { 'tdesign-vue-next': '^1' }, expected: { name: 'tdesign' } },
      { deps: { '@douyinfe/semi-ui': '^2' }, expected: { name: 'semi' } },
      { deps: { '@nextui-org/react': '^2' }, expected: { name: 'nextui' } },
      { deps: { '@chakra-ui/react': '^2' }, expected: { name: 'chakra' } },
      { deps: { vant: '^4' }, expected: { name: 'vant' } },
      { deps: { antd: '5', '@mui/material': '5' }, expected: { name: 'antd', majorVersion: '5' } },
      { deps: {}, expected: { name: 'none' } }
    ];

    for (const { deps, expected } of cases) {
      const result = detectComponentLibrary(root, deps);
      expect(result, JSON.stringify(deps)).toEqual(expected);
      if (!('majorVersion' in expected)) {
        expect('majorVersion' in result, JSON.stringify(deps)).toBe(false);
      }
    }
  });

  it('when a shadcn peer utility and tailwind signal coexist, should detect shadcn', () => {
    // given: four roots covering direct deps, components/ui and src/components/ui
    // when: each is run through the detector
    // then: every peer utility yields shadcn when a tailwind signal is present
    const uiRoot = tempRoot();
    mkdirSync(join(uiRoot, 'components', 'ui'), { recursive: true });
    const srcUiRoot = tempRoot();
    mkdirSync(join(srcUiRoot, 'src', 'components', 'ui'), { recursive: true });
    const plainRoot = tempRoot();

    expect(detectComponentLibrary(plainRoot, { clsx: '2', tailwindcss: '3' })).toEqual({
      name: 'shadcn'
    });
    expect(
      detectComponentLibrary(plainRoot, { 'class-variance-authority': '1', tailwindcss: '3' })
    ).toEqual({ name: 'shadcn' });
    expect(detectComponentLibrary(uiRoot, { 'tailwind-merge': '3' })).toEqual({ name: 'shadcn' });
    expect(detectComponentLibrary(srcUiRoot, { 'lucide-react': '0.4' })).toEqual({
      name: 'shadcn'
    });
  });

  it('when shadcn peer utilities lack a tailwind signal, should fall back to none', () => {
    // given: a peer utility without tailwindcss or a components/ui directory
    // when: the detector runs
    // then: no library is reported
    const root = tempRoot();

    expect(detectComponentLibrary(root, { 'lucide-react': '0.4' })).toEqual({ name: 'none' });
    expect(detectComponentLibrary(root, { tailwindcss: '3' })).toEqual({ name: 'none' });
  });
});

describe('integration — project context scanning against temporary projects', () => {
  it('when a project declares deps, build config and legacy signals, should report the full stack', () => {
    // given: a project with layered package deps, vite config and legacy packages
    // when: the project context is detected
    // then: every stack dimension and both CSS conflict warnings are reported
    const root = tempRoot();
    writeFile(root, 'vite.config.ts', 'export default {};');
    writePackage(root, {
      dependencies: {
        antd: '^5.0.0',
        '@ant-design/pro-components': '^2',
        tailwindcss: '^3',
        'styled-components': '^6',
        '@emotion/react': '^11',
        zustand: '^4',
        'react-router-dom': '^6',
        axios: '^1',
        moment: '^2',
        enzyme: '^3',
        'redux-saga': '^1',
        'redux-thunk': '^2',
        jquery: '^3',
        backbone: '^1',
        vue: '2.7.1',
        lodash: '^4',
        echarts: '^5'
      },
      devDependencies: {
        '@reduxjs/toolkit': '^2',
        less: '^4',
        sass: '^1',
        '@tanstack/react-query': '^5'
      },
      peerDependencies: { '@umijs/max': '^4' }
    });

    const context = detectProjectContext(root);

    expect(context.hasPackageJson).toBe(true);
    expect(context.buildTool).toBe('vite');
    expect(context.buildConfigPath).toBe('vite.config.ts');
    expect(context.componentLibrary).toEqual({
      name: 'antd-pro',
      majorVersion: '5',
      hasProSuite: true
    });
    expect(context.cssFrameworks).toEqual([
      'tailwind',
      'less',
      'sass',
      'styled-components',
      'emotion'
    ]);
    expect(context.cssConflicts).toHaveLength(2);
    expect(context.cssConflicts[0]).toContain('Tailwind preflight reset can break antd');
    expect(context.cssConflicts[1]).toContain('Multiple CSS-in-JS libraries detected');
    expect(context.stateManagement).toEqual(['zustand', 'Redux Toolkit']);
    expect(context.routing).toEqual(['react-router-dom', 'Umi router']);
    expect(context.dataFetching).toEqual(['@tanstack/react-query', 'axios']);
    expect(context.legacySignals).toEqual([
      '`moment` in deps — prefer `dayjs` or `date-fns` for new code',
      'Enzyme test suite — write new tests with React Testing Library',
      'redux-saga — keep saga patterns for existing flows; use Redux Toolkit thunks/RTK Query for new code',
      'jQuery — do not add new jQuery usage',
      'Backbone — legacy; do not add new Backbone code',
      'Vue 2 — preserve Options API for existing components'
    ]);
    expect(context.notableDeps).toEqual(['echarts', 'lodash']);
  });

  it('when package.json is malformed, should still report a package and empty deps', () => {
    // given: a project whose package.json is not valid JSON
    // when: the project context is detected
    // then: hasPackageJson is true while libraries and build tool stay at defaults
    const root = tempRoot();
    writeFile(root, 'package.json', '{not json');

    const context = detectProjectContext(root);

    expect(context.hasPackageJson).toBe(true);
    expect(context.componentLibrary).toEqual({ name: 'none' });
    expect(context.cssFrameworks).toEqual([]);
    expect(context.buildTool).toBe('unknown');
    expect(context.legacySignals).toEqual([]);
  });

  it('when build tool config files exist, should report each tool and its config path', () => {
    // given: three roots with next, umi and angular config files
    // when: each project context is detected
    // then: the matching tool and config path are reported
    const nextRoot = tempRoot();
    writeFile(nextRoot, 'next.config.mjs', '');
    const umiRoot = tempRoot();
    writeFile(umiRoot, '.umirc.ts', '');
    const angularRoot = tempRoot();
    writeFile(angularRoot, 'angular.json', '{}');

    expect(detectProjectContext(nextRoot)).toMatchObject({
      buildTool: 'next',
      buildConfigPath: 'next.config.mjs'
    });
    expect(detectProjectContext(umiRoot)).toMatchObject({
      buildTool: 'umi',
      buildConfigPath: '.umirc.ts'
    });
    expect(detectProjectContext(angularRoot)).toMatchObject({
      buildTool: 'angular',
      buildConfigPath: 'angular.json'
    });
  });

  it('when tailwind has only a config file or alternative css deps, should detect those frameworks', () => {
    // given: roots with tailwind config files and alternative css dependency names
    // when: each project context is detected
    // then: the corresponding CSS frameworks are reported without a tailwind dep
    const jsConfigRoot = tempRoot();
    writeFile(jsConfigRoot, 'tailwind.config.js', 'module.exports = {};');
    const tsConfigRoot = tempRoot();
    writeFile(tsConfigRoot, 'tailwind.config.ts', 'export default {};');
    const altDepsRoot = tempRoot();
    writePackage(altDepsRoot, {
      dependencies: {
        'less-loader': '^8',
        'node-sass': '^9',
        '@emotion/styled': '^11'
      }
    });
    const sassLoaderRoot = tempRoot();
    writePackage(sassLoaderRoot, { dependencies: { 'sass-loader': '^16' } });

    expect(detectProjectContext(jsConfigRoot).cssFrameworks).toEqual(['tailwind']);
    expect(detectProjectContext(tsConfigRoot).cssFrameworks).toEqual(['tailwind']);
    expect(detectProjectContext(altDepsRoot).cssFrameworks).toEqual(['less', 'sass', 'emotion']);
    expect(detectProjectContext(sassLoaderRoot).cssFrameworks).toEqual(['sass']);
  });

  it('when deps only include redux-thunk without RTK, should emit the plain thunk signal', () => {
    // given: a project with plain redux-thunk and one with Redux Toolkit too
    // when: both project contexts are detected
    // then: the signal only appears when Redux Toolkit is absent
    const plainRoot = tempRoot();
    writePackage(plainRoot, { dependencies: { 'redux-thunk': '^2' } });
    const toolkitRoot = tempRoot();
    writePackage(toolkitRoot, { dependencies: { 'redux-thunk': '^2', '@reduxjs/toolkit': '^2' } });

    expect(detectProjectContext(plainRoot).legacySignals).toContain(
      'Plain redux-thunk — prefer Redux Toolkit createAsyncThunk for new code'
    );
    expect(detectProjectContext(toolkitRoot).legacySignals).toEqual([]);
  });

  it('when src contains legacy markers, should scan JSX files and skip ignored directories', () => {
    // given: a src tree with a class component, 50 inline styles, ignored dirs and non-JSX files
    // when: the project context is detected
    // then: class and inline-style signals reflect only the scanned JSX files
    const root = tempRoot();
    writeFile(root, 'src/feature/legacy.tsx', 'class A extends Component {}');
    writeFile(root, 'src/inline.jsx', '<div style={{}} />'.repeat(50));
    writeFile(root, 'src/node_modules/ignored.tsx', 'class B extends React.Component {}');
    writeFile(root, 'src/dist/ignored.tsx', 'class C extends React.Component {}');
    writeFile(root, 'src/build/ignored.tsx', 'class D extends React.Component {}');
    writeFile(root, 'src/.hidden/ignored.tsx', 'class E extends React.Component {}');
    writeFile(root, 'src/notes.ts', 'class F extends React.Component {}');

    const context = detectProjectContext(root);

    expect(context.legacySignals).toContain(
      'React class components detected (1+ files) — keep class style for existing modules, use function components + hooks for new code'
    );
    expect(context.legacySignals).toContain(
      'Inline styles dominant (50+ occurrences) — match existing styling for new code in same modules'
    );
  });

  it('when src has fewer than 50 inline styles, should not emit the inline-style signal', () => {
    // given: one JSX file with 49 inline style occurrences
    // when: the project context is detected
    // then: no inline-style warning is produced
    const root = tempRoot();
    writeFile(root, 'src/one.tsx', '<div style={{}} />'.repeat(49));

    expect(detectProjectContext(root).legacySignals).toEqual([]);
  });

  it('when src has more than 80 JSX files, should cap the legacy scan sample at 80', () => {
    // given: 85 JSX files that all declare class components
    // when: the project context is detected
    // then: the class component signal reports the 80-file sample cap
    const root = tempRoot();
    for (let index = 0; index < 85; index += 1) {
      writeFile(root, `src/file-${index}.tsx`, 'class A extends React.Component {}');
    }

    expect(detectProjectContext(root).legacySignals).toContain(
      'React class components detected (80+ files) — keep class style for existing modules, use function components + hooks for new code'
    );
  });
});

describe('render — context shape and human labels', () => {
  it('when the project is empty, should return the default context without a config path', () => {
    // given: an empty temporary directory
    // when: the project context is detected
    // then: every field has its empty default and buildConfigPath is absent
    const root = tempRoot();

    const context = detectProjectContext(root);

    expect(context).toEqual({
      hasPackageJson: false,
      buildTool: 'unknown',
      componentLibrary: { name: 'none' },
      cssFrameworks: [],
      cssConflicts: [],
      stateManagement: [],
      routing: [],
      dataFetching: [],
      legacySignals: [],
      notableDeps: []
    });
    expect('buildConfigPath' in context).toBe(false);
  });

  it('when a component library is labelled, should render every name and optional major version', () => {
    // given: every component library name
    // when: each is labelled with and without a major version
    // then: the display label matches the vocabulary and appends v<major>
    const labels: Array<[Parameters<typeof componentLibraryLabel>[0]['name'], string]> = [
      ['antd', 'Ant Design'],
      ['antd-pro', 'Ant Design + Ant Design Pro'],
      ['mui', 'Material UI'],
      ['element-plus', 'Element Plus'],
      ['element-ui', 'Element UI'],
      ['arco', 'Arco Design'],
      ['tdesign', 'TDesign'],
      ['semi', 'Semi Design'],
      ['nextui', 'NextUI'],
      ['chakra', 'Chakra UI'],
      ['shadcn', 'shadcn / ui'],
      ['vant', 'Vant (mobile)'],
      ['none', 'no component library detected']
    ];

    for (const [name, expected] of labels) {
      expect(componentLibraryLabel({ name }), name).toBe(expected);
    }
    expect(componentLibraryLabel({ name: 'antd', majorVersion: '5' })).toBe('Ant Design v5');
    expect(componentLibraryLabel({ name: 'mui', majorVersion: '5' })).toBe('Material UI v5');
    expect(componentLibraryLabel({ name: 'none' })).toBe('no component library detected');
  });

  it('when build tool and css framework labels are requested, should return display labels', () => {
    // given: a build tool and CSS framework vocabulary value
    // when: the re-exported label helpers are called
    // then: the human-readable labels are returned
    expect(buildToolLabel('next')).toBe('Next.js');
    expect(buildToolLabel('unknown')).toBe('unknown');
    expect(cssFrameworkLabel('tailwind')).toBe('TailwindCSS');
    expect(cssFrameworkLabel('unknown')).toBe('unknown');
  });

  it('when mui or antd-pro projects use tailwind, should report the matching conflict', () => {
    // given: an mui project and an antd-pro project both using tailwind
    // when: both project contexts are detected
    // then: each receives its dedicated tailwind conflict message
    const muiRoot = tempRoot();
    writePackage(muiRoot, { dependencies: { '@mui/material': '5', tailwindcss: '3' } });
    const antdRoot = tempRoot();
    writePackage(antdRoot, {
      dependencies: { antd: '5', '@ant-design/pro-layout': '7', tailwindcss: '3' }
    });

    expect(detectProjectContext(muiRoot).cssConflicts).toEqual([
      'Tailwind preflight overrides MUI base styles; disable Tailwind preflight or scope it away from MUI roots.'
    ]);
    expect(detectProjectContext(antdRoot).cssConflicts[0]).toContain(
      'Tailwind preflight reset can break antd'
    );
  });
});

describe('a11y — legacy guidance is readable and actionable', () => {
  it('when legacy packages and source markers exist, should emit plain-language guidance', () => {
    // given: a project with moment, jquery and a class component in src
    // when: the project context is detected
    // then: every legacy signal tells a person what to do for new code
    const root = tempRoot();
    writePackage(root, { dependencies: { moment: '2', jquery: '3' } });
    writeFile(root, 'src/legacy.tsx', 'class A extends React.Component {}');

    const signals = detectProjectContext(root).legacySignals.join('\n');

    expect(signals).toContain('prefer `dayjs` or `date-fns` for new code');
    expect(signals).toContain('do not add new jQuery usage');
    expect(signals).toContain('use function components + hooks for new code');
  });
});
