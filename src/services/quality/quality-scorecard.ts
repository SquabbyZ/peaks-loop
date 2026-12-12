/**
 * Rule-computed scorecards for the quality reports.
 *
 * A scorecard is a weighted breakdown, never one opaque number: every dimension
 * names its score, its weight and the evidence the score came from. The score is
 * derived from the findings and the check status; a model cannot change it.
 */

/* eslint-disable no-magic-numbers -- score penalties and the rounding factor are policy constants */
const ROUTE_FINDING_PENALTY = 25;
const TICKET_FINDING_PENALTY = 30;
const STYLE_HARDCODED_PENALTY = 10;
const STYLE_IMPORTANT_PENALTY = 20;
const STYLE_ALLOWLIST_PENALTY = 25;
const ROUND_FACTOR = 10;
/* eslint-enable no-magic-numbers */

import type { GateCheckResult, QualityFinding, QualityStatus, Scorecard } from './quality-types.js';

export type RouteScoreInput = {
  readonly status: QualityStatus;
  readonly findings: readonly QualityFinding[] | null;
  readonly scopeHash: string | null;
  readonly allowlistHash: string | null;
  readonly evidencePath: string | null;
  readonly productionCount: number;
};

function roundOne(value: number): number {
  return Math.round(value * ROUND_FACTOR) / ROUND_FACTOR;
}

function totalOf(dimensions: readonly { score: number; weight: number }[]): number {
  return roundOne(dimensions.reduce((sum, entry) => sum + entry.score * entry.weight, 0));
}

function allowlistDimension(
  input: RouteScoreInput,
  findings: readonly QualityFinding[]
): {
  dimension: string;
  score: number;
  weight: number;
  evidence: string;
} {
  return {
    dimension: 'route_allowlist',
    score:
      input.status === 'not-run' ? 0 : Math.max(0, 100 - findings.length * ROUTE_FINDING_PENALTY),
    weight: 0.4,
    evidence: `${findings.length} finding(s); ${input.productionCount} production route(s) in the frozen scope`
  };
}

function ticketBasisDimension(
  input: RouteScoreInput,
  blockedFindings: readonly QualityFinding[]
): { dimension: string; score: number; weight: number; evidence: string } {
  return {
    dimension: 'ticket_basis',
    score:
      input.status === 'not-run'
        ? 0
        : Math.max(0, 100 - blockedFindings.length * TICKET_FINDING_PENALTY),
    weight: 0.3,
    evidence:
      blockedFindings.length === 0
        ? 'every observed route has an accepted requirement or a verified/closed bug'
        : blockedFindings.map((finding) => finding.ruleId).join(', ')
  };
}

function scopeIntegrityDimension(input: RouteScoreInput): {
  dimension: string;
  score: number;
  weight: number;
  evidence: string;
} {
  return {
    dimension: 'scope_integrity',
    score:
      input.status === 'not-run' || input.scopeHash === null || input.allowlistHash === null
        ? 0
        : 100,
    weight: 0.2,
    evidence: `scopeHash=${input.scopeHash ?? 'missing'}; allowlistHash=${input.allowlistHash ?? 'missing'}`
  };
}

function evidenceIntegrityDimension(input: RouteScoreInput): {
  dimension: string;
  score: number;
  weight: number;
  evidence: string;
} {
  return {
    dimension: 'evidence_integrity',
    score: input.status === 'not-run' || input.evidencePath === null ? 0 : 100,
    weight: 0.1,
    evidence:
      input.evidencePath === null
        ? 'no evidence file was written'
        : 'evidence file written for this run'
  };
}

/** The routes check: allowlist, ticket basis, scope integrity, evidence integrity. */
export function routeScorecard(input: RouteScoreInput): Scorecard {
  const findings = input.findings ?? [];
  const blockedFindings = findings.filter((finding) => finding.ruleId !== 'QUALITY_ROUTE_EXTRA');
  const dimensions = [
    allowlistDimension(input, findings),
    ticketBasisDimension(input, blockedFindings),
    scopeIntegrityDimension(input),
    evidenceIntegrityDimension(input)
  ];
  return { total: totalOf(dimensions), dimensions };
}

/** The release gate: required pass, freshness, record integrity. */
export function gateScorecard(
  checks: readonly GateCheckResult[],
  integrityOverride?: number
): Scorecard {
  const required = checks.length;
  const passed = checks.filter(
    (check) => check.status === 'pass' || check.status === 'waived'
  ).length;
  const fresh = checks.filter((check) => check.status !== 'blocked').length;
  const intact = integrityOverride ?? fresh;
  const pct = (count: number): number => (required === 0 ? 0 : roundOne((count / required) * 100));
  const dimensions = [
    {
      dimension: 'required_pass',
      score: pct(passed),
      weight: 0.5,
      evidence: `${passed}/${required} required check(s) pass or are waived`
    },
    {
      dimension: 'record_freshness',
      score: pct(fresh),
      weight: 0.25,
      evidence: `${fresh}/${required} required check(s) have a fresh record`
    },
    {
      dimension: 'record_integrity',
      score: pct(intact),
      weight: 0.25,
      evidence: `${intact}/${required} required check(s) have an intact, same-commit record`
    }
  ];
  return { total: totalOf(dimensions), dimensions };
}

export type StyleScoreInput = {
  readonly status: QualityStatus;
  readonly findings: readonly QualityFinding[] | null;
};

/** The style check: token compliance, the `!important` budget, allowlist hygiene. */
export function styleScorecard(input: StyleScoreInput): Scorecard {
  const findings = input.findings ?? [];
  const hardcoded = findings.filter((finding) => finding.ruleId === 'STYLE_HARDCODED_VALUE').length;
  const important = findings.filter((finding) => finding.ruleId === 'STYLE_IMPORTANT').length;
  const allowlist = findings.filter(
    (finding) => finding.ruleId === 'STYLE_ALLOWLIST_INVALID'
  ).length;
  const notRun = input.status === 'not-run' || input.status === 'error';
  const dimensions = [
    {
      dimension: 'token_compliance',
      score: notRun ? 0 : Math.max(0, 100 - hardcoded * STYLE_HARDCODED_PENALTY),
      weight: 0.5,
      evidence: `${hardcoded} hardcoded-value finding(s)`
    },
    {
      dimension: 'important_budget',
      score: notRun ? 0 : Math.max(0, 100 - important * STYLE_IMPORTANT_PENALTY),
      weight: 0.3,
      evidence: `${important} unapproved !important finding(s)`
    },
    {
      dimension: 'allowlist_hygiene',
      score: notRun ? 0 : Math.max(0, 100 - allowlist * STYLE_ALLOWLIST_PENALTY),
      weight: 0.2,
      evidence: `${allowlist} invalid allowlist entry(ies)`
    }
  ];
  return { total: totalOf(dimensions), dimensions };
}
