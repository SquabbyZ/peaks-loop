// tests/unit/services/design/open-design/inspect.test.ts
//
// The read-only OpenDesign package inspector: optional manifest files,
// preview directories and source references, license discovery, bounded reads
// and every named refusal family.
//
// Dimensions:
//   - behavior:    validation branches and refusals
//   - integration: real package directories and bounded filesystem reads
//   - render:      the inspection envelope shape and file record
//   - a11y:        every refusal is a stable code with an actionable message

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../../_setup/4dim-template.js';
import {
  OPEN_DESIGN_INSPECT_CODES,
  inspectOpenDesignPackage,
  type OpenDesignInspectFailure
} from '../../../../../src/services/design/open-design/inspect.js';

declareDimensions('tests/unit/services/design/open-design/inspect.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];
afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function workspace(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-open-design-inspect-'));
  roots.push(root);
  return root;
}

function baseManifest(
  id: string,
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    schemaVersion: 'od-design-system-project/v1',
    id,
    name: 'Demo',
    category: 'Brand',
    source: {},
    files: { design: 'DESIGN.md', tokens: 'tokens.css' },
    ...overrides
  };
}

function makePackage(
  id = 'demo',
  overrides: Record<string, unknown> = {}
): { root: string; dir: string } {
  const root = workspace();
  const dir = join(root, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(baseManifest(id, overrides)), 'utf8');
  writeFileSync(join(dir, 'DESIGN.md'), '# Demo\n\n> A summary.\n\n## Alpha\n\n## Beta\n', 'utf8');
  writeFileSync(
    join(dir, 'tokens.css'),
    ':root { --bg: #fff; --accent: var(--missing); --x: calc(1px + 2px); }\n',
    'utf8'
  );
  return { root, dir };
}

async function failureOf(dir: string): Promise<OpenDesignInspectFailure> {
  const result = await inspectOpenDesignPackage({ packageDir: dir });
  expect(result.ok).toBe(false);
  return result.ok ? { ok: false, code: '', message: '', actions: [] } : result;
}

function writeEmptyFile(dir: string, relative: string): void {
  const path = join(dir, relative);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, '{}\n', 'utf8');
}

describe('(render) a valid package inspection', () => {
  it('when a minimal package is inspected, should report tokens, sections and provenance', async () => {
    // given: a package with a manifest, DESIGN.md and tokens.css and no description
    // when: the package is inspected
    // then: the envelope carries parsed values, a normalized path and a digest
    const { dir } = makePackage();
    const result = await inspectOpenDesignPackage({ packageDir: dir });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.inspection).toMatchObject({
      schemaVersion: 1,
      id: 'demo',
      name: 'Demo',
      category: 'Brand',
      description: null,
      tokens: { '--accent': 'var(--missing)' },
      sections: ['Alpha', 'Beta']
    });
    expect(result.inspection.unresolvedExpressions).toEqual(
      expect.arrayContaining(['--accent', '--x'])
    );
    expect(result.inspection.missingRequiredTokens).toContain('--surface');
    expect(result.inspection.missingRequiredTokens).not.toContain('--bg');
    expect(result.inspection.files).toEqual({ design: 'DESIGN.md', tokens: 'tokens.css' });
    expect(result.inspection.provenance.path).not.toContain('\\');
    expect(result.inspection.provenance.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(result.inspection.provenance.license).toBeNull();
  });

  it('when every optional file is declared, should verify and report each one', async () => {
    // given: a package declaring designTokens, tailwind, components, usage, manifest, preview and sources
    // when: the package is inspected
    // then: the files record keeps the optional entries and every declared path passes
    const { dir } = makePackage('full', {
      description: 'Full fixture',
      files: {
        design: 'DESIGN.md',
        tokens: 'tokens.css',
        designTokens: 'tokens.json',
        tailwind: 'tailwind.config.js',
        components: 'components/index.json'
      },
      usage: 'USAGE.md',
      componentsManifest: 'manifest.components.json',
      preview: {
        dir: 'preview',
        pages: [
          { path: 'preview/home.html', role: 'landing', title: 'Home' },
          { path: 'preview/about.html' }
        ]
      },
      sourceFiles: { main: 'src/main.ts' }
    });
    mkdirSync(join(dir, 'preview'), { recursive: true });
    writeEmptyFile(dir, 'USAGE.md');
    writeEmptyFile(dir, 'tokens.json');
    writeEmptyFile(dir, 'tailwind.config.js');
    writeEmptyFile(dir, 'components/index.json');
    writeEmptyFile(dir, 'manifest.components.json');
    writeEmptyFile(dir, 'preview/home.html');
    writeEmptyFile(dir, 'preview/about.html');
    writeEmptyFile(dir, 'src/main.ts');
    writeEmptyFile(dir, 'LICENSE.md');
    const result = await inspectOpenDesignPackage({ packageDir: dir });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.inspection.description).toBe('Full fixture');
    expect(result.inspection.files).toEqual({
      design: 'DESIGN.md',
      tokens: 'tokens.css',
      designTokens: 'tokens.json',
      tailwind: 'tailwind.config.js',
      components: 'components/index.json'
    });
    expect(result.inspection.provenance.license).toBe('LICENSE.md');
  });

  it('when license candidates vary, should return the first regular license file', async () => {
    // given: packages with LICENSE, LICENSE.md, a LICENSE directory plus NOTICE, and none
    // when: each is inspected
    // then: each report names the first regular candidate or null
    const expected = ['LICENSE', 'LICENSE.md', 'NOTICE', null];
    for (let index = 0; index < expected.length; index += 1) {
      const { dir } = makePackage(`license-${String(index)}`);
      if (index === 0) writeEmptyFile(dir, 'LICENSE');
      if (index === 1) writeEmptyFile(dir, 'LICENSE.md');
      if (index === 2) {
        mkdirSync(join(dir, 'LICENSE'));
        writeEmptyFile(dir, 'NOTICE');
      }
      const result = await inspectOpenDesignPackage({ packageDir: dir });
      expect(result.ok, expected[index] ?? 'none').toBe(true);
      if (result.ok) expect(result.inspection.provenance.license).toBe(expected[index]);
    }
  });
});

describe('(behavior) package and manifest refusals', () => {
  it('when the package path is a file or absent, should refuse without throwing', async () => {
    // given: a regular file path and a nonexistent path
    // when: each is inspected
    // then: both are file-missing failures naming the path problem
    const root = workspace();
    const file = join(root, 'not-a-dir');
    writeFileSync(file, 'x', 'utf8');
    const notDir = await failureOf(file);
    expect(notDir.code).toBe(OPEN_DESIGN_INSPECT_CODES.fileMissing);
    expect(notDir.message).toBe('the package path is not a directory');
    const missing = await failureOf(join(root, 'missing'));
    expect(missing.code).toBe(OPEN_DESIGN_INSPECT_CODES.fileMissing);
    expect(missing.message).toContain('the package directory could not be read');
  });

  it('when manifest.json is missing or is a directory, should refuse the bounded read', async () => {
    // given: a package directory with no manifest, and one whose manifest is a directory
    // when: each is inspected
    // then: both name manifest.json as unreadable
    const empty = join(workspace(), 'empty');
    mkdirSync(empty, { recursive: true });
    const missing = await failureOf(empty);
    expect(missing.code).toBe(OPEN_DESIGN_INSPECT_CODES.fileMissing);
    expect(missing.message).toBe('manifest.json could not be read');
    const directory = join(workspace(), 'manifest-dir');
    mkdirSync(join(directory, 'manifest.json'), { recursive: true });
    const notFile = await failureOf(directory);
    expect(notFile.code).toBe(OPEN_DESIGN_INSPECT_CODES.fileMissing);
    expect(notFile.message).toBe('manifest.json is not a file');
  });

  it('when manifest JSON is invalid, should report the parse errors and the action line', async () => {
    // given: a manifest that is not JSON and one with an invalid id
    // when: each is inspected
    // then: both carry manifestInvalid with actionable text
    const root = workspace();
    const badJson = join(root, 'bad-json');
    mkdirSync(badJson, { recursive: true });
    writeFileSync(join(badJson, 'manifest.json'), '{broken', 'utf8');
    const first = await failureOf(badJson);
    expect(first.code).toBe(OPEN_DESIGN_INSPECT_CODES.manifestInvalid);
    expect(first.message).toContain('manifest.json is not valid JSON');
    expect(first.actions).toHaveLength(1);

    const { dir } = makePackage('valid-folder', { id: 'Bad_ID' });
    const second = await failureOf(dir);
    expect(second.code).toBe(OPEN_DESIGN_INSPECT_CODES.manifestInvalid);
    expect(second.message).toContain('id must be a slug');
    expect(second.actions).toEqual([
      'Fix the manifest fields named in the message; inspect writes nothing.'
    ]);
  });

  it('when the folder name differs from the manifest id, should refuse and name both', async () => {
    // given: a package whose folder is demo but whose manifest id is other
    // when: it is inspected
    // then: the refusal names the folder and manifest id
    const { dir } = makePackage('demo', { id: 'other' });
    const failure = await failureOf(dir);
    expect(failure.code).toBe(OPEN_DESIGN_INSPECT_CODES.manifestInvalid);
    expect(failure.message).toBe('the folder name demo does not match the manifest id other');
  });

  it('when manifest.json exceeds the size cap, should refuse it unread', async () => {
    // given: a manifest of 1 MiB plus one byte
    // when: it is inspected
    // then: the too-large refusal names the cap
    const dir = join(workspace(), 'huge');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'manifest.json'), 'a'.repeat(1024 * 1024 + 1), 'utf8');
    const failure = await failureOf(dir);
    expect(failure.code).toBe(OPEN_DESIGN_INSPECT_CODES.tooLarge);
    expect(failure.message).toContain('the package file cap is 1048576.');
  });
});

describe('(integration) bounded reads and declared path checks', () => {
  it('when DESIGN.md is missing, a directory, or tokens.css is oversized, should refuse the read', async () => {
    // given: packages with missing design, directory design, missing tokens and huge tokens
    // when: each is inspected
    // then: each read refusal names the offending file
    const missingDesign = makePackage('missing-design').dir;
    rmSync(join(missingDesign, 'DESIGN.md'));
    expect((await failureOf(missingDesign)).message).toBe('DESIGN.md could not be read');

    const dirDesign = makePackage('dir-design').dir;
    rmSync(join(dirDesign, 'DESIGN.md'));
    mkdirSync(join(dirDesign, 'DESIGN.md'));
    expect((await failureOf(dirDesign)).message).toBe('DESIGN.md is not a file');

    const missingTokens = makePackage('missing-tokens').dir;
    rmSync(join(missingTokens, 'tokens.css'));
    expect((await failureOf(missingTokens)).message).toBe('tokens.css could not be read');

    const hugeTokens = makePackage('huge-tokens').dir;
    writeFileSync(join(hugeTokens, 'tokens.css'), 'a'.repeat(1024 * 1024 + 1), 'utf8');
    const huge = await failureOf(hugeTokens);
    expect(huge.code).toBe(OPEN_DESIGN_INSPECT_CODES.tooLarge);
    expect(huge.message).toContain('tokens.css is 1048577 bytes');
  });

  it('when a declared optional file is missing or not a file, should name it', async () => {
    // given: a missing usage file and a tailwind path that is a directory
    // when: each package is inspected
    // then: checkDeclaredPath reports missing or not-a-file with the relative path
    const missing = makePackage('decl-missing', { usage: 'USAGE.md' }).dir;
    const missingFailure = await failureOf(missing);
    expect(missingFailure.code).toBe(OPEN_DESIGN_INSPECT_CODES.fileMissing);
    expect(missingFailure.message).toBe('USAGE.md is missing or unreadable');

    const notFile = makePackage('decl-dir', {
      files: { design: 'DESIGN.md', tokens: 'tokens.css', tailwind: 'tailwind.css' }
    }).dir;
    mkdirSync(join(notFile, 'tailwind.css'));
    const dirFailure = await failureOf(notFile);
    expect(dirFailure.code).toBe(OPEN_DESIGN_INSPECT_CODES.fileMissing);
    expect(dirFailure.message).toBe('tailwind.css is not a file');
  });

  it('when a preview page or source file is missing, should refuse that declared path', async () => {
    // given: a preview page path that does not exist and a missing source file
    // when: each package is inspected
    // then: the declared relative path is named as missing
    const page = makePackage('page-missing', {
      preview: { dir: 'preview', pages: [{ path: 'preview/missing.html' }] }
    }).dir;
    mkdirSync(join(page, 'preview'));
    expect((await failureOf(page)).message).toBe('preview/missing.html is missing or unreadable');

    const source = makePackage('source-missing', {
      sourceFiles: { entry: 'src/missing.ts' }
    }).dir;
    expect((await failureOf(source)).message).toBe('src/missing.ts is missing or unreadable');
  });

  it('when the preview directory is missing, a file, or referenced pages exist, should check it', async () => {
    // given: preview declarations with a missing dir, a file at dir, and a valid directory
    // when: each package is inspected
    // then: the missing and file forms refuse, and the valid directory passes
    const missing = makePackage('preview-missing', {
      preview: { dir: 'preview', pages: [] }
    }).dir;
    const missingFailure = await failureOf(missing);
    expect(missingFailure.code).toBe(OPEN_DESIGN_INSPECT_CODES.fileMissing);
    expect(missingFailure.message).toBe('preview is missing or unreadable');

    const file = makePackage('preview-file', { preview: { dir: 'preview', pages: [] } }).dir;
    writeFileSync(join(file, 'preview'), 'not a directory', 'utf8');
    const fileFailure = await failureOf(file);
    expect(fileFailure.code).toBe(OPEN_DESIGN_INSPECT_CODES.fileMissing);
    expect(fileFailure.message).toBe('preview is not a directory');

    const ok = makePackage('preview-ok', {
      preview: { dir: 'preview', pages: [{ path: 'preview/home.html' }] }
    }).dir;
    mkdirSync(join(ok, 'preview'));
    writeEmptyFile(ok, 'preview/home.html');
    expect((await inspectOpenDesignPackage({ packageDir: ok })).ok).toBe(true);
  });
});
