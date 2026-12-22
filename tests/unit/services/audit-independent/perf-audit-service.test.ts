// tests/unit/services/audit-independent/perf-audit-service.test.ts
//
// Behaviour coverage for the perf-audit service core: handoff frontmatter
// verification, template reads, and the runPerfAudit orchestration over real
// temp projects (including every non-ready detection state).
//
// Dimensions covered: behavior, integration, render, a11y.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  readAndVerifyHandoff,
  readPerfTemplate,
  runPerfAudit,
  type PerfAuditEnvelope
} from '../../../../src/services/audit-independent/perf-audit-service.js';

declareDimensions('tests/unit/services/audit-independent/perf-audit-service.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SID = '2026-12-22-perf-unit';
const RID = 'rid-perf-1';
const GENERATED_AT = '2026-12-22T00:00:00.000Z';
const BODY = '# PRD handoff\n\n## Goal\nmeasure hot path\n';

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function workspace(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-perf-audit-'));
  roots.push(root);
  return root;
}

function writeText(root: string, rel: string, text: string): string {
  const path = join(root, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, 'utf8');
  return path;
}

function handoffRel(): string {
  return join('.peaks', '_runtime', SID, 'prd', `handoff-${RID}.md`);
}

function shaOf(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function handoffText(
  body: string,
  opts: { shaLine?: string | null; schemaLine?: string | null } = {}
): string {
  const lines = ['---'];
  if (opts.shaLine !== null) lines.push(opts.shaLine ?? `sha256: ${shaOf(body)}`);
  if (opts.schemaLine !== null) lines.push(opts.schemaLine ?? 'schemaVersion: 2');
  lines.push('---', body);
  return lines.join('\n');
}

function readyRoot(): string {
  const root = workspace();
  writeText(root, handoffRel(), handoffText(BODY));
  writeText(root, join('.peaks', 'project-scan', 'perf-template.md'), '# Perf template\n');
  return root;
}

const VALID_ENVELOPE: PerfAuditEnvelope = {
  verdict: 'block',
  summary: 'one CRITICAL hot path',
  violations: [{ dimension: 'cpu', severity: 'CRITICAL', file: 'src/a.ts', line: 12, hint: 'hot' }]
};

describe('Scenario: behavior — handoff verification covers every malformed shape', () => {
  it('when a relative handoff matches its body hash, should return frontmatter and body', () => {
    // given: a handoff written under the session capsule path
    // when: readAndVerifyHandoff receives the project-relative path
    // then: it resolves the file and returns the parsed sha and schema version
    const root = workspace();
    writeText(root, handoffRel(), handoffText(BODY));
    const result = readAndVerifyHandoff(handoffRel(), root);
    expect(result).toEqual({
      frontmatter: { sha256: shaOf(BODY), schemaVersion: 2 },
      body: BODY
    });
  });

  it('when the handoff is absent, empty or a directory, should return null', () => {
    // given: a missing relative path, a missing absolute path, an empty path and a directory
    // when: each is read and verified
    // then: every case degrades to null without throwing
    const root = workspace();
    expect(readAndVerifyHandoff(handoffRel(), root)).toBeNull();
    expect(readAndVerifyHandoff(join(root, 'missing.md'), root)).toBeNull();
    expect(readAndVerifyHandoff('', root)).toBeNull();
    const dir = join(root, 'as-directory');
    mkdirSync(dir, { recursive: true });
    expect(readAndVerifyHandoff(dir, root)).toBeNull();
  });

  it('when the handoff lacks frontmatter fields or has a wrong hash, should return null', () => {
    // given: files without delimiters, without sha256, without schemaVersion and with a bad hash
    // when: each is verified
    // then: every branch refuses with null
    const root = workspace();
    const cases = [
      'plain body with no frontmatter',
      handoffText(BODY, { shaLine: null }),
      handoffText(BODY, { schemaLine: null }),
      handoffText(BODY, { shaLine: `sha256: ${'0'.repeat(64)}` })
    ];
    for (const text of cases) {
      const path = writeText(root, `case-${cases.indexOf(text)}.md`, text);
      expect(readAndVerifyHandoff(path, root)).toBeNull();
    }
  });

  it('when the template exists, is missing or is a directory, should return only file text', () => {
    // given: three project roots with a present file, no file and a directory at the path
    // when: readPerfTemplate runs on each
    // then: only the real file returns content; the others return null
    const absent = workspace();
    expect(readPerfTemplate(absent)).toBeNull();
    const present = workspace();
    writeText(present, join('.peaks', 'project-scan', 'perf-template.md'), '# Template\nline');
    expect(readPerfTemplate(present)).toBe('# Template\nline');
    const directory = workspace();
    mkdirSync(join(directory, '.peaks', 'project-scan', 'perf-template.md'), {
      recursive: true
    });
    expect(readPerfTemplate(directory)).toBeNull();
  });
});

describe('Scenario: integration — runPerfAudit writes through real temp projects', () => {
  it('when the handoff and template are ready with a valid envelope, should write the artifact', () => {
    // given: a ready project and one CRITICAL violation envelope
    // when: runPerfAudit runs
    // then: the artifact exists under the session audit dir and reports the verdict and hash
    const root = readyRoot();
    const result = runPerfAudit({
      projectRoot: root,
      sessionId: SID,
      rid: RID,
      generatedAt: GENERATED_AT,
      envelope: VALID_ENVELOPE
    });
    expect(result.detect.state).toBe('ready');
    expect(result.violationsCount).toBe(1);
    expect(result.verdict).toBe('block');
    const artifactPath = result.artifactPath;
    expect(artifactPath).not.toBeNull();
    if (artifactPath === null) return;
    expect(existsSync(artifactPath)).toBe(true);
    const body = readFileSync(artifactPath, 'utf8');
    expect(body).toContain(`handoffHash: ${shaOf(BODY)}`);
    expect(body).toContain(`audited at: ${GENERATED_AT}`);
    expect(body).toContain('verdict: block');
    expect(body).toContain('CRITICAL: 1');
  });

  it('when the handoff file exists but is malformed, should record unknown as the hash', () => {
    // given: a ready project whose handoff exists but fails verification
    // when: runPerfAudit writes its artifact
    // then: the artifact uses the unknown hash fallback instead of failing the write
    const root = workspace();
    writeText(root, handoffRel(), 'not frontmatter at all');
    writeText(root, join('.peaks', 'project-scan', 'perf-template.md'), '# Template\n');
    const result = runPerfAudit({
      projectRoot: root,
      sessionId: SID,
      rid: RID,
      generatedAt: GENERATED_AT,
      envelope: VALID_ENVELOPE
    });
    expect(result.detect.state).toBe('ready');
    expect(result.artifactPath).not.toBeNull();
    if (result.artifactPath === null) return;
    expect(readFileSync(result.artifactPath, 'utf8')).toContain('handoffHash: unknown');
  });
});

describe('Scenario: render — the runPerfAudit result carries violations and verdict', () => {
  it('when no violations exist, should report a zero count and keep the chosen verdict', () => {
    // given: a ready project and a clean envelope
    // when: runPerfAudit runs
    // then: the result reports zero violations and the pass verdict
    const root = readyRoot();
    const result = runPerfAudit({
      projectRoot: root,
      sessionId: SID,
      rid: RID,
      generatedAt: GENERATED_AT,
      envelope: { verdict: 'pass', summary: 'clean', violations: [] }
    });
    expect(result.detect.state).toBe('ready');
    expect(result.violationsCount).toBe(0);
    expect(result.verdict).toBe('pass');
    const artifactPath = result.artifactPath;
    expect(artifactPath).not.toBeNull();
    if (artifactPath === null) return;
    const body = readFileSync(artifactPath, 'utf8');
    expect(body).toContain('- (none)');
    expect(body).toContain('CRITICAL: 0');
  });

  it('when the artifact path is returned, should be a string below the session audit folder', () => {
    // given: a ready project
    // when: runPerfAudit writes the artifact
    // then: the returned path names perf-<rid>.md under an audit directory
    const root = readyRoot();
    const result = runPerfAudit({
      projectRoot: root,
      sessionId: SID,
      rid: RID,
      generatedAt: GENERATED_AT,
      envelope: { verdict: 'warn', summary: 'warn', violations: [] }
    });
    expect(typeof result.artifactPath).toBe('string');
    expect(result.artifactPath).toContain(`perf-${RID}.md`);
    expect(result.artifactPath).toContain('audit');
  });
});

describe('Scenario: a11y — every non-ready state returns a typed outcome with no artifact', () => {
  it('when the handoff is missing, should return handoff-missing and no artifact', () => {
    // given: an empty project root and a valid envelope
    // when: runPerfAudit runs
    // then: the handoff-missing state is reported with null artifact and zero counts
    const root = workspace();
    const result = runPerfAudit({
      projectRoot: root,
      sessionId: SID,
      rid: RID,
      generatedAt: GENERATED_AT,
      envelope: VALID_ENVELOPE
    });
    expect(result.detect.state).toBe('handoff-missing');
    expect(result.artifactPath).toBeNull();
    expect(result.violationsCount).toBe(0);
    expect(result.verdict).toBeNull();
  });

  it('when dispatch failed, envelope is absent or envelope is malformed, should never write', () => {
    // given: a ready project driven with a dispatch error, no envelope and a malformed envelope
    // when: runPerfAudit runs for each path
    // then: each refuses the write and names its typed detect state
    const root = readyRoot();
    const dispatchFailed = runPerfAudit({
      projectRoot: root,
      sessionId: SID,
      rid: RID,
      generatedAt: GENERATED_AT,
      dispatchError: new Error('boom')
    });
    expect(dispatchFailed.detect.state).toBe('dispatch-failed');
    expect(dispatchFailed.artifactPath).toBeNull();

    const noEnvelope = runPerfAudit({
      projectRoot: root,
      sessionId: SID,
      rid: RID,
      generatedAt: GENERATED_AT
    });
    expect(noEnvelope.detect.state).toBe('ready');
    expect(noEnvelope.artifactPath).toBeNull();
    expect(noEnvelope.violationsCount).toBe(0);
    expect(noEnvelope.verdict).toBeNull();

    const malformed = runPerfAudit({
      projectRoot: root,
      sessionId: SID,
      rid: RID,
      generatedAt: GENERATED_AT,
      envelope: { verdict: 'maybe' }
    });
    expect(malformed.detect.state).toBe('envelope-malformed');
    expect(malformed.artifactPath).toBeNull();
  });
});
