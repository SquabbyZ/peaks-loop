// tests/unit/services/design/layout-graph-query.test.ts
//
// Reading single entries, selecting one from the index, parsing state
// declarations, driving every state through the capture seam, and validating
// the measured capture document.
//
// Dimensions:
//   - behavior:    selection refusals, declaration parsing and state driving
//   - integration: entries, declarations and captures read from temp dirs
//   - render:      returned entry selection and coverage keys
//   - a11y:        refusal reasons carry the route, state and available keys

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { disposeProjects, entryOf, tempProject } from '../../design/_layout-graph-fixtures.js';
import {
  ALL_STATES_VIEWPORTS,
  LAYOUT_STATES,
  STATES_FILE,
  declaredUrl,
  driveStates,
  readCapture,
  readEntry,
  readStateDeclarations,
  selectEntry,
  type StateDeclaration,
  type StateDeclarations
} from '../../../../src/services/design/layout/layout-graph-query.js';
import {
  entryPath,
  writeEntries
} from '../../../../src/services/design/layout/layout-graph-store.js';
import type { LayoutGeometry } from '../../../../src/services/design/layout/layout-geometry.js';

declareDimensions('tests/unit/services/design/layout-graph-query.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

afterEach(disposeProjects);

function projectWith(entries: Array<Parameters<typeof writeEntries>[1][number]>): string {
  const root = tempProject();
  const written = writeEntries(root, entries);
  if (!written.ok) throw new Error(written.reason);
  return root;
}

function element(): Record<string, unknown> {
  return {
    parent: -1,
    tag: 'div',
    display: 'block',
    ownText: 'Hello',
    text: 'Hello',
    painted: false,
    box: { left: 0, top: 0, right: 10, bottom: 10 },
    padding: { top: 0, right: 0, bottom: 0, left: 0 }
  };
}

function geometry(): LayoutGeometry {
  return {
    route: '/',
    viewport: { width: 390, height: 844 },
    elements: [element() as unknown as LayoutGeometry['elements'][number]]
  };
}

function writeJson(root: string, name: string, value: unknown): string {
  const path = join(root, name);
  writeFileSync(path, JSON.stringify(value), 'utf8');
  return path;
}

describe('(behavior) reading one entry and selecting from the index', () => {
  it('when the key is invalid, should refuse before touching the file', () => {
    // given: a project and a key whose state is not file-safe
    // when: the entry is read
    // then: the refusal comes from key validation
    const root = tempProject();
    const read = readEntry(root, {
      route: '/',
      state: '../bad',
      viewport: { width: 1, height: 1 }
    });
    expect(read).toEqual({ ok: false, reason: 'state "../bad" is not a file-safe name' });
  });

  it('when an entry exists, should return its parsed geometry', () => {
    // given: a written aligned entry
    // when: it is read by key
    // then: the parsed route and anchors are returned
    const root = projectWith([entryOf('aligned')]);
    const read = readEntry(root, entryOf('aligned'));
    expect(read.ok).toBe(true);
    if (read.ok) expect(read.entry.route).toBe('/');
  });

  it('when the entry is absent or damaged, should name the coordinate or parser refusal', () => {
    // given: a project with no graph, then one whose entry file is overwritten with junk
    // when: each entry is read
    // then: the first names route/state/viewport and the second returns the parser reason
    const root = tempProject();
    expect(
      readEntry(root, { route: '/', state: 'default', viewport: { width: 390, height: 844 } })
    ).toEqual({ ok: false, reason: 'no entry exists for / default@390x844' });
    const written = projectWith([entryOf('aligned')]);
    writeFileSync(entryPath(written, entryOf('aligned')), 'junk\n', 'utf8');
    const read = readEntry(written, entryOf('aligned'));
    expect(read.ok).toBe(false);
    if (!read.ok) expect(read.reason).toContain('not lg 1');
  });

  it('when no route or state matches, should refuse and list the available states', () => {
    // given: a missing index and a project with one default entry
    // when: a route or state is requested
    // then: each refusal carries the documented reason and available list
    const empty = tempProject();
    expect(selectEntry(empty, { route: '/' })).toEqual({
      ok: false,
      reason: 'the graph index is missing; build the graph first',
      available: []
    });
    const root = projectWith([entryOf('aligned')]);
    expect(selectEntry(root, { route: '/other' })).toEqual({
      ok: false,
      reason: 'no entry for /other',
      available: []
    });
    expect(selectEntry(root, { route: '/', state: 'empty' })).toEqual({
      ok: false,
      reason: 'no entry for /',
      available: ['default@390x844']
    });
  });

  it('when a state or viewport narrows to one entry, should select that entry', () => {
    // given: default at two viewports and empty at one
    // when: empty is selected by state and default at the wider viewport by viewport
    // then: both selections return the exact entry
    const root = projectWith([
      entryOf('aligned', 'default'),
      { ...entryOf('aligned', 'default'), viewport: { width: 1280, height: 800 } },
      entryOf('aligned', 'empty')
    ]);
    const selected = selectEntry(root, { route: '/', state: 'empty' });
    expect(selected.ok).toBe(true);
    if (selected.ok) expect(selected.entry.state).toBe('empty');
    const wide = selectEntry(root, {
      route: '/',
      state: 'default',
      viewport: { width: 1280, height: 800 }
    });
    expect(wide.ok).toBe(true);
    if (wide.ok) expect(wide.entry.viewport).toEqual({ width: 1280, height: 800 });
  });

  it('when two states share a viewport and no state is named, should refuse as ambiguous', () => {
    // given: default and empty at the same viewport
    // when: the viewport alone is requested
    // then: the ambiguity reason and both keys are returned
    const root = projectWith([entryOf('aligned', 'default'), entryOf('aligned', 'empty')]);
    expect(selectEntry(root, { route: '/', viewport: { width: 390, height: 844 } })).toEqual({
      ok: false,
      reason: 'state or viewport is ambiguous',
      available: ['default@390x844', 'empty@390x844']
    });
  });

  it('when the viewport does not match, should say there is no such viewport', () => {
    // given: a default entry at 390x844
    // when: a different viewport is requested for the default state
    // then: the refusal names the viewport gap and keeps the available list
    const root = projectWith([entryOf('aligned')]);
    expect(
      selectEntry(root, { route: '/', state: 'default', viewport: { width: 999, height: 777 } })
    ).toEqual({
      ok: false,
      reason: '/ has no such viewport',
      available: ['default@390x844']
    });
  });

  it('when the graph root itself is a file, should surface the index read refusal', () => {
    // given: a project whose graph root path is a file, not a directory
    // when: an entry is selected
    // then: the index read refuses instead of throwing
    const root = tempProject();
    writeFileSync(join(root, '.peaks'), 'not-a-dir', 'utf8');
    const selected = selectEntry(root, { route: '/' });
    expect(selected.ok).toBe(false);
    if (!selected.ok)
      expect(selected.reason).toBe('the graph index is missing; build the graph first');
  });
});

describe('(behavior) state declarations', () => {
  it('when the declaration file is missing or invalid JSON, should return a read refusal', () => {
    // given: a design root with no declaration file, then one with invalid JSON
    // when: declarations are read
    // then: both refuse with the readable-prefix reason
    const root = tempProject();
    const missing = readStateDeclarations(root, '/');
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.reason).toContain('the state declaration could not be read');
    writeFileSync(join(root, STATES_FILE), '{bad', 'utf8');
    const invalid = readStateDeclarations(root, '/');
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.reason).toContain('the state declaration could not be read');
  });

  it('when routes is missing or not an object, should refuse the whole file', () => {
    // given: documents whose routes field is absent or an array
    // when: declarations are read
    // then: both report the missing routes object
    const root = tempProject();
    for (const doc of [{}, { routes: null }, null]) {
      writeFileSync(join(root, STATES_FILE), JSON.stringify(doc), 'utf8');
      const read = readStateDeclarations(root, '/');
      expect(read).toEqual({ ok: false, reason: 'the state declaration has no routes object' });
    }
  });

  it('when a route or state declaration is malformed, should refuse with the named reason', () => {
    // given: declarations with an unnamed route, non-object block, unknown state and malformed entries
    // when: each / declaration is read
    // then: each refusal names the route, block, unknown state or declaration shape
    const root = tempProject();
    const cases: Array<[unknown, string]> = [
      [{ routes: { '/home': {} } }, 'the state declaration does not name the route /'],
      [{ routes: { '/': 'bad' } }, '/: the route declaration must be an object of states'],
      [
        { routes: { '/': { mystery: { url: '/' } } } },
        '/: "mystery" is not one of default, empty, error, loading'
      ],
      [
        { routes: { '/': { default: null } } },
        '/: the declaration for default is not { url, click? }'
      ],
      [
        { routes: { '/': { default: { url: '   ' } } } },
        '/: the declaration for default is not { url, click? }'
      ],
      [
        { routes: { '/': { default: { url: '/', click: 42 } } } },
        '/: the declaration for default is not { url, click? }'
      ]
    ];
    for (const [doc, reason] of cases) {
      writeFileSync(join(root, STATES_FILE), JSON.stringify(doc), 'utf8');
      expect(readStateDeclarations(root, '/')).toEqual({ ok: false, reason });
    }
  });

  it('when declarations include and omit click, should preserve exactly both shapes', () => {
    // given: one state with only url and one with url plus click
    // when: declarations are read
    // then: the optional click is present only where declared
    const root = tempProject();
    writeFileSync(
      join(root, STATES_FILE),
      JSON.stringify({
        routes: { '/': { default: { url: '/' }, loading: { url: '/', click: '#more' } } }
      }),
      'utf8'
    );
    expect(readStateDeclarations(root, '/')).toEqual({
      ok: true,
      states: { default: { url: '/' }, loading: { url: '/', click: '#more' } }
    });
    expect(LAYOUT_STATES).toEqual(['default', 'empty', 'error', 'loading']);
    expect(ALL_STATES_VIEWPORTS).toBe('390x844,834x1112,1280x800');
  });

  it('when the URL is resolvable and unresolvable, should return the absolute or null', () => {
    // given: relative declarations against a valid base and an invalid base
    // when: declaredUrl resolves each
    // then: valid base yields an absolute URL and invalid input yields null
    expect(declaredUrl({ url: '?state=empty' } as StateDeclaration, 'http://127.0.0.1:3000/')).toBe(
      'http://127.0.0.1:3000/?state=empty'
    );
    expect(declaredUrl({ url: '/' } as StateDeclaration, 'not a base url')).toBeNull();
    expect(declaredUrl({ url: 'http://[bad' } as StateDeclaration, 'http://127.0.0.1/')).toBeNull();
  });
});

describe('(behavior) driving states through the capture seam', () => {
  const viewport = { width: 390, height: 844 };

  it('when declarations cannot be read, should mark every state unavailable with that reason', async () => {
    // given: an unreadable declaration value
    // when: states are driven
    // then: no capture is called and every key repeats the declaration reason
    const root = tempProject();
    const declarations: StateDeclarations = { ok: false, reason: 'no routes' };
    const calls: string[] = [];
    const result = await driveStates(
      {
        route: '/',
        baseUrl: 'http://127.0.0.1/',
        declarations,
        viewports: [viewport],
        trusted: () => true
      },
      async (input) => {
        calls.push(input.url);
        return { ok: false, reason: 'unused' };
      },
      () => ({ ok: false, code: 'UNUSED', reason: 'unused' })
    );
    expect(calls).toEqual([]);
    expect(result.built).toEqual([]);
    expect(result.keys).toHaveLength(4);
    expect(result.keys.every((key) => key.verdict === 'state-unavailable')).toBe(true);
    expect(result.keys.every((key) => key.reason === 'no routes')).toBe(true);
  });

  it('when a state has no declaration, an unusable URL, or an untrusted URL, should name each gap', async () => {
    // given: declarations missing empty, with an invalid error URL, and an untrusted loading URL
    // when: states are driven
    // then: each unavailable state carries its distinct reason
    const declarations: StateDeclarations = {
      ok: true,
      states: {
        default: { url: '/' },
        error: { url: 'http://[bad' },
        loading: { url: 'https://evil.test/' }
      }
    };
    const result = await driveStates(
      {
        route: '/',
        baseUrl: 'http://127.0.0.1/',
        declarations,
        viewports: [viewport],
        trusted: (url) => !url.includes('evil')
      },
      async () => ({ ok: false, reason: 'unused' }),
      () => ({ ok: false, code: 'UNUSED', reason: 'unused' })
    );
    const byState = Object.fromEntries(result.keys.map((key) => [key.state, key]));
    expect(byState['empty']?.reason).toBe('no declaration for state empty');
    expect(byState['error']?.reason).toBe('the URL declared for error is not usable');
    expect(byState['loading']?.reason).toBe('the URL declared for loading is untrusted');
  });

  it('when capture is thrown or the build refuses, should report failed keys and keep built successes', async () => {
    // given: default with a click, empty that throws, error that builds, loading that build-refuses
    // when: states are driven at one viewport
    // then: the click reaches capture, failures are named, and only real entries are built
    const seen: Array<{ url: string; click?: string }> = [];
    const input = {
      route: '/',
      baseUrl: 'http://127.0.0.1/',
      declarations: {
        ok: true as const,
        states: {
          default: { url: '/', click: '#go' },
          empty: { url: '?state=empty' },
          error: { url: '?state=error' },
          loading: { url: '?state=loading' }
        }
      },
      viewports: [viewport],
      trusted: () => true
    };
    const result = await driveStates(
      input,
      async (request) => {
        seen.push({
          url: request.url,
          ...(request.click === undefined ? {} : { click: request.click })
        });
        if (request.url.includes('state=empty')) throw new Error('page crashed');
        return { ok: true, page: { geometry: geometry(), html: '<html/>' } };
      },
      (state, _viewport, page) => {
        if (!page.ok) return { ok: false, code: 'PAGE_FAILED', reason: page.reason };
        if (state === 'loading') {
          return { ok: false, code: 'NO_MATCH', reason: 'no aligned anchor' };
        }
        return { ok: true, built: `${state}:${String(viewport.width)}` };
      }
    );
    expect(seen.find((call) => call.url.endsWith('/'))?.click).toBe('#go');
    expect(seen.find((call) => call.url.includes('state=empty'))?.click).toBeUndefined();
    expect(result.built).toEqual(['default:390', 'error:390']);
    const byState = Object.fromEntries(result.keys.map((key) => [key.state, key]));
    expect(byState['default']?.verdict).toBe('real');
    expect(byState['empty']?.reason).toBe('PAGE_FAILED: page crashed');
    expect(byState['loading']?.reason).toBe('NO_MATCH: no aligned anchor');
    expect(byState['loading']?.verdict).toBe('failed');
  });

  it('when a capture returns a failed page without throwing, should still call the build seam', async () => {
    // given: a single declared default state and a capture refusing the page
    // when: states are driven
    // then: the build seam receives the failed page and records its code
    const declarations: StateDeclarations = {
      ok: true,
      states: { default: { url: '/' } }
    };
    let buildReason = '';
    const result = await driveStates(
      {
        route: '/',
        baseUrl: 'http://127.0.0.1/',
        declarations,
        viewports: [viewport],
        trusted: () => true
      },
      async () => ({ ok: false, reason: 'navigation failed' }),
      (_state, _viewport, page) => {
        buildReason = page.ok ? 'unexpected-ok' : page.reason;
        return { ok: false, code: 'BUILD', reason: 'no geometry' };
      }
    );
    expect(buildReason).toBe('navigation failed');
    const failed = result.keys.find((key) => key.state === 'default');
    expect(failed?.reason).toBe('BUILD: no geometry');
  });
});

describe('(behavior) validating a measured capture document', () => {
  it('when the capture is valid, should return the geometry', () => {
    // given: a valid measured document
    // when: it is read from disk
    // then: the geometry is returned unchanged
    const root = tempProject();
    const path = writeJson(root, 'capture.json', geometry());
    const read = readCapture(path);
    expect(read.ok).toBe(true);
    if (read.ok) expect(read.geometry.route).toBe('/');
  });

  it('when the capture file cannot be read or parsed, should name the read failure', () => {
    // given: a missing path and a file holding invalid JSON
    // when: each is read
    // then: both return the read prefix reason
    const root = tempProject();
    const missing = readCapture(join(root, 'missing.json'));
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.reason).toContain('the capture file could not be read');
    const bad = join(root, 'bad.json');
    writeFileSync(bad, '{not json', 'utf8');
    const invalid = readCapture(bad);
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.reason).toContain('the capture file could not be read');
  });

  it('when document or element fields are malformed, should refuse the capture', () => {
    // given: bad document shapes plus elements with broken fields, boxes and paddings
    // when: each is read
    // then: every malformed document returns the same measured-document refusal
    const root = tempProject();
    const valid = geometry();
    const base = element();
    const malformed: unknown[] = [
      null,
      [],
      'text',
      { ...valid, route: 42 },
      { ...valid, elements: 'no' },
      { ...valid, viewport: undefined },
      { ...valid, viewport: null },
      { ...valid, viewport: { width: 390, height: '844' } },
      { ...valid, elements: [{ ...base, parent: 'root' }] },
      { ...valid, elements: [{ ...base, tag: 1 }] },
      { ...valid, elements: [{ ...base, display: null }] },
      { ...valid, elements: [{ ...base, ownText: 1 }] },
      { ...valid, elements: [{ ...base, text: [] }] },
      { ...valid, elements: [{ ...base, painted: 'false' }] },
      { ...valid, elements: [{ ...base, box: null }] },
      { ...valid, elements: [{ ...base, box: { left: 0, top: 0, right: 1 } }] },
      { ...valid, elements: [{ ...base, box: { left: 0, top: 0, right: 1, bottom: Number.NaN } }] },
      { ...valid, elements: [{ ...base, padding: { top: 0, right: 0, bottom: 0, left: '0' } }] },
      { ...valid, elements: [{ ...base, padding: 'none' }] }
    ];
    for (let index = 0; index < malformed.length; index += 1) {
      const path = writeJson(root, `malformed-${String(index)}.json`, malformed[index]);
      expect(readCapture(path)).toEqual({
        ok: false,
        reason: 'the capture is not a measured layout document'
      });
    }
  });
});
