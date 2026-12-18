/**
 * Verdict consistency and overall evaluation for the P1 experience artifact.
 */
import {
  checkEvidence,
  checkFindings,
  checkFlags,
  checkIdentity,
  checkMap,
  checkMetrics
} from './experience-check-fields.js';
import {
  EXPERIENCE_HIGH_SEVERITY,
  EXPERIENCE_PRINCIPLE_VALUES,
  EXPERIENCE_PRINCIPLES,
  EXPERIENCE_STATE_VALUES,
  EXPERIENCE_STATES,
  isRecord,
  MAX_EXPERIENCE_SEVERITY,
  type ExperienceCheckOutcome
} from './experience-check-schema.js';

interface VerdictFacts {
  readonly verdict: string | null;
  readonly severities: readonly number[];
  readonly principleFindings: number;
  readonly missingStates: number;
  readonly conflicts: number;
}

function hasProblem(facts: VerdictFacts): boolean {
  return (
    facts.severities.length > 0 ||
    facts.principleFindings > 0 ||
    facts.missingStates > 0 ||
    facts.conflicts > 0
  );
}

function hasHighSeverity(facts: VerdictFacts): boolean {
  return facts.severities.some((severity) => severity >= EXPERIENCE_HIGH_SEVERITY);
}

function hasCritical(facts: VerdictFacts): boolean {
  return facts.severities.some((severity) => severity >= MAX_EXPERIENCE_SEVERITY);
}

function checkPassLike(facts: VerdictFacts, errors: string[]): void {
  if (facts.verdict === 'pass' && hasProblem(facts)) {
    errors.push('pass requires no findings, no missing states and no conflicts');
  }
  if (facts.verdict === 'pass-with-findings') {
    if (
      hasHighSeverity(facts) ||
      facts.missingStates > 0 ||
      facts.conflicts > 0 ||
      !hasProblem(facts)
    ) {
      errors.push('pass-with-findings requires low findings, no missing state and no conflict');
    }
  }
}

function checkIterateVerdict(facts: VerdictFacts, errors: string[]): void {
  if (facts.verdict !== 'iterate') return;
  if (hasCritical(facts) || !hasProblem(facts)) {
    errors.push('iterate requires no severity-4 finding and at least one problem');
  }
}

function checkBlockedVerdict(facts: VerdictFacts, errors: string[]): void {
  if (facts.verdict === 'blocked' && !hasCritical(facts)) {
    errors.push('blocked requires at least one severity-4 finding');
  }
  if (facts.verdict !== 'blocked' && facts.verdict !== null && hasCritical(facts)) {
    errors.push('a severity-4 finding requires verdict blocked');
  }
}

function emptyData(): ExperienceCheckOutcome['data'] {
  return {
    advisory: true,
    verdict: null,
    stage: null,
    surface: null,
    metricCount: 0,
    evidenceKinds: [],
    findingCount: 0,
    proxyEvidence: false,
    highStakes: false
  };
}

function collectedData(
  record: Record<string, unknown>,
  input: {
    readonly facts: VerdictFacts;
    readonly evidenceKinds: readonly string[];
  }
): ExperienceCheckOutcome['data'] {
  const { facts, evidenceKinds } = input;
  return {
    advisory: true,
    verdict: facts.verdict,
    stage: typeof record.stage === 'string' ? record.stage : null,
    surface: typeof record.surface === 'string' ? record.surface : null,
    metricCount: Array.isArray(record.metrics) ? record.metrics.length : 0,
    evidenceKinds,
    findingCount: facts.severities.length,
    proxyEvidence: record.proxyEvidence === true,
    highStakes: record.highStakes === true
  };
}

function collectFacts(
  record: Record<string, unknown>,
  projectRoot: string,
  errors: string[]
): { readonly facts: VerdictFacts; readonly evidenceKinds: readonly string[] } {
  checkIdentity(record, errors);
  checkFlags(record, errors);
  checkMetrics(record, errors);
  const evidenceKinds = checkEvidence(record, projectRoot, errors);
  const principleFindings = checkMap({
    record,
    field: 'principles',
    keys: EXPERIENCE_PRINCIPLES,
    allowed: EXPERIENCE_PRINCIPLE_VALUES,
    countedValue: 'finding',
    errors
  });
  const missingStates = checkMap({
    record,
    field: 'states',
    keys: EXPERIENCE_STATES,
    allowed: EXPERIENCE_STATE_VALUES,
    countedValue: 'missing',
    errors
  });
  const facts: VerdictFacts = {
    verdict: typeof record.verdict === 'string' ? record.verdict : null,
    severities: checkFindings(record, errors),
    principleFindings,
    missingStates,
    conflicts: Array.isArray(record.conflicts) ? record.conflicts.length : 0
  };
  return { facts, evidenceKinds };
}

export function evaluateExperienceDocument(
  record: unknown,
  projectRoot: string
): {
  readonly errors: string[];
  readonly warnings: string[];
  readonly data: ExperienceCheckOutcome['data'];
} {
  if (!isRecord(record)) {
    return {
      errors: ['experience evaluation must be a JSON object'],
      warnings: [],
      data: emptyData()
    };
  }
  const errors: string[] = [];
  const warnings: string[] = [];
  const { facts, evidenceKinds } = collectFacts(record, projectRoot, errors);
  checkPassLike(facts, errors);
  checkIterateVerdict(facts, errors);
  checkBlockedVerdict(facts, errors);
  if (record.proxyEvidence === true) {
    warnings.push('proxy evidence: no real-user measurement claimed');
  }
  return { errors, warnings, data: collectedData(record, { facts, evidenceKinds }) };
}
