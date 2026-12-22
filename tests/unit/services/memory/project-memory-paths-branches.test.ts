// tests/unit/services/memory/project-memory-paths-branches.test.ts
//
// Branch coverage for the project-memory filesystem path guards: root
// normalization, project-relative resolution across path shapes, missing vs
// symlink vs escape refusals, memory-dir symlink checks and session-dir
// containment / not-found distinctions.
//
// Dimensions:
//   - behavior:    resolver and guard return/throw outcomes
//   - integration: real temp directories, files, junctions and symlinks
//   - render:      resolved path strings
//   - a11y:        distinct human-readable refusal messages per reason

import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

const __fsHooks = vi.hoisted(() => ({
  existsSync: null as unknown as ((...args: unknown[]) => unknown) | null,
  realpathSync: null as unknown as ((...args: unknown[]) => unknown) | null
}));
vi.mock('node:fs', async () => {
  const actual = await vi.importActual<typeof import('node:fs')>('node:fs');
  return {
    ...actual,
    existsSync: (...args: unknown[]) =>
      __fsHooks.existsSync
        ? __fsHooks.existsSync(...args)
        : (actual.existsSync as unknown as (...a: unknown[]) => unknown)(...args),
    realpathSync: (...args: unknown[]) =>
      __fsHooks.realpathSync
        ? __fsHooks.realpathSync(...args)
        : (actual.realpathSync as unknown as (...a: unknown[]) => unknown)(...args)
  };
});
import { isWindowsAbsolutePath, normalizePath } from '../../../../src/shared/path-utils.js';
import { getSessionDir } from '../../../../src/services/session/getSessionDir.js';
import {
  assertInsideProject,
  assertSafeProjectMemoryDir,
  assertSafeSessionDir,
  normalizeRealRoot,
  normalizeRoot,
  realPathOrThrow,
  resolveProjectPath,
  safeRealpath
} from '../../../../src/services/memory/project-memory-service/store/paths.js';

declareDimensions('tests/unit/services/memory/project-memory-paths-branches.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

afterEach(() => {
  __fsHooks.existsSync = null;
  __fsHooks.realpathSync = null;
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeRoot(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

const ESCAPE = 'Artifact path must stay inside the project root';
const MEMORY_ESCAPE = 'Project memory directory must stay inside the project root';
const SESSION_ESCAPE = 'Session directory must stay inside the project root';

describe('normalization and project path resolution', () => {
  it('when given a Windows absolute path, should normalize separators to forward slashes', () => {
    // given: a drive-letter path with backslashes and a relative path
    // when: normalizeRoot runs on each
    // then: the drive path is normalized and the relative path resolves absolutely
    expect(normalizeRoot('C:\\alpha\\beta')).toBe('C:/alpha/beta');
    expect(normalizeRoot('relative/child')).toBe(resolve('relative/child'));
  });

  it('when given an existing root, should expose its stable real path', () => {
    // given: a real temp directory
    // when: normalizeRealRoot runs
    // then: it returns the realpath of the directory
    const root = makeRoot('peaks-mem-realroot-');
    expect(normalizeRealRoot(root)).toBe(realpathSync(root));
  });

  it('should resolve drive, absolute and relative project paths on every platform', () => {
    // given: a real project root and one path of each shape
    // when: resolveProjectPath runs
    // then: Windows drive paths normalize, absolute paths resolve and relative paths join
    const root = makeRoot('peaks-mem-resolve-');
    expect(resolveProjectPath('C:\\x\\y', root)).toBe('C:/x/y');
    expect(resolveProjectPath('/abs/path', root)).toBe(resolve('/abs/path'));

    const rel = resolveProjectPath('child.txt', root);
    const expected = isWindowsAbsolutePath(root)
      ? normalizePath(join(root, 'child.txt'))
      : resolve(root, 'child.txt');
    expect(rel).toBe(expected);
    expect(resolveProjectPath('child', '/posix-root')).toBe(resolve('/posix-root', 'child'));
    expect(resolveProjectPath('child', 'C:/drive-root')).toBe('C:/drive-root/child');
  });
});

describe('realPathOrThrow', () => {
  it('when the path is missing, should throw the missing-path message', () => {
    // given: a path that does not exist under a temp root
    // when: realPathOrThrow runs
    // then: the missingPathMessage is thrown
    const root = makeRoot('peaks-mem-missing-');
    expect(() => realPathOrThrow(join(root, 'nope.txt'), 'ESCAPE', 'MISSING')).toThrowError(
      'MISSING'
    );
  });

  it('when the path is a symlink, should throw the escape message', () => {
    // given: a real file and a symlink pointing at it
    // when: realPathOrThrow runs on the symlink
    // then: the errorMessage is thrown rather than following the link
    const root = makeRoot('peaks-mem-symlink-');
    const target = join(root, 'target.txt');
    const link = join(root, 'link.txt');
    writeFileSync(target, 'data', 'utf8');
    symlinkSync(target, link, 'file');

    expect(() => realPathOrThrow(link, 'ESCAPE', 'MISSING')).toThrowError('ESCAPE');
  });

  it('when the path is a regular file or directory, should return its real path', () => {
    // given: a real directory and file
    // when: realPathOrThrow runs on each
    // then: their real paths are returned
    const root = makeRoot('peaks-mem-real-');
    const file = join(root, 'file.txt');
    writeFileSync(file, 'data', 'utf8');

    expect(realPathOrThrow(root, 'ESCAPE', 'MISSING')).toBe(realpathSync(root));
    expect(realPathOrThrow(file, 'ESCAPE', 'MISSING')).toBe(realpathSync(file));
  });
});

describe('assertInsideProject', () => {
  it('when the artifact is inside the project, should return its resolved path', () => {
    // given: an existing artifact file inside the root
    // when: assertInsideProject runs
    // then: the resolved input path is returned
    const root = makeRoot('peaks-mem-inside-');
    const artifact = join(root, 'artifact.md');
    writeFileSync(artifact, '# ok\n', 'utf8');

    expect(assertInsideProject(artifact, root)).toBe(
      resolveProjectPath(artifact, normalizeRoot(root))
    );
  });

  it('when the project root is missing, should report the project root reason', () => {
    // given: a project root path that does not exist
    // when: assertInsideProject runs
    // then: it throws the project-root missing message
    const root = makeRoot('peaks-mem-root-missing-');
    const missingRoot = join(root, 'no-such-root');

    expect(() => assertInsideProject(join(missingRoot, 'a.md'), missingRoot)).toThrowError(
      'Project root does not exist'
    );
  });

  it('when the artifact is missing, should report the artifact missing reason', () => {
    // given: an existing root and a nonexistent artifact path
    // when: assertInsideProject runs
    // then: it throws the artifact missing message, not an escape
    const root = makeRoot('peaks-mem-art-missing-');

    expect(() => assertInsideProject(join(root, 'typo.md'), root)).toThrowError(
      'Artifact path does not exist'
    );
  });

  it('when the artifact is outside the root, should refuse with the escape message', () => {
    // given: two temp roots and a real file in the second
    // when: assertInsideProject targets the outside file
    // then: the escape message is thrown
    const root = makeRoot('peaks-mem-escape-in-');
    const outside = makeRoot('peaks-mem-escape-out-');
    const escaped = join(outside, 'escaped.md');
    writeFileSync(escaped, 'x', 'utf8');

    expect(() => assertInsideProject(escaped, root)).toThrowError(ESCAPE);
  });

  it('when an in-root artifact is a symlink escaping the root, should refuse it', () => {
    // given: a symlink inside the root pointing at an outside file
    // when: assertInsideProject runs on the symlink path
    // then: the symlink refusal carries the escape message
    const root = makeRoot('peaks-mem-link-in-');
    const outside = makeRoot('peaks-mem-link-out-');
    const target = join(outside, 'target.md');
    writeFileSync(target, 'x', 'utf8');
    const link = join(root, 'link.md');
    symlinkSync(target, link, 'file');

    expect(() => assertInsideProject(link, root)).toThrowError(ESCAPE);
  });
});

describe('assertSafeProjectMemoryDir', () => {
  it('when .peaks or memory is absent, should return the joined path without creating it', () => {
    // given: a root with no .peaks, then a root with .peaks but no memory
    // when: assertSafeProjectMemoryDir runs
    // then: both return the expected path string
    const emptyRoot = makeRoot('peaks-mem-absent-');
    const peaksOnlyRoot = makeRoot('peaks-mem-peaks-only-');
    mkdirSync(join(peaksOnlyRoot, '.peaks'), { recursive: true });
    const expected = (root: string): string => join(normalizeRoot(root), '.peaks', 'memory');

    expect(assertSafeProjectMemoryDir(emptyRoot)).toBe(expected(emptyRoot));
    expect(assertSafeProjectMemoryDir(peaksOnlyRoot)).toBe(expected(peaksOnlyRoot));
  });

  it('when memory exists as a real directory inside the root, should return it', () => {
    // given: a real .peaks/memory directory inside the project root
    // when: assertSafeProjectMemoryDir runs
    // then: it returns the memory directory path
    const root = makeRoot('peaks-mem-inside-dir-');
    mkdirSync(join(root, '.peaks', 'memory'), { recursive: true });

    expect(assertSafeProjectMemoryDir(root)).toBe(join(normalizeRoot(root), '.peaks', 'memory'));
  });

  it('when .peaks is a symlink, should refuse the memory directory', () => {
    // given: a .peaks junction pointing at an outside directory
    // when: assertSafeProjectMemoryDir runs
    // then: the memory escape message is thrown
    const root = makeRoot('peaks-mem-peaks-link-');
    const outside = makeRoot('peaks-mem-peaks-link-out-');
    symlinkSync(outside, join(root, '.peaks'), 'junction');

    expect(() => assertSafeProjectMemoryDir(root)).toThrowError(MEMORY_ESCAPE);
  });

  it('when memory realpath resolves outside the root, should refuse the memory directory', () => {
    // given: a real .peaks/memory directory whose realpath hook returns an outside path
    // when: assertSafeProjectMemoryDir checks containment of the real memory directory
    // then: the memory escape message is thrown
    const root = makeRoot('peaks-mem-real-escape-');
    const outside = join(makeRoot('peaks-mem-real-escape-out-'), 'elsewhere');
    mkdirSync(join(root, '.peaks', 'memory'), { recursive: true });
    __fsHooks.realpathSync = (...args: unknown[]) => {
      const p = String(args[0]);
      return p.replace(/\\/g, '/').endsWith('.peaks/memory') ? outside : p;
    };

    expect(() => assertSafeProjectMemoryDir(root)).toThrowError(MEMORY_ESCAPE);
  });

  it('when memory is a symlink, should refuse the memory directory', () => {
    // given: a real .peaks directory whose memory child is an outside junction
    // when: assertSafeProjectMemoryDir runs
    // then: the memory escape message is thrown
    const root = makeRoot('peaks-mem-mem-link-');
    const outside = makeRoot('peaks-mem-mem-link-out-');
    mkdirSync(join(root, '.peaks'), { recursive: true });
    symlinkSync(outside, join(root, '.peaks', 'memory'), 'junction');

    expect(() => assertSafeProjectMemoryDir(root)).toThrowError(MEMORY_ESCAPE);
  });
});

describe('safeRealpath and assertSafeSessionDir', () => {
  it('when safeRealpath resolves an existing path, should return it and null when missing', () => {
    // given: an existing temp file and a missing path
    // when: safeRealpath runs on each
    // then: the file realpath is returned and the missing path yields null
    const root = makeRoot('peaks-mem-safe-real-');
    const file = join(root, 'file.txt');
    writeFileSync(file, 'x', 'utf8');

    expect(safeRealpath(file)).toBe(realpathSync(file));
    expect(safeRealpath(join(root, 'missing.txt'))).toBeNull();
  });

  it('when the session dir exists inside the root, should return it', () => {
    // given: a created canonical session directory inside the project root
    // when: assertSafeSessionDir runs
    // then: it returns the canonical session directory path
    const root = makeRoot('peaks-mem-session-ok-');
    const sid = '2026-12-22-session-ok';
    const dir = getSessionDir(normalizeRoot(root), sid);
    mkdirSync(dir, { recursive: true });

    expect(assertSafeSessionDir(root, sid)).toBe(dir);
  });

  it('when the session dir is missing, should throw SESSION_DIR_NOT_FOUND', () => {
    // given: a project root with no session directories
    // when: assertSafeSessionDir runs
    // then: the not-found sentinel message is thrown
    const root = makeRoot('peaks-mem-session-missing-');

    expect(() => assertSafeSessionDir(root, 'missing-sid')).toThrowError('SESSION_DIR_NOT_FOUND');
  });

  it('when a missing session dir realpath escapes the root, should refuse it', () => {
    // given: existsSync reports the dir missing while realpathSync resolves an outside path
    // when: assertSafeSessionDir probes the missing dir containment
    // then: the session escape message wins over SESSION_DIR_NOT_FOUND
    const root = makeRoot('peaks-mem-session-mock-out-');
    const sid = 'session-mock-out';
    const outside = join(makeRoot('peaks-mem-session-mock-out-side-'), 'escaped');
    const dir = getSessionDir(normalizeRoot(root), sid);
    __fsHooks.existsSync = () => false;
    __fsHooks.realpathSync = (...args: unknown[]) =>
      String(args[0]) === dir ? outside : String(args[0]);

    expect(() => assertSafeSessionDir(root, sid)).toThrowError(SESSION_ESCAPE);
  });

  it('when a missing session dir realpath stays inside, should report not found', () => {
    // given: existsSync reports the dir missing while realpathSync resolves inside the root
    // when: assertSafeSessionDir probes the missing dir containment
    // then: the not-found sentinel is thrown
    const root = makeRoot('peaks-mem-session-mock-in-');
    const sid = 'session-mock-in';
    const dir = getSessionDir(normalizeRoot(root), sid);
    __fsHooks.existsSync = () => false;
    __fsHooks.realpathSync = (...args: unknown[]) =>
      String(args[0]) === dir ? dir : String(args[0]);

    expect(() => assertSafeSessionDir(root, sid)).toThrowError('SESSION_DIR_NOT_FOUND');
  });

  it('when the session id is not a single segment, should reject it', () => {
    // given: a traversal-shaped session id
    // when: assertSafeSessionDir runs
    // then: the session-dir resolver rejects the id
    const root = makeRoot('peaks-mem-session-badid-');

    expect(() => assertSafeSessionDir(root, '../escape')).toThrowError(/Invalid session id/);
  });

  it('when the session dir itself is a symlink, should refuse it', () => {
    // given: a session directory junction pointing at an outside directory
    // when: assertSafeSessionDir runs
    // then: the session escape message is thrown
    const root = makeRoot('peaks-mem-session-link-');
    const sid = '2026-12-22-session-link';
    const outside = makeRoot('peaks-mem-session-link-out-');
    const dir = getSessionDir(normalizeRoot(root), sid);
    mkdirSync(join(dir, '..'), { recursive: true });
    symlinkSync(outside, dir, 'junction');

    expect(() => assertSafeSessionDir(root, sid)).toThrowError(SESSION_ESCAPE);
  });

  it('when _runtime escapes the root through a symlink, should refuse the session dir', () => {
    // given: a .peaks/_runtime junction to an outside tree that holds the sid dir
    // when: assertSafeSessionDir resolves realpath for the session dir
    // then: the outside realpath triggers the session escape message
    const root = makeRoot('peaks-mem-session-runtime-link-');
    const sid = '2026-12-22-session-runtime-link';
    const outsideRuntime = makeRoot('peaks-mem-session-runtime-out-');
    mkdirSync(join(outsideRuntime, sid), { recursive: true });
    mkdirSync(join(root, '.peaks'), { recursive: true });
    symlinkSync(outsideRuntime, join(root, '.peaks', '_runtime'), 'junction');

    expect(() => assertSafeSessionDir(root, sid)).toThrowError(SESSION_ESCAPE);
  });
});
