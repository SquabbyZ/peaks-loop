/**
 * Turn one deterministic finding into a six-question defect draft.
 *
 * Facts and inferences are separate arrays; every candidate cause is a marked
 * hypothesis with a verification action; the draft places itself on the full
 * frontend → API → service → DB → cache chain; a SQL suggestion is kept only
 * when it is read-only and parameterized, and it is never executed. The
 * finding's deterministic severity is copied, never recomputed.
 */

import { sha256Hex } from './quality-canonical.js';
import { QualityInputError } from './quality-types.js';
import {
  ISSUE_CHAIN,
  ISSUE_DRAFT_SCHEMA,
  type ChainStage,
  type DefectAnalysis,
  type DefectHypothesis,
  type IssueClass,
  type IssueDraft,
  type IssueDraftInput,
  type IssueFinding,
  type IssueRole,
  type IssueSeverity
} from './quality-issue-types.js';

const TITLE_MAX = 90;

/**
 * Redact credentials and image bytes; the draft keeps paths, never values.
 *
 * A Cookie/Set-Cookie header is redacted through the end of the line (every
 * pair, including `;`-separated keys), and a credential value is redacted
 * through the end of the line (including any `;`-suffixed content).
 */
export function sanitizeIssueText(text: string): string {
  const withoutData = text.replace(/data:[a-z/+.-]+;base64,[A-Za-z0-9+/=]+/gi, '[image omitted]');
  const withoutCookies = withoutData.replace(
    /((?:set-)?cookie\s*:\s*)([^\r\n]*)/gi,
    (_match: string, prefix: string, value: string) => `${prefix}${redactValue(value)}`
  );
  const withoutCredentials = withoutCookies.replace(
    /((?:authorization|password|token|secret)\s*[:=]\s*)([^\r\n]*)/gi,
    (_match: string, prefix: string, value: string) => `${prefix}${redactValue(value)}`
  );
  const withoutBearer = withoutCredentials.replace(/(bearer\s+)\S+/gi, '$1[redacted]');
  return withoutBearer.replace(/\s+/g, ' ').trim();
}

/** A whole value is redacted; the image marker is kept as a separate marker. */
function redactValue(value: string): string {
  return value.includes('[image omitted]') ? '[redacted] [image omitted]' : '[redacted]';
}

/** Evidence and screenshots are project file paths; bytes and URIs are refused. */
function assertPathValues(paths: readonly string[]): void {
  for (const value of paths) {
    if (/^data:/i.test(value)) {
      throw new QualityInputError(
        'QUALITY_ISSUE_DATA_URI_REFUSED',
        'evidence and screenshots must be file paths, not data URIs'
      );
    }
  }
}

/** A read-only, parameterized statement; anything else is not kept. */
export function readOnlySql(sql: string): boolean {
  const text = sql.trim();
  if (!/^(select|with)\b/i.test(text)) return false;
  if (text.includes(';')) return false;
  if (/\b(insert|update|delete|drop|alter|truncate|create|grant|revoke)\b/i.test(text))
    return false;
  return text.includes('?') || /\$\d+/.test(text);
}

function severityOf(finding: IssueFinding): IssueSeverity {
  return finding.severity === 'error' ? 'high' : 'medium';
}

function issueClassOf(role: IssueRole): IssueClass {
  if (role === 'developer') return 'code';
  if (role === 'designer') return 'design';
  if (role === 'product') return 'product';
  if (role === 'ops') return 'ops';
  return 'tester';
}

function isFrontendFile(file: string | null | undefined): boolean {
  return file !== null && file !== undefined && /\.(tsx|jsx|vue|svelte|css|scss|less)$/i.test(file);
}

function isFrontendFinding(finding: IssueFinding): boolean {
  return (
    finding.checkId === 'style' ||
    finding.checkId === 'design' ||
    isFrontendFile(finding.sourceFile)
  );
}

function isApiFinding(finding: IssueFinding): boolean {
  return (
    finding.checkId === 'api-latency' || finding.checkId === 'contract' || Boolean(finding.api)
  );
}

function isServiceFinding(finding: IssueFinding): boolean {
  return finding.checkId === 'routes' || finding.checkId === 'testcases';
}

function locatedStages(finding: IssueFinding): ChainStage[] {
  const stages = new Set<ChainStage>();
  const message = finding.message;
  if (isFrontendFinding(finding)) stages.add('frontend');
  if (isApiFinding(finding)) stages.add('api');
  if (isServiceFinding(finding)) stages.add('service');
  if (/\b(sql|database|table|schema|column|migration)\b/i.test(message)) stages.add('db');
  if (/\b(cache|redis|memcached)\b/i.test(message)) stages.add('cache');
  if (stages.size === 0) stages.add('service');
  return ISSUE_CHAIN.filter((stage) => stages.has(stage));
}

function locationText(finding: IssueFinding): string {
  const file = finding.sourceFile ?? null;
  const line = finding.line ?? null;
  if (finding.api) return `api ${finding.api}`;
  if (finding.route) return `route ${finding.route}`;
  if (file !== null) return `${file}${line === null ? '' : `:${String(line)}`}`;
  return 'an unspecified location';
}

function hypothesesFor(finding: IssueFinding): DefectHypothesis[] {
  const hypotheses: DefectHypothesis[] = [
    {
      statement: 'The recorded rule violation reproduces from the saved evidence.',
      kind: 'hypothesis',
      verification:
        'Re-run the same check at the same commit and build, then read the evidence file.'
    },
    {
      statement: 'The behavior was introduced inside this release range.',
      kind: 'hypothesis',
      verification: 'Run the check on the base commit and diff the two evidence records.'
    }
  ];
  if (finding.sourceFile) {
    hypotheses.push({
      statement: `The source at ${locationText(finding)} carries the violation.`,
      kind: 'hypothesis',
      verification: 'Open the named file and line and confirm the recorded hit value.'
    });
  }
  if (finding.hitValue) {
    hypotheses.push({
      statement: 'The recorded hit value is the direct cause.',
      kind: 'hypothesis',
      verification: 'Replace the hit value with the project token and re-run the check.'
    });
  }
  return hypotheses;
}

function sqlSuggestionsFor(finding: IssueFinding): string[] {
  const sql = finding.sqlSuggestion;
  return sql !== null && sql !== undefined && readOnlySql(sql) ? [sql] : [];
}

/** A stable key: the same finding at the same release publishes once. */
export function issueFingerprint(finding: IssueFinding, releaseId: string): string {
  return sha256Hex(
    JSON.stringify({
      releaseId,
      checkId: finding.checkId,
      ruleId: finding.ruleId,
      route: finding.route ?? null,
      api: finding.api ?? null,
      sourceFile: finding.sourceFile ?? null,
      line: finding.line ?? null,
      message: finding.message
    })
  );
}

function titleFor(finding: IssueFinding): string {
  const raw = sanitizeIssueText(`[${finding.checkId}] ${finding.ruleId}: ${finding.message}`);
  return raw.length > TITLE_MAX ? `${raw.slice(0, TITLE_MAX)}…` : raw;
}

function fixScopeFor(finding: IssueFinding): string {
  return finding.suggestion === null || finding.suggestion === undefined
    ? 'Replace the violating value with the project token and re-run the check.'
    : sanitizeIssueText(finding.suggestion);
}

function evidenceFact(evidencePaths: readonly string[]): string {
  return evidencePaths.length === 0
    ? 'No evidence file was attached.'
    : `${String(evidencePaths.length)} evidence file(s) were attached.`;
}

function reproFor(input: IssueDraftInput, finding: IssueFinding): string[] {
  return [
    `Run the ${finding.checkId} check for release ${input.releaseId} and build ${input.buildId ?? '(unknown)'}.`,
    input.evidencePaths[0] === undefined
      ? 'Read the check report for the recorded finding.'
      : `Read the evidence at ${input.evidencePaths[0]}.`,
    `Observe ${finding.ruleId} at ${locationText(finding)}.`
  ];
}

function analysisFor(input: IssueDraftInput): DefectAnalysis {
  const finding = input.finding;
  const severity = severityOf(finding);
  const locatedAt = locatedStages(finding);
  const hypotheses = hypothesesFor(finding);
  const message = sanitizeIssueText(finding.message);
  return {
    whatHappened: `${finding.checkId} recorded ${finding.ruleId} at ${locationText(finding)}: ${message}`,
    facts: [
      `The ${finding.checkId} check recorded ${finding.ruleId} (${finding.severity}) at ${locationText(finding)}.`,
      `The deterministic verdict for this finding is ${severity}; this draft does not change it.`,
      evidenceFact(input.evidencePaths)
    ],
    inferences: [
      `The ${locatedAt.join(' and ')} layer is the most likely origin because the evidence names it.`,
      'Other findings in the same check may share this cause; verify them separately.'
    ],
    hypotheses,
    verifyNext: hypotheses.map((hypothesis) => hypothesis.verification),
    chain: ISSUE_CHAIN,
    locatedAt,
    fixScope: fixScopeFor(finding),
    prevention: `Add or extend a regression case for ${finding.ruleId} so the same rule fails in the suite before it ships.`,
    closureConditions: [
      'The same check passes at the same commit and build, with the passing evidence attached.',
      'The regression case for this rule runs in the suite.',
      'The issue record links the passing evidence and names the person who closed it.'
    ],
    sqlSuggestions: sqlSuggestionsFor(finding)
  };
}

export function draftIssue(input: IssueDraftInput): IssueDraft {
  assertPathValues(input.evidencePaths);
  assertPathValues(input.screenshots ?? []);
  const finding = input.finding;
  const severity = severityOf(finding);
  const message = sanitizeIssueText(finding.message);
  return {
    schemaVersion: ISSUE_DRAFT_SCHEMA,
    fingerprint: issueFingerprint(finding, input.releaseId),
    title: titleFor(finding),
    severity,
    role: input.role,
    issueClass: issueClassOf(input.role),
    defectAnalysis: analysisFor(input),
    reproSteps: reproFor(input, finding),
    expected: `The ${finding.checkId} check passes at the same commit and build.`,
    actual: message,
    evidencePaths: [...input.evidencePaths],
    impact: `${severity} finding in ${finding.checkId}; the recorded verdict stands until the check passes again.`,
    location: {
      route: finding.route ?? null,
      api: finding.api ?? null,
      file: finding.sourceFile ?? null,
      line: finding.line ?? null
    },
    environment: { buildId: input.buildId, environment: input.environment },
    screenshots: [...(input.screenshots ?? [])],
    createdAt: input.now
  };
}
