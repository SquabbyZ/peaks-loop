// tests/unit/services/standards/standards-render.test.ts
//
// The pure standards renderers: common coding style, security focus, the UI
// library priority rule, and per-language coding style variants.
//
// Dimensions:
//   - render:      generated markdown sections, headers and rule lines
//   - behavior:    which project signals add which rule and which stay silent
//   - a11y:        the rendered rules are plain-language guidance for a reader
//   - integration: OMITTED — every renderer is pure over its ProjectContext

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import type { ProjectContext } from '../../../../src/services/standards/project-context.js';
import type { StandardsLanguage } from '../../../../src/services/standards/project-standards-service-types.js';
import {
  renderCommonCodingStyle,
  renderLanguageCodingStyle,
  renderSecurity,
  renderUiLibraryPriorityRule
} from '../../../../src/services/standards/standards-render.js';

declareDimensions(
  'tests/unit/services/standards/standards-render.test.ts',
  ['render', 'behavior', 'a11y'],
  [{ dim: 'integration', reason: 'the renderers are pure over an in-memory ProjectContext' }]
);

function ctx(overrides: Partial<ProjectContext> = {}): ProjectContext {
  return {
    hasPackageJson: true,
    buildTool: 'vite',
    componentLibrary: { name: 'none' },
    cssFrameworks: [],
    cssConflicts: [],
    stateManagement: [],
    routing: [],
    dataFetching: [],
    notableDeps: [],
    legacySignals: [],
    ...overrides
  };
}

describe('(behavior) common coding style project rules', () => {
  it('when a project has no stack signals, should render only the base rules', () => {
    // given: a plain project context
    // when: common coding style renders
    // then: the canonical header and base rules appear without a project section
    const text = renderCommonCodingStyle(ctx());
    expect(text.startsWith('# Common Coding Standards\n')).toBe(true);
    expect(text).toContain('Prefer simple, readable code over clever abstractions.');
    expect(text).not.toContain('## Project-specific rules');
  });

  it('when an antd-pro project has every signal, should add each stack rule', () => {
    // given: antd-pro with a major version, pro suite, tailwind, less, state, fetching and legacy signals
    // when: common coding style renders
    // then: every project rule line is present in the project section
    const text = renderCommonCodingStyle(
      ctx({
        componentLibrary: { name: 'antd-pro', majorVersion: '4', hasProSuite: true },
        cssFrameworks: ['tailwind', 'less'],
        stateManagement: ['zustand', 'redux'],
        dataFetching: ['swr'],
        legacySignals: ['legacy signal one', 'legacy signal two']
      })
    );
    expect(text).toContain('## Project-specific rules');
    expect(text).toContain('existing antd v4 components');
    expect(text).toContain('`@ant-design/pro-components`');
    expect(text).toContain('component-library tokens own component styling');
    expect(text).toContain('Less variables in `src/theme/*.less`');
    expect(text).toContain('existing state library (zustand, redux)');
    expect(text).toContain('existing data-fetching pattern (swr)');
    expect(text).toContain('- legacy signal one');
    expect(text).toContain('- legacy signal two');
  });

  it('when antd has no major version or pro suite, should default to v5 without the pro rule', () => {
    // given: antd with undefined majorVersion and hasProSuite
    // when: common coding style renders
    // then: the rule names v5 and omits the pro-components rule
    const text = renderCommonCodingStyle(ctx({ componentLibrary: { name: 'antd' } }));
    expect(text).toContain('existing antd v5 components');
    expect(text).not.toContain('@ant-design/pro-components');
  });

  it('when a library is mui and tailwind is present, should add both MUI and tailwind rules', () => {
    // given: mui with tailwindcss and no other CSS framework
    // when: common coding style renders
    // then: both MUI styling and tailwind layout rules appear
    const text = renderCommonCodingStyle(
      ctx({ componentLibrary: { name: 'mui' }, cssFrameworks: ['tailwind'] })
    );
    expect(text).toContain('Style MUI via `sx`, `styled()`, and `theme`');
    expect(text).toContain('TailwindCSS is for layout/utility only');
  });

  it('when tailwind is present without a supported component library, should not add tailwind guidance', () => {
    // given: shadcn with tailwind and empty optional arrays
    // when: common coding style renders
    // then: no project-specific section is emitted
    const text = renderCommonCodingStyle(
      ctx({ componentLibrary: { name: 'shadcn' }, cssFrameworks: ['tailwind'] })
    );
    expect(text).not.toContain('## Project-specific rules');
    expect(text).not.toContain('TailwindCSS is for layout/utility only');
  });
});

describe('(behavior) security focus rules', () => {
  it('when a project has no security signals, should render only the base rules', () => {
    // given: a vite project with no fetchers or notable deps
    // when: security standards render
    // then: the base rules appear without a project-specific section
    const text = renderSecurity(ctx());
    expect(text.startsWith('# Security Review Standards\n')).toBe(true);
    expect(text).toContain('Never hardcode secrets');
    expect(text).not.toContain('## Project-specific security focus');
  });

  it('when next, fetchers and monaco-editor are present, should add all three focus rules', () => {
    // given: a Next.js project with fetchers and monaco-editor
    // when: security standards render
    // then: API boundary, response sanitising and Monaco guidance all appear
    const text = renderSecurity(
      ctx({
        buildTool: 'next',
        dataFetching: ['axios'],
        notableDeps: ['monaco-editor']
      })
    );
    expect(text).toContain('## Project-specific security focus');
    expect(text).toContain('every API route boundary');
    expect(text).toContain('current fetchers: axios');
    expect(text).toContain('Monaco editor content is untrusted');
  });

  it('when the react monaco wrapper is listed alone, should still add the Monaco rule', () => {
    // given: a non-Next project with only @monaco-editor/react as a notable dep
    // when: security standards render
    // then: only the Monaco focus line is added
    const text = renderSecurity(ctx({ notableDeps: ['@monaco-editor/react'] }));
    expect(text).toContain('Monaco editor content is untrusted');
    expect(text).not.toContain('every API route boundary');
    expect(text).not.toContain('Sanitize and validate API responses');
  });
});

describe('(behavior) UI library priority rule', () => {
  it('when the scan names any supported library, should return the priority rule', () => {
    // given: every supported component library name
    // when: the priority rule renders
    // then: each rule names the library that must own component primitives
    const names: ReadonlyArray<ProjectContext['componentLibrary']['name']> = [
      'antd',
      'antd-pro',
      'mui',
      'shadcn',
      'chakra',
      'element-plus',
      'element-ui',
      'arco',
      'tdesign',
      'semi',
      'nextui'
    ];
    for (const name of names) {
      const rule = renderUiLibraryPriorityRule(ctx({ componentLibrary: { name } }));
      expect(rule, name).not.toBeNull();
      expect(rule).toContain('UI library priority');
      expect(rule).toContain(`this project uses \`${name}\``);
      expect(rule).toContain('Native DOM is acceptable only for primitives');
    }
  });

  it('when no supported library is detected, should stay silent', () => {
    // given: none and vant component library values
    // when: the priority rule renders
    // then: both return null
    expect(renderUiLibraryPriorityRule(ctx({ componentLibrary: { name: 'none' } }))).toBeNull();
    expect(renderUiLibraryPriorityRule(ctx({ componentLibrary: { name: 'vant' } }))).toBeNull();
  });
});

describe('(render) language coding standards', () => {
  it('when each language renders, should title and phrase the guidance for that language', () => {
    // given: all supported languages with a plain context
    // when: each language coding style renders
    // then: the title uses the display name and only TS/JS gain the no-any rule
    const cases: Array<[StandardsLanguage, string]> = [
      ['generic', 'Generic Coding Standards'],
      ['typescript', 'Typescript Coding Standards'],
      ['javascript', 'Javascript Coding Standards'],
      ['python', 'Python Coding Standards'],
      ['go', 'Go Coding Standards'],
      ['rust', 'Rust Coding Standards']
    ];
    for (const [language, title] of cases) {
      const text = renderLanguageCodingStyle(language, ctx());
      expect(text.startsWith(`# ${title}\n`)).toBe(true);
      expect(text).toContain(
        `Apply project-local conventions before generic ${language} guidance.`
      );
      expect(text).toContain(
        `peaks-rd must check this file before planning code changes in ${language} projects.`
      );
      expect(text.includes('Do not add new `any` types'), language).toBe(
        language === 'typescript' || language === 'javascript'
      );
      expect(text).not.toContain('## Project-specific rules');
    }
  });

  it('when a TypeScript project has antd, react-query and umi, should add every extra rule', () => {
    // given: TypeScript with antd, react-query fetching and the umi build tool
    // when: the language standard renders
    // then: form typing, query generics, service-layer and UI priority rules all appear
    const text = renderLanguageCodingStyle(
      'typescript',
      ctx({
        componentLibrary: { name: 'antd' },
        dataFetching: ['@tanstack/react-query'],
        buildTool: 'umi'
      })
    );
    expect(text).toContain('## Project-specific rules');
    expect(text).toContain('Type form values, table records, and API responses');
    expect(text).toContain('Declare query/mutation generics');
    expect(text).toContain('existing service-layer pattern (`src/services/**`)');
    expect(text).toContain('UI library priority');
  });

  it('when JavaScript uses antd-pro without the other signals, should add form typing and UI priority', () => {
    // given: JavaScript with antd-pro, no react-query and the vite build tool
    // when: the language standard renders
    // then: only the antd-pro form rule and the UI priority rule are added
    const text = renderLanguageCodingStyle(
      'javascript',
      ctx({ componentLibrary: { name: 'antd-pro' } })
    );
    expect(text).toContain('Type form values, table records, and API responses');
    expect(text).toContain('this project uses `antd-pro`');
    expect(text).not.toContain('Declare query/mutation generics');
    expect(text).not.toContain('existing service-layer pattern');
  });

  it('when TypeScript has none of the extra signals, should omit the project section', () => {
    // given: TypeScript with no library, plain axios fetching and a vite build
    // when: the language standard renders
    // then: no project-specific rules are emitted
    const text = renderLanguageCodingStyle(
      'typescript',
      ctx({ dataFetching: ['axios'], buildTool: 'vite' })
    );
    expect(text).toContain('Do not add new `any` types');
    expect(text).not.toContain('## Project-specific rules');
  });

  it('when a non-TS language has TS-only signals, should keep only the UI priority rule', () => {
    // given: Python with antd, react-query and umi
    // when: the language standard renders
    // then: the TS/JS gated extras stay absent but the UI library rule still applies
    const text = renderLanguageCodingStyle(
      'python',
      ctx({
        componentLibrary: { name: 'antd' },
        dataFetching: ['@tanstack/react-query'],
        buildTool: 'umi'
      })
    );
    expect(text).not.toContain('Do not add new `any` types');
    expect(text).not.toContain('Type form values, table records');
    expect(text).not.toContain('Declare query/mutation generics');
    expect(text).not.toContain('existing service-layer pattern');
    expect(text).toContain('UI library priority');
  });
});
