// tests/unit/services/workflow/plan-reader.test.ts
//
// Coverage for the session-scoped security/perf plan reader: body
// normalization and hashing, session-id refusal, canonical and legacy lookup
// (`PEAKS_PLAN_LEGACY_FALLBACK`), symlink-escape containment and envelope
// shape.
//
// Dimensions covered: behavior, render, integration, a11y.

import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { getSessionDir } from '../../../../src/services/session/getSessionDir.js';
import {
  BACK_COMPAT_FLAG,
  SESSION_ID_PATTERN,
  hashNormalizedBody,
  normalizePlanBody,
  readPlan
} from '../../../../src/services/workflow/plan-reader.js';

declareDimensions('tests/unit/services/workflow/plan-reader.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const SID = '2026-01-01-plan-read';
const roots: string[] = [];
const links: string[] = [];
let savedFlag: string | undefined;

beforeEach(() => {
  savedFlag = process.env[BACK_COMPAT_FLAG];
  delete process.env[BACK_COMPAT_FLAG];
});

afterEach(() => {
  if (savedFlag === undefined) {
    delete process.env[BACK_COMPAT_FLAG];
  } else {
    process.env[BACK_COMPAT_FLAG] = savedFlag;
  }
  for (const link of links.splice(0)) {
    try {
      rmSync(link, { recursive: true, force: true });
    } catch {
      // the link is removed with its root
    }
  }
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  roots.push(dir);
  return dir;
}

function canonicalOf(root: string, type: 'security' | 'perf'): string {
  const file = type === 'security' ? 'security-test-plan.md' : 'perf-baseline.md';
  return join(getSessionDir(root, SID), 'qa', file);
}

function legacyOf(root: string, type: 'security' | 'perf'): string {
  const file = type === 'security' ? 'security-test-plan.md' : 'perf-baseline.md';
  return join(root, '.peaks', file);
}

function writeAt(path: string, body: string): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, body, 'utf8');
}

describe('(behavior) normalization and hashing', () => {
  it('when bodies differ only in order, padding and blank lines, should normalize identically', () => {
    // given: two equivalent markdown bodies with CRLF, blanks and trailing spaces
    // when: both are normalized and hashed
    // then: normalization is sorted and hash is the first 12 sha256 hex chars
    const first = normalizePlanBody('b\r\n\r\n  a  \n');
    const second = normalizePlanBody(' a\nb\n\n');
    const firstHash = hashNormalizedBody('b\r\n\r\n  a  \n');
    const secondHash = hashNormalizedBody(' a\nb\n\n');
    expect(first).toBe('a\nb');
    expect(second).toBe('a\nb');
    expect(firstHash).toBe(secondHash);
    expect(firstHash).toBe(createHash('sha256').update('a\nb').digest('hex').slice(0, 12));
    expect(firstHash).toHaveLength(12);
  });

  it('when bodies have different content or are empty, should produce distinct stable results', () => {
    // given: empty, whitespace-only and differing bodies
    // when: normalized and hashed
    // then: empty bodies collapse to empty and differing content hashes differently
    expect(normalizePlanBody('')).toBe('');
    expect(normalizePlanBody('\n \r\n\t')).toBe('');
    expect(hashNormalizedBody('')).toBe(hashNormalizedBody('\n\n'));
    expect(hashNormalizedBody('a\nb')).not.toBe(hashNormalizedBody('a\nc'));
  });

  it('when a session id is checked, should accept only the YYYY-MM-DD-slug shape', () => {
    // given: a valid slug and several malformed session ids
    // when: the exported pattern tests each id
    // then: only the slug form matches
    expect(SESSION_ID_PATTERN.test(SID)).toBe(true);
    expect(SESSION_ID_PATTERN.test('2026-01-01-ab')).toBe(true);
    for (const bad of [
      '',
      'nope',
      '2026-01-01-a',
      '2026-01-01-Bad',
      '20260101-slug',
      '2026-01-01-a-'
    ]) {
      expect(SESSION_ID_PATTERN.test(bad)).toBe(false);
    }
  });

  it('when the session id is malformed, should refuse with INVALID_SESSION_ID', () => {
    // given: a malformed session id and a nonexistent project root
    // when: readPlan runs for both plan types
    // then: the envelope fails with the documented code and empty missing data
    for (const type of ['security', 'perf'] as const) {
      const result = readPlan({
        type,
        project: tempDir('peaks-plan-invalid-'),
        sessionId: 'Bad Id'
      });
      expect(result.ok).toBe(false);
      expect(result.command).toBe('workflow.plan.read');
      expect(result.code).toBe('INVALID_SESSION_ID');
      expect(result.message).toBe('session id must match YYYY-MM-DD-slug pattern');
      expect(result.data).toEqual({
        type,
        exists: false,
        path: '',
        hash: null,
        refreshedAt: null,
        source: 'missing'
      });
    }
  });
});

describe('(behavior) canonical and legacy lookup', () => {
  it('when the canonical plan is missing and back-compat is disabled, should report missing', () => {
    // given: a project with a legacy plan but no canonical session plan
    // when: readPlan runs with the flag unset and with a non-"1" value
    // then: both miss and point at the canonical path without leaking legacy data
    const root = tempDir('peaks-plan-missing-');
    writeAt(legacyOf(root, 'security'), '# legacy\ncontent\n');
    const unset = readPlan({ type: 'security', project: root, sessionId: SID });
    process.env[BACK_COMPAT_FLAG] = 'true';
    const truthy = readPlan({ type: 'security', project: root, sessionId: SID });
    for (const result of [unset, truthy]) {
      expect(result.ok).toBe(true);
      expect(result.data).toEqual({
        type: 'security',
        exists: false,
        path: canonicalOf(root, 'security'),
        hash: null,
        refreshedAt: null,
        source: 'missing'
      });
    }
  });

  it('when the canonical plan exists, should report canonical even with legacy fallback enabled', () => {
    // given: both canonical and legacy security plans exist
    // when: readPlan runs for security
    // then: the canonical path and source win
    const root = tempDir('peaks-plan-both-');
    const canonical = canonicalOf(root, 'security');
    writeAt(canonical, '# canonical\n');
    writeAt(legacyOf(root, 'security'), '# legacy\n');
    process.env[BACK_COMPAT_FLAG] = '1';
    const result = readPlan({ type: 'security', project: root, sessionId: SID });
    expect(result.ok).toBe(true);
    expect(result.data).toMatchObject({
      type: 'security',
      exists: true,
      path: canonical,
      source: 'canonical'
    });
  });

  it('when canonical is absent and back-compat is enabled, should fall back to the legacy plan', () => {
    // given: legacy security and perf plans, no canonical copies
    // when: readPlan reads both types
    // then: each resolves to its legacy path with the legacy source
    const root = tempDir('peaks-plan-legacy-');
    writeAt(legacyOf(root, 'security'), '# security legacy\nb\na\n');
    writeAt(legacyOf(root, 'perf'), '# perf legacy\n');
    process.env[BACK_COMPAT_FLAG] = '1';
    const security = readPlan({ type: 'security', project: root, sessionId: SID });
    const perf = readPlan({ type: 'perf', project: root, sessionId: SID });
    expect(security.ok).toBe(true);
    expect(security.data).toMatchObject({
      type: 'security',
      exists: true,
      path: legacyOf(root, 'security'),
      source: 'legacy'
    });
    expect(security.data.hash).toBe(hashNormalizedBody('# security legacy\nb\na\n'));
    expect(security.data.refreshedAt).toBe(
      statSync(legacyOf(root, 'security')).mtime.toISOString()
    );
    expect(perf.data).toMatchObject({
      type: 'perf',
      exists: true,
      path: legacyOf(root, 'perf'),
      source: 'legacy'
    });
  });

  it('when canonical exists for perf, should compute the hash on the normalized body', () => {
    // given: a perf baseline whose body has unsorted and blank lines
    // when: readPlan reads the perf plan
    // then: the envelope carries normalized hash, ISO mtime and canonical source
    const root = tempDir('peaks-plan-perf-');
    const canonical = canonicalOf(root, 'perf');
    const body = '# Perf\n\nz\na\n';
    writeAt(canonical, body);
    const result = readPlan({ type: 'perf', project: root, sessionId: SID });
    expect(result.ok).toBe(true);
    expect(result.data).toEqual({
      type: 'perf',
      exists: true,
      path: canonical,
      hash: hashNormalizedBody(body),
      refreshedAt: statSync(canonical).mtime.toISOString(),
      source: 'canonical'
    });
  });
});

describe('(integration) containment of escaping paths', () => {
  it('when the canonical qa directory escapes the session via symlink, should refuse', () => {
    // given: a session directory whose qa folder is a junction to an outside folder
    // when: readPlan reads the security plan
    // then: containment refuses with SYMLINK_ESCAPE and missing data
    const root = tempDir('peaks-plan-escape-');
    const outside = tempDir('peaks-plan-outside-');
    writeFileSync(join(outside, 'security-test-plan.md'), '# outside\n', 'utf8');
    const sessionDir = getSessionDir(root, SID);
    mkdirSync(sessionDir, { recursive: true });
    const link = join(sessionDir, 'qa');
    symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
    links.push(link);
    const result = readPlan({ type: 'security', project: root, sessionId: SID });
    expect(result.ok).toBe(false);
    expect(result.code).toBe('SYMLINK_ESCAPE');
    expect(result.message).toContain('resolved path escapes base directory');
    expect(result.data).toEqual({
      type: 'security',
      exists: false,
      path: canonicalOf(root, 'security'),
      hash: null,
      refreshedAt: null,
      source: 'missing'
    });
  });

  it('when the legacy .peaks directory escapes the project via symlink, should refuse', () => {
    // given: a project whose .peaks folder is a junction to an outside folder
    // when: readPlan falls back to the legacy security plan
    // then: the legacy containment guard refuses the escape
    const root = tempDir('peaks-plan-legacy-escape-');
    const outside = tempDir('peaks-plan-legacy-outside-');
    writeFileSync(join(outside, 'security-test-plan.md'), '# outside legacy\n', 'utf8');
    const link = join(root, '.peaks');
    symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
    links.push(link);
    process.env[BACK_COMPAT_FLAG] = '1';
    const result = readPlan({ type: 'security', project: root, sessionId: SID });
    expect(result.ok).toBe(false);
    expect(result.code).toBe('SYMLINK_ESCAPE');
    expect(result.data).toEqual({
      type: 'security',
      exists: false,
      path: legacyOf(root, 'security'),
      hash: null,
      refreshedAt: null,
      source: 'missing'
    });
  });
});

describe('(render) envelope shape', () => {
  it('when a plan is found, should return the documented data fields only', () => {
    // given: a canonical security plan
    // when: readPlan returns
    // then: the envelope has ok true, no code, and exactly six data fields
    const root = tempDir('peaks-plan-shape-');
    writeAt(canonicalOf(root, 'security'), '# plan\n');
    const result = readPlan({ type: 'security', project: root, sessionId: SID });
    expect(result.ok).toBe(true);
    expect(result.code).toBeUndefined();
    expect(Object.keys(result.data).sort()).toEqual([
      'exists',
      'hash',
      'path',
      'refreshedAt',
      'source',
      'type'
    ]);
    expect(result.data.hash).toBe(hashNormalizedBody('# plan\n'));
  });
});

describe('(a11y) refusal messages', () => {
  it('when a symlink escape is refused, should explain the escape and carry an error id', () => {
    // given: a legacy escape setup
    // when: readPlan refuses the perf plan
    // then: the message names the resolved escape and the envelope carries an error id
    const root = tempDir('peaks-plan-msg-');
    const outside = tempDir('peaks-plan-msg-outside-');
    writeFileSync(join(outside, 'perf-baseline.md'), '# perf\n', 'utf8');
    const link = join(root, '.peaks');
    symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
    links.push(link);
    process.env[BACK_COMPAT_FLAG] = '1';
    const result = readPlan({ type: 'perf', project: root, sessionId: SID });
    expect(result.ok).toBe(false);
    expect(result.code).toBe('SYMLINK_ESCAPE');
    expect(typeof result.errorId).toBe('string');
    expect((result.errorId ?? '').length).toBeGreaterThan(0);
    expect(result.message).toContain('is not under');
  });
});
