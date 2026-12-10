// tests/unit/design/open-design-inspect.test.ts
//
// The OpenDesign package inspector: a synthesized package is read into tokens
// and sections; a broken manifest, a missing file and a path escape are named
// refusals, and nothing is written.
//
// Dimensions covered:
//   - behavior:    the valid package and the refusal matrix
//   - integration: real package directories on disk, including a symlink escape
//   - a11y:        every refusal is a stable DESIGN_SYSTEM_* code with a sentence
//   - render:      omitted — the inspector returns a value; the CLI renders it
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import {
  OPEN_DESIGN_INSPECT_CODES,
  inspectOpenDesignPackage
} from '../../../src/services/design/open-design/inspect.js';

declareDimensions(
  'tests/unit/design/open-design-inspect.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'the inspector returns a value; the CLI renders the envelope' }]
);

const FIXTURE = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'fixtures',
  'design',
  'open-design',
  'minimal'
);

const roots: string[] = [];
afterEach(() => {
  while (roots.length) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function workspace(): string {
  const created = mkdtempSync(join(tmpdir(), 'peaks-open-design-'));
  roots.push(created);
  return created;
}

/** A copy of the fixture whose folder name is `folderName`. */
function copyFixture(folderName: string): string {
  const destination = join(workspace(), folderName);
  cpSync(FIXTURE, destination, { recursive: true });
  return destination;
}

describe('Scenario: behavior — a valid package', () => {
  it('when a synthesized package is inspected, should report its tokens and sections', async () => {
    // given: a package with a manifest, DESIGN.md and tokens.css
    // when: the package is inspected
    // then: the id, the accent token and the H2 sections are returned
    const result = await inspectOpenDesignPackage({ packageDir: FIXTURE });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.inspection.id).toBe('minimal');
      expect(result.inspection.tokens['--accent']).toBe('#2f6feb');
      expect(result.inspection.sections).toContain('Visual Theme & Atmosphere');
      expect(result.inspection.missingRequiredTokens).toEqual([]);
      expect(result.inspection.files['tokens']).toBe('tokens.css');
      expect(result.inspection.provenance.license).toBeNull();
    }
  });

  it('when a folder name disagrees with the manifest id, should refuse it', async () => {
    // given: the fixture copied into a folder named other
    // when: the package is inspected
    // then: the manifest refusal names both names
    const packageDir = copyFixture('other');
    const result = await inspectOpenDesignPackage({ packageDir });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe(OPEN_DESIGN_INSPECT_CODES.manifestInvalid);
      expect(result.message).toContain('minimal');
    }
  });
});

describe('Scenario: integration — files on disk', () => {
  it('when tokens.css is missing, should refuse with the missing-file code', async () => {
    // given: a valid folder with tokens.css removed
    // when: the package is inspected
    // then: the missing file is named
    const packageDir = copyFixture('minimal');
    rmSync(join(packageDir, 'tokens.css'));
    const result = await inspectOpenDesignPackage({ packageDir });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe(OPEN_DESIGN_INSPECT_CODES.fileMissing);
      expect(result.message).toContain('tokens.css');
    }
  });

  it('when the manifest declares a path outside the package, should refuse it', async () => {
    // given: a manifest whose usage points at a traversal
    // when: the package is inspected
    // then: the manifest refusal names usage
    const packageDir = join(workspace(), 'escaping');
    mkdirSync(packageDir, { recursive: true });
    writeFileSync(
      join(packageDir, 'manifest.json'),
      JSON.stringify({
        schemaVersion: 'od-design-system-project/v1',
        id: 'escaping',
        name: 'Escaping',
        category: 'Test',
        source: {},
        files: { design: 'DESIGN.md', tokens: 'tokens.css' },
        usage: '../outside.md'
      })
    );
    writeFileSync(join(packageDir, 'DESIGN.md'), '# Escaping\n');
    writeFileSync(join(packageDir, 'tokens.css'), ':root { --bg: #fff; }\n');
    const result = await inspectOpenDesignPackage({ packageDir });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe(OPEN_DESIGN_INSPECT_CODES.manifestInvalid);
      expect(result.message).toContain('usage');
    }
  });

  it.skipIf(process.platform === 'win32')(
    'when tokens.css is a symlink outside the package, should refuse it',
    async () => {
      // given: a package whose tokens.css links to a file outside it
      // when: the package is inspected
      // then: the symlink is refused as an escape
      const packageDir = copyFixture('minimal');
      const outside = join(workspace(), 'outside.css');
      writeFileSync(outside, ':root { --bg: #fff; }');
      rmSync(join(packageDir, 'tokens.css'));
      symlinkSync(outside, join(packageDir, 'tokens.css'));
      const result = await inspectOpenDesignPackage({ packageDir });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe(OPEN_DESIGN_INSPECT_CODES.pathUnsafe);
        expect(result.message).toContain('tokens.css');
      }
    }
  );

  it('when manifest.json is over the file cap, should refuse it unread', async () => {
    // given: a manifest of 1 MiB plus one byte
    // when: the package is inspected
    // then: it is refused as too large
    const packageDir = join(workspace(), 'huge');
    mkdirSync(packageDir, { recursive: true });
    writeFileSync(join(packageDir, 'manifest.json'), 'a'.repeat(1024 * 1024 + 1));
    const result = await inspectOpenDesignPackage({ packageDir });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(OPEN_DESIGN_INSPECT_CODES.tooLarge);
  });
});

describe('Scenario: a11y — the refusal is actionable', () => {
  it('when a package directory does not exist, should refuse without throwing', async () => {
    // given: a path that names no directory
    // when: the package is inspected
    // then: the refusal is a value with a stable code
    const result = await inspectOpenDesignPackage({
      packageDir: join(workspace(), 'missing-package')
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe(OPEN_DESIGN_INSPECT_CODES.fileMissing);
      expect(result.message.length).toBeGreaterThan(0);
    }
  });
});
