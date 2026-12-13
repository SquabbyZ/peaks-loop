/**
 * Gather the evidence for one acceptance criterion: the linked case set (parsed
 * and scored by the existing five-dimension score) and the hash-verified ledger
 * record for the check. A missing, unverifiable or failed source is a gap or
 * not-run, never a pass.
 */

import { hashEvidenceFile } from './quality-evidence.js';
import { latestRecord, readLedger } from './quality-ledger.js';
import { API_STANDARD_TAGS } from './quality-acceptance-parse.js';
import type { CriterionResult, MappedCriterion } from './quality-acceptance-types.js';
import { parseTestCaseInput } from './quality-testcases-input.js';
import { scoreTestCases } from './quality-testcases-score.js';
import type { QualityLedgerEntry } from './quality-types.js';

const DEFAULT_THRESHOLD = 85;

export type CaseEvidence = {
  readonly verdict: string;
  readonly path: string;
  readonly tags: Set<string>;
};

export function caseEvidenceOf(casesText: string, casesPath: string): CaseEvidence {
  const records = parseTestCaseInput('cases.md', casesText);
  const score = scoreTestCases({ records, threshold: DEFAULT_THRESHOLD, mut: null });
  return {
    verdict: score.verdict,
    path: casesPath,
    tags: new Set(records.flatMap((record) => record.tags))
  };
}

type Evidence = {
  readonly status: CriterionResult['status'];
  readonly evidencePath: string | null;
  readonly reason: string;
};

function passEvidence(projectRoot: string, record: QualityLedgerEntry): Evidence {
  const checkId = record.record.checkId;
  if (record.record.evidencePath === null || record.record.evidenceHash === null) {
    return { status: 'not-run', evidencePath: null, reason: `${checkId} has no evidence file` };
  }
  const actual = hashEvidenceFile(projectRoot, record.record.evidencePath);
  if (actual !== record.record.evidenceHash) {
    return {
      status: 'not-run',
      evidencePath: record.record.evidencePath,
      reason: `${checkId} evidence is missing or changed`
    };
  }
  return {
    status: 'covered',
    evidencePath: record.record.evidencePath,
    reason: `${checkId} passed with verified evidence`
  };
}

export function ledgerEvidence(input: {
  readonly projectRoot: string;
  readonly releaseId: string;
  readonly stage: string;
  readonly criterion: MappedCriterion;
  readonly entries: ReturnType<typeof readLedger>;
}): Evidence {
  if (input.entries === null) {
    return { status: 'not-run', evidencePath: null, reason: 'no quality ledger exists' };
  }
  const record = latestRecord(input.entries, input.releaseId, input.criterion.checkId, input.stage);
  if (record === null) {
    return {
      status: 'not-run',
      evidencePath: null,
      reason: `no ${input.criterion.checkId} record for this release and stage`
    };
  }
  if (record.record.status === 'fail') {
    return {
      status: 'gap',
      evidencePath: record.record.evidencePath,
      reason: `${input.criterion.checkId} failed`
    };
  }
  if (record.record.status !== 'pass') {
    return {
      status: 'not-run',
      evidencePath: record.record.evidencePath,
      reason: `${input.criterion.checkId} was ${record.record.status}`
    };
  }
  return passEvidence(input.projectRoot, record);
}

function apiStandardTags(criterion: MappedCriterion): string[] {
  return criterion.tags.filter((tag) => API_STANDARD_TAGS.includes(tag));
}

function caseResult(criterion: MappedCriterion, cases: CaseEvidence | null): Evidence | null {
  // A criterion that names an API, performance or automation standard (C08–C14)
  // can be attested only by its own linked case. A passing check record of a
  // different kind (say api-latency) says nothing about idempotency, so the
  // case set is required and its absence is a gap, not a ledger pass.
  const apiTags = apiStandardTags(criterion);
  const needsCases = criterion.checkId === 'testcases' || apiTags.length > 0;
  if (!needsCases) return null;
  if (cases === null) {
    if (apiTags.length === 0) return null;
    return {
      status: 'gap',
      evidencePath: null,
      reason: `the criterion needs a linked case set tagged ${apiTags.join(', ')}; none was provided`
    };
  }
  if (cases.verdict !== 'pass') {
    return { status: 'gap', evidencePath: cases.path, reason: `the case set is ${cases.verdict}` };
  }
  // C01 is the positive baseline every case set must have, so it cannot by
  // itself prove a criterion. A criterion's distinctive tags must each have a
  // case; otherwise a passing set with only C01 would fake coverage.
  const distinctive = criterion.tags.filter((tag) => tag !== 'C01');
  const required = distinctive.length > 0 ? distinctive : criterion.tags;
  const missing = required.filter((tag) => !cases.tags.has(tag));
  return missing.length === 0
    ? {
        status: 'covered',
        evidencePath: cases.path,
        reason: `the case set covers ${required.join(', ')}`
      }
    : {
        status: 'gap',
        evidencePath: cases.path,
        reason: `the case set has no case tagged ${missing.join(', ')}`
      };
}

function combine(criterion: MappedCriterion, sources: readonly Evidence[]): CriterionResult {
  // A gap from any source wins: one check that can attest the criterion failed,
  // so a second source must not upgrade the criterion to covered.
  const gap = sources.find((source) => source.status === 'gap');
  const covered = sources.find((source) => source.status === 'covered');
  const status: CriterionResult['status'] =
    gap !== undefined ? 'gap' : covered !== undefined ? 'covered' : 'not-run';
  const chosen = gap ?? covered ?? sources[0];
  const paths = sources
    .map((source) => source.evidencePath)
    .filter((path): path is string => path !== null);
  return {
    criterion,
    status,
    evidencePaths: [...new Set(paths)],
    reason: chosen?.reason ?? 'no evidence source',
    nextAction:
      status === 'covered'
        ? 'No action; the evidence is current.'
        : status === 'gap'
          ? `Fix the finding or add the missing case for ${criterion.id}, then re-run acceptance.`
          : `Run or attach ${criterion.checkId} evidence for ${criterion.id}; a not-run is not a pass.`
  };
}

export function resultsFor(input: {
  readonly projectRoot: string;
  readonly releaseId: string;
  readonly stage: string;
  readonly criteria: readonly MappedCriterion[];
  readonly cases: CaseEvidence | null;
}): CriterionResult[] {
  const entries = readLedger(input.projectRoot);
  return input.criteria.map((criterion) => {
    const fromCases = caseResult(criterion, input.cases);
    const fromLedger = ledgerEvidence({
      projectRoot: input.projectRoot,
      releaseId: input.releaseId,
      stage: input.stage,
      criterion,
      entries
    });
    return combine(criterion, fromCases === null ? [fromLedger] : [fromCases, fromLedger]);
  });
}
