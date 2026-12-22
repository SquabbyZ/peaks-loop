// tests/unit/services/audit-independent/perf-audit-service-detect.test.ts
//
// Five-state detector coverage for `detectPerfAudit`: all five states, the
// envelope-validated measurement on the handoff-missing refusal, both requestId
// branches, and every formatting branch for an unknown dispatch error.
//
// Dimensions covered:
//   - behavior:    state selection and warning/nextAction content
//   - integration: real temp projects with handoff and template files
//   - render:      exact refusal and degradation messages
//   - a11y:        typed state and readable next actions
//
// Omitted: none.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { detectPerfAudit } from '../../../../src/services/audit-independent/perf-audit-service-detect.js';

declareDimensions('tests/unit/services/audit-independent/perf-audit-service-detect.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SID = '2026-12-22-perf-detect';
const RID = 'rid-perf-detect';
const VALID_ENVELOPE = { verdict: 'pass', violations: [], summary: 'clean' };

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function workspace(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-perf-detect-'));
  roots.push(root);
  return root;
}

function writeText(root: string, rel: string, text: string): void {
  const path = join(root, rel);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text, 'utf8');
}

function putHandoff(root: string, rid: string | null = RID): void {
  const name = rid === null ? 'handoff.md' : `handoff-${rid}.md`;
  writeText(root, join('.peaks', '_runtime', SID, 'prd', name), '# handoff\n');
}

function putTemplate(root: string): void {
  writeText(root, join('.peaks', 'project-scan', 'perf-template.md'), '# perf template\n');
}

function readyRoot(): string {
  const root = workspace();
  putHandoff(root);
  putTemplate(root);
  return root;
}

describe('Scenario: behavior — handoff-missing refusal measures the envelope', () => {
  it('when no handoff and no requestId or envelope exist, should report handoff-missing unvalidated', () => {
    // given: an empty project root, no rid and no envelope
    // when: detectPerfAudit runs
    // then: the refusal names the bare path, asks for --rid and claims no validation
    const root = workspace();
    const result = detectPerfAudit({ projectRoot: root, sessionId: SID });
    expect(result.state).toBe('handoff-missing');
    expect(result.handoffPresent).toBe(false);
    expect(result.templatePresent).toBe(false);
    expect(result.warnings.join('\n')).toContain('handoff.md');
    expect(result.warnings.join('\n')).toContain('No --rid was supplied');
    expect(result.nextActions.join('\n')).not.toContain('passed validation');
    expect(result.nextActions.join('\n')).toContain('--rid <request-id>');
    expect(result.nextActions.join('\n')).toContain('The only handoff path probed was:');
  });

  it('when a rid and valid envelope are supplied without a handoff, should state the envelope passed', () => {
    // given: an empty project root with a rid and a valid envelope
    // when: detectPerfAudit runs
    // then: the refusal names the scoped path and states validation passed
    const root = workspace();
    const result = detectPerfAudit({
      projectRoot: root,
      sessionId: SID,
      requestId: RID,
      envelope: VALID_ENVELOPE
    });
    expect(result.state).toBe('handoff-missing');
    const actions = result.nextActions.join('\n');
    expect(actions).toContain('The audit envelope passed validation (isPerfAuditEnvelope)');
    expect(actions).toContain(`Missing peaks-prd handoff:`);
    expect(actions).toContain(`handoff-${RID}.md`);
    expect(actions).toContain(`--rid ${RID}`);
    expect(result.warnings.join('\n')).not.toContain('No --rid was supplied');
  });

  it('when a rid is supplied with a malformed envelope, should not claim validation passed', () => {
    // given: an empty project root with a rid and an invalid envelope shape
    // when: detectPerfAudit runs
    // then: the envelope is measured invalid so the validation sentence is absent
    const root = workspace();
    const result = detectPerfAudit({
      projectRoot: root,
      sessionId: SID,
      requestId: RID,
      envelope: { verdict: 'maybe' }
    });
    expect(result.state).toBe('handoff-missing');
    expect(result.nextActions.join('\n')).not.toContain('passed validation');
  });

  it('when the bare handoff.md exists, should treat the handoff as present', () => {
    // given: a workspace with the legacy bare handoff.md and a template
    // when: detectPerfAudit runs with no requestId
    // then: the bare handoff resolves and the detector reports ready
    const root = workspace();
    putHandoff(root, null);
    putTemplate(root);
    const result = detectPerfAudit({ projectRoot: root, sessionId: SID });
    expect(result.state).toBe('ready');
    expect(result.handoffPresent).toBe(true);
    expect(result.templatePresent).toBe(true);
  });
});

describe('Scenario: behavior — template and envelope gates', () => {
  it('when the handoff exists but the template is missing, should report template-missing', () => {
    // given: a workspace with only a rid-scoped handoff
    // when: detectPerfAudit runs
    // then: the warning names the missing template path and the bootstrap next actions
    const root = workspace();
    putHandoff(root);
    const result = detectPerfAudit({ projectRoot: root, sessionId: SID, requestId: RID });
    expect(result.state).toBe('template-missing');
    expect(result.handoffPresent).toBe(true);
    expect(result.templatePresent).toBe(false);
    expect(result.warnings[0]).toContain('perf-template.md not found at');
    expect(result.nextActions.join('\n')).toContain('peaks project template init');
  });

  it('when the envelope fails each shape check, should report envelope-malformed', () => {
    // given: a ready project with envelopes failing verdict, violations and summary checks
    // when: detectPerfAudit runs for each malformed value
    // then: every malformed envelope reports envelope-malformed with the shape warning
    const root = readyRoot();
    const badEnvelopes: unknown[] = [
      null,
      { verdict: 'maybe', violations: [], summary: 'x' },
      { verdict: 'pass', violations: 'not-array', summary: 'x' },
      { verdict: 'pass', violations: [], summary: 7 },
      { verdict: 'pass', violations: [{ dimension: 'cpu' }], summary: 'x' },
      {
        verdict: 'pass',
        violations: [{ dimension: 'cpu', severity: 'CRITICAL', file: 'a', line: NaN, hint: 'h' }],
        summary: 'x'
      }
    ];
    for (const envelope of badEnvelopes) {
      const result = detectPerfAudit({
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

  it('when everything is ready with and without an envelope, should report ready with empty lists', () => {
    // given: a ready project with no envelope and with a valid envelope
    // when: detectPerfAudit runs for each
    // then: both are ready with no warnings or next actions
    const root = readyRoot();
    const without = detectPerfAudit({ projectRoot: root, sessionId: SID, requestId: RID });
    expect(without.state).toBe('ready');
    expect(without.warnings).toEqual([]);
    expect(without.nextActions).toEqual([]);
    const withEnvelope = detectPerfAudit({
      projectRoot: root,
      sessionId: SID,
      requestId: RID,
      envelope: VALID_ENVELOPE
    });
    expect(withEnvelope.state).toBe('ready');
    expect(withEnvelope.warnings).toEqual([]);
    expect(withEnvelope.handoffPresent).toBe(true);
    expect(withEnvelope.templatePresent).toBe(true);
  });
});

describe('Scenario: render — dispatch failures format every error value', () => {
  it('when dispatchError is an Error or string, should use its message or text', () => {
    // given: a ready project and Error and string dispatch failures
    // when: detectPerfAudit runs for each
    // then: dispatch-failed carries the exact message and fallback action
    const root = readyRoot();
    const errorResult = detectPerfAudit({
      projectRoot: root,
      sessionId: SID,
      requestId: RID,
      dispatchError: new Error('boom')
    });
    expect(errorResult.state).toBe('dispatch-failed');
    expect(errorResult.warnings).toEqual(['Audit dispatch failed: boom']);
    expect(errorResult.nextActions.join('\n')).toContain('perf-audit-dispatch-failed');
    const stringResult = detectPerfAudit({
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
    // when: detectPerfAudit runs
    // then: the warning contains the JSON serialization of the object
    const root = readyRoot();
    const result = detectPerfAudit({
      projectRoot: root,
      sessionId: SID,
      requestId: RID,
      dispatchError: { code: 7, detail: 'bad' }
    });
    expect(result.state).toBe('dispatch-failed');
    expect(result.warnings).toEqual(['Audit dispatch failed: {"code":7,"detail":"bad"}']);
  });

  it('when dispatchError cannot be serialized, should fall back to [unserializable]', () => {
    // given: a ready project and function and circular-object dispatch errors
    // when: detectPerfAudit runs for each
    // then: both unserializable values report the [unserializable] fallback
    const root = readyRoot();
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    for (const error of [(): void => undefined, circular]) {
      const result = detectPerfAudit({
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
