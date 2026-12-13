// tests/unit/services/quality/product-acceptance.test.ts
//
// Product acceptance: criterion parsing and mapping, covered / gap / not-run,
// linked case evidence, ledger evidence with hash verification, a not-run that
// is never a pass, the plain-language product summary, and the human decision.
//
// Dimensions covered:
//   - behavior:    mapping, covered/gap/not-run, refusal, decision recording
//   - render:      the plain-language product summary and the Markdown artifact
//   - integration: real evidence files and the hash-chained ledger under a temp project
//   - a11y:        omitted — the CLI envelope is asserted in the acceptance CLI test

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { evaluateAcceptance } from '~/src/services/quality/quality-acceptance-evaluate.js';
import { mapCriterion, parseCriteria } from '~/src/services/quality/quality-acceptance-parse.js';
import type { AcceptanceReport } from '~/src/services/quality/quality-acceptance-types.js';
import { writeEvidence } from '~/src/services/quality/quality-evidence.js';
import { appendLedger } from '~/src/services/quality/quality-ledger.js';
import { generateTestCases } from '~/src/services/quality/quality-testcase-generate.js';
import { QUALITY_TOOL_VERSION, QualityInputError } from '~/src/services/quality/quality-types.js';

declareDimensions(
  'tests/unit/services/quality/product-acceptance.test.ts',
  ['behavior', 'render', 'integration'],
  [{ dim: 'a11y', reason: 'the CLI envelope is asserted in the acceptance CLI test' }]
);

const NOW = '2026-12-13T00:00:00.000Z';
const ws = withTmpWorkspacePerTest('peaks-acceptance-');
const REQUIREMENT = [
  '# Login API',
  '',
  'POST /login',
  '',
  'The username has a max length of 10 characters.',
  'states: draft, active, archived',
  '',
  'The UI page has a login form; performance latency matters.'
].join('\n');
const WEAK = [
  '| id | title | preconditions | steps | expected result | assertions | tags | priority |',
  '| --- | --- | --- | --- | --- | --- | --- | --- |',
  '| T1 | Login works | none | open the page | ok | 正常即可 | C01 | P1 |'
].join('\n');

function root(): string {
  return ws().path;
}

function generatedCases(): string {
  return generateTestCases({
    projectRoot: root(),
    requirementText: REQUIREMENT,
    threshold: 85,
    now: NOW
  }).markdown;
}

function evaluate(input: {
  criteriaText?: string;
  casesText?: string | null;
  casesPath?: string | null;
  decision?: 'accept' | 'reject' | null;
  releaseId?: string;
}): AcceptanceReport {
  return evaluateAcceptance({
    projectRoot: root(),
    releaseId: input.releaseId ?? 'rel-1',
    stage: 'pre-release',
    criteriaText: input.criteriaText ?? '- The user can log in successfully',
    casesText: input.casesText ?? null,
    casesPath: input.casesPath ?? null,
    decision: input.decision ?? null,
    now: NOW
  });
}

/** Append one ledger record whose evidence file is written and hashed first. */
function ledgerPass(input: {
  readonly checkId: string;
  readonly stage?: 'build' | 'pre-release';
  readonly evidence: { readonly jsonPath: string; readonly jsonHash: string } | null;
}): void {
  appendLedger(root(), {
    releaseId: 'rel-1',
    checkId: input.checkId,
    version: 1,
    requirementId: 'rel-1',
    commit: 'commit-1',
    buildId: 'build-1',
    stage: input.stage ?? 'pre-release',
    status: 'pass',
    evidencePath: input.evidence?.jsonPath ?? null,
    evidenceHash: input.evidence?.jsonHash ?? null,
    toolVersion: QUALITY_TOOL_VERSION,
    scopeHash: null,
    startedAt: NOW,
    finishedAt: NOW,
    owner: 'qa'
  });
}

function codeOf(run: () => unknown): string | null {
  try {
    run();
    return null;
  } catch (error) {
    return error instanceof QualityInputError ? error.code : 'not-a-quality-error';
  }
}

describe('(behavior) criteria parse and map to the strategy model', () => {
  it('when a criteria table and a list are parsed, should carry explicit and generated ids', () => {
    // given: a table with a criterion header and a plain list
    // when: both are parsed
    // then: ids are explicit where present and AC-NN otherwise
    const table = [
      '| id | criterion |',
      '| --- | --- |',
      '| AC-7 | login rejects a wrong password |'
    ].join('\n');
    expect(parseCriteria(table)).toEqual([{ id: 'AC-7', text: 'login rejects a wrong password' }]);
    expect(parseCriteria('- login works\n- logout works').map((item) => item.id)).toEqual([
      'AC-01',
      'AC-02'
    ]);
  });

  it('when a criterion names a strategy and a check, should map both', () => {
    // given: criteria with a negative boundary and an explicit check
    // when: they are mapped
    // then: the tags, strategies and check id come from the rules
    const [negative, explicit] = parseCriteria(
      '- login rejects an invalid password above the maximum limit\n- design check: design matches the mockup'
    );
    if (negative === undefined || explicit === undefined) throw new Error('criteria missing');
    const mapped = mapCriterion(negative);
    expect(mapped.tags).toEqual(['C01', 'C02', 'C03']);
    expect(mapped.strategies).toEqual(['positive', 'negative', 'boundary']);
    expect(mapped.checkId).toBe('testcases');
    expect(mapCriterion(explicit).checkId).toBe('design');
  });

  it('when a criteria table has one column, should parse each row once', () => {
    // given: a one-column table with a criterion header and a separator
    // when: it is parsed
    // then: the row is one criterion, not the header, separator and row
    expect(parseCriteria('| criterion |\n| --- |\n| login works |')).toEqual([
      { id: 'AC-01', text: 'login works' }
    ]);
    expect(parseCriteria('| criterion |\n| --- |')).toEqual([]);
  });

  it('when a criterion names an API, performance or automation standard, should map C08–C14', () => {
    // given: criteria with a field, an auth, an idempotency, a latency and a CI note
    // when: they are mapped
    // then: the matching standard tag is present
    const [field, auth, idempotent, latency, ci] = parseCriteria(
      [
        '- the request rejects a missing field',
        '- login requires a valid token',
        '- checkout is idempotent under concurrent retries',
        '- the endpoint latency stays under p95',
        '- the CI pipeline runs the regression suite'
      ].join('\n')
    );
    if (
      field === undefined ||
      auth === undefined ||
      idempotent === undefined ||
      latency === undefined ||
      ci === undefined
    ) {
      throw new Error('criteria missing');
    }
    expect(mapCriterion(field).tags).toContain('C08');
    expect(mapCriterion(auth).tags).toContain('C11');
    expect(mapCriterion(idempotent).tags).toContain('C12');
    expect(mapCriterion(latency).tags).toContain('C13');
    expect(mapCriterion(ci).tags).toContain('C14');
  });

  it('when canonical auth and performance wording is used, should map it and not the design token', () => {
    // given: authorization, authorized, response time and a design-token string
    // when: each is mapped
    // then: auth/performance map, a bare design token is not auth, and bare
    //       `required` is not a field rule
    const authorization = mapCriterion({
      id: 'AC-1',
      text: 'Authorization is required for every endpoint'
    });
    expect(authorization.tags).toContain('C11');
    expect(authorization.tags).not.toContain('C08');
    const authorized = mapCriterion({
      id: 'AC-2',
      text: 'Users must be authorized before they can view the page'
    });
    expect(authorized.tags).toContain('C11');
    const responseTime = mapCriterion({
      id: 'AC-3',
      text: 'The API response time stays under 200 ms'
    });
    expect(responseTime.tags).toContain('C13');
    const designToken = mapCriterion({
      id: 'AC-4',
      text: 'The settings page uses a design token'
    });
    expect(designToken.tags).not.toContain('C11');
  });
});

describe('(behavior) covered, gap and not-run are distinct', () => {
  it('when every criterion has a passing linked case set, should propose accept', () => {
    // given: a passing case set and a criterion its C01 cases cover
    // when: acceptance is evaluated
    // then: the criterion is covered, the verdict is accept, and evidence is written
    const report = evaluate({ casesText: generatedCases(), casesPath: 'cases.md' });
    expect(report.criteria[0]?.status).toBe('covered');
    expect(report.proposedVerdict).toBe('accept');
    expect(report.generatedAt).toBe(NOW);
    expect(report.verified).toEqual(['AC-01']);
    expect(report.notVerified).toEqual([]);
    expect(report.humanConfirmationRequired).toBe(true);
    expect(report.evidencePath).toContain('acceptance-rel-1.json');
  });

  it('when the linked case set fails the score, should report a gap', () => {
    // given: a weak one-case set
    // when: acceptance is evaluated
    // then: the criterion is a gap and the proposed verdict is reject
    const report = evaluate({ casesText: WEAK, casesPath: 'cases.md' });
    expect(report.criteria[0]?.status).toBe('gap');
    expect(report.proposedVerdict).toBe('reject');
    expect(report.blockingGaps).toEqual(['AC-01']);
    expect(report.nextAction).toContain('不会自动修复');
  });

  it('when the passing case set lacks the required tag, should report a gap, never covered', () => {
    // given: a passing set whose C06 rows were retagged
    // when: a scenario criterion is evaluated against it
    // then: the missing tag is a gap
    const retagged = generatedCases().replaceAll('| C06 |', '| C01 |');
    const report = evaluate({
      criteriaText: '- The end-to-end scenario workflow succeeds',
      casesText: retagged,
      casesPath: 'cases.md'
    });
    expect(report.criteria[0]?.status).toBe('gap');
    expect(report.criteria[0]?.reason).toContain('no case tagged');
  });

  it('when the C11 rows are retagged, should not cover the authorization criterion', () => {
    // given: a passing set whose C11 rows were retagged as C01
    // when: an authorization criterion is evaluated
    // then: the missing C11 case is a gap, never covered
    const noC11 = generatedCases().replaceAll('| C11 |', '| C01 |');
    const report = evaluate({
      criteriaText: '- Users must be authorized before they can view the page',
      casesText: noC11,
      casesPath: 'cases.md'
    });
    expect(report.criteria[0]?.criterion.tags).toContain('C11');
    expect(report.criteria[0]?.status).toBe('gap');
    expect(report.criteria[0]?.reason).toContain('C11');
  });

  it('when no evidence exists, should report not-run and claim no coverage', () => {
    // given: no linked cases and no ledger
    // when: acceptance is evaluated
    // then: the criterion is not-run and the verdict is not-run
    const report = evaluate({});
    expect(report.criteria[0]?.status).toBe('not-run');
    expect(report.proposedVerdict).toBe('not-run');
    expect(report.verified).toEqual([]);
    expect(report.productSummary).not.toContain('全部覆盖');
    expect(report.productSummary).toContain('未核对');
  });

  it('when the criteria file is empty, should refuse with the criteria code', () => {
    // given: no criterion
    // when: acceptance is evaluated
    // then: the refusal names the missing criteria
    expect(codeOf(() => evaluate({ criteriaText: '# only a heading' }))).toBe(
      'QUALITY_ACCEPTANCE_CRITERIA_MISSING'
    );
  });
});

describe('(integration) ledger evidence must verify', () => {
  it('when a contract check passed with verified evidence, should cover its criterion', () => {
    // given: a ledger pass record and an unchanged evidence file
    // when: acceptance evaluates an explicit contract criterion
    // then: the criterion is covered with the evidence path
    const evidence = writeEvidence(root(), 'contract-check', { ok: true }, '# contract ok');
    ledgerPass({ checkId: 'contract', evidence });
    const report = evaluate({
      criteriaText: '- The API contract matches the schema check: contract'
    });
    expect(report.criteria[0]?.status).toBe('covered');
    expect(report.criteria[0]?.evidencePaths).toContain(evidence.jsonPath);
  });

  it('when the evidence file changed after it was recorded, should be not-run', () => {
    // given: a pass record whose evidence file is then tampered
    // when: acceptance evaluates the criterion
    // then: the evidence is not-run, never covered
    const evidence = writeEvidence(root(), 'contract-check', { ok: true }, '# contract ok');
    ledgerPass({ checkId: 'contract', evidence });
    writeFileSync(join(root(), evidence.jsonPath), '{"tampered":true}\n', 'utf8');
    const report = evaluate({
      criteriaText: '- The API contract matches the schema check: contract'
    });
    expect(report.criteria[0]?.status).toBe('not-run');
    expect(report.verified).toEqual([]);
  });

  it('when a ledger record has no evidence file, should be not-run', () => {
    // given: a pass record with a null evidence path
    // when: acceptance evaluates the criterion
    // then: a pass without evidence is not a pass
    ledgerPass({ checkId: 'contract', evidence: null });
    const report = evaluate({
      criteriaText: '- The API contract matches the schema check: contract'
    });
    expect(report.criteria[0]?.status).toBe('not-run');
  });

  it('when an idempotency criterion has only a passing check record, should be a gap', () => {
    // given: a verified api-latency pass and no linked case set
    // when: the C12 idempotency criterion is evaluated
    // then: the check record cannot cover it; the missing case set is a gap
    const evidence = writeEvidence(root(), 'latency-check', { ok: true }, '# latency ok');
    ledgerPass({ checkId: 'api-latency', evidence });
    const report = evaluate({
      criteriaText: '- checkout is idempotent under concurrent retries check: api-latency'
    });
    expect(report.criteria[0]?.criterion.tags).toContain('C12');
    expect(report.criteria[0]?.status).toBe('gap');
    expect(report.criteria[0]?.reason).toContain('linked case set');
    expect(report.proposedVerdict).toBe('reject');
  });

  it('when an idempotency criterion has a linked C12 case, should be covered', () => {
    // given: a passing linked set that carries a C12 case
    // when: the idempotency criterion is evaluated
    // then: the case set covers it even without a ledger record
    const report = evaluate({
      criteriaText: '- checkout is idempotent under concurrent retries check: api-latency',
      casesText: generatedCases(),
      casesPath: 'cases.md'
    });
    expect(report.criteria[0]?.status).toBe('covered');
  });
});

describe('(render) the product summary is plain language and the decision is human', () => {
  it('when acceptance is fully covered, should render a Chinese product conclusion', () => {
    // given: a covered criterion
    // when: the product summary is rendered
    // then: it names what was verified and stays plain language
    const report = evaluate({ casesText: generatedCases(), casesPath: 'cases.md' });
    expect(report.productSummary).toContain('产品结论：已核对 AC-01');
    expect(report.productSummary).toContain('现在可以继续上线流程');
    expect(report.scorecard.dimensions[0]?.evidence).toBe('1/1 criteria covered');
    expect(report.productSummary.match(/下一步：/g)).toHaveLength(1);
    expect(report.productSummary).not.toContain('Ask the person');
  });

  it('when the release id tries to escape, should keep the evidence under the project', () => {
    // given: a release id with separators and parent segments
    // when: acceptance writes its evidence
    // then: the stem is one segment inside the project, not a path outside it
    const report = evaluate({
      criteriaText: '- login works',
      releaseId: 'a/../../../../qa-accept-escape-check'
    });
    const path = report.evidencePath ?? '';
    expect(path).not.toMatch(/\.\.[/\\]/);
    expect(join(root(), path).startsWith(root())).toBe(true);
    expect(path.endsWith('acceptance-a_.._.._.._.._qa-accept-escape-check.json')).toBe(true);
    expect(() => readFileSync(join(root(), path), 'utf8')).not.toThrow();
  });

  it('when a human rejects a gap, should record the decision in the report and artifact', () => {
    // given: a gap and a recorded human reject decision
    // when: acceptance is evaluated with the decision
    // then: the decision is recorded and the Markdown artifact shows it
    const report = evaluate({
      casesText: WEAK,
      casesPath: 'cases.md',
      decision: 'reject'
    });
    expect(report.decision).toBe('reject');
    expect(report.proposedVerdict).toBe('reject');
    const artifactPath = (report.evidencePath ?? '').replace(/\.json$/, '.md');
    const artifact = readFileSync(join(root(), artifactPath), 'utf8');
    expect(artifact).toContain('human confirmation required');
    expect(artifact).toContain('| AC-01 |');
  });

  it('when a human accepts without coverage, should refuse the decision', () => {
    // given: a not-run criterion
    // when: an accept decision is requested
    // then: the decision is refused with the not-covered code
    expect(codeOf(() => evaluate({ decision: 'accept' }))).toBe('QUALITY_ACCEPTANCE_NOT_COVERED');
  });
});
