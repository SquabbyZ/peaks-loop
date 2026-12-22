// tests/unit/services/design/path-aliases.test.ts
//
// Behavior, render, integration and a11y coverage for TypeScript path-alias
// reading (`readPathAliases`) and specifier matching (`aliasBase`): JSONC
// comment/trailing-comma stripping, escaped strings, config fallback order,
// baseUrl resolution, oversize/invalid config handling and star/exact alias
// matching.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  aliasBase,
  readPathAliases,
  type PathAlias
} from '../../../../src/services/design/audit/path-aliases.js';
import { MAX_SOURCE_BYTES } from '../../../../src/services/design/file-cap.js';

declareDimensions('tests/unit/services/design/path-aliases.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const roots: string[] = [];
afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

function makeRoot(files: Record<string, string | Buffer>): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-path-aliases-'));
  roots.push(root);
  for (const [rel, body] of Object.entries(files)) {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, body);
  }
  return root;
}

function alias(over: Partial<PathAlias> = {}): PathAlias {
  return {
    pattern: over.pattern ?? '@/*',
    targets: over.targets ?? ['src/*'],
    baseDir: over.baseDir ?? ''
  };
}

describe('(behavior) aliasBase specifier matching', () => {
  it('when aliases are empty or specifiers do not match, should return null', () => {
    // given: no aliases, star and exact aliases and unrelated specifiers
    // when: aliasBase runs
    // then: unmatched specifiers return null
    expect(aliasBase('@/x', [])).toBeNull();
    expect(aliasBase('lodash', [alias()])).toBeNull();
    expect(aliasBase('@/x.ts', [alias({ pattern: '@/*.js', targets: ['src/*.js'] })])).toBeNull();
    expect(
      aliasBase('@types/extra', [alias({ pattern: '@types', targets: ['types.ts'] })])
    ).toBeNull();
  });

  it('when a star alias matches, should substitute the captured tail and normalize separators', () => {
    // given: prefix, suffix and root star aliases with and without baseDirs
    // when: aliasBase runs on matching specifiers
    // then: the target star is replaced by the captured tail and joined with baseDir
    expect(aliasBase('@/components/Row', [alias({ targets: ['./src/*'] })])).toBe(
      'src/components/Row'
    );
    expect(aliasBase('@/components/Row', [alias({ targets: ['src/*'], baseDir: 'app' })])).toBe(
      'app/src/components/Row'
    );
    expect(
      aliasBase('@/models/User.ts', [alias({ pattern: '@/*.ts', targets: ['./src/*.ts'] })])
    ).toBe('src/models/User.ts');
    expect(aliasBase('anything', [alias({ pattern: '*', targets: ['src/*'] })])).toBe(
      'src/anything'
    );
  });

  it('when the specifier is shorter than prefix plus suffix, should skip the alias', () => {
    // given: an alias a*a whose single-letter specifier matches both ends
    // when: aliasBase runs
    // then: the length guard rejects it and returns null
    expect(aliasBase('a', [alias({ pattern: 'a*a', targets: ['src/*'] })])).toBeNull();
  });

  it('when an exact-pattern alias matches, should join its first target with baseDir', () => {
    // given: exact aliases with absolute-looking targets and baseDirs
    // when: aliasBase runs on their exact pattern and on a longer specifier
    // then: exact matches resolve while longer specifiers fall through
    const aliases = [
      alias({ pattern: '@types', targets: ['./src/types.ts'], baseDir: '' }),
      alias({ pattern: '~config', targets: ['config.ts'], baseDir: 'app' })
    ];
    expect(aliasBase('@types', aliases)).toBe('src/types.ts');
    expect(aliasBase('~config', aliases)).toBe('app/config.ts');
    expect(aliasBase('~config/extra', aliases)).toBeNull();
  });

  it('when an exact alias has no target, should return null without trying later aliases', () => {
    // given: an exact alias with an empty target list followed by a matching star alias
    // when: aliasBase runs on the exact pattern
    // then: the undefined target returns null immediately
    const aliases = [
      alias({ pattern: '@types', targets: [], baseDir: '' }),
      alias({ pattern: '@/*', targets: ['src/*'], baseDir: '' })
    ];
    expect(aliasBase('@types', aliases)).toBeNull();
  });

  it('when a star alias has no target, should continue to a later matching alias', () => {
    // given: a star alias with an empty target list followed by a valid star alias
    // when: aliasBase runs
    // then: the malformed alias is skipped and the later alias resolves the specifier
    const aliases = [
      alias({ pattern: '@/*', targets: [], baseDir: '' }),
      alias({ pattern: '@/*', targets: ['next/*'], baseDir: '' })
    ];
    expect(aliasBase('@/thing', aliases)).toBe('next/thing');
  });

  it('when multiple aliases match, should return the first matching alias result', () => {
    // given: two star aliases with distinct targets
    // when: aliasBase runs on a matching specifier
    // then: only the first alias contributes
    const aliases = [
      alias({ pattern: '@/*', targets: ['first/*'], baseDir: '' }),
      alias({ pattern: '@/*', targets: ['second/*'], baseDir: '' })
    ];
    expect(aliasBase('@/item', aliases)).toBe('first/item');
  });

  it('when a star target contains no star, should join it unchanged', () => {
    // given: a star alias whose target is a fixed path
    // when: aliasBase runs on a matching specifier
    // then: the fixed target resolves without the captured tail
    expect(aliasBase('@/ignored', [alias({ pattern: '@/*', targets: ['fixed/path'] })])).toBe(
      'fixed/path'
    );
  });
});

describe('(integration) readPathAliases config parsing and fallback', () => {
  it('when no config file exists, should return an empty alias list', () => {
    // given: a root containing only an unrelated file
    // when: readPathAliases runs without and with a gaps array
    // then: both return an empty list and the gaps array stays empty
    const root = makeRoot({ 'README.md': '# none' });
    const gaps: string[] = [];

    expect(readPathAliases(root)).toEqual([]);
    expect(readPathAliases(root, gaps)).toEqual([]);
    expect(gaps).toEqual([]);
  });

  it('when tsconfig.json is JSONC with comments, trailing commas and escapes, should parse every alias', () => {
    // given: a tsconfig with line/block comments, trailing commas, a URL key and an escaped quote
    // when: readPathAliases runs
    // then: all aliases are returned in declaration order with baseDir from "."
    const content = `{
  // leading comment
  "compilerOptions": {
    "baseUrl": ".",
    "paths": {
      "@/*": ["./src/*",], // trailing comma in array
      "@types": ["./src/types.ts",],
      "https://example.com/*": ["./web/*"], /* trailing block comment */
      "@esc/*": ["./src/\\"q\\"/x/*"],
    },
  },
}`;
    const root = makeRoot({ 'tsconfig.json': content });
    const gaps: string[] = [];

    const aliases = readPathAliases(root, gaps);

    expect(aliases).toEqual([
      { pattern: '@/*', targets: ['./src/*'], baseDir: '' },
      { pattern: '@types', targets: ['./src/types.ts'], baseDir: '' },
      { pattern: 'https://example.com/*', targets: ['./web/*'], baseDir: '' },
      { pattern: '@esc/*', targets: ['./src/"q"/x/*'], baseDir: '' }
    ]);
    expect(gaps).toEqual([]);
  });

  it('when a config ends with unterminated comments, should strip them to the end and still parse', () => {
    // given: one config ending in an unclosed block comment and one ending in a line comment with no newline
    // when: readPathAliases runs on each
    // then: both produce the declared alias
    const blockRoot = makeRoot({
      'tsconfig.json': '{"compilerOptions":{"paths":{"@/*":["./src/*"]}}}/* never closed'
    });
    const lineRoot = makeRoot({
      'tsconfig.json': '{"compilerOptions":{"paths":{"@/*":["./src/*"]}}}// tail'
    });

    expect(readPathAliases(blockRoot)).toEqual([
      { pattern: '@/*', targets: ['./src/*'], baseDir: '' }
    ]);
    expect(readPathAliases(lineRoot)).toEqual([
      { pattern: '@/*', targets: ['./src/*'], baseDir: '' }
    ]);
  });

  it('when tsconfig.json has no aliases, should fall through the config order', () => {
    // given: a solution-style tsconfig plus app, base and jsconfig files with distinct aliases
    // when: readPathAliases runs with the app config present first
    // then: tsconfig.app.json wins over the later configs
    const appRoot = makeRoot({
      'tsconfig.json': '{"references":[{"path":"./tsconfig.app.json"}]}',
      'tsconfig.app.json': '{"compilerOptions":{"baseUrl":"src","paths":{"@/*":["./app/*"]}}}',
      'tsconfig.base.json': '{"compilerOptions":{"paths":{"@base/*":["./base/*"]}}}',
      'jsconfig.json': '{"compilerOptions":{"paths":{"@js/*":["./js/*"]}}}'
    });
    expect(readPathAliases(appRoot)).toEqual([
      { pattern: '@/*', targets: ['./app/*'], baseDir: 'src' }
    ]);

    const baseRoot = makeRoot({
      'tsconfig.json': '{"compilerOptions":{"paths":{}}}',
      'tsconfig.base.json': '{"compilerOptions":{"paths":{"@base/*":["./base/*"]}}}'
    });
    expect(readPathAliases(baseRoot)).toEqual([
      { pattern: '@base/*', targets: ['./base/*'], baseDir: '' }
    ]);

    const jsRoot = makeRoot({
      'tsconfig.json': '{"compilerOptions":{"paths":{"@str":"./src/*","@empty":[]}}}',
      'jsconfig.json': '{"compilerOptions":{"baseUrl":"web","paths":{"@js/*":["./js/*"]}}}'
    });
    expect(readPathAliases(jsRoot)).toEqual([
      { pattern: '@js/*', targets: ['./js/*'], baseDir: 'web' }
    ]);
  });

  it('when tsconfig.json declares aliases, should stop before later config files', () => {
    // given: a root with aliases in both tsconfig.json and tsconfig.app.json
    // when: readPathAliases runs
    // then: only tsconfig.json aliases are returned
    const root = makeRoot({
      'tsconfig.json': '{"compilerOptions":{"paths":{"@root/*":["./root/*"]}}}',
      'tsconfig.app.json': '{"compilerOptions":{"paths":{"@app/*":["./app/*"]}}}'
    });

    expect(readPathAliases(root)).toEqual([
      { pattern: '@root/*', targets: ['./root/*'], baseDir: '' }
    ]);
  });

  it('when alias targets include non-strings or blanks, should keep only non-empty strings', () => {
    // given: a paths entry whose target array mixes numbers, blanks and one valid target
    // when: readPathAliases runs
    // then: the alias is kept with only the valid target
    const root = makeRoot({
      'tsconfig.json':
        '{"compilerOptions":{"paths":{"@mix/*":[42,"","   ",null,"./src/*"],"@none":[1,null]}}}'
    });

    expect(readPathAliases(root)).toEqual([
      { pattern: '@mix/*', targets: ['./src/*'], baseDir: '' }
    ]);
  });

  it('when tsconfig.json is not an object or is invalid JSON, should fall through to the next config', () => {
    // given: tsconfig.json rewritten with null, array, string, number and malformed bodies
    // when: readPathAliases runs beside a valid tsconfig.app.json
    // then: every malformed tsconfig is ignored and the app config is returned
    const root = makeRoot({
      'tsconfig.json': 'null',
      'tsconfig.app.json': '{"compilerOptions":{"paths":{"@/*":["./src/*"]}}}'
    });
    const expected = [{ pattern: '@/*', targets: ['./src/*'], baseDir: '' }];

    for (const raw of [
      '[]',
      '"text"',
      '42',
      '{"compilerOptions":{"paths":{"@/*":["./src/*"]}}} / extra',
      '{"compilerOptions":{"paths":{"@/*":["./src/*'
    ]) {
      writeFileSync(join(root, 'tsconfig.json'), raw, 'utf8');
      expect(readPathAliases(root)).toEqual(expected);
    }
  });

  it('when compilerOptions or paths have unusable shapes, should treat them as declaring no aliases', () => {
    // given: configs with null/array/string compilerOptions or paths values
    // when: readPathAliases runs on each
    // then: each returns an empty alias list
    const root = makeRoot({ 'tsconfig.json': '{}' });
    const invalidConfigs = [
      '{"compilerOptions":{"paths":null}}',
      '{"compilerOptions":{"paths":[]}}',
      '{"compilerOptions":{"paths":"text"}}',
      '{"compilerOptions":{"paths":42}}',
      '{"compilerOptions":null,"paths":{"@/*":["./src/*"]}}',
      '{"compilerOptions":[],"paths":{"@/*":["./src/*"]}}',
      '{"compilerOptions":"text","paths":{"@/*":["./src/*"]}}',
      '{"compilerOptions":{"paths":{"@bad":"./src/*"}}}'
    ];

    for (const raw of invalidConfigs) {
      writeFileSync(join(root, 'tsconfig.json'), raw, 'utf8');
      expect(readPathAliases(root)).toEqual([]);
    }
  });

  it('when baseUrl is empty or non-string, should treat the config directory as the base', () => {
    // given: configs with baseUrl 42 and baseUrl "" plus a valid alias
    // when: readPathAliases runs on each
    // then: both resolve aliases against the config directory
    const root = makeRoot({ 'tsconfig.json': '{}' });
    for (const baseUrl of ['42', '""']) {
      writeFileSync(
        join(root, 'tsconfig.json'),
        `{"compilerOptions":{"baseUrl":${baseUrl},"paths":{"@/*":["./src/*"]}}}`,
        'utf8'
      );
      expect(readPathAliases(root)).toEqual([
        { pattern: '@/*', targets: ['./src/*'], baseDir: '' }
      ]);
    }
  });

  it('when a config path is a directory, should treat it as missing and fall through', () => {
    // given: tsconfig.json is a directory and tsconfig.app.json declares aliases
    // when: readPathAliases runs
    // then: the unreadable tsconfig entry is skipped and the app config aliases are returned
    const root = makeRoot({
      'tsconfig.app.json': '{"compilerOptions":{"paths":{"@/*":["./src/*"]}}}'
    });
    mkdirSync(join(root, 'tsconfig.json'));

    expect(readPathAliases(root)).toEqual([{ pattern: '@/*', targets: ['./src/*'], baseDir: '' }]);
  });

  it('when tsconfig.json is a directory and no config declares aliases, should return an empty list', () => {
    // given: a root whose tsconfig.json directory is empty and jsconfig has no aliases
    // when: readPathAliases runs
    // then: the alias list is empty
    const root = makeRoot({ 'jsconfig.json': '{"compilerOptions":{}}' });
    mkdirSync(join(root, 'tsconfig.json'));

    expect(readPathAliases(root)).toEqual([]);
  });
});

describe('(render) returned alias and gap shapes', () => {
  it('when aliases are read, should return objects with only pattern, targets and baseDir', () => {
    // given: a tsconfig declaring an alias with baseUrl set
    // when: readPathAliases runs
    // then: the returned alias has the documented keys and normalized baseDir
    const root = makeRoot({
      'tsconfig.json': '{"compilerOptions":{"baseUrl":"src/app","paths":{"@/*":["./pages/*"]}}}'
    });
    const aliases = readPathAliases(root);

    expect(aliases).toHaveLength(1);
    expect(Object.keys(aliases[0] ?? {}).sort()).toEqual(['baseDir', 'pattern', 'targets']);
    expect(aliases[0]).toEqual({
      pattern: '@/*',
      targets: ['./pages/*'],
      baseDir: 'src/app'
    });
  });
});

describe('(a11y) named oversize config gap', () => {
  it('when tsconfig.json exceeds the byte cap, should report its size in gaps and skip later configs', () => {
    // given: an over-cap tsconfig.json beside a valid tsconfig.app.json
    // when: readPathAliases runs with and without a gaps sink
    // then: it returns no aliases and names the measured cap refusal
    const root = makeRoot({
      'tsconfig.json': Buffer.alloc(MAX_SOURCE_BYTES + 1, 0x20),
      'tsconfig.app.json': '{"compilerOptions":{"paths":{"@/*":["./src/*"]}}}'
    });
    const gaps: string[] = [];

    const result = readPathAliases(root, gaps);

    expect(result).toEqual([]);
    expect(gaps).toEqual([
      `tsconfig.json (larger than ${MAX_SOURCE_BYTES} bytes; path aliases not read)`
    ]);
    expect(readPathAliases(root)).toEqual([]);
  });
});
