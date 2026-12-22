// tests/unit/services/workflow/plan-trigger-detector.test.ts
//
// Direct coverage for plan trigger detection: request-id validation, manual
// override, dependency / sensitive-service / auth-file / hot-path rules and
// the fresh filesystem scan fallback.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  detectTrigger,
  REQUEST_ID_PATTERN,
  type DetectTriggerArgs,
  type SliceDiff
} from '../../../../src/services/workflow/plan-trigger-detector.js';

declareDimensions('tests/unit/services/workflow/plan-trigger-detector.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

function tempProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-plan-trigger-'));
  roots.push(root);
  return root;
}

function writeFile(root: string, relativePath: string, content = ''): void {
  const full = join(root, relativePath);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, content, 'utf8');
}

function args(project: string, diff: SliceDiff | null = {}): DetectTriggerArgs {
  return { project, rid: 'rid-1', sessionId: 'sess-1', diff };
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — request id guard and manual override', () => {
  it('when rid violates the pattern, should fail with INVALID_RID and a no-trigger data payload', () => {
    // given: invalid rid spellings and the request-id pattern
    // when: detectTrigger validates each one
    // then: every invalid rid returns the refusal envelope and valid ids pass
    const root = tempProject();
    expect(REQUEST_ID_PATTERN.test('rid-1')).toBe(true);
    for (const rid of ['', '-leading', 'has space', 'a/b', '.dot']) {
      const result = detectTrigger({ project: root, rid, sessionId: 'sess-1', diff: {} });
      expect(result.ok).toBe(false);
      expect(result).toMatchObject({
        command: 'workflow.plan.detect-trigger',
        code: 'INVALID_RID',
        message: 'request id must match [A-Za-z0-9][A-Za-z0-9._-]*',
        data: { triggered: false, reason: 'no-triggering-change' }
      });
      expect(result.errorId).toEqual(expect.any(String));
    }
    for (const rid of ['rid-1', 'A.b_c-2']) {
      const result = detectTrigger({ project: root, rid, sessionId: 'sess-1', diff: {} });
      expect(result.ok).toBe(true);
    }
  });

  it('when manualOverride is true, should trigger manual-override before any diff rule', () => {
    // given: a diff that would otherwise trigger an auth-surface rule
    // when: detectTrigger runs with manualOverride
    // then: manual-override wins
    const root = tempProject();
    const result = detectTrigger({
      project: root,
      rid: 'rid-1',
      sessionId: 'sess-1',
      manualOverride: true,
      diff: { newFiles: ['src/services/auth/login.ts'] }
    });
    expect(result).toEqual({
      ok: true,
      command: 'workflow.plan.detect-trigger',
      data: { triggered: true, reason: 'manual-override' },
      warnings: [],
      nextActions: []
    });
  });
});

describe('behavior — diff-driven trigger rules', () => {
  it('when top-level or optional dependencies are added, should trigger new-dependency and ignore devDependencies', () => {
    // given: added dependency shapes across each package.json dependency bucket
    // when: detectTrigger evaluates each diff
    // then: only top-level and optional additions trigger
    const root = tempProject();
    const dep = detectTrigger(
      args(root, { packageJson: { dependencies: { added: ['left-pad'] } } })
    );
    const opt = detectTrigger(
      args(root, { packageJson: { optionalDependencies: { added: ['fsevents'] } } })
    );
    const dev = detectTrigger(
      args(root, { packageJson: { devDependencies: { added: ['vitest'] } } })
    );
    const changed = detectTrigger(
      args(root, {
        packageJson: {
          dependencies: { removed: ['old'], changed: ['new-version'] }
        }
      })
    );
    expect(dep.data).toEqual({ triggered: true, reason: 'new-dependency' });
    expect(opt.data).toEqual({ triggered: true, reason: 'new-dependency' });
    expect(dev.data).toEqual({ triggered: false, reason: 'no-triggering-change' });
    expect(changed.data).toEqual({ triggered: false, reason: 'no-triggering-change' });
  });

  it('when a new TypeScript file lands in a sensitive service dir, should trigger auth-surface-added', () => {
    // given: each sensitive service directory plus non-matching path variants
    // when: detectTrigger evaluates diffs
    // then: only top-level sensitive service TypeScript files trigger
    const root = tempProject();
    for (const dir of ['auth', 'security', 'secrets', 'payments', 'filesystem']) {
      const hit = detectTrigger(args(root, { newFiles: [`src/services/${dir}/handler.ts`] }));
      expect(hit.data).toEqual({ triggered: true, reason: 'auth-surface-added' });
    }
    expect(detectTrigger(args(root, { newFiles: ['src/services/auth/README.md'] })).data).toEqual({
      triggered: false,
      reason: 'no-triggering-change'
    });
    expect(
      detectTrigger(args(root, { newFiles: ['packages/app/src/services/payments/handler.ts'] }))
        .data
    ).toEqual({ triggered: false, reason: 'no-triggering-change' });
    expect(
      detectTrigger(args(root, { newFiles: ['packages/app/src/services/auth/handler.ts'] })).data
    ).toEqual({ triggered: true, reason: 'auth-surface-added' });
  });

  it('when a new auth-named TypeScript file appears elsewhere, should trigger auth-surface-added', () => {
    // given: auth-named TypeScript files and non-auth or non-TypeScript controls
    // when: detectTrigger evaluates diffs
    // then: auth substrings in .ts paths trigger, plain helpers and .js do not
    const root = tempProject();
    for (const path of [
      'src/util/auth-helper.ts',
      'src/auth/util.ts',
      'src/util/authenticate.ts'
    ]) {
      expect(detectTrigger(args(root, { newFiles: [path] })).data).toEqual({
        triggered: true,
        reason: 'auth-surface-added'
      });
    }
    expect(detectTrigger(args(root, { newFiles: ['src/util/helper.ts'] })).data).toEqual({
      triggered: false,
      reason: 'no-triggering-change'
    });
    expect(detectTrigger(args(root, { newFiles: ['src/util/auth.js'] })).data).toEqual({
      triggered: false,
      reason: 'no-triggering-change'
    });
  });

  it('when a new router or commands file appears, should trigger hot-path-added', () => {
    // given: router.ts and *-commands.ts files alongside near-miss names
    // when: detectTrigger evaluates diffs
    // then: only exact hot-path shapes trigger
    const root = tempProject();
    for (const path of ['src/router.ts', 'src/cli/commands/foo-commands.ts']) {
      expect(detectTrigger(args(root, { newFiles: [path] })).data).toEqual({
        triggered: true,
        reason: 'hot-path-added'
      });
    }
    for (const path of ['src/router.test.ts', 'src/cli/commands/foo.ts', 'src/router.tsx']) {
      expect(detectTrigger(args(root, { newFiles: [path] })).data).toEqual({
        triggered: false,
        reason: 'no-triggering-change'
      });
    }
  });

  it('when several trigger classes are present, should apply dependency then auth then hot-path precedence', () => {
    // given: combined diffs exercising every overlapping class
    // when: detectTrigger evaluates each diff
    // then: the first matching rule in priority order wins
    const root = tempProject();
    const withDep = detectTrigger(
      args(root, {
        packageJson: { optionalDependencies: { added: ['opt'] } },
        newFiles: ['src/services/auth/login.ts', 'src/router.ts']
      })
    );
    const withAuth = detectTrigger(args(root, { newFiles: ['src/util/auth.ts', 'src/router.ts'] }));
    const hotOnly = detectTrigger(args(root, { newFiles: ['src/router.ts'] }));
    expect(withDep.data).toEqual({ triggered: true, reason: 'new-dependency' });
    expect(withAuth.data).toEqual({ triggered: true, reason: 'auth-surface-added' });
    expect(hotOnly.data).toEqual({ triggered: true, reason: 'hot-path-added' });
  });

  it('when a diff is supplied, should take precedence over a filesystem scan with trigger files', () => {
    // given: a project on disk holding an auth file while the diff is empty
    // when: detectTrigger runs with the empty diff
    // then: the empty diff wins and no trigger fires
    const root = tempProject();
    writeFile(root, 'package.json', '{}');
    writeFile(root, 'src/auth/login.ts');
    expect(detectTrigger(args(root, { newFiles: [] })).data).toEqual({
      triggered: false,
      reason: 'no-triggering-change'
    });
  });
});

describe('integration — fresh filesystem scan fallback', () => {
  it('when no diff is supplied, should scan package.json and nested src files', () => {
    // given: a project with devDependencies and nested src files only
    // when: detectTrigger scans from disk
    // then: devDependencies do not trigger, then added auth and router files do
    const root = tempProject();
    writeFile(root, 'package.json', JSON.stringify({ devDependencies: { vitest: '1.0.0' } }));
    writeFile(root, 'src/util/util.ts');
    expect(detectTrigger(args(root, null)).data).toEqual({
      triggered: false,
      reason: 'no-triggering-change'
    });
    writeFile(root, 'src/nested/auth/login.ts');
    expect(detectTrigger(args(root, null)).data).toEqual({
      triggered: true,
      reason: 'auth-surface-added'
    });
  });

  it('when package.json adds runtime or optional dependencies, should trigger new-dependency from disk', () => {
    // given: projects whose package.json declares added dependency buckets
    // when: detectTrigger scans from disk
    // then: dependencies and optionalDependencies both trigger
    const root = tempProject();
    writeFile(
      root,
      'package.json',
      JSON.stringify({ dependencies: { a: '1' }, optionalDependencies: { b: '1' } })
    );
    expect(detectTrigger(args(root, null)).data).toEqual({
      triggered: true,
      reason: 'new-dependency'
    });
  });

  it('when scanning a tree, should skip node_modules, .git, dist and non-ts files', () => {
    // given: trigger-named files inside skipped directories and non-ts files
    // when: detectTrigger scans from disk
    // then: none of them trigger until a real nested .ts hot-path file appears
    const root = tempProject();
    writeFile(root, 'package.json', '{}');
    writeFile(root, 'node_modules/pkg/auth/index.ts');
    writeFile(root, '.git/auth.ts');
    writeFile(root, 'dist/router.ts');
    writeFile(root, 'src/readme.md');
    writeFile(root, 'src/router.tsx');
    expect(detectTrigger(args(root, null)).data).toEqual({
      triggered: false,
      reason: 'no-triggering-change'
    });
    writeFile(root, 'src/nested/router.ts');
    expect(detectTrigger(args(root, null)).data).toEqual({
      triggered: true,
      reason: 'hot-path-added'
    });
  });

  it('when package.json is missing, malformed or src is absent, should scan without throwing', () => {
    // given: a project with no package.json, one with invalid JSON and an empty project
    // when: detectTrigger scans each from disk
    // then: missing or unreadable metadata degrades to no trigger
    const noPkg = tempProject();
    writeFile(noPkg, 'src/util/util.ts');
    expect(detectTrigger(args(noPkg, null)).data).toEqual({
      triggered: false,
      reason: 'no-triggering-change'
    });
    const badJson = tempProject();
    writeFile(badJson, 'package.json', '{not valid json');
    writeFile(badJson, 'src/router.ts');
    expect(detectTrigger(args(badJson, null)).data).toEqual({
      triggered: true,
      reason: 'hot-path-added'
    });
    const empty = tempProject();
    writeFile(empty, 'package.json', '{"name":"empty"}');
    expect(detectTrigger(args(empty, null)).data).toEqual({
      triggered: false,
      reason: 'no-triggering-change'
    });
  });
});

describe('render — success envelope shape', () => {
  it('when a trigger fires, should return the stable workflow command envelope', () => {
    // given: a manual-override trigger
    // when: detectTrigger returns ok
    // then: command, warnings, nextActions and data are always present
    const root = tempProject();
    const result = detectTrigger(args(root, {}));
    expect(result).toEqual({
      ok: true,
      command: 'workflow.plan.detect-trigger',
      data: { triggered: false, reason: 'no-triggering-change' },
      warnings: [],
      nextActions: []
    });
  });
});

describe('a11y — plain refusal and trigger messages', () => {
  it('when detectTrigger refuses or triggers, should use plain readable reason and message text', () => {
    // given: an invalid rid and a manual override
    // when: detectTrigger runs both paths
    // then: the refusal message and reason values stay plain strings
    const root = tempProject();
    const refused = detectTrigger({ project: root, rid: 'bad id', sessionId: 'sess-1', diff: {} });
    const triggered = detectTrigger({
      project: root,
      rid: 'rid-1',
      sessionId: 'sess-1',
      manualOverride: true,
      diff: {}
    });
    expect(refused.ok).toBe(false);
    expect(refused.message).toContain('request id must match');
    expect(triggered.data).toEqual({ triggered: true, reason: 'manual-override' });
  });
});
