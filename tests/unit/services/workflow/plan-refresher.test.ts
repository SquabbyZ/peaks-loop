// tests/unit/services/workflow/plan-refresher.test.ts
//
// Deterministic security-test-plan and perf-baseline refresh: dry-run bodies
// and hashes, apply writes with parent containment, symlink-escape refusals and
// the refresh envelope shape.
//
// Dimensions: behavior, integration, render, a11y.

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { getSessionDir } from '../../../../src/services/session/getSessionDir.js';
import {
  buildPerfPlanBody,
  buildSecurityPlanBody
} from '../../../../src/services/workflow/plan-body-builders.js';
import { normalizePlanBody } from '../../../../src/services/workflow/plan-reader.js';
import {
  hashBody,
  refreshPlan,
  renderPlanBody
} from '../../../../src/services/workflow/plan-refresher.js';

declareDimensions('tests/unit/services/workflow/plan-refresher.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SID = '2026-01-01-plan-refresh';
const roots: string[] = [];
const links: string[] = [];

function tempDir(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function targetOf(root: string, file: string): string {
  return join(getSessionDir(root, SID), 'qa', file);
}

afterEach(() => {
  for (const link of links.splice(0)) {
    try {
      rmSync(link, { recursive: true, force: true });
    } catch {
      // the link may already be gone with its project root
    }
  }
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('(behavior) dry-run refresh', () => {
  it('when apply is false for security, should return the would-be body and hash without writing', () => {
    // given: a temporary project and no session directory yet
    // when: refreshPlan runs in dry-run mode for the security plan
    // then: the envelope returns the body, hash and target path but writes nothing
    const root = tempDir('peaks-plan-refresh-');
    const result = refreshPlan({ type: 'security', project: root, sessionId: SID, apply: false });
    expect(result.ok).toBe(true);
    expect(result.command).toBe('workflow.plan.refresh');
    expect(result.data).toMatchObject({
      type: 'security',
      writtenFiles: [],
      wouldWrite: [targetOf(root, 'security-test-plan.md')],
      dryRun: true
    });
    expect(result.data.bodyPreview).toContain('# Security Test Plan (project-level)');
    expect(result.data.hash).toBe(hashBody(result.data.bodyPreview));
    expect(Number.isNaN(Date.parse(result.data.refreshedAt))).toBe(false);
    expect(existsSync(targetOf(root, 'security-test-plan.md'))).toBe(false);
  });

  it('when apply is false for perf, should build the perf body and mark the dry run', () => {
    // given: a temporary project with one command module
    // when: refreshPlan runs in dry-run mode for the perf plan
    // then: the perf body preview is returned and nothing is written
    const root = tempDir('peaks-plan-refresh-');
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'demo' }), 'utf8');
    const result = refreshPlan({ type: 'perf', project: root, sessionId: SID, apply: false });
    expect(result.ok).toBe(true);
    expect(result.data.type).toBe('perf');
    expect(result.data.wouldWrite).toEqual([targetOf(root, 'perf-baseline.md')]);
    expect(result.data.bodyPreview).toBe(buildPerfPlanBody(root));
    expect(result.data.hash).toBe(hashBody(result.data.bodyPreview));
    expect(result.data.dryRun).toBe(true);
  });

  it('when renderPlanBody is asked for either plan type, should delegate to the matching builder', () => {
    // given: an empty temporary project
    // when: renderPlanBody is called for security and perf
    // then: each body is byte-identical to the public builder
    const root = tempDir('peaks-plan-refresh-');
    expect(renderPlanBody({ type: 'security', project: root })).toBe(buildSecurityPlanBody(root));
    expect(renderPlanBody({ type: 'perf', project: root })).toBe(buildPerfPlanBody(root));
  });

  it('when hashBody normalizes a body, should hash sorted non-blank lines deterministically', () => {
    // given: two bodies differing only by line order, blank lines and padding
    // when: hashBody hashes both
    // then: both produce the same hash while a different body does not
    const first = hashBody('b\n\na\n');
    const second = hashBody('  a  \r\n b');
    expect(first).toBe(second);
    expect(first).not.toBe(hashBody('a\nc'));
    expect(first).toHaveLength(12);
  });
});

describe('(integration) apply writes with parent containment', () => {
  it('when apply is true and the parent is fresh, should create directories and write the security plan', () => {
    // given: an existing project directory with no session folders
    // when: refreshPlan applies the security plan
    // then: parent directories are created and the file matches the preview
    const root = tempDir('peaks-plan-refresh-');
    mkdirSync(root, { recursive: true });
    const result = refreshPlan({ type: 'security', project: root, sessionId: SID, apply: true });
    expect(result.ok).toBe(true);
    const target = targetOf(root, 'security-test-plan.md');
    expect(result.data.writtenFiles).toEqual([target]);
    expect(result.data.wouldWrite).toEqual([]);
    expect(result.data.dryRun).toBe(false);
    expect(readFileSync(target, 'utf8')).toBe(result.data.bodyPreview);
    expect(result.data.refreshedAt).toBe(statSync(target).mtime.toISOString());
  });

  it('when the parent directory already exists, should overwrite the perf plan and report its mtime', () => {
    // given: an existing qa directory holding an older perf plan
    // when: refreshPlan applies the perf plan
    // then: the existing file is overwritten and refreshedAt reflects the on-disk mtime
    const root = tempDir('peaks-plan-refresh-');
    const target = targetOf(root, 'perf-baseline.md');
    mkdirSync(join(target, '..'), { recursive: true });
    writeFileSync(target, 'old content', 'utf8');
    const result = refreshPlan({ type: 'perf', project: root, sessionId: SID, apply: true });
    expect(result.ok).toBe(true);
    expect(result.data.writtenFiles).toEqual([target]);
    expect(readFileSync(target, 'utf8')).toBe(buildPerfPlanBody(root));
    expect(result.data.refreshedAt).toBe(statSync(target).mtime.toISOString());
  });

  it('when the project root cannot be resolved, should fail with SYMLINK_ESCAPE and keep dry-run data', () => {
    // given: a project path that does not exist
    // when: refreshPlan tries to apply the security plan
    // then: the envelope fails with SYMLINK_ESCAPE, empty writes and the computed preview
    const missing = join(tempDir('peaks-plan-refresh-'), 'does-not-exist');
    const result = refreshPlan({ type: 'security', project: missing, sessionId: SID, apply: true });
    expect(result.ok).toBe(false);
    expect(result.code).toBe('SYMLINK_ESCAPE');
    expect(result.message).toContain('cannot resolve project root');
    expect(result.data.type).toBe('security');
    expect(result.data.writtenFiles).toEqual([]);
    expect(result.data.wouldWrite).toEqual([targetOf(missing, 'security-test-plan.md')]);
    expect(result.data.dryRun).toBe(true);
    expect(result.data.bodyPreview).toContain('# Security Test Plan');
    expect(result.data.hash).toBe(hashBody(result.data.bodyPreview));
  });

  it('when a session directory symlink points outside the project, should refuse to write', () => {
    // given: a project whose session directory is a junction to an outside folder
    // when: refreshPlan applies the security plan
    // then: the escape is refused and nothing is written outside the project
    const root = tempDir('peaks-plan-refresh-');
    const outside = tempDir('peaks-plan-outside-');
    const runtimeDir = join(root, '.peaks', '_runtime');
    mkdirSync(runtimeDir, { recursive: true });
    const link = join(runtimeDir, SID);
    symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
    links.push(link);
    const result = refreshPlan({ type: 'security', project: root, sessionId: SID, apply: true });
    expect(result.ok).toBe(false);
    expect(result.code).toBe('SYMLINK_ESCAPE');
    expect(result.message).toContain('resolved path escapes project root');
    expect(result.nextActions[0]).toContain('symlinks that escape the project root');
    expect(result.data.writtenFiles).toEqual([]);
    expect(existsSync(join(outside, 'qa', 'security-test-plan.md'))).toBe(false);
  });

  it('when a symlink parent points at the project root itself, should accept containment', () => {
    // given: a session directory junction pointing at the project root itself
    // when: refreshPlan applies the perf plan
    // then: containment accepts the root-resolving parent and writes the file
    const root = tempDir('peaks-plan-refresh-');
    const runtimeDir = join(root, '.peaks', '_runtime');
    mkdirSync(runtimeDir, { recursive: true });
    const link = join(runtimeDir, SID);
    symlinkSync(root, link, process.platform === 'win32' ? 'junction' : 'dir');
    links.push(link);
    const result = refreshPlan({ type: 'perf', project: root, sessionId: SID, apply: true });
    expect(result.ok).toBe(true);
    expect(existsSync(join(root, 'qa', 'perf-baseline.md'))).toBe(true);
  });
});

describe('(render) refresh envelope and body shape', () => {
  it('when a dry run succeeds, should return precisely the documented data fields', () => {
    // given: an empty temporary project
    // when: refreshPlan runs in dry-run mode
    // then: the data object carries exactly the eight refresh fields
    const root = tempDir('peaks-plan-refresh-');
    const result = refreshPlan({ type: 'perf', project: root, sessionId: SID, apply: false });
    expect(Object.keys(result.data).sort()).toEqual([
      'bodyPreview',
      'dryRun',
      'hash',
      'refreshedAt',
      'type',
      'wouldWrite',
      'writtenFiles'
    ]);
    expect(result.warnings).toEqual([]);
    expect(result.nextActions).toEqual([]);
  });

  it('when normalizePlanBody is re-exported, should sort and collapse lines', () => {
    // given: a body with unsorted lines, blank lines and padding
    // when: the re-exported normalizer runs
    // then: only sorted trimmed non-empty lines remain
    expect(normalizePlanBody('b\n\n  a \nc\n')).toBe('a\nb\nc');
  });
});

describe('(a11y) refusal messages for operators', () => {
  it('when the project root is missing on apply, should offer a root inspection action', () => {
    // given: a missing project root path
    // when: refreshPlan attempts to apply
    // then: the next action tells the operator to inspect the project root
    const missing = join(tempDir('peaks-plan-refresh-'), 'missing-root');
    const result = refreshPlan({ type: 'perf', project: missing, sessionId: SID, apply: true });
    expect(result.ok).toBe(false);
    expect(result.nextActions).toEqual([
      'Inspect the project root for symlinks that escape the filesystem'
    ]);
  });

  it('when a parent symlink escapes the project, should explain how to fix the chain', () => {
    // given: a session directory junction pointing outside the project
    // when: refreshPlan attempts to apply
    // then: the next action tells the operator to inspect the parent chain for escaping symlinks
    const root = tempDir('peaks-plan-refresh-');
    const outside = tempDir('peaks-plan-outside-');
    const runtimeDir = join(root, '.peaks', '_runtime');
    mkdirSync(runtimeDir, { recursive: true });
    const link = join(runtimeDir, SID);
    symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
    links.push(link);
    const result = refreshPlan({ type: 'perf', project: root, sessionId: SID, apply: true });
    expect(result.ok).toBe(false);
    expect(result.nextActions).toEqual([
      'Inspect the parent directory chain for symlinks that escape the project root'
    ]);
    expect(result.errorId).toBeTruthy();
  });
});
