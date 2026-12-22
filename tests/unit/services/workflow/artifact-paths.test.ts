// tests/unit/services/workflow/artifact-paths.test.ts
//
// Behavior, filesystem-integration, render and error-message coverage for the
// QA findings path resolver: suffixed-first resolution on the session axis,
// the four legacy fallback candidates for rid-scoped lookups, the legacy
// single-file form when rid is omitted, the idempotent lazy migration helper,
// and the filename constants. All filesystem work happens inside temp roots
// under os.tmpdir().
//
// Dimensions covered: behavior, integration, render, a11y (invalid session id
// error message).

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultStateRoot } from 'peaks-loop-workspace-runtime';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { getSessionDir } from '../../../../src/services/session/getSessionDir.js';
import {
  lazyMigrateLegacyFindings,
  PERFORMANCE_FINDINGS_LEGACY,
  PERFORMANCE_FINDINGS_SUFFIXED,
  resolvePerformanceFindingsPath,
  resolveSecurityFindingsPath,
  SECURITY_FINDINGS_LEGACY,
  SECURITY_FINDINGS_SUFFIXED
} from '../../../../src/services/workflow/artifact-paths.js';

declareDimensions('tests/unit/services/workflow/artifact-paths.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function makeRoot(prefix = 'peaks-artifact-paths-'): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function writeFileAt(path: string, content = 'fixture'): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, 'utf8');
}

function canonicalQa(root: string, sessionId: string): string {
  return join(getSessionDir(root, sessionId), 'qa');
}

function changeAxisQa(root: string, sessionId: string): string {
  return join(defaultStateRoot(root), 'change', sessionId, 'qa');
}

function misplacedQa(root: string, sessionId: string): string {
  return join(root, '.peaks', sessionId, 'qa');
}

describe('behavior — suffixed resolution and missing-file reporting', () => {
  it('when the canonical suffixed file exists, should resolve it as suffixed with the rid', () => {
    // given: a security findings file at the canonical suffixed path
    // when: resolveSecurityFindingsPath runs with that rid
    // then: it returns the suffixed path, form and rid with no redirect
    const root = makeRoot();
    const sid = 'sid-1';
    const file = join(canonicalQa(root, sid), SECURITY_FINDINGS_SUFFIXED('rid-1'));
    writeFileAt(file, 'findings');

    const result = resolveSecurityFindingsPath({ projectRoot: root, sessionId: sid, rid: 'rid-1' });

    expect(result).toEqual({
      path: file,
      form: 'suffixed',
      redirectedFrom: null,
      rid: 'rid-1'
    });
  });

  it('when no suffixed or legacy file exists, should report the canonical suffixed path without writing it', () => {
    // given: an empty temp root and a rid
    // when: resolver runs for security and performance findings
    // then: both report their would-be canonical suffixed paths and create nothing
    const root = makeRoot();
    const sid = 'sid-missing';
    const securityPath = join(canonicalQa(root, sid), SECURITY_FINDINGS_SUFFIXED('rid-x'));
    const performancePath = join(canonicalQa(root, sid), PERFORMANCE_FINDINGS_SUFFIXED('rid-x'));

    expect(
      resolveSecurityFindingsPath({ projectRoot: root, sessionId: sid, rid: 'rid-x' })
    ).toEqual({ path: securityPath, form: 'suffixed', redirectedFrom: null, rid: 'rid-x' });
    expect(
      resolvePerformanceFindingsPath({ projectRoot: root, sessionId: sid, rid: 'rid-x' })
    ).toEqual({ path: performancePath, form: 'suffixed', redirectedFrom: null, rid: 'rid-x' });
    expect(existsSync(securityPath)).toBe(false);
    expect(existsSync(performancePath)).toBe(false);
  });

  it('when only a legacy copy exists, should fall back across all four legacy candidate locations in order', () => {
    // given: four fresh roots each holding exactly one of the four legacy candidate files
    // when: resolveSecurityFindingsPath runs with the rid
    // then: each legacy candidate is found and tagged legacy
    const base = makeRoot();
    const sid = 'sid-legacy';
    const rid = 'r-legacy';
    const suffixed = SECURITY_FINDINGS_SUFFIXED(rid);
    const builders: Array<(root: string) => string> = [
      (root) => join(changeAxisQa(root, sid), suffixed),
      (root) => join(misplacedQa(root, sid), suffixed),
      (root) => join(changeAxisQa(root, sid), SECURITY_FINDINGS_LEGACY),
      (root) => join(misplacedQa(root, sid), SECURITY_FINDINGS_LEGACY)
    ];

    builders.forEach((build, index) => {
      const root = join(base, `candidate-${index}`);
      mkdirSync(root, { recursive: true });
      const candidate = build(root);
      writeFileAt(candidate);

      const result = resolveSecurityFindingsPath({ projectRoot: root, sessionId: sid, rid });

      expect(result).toEqual({
        path: candidate,
        form: 'legacy',
        redirectedFrom: null,
        rid
      });
    });
  });

  it('when a performance legacy copy exists with a rid, should resolve it as legacy', () => {
    // given: a legacy non-suffixed performance findings file in the misplaced legacy dir
    // when: resolvePerformanceFindingsPath runs with a rid
    // then: the legacy file is resolved and tagged legacy
    const root = makeRoot();
    const sid = 'sid-perf';
    const legacy = join(misplacedQa(root, sid), PERFORMANCE_FINDINGS_LEGACY);
    writeFileAt(legacy, 'perf legacy');

    const result = resolvePerformanceFindingsPath({
      projectRoot: root,
      sessionId: sid,
      rid: 'rid-perf'
    });

    expect(result).toEqual({
      path: legacy,
      form: 'legacy',
      redirectedFrom: null,
      rid: 'rid-perf'
    });
  });

  it('when rid is omitted, should return the canonical legacy path whether or not the file exists', () => {
    // given: a fresh root where the legacy files do not exist, then are created
    // when: both resolvers run without rid before and after creation
    // then: they return the canonical legacy path tagged legacy with a null rid
    const root = makeRoot();
    const sid = 'sid-legacy-form';
    const securityLegacy = join(canonicalQa(root, sid), SECURITY_FINDINGS_LEGACY);
    const performanceLegacy = join(canonicalQa(root, sid), PERFORMANCE_FINDINGS_LEGACY);

    expect(resolveSecurityFindingsPath({ projectRoot: root, sessionId: sid })).toEqual({
      path: securityLegacy,
      form: 'legacy',
      redirectedFrom: null,
      rid: null
    });
    expect(resolvePerformanceFindingsPath({ projectRoot: root, sessionId: sid })).toEqual({
      path: performanceLegacy,
      form: 'legacy',
      redirectedFrom: null,
      rid: null
    });

    writeFileAt(securityLegacy, 'sec');
    writeFileAt(performanceLegacy, 'perf');

    expect(resolveSecurityFindingsPath({ projectRoot: root, sessionId: sid })).toEqual({
      path: securityLegacy,
      form: 'legacy',
      redirectedFrom: null,
      rid: null
    });
    expect(resolvePerformanceFindingsPath({ projectRoot: root, sessionId: sid })).toEqual({
      path: performanceLegacy,
      form: 'legacy',
      redirectedFrom: null,
      rid: null
    });
  });

  it('when rid is an empty string, should treat it as a provided rid for suffixed resolution', () => {
    // given: a fresh root and an explicitly empty rid
    // when: resolveSecurityFindingsPath runs
    // then: the empty rid is preserved and the suffixed filename is built from it
    const root = makeRoot();
    const sid = 'sid-empty-rid';
    const expected = join(canonicalQa(root, sid), SECURITY_FINDINGS_SUFFIXED(''));

    expect(resolveSecurityFindingsPath({ projectRoot: root, sessionId: sid, rid: '' })).toEqual({
      path: expected,
      form: 'suffixed',
      redirectedFrom: null,
      rid: ''
    });
  });
});

describe('integration — lazy migration of legacy findings files', () => {
  it('when the legacy file is missing, should return not-renamed and the suffixed path without creating files', () => {
    // given: a temp root with no findings files
    // when: lazyMigrateLegacyFindings runs
    // then: it reports no rename and points at the canonical suffixed path
    const root = makeRoot();
    const sid = 'sid-migrate-missing';
    const suffixedPath = join(canonicalQa(root, sid), SECURITY_FINDINGS_SUFFIXED('r1'));

    const result = lazyMigrateLegacyFindings({
      projectRoot: root,
      sessionId: sid,
      rid: 'r1',
      base: 'security-findings',
      legacyFile: SECURITY_FINDINGS_LEGACY,
      suffixedFile: SECURITY_FINDINGS_SUFFIXED
    });

    expect(result).toEqual({ renamed: false, path: suffixedPath });
    expect(existsSync(suffixedPath)).toBe(false);
  });

  it('when only the legacy file exists, should rename it to the suffixed form and preserve its body', () => {
    // given: a legacy performance findings file with known content
    // when: lazyMigrateLegacyFindings runs
    // then: the file is renamed to the suffixed path and the body is preserved
    const root = makeRoot();
    const sid = 'sid-migrate';
    const qaDir = canonicalQa(root, sid);
    const legacyPath = join(qaDir, PERFORMANCE_FINDINGS_LEGACY);
    const suffixedPath = join(qaDir, PERFORMANCE_FINDINGS_SUFFIXED('r2'));
    writeFileAt(legacyPath, 'legacy body');

    const result = lazyMigrateLegacyFindings({
      projectRoot: root,
      sessionId: sid,
      rid: 'r2',
      base: 'performance-findings',
      legacyFile: PERFORMANCE_FINDINGS_LEGACY,
      suffixedFile: PERFORMANCE_FINDINGS_SUFFIXED
    });

    expect(result).toEqual({ renamed: true, path: suffixedPath });
    expect(existsSync(legacyPath)).toBe(false);
    expect(readFileSync(suffixedPath, 'utf8')).toBe('legacy body');
  });

  it('when both legacy and suffixed files exist, should leave both untouched and report not-renamed', () => {
    // given: both the legacy and suffixed security findings files on disk
    // when: lazyMigrateLegacyFindings runs
    // then: it is idempotent and reports no rename while keeping the legacy file
    const root = makeRoot();
    const sid = 'sid-migrate-both';
    const qaDir = canonicalQa(root, sid);
    const legacyPath = join(qaDir, SECURITY_FINDINGS_LEGACY);
    const suffixedPath = join(qaDir, SECURITY_FINDINGS_SUFFIXED('r3'));
    writeFileAt(legacyPath, 'legacy');
    writeFileAt(suffixedPath, 'suffixed');

    const result = lazyMigrateLegacyFindings({
      projectRoot: root,
      sessionId: sid,
      rid: 'r3',
      base: 'security-findings',
      legacyFile: SECURITY_FINDINGS_LEGACY,
      suffixedFile: SECURITY_FINDINGS_SUFFIXED
    });

    expect(result).toEqual({ renamed: false, path: suffixedPath });
    expect(readFileSync(legacyPath, 'utf8')).toBe('legacy');
    expect(readFileSync(suffixedPath, 'utf8')).toBe('suffixed');
  });

  it('when the rename fails, should report not-renamed and keep the legacy path', () => {
    // given: an existing legacy file and a rid whose suffixed filename is invalid on the host
    // when: lazyMigrateLegacyFindings attempts to rename
    // then: the rename error is caught and the legacy path is returned
    const root = makeRoot();
    const sid = 'sid-migrate-fail';
    const qaDir = canonicalQa(root, sid);
    const legacyPath = join(qaDir, SECURITY_FINDINGS_LEGACY);
    writeFileAt(legacyPath, 'legacy body');

    const result = lazyMigrateLegacyFindings({
      projectRoot: root,
      sessionId: sid,
      rid: 'bad\0rid',
      base: 'security-findings',
      legacyFile: SECURITY_FINDINGS_LEGACY,
      suffixedFile: SECURITY_FINDINGS_SUFFIXED
    });

    expect(result).toEqual({ renamed: false, path: legacyPath });
    expect(existsSync(legacyPath)).toBe(true);
  });
});

describe('render — filename constants and resolved record shape', () => {
  it('when the constants and helpers are evaluated, should produce the documented filenames', () => {
    // given: the exported filename constants and suffix helpers
    // when: each is evaluated for a rid
    // then: the legacy names are fixed and the suffixed names embed the rid
    expect(SECURITY_FINDINGS_LEGACY).toBe('security-findings.md');
    expect(PERFORMANCE_FINDINGS_LEGACY).toBe('performance-findings.md');
    expect(SECURITY_FINDINGS_SUFFIXED('rid-9')).toBe('security-findings-rid-9.md');
    expect(PERFORMANCE_FINDINGS_SUFFIXED('rid-9')).toBe('performance-findings-rid-9.md');
  });

  it('when a findings path is resolved, should return exactly path, form, redirectedFrom and rid', () => {
    // given: a canonical performance findings file on disk
    // when: resolvePerformanceFindingsPath runs
    // then: the result has exactly the four documented keys
    const root = makeRoot();
    const sid = 'sid-render';
    const file = join(canonicalQa(root, sid), PERFORMANCE_FINDINGS_SUFFIXED('rid-9'));
    writeFileAt(file);

    const result = resolvePerformanceFindingsPath({
      projectRoot: root,
      sessionId: sid,
      rid: 'rid-9'
    });

    expect(Object.keys(result).sort()).toEqual(['form', 'path', 'redirectedFrom', 'rid']);
    expect(result.form).toBe('suffixed');
  });
});

describe('a11y — invalid session id error message', () => {
  it('when the session id is not a single path segment, should throw the documented error message', () => {
    // given: a temp root and a traversal-style session id
    // when: both the resolver and the lazy migration helper run
    // then: both throw naming the invalid session id
    const root = makeRoot();

    expect(() =>
      resolveSecurityFindingsPath({ projectRoot: root, sessionId: '../escape' })
    ).toThrow('Invalid session id: ../escape (must be a single path segment)');
    expect(() =>
      lazyMigrateLegacyFindings({
        projectRoot: root,
        sessionId: 'nested/id',
        rid: 'r1',
        base: 'security-findings',
        legacyFile: SECURITY_FINDINGS_LEGACY,
        suffixedFile: SECURITY_FINDINGS_SUFFIXED
      })
    ).toThrow('Invalid session id: nested/id (must be a single path segment)');
  });
});
