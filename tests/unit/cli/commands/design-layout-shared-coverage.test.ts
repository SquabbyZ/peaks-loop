// tests/unit/cli/commands/design-layout-shared-coverage.test.ts
//
// Branch coverage for the shared design-layout helpers: failure envelopes,
// viewport parsing, URL trust, entry selection/refusals, freshness and stale
// gating.

import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  disposeProjects,
  entryOf,
  FIXTURES,
  geometryOf,
  tempProject,
  TOKENS
} from '../../design/_layout-graph-fixtures.js';
import { buildLayoutIndex } from '../../../../src/services/design/layout/layout-align.js';
import { serializeEntry } from '../../../../src/services/design/layout/layout-graph-ascii.js';
import { buildLayoutEntry } from '../../../../src/services/design/layout/layout-graph.js';
import {
  entryPath,
  graphRoot,
  writeEntry
} from '../../../../src/services/design/layout/layout-graph-store.js';
import {
  designRootOf,
  entryFreshness,
  failWith,
  freshnessAllowed,
  freshnessWarnings,
  parseViewport,
  selectionFor,
  staleRefusal,
  trustedUrl,
  viewportLabel,
  viewportList
} from '../../../../src/cli/commands/design-layout-shared.js';

declareDimensions('tests/unit/cli/commands/design-layout-shared-coverage.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  disposeProjects();
});

function seedProject(): string {
  const root = tempProject();
  const written = writeEntry(root, entryOf('aligned'));
  if (!written.ok) throw new Error(written.reason);
  return root;
}

function asJson(text: string): Record<string, unknown> {
  return JSON.parse(text) as Record<string, unknown>;
}

function entryFile(root: string): string {
  return entryPath(root, { route: '/', state: 'default', viewport: { width: 390, height: 844 } });
}

function rewriteEntryLine(root: string, index: number, line: string): void {
  const file = entryFile(root);
  const lines = readFileSync(file, 'utf8').split('\n');
  lines[index] = line;
  writeFileSync(file, lines.join('\n'), 'utf8');
}

describe('(behavior) failure envelope and path helpers', () => {
  it('when failWith is given json and a full failure, should print the envelope and honor its exit', () => {
    // given: a failure carrying data, actions and an explicit exit code
    // when: failWith prints it in json mode
    // then: the envelope carries every supplied field and the exit is 3
    const { io, captured } = makeCapturedIo();
    failWith(io, 'design.layout.test', true, {
      code: 'DESIGN_TEST',
      message: 'something failed',
      data: { route: '/' },
      actions: ['fix it'],
      exit: 3
    });
    const envelope = asJson(captured.text());
    expect(envelope['ok']).toBe(false);
    expect(envelope['command']).toBe('design.layout.test');
    expect(envelope['code']).toBe('DESIGN_TEST');
    expect(envelope['data']).toEqual({ route: '/' });
    expect(envelope['nextActions']).toEqual(['fix it']);
    expect(process.exitCode).toBe(3);
  });

  it('when failWith omits json and optional fields, should print to stderr and default to exit 1', () => {
    // given: a minimal failure with no data, actions or exit code
    // when: failWith prints in human mode with an undefined json flag
    // then: stdout stays empty and the default exit code is 1
    const { io, captured } = makeCapturedIo();
    failWith(io, 'design.layout.test', undefined, {
      code: 'DESIGN_TEST',
      message: 'plain failure'
    });
    expect(captured.stdout).toHaveLength(0);
    expect(captured.stderrText()).toContain('DESIGN_TEST: plain failure');
    expect(process.exitCode).toBe(1);
  });

  it('when designRootOf receives an app or none, should join the matching design directory', () => {
    // given: a project path and an optional app segment
    // when: the root is computed with and without an app
    // then: the app segment is inserted only when supplied
    const project = resolve('/tmp/project-root');
    const withoutApp = designRootOf({ project: '/tmp/project-root' });
    const withApp = designRootOf({ project: '/tmp/project-root', app: 'web' });
    expect(withoutApp).toBe(join(project, 'design'));
    expect(withApp).toBe(join(project, 'web', 'design'));
  });

  it('when viewport strings parse, should accept valid sizes and reject malformed or zero ones', () => {
    // given: a mix of well-formed and malformed viewport strings
    // when: each is parsed
    // then: only positive WxH pairs are accepted and labels round-trip
    const exact = parseViewport('390x844');
    const padded = parseViewport(' 1280x800 ');
    const malformed = parseViewport('390x');
    const zero = parseViewport('0x844');
    const label = viewportLabel({ width: 390, height: 844 });
    expect(exact).toEqual({ width: 390, height: 844 });
    expect(padded).toEqual({ width: 1280, height: 800 });
    expect(malformed).toBeNull();
    expect(zero).toBeNull();
    expect(label).toBe('390x844');
  });

  it('when viewportList parses defaults, comma lists and invalid lists, should return values or null', () => {
    // given: no raw value, a valid comma list and a list containing a bad item
    // when: each is converted
    // then: the default is used when absent and any invalid item refuses the list
    const fallback = viewportList(undefined);
    const listed = viewportList('390x844,1280x800');
    const broken = viewportList('390x844,bad');
    expect(fallback).toEqual([{ width: 390, height: 844 }]);
    expect(listed).toEqual([
      { width: 390, height: 844 },
      { width: 1280, height: 800 }
    ]);
    expect(broken).toBeNull();
  });
});

describe('(integration) trustedUrl and entry selection', () => {
  it('when no engine contract exists, should trust only loopback URLs', () => {
    // given: a project whose design root has no engine.json
    // when: a loopback and a public URL are checked
    // then: loopback is trusted and the public URL is not
    const root = tempProject();
    const local = trustedUrl({ project: root, url: 'http://localhost:3000/' });
    const remote = trustedUrl({ project: root, url: 'https://example.com/' });
    expect(local).toBe(true);
    expect(remote).toBe(false);
  });

  it('when a valid engine contract records a URL, should trust exactly that URL for the app root', () => {
    // given: a valid engine contract under the app design root recording one public URL
    // when: the recorded URL and a different public URL are checked
    // then: only the exact recorded URL is trusted
    const root = tempProject();
    const designRoot = join(root, 'web', 'design');
    mkdirSync(designRoot, { recursive: true });
    writeFileSync(
      join(designRoot, 'engine.json'),
      JSON.stringify({ schemaVersion: 1, render: { url: 'https://example.com/' } }),
      'utf8'
    );
    const recorded = trustedUrl({ project: root, app: 'web', url: 'https://example.com/' });
    const other = trustedUrl({ project: root, app: 'web', url: 'https://other.example/' });
    expect(recorded).toBe(true);
    expect(other).toBe(false);
  });

  it('when no state or viewport is given, should select the single indexed entry', () => {
    // given: a project with one aligned entry at default@390x844
    // when: selection runs with only project and route
    // then: the entry and its coordinate are returned without output
    const root = seedProject();
    const { io, captured } = makeCapturedIo();
    const selected = selectionFor({ project: root, route: '/' }, io, 'design.layout.test');
    expect(selected?.route).toBe('/');
    expect(selected?.state).toBe('default');
    expect(selected?.viewport).toEqual({ width: 390, height: 844 });
    expect(selected?.entry.route).toBe('/');
    expect(captured.text()).toBe('');
  });

  it('when state and viewport are given explicitly, should select the matching entry', () => {
    // given: a project with one aligned entry
    // when: selection names the state and viewport
    // then: the same coordinate is selected
    const root = seedProject();
    const { io } = makeCapturedIo();
    const selected = selectionFor(
      { project: root, route: '/', state: 'default', viewport: '390x844' },
      io,
      'design.layout.test'
    );
    expect(selected?.state).toBe('default');
    expect(selected?.viewport).toEqual({ width: 390, height: 844 });
  });

  it('when an invalid viewport is supplied, should refuse with DESIGN_LAYOUT_VIEWPORT_INVALID', () => {
    // given: a seeded project and a malformed viewport option
    // when: selection parses the viewport
    // then: the command exits 2 with the named viewport refusal
    const root = seedProject();
    const { io, captured } = makeCapturedIo();
    const selected = selectionFor(
      { project: root, route: '/', viewport: '390x', json: true },
      io,
      'design.layout.test'
    );
    expect(selected).toBeNull();
    expect(asJson(captured.text())['code']).toBe('DESIGN_LAYOUT_VIEWPORT_INVALID');
    expect(process.exitCode).toBe(2);
  });

  it('when the route has no entry, should refuse with DESIGN_LAYOUT_ENTRY_MISSING', () => {
    // given: an empty project with no layout graph entries
    // when: selection asks for the route
    // then: the refusal lists the route and no available entries
    const root = tempProject();
    const { io, captured } = makeCapturedIo();
    const selected = selectionFor(
      { project: root, route: '/', json: true },
      io,
      'design.layout.test'
    );
    expect(selected).toBeNull();
    const envelope = asJson(captured.text());
    expect(envelope['code']).toBe('DESIGN_LAYOUT_ENTRY_MISSING');
    expect(envelope['data']).toEqual({ route: '/', available: [] });
    expect(process.exitCode).toBe(2);
  });

  it('when the indexed entry file is missing, should refuse with DESIGN_LAYOUT_ENTRY_INVALID', () => {
    // given: a seeded project whose entry file was removed after indexing
    // when: selection reads the entry at the indexed coordinate
    // then: the unreadable entry is refused with exit 1
    const root = seedProject();
    rmSync(entryFile(root), { force: true });
    const { io, captured } = makeCapturedIo();
    const selected = selectionFor(
      { project: root, route: '/', json: true },
      io,
      'design.layout.test'
    );
    expect(selected).toBeNull();
    expect(asJson(captured.text())['code']).toBe('DESIGN_LAYOUT_ENTRY_INVALID');
    expect(process.exitCode).toBe(1);
  });

  it('when the entry header names a different route, should refuse with DESIGN_LAYOUT_ENTRY_MISMATCH', () => {
    // given: an entry built for /other placed at the index coordinate for /
    // when: selection reads it from the index coordinate
    // then: the mismatch names the route and exits 2
    const root = tempProject();
    const geometry = { ...geometryOf('aligned'), route: '/other' };
    const entry = buildLayoutEntry({
      index: buildLayoutIndex({ geometry, spacingTokens: TOKENS }),
      geometry,
      state: 'default',
      tokens: TOKENS
    });
    const serialized = serializeEntry(entry);
    if (!serialized.ok) throw new Error(serialized.reason);
    mkdirSync(dirname(entryFile(root)), { recursive: true });
    writeFileSync(entryFile(root), serialized.text, 'utf8');
    writeFileSync(
      join(graphRoot(root), 'index.txt'),
      `lgi 1\nroute /\nentry-count 1\nentry default@390x844 ${'a'.repeat(16)}\nroutes 1\n`,
      'utf8'
    );
    const { io, captured } = makeCapturedIo();
    const selected = selectionFor(
      { project: root, route: '/', json: true },
      io,
      'design.layout.test'
    );
    expect(selected).toBeNull();
    const envelope = asJson(captured.text());
    expect(envelope['code']).toBe('DESIGN_LAYOUT_ENTRY_MISMATCH');
    expect(String(envelope['message'])).toContain('different route');
    expect(process.exitCode).toBe(2);
  });

  it('when the entry header names a different state, should refuse with DESIGN_LAYOUT_ENTRY_MISMATCH', () => {
    // given: an entry file whose state header was rewritten after indexing
    // when: selection reads it from the index coordinate
    // then: the mismatch names the state
    const root = seedProject();
    rewriteEntryLine(root, 2, 'state empty');
    const { io, captured } = makeCapturedIo();
    const selected = selectionFor(
      { project: root, route: '/', json: true },
      io,
      'design.layout.test'
    );
    expect(selected).toBeNull();
    const envelope = asJson(captured.text());
    expect(envelope['code']).toBe('DESIGN_LAYOUT_ENTRY_MISMATCH');
    expect(String(envelope['message'])).toContain('different state');
  });

  it('when the entry header names a different viewport, should refuse with DESIGN_LAYOUT_ENTRY_MISMATCH', () => {
    // given: an entry file whose viewport header was rewritten after indexing
    // when: selection reads it from the index coordinate
    // then: the mismatch names the viewport
    const root = seedProject();
    rewriteEntryLine(root, 3, 'viewport 390x845');
    const { io, captured } = makeCapturedIo();
    const selected = selectionFor(
      { project: root, route: '/', json: true },
      io,
      'design.layout.test'
    );
    expect(selected).toBeNull();
    const envelope = asJson(captured.text());
    expect(envelope['code']).toBe('DESIGN_LAYOUT_ENTRY_MISMATCH');
    expect(String(envelope['message'])).toContain('different viewport');
  });
});

describe('(behavior) freshness checks and warnings', () => {
  it('when geometry, tokens and app roots vary, should report unverified, current and stale states', () => {
    // given: a seeded project holding the aligned fixture entry
    // when: freshness is measured without geometry, with matching geometry, and with missing tokens
    // then: each axis contributes its named status
    const root = seedProject();
    const entry = entryOf('aligned');
    const unverified = entryFreshness(entry, { project: root });
    const current = entryFreshness(entry, { project: root }, geometryOf('aligned'));
    rmSync(join(root, 'design', 'tokens.json'), { force: true });
    const stale = entryFreshness(entry, { project: root }, geometryOf('aligned'));
    expect(unverified.status).toBe('unverified');
    expect(unverified.reasons).toContain('source-geometry-not-checked');
    expect(current.status).toBe('current');
    expect(current.reasons).toEqual([]);
    expect(stale.status).toBe('stale');
    expect(stale.reasons).toContain('spacing-tokens-unreadable');
  });

  it('when an app is named, should read the token contract from the app design root', () => {
    // given: a project whose web/design root carries the fixture tokens
    // when: freshness is checked against the app root
    // then: the app token contract matches and the entry is current
    const root = tempProject();
    const appDesign = join(root, 'web', 'design');
    mkdirSync(appDesign, { recursive: true });
    copyFileSync(join(FIXTURES, 'tokens.json'), join(appDesign, 'tokens.json'));
    const freshness = entryFreshness(
      entryOf('aligned'),
      { project: root, app: 'web' },
      geometryOf('aligned')
    );
    expect(freshness.status).toBe('current');
  });

  it('when staleRefusal sees current or allowed-stale states, should return null; otherwise a refusal', () => {
    // given: current freshness and stale freshness with two reasons
    // when: each combination is checked
    // then: only unallowed stale entries produce the exit-2 refusal
    const current = { status: 'current' as const, reasons: [] };
    const stale = { status: 'stale' as const, reasons: ['spacing-tokens-changed', 'other'] };
    const currentRefusal = staleRefusal(current, undefined);
    const allowedRefusal = staleRefusal(stale, true);
    const blocked = staleRefusal(stale, undefined);
    expect(currentRefusal).toBeNull();
    expect(allowedRefusal).toBeNull();
    expect(blocked?.code).toBe('DESIGN_LAYOUT_ENTRY_STALE');
    expect(blocked?.exit).toBe(2);
    expect(blocked?.data).toEqual({ status: 'stale', reasons: stale.reasons });
  });

  it('when freshnessAllowed runs on an unverified entry, should return its freshness without output', () => {
    // given: a seeded project whose entry has not been geometry-checked
    // when: freshnessAllowed evaluates it
    // then: unverified is allowed and nothing is printed
    const root = seedProject();
    const { io, captured } = makeCapturedIo();
    const selection = selectionFor({ project: root, route: '/' }, io, 'design.layout.test');
    if (selection === null) throw new Error('fixture selection failed');
    const freshness = freshnessAllowed(
      selection,
      { project: root, route: '/' },
      io,
      'design.layout.test'
    );
    expect(freshness?.status).toBe('unverified');
    expect(captured.text()).toBe('');
  });

  it('when freshnessAllowed sees a stale entry without allowStale, should refuse and return null', () => {
    // given: a seeded project whose token contract was removed
    // when: freshnessAllowed evaluates without allowStale
    // then: it prints the stale refusal and exits 2
    const root = seedProject();
    const { io: selectIo } = makeCapturedIo();
    const selection = selectionFor({ project: root, route: '/' }, selectIo, 'design.layout.test');
    if (selection === null) throw new Error('fixture selection failed');
    rmSync(join(root, 'design', 'tokens.json'), { force: true });
    const { io, captured } = makeCapturedIo();
    const freshness = freshnessAllowed(
      selection,
      { project: root, route: '/', json: true },
      io,
      'design.layout.test'
    );
    expect(freshness).toBeNull();
    expect(asJson(captured.text())['code']).toBe('DESIGN_LAYOUT_ENTRY_STALE');
    expect(process.exitCode).toBe(2);
  });

  it('when freshnessAllowed sees a stale entry with allowStale, should return its freshness', () => {
    // given: a seeded project whose token contract was removed and allowStale is set
    // when: freshnessAllowed evaluates with allowStale true
    // then: the stale freshness is returned and nothing is printed
    const root = seedProject();
    const { io: selectIo } = makeCapturedIo();
    const selection = selectionFor({ project: root, route: '/' }, selectIo, 'design.layout.test');
    if (selection === null) throw new Error('fixture selection failed');
    rmSync(join(root, 'design', 'tokens.json'), { force: true });
    const { io, captured } = makeCapturedIo();
    const freshness = freshnessAllowed(
      selection,
      { project: root, route: '/', allowStale: true, json: true },
      io,
      'design.layout.test'
    );
    expect(freshness?.status).toBe('stale');
    expect(captured.text()).toBe('');
  });

  it('when freshnessWarnings is asked for each status, should be empty only for current', () => {
    // given: current, unverified and stale freshness values
    // when: warnings are derived for each
    // then: non-current statuses explain themselves with their reasons
    const current = freshnessWarnings({ status: 'current', reasons: [] });
    const unverified = freshnessWarnings({
      status: 'unverified',
      reasons: ['source-geometry-not-checked']
    });
    const stale = freshnessWarnings({ status: 'stale', reasons: ['one', 'two'] });
    expect(current).toEqual([]);
    expect(unverified).toHaveLength(1);
    expect(unverified[0]).toContain('the entry is unverified');
    expect(stale[0]).toContain('one, two');
  });
});
