// tests/unit/services/audit-independent/security-audit-service.test.ts
//
// Behaviour + branch coverage for the independent security-audit service:
// the five detect states (handoff-missing, template-missing, dispatch-failed,
// envelope-malformed, ready), every dispatch-error formatting branch, the
// declaration-missing refusal, and the full runSecurityAudit write path with
// real temp projects.
//
// Dimensions covered: behavior, integration, render, a11y.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  detectSecurityAudit,
  runSecurityAudit,
  type SecurityAuditEnvelope
} from '../../../../src/services/audit-independent/security-audit-service.js';

declareDimensions('tests/unit/services/audit-independent/security-audit-service.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SID = '2026-12-23-session-security';
const RID = 'rid-security-a';
const GENERATED_AT = '2026-12-23T00:00:00.000Z';
const BODY = '# PRD handoff\n\n## Scope\naudit me\n';
const VALID_ENVELOPE: SecurityAuditEnvelope = { verdict: 'pass', violations: [], summary: 'clean' };
const BLOCK_ENVELOPE: SecurityAuditEnvelope = {
  verdict: 'block',
  summary: 'two issues',
  violations: [
    { dimension: 'auth', severity: 'CRITICAL', file: 'src/a.ts', line: 12, hint: 'check token' },
    { dimension: 'input', severity: 'HIGH', file: 'src/b.ts', line: 3, hint: 'validate' }
  ]
};
const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function workspace(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-security-audit-'));
  roots.push(root);
  return root;
}

function writeText(root: string, rel: string, text: string): string {
  const path = join(root, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, 'utf8');
  return path;
}

function shaOf(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function putHandoff(root: string, rid: string | null = RID): void {
  const name = rid === null ? 'handoff.md' : `handoff-${rid}.md`;
  const raw = ['---', `sha256: ${shaOf(BODY)}`, 'schemaVersion: 2', '---', BODY].join('\n');
  writeText(root, join('.peaks', '_runtime', SID, 'prd', name), raw);
}

function putTemplate(root: string): void {
  writeText(root, join('.peaks', 'project-scan', 'security-template.md'), '# Security template\n');
}

function readyRoot(rid: string | null = RID): string {
  const root = workspace();
  putHandoff(root, rid);
  putTemplate(root);
  return root;
}

function putJudgedFile(root: string, rel = 'src/a.ts', content = 'export const a = 1;\n'): string {
  return writeText(root, rel, content);
}

describe('Scenario: behavior — the five detect states', () => {
  it('when no handoff or rid exists, should report handoff-missing unvalidated', () => {
    // given: an empty project root with no rid and no envelope
    // when: detectSecurityAudit runs
    // then: the refusal names handoff.md, notes no rid and claims no validation
    const root = workspace();
    const result = detectSecurityAudit({ projectRoot: root, sessionId: SID });
    expect(result.state).toBe('handoff-missing');
    expect(result.handoffPresent).toBe(false);
    expect(result.templatePresent).toBe(false);
    expect(result.warnings.join('\n')).toContain('peaks-prd handoff not found under');
    expect(result.warnings.join('\n')).toContain('No --rid was supplied');
    expect(result.nextActions.join('\n')).toContain('The only handoff path probed was:');
    expect(result.nextActions.join('\n')).toContain('peaks-security-audit cannot start');
    expect(result.nextActions.join('\n')).not.toContain('passed validation');
  });

  it('when a rid and valid envelope exist without a handoff, should say validation passed', () => {
    // given: an empty project root with a rid and a valid envelope
    // when: detectSecurityAudit runs
    // then: the refusal names the scoped handoff and states the envelope passed
    const root = workspace();
    const result = detectSecurityAudit({
      projectRoot: root,
      sessionId: SID,
      requestId: RID,
      envelope: VALID_ENVELOPE
    });
    expect(result.state).toBe('handoff-missing');
    const actions = result.nextActions.join('\n');
    expect(actions).toContain('The audit envelope passed validation (isSecurityAuditEnvelope)');
    expect(actions).toContain(`Missing peaks-prd handoff:`);
    expect(actions).toContain(`handoff-${RID}.md`);
    expect(actions).toContain(`--rid ${RID}`);
    expect(result.warnings.join('\n')).not.toContain('No --rid was supplied');
  });

  it('when a rid and malformed envelope exist without a handoff, should not claim validation', () => {
    // given: an empty project root with a rid and an invalid envelope shape
    // when: detectSecurityAudit runs
    // then: the validation sentence is absent because the envelope failed
    const root = workspace();
    const result = detectSecurityAudit({
      projectRoot: root,
      sessionId: SID,
      requestId: RID,
      envelope: { verdict: 'maybe' }
    });
    expect(result.state).toBe('handoff-missing');
    expect(result.nextActions.join('\n')).not.toContain('passed validation');
  });

  it('when the handoff exists but the template is missing, should report template-missing', () => {
    // given: a project with the scoped handoff and no security template
    // when: detectSecurityAudit runs with the rid
    // then: the warning names the template path and next actions bootstrap it
    const root = workspace();
    putHandoff(root);
    const result = detectSecurityAudit({ projectRoot: root, sessionId: SID, requestId: RID });
    expect(result.state).toBe('template-missing');
    expect(result.handoffPresent).toBe(true);
    expect(result.templatePresent).toBe(false);
    expect(result.warnings[0]).toContain('security-template.md not found at');
    expect(result.nextActions.join('\n')).toContain('peaks project template init');
    expect(result.nextActions.join('\n')).toContain('peaks-security-audit cannot start');
  });

  it('when both handoff and template exist, should report ready with empty lists', () => {
    // given: a ready rid-scoped project and a ready bare-handoff project
    // when: detectSecurityAudit runs with and without a rid
    // then: both report ready with no warnings or next actions
    const scoped = readyRoot();
    const withRid = detectSecurityAudit({
      projectRoot: scoped,
      sessionId: SID,
      requestId: RID,
      envelope: VALID_ENVELOPE
    });
    expect(withRid).toEqual({
      state: 'ready',
      handoffPresent: true,
      templatePresent: true,
      warnings: [],
      nextActions: []
    });
    const bare = readyRoot(null);
    const withoutRid = detectSecurityAudit({ projectRoot: bare, sessionId: SID });
    expect(withoutRid.state).toBe('ready');
    expect(withoutRid.handoffPresent).toBe(true);
  });

  it('when the envelope is malformed on a ready project, should report envelope-malformed', () => {
    // given: a ready project and envelopes failing each shape check
    // when: detectSecurityAudit runs for each bad envelope
    // then: every one reports envelope-malformed with the expected warning
    const root = readyRoot();
    const badEnvelopes: unknown[] = [
      null,
      { verdict: 'maybe', violations: [], summary: 'x' },
      { verdict: 'pass', violations: 'not-array', summary: 'x' },
      { verdict: 'pass', violations: [], summary: 7 },
      { verdict: 'pass', violations: [{ dimension: 'auth' }], summary: 'x' },
      { verdict: 'pass', violations: [null], summary: 'x' },
      {
        verdict: 'pass',
        violations: [{ dimension: 'a', severity: 'HIGH', file: 'f', line: NaN, hint: 'h' }],
        summary: 'x'
      }
    ];
    for (const envelope of badEnvelopes) {
      const result = detectSecurityAudit({
        projectRoot: root,
        sessionId: SID,
        requestId: RID,
        envelope
      });
      expect(result.state, JSON.stringify(envelope)).toBe('envelope-malformed');
      expect(result.warnings.join('\n')).toContain('expected { verdict, violations, summary }');
      expect(result.nextActions.join('\n')).toContain('file a bug at the peaks-loop repo');
    }
  });
});

describe('Scenario: render — dispatch errors format every value shape', () => {
  it('when dispatchError is an Error or string, should use its message or text', () => {
    // given: a ready project and Error and string dispatch failures
    // when: detectSecurityAudit runs for each
    // then: dispatch-failed carries the exact message and fallback actions
    const root = readyRoot();
    const errorResult = detectSecurityAudit({
      projectRoot: root,
      sessionId: SID,
      requestId: RID,
      dispatchError: new Error('boom')
    });
    expect(errorResult.state).toBe('dispatch-failed');
    expect(errorResult.handoffPresent).toBe(true);
    expect(errorResult.templatePresent).toBe(true);
    expect(errorResult.warnings).toEqual(['Audit dispatch failed: boom']);
    expect(errorResult.nextActions.join('\n')).toContain('security-audit-dispatch-failed');
    expect(errorResult.nextActions.join('\n')).toContain('inline LLM review');
    const stringResult = detectSecurityAudit({
      projectRoot: root,
      sessionId: SID,
      requestId: RID,
      dispatchError: 'plain failure'
    });
    expect(stringResult.state).toBe('dispatch-failed');
    expect(stringResult.warnings).toEqual(['Audit dispatch failed: plain failure']);
  });

  it('when dispatchError is a plain object, should serialize it as JSON', () => {
    // given: a ready project and an object dispatch error
    // when: detectSecurityAudit runs
    // then: the warning contains the JSON serialization
    const root = readyRoot();
    const result = detectSecurityAudit({
      projectRoot: root,
      sessionId: SID,
      requestId: RID,
      dispatchError: { code: 7, detail: 'bad' }
    });
    expect(result.state).toBe('dispatch-failed');
    expect(result.warnings).toEqual(['Audit dispatch failed: {"code":7,"detail":"bad"}']);
  });

  it('when dispatchError cannot be serialized, should fall back to [unserializable]', () => {
    // given: a ready project and function and circular-object errors
    // when: detectSecurityAudit runs for each
    // then: both report the [unserializable] fallback
    const root = readyRoot();
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    for (const error of [(): void => undefined, circular]) {
      const result = detectSecurityAudit({
        projectRoot: root,
        sessionId: SID,
        requestId: RID,
        dispatchError: error
      });
      expect(result.state).toBe('dispatch-failed');
      expect(result.warnings).toEqual(['Audit dispatch failed: [unserializable]']);
    }
  });
});

describe('Scenario: integration — runSecurityAudit writes the artifact only when ready', () => {
  it('when the handoff is missing, should return the probe without writing', () => {
    // given: an empty project root and a judged path that also does not exist
    // when: runSecurityAudit runs with a valid envelope
    // then: it reports handoff-missing and writes nothing
    const root = workspace();
    const result = runSecurityAudit({
      projectRoot: root,
      sessionId: SID,
      rid: RID,
      generatedAt: GENERATED_AT,
      judgedPaths: ['src/a.ts'],
      envelope: VALID_ENVELOPE
    });
    expect(result.detect.state).toBe('handoff-missing');
    expect(result.artifactPath).toBeNull();
    expect(result.violationsCount).toBe(0);
    expect(result.verdict).toBeNull();
  });

  it('when no judged paths are supplied, should refuse with declaration-missing', () => {
    // given: a ready project and an empty judged-paths list
    // when: runSecurityAudit runs with a valid envelope
    // then: the declaration refusal replaces the ready probe and nothing is written
    const root = readyRoot();
    const result = runSecurityAudit({
      projectRoot: root,
      sessionId: SID,
      rid: RID,
      generatedAt: GENERATED_AT,
      judgedPaths: [],
      envelope: VALID_ENVELOPE
    });
    expect(result.detect.state).toBe('declaration-missing');
    expect(result.detect.warnings.join('\n')).toContain('declaration-empty: no judged paths');
    expect(result.detect.warnings.join('\n')).toContain('judged declaration is not buildable');
    expect(result.detect.nextActions.join('\n')).toContain('--judged');
    expect(result.artifactPath).toBeNull();
    expect(result.verdict).toBeNull();
  });

  it('when a judged path is missing, should refuse with declaration-missing naming it', () => {
    // given: a ready project and a judged path absent from the tree
    // when: runSecurityAudit runs with a valid envelope
    // then: the refusal code names the missing declared path
    const root = readyRoot();
    const result = runSecurityAudit({
      projectRoot: root,
      sessionId: SID,
      rid: RID,
      generatedAt: GENERATED_AT,
      judgedPaths: ['src/missing.ts'],
      envelope: VALID_ENVELOPE
    });
    expect(result.detect.state).toBe('declaration-missing');
    expect(result.detect.warnings.join('\n')).toContain('declared-path-missing');
    expect(result.detect.warnings.join('\n')).toContain('src/missing.ts');
    expect(result.artifactPath).toBeNull();
  });

  it('when the envelope is omitted on a ready project, should return ready without writing', () => {
    // given: a ready project with an existing judged file and no envelope
    // when: runSecurityAudit runs
    // then: the probe is ready but no artifact path is returned
    const root = readyRoot();
    putJudgedFile(root);
    const result = runSecurityAudit({
      projectRoot: root,
      sessionId: SID,
      rid: RID,
      generatedAt: GENERATED_AT,
      judgedPaths: ['src/a.ts']
    });
    expect(result.detect.state).toBe('ready');
    expect(result.artifactPath).toBeNull();
    expect(result.violationsCount).toBe(0);
    expect(result.verdict).toBeNull();
  });

  it('when ready with a clean envelope, should write the artifact with the declaration', () => {
    // given: a ready project with a judged file and a pass envelope
    // when: runSecurityAudit runs
    // then: the artifact exists and carries summary, hash and judged declaration
    const root = readyRoot();
    const filePath = putJudgedFile(root);
    const result = runSecurityAudit({
      projectRoot: root,
      sessionId: SID,
      rid: RID,
      generatedAt: GENERATED_AT,
      judgedPaths: ['src/a.ts'],
      envelope: VALID_ENVELOPE
    });
    expect(result.detect.state).toBe('ready');
    expect(result.artifactPath).toBe(
      join(root, '.peaks', '_runtime', SID, 'audit', `security-${RID}.md`)
    );
    expect(existsSync(result.artifactPath as string)).toBe(true);
    const body = readFileSync(result.artifactPath as string, 'utf8');
    expect(body).toContain('## Summary');
    expect(body).toContain('clean');
    expect(body).toContain(`handoffHash: ${shaOf(BODY)}`);
    expect(body).toContain('verdict: pass');
    expect(body).toContain('CRITICAL: 0');
    expect(body).toContain('- (none)');
    expect(body).toContain('## Judged content');
    expect(body).toContain('"path":"src/a.ts"');
    expect(body).toContain(`"sha256":"${shaOf(readFileSync(filePath, 'utf8'))}"`);
    expect(result.violationsCount).toBe(0);
    expect(result.verdict).toBe('pass');
  });

  it('when the envelope carries violations, should count them and render required fixes', () => {
    // given: a ready project and a block envelope with CRITICAL and HIGH findings
    // when: runSecurityAudit runs
    // then: the artifact counts CRITICAL findings and lists each required fix
    const root = readyRoot();
    putJudgedFile(root);
    const result = runSecurityAudit({
      projectRoot: root,
      sessionId: SID,
      rid: RID,
      generatedAt: GENERATED_AT,
      judgedPaths: ['src/a.ts'],
      envelope: BLOCK_ENVELOPE
    });
    expect(result.violationsCount).toBe(2);
    expect(result.verdict).toBe('block');
    const body = readFileSync(result.artifactPath as string, 'utf8');
    expect(body).toContain('## Required fixes');
    expect(body).toContain('- [CRITICAL] auth @ src/a.ts:12 — check token');
    expect(body).toContain('- [HIGH] input @ src/b.ts:3 — validate');
    expect(body).toContain('CRITICAL: 1');
    expect(body).toContain('verdict: block');
  });

  it('when a dispatch error accompanies a valid envelope, should return dispatch-failed', () => {
    // given: a ready project with a judged file, a valid envelope and a dispatch error
    // when: runSecurityAudit runs
    // then: the dispatch probe wins and no artifact is written
    const root = readyRoot();
    putJudgedFile(root);
    const result = runSecurityAudit({
      projectRoot: root,
      sessionId: SID,
      rid: RID,
      generatedAt: GENERATED_AT,
      judgedPaths: ['src/a.ts'],
      dispatchError: 'boom',
      envelope: VALID_ENVELOPE
    });
    expect(result.detect.state).toBe('dispatch-failed');
    expect(result.detect.warnings).toEqual(['Audit dispatch failed: boom']);
    expect(result.artifactPath).toBeNull();
    expect(result.violationsCount).toBe(0);
    expect(result.verdict).toBeNull();
  });
});
