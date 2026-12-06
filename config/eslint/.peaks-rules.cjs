/**
 * peaks-loop ESLint rules bundle (npm-package exports) — FLAT CONFIG.
 *
 * ESLint 10 removed the legacy `.eslintrc` config system, so this file is a
 * flat config array (`module.exports = [...]`). It composes upstream packages
 * and pins two things this repo's ratchet depends on:
 *
 *   - @eslint/js `recommended`, filtered to the ESLint 8.57.1 rule list
 *   - @typescript-eslint `flat/recommended-type-checked`
 *   - a local `peaks-legacy/complexity` rule (the pre-ESLint-10 definition)
 *
 * The local rule is the one exception to "compose upstream only": ESLint 10
 * changed what `complexity` counts, and the ceiling may not rise. See
 * rules/complexity-legacy.cjs.
 *
 * `--config config/eslint/.peaks-rules.cjs` is still the entry point the husky
 * gate and `scripts/lint/run-lint.mjs` use. With an explicit `--config`, ESLint
 * resolves relative `files`/`ignores` against the CWD (verified in
 * eslint/lib/config/config-loader.js: `basePath = cwd`), so the patterns below
 * keep their repo-root meaning without a `basePath` override.
 *
 * Framework-specific rules (eslint-plugin-react, eslint-plugin-vue,
 * eslint-plugin-svelte, etc.) remain LAYER 3 and are loaded dynamically by
 * `peaks code lint`; they are not installed here.
 *
 * --fix / --write / prettier stay FORBIDDEN at the peaks code lint wrapper
 * entry; the wrapper is a read-only verifier, not a formatter.
 */
'use strict';

const js = require('@eslint/js');
const globals = require('globals');
const path = require('node:path');
const tsParser = require('@typescript-eslint/parser');
const tsPlugin = require('@typescript-eslint/eslint-plugin');
const legacyComplexity = require('./rules/complexity-legacy.cjs');

/**
 * Root-ANCHORED ignore for one directory. A leading-`/` string pattern no
 * longer anchors in ESLint 10's flat config (measured: a leading-slash bin
 * pattern ignored nothing, while an unanchored one also ignored every nested
 * bin directory — the exact swallow rid-s1-lint-config-coverage fixed). A
 * function matcher gets the absolute path and anchors to the CWD, which is the
 * base path an explicit `--config` uses (eslint/lib/config/config-loader.js).
 */
const ROOT = process.cwd();
function rootDirectory(directory) {
  return (absolutePath) => {
    const relative = path.relative(ROOT, absolutePath).split(path.sep).join('/');
    return relative === directory || relative.startsWith(`${directory}/`);
  };
}

/**
 * `eslint:recommended` AS OF ESLINT 8.57.1 — the set `.peaks/lint/gate-baseline.json`
 * was measured under. ESLint 10 added seven rules to `recommended`
 * (`no-constant-binary-expression`, `no-empty-static-block`,
 * `no-new-native-nonconstructor`, `no-unassigned-vars`,
 * `no-unused-private-class-members`, `no-useless-assignment`,
 * `preserve-caught-error`) and removed four. Freezing the list here keeps the
 * upgrade from turning upstream policy changes into new debt: the two that fire
 * in this repo (`no-useless-assignment` 51, `preserve-caught-error` 27) would
 * otherwise raise a ceiling that may only fall. Delete this block and use
 * `js.configs.recommended` directly when the ceiling is deliberately
 * re-measured.
 */
const LEGACY_RECOMMENDED_RULE_IDS = new Set([
  'constructor-super', 'for-direction', 'getter-return', 'no-async-promise-executor',
  'no-case-declarations', 'no-class-assign', 'no-compare-neg-zero', 'no-cond-assign',
  'no-const-assign', 'no-constant-condition', 'no-control-regex', 'no-debugger',
  'no-delete-var', 'no-dupe-args', 'no-dupe-class-members', 'no-dupe-else-if',
  'no-dupe-keys', 'no-duplicate-case', 'no-empty', 'no-empty-character-class',
  'no-empty-pattern', 'no-ex-assign', 'no-extra-boolean-cast', 'no-extra-semi',
  'no-fallthrough', 'no-func-assign', 'no-global-assign', 'no-import-assign',
  'no-inner-declarations', 'no-invalid-regexp', 'no-irregular-whitespace', 'no-loss-of-precision',
  'no-misleading-character-class', 'no-mixed-spaces-and-tabs', 'no-new-symbol', 'no-nonoctal-decimal-escape',
  'no-obj-calls', 'no-octal', 'no-prototype-builtins', 'no-redeclare',
  'no-regex-spaces', 'no-self-assign', 'no-setter-return', 'no-shadow-restricted-names',
  'no-sparse-arrays', 'no-this-before-super', 'no-undef', 'no-unexpected-multiline',
  'no-unreachable', 'no-unsafe-finally', 'no-unsafe-negation', 'no-unsafe-optional-chaining',
  'no-unused-labels', 'no-unused-vars', 'no-useless-backreference', 'no-useless-catch',
  'no-useless-escape', 'no-with', 'require-yield', 'use-isnan',
  'valid-typeof'
]);

const legacyRecommended = {
  ...js.configs.recommended,
  rules: Object.fromEntries(
    Object.entries(js.configs.recommended.rules).filter(([id]) =>
      LEGACY_RECOMMENDED_RULE_IDS.has(id)
    )
  )
};

const JS_EXTENSIONS = ['**/*.js', '**/*.jsx', '**/*.cjs', '**/*.mjs'];

/** The tsconfigs parserOptions.project resolves, unchanged from the legacy file. */
const PROJECT = ['./tsconfig.json', './tsconfig.build.json', './config/eslint/tsconfig.lint.json'];

module.exports = [
  {
    name: 'peaks/global-ignores',
    // Repo-root prose / artifact / tooling directories. Anchored with function
    // matchers (see rootDirectory); `**/` keeps per-package generated output out
    // of any directory walk at any depth.
    ignores: [
      rootDirectory('dist'),
      rootDirectory('coverage'),
      rootDirectory('output-styles'),
      rootDirectory('skills'),
      rootDirectory('agents'),
      rootDirectory('bin'),
      rootDirectory('scratch'),
      rootDirectory('examples'),
      '**/dist/**',
      '**/coverage/**',
      '**/node_modules/**'
    ]
  },
  legacyRecommended,
  ...tsPlugin.configs['flat/recommended-type-checked'],
  {
    name: 'peaks/legacy-complexity-plugin',
    plugins: {
      'peaks-legacy': { rules: { complexity: legacyComplexity } }
    }
  },
  {
    name: 'peaks/base',
    linterOptions: {
      // ESLint 9 made unused disable directives report as warnings by default;
      // ESLint 8 required an opt-in. Keep the old default so existing directives
      // do not become findings the ceiling never counted.
      reportUnusedDisableDirectives: 'off'
    },
    languageOptions: {
      parser: tsParser,
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        ...globals.node,
        ...globals.es2022
      },
      parserOptions: {
        ecmaVersion: 2022,
        sourceType: 'module',
        // The root tsconfig.json includes only src/** and tests/**, so
        // scripts/** and packages/** belong to no project without the
        // ESLint-only tsconfig below (rid-s1-lint-config-coverage).
        project: PROJECT,
        tsconfigRootDir: __dirname + '/../..'
      }
    },
    settings: {},
    rules: {
      // L1 (eslint built-in) — always on, no plugin package required.
      'max-lines': ['error', { max: 400, skipBlankLines: true, skipComments: true }],
      complexity: 'off',
      'peaks-legacy/complexity': ['warn', { max: 10 }],
      'max-lines-per-function': ['error', { max: 50, skipComments: true, skipBlankLines: true }],
      'max-params': ['warn', { max: 4 }],
      // ESLint 10 schema accepts the same options the 8.x config used; the
      // 9.x-only options (ignoreEnums and friends) stay out.
      'no-magic-numbers': [
        'warn',
        {
          ignore: [-1, 0, 1, 2, 100, 1000],
          ignoreArrayIndexes: true,
          ignoreDefaultValues: true
        }
      ],
      '@typescript-eslint/no-explicit-any': 'warn',
      'prefer-const': 'warn',
      'no-var': 'error',
      eqeqeq: ['warn', 'always', { null: 'ignore' }],

      // L2 (@typescript-eslint) — type-aware; the base rules arrive via
      // flat/recommended-type-checked above.
      '@typescript-eslint/consistent-type-imports': ['warn', { prefer: 'type-imports' }],
      '@typescript-eslint/no-non-null-assertion': 'warn',
      // Must stay the CORE `no-restricted-syntax`; the plugin does not define it.
      'no-restricted-syntax': [
        'warn',
        {
          selector: 'TSEnumDeclaration',
          message: 'Use "as const" union instead of TS enum.'
        }
      ],
      // Built-in replacement for the removed eslint-plugin-import check.
      'no-duplicate-imports': 'warn',

      // INHERITED from recommended-type-checked, not chosen. Kept explicitly off
      // with the measured rationale in `.peaks/docs/lint-rule-divergences.md`
      // § `@typescript-eslint/require-await`.
      '@typescript-eslint/require-await': 'off'
    }
  },
  {
    name: 'peaks/tests-overrides',
    files: ['*.test.ts', '*.test.tsx', 'tests/**/*.ts', 'tests/**/*.tsx'],
    rules: {
      'no-magic-numbers': 'off',
      complexity: 'off',
      'max-lines-per-function': 'off',
      '@typescript-eslint/no-explicit-any': 'off'
    }
  },
  {
    // JS files are deliberately parsed but not type-checked
    // (`allowJs: true`, `checkJs: false` in tsconfig.lint.json). The five
    // `no-unsafe-*` rules ask a type question the config refuses to answer, so
    // they stay off for JS only; `.ts`/`.tsx` are unaffected. See
    // `.peaks/docs/lint-rule-divergences.md`.
    name: 'peaks/js-no-unsafe',
    files: JS_EXTENSIONS,
    rules: {
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-return': 'off'
    }
  }
];
