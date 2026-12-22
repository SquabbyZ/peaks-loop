// tests/unit/services/design/open-design/manifest.test.ts
//
// Validation coverage for the OpenDesign manifest parser: safe-path grammar,
// required/optional field checks, preview + sourceFiles shapes, duplicate
// path detection and the error-list envelope.
//
// Dimensions:
//   - behavior:    validation rules and branch coverage
//   - render:      parsed manifest shape and included/omitted optional fields
//   - a11y:        error message text a person can act on
//   - integration: OMITTED — the parser only reads its JSON string argument

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../../_setup/4dim-template.js';
import {
  isSafeRelativePath,
  parseOpenDesignManifest,
  type ManifestParseResult,
  type OpenDesignManifest
} from '../../../../../src/services/design/open-design/manifest.js';

declareDimensions(
  'tests/unit/services/design/open-design/manifest.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'parseOpenDesignManifest reads only its JSON string argument (no filesystem)'
    }
  ]
);

type BaseManifest = {
  schemaVersion: string;
  id: unknown;
  name: unknown;
  category: unknown;
  files: unknown;
  [key: string]: unknown;
};

function baseManifest(): BaseManifest {
  return {
    schemaVersion: 'od-design-system-project/v1',
    id: 'acme-ui',
    name: 'Acme UI',
    category: 'brand',
    files: { design: 'DESIGN.md', tokens: 'tokens.css' }
  };
}

function manifestFrom(overrides: Record<string, unknown> = {}): BaseManifest {
  return { ...baseManifest(), ...overrides };
}

function parse(value: unknown): ManifestParseResult {
  return parseOpenDesignManifest(JSON.stringify(value));
}

function errorsFor(value: unknown): string[] {
  const result = parse(value);
  expect(result.ok).toBe(false);
  return result.ok ? [] : result.errors;
}

function okManifest(value: unknown): OpenDesignManifest {
  const result = parse(value);
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(`unexpected errors: ${result.errors.join('; ')}`);
  return result.manifest;
}

describe('behavior — safe path validation', () => {
  it('when paths are normalised relative POSIX paths, should accept them', () => {
    // given: several plain and nested relative paths
    // when: isSafeRelativePath is called on each
    // then: every path is accepted
    for (const value of ['DESIGN.md', 'tokens/design.json', 'a-b/c_d/e.f', 'preview/home.html']) {
      expect(isSafeRelativePath(value), value).toBe(true);
    }
  });

  it('when a path is unsafe or not a string, should reject it', () => {
    // given: traversal, absolute, drive-letter, NUL, backslash, empty-segment and non-string inputs
    // when: isSafeRelativePath is called on each
    // then: every one is rejected
    const bad: unknown[] = [
      undefined,
      null,
      42,
      {},
      '',
      'a\0b',
      'a\\b',
      '/abs/path',
      'C:/windows',
      'c:relative',
      'a//b',
      'a/./b',
      '../escape',
      'a/../b',
      '.',
      '..',
      'dir/'
    ];
    for (const value of bad) {
      expect(isSafeRelativePath(value), String(value)).toBe(false);
    }
  });
});

describe('behavior — validation rules and accumulation', () => {
  it('when the JSON is invalid or not an object, should return a refusal envelope', () => {
    // given: malformed JSON plus JSON primitives and arrays
    // when: each document is parsed
    // then: malformed JSON reports a JSON error and non-objects report the object requirement
    const invalidJson = parseOpenDesignManifest('{not json');
    expect(invalidJson).toEqual({ ok: false, errors: ['manifest.json is not valid JSON'] });

    for (const raw of ['null', '42', '"text"', 'true', '[]']) {
      expect(parseOpenDesignManifest(raw), raw).toEqual({
        ok: false,
        errors: ['manifest.json must be a JSON object']
      });
    }
  });

  it('when required fields are missing or malformed, should report each one in order', () => {
    // given: an empty object and a manifest whose required fields all fail
    // when: both are parsed
    // then: the four required-field errors are listed in the documented order
    const expected = [
      'schemaVersion must be "od-design-system-project/v1"',
      'id must be a slug matching /^[a-z0-9-]+$/',
      'name must be a non-empty string',
      'category must be a non-empty string'
    ];

    expect(errorsFor({})).toEqual([...expected, 'files must be an object']);

    const malformed = manifestFrom({
      schemaVersion: 'v2',
      id: 'Bad_ID',
      name: '   ',
      category: 42
    });
    expect(errorsFor(malformed)).toEqual(expected);

    const wrongTypes = manifestFrom({ id: 7, name: null, category: [] });
    expect(errorsFor(wrongTypes)).toEqual([
      'id must be a slug matching /^[a-z0-9-]+$/',
      'name must be a non-empty string',
      'category must be a non-empty string'
    ]);
  });

  it('when files is not an object or pins wrong fixed names, should refuse each field', () => {
    // given: non-object files, wrong design/tokens names, and three unsafe optional paths
    // when: each manifest is parsed
    // then: every offending field is named
    expect(errorsFor(manifestFrom({ files: 'nope' }))).toEqual(['files must be an object']);
    expect(errorsFor(manifestFrom({ files: [] }))).toEqual(['files must be an object']);
    expect(errorsFor(manifestFrom({ files: { design: 'OTHER.md', tokens: 'OTHER.css' } }))).toEqual(
      ['files.design must be "DESIGN.md"', 'files.tokens must be "tokens.css"']
    );
    expect(
      errorsFor(
        manifestFrom({
          files: {
            design: 'DESIGN.md',
            tokens: 'tokens.css',
            designTokens: '../tokens.json',
            tailwind: null,
            components: 'a\\b.json'
          }
        })
      )
    ).toEqual([
      'files.designTokens must be a safe relative path',
      'files.tailwind must be a safe relative path',
      'files.components must be a safe relative path'
    ]);
  });

  it('when optional usage or componentsManifest paths are unsafe, should name the key', () => {
    // given: manifests with an unsafe usage path and a non-string componentsManifest
    // when: each is parsed
    // then: the error names the exact key
    expect(errorsFor(manifestFrom({ usage: '../USAGE.md' }))).toEqual([
      'usage must be a safe relative path'
    ]);
    expect(errorsFor(manifestFrom({ componentsManifest: 5 }))).toEqual([
      'componentsManifest must be a safe relative path'
    ]);
  });

  it('when preview shape is invalid, should refuse the object, dir, pages or page paths', () => {
    // given: five preview payloads that break different parts of the contract
    // when: each is parsed
    // then: the appropriate preview error is returned
    expect(errorsFor(manifestFrom({ preview: 'nope' }))).toEqual(['preview must be an object']);
    expect(errorsFor(manifestFrom({ preview: { dir: '/abs', pages: [] } }))).toEqual([
      'preview.dir must be a safe relative path'
    ]);
    expect(errorsFor(manifestFrom({ preview: { dir: 'preview', pages: 'none' } }))).toEqual([
      'preview.pages must be an array'
    ]);
    expect(
      errorsFor(
        manifestFrom({
          preview: {
            dir: 'preview',
            pages: [null, 'x', { path: '../bad' }, { path: 7 }]
          }
        })
      )
    ).toEqual([
      'preview.pages[].path must be a safe relative path',
      'preview.pages[].path must be a safe relative path',
      'preview.pages[].path must be a safe relative path',
      'preview.pages[].path must be a safe relative path'
    ]);
  });

  it('when sourceFiles is invalid, should refuse the object or each unsafe value', () => {
    // given: a non-object sourceFiles and an object mixing good and bad paths
    // when: each is parsed
    // then: the non-object error or each bad key is named
    expect(errorsFor(manifestFrom({ sourceFiles: [] }))).toEqual(['sourceFiles must be an object']);
    expect(
      errorsFor(
        manifestFrom({
          sourceFiles: { good: 'source/ok.json', bad: '../bad.json', num: 5 }
        })
      )
    ).toEqual([
      'sourceFiles.bad must be a safe relative path',
      'sourceFiles.num must be a safe relative path'
    ]);
  });

  it('when the same path is declared twice, should refuse with the duplicate path', () => {
    // given: four manifests that repeat a declared path across different sections
    // when: each is parsed
    // then: the duplicate path is named
    const duplicateCases: Record<string, string> = {
      fileKey: 'tokens.css',
      crossOptional: 'shared.md',
      previewPair: 'preview',
      sourcePair: 'DESIGN.md'
    };
    expect(
      errorsFor(
        manifestFrom({
          files: { design: 'DESIGN.md', tokens: 'tokens.css', designTokens: 'tokens.css' }
        })
      )
    ).toEqual([`declared path appears twice: ${duplicateCases.fileKey}`]);
    expect(
      errorsFor(manifestFrom({ usage: 'shared.md', componentsManifest: 'shared.md' }))
    ).toEqual([`declared path appears twice: ${duplicateCases.crossOptional}`]);
    expect(
      errorsFor(manifestFrom({ preview: { dir: 'preview', pages: [{ path: 'preview' }] } }))
    ).toEqual(['declared path appears twice: preview']);
    expect(errorsFor(manifestFrom({ sourceFiles: { copy: 'DESIGN.md' } }))).toEqual([
      `declared path appears twice: ${duplicateCases.sourcePair}`
    ]);
  });

  it('when several sections fail together, should accumulate errors in check order', () => {
    // given: a manifest that fails required strings, files, optional paths, preview and sourceFiles
    // when: it is parsed
    // then: every error appears once in the order the checks run
    const errors = errorsFor({
      schemaVersion: 'bad',
      id: 'BAD',
      name: '',
      category: '',
      files: 'nope',
      usage: '/abs',
      componentsManifest: 'a/../b',
      preview: 'p',
      sourceFiles: 's'
    });

    expect(errors).toEqual([
      'schemaVersion must be "od-design-system-project/v1"',
      'id must be a slug matching /^[a-z0-9-]+$/',
      'name must be a non-empty string',
      'category must be a non-empty string',
      'files must be an object',
      'usage must be a safe relative path',
      'componentsManifest must be a safe relative path',
      'preview must be an object',
      'sourceFiles must be an object'
    ]);
  });
});

describe('render — parsed manifest shape', () => {
  it('when all optional sections are valid, should render the full manifest', () => {
    // given: a complete manifest with every optional field populated
    // when: it is parsed
    // then: the manifest carries every field, dropping empty/non-string page decorations
    const manifest = okManifest(
      manifestFrom({
        description: 'Design system',
        source: { repo: 'https://example.test/acme' },
        files: {
          design: 'DESIGN.md',
          tokens: 'tokens.css',
          designTokens: 'tokens/design.json',
          tailwind: 'theme.css',
          components: 'components.json'
        },
        usage: 'USAGE.md',
        componentsManifest: 'components-manifest.json',
        preview: {
          dir: 'preview',
          pages: [
            { path: 'preview/home.html', role: 'landing', title: 'Home' },
            { path: 'preview/about.html', role: '', title: 7 }
          ]
        },
        sourceFiles: { figma: 'source/figma.json' }
      })
    );

    expect(manifest).toEqual({
      schemaVersion: 'od-design-system-project/v1',
      id: 'acme-ui',
      name: 'Acme UI',
      category: 'brand',
      description: 'Design system',
      source: { repo: 'https://example.test/acme' },
      files: {
        design: 'DESIGN.md',
        tokens: 'tokens.css',
        designTokens: 'tokens/design.json',
        tailwind: 'theme.css',
        components: 'components.json'
      },
      usage: 'USAGE.md',
      componentsManifest: 'components-manifest.json',
      preview: {
        dir: 'preview',
        pages: [
          { path: 'preview/home.html', role: 'landing', title: 'Home' },
          { path: 'preview/about.html' }
        ]
      },
      sourceFiles: { figma: 'source/figma.json' }
    });
  });

  it('when optional sections are absent or blank, should omit them and default source', () => {
    // given: a minimal manifest and one with blank description and array source
    // when: both are parsed
    // then: absent optional keys are omitted, source defaults to an empty object and preview pages may be empty
    const minimal = okManifest(baseManifest());
    expect(minimal).toEqual({
      schemaVersion: 'od-design-system-project/v1',
      id: 'acme-ui',
      name: 'Acme UI',
      category: 'brand',
      source: {},
      files: { design: 'DESIGN.md', tokens: 'tokens.css' }
    });
    expect('description' in minimal).toBe(false);
    expect('usage' in minimal).toBe(false);
    expect('componentsManifest' in minimal).toBe(false);
    expect('preview' in minimal).toBe(false);
    expect('sourceFiles' in minimal).toBe(false);

    const blank = okManifest(
      manifestFrom({
        description: '   ',
        source: ['not', 'a', 'record'],
        preview: { dir: 'preview', pages: [] }
      })
    );
    expect('description' in blank).toBe(false);
    expect(blank.source).toEqual({});
    expect(blank.preview).toEqual({ dir: 'preview', pages: [] });
  });
});

describe('a11y — error messages', () => {
  it('when a required field fails, should state the rule in plain text', () => {
    // given: a manifest with only required-field failures
    // when: it is parsed
    // then: each message names the field and the accepted shape
    const errors = errorsFor(manifestFrom({ id: 'space id', name: '', category: '' }));

    expect(errors).toEqual([
      'id must be a slug matching /^[a-z0-9-]+$/',
      'name must be a non-empty string',
      'category must be a non-empty string'
    ]);
  });

  it('when JSON cannot be read as a manifest object, should name the expected document shapes', () => {
    // given: malformed JSON and a top-level array
    // when: they are parsed
    // then: the messages say the manifest must be valid JSON and a JSON object
    expect(parseOpenDesignManifest('{oops').ok).toBe(false);
    expect(errorsFor([])).toEqual(['manifest.json must be a JSON object']);
    expect(errorsFor(42)).toEqual(['manifest.json must be a JSON object']);
  });

  it('when a path error is produced, should name the exact dotted key', () => {
    // given: manifests with an unsafe preview page, source file and optional file key
    // when: each is parsed
    // then: the message names the field path a person needs to fix
    expect(
      errorsFor(manifestFrom({ preview: { dir: 'preview', pages: [{ path: '../x' }] } }))
    ).toEqual(['preview.pages[].path must be a safe relative path']);
    expect(errorsFor(manifestFrom({ sourceFiles: { logo: '../logo.png' } }))).toEqual([
      'sourceFiles.logo must be a safe relative path'
    ]);
    expect(
      errorsFor(
        manifestFrom({
          files: { design: 'DESIGN.md', tokens: 'tokens.css', tailwind: '/abs.css' }
        })
      )
    ).toEqual(['files.tailwind must be a safe relative path']);
  });
});
