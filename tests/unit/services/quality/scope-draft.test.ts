// tests/unit/services/quality/scope-draft.test.ts
//
// Slice A: release-scope draft generation over a real throwaway git repository.

import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { buildDraftScope } from '../../../../src/services/quality/quality-scope-io.js';
import { loadQualityConfig } from '../../../../src/services/quality/quality-config.js';
import {
  QualityInputError,
  type ManifestRoute
} from '../../../../src/services/quality/quality-types.js';

const now = new Date('2026-12-12T01:00:00.000Z');

function writeJson(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function route(routeName: string, sourceFile: string): ManifestRoute {
  return { route: routeName, sourceFile, line: 1 };
}

describe('release scope draft', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-draft-');

  function git(root: string, args: string[]): string {
    return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true });
  }

  function initRepo(root: string): { base: string; head: string } {
    git(root, ['init', '--quiet']);
    git(root, ['config', 'user.email', 'rd@peaks.invalid']);
    git(root, ['config', 'user.name', 'Quality Fixture']);
    git(root, ['config', 'commit.gpgsign', 'false']);
    mkdirSync(join(root, 'src/pages'), { recursive: true });
    writeFileSync(join(root, 'src/pages/home.tsx'), 'export default 1;\n', 'utf8');
    git(root, ['add', '.']);
    git(root, ['commit', '--quiet', '-m', 'base']);
    const base = git(root, ['rev-parse', 'HEAD']).trim();
    writeFileSync(join(root, 'src/pages/beta.tsx'), 'export default 2;\n', 'utf8');
    git(root, ['add', '.']);
    git(root, ['commit', '--quiet', '-m', 'head']);
    const head = git(root, ['rev-parse', 'HEAD']).trim();
    return { base, head };
  }

  it('when the draft sees a new route with no ticket, should block it', () => {
    // given: a real git diff that adds a page, and empty ticket files
    // when: the draft is generated
    // then: the new route is blocked and the scope stays unconfirmed
    const root = ws().path;
    const { base, head } = initRepo(root);
    writeJson(join(root, '.peaks/quality/base-manifest.json'), {
      buildId: 'base',
      commit: base,
      routes: [route('/home', 'src/pages/home.tsx')]
    });
    writeJson(join(root, '.peaks/quality/build-manifest.json'), {
      buildId: 'head',
      commit: head,
      routes: [route('/home', 'src/pages/home.tsx'), route('/beta/invite', 'src/pages/beta.tsx')]
    });
    writeJson(join(root, '.peaks/quality/requirements.json'), []);
    writeJson(join(root, '.peaks/quality/bugs.json'), []);
    writeJson(join(root, '.peaks/quality/config.json'), {
      buildManifestPath: '.peaks/quality/build-manifest.json',
      baseManifestPath: '.peaks/quality/base-manifest.json',
      requirementsPath: '.peaks/quality/requirements.json',
      bugsPath: '.peaks/quality/bugs.json'
    });
    const scope = buildDraftScope({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: 'rel-1',
      now
    });
    const beta = scope.routeDecisions.find((entry) => entry.route === '/beta/invite');
    expect(beta?.decision).toBe('blocked');
    expect(scope.frozenBy).toBeNull();
    expect(scope.scopeHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('when a ticket source is unavailable, should refuse to guess', () => {
    // given: a config with no bug source
    // when: the draft is requested
    // then: it is not-run, never a guessed classification
    const root = ws().path;
    writeJson(join(root, '.peaks/quality/config.json'), {
      buildManifestPath: '.peaks/quality/build-manifest.json',
      baseManifestPath: '.peaks/quality/base-manifest.json',
      requirementsPath: '.peaks/quality/requirements.json'
    });
    const error = (() => {
      try {
        buildDraftScope({
          projectRoot: root,
          config: loadQualityConfig(root),
          releaseId: 'rel-1',
          now
        });
        return null;
      } catch (caught) {
        return caught as QualityInputError;
      }
    })();
    expect(error?.code).toBe('QUALITY_SCOPE_SOURCE_UNAVAILABLE');
  });

  it('when a source status is unknown, should refuse the status', () => {
    // given: a requirement whose status is not accepted/unaccepted
    // when: the ticket file is parsed
    // then: the check is not-run rather than guessing
    const root = ws().path;
    const { base, head } = initRepo(root);
    writeJson(join(root, '.peaks/quality/base-manifest.json'), {
      buildId: 'base',
      commit: base,
      routes: [route('/home', 'src/pages/home.tsx')]
    });
    writeJson(join(root, '.peaks/quality/build-manifest.json'), {
      buildId: 'head',
      commit: head,
      routes: [route('/home', 'src/pages/home.tsx')]
    });
    writeJson(join(root, '.peaks/quality/requirements.json'), [
      { id: 'R-1', status: 'maybe', routes: ['/home'] }
    ]);
    writeJson(join(root, '.peaks/quality/bugs.json'), []);
    writeJson(join(root, '.peaks/quality/config.json'), {
      buildManifestPath: '.peaks/quality/build-manifest.json',
      baseManifestPath: '.peaks/quality/base-manifest.json',
      requirementsPath: '.peaks/quality/requirements.json',
      bugsPath: '.peaks/quality/bugs.json'
    });
    const error = (() => {
      try {
        buildDraftScope({
          projectRoot: root,
          config: loadQualityConfig(root),
          releaseId: 'rel-1',
          now
        });
        return null;
      } catch (caught) {
        return caught as QualityInputError;
      }
    })();
    expect(error?.code).toBe('QUALITY_SCOPE_STATUS_UNKNOWN');
  });
});
