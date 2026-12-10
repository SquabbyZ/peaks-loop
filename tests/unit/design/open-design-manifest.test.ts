// tests/unit/design/open-design-manifest.test.ts
//
// The OpenDesign manifest reader: the canonical shape is accepted, and every
// declared path that escapes the package is refused by name.
//
// Dimensions covered:
//   - behavior:    the accepted shape and the field refusals
//   - integration: a real manifest document parsed from text
//   - a11y:        each refusal names the field a reader must change
//   - render:      omitted — the reader returns a manifest, not printed output
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { parseOpenDesignManifest } from '../../../src/services/design/open-design/manifest.js';

declareDimensions(
  'tests/unit/design/open-design-manifest.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'the reader returns a manifest value; the CLI renders the envelope' }]
);

function validManifest(): Record<string, unknown> {
  return {
    schemaVersion: 'od-design-system-project/v1',
    id: 'minimal',
    name: 'Minimal',
    category: 'Productivity & SaaS',
    description: 'A synthesized package',
    source: { type: 'bundled', origin: 'synthetic' },
    files: { design: 'DESIGN.md', tokens: 'tokens.css' }
  };
}

describe('Scenario: behavior — the canonical shape', () => {
  it('when a manifest uses the fixed files, should keep the id and files', () => {
    // given: a manifest with the fixed design and tokens files
    // when: it is parsed
    // then: the id and files survive
    const result = parseOpenDesignManifest(JSON.stringify(validManifest()));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.manifest.id).toBe('minimal');
      expect(result.manifest.files.tokens).toBe('tokens.css');
      expect(result.manifest.source['type']).toBe('bundled');
    }
  });

  it('when the schema version is unknown, should refuse it by name', () => {
    // given: a manifest with a future schema
    // when: it is parsed
    // then: the errors name schemaVersion
    const manifest = { ...validManifest(), schemaVersion: 'od-design-system-project/v2' };
    const result = parseOpenDesignManifest(JSON.stringify(manifest));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join(' ')).toContain('schemaVersion');
  });

  it('when the tokens file is not tokens.css, should refuse it by name', () => {
    // given: a manifest that points tokens at another file
    // when: it is parsed
    // then: the errors name files.tokens
    const manifest = validManifest();
    manifest['files'] = { design: 'DESIGN.md', tokens: 'theme.css' };
    const result = parseOpenDesignManifest(JSON.stringify(manifest));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join(' ')).toContain('files.tokens');
  });
});

describe('Scenario: a11y — path and identity refusals', () => {
  it('when the id is not slug-shaped, should refuse it by name', () => {
    // given: an id with a slash
    // when: it is parsed
    // then: the errors name the id
    const manifest = { ...validManifest(), id: 'bad/id' };
    const result = parseOpenDesignManifest(JSON.stringify(manifest));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join(' ')).toContain('id');
  });

  it('when a declared path escapes the package, should refuse it by name', () => {
    // given: a usage path with a traversal
    // when: it is parsed
    // then: the errors name the usage path
    const manifest = { ...validManifest(), usage: '../outside.md' };
    const result = parseOpenDesignManifest(JSON.stringify(manifest));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join(' ')).toContain('usage');
  });

  it('when a declared path is absolute, should refuse it', () => {
    // given: an absolute preview directory
    // when: it is parsed
    // then: the errors name preview.dir
    const manifest = {
      ...validManifest(),
      preview: { dir: '/etc', pages: [{ path: 'index.html' }] }
    };
    const result = parseOpenDesignManifest(JSON.stringify(manifest));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join(' ')).toContain('preview.dir');
  });

  it('when a declared path appears twice, should refuse the duplicate', () => {
    // given: the same path declared as usage and as the components file
    // when: it is parsed
    // then: the errors name the duplicated path
    const manifest = validManifest();
    manifest['usage'] = 'USAGE.md';
    manifest['componentsManifest'] = 'USAGE.md';
    const result = parseOpenDesignManifest(JSON.stringify(manifest));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join(' ')).toContain('USAGE.md');
  });
});

describe('Scenario: integration — the document text', () => {
  it('when the manifest is not JSON, should refuse it without throwing', () => {
    // given: a malformed document
    // when: it is parsed
    // then: the refusal is a value
    const result = parseOpenDesignManifest('{ not json');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0]).toContain('JSON');
  });
});
