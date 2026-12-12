// tests/unit/services/quality/testcase-generation.test.ts
//
// Requirement-to-case generation: the seven strategies and four standards, the
// five-step positive case, decision-table and illegal-transition cases, boundary
// ±1, the existing five-dimension score, revision from named deductions with the
// originals preserved, determinism and redaction.
//
// Dimensions covered:
//   - behavior:    strategy/standard coverage, score, revision, determinism
//   - render:      the generated Markdown table and the changed summary
//   - integration: the evidence JSON written under the project quality directory
//   - a11y:        omitted — the CLI envelope is asserted in the CLI test

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import {
  generateTestCases,
  reviseTestCases
} from '~/src/services/quality/quality-testcase-generate.js';
import type { GeneratedCase } from '~/src/services/quality/quality-testcase-generate-types.js';
import {
  findSensitiveData,
  redactSensitive
} from '~/src/services/quality/quality-testcases-sensitivity.js';
import { parseTestCaseInput } from '~/src/services/quality/quality-testcases-input.js';

declareDimensions(
  'tests/unit/services/quality/testcase-generation.test.ts',
  ['behavior', 'render', 'integration'],
  [{ dim: 'a11y', reason: 'the CLI envelope is asserted in the testcase-generation CLI test' }]
);

const NOW = '2026-12-13T00:00:00.000Z';
const ws = withTmpWorkspacePerTest('peaks-testcase-generation-');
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

function evidenceText(path: string): string {
  return readFileSync(join(root(), path), 'utf8');
}

function titles(cases: readonly GeneratedCase[]): string[] {
  return cases.map((value) => value.title);
}

describe('(behavior) generation applies every strategy and standard', () => {
  it('when an API requirement is generated, should include the seven strategies', () => {
    // given: an API requirement with a UI and a performance note
    // when: the case set is generated
    // then: every strategy source is represented and decision-table cases exist
    const outcome = generateTestCases({
      projectRoot: root(),
      requirementText: REQUIREMENT,
      threshold: 85,
      now: NOW
    });
    const sources = new Set(outcome.cases.map((value) => value.source));
    for (const source of [
      'positive',
      'negative',
      'boundary',
      'equivalence',
      'state-flow',
      'scenario',
      'priority-type',
      'decision-table'
    ]) {
      expect(sources.has(source), `missing strategy ${source}`).toBe(true);
    }
    expect(outcome.coverage.strategies.length).toBeGreaterThanOrEqual(7);
  });

  it('when the API standard is applied, should cover required, type, boundary, optional, errors and auth', () => {
    // given: the generated API case set
    // when: its titles and tags are read
    // then: each API check and each auth/idempotency class is present
    const { cases } = generateTestCases({
      projectRoot: root(),
      requirementText: REQUIREMENT,
      threshold: 85,
      now: NOW
    });
    const all = titles(cases).join('\n').toLowerCase();
    for (const phrase of ['required', 'type', 'boundary', 'optional', 'duplicate business error']) {
      expect(all).toContain(phrase);
    }
    const tags = new Set(cases.flatMap((value) => value.tags));
    for (const tag of ['C08', 'C09', 'C10', 'C11', 'C12']) {
      expect(tags.has(tag), `missing API tag ${tag}`).toBe(true);
    }
    const codes = cases.flatMap((value) => [value.businessCode]).filter((code) => code !== '');
    for (const code of ['1001', '1002', '1003', '1004', '2001', '2002', '2003']) {
      expect(codes).toContain(code);
    }
  });

  it('when the functional, performance and automation standards are applied, should carry their cases', () => {
    // given: the generated case set for a UI/performance requirement
    // when: the standards are read
    // then: branch, role, UI, dependency, performance and a manual case exist
    const { cases, coverage } = generateTestCases({
      projectRoot: root(),
      requirementText: REQUIREMENT,
      threshold: 85,
      now: NOW
    });
    const all = titles(cases).join('\n').toLowerCase();
    for (const phrase of [
      'false condition',
      'role matrix',
      'ui interaction',
      'dependency failure'
    ]) {
      expect(all).toContain(phrase);
    }
    expect(coverage.performance).toContain('applicable');
    expect(all).toContain('baseline, steady and peak');
    expect(cases.some((value) => value.tags.includes('C13'))).toBe(true);
    const manual = cases.filter((value) => !value.automation.candidate);
    expect(manual).toHaveLength(1);
    expect(manual[0]?.automation.reason).toContain('subjective');
  });

  it('when the performance case is read, should budget CPU and memory at every stage', () => {
    // given: a requirement with an API/performance surface
    // when: the performance case is read
    // then: a CPU and a memory resource budget is present in the assertions and steps
    const { cases } = generateTestCases({
      projectRoot: root(),
      requirementText: REQUIREMENT,
      threshold: 85,
      now: NOW
    });
    const performance = cases.find((value) => value.source === 'performance');
    expect(performance).toBeDefined();
    const budget =
      `${performance?.assertions ?? ''} ${performance?.expected ?? ''} ${performance?.testData ?? ''}`.toLowerCase();
    expect(budget).toContain('cpu');
    expect(budget).toContain('memory');
    expect(performance?.steps.join(' ').toLowerCase()).toContain('cpu');
  });

  it('when boundary cases are generated, should cover value -1, value and value +1', () => {
    // given: a max length of 10 in the requirement
    // when: the boundary cases are read
    // then: 9, 10 and 11 appear and the +1 case is rejected
    const { cases } = generateTestCases({
      projectRoot: root(),
      requirementText: REQUIREMENT,
      threshold: 85,
      now: NOW
    });
    const boundary = cases.filter((value) => value.source === 'boundary');
    const all = boundary.map((value) => `${value.title} ${value.testData}`).join('\n');
    expect(all).toContain('9');
    expect(all).toContain('10');
    expect(all).toContain('11');
    expect(all).toContain('rejected');
  });

  it('when decision-table and illegal-transition cases are generated, should include them', () => {
    // given: the generated case set
    // when: the decision and state-flow cases are read
    // then: the short-circuit row and the illegal transition are present
    const { cases } = generateTestCases({
      projectRoot: root(),
      requirementText: REQUIREMENT,
      threshold: 85,
      now: NOW
    });
    const all = titles(cases).join('\n');
    expect(all).toContain('short-circuits');
    expect(all).toContain('Illegal transition');
  });

  it('when the positive case is read, should carry five explicit steps', () => {
    // given: the generated positive case
    // when: its steps are counted
    // then: the main flow has five steps, each with an expected marker
    const { cases } = generateTestCases({
      projectRoot: root(),
      requirementText: REQUIREMENT,
      threshold: 85,
      now: NOW
    });
    const positive = cases.find((value) => value.source === 'positive');
    expect(positive?.steps).toHaveLength(5);
    expect(positive?.steps.every((step) => step.includes('->'))).toBe(true);
  });
});

describe('(behavior) the existing score decides the verdict', () => {
  it('when a complete set is generated, should pass the five-dimension score', () => {
    // given: a complete generated set
    // when: the existing score runs
    // then: the total is at least the threshold and the verdict is pass
    const outcome = generateTestCases({
      projectRoot: root(),
      requirementText: REQUIREMENT,
      threshold: 85,
      now: NOW
    });
    expect(outcome.evaluation.before.total).toBeGreaterThanOrEqual(85);
    expect(outcome.evaluation.before.verdict).toBe('pass');
    expect(outcome.evaluation.before.deductions).toEqual([]);
    expect(outcome.evaluation.after.verdict).toBe('pass');
    expect(outcome.evaluation.humanConfirmationRequired).toBe(true);
  });

  it('when a weak set is revised, should supplement it and keep the original case', () => {
    // given: a weak case set with a weak assertion and no exception coverage
    // when: the revise path runs
    // then: the originals are kept, supplements are added and the score rises
    const outcome = reviseTestCases({
      projectRoot: root(),
      casesText: WEAK,
      threshold: 85,
      now: NOW
    });
    expect(outcome.evaluation.before.verdict).not.toBe('pass');
    expect(outcome.evaluation.supplements.length).toBeGreaterThan(0);
    expect(outcome.evaluation.changed.keptCases).toBe(1);
    expect(outcome.evaluation.changed.addedCases).toBeGreaterThan(0);
    expect(outcome.evaluation.after.total).toBeGreaterThan(outcome.evaluation.before.total);
    expect(outcome.markdown).toContain('| T1 |');
    expect(outcome.evaluation.humanConfirmationRequired).toBe(true);
  });

  it('when the same requirement is generated twice, should produce the same cases', () => {
    // given: one requirement
    // when: generation runs twice
    // then: the ids, titles and scores are identical
    const first = generateTestCases({
      projectRoot: root(),
      requirementText: REQUIREMENT,
      threshold: 85,
      now: NOW
    });
    const second = generateTestCases({
      projectRoot: root(),
      requirementText: REQUIREMENT,
      threshold: 85,
      now: NOW
    });
    expect(second.cases.map((value) => value.id)).toEqual(first.cases.map((value) => value.id));
    expect(second.cases.map((value) => value.title)).toEqual(
      first.cases.map((value) => value.title)
    );
    expect(second.evaluation.after.total).toBe(first.evaluation.after.total);
  });
});

describe('(integration) evidence and redaction', () => {
  it('when the requirement carries a credential and an email, should redact them in evidence', () => {
    // given: a requirement with a password and an email
    // when: generation writes its evidence
    // then: the values are absent and the kind markers are present
    const outcome = generateTestCases({
      projectRoot: root(),
      requirementText: `${REQUIREMENT}\npassword=supersecret123 user@example.com`,
      threshold: 85,
      now: NOW
    });
    const evidence = evidenceText(outcome.evidencePath);
    expect(evidence).not.toContain('supersecret123');
    expect(evidence).not.toContain('user@example.com');
    expect(evidence).toContain('[REDACTED:credential]');
    expect(evidence).toContain('[REDACTED:email]');
    expect(JSON.stringify(outcome.cases)).not.toContain('user@example.com');
  });

  it('when prose says "Bearer token", should not redact or flag it as a secret', () => {
    // given: placeholder prose and a complete case set that says "send a Bearer token"
    // when: the shared redactor and the sensitive-data scan run
    // then: the prose is unchanged, no case is flagged, and the valid set is not rejected
    expect(redactSensitive('The API requires a Bearer token.')).toBe(
      'The API requires a Bearer token.'
    );
    expect(redactSensitive('Send a Bearer header or a Bearer credential.')).toBe(
      'Send a Bearer header or a Bearer credential.'
    );
    const records = parseTestCaseInput(
      'cases.md',
      [
        '| id | title | preconditions | steps | expected result | assertions | tags | priority |',
        '| --- | --- | --- | --- | --- | --- | --- | --- |',
        '| TC-A-1 | Send a Bearer token | a user exists | send a Bearer token -> 200 | 200 -> ok | status = 200 | C01 | P1 |'
      ].join('\n')
    );
    expect(findSensitiveData(records)).toEqual([]);
  });

  it('when a requirement carries a bare bearer token, should redact it before analysis and evidence', () => {
    // given: a requirement whose title starts with a bare Bearer token
    // when: generation writes its evidence
    // then: the token is absent from the analysis and evidence and the marker is present
    expect(redactSensitive('the API uses Bearer abc.def')).not.toContain('abc.def');
    const outcome = generateTestCases({
      projectRoot: root(),
      requirementText:
        '# Use Bearer abc.def\n\nMaximum length 30 characters. States: draft, active.\n',
      threshold: 85,
      now: NOW
    });
    expect(JSON.stringify(outcome.analysis)).not.toContain('abc.def');
    const evidence = evidenceText(outcome.evidencePath);
    expect(evidence).not.toContain('abc.def');
    expect(evidence).toContain('REDACTED:authorization-header');
  });

  it('when the evidence is read, should carry the score and the changed summary', () => {
    // given: a generated set
    // when: the evidence JSON is read
    // then: it carries both scores, the standards coverage and the confirmation flag
    const outcome = generateTestCases({
      projectRoot: root(),
      requirementText: REQUIREMENT,
      threshold: 85,
      now: NOW
    });
    const evidence = JSON.parse(evidenceText(outcome.evidencePath)) as {
      scoreBefore: { total: number; verdict: string };
      scoreAfter: { total: number; verdict: string };
      coverage: { strategies: string[] };
      humanConfirmationRequired: boolean;
    };
    expect(evidence.scoreAfter.verdict).toBe('pass');
    expect(evidence.scoreAfter.total).toBeGreaterThanOrEqual(85);
    expect(evidence.coverage.strategies.length).toBeGreaterThanOrEqual(7);
    expect(evidence.humanConfirmationRequired).toBe(true);
  });
});
