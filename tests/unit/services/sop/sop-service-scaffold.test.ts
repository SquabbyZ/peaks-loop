// tests/unit/services/sop/sop-service-scaffold.test.ts
//
// Behaviour, integration, render and a11y coverage for the SOP scaffold:
// reserved id checks, id pattern validation, project vs global layer path
// selection, dry-run vs apply, existing-manifest refusal and scaffolded
// manifest/SKILL content.
//
// Dimensions covered: behavior, integration, render, a11y.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { initSop, reservedIdReason } from '../../../../src/services/sop/sop-service-scaffold.js';

declareDimensions('tests/unit/services/sop/sop-service-scaffold.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

let tempRoot = '';
let projectRoot = '';
let peaksHome = '';
let originalPeaksHome: string | undefined;

beforeEach(() => {
  tempRoot = mkdtempSync(join(tmpdir(), 'peaks-sop-scaffold-'));
  projectRoot = join(tempRoot, 'project');
  peaksHome = join(tempRoot, 'home');
  mkdirSync(projectRoot, { recursive: true });
  mkdirSync(peaksHome, { recursive: true });
  originalPeaksHome = process.env['PEAKS_HOME'];
  process.env['PEAKS_HOME'] = peaksHome;
});

afterEach(() => {
  if (originalPeaksHome === undefined) delete process.env['PEAKS_HOME'];
  else process.env['PEAKS_HOME'] = originalPeaksHome;
  try {
    rmSync(tempRoot, { recursive: true, force: true });
  } catch {
    // Windows open-handle race; the temp dir is reapable either way.
  }
});

describe('behavior — reserved id checks and validation', () => {
  it('when an id uses the reserved peaks namespace, should return a collision reason', () => {
    // given: reserved ids and normal lowercase ids
    // when: reservedIdReason checks each id
    // then: peaks and peaks-* collide while ordinary ids return null
    expect(reservedIdReason('peaks')).toContain('reserved');
    expect(reservedIdReason('peaks-x')).toContain('reserved built-in peaks-* namespace');
    expect(reservedIdReason('my-sop')).toBeNull();
    expect(reservedIdReason('my-peaks')).toBeNull();
    expect(reservedIdReason('peaksish')).toBeNull();
  });

  it('when the id fails the pattern, should reject with the grammar message', async () => {
    // given: malformed ids with dots, slashes, traversal, uppercase and empty strings
    // when: initSop is called for each id
    // then: each rejects with the invalid-id message naming the id
    for (const id of ['a.b', 'a/b', '../escape', 'Bad-Id', '']) {
      await expect(initSop({ id, projectRoot })).rejects.toThrow(
        `Invalid SOP id: ${id} (expected lowercase letters, digits, and dashes, starting alphanumeric)`
      );
    }
  });

  it('when the id is reserved, should reject with the reserved-collision message', async () => {
    // given: reserved ids peaks and peaks-x
    // when: initSop is called for each
    // then: each rejects with the reserved namespace error
    for (const id of ['peaks', 'peaks-x']) {
      await expect(initSop({ id, projectRoot })).rejects.toThrow(
        `SOP id "${id}" collides with the reserved built-in peaks-* namespace`
      );
    }
  });
});

describe('integration — project and global layers', () => {
  it('when apply is omitted in project scope, should return a dry-run result and write nothing', async () => {
    // given: a valid id in a project root with apply omitted
    // when: initSop builds the scaffold
    // then: the manifest and skill paths point at the project layer and no files are written
    const result = await initSop({ id: 'demo-sop', projectRoot });

    expect(result.applied).toBe(false);
    expect(result.id).toBe('demo-sop');
    expect(result.dir).toBe(join(projectRoot, '.peaks', 'sops', 'demo-sop'));
    expect(result.manifestPath).toBe(join(projectRoot, '.peaks', 'sops', 'demo-sop', 'sop.json'));
    expect(result.skillPath).toBe(join(projectRoot, '.peaks', 'sops', 'demo-sop', 'SKILL.md'));
    expect(result.manifest.name).toBe('demo-sop');
    expect(result.manifest.phases).toEqual(['draft', 'review', 'done']);
    expect(existsSync(result.manifestPath)).toBe(false);
    expect(existsSync(result.skillPath)).toBe(false);
  });

  it('when apply is true with a custom name, should write manifest and skill files', async () => {
    // given: a valid id, custom name and apply true in project scope
    // when: initSop runs
    // then: both files exist with the returned manifest and skill content
    const result = await initSop({
      id: 'my-sop',
      name: 'My SOP',
      projectRoot,
      apply: true
    });

    expect(result.applied).toBe(true);
    expect(result.manifest.name).toBe('My SOP');
    expect(existsSync(result.manifestPath)).toBe(true);
    expect(existsSync(result.skillPath)).toBe(true);
    const onDisk = JSON.parse(readFileSync(result.manifestPath, 'utf8')) as Record<string, unknown>;
    expect(onDisk).toEqual(result.manifest);
    expect(readFileSync(result.skillPath, 'utf8')).toBe(result.skillContent);
  });

  it('when apply is explicitly false, should return the result without writing files', async () => {
    // given: a valid id with apply false in project scope
    // when: initSop runs
    // then: applied is false and no manifest is written
    const result = await initSop({ id: 'dry-sop', projectRoot, apply: false });

    expect(result.applied).toBe(false);
    expect(existsSync(result.manifestPath)).toBe(false);
  });

  it('when the manifest already exists, should reject with the existing-path message', async () => {
    // given: a project-layer manifest that already exists for the id
    // when: initSop runs for that id
    // then: it rejects naming the existing manifest path
    const manifestPath = join(projectRoot, '.peaks', 'sops', 'demo-sop', 'sop.json');
    mkdirSync(join(projectRoot, '.peaks', 'sops', 'demo-sop'), { recursive: true });
    writeFileSync(manifestPath, '{}', 'utf8');

    await expect(initSop({ id: 'demo-sop', projectRoot, apply: true })).rejects.toThrow(
      `A SOP with id "demo-sop" already exists at ${manifestPath}. Remove it before re-running peaks sop init.`
    );
  });

  it('when no projectRoot is given, should scaffold into the global PEAKS_HOME layer', async () => {
    // given: PEAKS_HOME pointed at a temp dir and no project root
    // when: initSop applies a valid id
    // then: paths resolve under the global sops directory and both files are written
    const result = await initSop({ id: 'global-sop', apply: true });

    expect(result.dir).toBe(join(peaksHome, 'sops', 'global-sop'));
    expect(result.manifestPath).toBe(join(peaksHome, 'sops', 'global-sop', 'sop.json'));
    expect(result.skillPath).toBe(join(peaksHome, 'sops', 'global-sop', 'SKILL.md'));
    expect(result.applied).toBe(true);
    expect(existsSync(result.manifestPath)).toBe(true);
    expect(existsSync(result.skillPath)).toBe(true);
  });

  it('when no projectRoot is given and apply is omitted, should return global-layer paths without writing', async () => {
    // given: PEAKS_HOME pointed at a temp dir and no project root
    // when: initSop is called without apply
    // then: global paths are returned and nothing is written
    const result = await initSop({ id: 'global-dry' });

    expect(result.applied).toBe(false);
    expect(result.dir).toBe(join(peaksHome, 'sops', 'global-dry'));
    expect(existsSync(result.manifestPath)).toBe(false);
  });
});

describe('render — scaffolded manifest and skill content', () => {
  it('when a SOP is scaffolded, should render the default manifest shape and skill document', async () => {
    // given: a named SOP in project scope with apply omitted
    // when: initSop builds the scaffold
    // then: the manifest describes the default phases and example gate, and the skill lists every phase
    const result = await initSop({ id: 'render-sop', name: 'Render SOP', projectRoot });

    expect(result.manifest).toEqual({
      id: 'render-sop',
      name: 'Render SOP',
      description: '',
      phases: ['draft', 'review', 'done'],
      gates: [
        {
          id: 'example-gate',
          phase: 'review',
          check: { type: 'file-exists', path: 'README.md' }
        }
      ]
    });
    expect(result.skillContent).toContain('name: render-sop');
    expect(result.skillContent).toContain(
      'description: User-authored Peaks SOP "Render SOP". Phases: draft → review → done.'
    );
    expect(result.skillContent).toContain('# Render SOP');
    expect(result.skillContent).toContain('## Phases');
    expect(result.skillContent).toContain('- draft\n- review\n- done');
    expect(result.skillContent).toContain('`peaks sop lint` to validate it.');
  });

  it('when the manifest is written, should serialize it with two-space indentation and a trailing newline', async () => {
    // given: a project-layer SOP applied to disk
    // when: the manifest file is read back
    // then: the JSON is pretty-printed with a trailing newline
    const result = await initSop({ id: 'pretty-sop', projectRoot, apply: true });

    const raw = readFileSync(result.manifestPath, 'utf8');
    expect(raw.endsWith('\n')).toBe(true);
    expect(raw).toBe(`${JSON.stringify(result.manifest, null, 2)}\n`);
  });
});

describe('a11y — user-facing error wording', () => {
  it('when a reserved id is rejected, should explain the namespace collision in everyday words', async () => {
    // given: the reserved id peaks-demo
    // when: initSop rejects it
    // then: the error states the reserved namespace and the offending id
    await expect(initSop({ id: 'peaks-demo', projectRoot })).rejects.toThrow(
      'SOP id "peaks-demo" collides with the reserved built-in peaks-* namespace'
    );
  });

  it('when the manifest already exists, should tell the caller how to re-run', async () => {
    // given: an existing project-layer manifest
    // when: initSop rejects the duplicate init
    // then: the message names the path and the remediation sentence
    const manifestPath = join(projectRoot, '.peaks', 'sops', 'dupe-sop', 'sop.json');
    mkdirSync(join(projectRoot, '.peaks', 'sops', 'dupe-sop'), { recursive: true });
    writeFileSync(manifestPath, '{}', 'utf8');

    await expect(initSop({ id: 'dupe-sop', projectRoot })).rejects.toThrow(
      'Remove it before re-running peaks sop init.'
    );
  });
});
