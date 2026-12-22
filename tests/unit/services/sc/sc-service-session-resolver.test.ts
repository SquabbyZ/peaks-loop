// tests/unit/services/sc/sc-service-session-resolver.test.ts
//
// Coverage for the 3-tier artifact session resolver: canonical lease
// projection (active-skill), workspace session binding (session-json), and
// lexicographic directory fallback. Filesystem fixtures live under os.tmpdir().
// Dimensions covered: behavior, integration, render.
// a11y omitted: the resolver returns structured session ids only; no
// human-visible text or exit code.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { resolveArtifactSession } from '../../../../src/services/sc/sc-service-session-resolver.js';

declareDimensions(
  'tests/unit/services/sc/sc-service-session-resolver.test.ts',
  ['behavior', 'integration', 'render'],
  [
    {
      dim: 'a11y',
      reason: 'resolver returns structured session ids; no human-visible text or exit code'
    }
  ]
);

const SLICE = 'slice-1';
const roots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-sc-resolver-'));
  roots.push(root);
  return root;
}

function writeFileAt(path: string, body: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body, 'utf8');
}

function writeBinding(root: string, sessionId: string, legacy = false): void {
  const path = legacy
    ? join(root, '.peaks', '.session.json')
    : join(root, '.peaks', '_runtime', 'session.json');
  writeFileAt(path, JSON.stringify({ sessionId }));
}

function writeRawBinding(root: string, body: string, legacy = false): void {
  const path = legacy
    ? join(root, '.peaks', '.session.json')
    : join(root, '.peaks', '_runtime', 'session.json');
  writeFileAt(path, body);
}

function writeLease(
  root: string,
  sessionId: string,
  status: string,
  fileName = 'presence-caller-wf.json'
): void {
  const path = join(root, '.peaks', '_runtime', sessionId, 'leases', fileName);
  writeFileAt(path, JSON.stringify({ status }));
}

function writeMarker(
  root: string,
  sessionId: string,
  kind: 'test-cases' | 'test-reports' = 'test-cases',
  umbrella?: 'retrospective' | '_dogfood'
): void {
  const base = umbrella
    ? join(root, '.peaks', umbrella, sessionId)
    : join(root, '.peaks', sessionId);
  writeFileAt(join(base, 'qa', kind, `${SLICE}.md`), '# marker\n');
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — resolution precedence and binding parsing', () => {
  it('when no .peaks directory exists, should return unresolved with empty candidate sources', () => {
    // given: an empty project root with no .peaks directory
    // when: resolveArtifactSession runs
    // then: no session resolves and no source is reported
    const root = tempRoot();

    expect(resolveArtifactSession(root, SLICE)).toEqual({
      resolvedSessionId: null,
      candidateSources: []
    });
  });

  it('when the new binding is malformed JSON, should fall through to directory search', () => {
    // given: a malformed session.json and a change-id dir owning the slice
    // when: resolveArtifactSession runs
    // then: the directory search fallback resolves the owning session
    const root = tempRoot();
    writeRawBinding(root, '{not-json');
    writeMarker(root, '2026-01-01-alpha');

    expect(resolveArtifactSession(root, SLICE)).toEqual({
      resolvedSessionId: '2026-01-01-alpha',
      candidateSources: ['active-skill', 'session-json', 'find-fallback']
    });
  });

  it('when the binding sessionId is not a non-empty string, should treat it as absent', () => {
    // given: a numeric sessionId binding and an empty-string binding
    // when: resolveArtifactSession runs against each root
    // then: both bindings are ignored and the lookup resolves without a session
    const numericRoot = tempRoot();
    writeRawBinding(numericRoot, JSON.stringify({ sessionId: 42 }));
    const emptyRoot = tempRoot();
    writeBinding(emptyRoot, '');

    expect(resolveArtifactSession(numericRoot, SLICE)).toEqual({
      resolvedSessionId: null,
      candidateSources: []
    });
    expect(resolveArtifactSession(emptyRoot, SLICE)).toEqual({
      resolvedSessionId: null,
      candidateSources: []
    });
  });

  it('when the binding owns the slice but has no in-flight lease, should resolve via session-json', () => {
    // given: a session.json binding whose session dir owns the slice with no leases
    // when: resolveArtifactSession runs
    // then: the tier-2 session-json source resolves the bound session
    const root = tempRoot();
    writeBinding(root, 'sess-bound');
    writeMarker(root, 'sess-bound');

    expect(resolveArtifactSession(root, SLICE)).toEqual({
      resolvedSessionId: 'sess-bound',
      candidateSources: ['active-skill', 'session-json']
    });
  });

  it('when a running lease exists for the bound session, should resolve via active-skill', () => {
    // given: a bound session with a running lease and a slice marker
    // when: resolveArtifactSession runs
    // then: tier 1 active-skill resolves the bound session
    const root = tempRoot();
    writeBinding(root, 'sess-live');
    writeLease(root, 'sess-live', 'running');
    writeMarker(root, 'sess-live');

    expect(resolveArtifactSession(root, SLICE)).toEqual({
      resolvedSessionId: 'sess-live',
      candidateSources: ['active-skill']
    });
  });

  it('when a preparing lease exists for the bound session, should also resolve via active-skill', () => {
    // given: a bound session with a preparing lease and a slice marker
    // when: resolveArtifactSession runs
    // then: preparing counts as in-flight and tier 1 wins
    const root = tempRoot();
    writeBinding(root, 'sess-prep');
    writeLease(root, 'sess-prep', 'preparing');
    writeMarker(root, 'sess-prep');

    expect(resolveArtifactSession(root, SLICE).resolvedSessionId).toBe('sess-prep');
    expect(resolveArtifactSession(root, SLICE).candidateSources).toEqual(['active-skill']);
  });

  it('when the lease is terminalized, should skip active-skill and use session-json', () => {
    // given: a bound session whose only lease has terminalized
    // when: resolveArtifactSession runs
    // then: active-skill is not used and tier 2 resolves the session
    const root = tempRoot();
    writeBinding(root, 'sess-ended');
    writeLease(root, 'sess-ended', 'terminalized');
    writeMarker(root, 'sess-ended');

    expect(resolveArtifactSession(root, SLICE)).toEqual({
      resolvedSessionId: 'sess-ended',
      candidateSources: ['active-skill', 'session-json']
    });
  });

  it('when the bound session does not own the slice, should fall back to directory search', () => {
    // given: a live bound session with no marker and another scope dir owning the slice
    // when: resolveArtifactSession runs
    // then: find-fallback resolves the owning directory and lists all three sources
    const root = tempRoot();
    writeBinding(root, 'sess-unrelated');
    writeLease(root, 'sess-unrelated', 'running');
    writeMarker(root, '2026-02-01-owner');

    expect(resolveArtifactSession(root, SLICE)).toEqual({
      resolvedSessionId: '2026-02-01-owner',
      candidateSources: ['active-skill', 'session-json', 'find-fallback']
    });
  });

  it('when only the legacy dot-session binding exists, should use its sessionId', () => {
    // given: a legacy .peaks/.session.json binding with a live lease and marker
    // when: resolveArtifactSession runs
    // then: the legacy binding is honored for active-skill resolution
    const root = tempRoot();
    writeBinding(root, 'sess-legacy', true);
    writeLease(root, 'sess-legacy', 'running');
    writeMarker(root, 'sess-legacy');

    expect(resolveArtifactSession(root, SLICE)).toEqual({
      resolvedSessionId: 'sess-legacy',
      candidateSources: ['active-skill']
    });
  });

  it('when both new and legacy bindings exist, should prefer the new binding', () => {
    // given: new and legacy bindings each owning the slice with live leases
    // when: resolveArtifactSession runs
    // then: the new session.json binding wins over the legacy file
    const root = tempRoot();
    writeBinding(root, 'sess-new');
    writeBinding(root, 'sess-legacy', true);
    writeLease(root, 'sess-new', 'running');
    writeLease(root, 'sess-legacy', 'running');
    writeMarker(root, 'sess-new');
    writeMarker(root, 'sess-legacy');

    expect(resolveArtifactSession(root, SLICE).resolvedSessionId).toBe('sess-new');
  });
});

describe('integration — filesystem markers, umbrellas and fallback walk', () => {
  it('when only a QA test report marker exists, should count it as ownership', () => {
    // given: a bound session with a live lease and only a test-reports marker
    // when: resolveArtifactSession runs
    // then: the report marker satisfies ownership and active-skill resolves
    const root = tempRoot();
    writeBinding(root, 'sess-report');
    writeLease(root, 'sess-report', 'running');
    writeMarker(root, 'sess-report', 'test-reports');

    expect(resolveArtifactSession(root, SLICE).resolvedSessionId).toBe('sess-report');
  });

  it('when the bound session marker sits under retrospective or _dogfood, should still resolve', () => {
    // given: bound sessions whose markers live in the retrospective and _dogfood umbrellas
    // when: resolveArtifactSession runs for each root
    // then: both umbrella layouts resolve via active-skill
    const retroRoot = tempRoot();
    mkdirSync(join(retroRoot, '.peaks', 'sess-retro'), { recursive: true });
    writeBinding(retroRoot, 'sess-retro');
    writeLease(retroRoot, 'sess-retro', 'running');
    writeMarker(retroRoot, 'sess-retro', 'test-cases', 'retrospective');

    const dogRoot = tempRoot();
    writeBinding(dogRoot, 'sess-dog');
    writeLease(dogRoot, 'sess-dog', 'preparing');
    writeMarker(dogRoot, 'sess-dog', 'test-cases', '_dogfood');

    expect(resolveArtifactSession(retroRoot, SLICE)).toEqual({
      resolvedSessionId: 'sess-retro',
      candidateSources: ['active-skill']
    });
    expect(resolveArtifactSession(dogRoot, SLICE)).toEqual({
      resolvedSessionId: 'sess-dog',
      candidateSources: ['active-skill']
    });
  });

  it('when no binding exists, should find owning sessions under both umbrellas', () => {
    // given: one root with a retrospective owner and one with a _dogfood owner
    // when: resolveArtifactSession runs for each root
    // then: find-fallback resolves the umbrella session in both layouts
    const retroRoot = tempRoot();
    writeMarker(retroRoot, '2026-01-01-old', 'test-reports', 'retrospective');
    const dogRoot = tempRoot();
    writeMarker(dogRoot, '2026-01-01-dog', 'test-cases', '_dogfood');

    expect(resolveArtifactSession(retroRoot, SLICE)).toEqual({
      resolvedSessionId: '2026-01-01-old',
      candidateSources: ['active-skill', 'session-json', 'find-fallback']
    });
    expect(resolveArtifactSession(dogRoot, SLICE).resolvedSessionId).toBe('2026-01-01-dog');
  });

  it('when multiple scope dirs own the slice, should return the lexicographically first', () => {
    // given: two owning dirs created in reverse lexicographic order
    // when: resolveArtifactSession runs
    // then: the earlier sorted directory name wins
    const root = tempRoot();
    writeMarker(root, '2026-02-01-zeta');
    writeMarker(root, '2026-01-01-alpha');

    expect(resolveArtifactSession(root, SLICE).resolvedSessionId).toBe('2026-01-01-alpha');
  });

  it('when a legacy session-id directory owns the slice, should accept it', () => {
    // given: a legacy YYYY-MM-DD-session-<hex> directory owning the slice
    // when: resolveArtifactSession runs
    // then: find-fallback accepts the legacy scope dir name
    const root = tempRoot();
    writeMarker(root, '2026-01-01-session-abcdef');

    expect(resolveArtifactSession(root, SLICE).resolvedSessionId).toBe('2026-01-01-session-abcdef');
  });

  it('when non-scope entries and unreadable umbrella entries exist, should skip them safely', () => {
    // given: .peaks containing files, _runtime, memory, a retrospective file and one owner
    // when: resolveArtifactSession runs
    // then: non-scope entries are ignored and the valid owner is returned
    const root = tempRoot();
    writeFileAt(join(root, '.peaks', 'PROJECT.md'), '# project\n');
    mkdirSync(join(root, '.peaks', '_runtime'), { recursive: true });
    writeBinding(root, 'sess-file');
    mkdirSync(join(root, '.peaks', 'memory'), { recursive: true });
    writeFileAt(join(root, '.peaks', 'retrospective'), 'not a directory');
    mkdirSync(join(root, '.peaks', '_dogfood'), { recursive: true });
    mkdirSync(join(root, '.peaks', '2026-01-01-empty'), { recursive: true });
    writeFileAt(join(root, '.peaks', 'notes-2026-01-01', 'qa', 'test-cases', `${SLICE}.md`), 'x');
    writeMarker(root, '2026-01-01-valid');

    expect(resolveArtifactSession(root, SLICE).resolvedSessionId).toBe('2026-01-01-valid');
  });

  it('when .peaks is a regular file, should return unresolved rather than throwing', () => {
    // given: a project root whose .peaks path is a file so readdir fails
    // when: resolveArtifactSession runs
    // then: the readdir failure is swallowed and an empty result returns
    const root = tempRoot();
    writeFileAt(join(root, '.peaks'), 'not a directory');

    expect(resolveArtifactSession(root, SLICE)).toEqual({
      resolvedSessionId: null,
      candidateSources: []
    });
  });

  it('when the lease directory contains a non-presence file, should ignore it', () => {
    // given: a bound session with a marker, an unrelated lease-dir file and a running lease
    // when: resolveArtifactSession runs
    // then: only the presence lease counts as in-flight and active-skill resolves
    const root = tempRoot();
    writeBinding(root, 'sess-mixed');
    writeMarker(root, 'sess-mixed');
    writeLease(root, 'sess-mixed', 'running', 'notes.json');
    writeLease(root, 'sess-mixed', 'terminalized', 'presence-ended.json');
    writeLease(root, 'sess-mixed', 'running', 'presence-live.json');

    expect(resolveArtifactSession(root, SLICE).candidateSources).toEqual(['active-skill']);
  });
});

describe('render — resolver envelope shape', () => {
  it('when a session resolves, should expose only the documented envelope keys', () => {
    // given: a bound session with a live lease and marker
    // when: resolveArtifactSession runs
    // then: the result carries exactly resolvedSessionId and candidateSources keys
    const root = tempRoot();
    writeBinding(root, 'sess-shape');
    writeLease(root, 'sess-shape', 'running');
    writeMarker(root, 'sess-shape');

    const result = resolveArtifactSession(root, SLICE);

    expect(Object.keys(result).sort()).toEqual(['candidateSources', 'resolvedSessionId']);
  });

  it('when tiers are consulted in order, should report sources in precedence order', () => {
    // given: an active-skill hit, a session-json hit and a find-fallback hit
    // when: resolveArtifactSession runs for each tier fixture
    // then: each envelope lists the consulted sources in the documented order
    const activeRoot = tempRoot();
    writeBinding(activeRoot, 'sess-a');
    writeLease(activeRoot, 'sess-a', 'running');
    writeMarker(activeRoot, 'sess-a');

    const jsonRoot = tempRoot();
    writeBinding(jsonRoot, 'sess-b');
    writeMarker(jsonRoot, 'sess-b');

    const fallbackRoot = tempRoot();
    writeMarker(fallbackRoot, '2026-03-01-fallback');

    expect(resolveArtifactSession(activeRoot, SLICE).candidateSources).toEqual(['active-skill']);
    expect(resolveArtifactSession(jsonRoot, SLICE).candidateSources).toEqual([
      'active-skill',
      'session-json'
    ]);
    expect(resolveArtifactSession(fallbackRoot, SLICE).candidateSources).toEqual([
      'active-skill',
      'session-json',
      'find-fallback'
    ]);
  });
});
