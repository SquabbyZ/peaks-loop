// tests/unit/cli/commands/design-layout-prototype-command.test.ts
//
// Branch coverage for `peaks design layout prototype` and `peaks design layout
// mix`: entry selection failures, stale refusals, malformed manifests, write
// failures, invalid move spellings, every mix failure code, custom output
// paths, warning rendering and the missing-file path fallback.
//
// Dimensions covered: behavior, render, integration, a11y.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import { disposeProjects, entryOf, tempProject } from '../../design/_layout-graph-fixtures.js';
import {
  graphRoot,
  routeSlug,
  writeEntry
} from '../../../../src/services/design/layout/layout-graph-store.js';

declareDimensions('tests/unit/cli/commands/design-layout-prototype-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const control = vi.hoisted(() => ({
  omitFirstFile: false
}));

vi.mock('../../../../src/cli/commands/design-layout-prototype-io.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/cli/commands/design-layout-prototype-io.js')
    >();
  return {
    ...actual,
    writePrototypes: async (
      dir: Parameters<typeof actual.writePrototypes>[0],
      prototypes: Parameters<typeof actual.writePrototypes>[1]
    ): ReturnType<typeof actual.writePrototypes> => {
      const result = await actual.writePrototypes(dir, prototypes);
      if (control.omitFirstFile && result.ok) {
        return { ok: true, files: result.files.slice(1) };
      }
      return result;
    }
  };
});

import {
  runDesignLayoutMix,
  runDesignLayoutPrototype
} from '../../../../src/cli/commands/design-layout-prototype-command.js';

let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.omitFirstFile = false;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  control.omitFirstFile = false;
  disposeProjects();
});

const HEADING_CAPABILITIES = {
  Heading: {
    entrypoint: '@/components/ui/heading',
    props: { level: ['1', '2'] }
  }
};

function seedProject(): string {
  const root = tempProject();
  const written = writeEntry(root, entryOf('aligned'));
  if (!written.ok) throw new Error(written.reason);
  return root;
}

function objectId(): string {
  const target = entryOf('aligned').nodes.find((node) => node.kind === 'object');
  if (target === undefined) throw new Error('fixture has no object node');
  return target.id;
}

function makeStale(root: string): void {
  rmSync(join(root, 'design', 'tokens.json'), { force: true });
}

function writeManifest(root: string, capabilities: Record<string, unknown>): void {
  writeFileSync(
    join(root, 'design', 'paved-road.json'),
    JSON.stringify({
      schemaVersion: 1,
      componentEntrypoints: ['@/components/ui/heading'],
      componentCapabilities: capabilities
    }),
    'utf8'
  );
}

function writeMalformedManifest(root: string): void {
  writeFileSync(join(root, 'design', 'paved-road.json'), '{ not json', 'utf8');
}

function stdoutJson(captured: CapturedIo): Record<string, unknown> {
  return JSON.parse(captured.stdout[0] ?? '{}') as Record<string, unknown>;
}

function defaultMixedPath(root: string): string {
  return join(graphRoot(root), routeSlug('/'), 'prototypes', 'mixed.html');
}

describe('(integration) prototype success and output locations', () => {
  it('when an entry has no manifest, should write five prototypes and keep two in JSON mode', async () => {
    // given: a project holding one aligned entry and no component manifest
    // when: runDesignLayoutPrototype runs with JSON output
    // then: five files are reported, two are kept, capabilities is none and warnings carry freshness
    const root = seedProject();
    const { io, captured } = makeCapturedIo();
    await runDesignLayoutPrototype({ project: root, route: '/', json: true }, io);
    const envelope = stdoutJson(captured);
    const data = envelope['data'] as {
      capabilities: string;
      prototypes: Array<{ name: string; path: string; blocks: unknown[] }>;
      kept: string[];
      capped: Array<{ name: string }>;
      root: string;
    };
    expect(process.exitCode).toBe(0);
    expect(envelope['ok']).toBe(true);
    expect(envelope['command']).toBe('design.layout.prototype');
    expect(data.capabilities).toBe('none');
    expect(data.prototypes).toHaveLength(5);
    expect(data.prototypes[0]?.blocks.length).toBeGreaterThan(0);
    expect(data.kept).toEqual(['stack', 'outline']);
    expect(data.capped.map((entry) => entry.name)).toEqual(['roomy', 'compact', 'flat']);
    for (const prototype of data.prototypes) {
      expect(existsSync(prototype.path)).toBe(true);
    }
    expect(envelope['warnings']).toEqual([
      expect.stringContaining('not current alignment evidence')
    ]);
  });

  it('when a manifest is declared and --out is given, should write to that directory in text mode', async () => {
    // given: a valid heading manifest and an explicit output directory
    // when: runDesignLayoutPrototype runs without JSON
    // then: capabilities is declared, the files sit under --out and the warning prints to stderr
    const root = seedProject();
    writeManifest(root, HEADING_CAPABILITIES);
    const out = join(root, 'custom-prototypes');
    const { io, captured } = makeCapturedIo();
    await runDesignLayoutPrototype({ project: root, route: '/', out }, io);
    const data = stdoutJson(captured) as {
      capabilities: string;
      root: string;
      prototypes: Array<{ path: string }>;
      kept: string[];
    };
    expect(data.capabilities).toBe('declared');
    expect(data.root).toBe(resolve(out));
    expect(data.kept).toEqual(['stack', 'outline']);
    expect(data.prototypes).toHaveLength(5);
    for (const prototype of data.prototypes) {
      expect(resolve(prototype.path).startsWith(resolve(out))).toBe(true);
      expect(existsSync(prototype.path)).toBe(true);
    }
    expect(data).not.toHaveProperty('ok');
    expect(captured.stderrText()).toContain('warning: the entry is unverified');
  });

  it('when the written-file list omits an entry, should fall back to an empty path for that prototype', async () => {
    // given: the write boundary returning files without the first prototype
    // when: runDesignLayoutPrototype runs with JSON output
    // then: the missing prototype reports an empty path while the others keep theirs
    control.omitFirstFile = true;
    const root = seedProject();
    const { io, captured } = makeCapturedIo();
    await runDesignLayoutPrototype({ project: root, route: '/', json: true }, io);
    const data = stdoutJson(captured)['data'] as {
      prototypes: Array<{ path: string }>;
    };
    expect(data.prototypes[0]?.path).toBe('');
    expect(data.prototypes[1]?.path).not.toBe('');
  });

  it('when an entry is stale and --allow-stale is passed, should succeed with a stale warning', async () => {
    // given: an entry whose token contract was removed and allowStale enabled
    // when: runDesignLayoutPrototype runs in JSON mode
    // then: the command still succeeds and reports stale freshness warnings
    const root = seedProject();
    makeStale(root);
    const { io, captured } = makeCapturedIo();
    await runDesignLayoutPrototype({ project: root, route: '/', allowStale: true, json: true }, io);
    const envelope = stdoutJson(captured);
    expect(envelope['ok']).toBe(true);
    expect(envelope['warnings']).toEqual([expect.stringContaining('the entry is stale')]);
  });
});

describe('(a11y) prototype refusals and write failures', () => {
  it('when the route has no entry, should refuse with DESIGN_LAYOUT_ENTRY_MISSING and exit 2', async () => {
    // given: an empty project with no layout entry for the route
    // when: runDesignLayoutPrototype runs in JSON mode
    // then: the refusal names the missing entry and exit code is 2
    const root = tempProject();
    const { io, captured } = makeCapturedIo();
    await runDesignLayoutPrototype({ project: root, route: '/', json: true }, io);
    const envelope = stdoutJson(captured);
    expect(envelope['ok']).toBe(false);
    expect(envelope['code']).toBe('DESIGN_LAYOUT_ENTRY_MISSING');
    expect(process.exitCode).toBe(2);
  });

  it('when the entry is stale without --allow-stale, should refuse DESIGN_LAYOUT_ENTRY_STALE', async () => {
    // given: an entry whose token contract was removed
    // when: runDesignLayoutPrototype runs without allowStale
    // then: the stale refusal is printed and exit code is 2
    const root = seedProject();
    makeStale(root);
    const { io, captured } = makeCapturedIo();
    await runDesignLayoutPrototype({ project: root, route: '/', json: true }, io);
    const envelope = stdoutJson(captured);
    expect(envelope['code']).toBe('DESIGN_LAYOUT_ENTRY_STALE');
    expect(envelope['data']).toMatchObject({ status: 'stale' });
    expect(process.exitCode).toBe(2);
  });

  it('when the component manifest is malformed, should refuse before generating prototypes', async () => {
    // given: a malformed design/paved-road.json
    // when: runDesignLayoutPrototype runs in JSON mode
    // then: the refusal is DESIGN_CAPABILITIES_INVALID and exit code is 1
    const root = seedProject();
    writeMalformedManifest(root);
    const { io, captured } = makeCapturedIo();
    await runDesignLayoutPrototype({ project: root, route: '/', json: true }, io);
    const envelope = stdoutJson(captured);
    expect(envelope['code']).toBe('DESIGN_CAPABILITIES_INVALID');
    expect(String(envelope['message'])).toContain('not valid JSON');
    expect(process.exitCode).toBe(1);
  });

  it('when the prototype output path is an existing file, should report DESIGN_LAYOUT_WRITE_FAILED', async () => {
    // given: --out pointing at a file that already exists
    // when: runDesignLayoutPrototype runs in JSON mode
    // then: the write failure names the route and root and exits 1
    const root = seedProject();
    const blocker = join(root, 'blocker-file');
    writeFileSync(blocker, 'x', 'utf8');
    const { io, captured } = makeCapturedIo();
    await runDesignLayoutPrototype({ project: root, route: '/', out: blocker, json: true }, io);
    const envelope = stdoutJson(captured);
    expect(envelope['code']).toBe('DESIGN_LAYOUT_WRITE_FAILED');
    expect(envelope['data']).toEqual({ route: '/', root: resolve(blocker) });
    expect(process.exitCode).toBe(1);
  });
});

describe('(behavior) mix success and explicit output', () => {
  it('when a valid move is applied to the default output, should write mixed.html with a sha256', () => {
    // given: a seeded project and one outline replacement for the first block
    // when: runDesignLayoutMix runs in JSON mode
    // then: the default mixed page exists and the envelope reports one allow step
    const root = seedProject();
    const id = objectId();
    const { io, captured } = makeCapturedIo();
    runDesignLayoutMix(
      { project: root, route: '/', base: 'stack', move: [`${id}=outline`], json: true },
      io
    );
    const envelope = stdoutJson(captured);
    const data = envelope['data'] as {
      path: string;
      sha256: string;
      steps: Array<{ precheck: { verdict: string } }>;
      blocks: Array<{ blockId: string }>;
    };
    expect(envelope['ok']).toBe(true);
    expect(envelope['command']).toBe('design.layout.mix');
    expect(resolve(data.path)).toBe(resolve(defaultMixedPath(root)));
    expect(existsSync(data.path)).toBe(true);
    expect(data.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(data.steps).toHaveLength(1);
    expect(data.steps[0]?.precheck.verdict).toBe('allow');
    expect(data.blocks.length).toBeGreaterThan(0);
    expect(process.exitCode).toBe(0);
  });

  it('when --out names a custom file in text mode, should write there and print the data payload', () => {
    // given: a seeded project and an explicit output path
    // when: runDesignLayoutMix runs without JSON
    // then: the custom file exists and stdout is the data object with its path
    const root = seedProject();
    const id = objectId();
    const out = join(root, 'custom-out', 'mixed.html');
    const { io, captured } = makeCapturedIo();
    runDesignLayoutMix(
      { project: root, route: '/', base: 'stack', move: [`${id}=outline`], out },
      io
    );
    const data = stdoutJson(captured) as { path: string; route: string };
    expect(resolve(data.path)).toBe(resolve(out));
    expect(existsSync(out)).toBe(true);
    expect(readFileSync(out, 'utf8').length).toBeGreaterThan(0);
    expect(data).not.toHaveProperty('ok');
    expect(captured.stderrText()).toContain('warning: the entry is unverified');
  });
});

describe('(render) mix refusals, failure codes and invalid moves', () => {
  it('when a move conflicts, should map to DESIGN_LAYOUT_MIX_CONFLICT and remove a stale mixed page', () => {
    // given: an existing stale mixed page and a roomy replacement that conflicts
    // when: runDesignLayoutMix runs in JSON mode
    // then: the envelope names the conflict, exit is 2 and the stale page is gone
    const root = seedProject();
    const id = objectId();
    const mixed = defaultMixedPath(root);
    mkdirSync(dirname(mixed), { recursive: true });
    writeFileSync(mixed, 'stale mixed page', 'utf8');
    const { io, captured } = makeCapturedIo();
    runDesignLayoutMix(
      { project: root, route: '/', base: 'stack', move: [`${id}=roomy`], json: true },
      io
    );
    const envelope = stdoutJson(captured);
    expect(envelope['ok']).toBe(false);
    expect(envelope['code']).toBe('DESIGN_LAYOUT_MIX_CONFLICT');
    expect((envelope['data'] as Record<string, unknown>)['failure']).toBe('ANCHOR_SOURCE_CONFLICT');
    expect(existsSync(mixed)).toBe(false);
    expect(process.exitCode).toBe(2);
  });

  it('when a move breaks the parent chain, should map to DESIGN_LAYOUT_MIX_PARENT_CHAIN_BROKEN', () => {
    // given: a flat replacement into the stack base
    // when: runDesignLayoutMix runs in JSON mode
    // then: the refusal names the chain code and exit is 2
    const root = seedProject();
    const id = objectId();
    const { io, captured } = makeCapturedIo();
    runDesignLayoutMix(
      { project: root, route: '/', base: 'stack', move: [`${id}=flat`], json: true },
      io
    );
    const envelope = stdoutJson(captured);
    expect(envelope['code']).toBe('DESIGN_LAYOUT_MIX_PARENT_CHAIN_BROKEN');
    expect(process.exitCode).toBe(2);
  });

  it('when the base prototype is missing with --out set, should map to the contract violation code', () => {
    // given: an unknown base prototype and an explicit output path
    // when: runDesignLayoutMix runs in JSON mode
    // then: the default mix failure code is used, no file is written and exit is 2
    const root = seedProject();
    const id = objectId();
    const out = join(root, 'never-written', 'mixed.html');
    const { io, captured } = makeCapturedIo();
    runDesignLayoutMix(
      {
        project: root,
        route: '/',
        base: 'missing-base',
        move: [`${id}=outline`],
        out,
        json: true
      },
      io
    );
    const envelope = stdoutJson(captured);
    expect(envelope['code']).toBe('DESIGN_LAYOUT_MIX_CONTRACT_VIOLATION');
    expect(envelope['data']).toMatchObject({
      route: '/',
      base: 'missing-base',
      failure: 'CONTRACT_BASE_MISSING'
    });
    expect(existsSync(out)).toBe(false);
    expect(process.exitCode).toBe(2);
  });

  it('when a move is not in block=prototype form, should reject with DESIGN_LAYOUT_MIX_MOVE_INVALID', () => {
    // given: three malformed move spellings
    // when: runDesignLayoutMix runs for each in JSON mode
    // then: each refuses before generating prototypes with exit 2
    const root = seedProject();
    for (const raw of ['block-without-equals', '=outline', 'block=']) {
      process.exitCode = 0;
      const { io, captured } = makeCapturedIo();
      runDesignLayoutMix({ project: root, route: '/', base: 'stack', move: [raw], json: true }, io);
      const envelope = stdoutJson(captured);
      expect(envelope['code']).toBe('DESIGN_LAYOUT_MIX_MOVE_INVALID');
      expect(process.exitCode).toBe(2);
    }
  });

  it('when no move is supplied, should reject with DESIGN_LAYOUT_MIX_MOVE_INVALID', () => {
    // given: an empty move list
    // when: runDesignLayoutMix runs in JSON mode
    // then: the refusal requires at least one move and exits 2
    const root = seedProject();
    const { io, captured } = makeCapturedIo();
    runDesignLayoutMix({ project: root, route: '/', base: 'stack', move: [], json: true }, io);
    const envelope = stdoutJson(captured);
    expect(envelope['code']).toBe('DESIGN_LAYOUT_MIX_MOVE_INVALID');
    expect(String(envelope['message'])).toContain('at least one is required');
    expect(process.exitCode).toBe(2);
  });
});

describe('(a11y) mix selection, stale, manifest and write failures', () => {
  it('when the route has no entry, should refuse DESIGN_LAYOUT_ENTRY_MISSING in mix mode', () => {
    // given: an empty project with no layout entry
    // when: runDesignLayoutMix runs in JSON mode
    // then: the selection refusal is printed and exit is 2
    const root = tempProject();
    const { io, captured } = makeCapturedIo();
    runDesignLayoutMix(
      { project: root, route: '/', base: 'stack', move: ['a=outline'], json: true },
      io
    );
    expect(stdoutJson(captured)['code']).toBe('DESIGN_LAYOUT_ENTRY_MISSING');
    expect(process.exitCode).toBe(2);
  });

  it('when the entry is stale without --allow-stale, should refuse in mix mode', () => {
    // given: an entry whose token contract was removed
    // when: runDesignLayoutMix runs in JSON mode
    // then: DESIGN_LAYOUT_ENTRY_STALE is printed and exit is 2
    const root = seedProject();
    makeStale(root);
    const id = objectId();
    const { io, captured } = makeCapturedIo();
    runDesignLayoutMix(
      { project: root, route: '/', base: 'stack', move: [`${id}=outline`], json: true },
      io
    );
    expect(stdoutJson(captured)['code']).toBe('DESIGN_LAYOUT_ENTRY_STALE');
    expect(process.exitCode).toBe(2);
  });

  it('when the manifest is malformed, should refuse in mix mode before mixing', () => {
    // given: a malformed design/paved-road.json
    // when: runDesignLayoutMix runs in JSON mode
    // then: DESIGN_CAPABILITIES_INVALID is printed and exit is 1
    const root = seedProject();
    writeMalformedManifest(root);
    const id = objectId();
    const { io, captured } = makeCapturedIo();
    runDesignLayoutMix(
      { project: root, route: '/', base: 'stack', move: [`${id}=outline`], json: true },
      io
    );
    expect(stdoutJson(captured)['code']).toBe('DESIGN_CAPABILITIES_INVALID');
    expect(process.exitCode).toBe(1);
  });

  it('when the mixed page cannot be written, should report DESIGN_LAYOUT_WRITE_FAILED', () => {
    // given: an output path whose parent directory is an existing file
    // when: runDesignLayoutMix runs with a valid move in JSON mode
    // then: the write failure names the route and exits 1
    const root = seedProject();
    const id = objectId();
    const blocker = join(root, 'write-blocker');
    writeFileSync(blocker, 'x', 'utf8');
    const { io, captured } = makeCapturedIo();
    runDesignLayoutMix(
      {
        project: root,
        route: '/',
        base: 'stack',
        move: [`${id}=outline`],
        out: join(blocker, 'mixed.html'),
        json: true
      },
      io
    );
    const envelope = stdoutJson(captured);
    expect(envelope['code']).toBe('DESIGN_LAYOUT_WRITE_FAILED');
    expect(envelope['data']).toEqual({ route: '/' });
    expect(process.exitCode).toBe(1);
  });
});
