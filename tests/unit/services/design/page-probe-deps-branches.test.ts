// tests/unit/services/design/page-probe-deps-branches.test.ts
//
// Branch coverage for the pure and filesystem halves of page-probe-deps:
// probeSlug normalization/truncation/fallback, buildGatedPageProbe gating and
// code fallback, and pruneStaleProbes candidate filtering, keep rules,
// junction containment, missing runtime root, missing keep dir and removal cap.
//
// Dimensions covered:
//   - behavior:    slug and prune decisions
//   - integration: real temp runtime trees through node:fs
//   - render:      gated refusal message and prune outcome shape
//
// Omitted:
//   - a11y: the only user-facing text asserted is the gated refusal message;
//           no separate accessibility surface exists beyond that string

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import type { EngineAvailability } from '../../../../src/services/design/engine-status.js';
import {
  buildGatedPageProbe,
  probeSlug,
  pruneStaleProbes
} from '../../../../src/services/design/page-probe-deps.js';

declareDimensions(
  'tests/unit/services/design/page-probe-deps-branches.test.ts',
  ['behavior', 'integration', 'render'],
  [{ dim: 'a11y', reason: 'only the gated refusal string is asserted; no separate a11y surface' }]
);

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function workspace(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-probe-deps-branch-'));
  roots.push(root);
  return root;
}

const URL = 'https://example.com/ledger?tab=open';

function mkProbeDir(runtimeRoot: string, session: string, slug: string, when: Date): string {
  const dir = join(runtimeRoot, session, 'design', 'probe', slug);
  mkdirSync(dir, { recursive: true });
  utimesSync(dir, when, when);
  return dir;
}

describe('Scenario: behavior — probeSlug normalization', () => {
  it('when URLs vary, should strip schemes, collapse separators and trim edges', () => {
    // given: URLs with a scheme, mixed case, punctuation, leading/trailing punctuation and no scheme
    // when: probeSlug runs on each
    // then: each becomes the filesystem-safe slug
    expect(probeSlug('https://Example.COM/a b?x=1')).toBe('Example-COM-a-b-x-1');
    expect(probeSlug('--hello__world--')).toBe('hello-world');
    expect(probeSlug('///')).toBe('page');
    expect(probeSlug('')).toBe('page');
  });

  it('when a URL is longer than the cap, should truncate the slug to 80 characters', () => {
    // given: a URL with a 120-character path
    // when: probeSlug runs
    // then: the slug is capped at 80 characters
    expect(probeSlug(`https://example.com/${'a'.repeat(120)}`)).toHaveLength(80);
  });
});

describe('Scenario: behavior — gated page probe availability', () => {
  const base: EngineAvailability = {
    available: false,
    version: null,
    entryPath: null,
    browserReady: false,
    browserKind: null,
    codes: []
  };

  it('when the engine is available, should delegate to the real probe builder', async () => {
    // given: an available engine and an unsafe session id that makes capture-dir resolution refuse
    // when: the gated probe runs one URL
    // then: the refusal is the page-probe refusal, not the engine-unavailable one
    const result = await buildGatedPageProbe({
      availability: { ...base, available: true, entryPath: '/bin/designlang.js', codes: [] },
      projectRoot: workspace(),
      sessionId: 'bad/sid'
    })(URL);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected block');
    expect(result.code).toBe('DESIGN_PAGE_UNUSABLE');
    expect(result.message).toContain('probe capture directory could not be resolved');
  });

  it('when unavailable codes are empty or set, should name the codes with a fallback', async () => {
    // given: unavailable engines with no codes and with two codes
    // when: the gated probe runs
    // then: the empty list falls back to DESIGN_ENGINE_UNAVAILABLE and the set list is joined
    const root = workspace();
    const empty = await buildGatedPageProbe({ availability: base, projectRoot: root })(URL);
    expect(empty.ok).toBe(false);
    if (empty.ok) throw new Error('expected block');
    expect(empty.message).toContain(
      'designlang is unavailable (DESIGN_ENGINE_UNAVAILABLE); the page-usability probe cannot run.'
    );
    const coded = await buildGatedPageProbe({
      availability: { ...base, codes: ['DESIGN_ENGINE_UNAVAILABLE', 'DESIGN_BROWSER_UNAVAILABLE'] },
      projectRoot: root
    })(URL);
    expect(coded.ok).toBe(false);
    if (coded.ok) throw new Error('expected block');
    expect(coded.message).toContain('(DESIGN_ENGINE_UNAVAILABLE, DESIGN_BROWSER_UNAVAILABLE)');
  });
});

describe('Scenario: integration — pruneStaleProbes filesystem rules', () => {
  it('when the runtime directory is missing, should return an empty outcome', () => {
    // given: a session path below a runtime root that does not exist
    // when: pruneStaleProbes runs
    // then: nothing is removed and nothing fails
    const root = workspace();
    expect(
      pruneStaleProbes(join(root, 'missing-session'), URL, join(root, 'missing-keep'))
    ).toEqual({ removed: [], failed: 0 });
  });

  it('when candidate entries are files, missing probe dirs or slug files, should ignore them', () => {
    // given: a runtime root with a loose file, a session without probe, and a session whose slug is a file
    // when: pruneStaleProbes runs with keep=0
    // then: no non-directory candidate is counted or removed
    const root = workspace();
    const runtimeRoot = join(root, '.peaks', '_runtime');
    mkdirSync(runtimeRoot, { recursive: true });
    writeFileSync(join(runtimeRoot, 'loose.txt'), 'x', 'utf8');
    mkdirSync(join(runtimeRoot, 'no-probe'), { recursive: true });
    const slugFileSession = join(runtimeRoot, 'slug-file', 'design', 'probe');
    mkdirSync(slugFileSession, { recursive: true });
    writeFileSync(join(slugFileSession, probeSlug(URL)), 'x', 'utf8');
    const keepDir = join(runtimeRoot, 'keep-me', 'design', 'probe', probeSlug(URL));
    mkdirSync(keepDir, { recursive: true });
    expect(pruneStaleProbes(join(runtimeRoot, 'keep-me'), URL, keepDir, 0)).toEqual({
      removed: [],
      failed: 0
    });
  });

  it('when the keep directory is older than stale ones, should never remove the keep directory', () => {
    // given: three slug directories where the keep directory has the oldest mtime
    // when: pruneStaleProbes runs with keep=0
    // then: the two other directories are removed and the keep directory survives
    const root = workspace();
    const runtimeRoot = join(root, '.peaks', '_runtime');
    const slug = probeSlug(URL);
    const oldKeep = mkProbeDir(runtimeRoot, 's-keep', slug, new Date(2020, 0, 1));
    const newer = mkProbeDir(runtimeRoot, 's-new', slug, new Date(2024, 0, 1));
    const middle = mkProbeDir(runtimeRoot, 's-mid', slug, new Date(2022, 0, 1));
    const outcome = pruneStaleProbes(join(runtimeRoot, 's-keep'), URL, oldKeep, 0);
    expect(outcome.failed).toBe(0);
    expect(outcome.removed.sort()).toEqual([middle, newer].sort());
    expect(existsSync(oldKeep)).toBe(true);
  });

  it('when the keep directory does not exist, should treat it as absent and still prune stale ones', () => {
    // given: one stale candidate and a keepDir path that does not exist
    // when: pruneStaleProbes runs
    // then: the stale candidate is removed
    const root = workspace();
    const runtimeRoot = join(root, '.peaks', '_runtime');
    const slug = probeSlug(URL);
    const stale = mkProbeDir(runtimeRoot, 's-old', slug, new Date(2020, 0, 1));
    const missingKeep = join(runtimeRoot, 'missing-session', 'design', 'probe', slug);
    const outcome = pruneStaleProbes(join(runtimeRoot, 'missing-session'), URL, missingKeep, 0);
    expect(outcome).toEqual({ removed: [stale], failed: 0 });
    expect(existsSync(stale)).toBe(false);
  });

  it('when an ancestor probe root is a junction outside runtime, should keep the capture', () => {
    // given: a session whose design/probe junction points outside _runtime holding a slug dir
    // when: pruneStaleProbes runs for a different keep session
    // then: the outside capture is not removed
    const root = workspace();
    const runtimeRoot = join(root, '.peaks', '_runtime');
    const slug = probeSlug(URL);
    const outside = join(root, 'outside', slug);
    mkdirSync(outside, { recursive: true });
    const trap = join(runtimeRoot, 's-trap');
    mkdirSync(join(trap, 'design'), { recursive: true });
    symlinkSync(join(root, 'outside'), join(trap, 'design', 'probe'), 'junction');
    const keepDir = join(runtimeRoot, 's-keep', 'design', 'probe', slug);
    mkdirSync(keepDir, { recursive: true });
    const outcome = pruneStaleProbes(join(runtimeRoot, 's-keep'), URL, keepDir, 0);
    expect(outcome).toEqual({ removed: [], failed: 0 });
    expect(existsSync(outside)).toBe(true);
  });

  it('when more than 32 stale candidates exist, should stop after 32 removals', () => {
    // given: thirty-four session captures for one slug
    // when: pruneStaleProbes runs with keep=0 and no matching keep dir
    // then: exactly 32 are removed and two remain
    const root = workspace();
    const runtimeRoot = join(root, '.peaks', '_runtime');
    const slug = probeSlug(URL);
    for (let index = 0; index < 34; index += 1) {
      mkProbeDir(runtimeRoot, `s-${String(index).padStart(2, '0')}`, slug, new Date(2020, 0, 1));
    }
    const keepDir = join(runtimeRoot, 's-keep', 'design', 'probe', slug);
    const outcome = pruneStaleProbes(join(runtimeRoot, 's-keep'), URL, keepDir, 0);
    expect(outcome.removed).toHaveLength(32);
    expect(outcome.failed).toBe(0);
    let remaining = 0;
    for (let index = 0; index < 34; index += 1) {
      const dir = join(runtimeRoot, `s-${String(index).padStart(2, '0')}`, 'design', 'probe', slug);
      if (existsSync(dir)) remaining += 1;
    }
    expect(remaining).toBe(2);
  });
});
