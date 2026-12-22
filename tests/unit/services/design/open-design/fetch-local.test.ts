// tests/unit/services/design/open-design/fetch-local.test.ts
//
// Branch coverage for the local half of the OpenDesign fetch: package
// discovery (catalog vs slug folder, system vs template marker), license
// discovery, bounded template reads, asset opt-in, size caps, template
// extraction and local system inspection pass-through.
//
// Dimensions covered:
//   - behavior:    discovery, refusal codes, extraction fallbacks and caps
//   - integration: real package trees under os.tmpdir()
//   - render:      the fetch envelope and provenance fields
//   - a11y:        stable refusal codes with readable messages and actions

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../../_setup/4dim-template.js';
import {
  fetchLocalSystem,
  fetchLocalTemplate,
  findLicense,
  findLocalPackage,
  templateSuccess
} from '../../../../../src/services/design/open-design/fetch-local.js';
import type {
  FetchInput,
  FetchResult
} from '../../../../../src/services/design/open-design/fetch-model.js';
import { REMOTE_CODES } from '../../../../../src/services/design/open-design/remote.js';

declareDimensions('tests/unit/services/design/open-design/fetch-local.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const DESIGN_FETCH_TEMPLATE_INVALID = 'DESIGN_FETCH_TEMPLATE_INVALID';

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function workspace(label = 'local'): string {
  const root = mkdtempSync(join(tmpdir(), `peaks-od-${label}-`));
  roots.push(root);
  return root;
}

function writeFile(path: string, body: string): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, body, 'utf8');
}

function input(overrides: Partial<FetchInput> = {}): FetchInput {
  return {
    kind: 'system',
    slug: 'alpha',
    projectRoot: 'unused-project',
    sessionId: 'sid-local',
    ...overrides
  };
}

function manifest(id: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    schemaVersion: 'od-design-system-project/v1',
    id,
    name: 'Alpha',
    category: 'Brand',
    source: { type: 'official' },
    files: { design: 'DESIGN.md', tokens: 'tokens.css' },
    ...extra
  });
}

function makeSystem(root: string, id = 'alpha', extra: Record<string, unknown> = {}): string {
  const dir = join(root, id);
  mkdirSync(dir, { recursive: true });
  writeFile(join(dir, 'manifest.json'), manifest(id, extra));
  writeFile(join(dir, 'DESIGN.md'), '# Alpha\n\n> Alpha summary.\n\n## Theme\n');
  writeFile(join(dir, 'tokens.css'), ':root { --bg: #fff; --fg: #111; }\n');
  return dir;
}

function okResult(result: FetchResult): Extract<FetchResult, { ok: true }> {
  if (!result.ok) throw new Error(`expected success, got ${result.code}: ${result.message}`);
  return result;
}

function failureOf(result: FetchResult): Extract<FetchResult, { ok: false }> {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected failure');
  return result;
}

describe('Scenario: behavior — local package discovery', () => {
  it('when no directory is supplied, should return null for both kinds', () => {
    // given: inputs with no dir for a system and a template
    // when: findLocalPackage runs
    // then: both return null
    expect(findLocalPackage(input({ dir: undefined }))).toBeNull();
    expect(findLocalPackage(input({ kind: 'template', slug: 'beta', dir: undefined }))).toBeNull();
  });

  it('when a system package sits in the catalog or slug folder, should pick the first matching marker', () => {
    // given: roots with a catalog package, a slug fallback package and a wrong-marker package
    // when: findLocalPackage runs for system
    // then: catalog wins first, slug fallback works and a missing manifest returns null
    const catalogRoot = workspace('catalog');
    const catalog = join(catalogRoot, 'design-systems', 'alpha');
    writeFile(join(catalog, 'manifest.json'), '{}');
    writeFile(join(catalogRoot, 'alpha', 'manifest.json'), '{}');
    expect(findLocalPackage(input({ dir: catalogRoot }))).toBe(catalog);
    const fallbackRoot = workspace('fallback');
    const fallback = join(fallbackRoot, 'alpha');
    writeFile(join(fallback, 'manifest.json'), '{}');
    expect(findLocalPackage(input({ dir: fallbackRoot }))).toBe(fallback);
    const wrongRoot = workspace('wrong-marker');
    writeFile(join(wrongRoot, 'design-systems', 'alpha', 'SKILL.md'), '# Alpha\n');
    expect(findLocalPackage(input({ dir: wrongRoot }))).toBeNull();
  });

  it('when a template package sits in the catalog or slug folder, should pick the first SKILL.md match', () => {
    // given: roots with a catalog template, a slug fallback template and a wrong-marker template
    // when: findLocalPackage runs for template
    // then: catalog wins first, slug fallback works and a missing SKILL.md returns null
    const catalogRoot = workspace('tpl-catalog');
    const catalog = join(catalogRoot, 'design-templates', 'beta');
    writeFile(join(catalog, 'SKILL.md'), '# Beta\n');
    writeFile(join(catalogRoot, 'beta', 'SKILL.md'), '# Beta\n');
    expect(findLocalPackage(input({ kind: 'template', slug: 'beta', dir: catalogRoot }))).toBe(
      catalog
    );
    const fallbackRoot = workspace('tpl-fallback');
    const fallback = join(fallbackRoot, 'beta');
    writeFile(join(fallback, 'SKILL.md'), '# Beta\n');
    expect(findLocalPackage(input({ kind: 'template', slug: 'beta', dir: fallbackRoot }))).toBe(
      fallback
    );
    const wrongRoot = workspace('tpl-wrong');
    writeFile(join(wrongRoot, 'design-templates', 'beta', 'manifest.json'), '{}');
    expect(findLocalPackage(input({ kind: 'template', slug: 'beta', dir: wrongRoot }))).toBeNull();
  });

  it('when license candidates vary, should return the first regular license file or null', () => {
    // given: directories holding LICENSE, LICENSE.md, a LICENSE directory plus NOTICE, and none
    // when: findLicense runs on each
    // then: the first regular candidate name is returned or null
    const empty = workspace('license-none');
    expect(findLicense(empty)).toBeNull();
    const first = workspace('license-first');
    writeFile(join(first, 'LICENSE'), 'MIT\n');
    writeFile(join(first, 'NOTICE'), 'notice\n');
    expect(findLicense(first)).toBe('LICENSE');
    const second = workspace('license-second');
    writeFile(join(second, 'LICENSE.md'), 'MIT\n');
    expect(findLicense(second)).toBe('LICENSE.md');
    const third = workspace('license-third');
    mkdirSync(join(third, 'LICENSE'), { recursive: true });
    writeFile(join(third, 'NOTICE'), 'notice\n');
    expect(findLicense(third)).toBe('NOTICE');
  });
});

describe('Scenario: integration — local templates on disk', () => {
  it('when a local template has SKILL.md and references, should return sorted files and provenance', () => {
    // given: a template with SKILL.md, two references, an ignored nested directory, assets and a license
    // when: fetchLocalTemplate runs without assets
    // then: files are sorted, assets are excluded and title, summary, license and digest are reported
    const dir = join(workspace('template'), 'beta');
    writeFile(join(dir, 'SKILL.md'), '# Beta\n\n> A calm reference.\n\n## Theme\n');
    writeFile(join(dir, 'references', 'b.md'), '# B\n');
    writeFile(join(dir, 'references', 'a.md'), '# A\n');
    mkdirSync(join(dir, 'references', 'nested'), { recursive: true });
    writeFile(join(dir, 'assets', 'logo.txt'), 'logo\n');
    writeFile(join(dir, 'LICENSE'), 'MIT\n');
    const result = okResult(
      fetchLocalTemplate(input({ kind: 'template', slug: 'beta', dir }), dir)
    );
    expect(result).toMatchObject({
      ok: true,
      kind: 'template',
      slug: 'beta',
      source: 'local',
      files: ['SKILL.md', 'references/a.md', 'references/b.md'],
      name: 'Beta',
      category: 'Template',
      description: 'A calm reference.'
    });
    expect(result.provenance.source).toBe('local');
    expect(result.provenance.path).toBe(result.packageDir);
    expect(result.provenance.path).not.toContain('\\');
    expect(result.provenance.license).toBe('LICENSE');
    expect(result.provenance.manifestSource).toEqual({});
    expect(result.provenance.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('when assets are requested, should include the assets subtree', () => {
    // given: a template with a references file and an assets file
    // when: fetchLocalTemplate runs with withAssets true
    // then: both subtree files appear after SKILL.md
    const dir = join(workspace('template-assets'), 'beta');
    writeFile(join(dir, 'SKILL.md'), '# Beta\n');
    writeFile(join(dir, 'references', 'a.md'), '# A\n');
    writeFile(join(dir, 'assets', 'logo.txt'), 'logo\n');
    const result = okResult(
      fetchLocalTemplate(input({ kind: 'template', slug: 'beta', dir, withAssets: true }), dir)
    );
    expect(result.files).toEqual(['SKILL.md', 'references/a.md', 'assets/logo.txt']);
  });

  it('when SKILL.md is empty and references are absent, should fall back to the slug and an empty summary', () => {
    // given: a template whose SKILL.md is empty and which has no references directory
    // when: fetchLocalTemplate runs
    // then: the name falls back to the slug and the description is empty
    const dir = join(workspace('template-empty'), 'gamma');
    writeFile(join(dir, 'SKILL.md'), '');
    const result = okResult(
      fetchLocalTemplate(input({ kind: 'template', slug: 'gamma', dir }), dir)
    );
    expect(result.files).toEqual(['SKILL.md']);
    expect(result.name).toBe('gamma');
    expect(result.description).toBe('');
    expect(result.provenance.license).toBeNull();
  });

  it('when SKILL.md is missing or is a directory, should refuse the local template', () => {
    // given: an empty directory and a directory whose SKILL.md is itself a directory
    // when: fetchLocalTemplate runs on each
    // then: both return DESIGN_FETCH_LOCAL_INVALID naming SKILL.md and its reason
    const empty = workspace('template-missing');
    const missing = failureOf(fetchLocalTemplate(input({ kind: 'template', slug: 'beta' }), empty));
    expect(missing.code).toBe('DESIGN_FETCH_LOCAL_INVALID');
    expect(missing.message).toBe('SKILL.md: the file is not present');
    expect(missing.actions).toEqual([]);
    const notFileDir = workspace('template-not-file');
    mkdirSync(join(notFileDir, 'SKILL.md'), { recursive: true });
    const notFile = failureOf(
      fetchLocalTemplate(input({ kind: 'template', slug: 'beta' }), notFileDir)
    );
    expect(notFile.code).toBe('DESIGN_FETCH_LOCAL_INVALID');
    expect(notFile.message).toBe('SKILL.md: the path is not a file');
  });

  it('when a template file exceeds the per-file cap, should refuse it', () => {
    // given: a template with a references file just over one MiB
    // when: fetchLocalTemplate runs
    // then: the refusal names the relative path and the byte cap
    const dir = join(workspace('template-per-file'), 'beta');
    writeFile(join(dir, 'SKILL.md'), '# Beta\n');
    writeFile(join(dir, 'references', 'big.md'), 'x'.repeat(1024 * 1024 + 1));
    const result = failureOf(
      fetchLocalTemplate(input({ kind: 'template', slug: 'beta', dir }), dir)
    );
    expect(result.code).toBe('DESIGN_FETCH_LOCAL_INVALID');
    expect(result.message).toContain('references/big.md: the file is over the 1048576 byte cap');
  });

  it('when template parts exceed the total cap, should refuse as too large', () => {
    // given: four references each 800 KiB under the per-file cap
    // when: fetchLocalTemplate runs
    // then: the too-large refusal names the 3 MiB cap
    const dir = join(workspace('template-total'), 'beta');
    writeFile(join(dir, 'SKILL.md'), '# Beta\n');
    for (const name of ['a.md', 'b.md', 'c.md', 'd.md']) {
      writeFile(join(dir, 'references', name), 'y'.repeat(800 * 1024));
    }
    const result = failureOf(
      fetchLocalTemplate(input({ kind: 'template', slug: 'beta', dir }), dir)
    );
    expect(result.code).toBe(REMOTE_CODES.tooLarge);
    expect(result.message).toContain('the local template is over the 3 MiB cap');
  });

  it('when template parts omit SKILL.md, should refuse as a template-invalid failure', () => {
    // given: templateSuccess called with only a references part
    // when: templateSuccess runs
    // then: it returns the template-invalid envelope with no actions
    const result = templateSuccess(
      input({ kind: 'template', slug: 'beta' }),
      'local',
      workspace('template-invalid'),
      [{ relative: 'references/a.md', text: '# A\n', bytes: 4 }]
    );
    expect(result).toEqual({
      ok: false,
      code: DESIGN_FETCH_TEMPLATE_INVALID,
      message: 'the template has no SKILL.md',
      actions: []
    });
  });
});

describe('Scenario: behavior — local system inspection pass-through', () => {
  it('when a local system package is valid, should return its inspection provenance and files', async () => {
    // given: a valid system package with a description and a LICENSE file
    // when: fetchLocalSystem runs
    // then: the envelope reports the system fields, canonical files and provenance
    const dir = makeSystem(workspace('system-ok'), 'alpha', { description: 'Alpha system' });
    writeFile(join(dir, 'LICENSE'), 'MIT\n');
    const result = okResult(await fetchLocalSystem(input({ kind: 'system', slug: 'alpha' }), dir));
    expect(result).toMatchObject({
      ok: true,
      kind: 'system',
      slug: 'alpha',
      source: 'local',
      files: ['manifest.json', 'DESIGN.md', 'tokens.css'],
      name: 'Alpha',
      category: 'Brand',
      description: 'Alpha system'
    });
    expect(result.packageDir).toBe(result.provenance.path);
    expect(result.packageDir).not.toContain('\\');
    expect(result.provenance).toMatchObject({
      source: 'local',
      license: 'LICENSE',
      manifestSource: { type: 'official' }
    });
    expect(result.provenance.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('when a local system package has no description, should return an empty description', async () => {
    // given: a valid system package without a description or license
    // when: fetchLocalSystem runs
    // then: the description is empty and the license is null
    const dir = makeSystem(workspace('system-nodesc'), 'beta');
    const result = okResult(await fetchLocalSystem(input({ kind: 'system', slug: 'beta' }), dir));
    expect(result.description).toBe('');
    expect(result.provenance.license).toBeNull();
  });

  it('when the local system package is invalid or absent, should pass through the inspection failure', async () => {
    // given: a directory with an invalid manifest and a nonexistent directory
    // when: fetchLocalSystem runs on each
    // then: each returns the inspector failure with its code, message and actions
    const root = workspace('system-bad');
    const broken = join(root, 'broken');
    mkdirSync(broken, { recursive: true });
    writeFile(join(broken, 'manifest.json'), '{}');
    const invalid = failureOf(
      await fetchLocalSystem(input({ kind: 'system', slug: 'broken' }), broken)
    );
    expect(invalid.code).toBe('DESIGN_SYSTEM_MANIFEST_INVALID');
    expect(invalid.message).toContain('manifest.json is invalid');
    expect(invalid.actions.length).toBeGreaterThan(0);
    const missing = failureOf(
      await fetchLocalSystem(input({ kind: 'system', slug: 'alpha' }), join(root, 'missing'))
    );
    expect(missing.code).toBe('DESIGN_SYSTEM_FILE_MISSING');
    expect(missing.message).toContain('package directory could not be read');
  });
});
