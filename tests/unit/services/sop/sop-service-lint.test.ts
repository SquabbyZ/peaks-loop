// tests/unit/services/sop/sop-service-lint.test.ts
//
// Behavior, integration and render coverage for `lintSop`: layer-targeted
// manifest discovery (project vs global via PEAKS_HOME), invalid JSON, id
// identity (pattern, reserved namespace, directory match), phase validation,
// guards, stripMeta warnings and the command-gate opt-in.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { lintSop } from '../../../../src/services/sop/sop-service-lint.js';
import type { SopLintResult } from '../../../../src/services/sop/sop-service-types.js';

declareDimensions('tests/unit/services/sop/sop-service-lint.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let tempRoot: string;
let projectRoot: string;
let peaksHome: string;
let originalPeaksHome: string | undefined;

beforeEach(() => {
  tempRoot = mkdtempSync(join(tmpdir(), 'peaks-sop-lint-'));
  projectRoot = join(tempRoot, 'project');
  peaksHome = join(tempRoot, 'home');
  mkdirSync(projectRoot, { recursive: true });
  mkdirSync(peaksHome, { recursive: true });
  originalPeaksHome = process.env['PEAKS_HOME'];
  process.env['PEAKS_HOME'] = peaksHome;
});

afterEach(() => {
  if (originalPeaksHome === undefined) {
    delete process.env['PEAKS_HOME'];
  } else {
    process.env['PEAKS_HOME'] = originalPeaksHome;
  }
  rmSync(tempRoot, { recursive: true, force: true });
});

function baseManifest(
  id: string,
  phases: readonly string[] = ['draft', 'review'],
  over: Record<string, unknown> = {}
): Record<string, unknown> {
  return { id, name: `Name for ${id}`, phases, gates: [], ...over };
}

function writeManifestAt(dir: string, manifest: unknown): string {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, 'sop.json');
  writeFileSync(path, JSON.stringify(manifest), 'utf8');
  return path;
}

function writeProjectManifest(id: string, manifest: unknown): string {
  return writeManifestAt(join(projectRoot, '.peaks', 'sops', id), manifest);
}

function writeGlobalManifest(id: string, manifest: unknown): string {
  return writeManifestAt(join(peaksHome, 'sops', id), manifest);
}

function writeProjectRaw(id: string, raw: string): string {
  const dir = join(projectRoot, '.peaks', 'sops', id);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, 'sop.json');
  writeFileSync(path, raw, 'utf8');
  return path;
}

function codes(result: SopLintResult | null): string[] {
  return result?.findings.map((finding) => finding.code) ?? [];
}

describe('(integration) layer-targeted manifest discovery', () => {
  it('when a manifest is absent from the targeted layer, should return null for project and global', async () => {
    // given: neither the project layer nor the global layer has the id
    // when: lintSop targets the project layer and then the global layer
    // then: both calls return null
    expect(await lintSop({ id: 'missing-sop', projectRoot })).toBeNull();
    expect(await lintSop({ id: 'missing-sop' })).toBeNull();
  });

  it('when a manifest is not valid JSON, should return an INVALID_JSON result with zero gates', async () => {
    // given: a project manifest whose body is not JSON
    // when: lintSop reads it
    // then: the result reports only INVALID_JSON and carries no gate ids or warnings
    const manifestPath = writeProjectRaw('bad-json', '{ not json');
    const result = await lintSop({ id: 'bad-json', projectRoot });

    expect(result?.ok).toBe(false);
    expect(result?.id).toBe('bad-json');
    expect(result?.manifestPath).toBe(manifestPath);
    expect(result?.gateCount).toBe(0);
    expect(result?.gateIds).toEqual([]);
    expect(result?.warnings).toEqual([]);
    expect(result?.findings).toHaveLength(1);
    expect(result?.findings[0]?.code).toBe('INVALID_JSON');
    expect(result?.findings[0]?.severity).toBe('error');
    expect(result?.findings[0]?.message).toMatch(/^Manifest is not valid JSON: /);
  });

  it('when both layers declare the same id, should lint the exact layer the caller targets', async () => {
    // given: different project and global manifests for the same id
    // when: lintSop runs with projectRoot and without it
    // then: each result names the manifest path of its own layer
    writeProjectManifest('layer-sop', baseManifest('layer-sop', ['draft']));
    writeGlobalManifest('layer-sop', baseManifest('layer-sop', ['review']));

    const projectResult = await lintSop({ id: 'layer-sop', projectRoot });
    const globalResult = await lintSop({ id: 'layer-sop' });

    expect(projectResult?.ok).toBe(true);
    expect(projectResult?.manifestPath).toBe(
      join(projectRoot, '.peaks', 'sops', 'layer-sop', 'sop.json')
    );
    expect(globalResult?.ok).toBe(true);
    expect(globalResult?.manifestPath).toBe(join(peaksHome, 'sops', 'layer-sop', 'sop.json'));
  });

  it('when only the global layer declares an id, should not fall back when a project root is targeted', async () => {
    // given: a global manifest with no project-layer copy
    // when: lintSop targets the project layer and then the global layer
    // then: the project call returns null and the global call lints the manifest
    writeGlobalManifest('global-only', baseManifest('global-only'));

    expect(await lintSop({ id: 'global-only', projectRoot })).toBeNull();
    expect((await lintSop({ id: 'global-only' }))?.ok).toBe(true);
  });

  it('when the manifest JSON is a non-object value, should report identity and phase findings instead of throwing', async () => {
    // given: manifests whose JSON parses to null, an array and a number
    // when: lintSop lints each saved project manifest
    // then: each returns the same INVALID_ID and EMPTY_PHASES findings
    for (const raw of ['null', '[]', '42']) {
      writeProjectRaw('non-object', raw);
      const result = await lintSop({ id: 'non-object', projectRoot });
      expect(result?.ok).toBe(false);
      expect(codes(result)).toEqual(['INVALID_ID', 'EMPTY_PHASES']);
      expect(result?.findings[0]?.message).toBe(
        'Manifest id "undefined" is invalid (expected lowercase kebab)'
      );
    }
  });
});

describe('(behavior) manifest identity, phases and loose fields', () => {
  it('when the manifest id is missing, non-string or not lowercase kebab, should report only INVALID_ID', async () => {
    // given: manifests with an absent id, a numeric id and an upper-case id
    // when: lintSop runs for the directory id dir-id
    // then: each reports one INVALID_ID finding and stops identity checks
    for (const badId of [undefined, 42, 'Bad_Id']) {
      writeProjectManifest('dir-id', baseManifest('dir-id', ['draft'], { id: badId }));
      const result = await lintSop({ id: 'dir-id', projectRoot });
      expect(codes(result)).toEqual(['INVALID_ID']);
      expect(result?.findings[0]?.message).toBe(
        `Manifest id "${String(badId)}" is invalid (expected lowercase kebab)`
      );
      expect(result?.ok).toBe(false);
    }
  });

  it('when the manifest id uses the reserved namespace, should report RESERVED_ID alongside any mismatch', async () => {
    // given: reserved ids peaks-evil and peaks declared in matching and mismatched directories
    // when: lintSop runs
    // then: RESERVED_ID is reported and ID_MISMATCH follows when the directory differs
    writeProjectManifest('peaks-evil', baseManifest('peaks-evil', ['draft']));
    const matching = await lintSop({ id: 'peaks-evil', projectRoot });
    expect(codes(matching)).toEqual(['RESERVED_ID']);
    expect(matching?.findings[0]?.message).toBe(
      'SOP id "peaks-evil" collides with the reserved built-in peaks-* namespace'
    );

    writeProjectManifest('dir-id', baseManifest('dir-id', ['draft'], { id: 'peaks' }));
    const mismatch = await lintSop({ id: 'dir-id', projectRoot });
    expect(codes(mismatch)).toEqual(['RESERVED_ID', 'ID_MISMATCH']);
    expect(mismatch?.findings[1]?.message).toBe(
      'Manifest id "peaks" does not match its directory "dir-id"'
    );
  });

  it('when a valid manifest id differs from its directory, should report only ID_MISMATCH', async () => {
    // given: a manifest declaring another-id inside the dir-id directory
    // when: lintSop runs
    // then: one ID_MISMATCH finding names both ids and the result is not ok
    writeProjectManifest('dir-id', baseManifest('other-id', ['draft']));
    const result = await lintSop({ id: 'dir-id', projectRoot });

    expect(codes(result)).toEqual(['ID_MISMATCH']);
    expect(result?.findings[0]?.message).toBe(
      'Manifest id "other-id" does not match its directory "dir-id"'
    );
    expect(result?.ok).toBe(false);
  });

  it('when phases are missing, non-array or empty, should report EMPTY_PHASES', async () => {
    // given: manifests with no phases property, a string phases value and an empty array
    // when: lintSop runs on each
    // then: each reports the EMPTY_PHASES finding
    const variants: unknown[] = [
      { id: 'phases-sop', name: 'n', gates: [] },
      { ...baseManifest('phases-sop'), phases: 'draft' },
      baseManifest('phases-sop', [])
    ];
    for (const manifest of variants) {
      writeProjectManifest('phases-sop', manifest);
      const result = await lintSop({ id: 'phases-sop', projectRoot });
      expect(codes(result)).toEqual(['EMPTY_PHASES']);
      expect(result?.findings[0]?.message).toBe('Manifest must declare at least one phase');
    }
  });

  it('when phases repeat, should report DUPLICATE_PHASE once per repeated phase', async () => {
    // given: phases draft, review, draft
    // when: lintSop runs
    // then: one duplicate finding names draft
    writeProjectManifest('dup-phases', baseManifest('dup-phases', ['draft', 'review', 'draft']));
    const result = await lintSop({ id: 'dup-phases', projectRoot });

    expect(codes(result)).toEqual(['DUPLICATE_PHASE']);
    expect(result?.findings[0]?.message).toBe('Duplicate phase "draft"');
    expect(result?.ok).toBe(false);
  });

  it('when gates and guards are not arrays, should treat them as absent', async () => {
    // given: a valid identity and phases with string gates and guards fields
    // when: lintSop runs
    // then: the manifest is accepted with zero gates, guards and warnings
    writeProjectManifest(
      'loose-sop',
      baseManifest('loose-sop', ['draft'], { gates: 'not-array', guards: 'not-array' })
    );
    const result = await lintSop({ id: 'loose-sop', projectRoot });

    expect(result).toEqual({
      ok: true,
      id: 'loose-sop',
      manifestPath: join(projectRoot, '.peaks', 'sops', 'loose-sop', 'sop.json'),
      gateCount: 0,
      gateIds: [],
      findings: [],
      warnings: []
    });
  });
});

describe('(behavior) guards, stripMeta warnings and command gates', () => {
  it('when guards have invalid shapes or regexes, should report the guarding finding for each index', async () => {
    // given: null, unknown-phase, missing-bash, empty-bash, bad-regex, numeric-phase and valid guards
    // when: lintSop runs
    // then: each bad guard yields its specific finding and the valid guard yields none
    writeProjectManifest(
      'guard-sop',
      baseManifest('guard-sop', ['draft'], {
        guards: [
          null,
          { phase: 'ghost', bash: 'npm test' },
          { phase: 'draft' },
          { phase: 'draft', bash: '' },
          { phase: 'draft', bash: '(' },
          { phase: 7, bash: 'x' },
          { phase: 'draft', bash: '^npm run ' }
        ]
      })
    );
    const result = await lintSop({ id: 'guard-sop', projectRoot });

    expect(result?.findings).toEqual([
      {
        code: 'GUARD_PHASE_UNKNOWN',
        message: 'Guard #0 binds to unknown phase "undefined"',
        severity: 'error'
      },
      {
        code: 'GUARD_MISSING_PATTERN',
        message: 'Guard #0 requires a non-empty "bash" pattern',
        severity: 'error'
      },
      {
        code: 'GUARD_PHASE_UNKNOWN',
        message: 'Guard #1 binds to unknown phase "ghost"',
        severity: 'error'
      },
      {
        code: 'GUARD_MISSING_PATTERN',
        message: 'Guard #2 requires a non-empty "bash" pattern',
        severity: 'error'
      },
      {
        code: 'GUARD_MISSING_PATTERN',
        message: 'Guard #3 requires a non-empty "bash" pattern',
        severity: 'error'
      },
      {
        code: 'GUARD_INVALID_PATTERN',
        message: 'Guard #4 has an invalid bash regex "("',
        severity: 'error'
      },
      {
        code: 'GUARD_PHASE_UNKNOWN',
        message: 'Guard #5 binds to unknown phase "7"',
        severity: 'error'
      }
    ]);
    expect(result?.ok).toBe(false);
  });

  it('when a grep gate declares stripMeta: true, should emit a non-blocking warning for each such gate', async () => {
    // given: gates with stripMeta true, empty id, numeric id, false, numeric value, non-grep, null check and null gate
    // when: lintSop runs
    // then: only grep gates opting in with boolean true warn, with the id or ? label
    writeProjectManifest(
      'meta-sop',
      baseManifest('meta-sop', ['draft'], {
        gates: [
          {
            id: 'meta-one',
            phase: 'draft',
            check: { type: 'grep', file: 'a.md', pattern: 'x', stripMeta: true }
          },
          {
            id: '',
            phase: 'draft',
            check: { type: 'grep', file: 'a.md', pattern: 'x', stripMeta: true }
          },
          {
            id: 'meta-false',
            phase: 'draft',
            check: { type: 'grep', file: 'a.md', pattern: 'x', stripMeta: false }
          },
          {
            id: 'meta-num',
            phase: 'draft',
            check: { type: 'grep', file: 'a.md', pattern: 'x', stripMeta: 1 }
          },
          {
            id: 'file-meta',
            phase: 'draft',
            check: { type: 'file-exists', path: 'a.md', stripMeta: true }
          },
          { id: 'null-check', phase: 'draft', check: null },
          {
            id: 5,
            phase: 'draft',
            check: { type: 'grep', file: 'a.md', pattern: 'x', stripMeta: true }
          },
          null
        ]
      })
    );
    const result = await lintSop({ id: 'meta-sop', projectRoot });

    expect(result?.warnings).toEqual([
      'Gate "meta-one" declares stripMeta: true — meta content (HTML comments / fenced code / block comments) is excluded from grep evaluation',
      'Gate "?" declares stripMeta: true — meta content (HTML comments / fenced code / block comments) is excluded from grep evaluation',
      'Gate "?" declares stripMeta: true — meta content (HTML comments / fenced code / block comments) is excluded from grep evaluation'
    ]);
    expect(result?.gateCount).toBe(8);
    expect(result?.gateIds).toEqual([
      'meta-one',
      'meta-false',
      'meta-num',
      'file-meta',
      'null-check'
    ]);
    expect(result?.ok).toBe(false);
    expect(codes(result)).toContain('INVALID_GATE_ID');
    expect(codes(result)).toContain('INVALID_CHECK_TYPE');
  });

  it('when a command gate is present, should reject it by default and accept it with allowCommands', async () => {
    // given: a valid command gate manifest
    // when: lintSop runs without and then with allowCommands true
    // then: the default run reports COMMAND_NOT_ALLOWED while the opt-in run succeeds
    writeProjectManifest(
      'cmd-sop',
      baseManifest('cmd-sop', ['draft'], {
        gates: [{ id: 'cmd-gate', phase: 'draft', check: { type: 'command', run: ['echo', 'ok'] } }]
      })
    );

    const refused = await lintSop({ id: 'cmd-sop', projectRoot });
    expect(refused?.ok).toBe(false);
    expect(codes(refused)).toEqual(['COMMAND_NOT_ALLOWED']);
    expect(refused?.gateIds).toEqual(['cmd-gate']);
    expect(refused?.gateCount).toBe(1);

    const allowed = await lintSop({ id: 'cmd-sop', projectRoot, allowCommands: true });
    expect(allowed).toEqual({
      ok: true,
      id: 'cmd-sop',
      manifestPath: join(projectRoot, '.peaks', 'sops', 'cmd-sop', 'sop.json'),
      gateCount: 1,
      gateIds: ['cmd-gate'],
      findings: [],
      warnings: []
    });
  });
});

describe('(render) result and finding shapes', () => {
  it('when a manifest is valid with gates and guards, should return the full result envelope', async () => {
    // given: a manifest with one valid gate and one valid guard
    // when: lintSop runs
    // then: every result field is present with the documented types and values
    writeProjectManifest(
      'shape-sop',
      baseManifest('shape-sop', ['draft'], {
        gates: [
          { id: 'file-gate', phase: 'draft', check: { type: 'file-exists', path: 'README.md' } }
        ],
        guards: [{ phase: 'draft', bash: '^npm test' }]
      })
    );
    const result = await lintSop({ id: 'shape-sop', projectRoot });

    expect(result).not.toBeNull();
    expect(Object.keys(result ?? {}).sort()).toEqual([
      'findings',
      'gateCount',
      'gateIds',
      'id',
      'manifestPath',
      'ok',
      'warnings'
    ]);
    expect(result).toMatchObject({
      ok: true,
      id: 'shape-sop',
      gateCount: 1,
      gateIds: ['file-gate'],
      findings: [],
      warnings: []
    });
  });
});

describe('(a11y) readable lint messages', () => {
  it('when a guard or phase is invalid, should name the exact guard index, pattern requirement and phase', async () => {
    // given: a manifest with an empty phase list and a guard with an empty bash pattern
    // when: lintSop runs
    // then: the findings explain which phase is missing and which guard needs a bash pattern
    writeProjectManifest(
      'message-sop',
      baseManifest('message-sop', [], { guards: [{ phase: 'draft', bash: '' }] })
    );
    const result = await lintSop({ id: 'message-sop', projectRoot });

    expect(result?.findings).toEqual([
      {
        code: 'EMPTY_PHASES',
        message: 'Manifest must declare at least one phase',
        severity: 'error'
      },
      {
        code: 'GUARD_PHASE_UNKNOWN',
        message: 'Guard #0 binds to unknown phase "draft"',
        severity: 'error'
      },
      {
        code: 'GUARD_MISSING_PATTERN',
        message: 'Guard #0 requires a non-empty "bash" pattern',
        severity: 'error'
      }
    ]);
  });
});
