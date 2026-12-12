/* eslint-disable no-magic-numbers -- HTTP status codes and the C-tags are protocol constants */

/**
 * Deterministic case builders for the seven strategies and the functional,
 * performance and automation standards.
 *
 * The builders never call a model. Every case carries explicit steps with an
 * expected marker, a non-weak assertion, test data, cleanup, an owner and a
 * priority, so the existing five-dimension score has what it requires.
 */

import { apiDrafts } from './quality-testcase-build-api.js';
import { standardCases } from './quality-testcase-build-standards.js';
import type {
  AutomationCandidate,
  CaseSeed,
  GeneratedCase,
  RequirementAnalysis
} from './quality-testcase-generate-types.js';

const OWNER = 'peaks-quality';
const DEFAULT_AUTOMATION: AutomationCandidate = {
  candidate: true,
  reason: 'deterministic API/functional assertion; repeatable in CI'
};

export type CaseDraft = Omit<GeneratedCase, 'id'>;

export function caseDraft(analysis: RequirementAnalysis, seed: CaseSeed): CaseDraft {
  return {
    ...seed,
    functionPoint: analysis.functionPoint,
    owner: OWNER,
    automation: seed.automation ?? DEFAULT_AUTOMATION,
    httpStatus: seed.httpStatus ?? '',
    businessCode: seed.businessCode ?? '',
    keyFields: seed.keyFields ?? ''
  };
}

function boundaryDrafts(analysis: RequirementAnalysis): CaseDraft[] {
  const b = analysis.boundaryValue;
  const values = [
    { value: b - 1, outcome: 'accepted', title: `Boundary max-1 value ${b - 1} is accepted` },
    { value: b, outcome: 'accepted', title: `Boundary max value ${b} is accepted` },
    { value: b + 1, outcome: 'rejected', title: `Boundary max+1 value ${b + 1} is rejected` }
  ];
  return values.map((entry) =>
    caseDraft(analysis, {
      source: 'boundary',
      title: entry.title,
      preconditions: 'A valid user is signed in and the form is open.',
      steps: [
        `Enter a value of ${entry.value} characters -> the field shows the value`,
        `Submit the form -> the request ${entry.outcome === 'accepted' ? 'returns 200' : 'returns 400'}`
      ],
      expected: `The boundary value is ${entry.outcome} -> HTTP ${entry.outcome === 'accepted' ? 200 : 400}`,
      assertions: `The result is ${entry.outcome} -> the validation message is shown`,
      tags: ['C03'],
      priority: 'P1',
      type: 'functional',
      testData: `valueLength=${entry.value}`,
      cleanup: 'Delete any record created by the case.'
    })
  );
}

function mainFlowDrafts(analysis: RequirementAnalysis): CaseDraft[] {
  return [
    caseDraft(analysis, {
      source: 'positive',
      title: `${analysis.functionPoint} main flow creates a record`,
      preconditions: 'A valid user is signed in and the feature is reachable.',
      steps: [
        'Open the feature form -> the form is visible',
        'Enter valid test data -> every field accepts the value',
        'Submit the form -> the request returns 200',
        'Read the created record -> the record is visible in the list',
        'Reload the list -> the record persists'
      ],
      expected: 'The record is created and persists -> HTTP 200, code 0',
      assertions: 'HTTP status = 200; business code = 0; data.id -> non-empty',
      tags: ['C01'],
      priority: 'P0',
      type: 'functional',
      testData: 'fieldA=valid-value; fieldB=10',
      cleanup: 'Delete the created record.'
    }),
    caseDraft(analysis, {
      source: 'negative',
      title: `${analysis.functionPoint} rejects an invalid required field`,
      preconditions: 'A valid user is signed in and the form is open.',
      steps: [
        'Leave fieldA empty -> the form marks it required',
        'Submit the form -> the request is refused'
      ],
      expected: 'The request is refused -> HTTP 400 with a validation message',
      assertions: 'The validation message names fieldA -> no record is created',
      tags: ['C02'],
      priority: 'P1',
      type: 'functional',
      testData: 'fieldA=; fieldB=10',
      cleanup: 'No created record to clean up.'
    })
  ];
}

function equivalenceDrafts(analysis: RequirementAnalysis): CaseDraft[] {
  return [
    caseDraft(analysis, {
      source: 'equivalence',
      title: `${analysis.functionPoint} accepts a valid equivalence class`,
      preconditions: 'A valid user is signed in.',
      steps: [
        'Enter a representative valid value -> the field accepts it',
        'Submit -> the request returns 200'
      ],
      expected: 'The request succeeds -> HTTP 200',
      assertions: 'The response confirms the record -> data.id is non-empty',
      tags: ['C04'],
      priority: 'P2',
      type: 'functional',
      testData: 'fieldA=valid-class-value',
      cleanup: 'Delete the created record.'
    }),
    caseDraft(analysis, {
      source: 'equivalence',
      title: `${analysis.functionPoint} rejects an invalid equivalence class`,
      preconditions: 'A valid user is signed in.',
      steps: [
        'Enter a representative invalid value -> the field marks it invalid',
        'Submit -> the request is refused'
      ],
      expected: 'The request is refused -> HTTP 400',
      assertions: 'The error names the invalid class -> no record is created',
      tags: ['C04'],
      priority: 'P2',
      type: 'functional',
      testData: 'fieldA=invalid-class-value',
      cleanup: 'No created record to clean up.'
    })
  ];
}

function stateDrafts(analysis: RequirementAnalysis): CaseDraft[] {
  const first = analysis.states[0] ?? 'draft';
  const second = analysis.states[1] ?? 'active';
  const third = analysis.states[2] ?? 'archived';
  return [
    caseDraft(analysis, {
      source: 'state-flow',
      title: `Legal transition from ${first} to ${second}`,
      preconditions: `The record is in state ${first}.`,
      steps: [
        `Move the record to ${second} -> the transition is accepted`,
        'Read the record -> the new state is visible'
      ],
      expected: `The record reaches ${second} -> HTTP 200`,
      assertions: `The state is ${second} -> the transition is recorded`,
      tags: ['C05'],
      priority: 'P1',
      type: 'functional',
      testData: `fromState=${first}; toState=${second}`,
      cleanup: 'Reset the record to its initial state.'
    }),
    caseDraft(analysis, {
      source: 'state-flow',
      title: `Illegal transition from ${third} to ${first}`,
      preconditions: `The record is in state ${third}.`,
      steps: [
        `Attempt a move to ${first} -> the transition is refused`,
        'Read the record -> the state is unchanged'
      ],
      expected: 'The illegal transition is refused -> HTTP 409',
      assertions: `The state remains ${third} -> the refusal names the illegal transition`,
      tags: ['C05'],
      priority: 'P2',
      type: 'functional',
      testData: `fromState=${third}; toState=${first}`,
      cleanup: 'No state change to clean up.'
    })
  ];
}

function scenarioAndPriorityDrafts(analysis: RequirementAnalysis): CaseDraft[] {
  return [
    caseDraft(analysis, {
      source: 'scenario',
      title: `${analysis.functionPoint} end-to-end scenario with recovery`,
      preconditions: 'A valid user is signed in.',
      steps: [
        'Create a valid record -> HTTP 200',
        'Edit the record with a valid value -> HTTP 200',
        'Submit an invalid value -> HTTP 400 and the edit is refused',
        'Correct the value and submit -> HTTP 200',
        'Read the final record -> the corrected value is visible'
      ],
      expected: 'The scenario completes with the corrected value -> HTTP 200',
      assertions: 'The final record holds the corrected value -> data.value equals the input',
      tags: ['C06'],
      priority: 'P1',
      type: 'functional',
      testData: 'fieldA=valid-value; invalid=bad-value',
      cleanup: 'Delete the scenario record.'
    }),
    caseDraft(analysis, {
      source: 'priority-type',
      title: `${analysis.functionPoint} high-priority path stays available`,
      preconditions: 'A valid user is signed in.',
      steps: [
        'Run the high-priority path -> the request returns 200',
        'Run the low-priority path -> the request returns 200'
      ],
      expected: 'Both priority paths succeed -> HTTP 200',
      assertions:
        'The high-priority path is not blocked by the low-priority one -> both return 200',
      tags: ['C07'],
      priority: 'P0',
      type: 'functional',
      testData: 'priority=high; secondary=low',
      cleanup: 'Delete both records.'
    })
  ];
}

function strategyDrafts(analysis: RequirementAnalysis): CaseDraft[] {
  return [
    ...mainFlowDrafts(analysis),
    ...equivalenceDrafts(analysis),
    ...stateDrafts(analysis),
    ...scenarioAndPriorityDrafts(analysis)
  ];
}

function decisionDrafts(analysis: RequirementAnalysis): CaseDraft[] {
  const seeds = [
    {
      title: 'Decision table: A true and B true runs action X',
      steps: ['A=true and B=true -> action X runs', 'Read the result -> X is recorded'],
      tags: ['C05']
    },
    {
      title: 'Decision table: A true and B false runs action Y',
      steps: ['A=true and B=false -> action Y runs', 'Read the result -> Y is recorded'],
      tags: ['C05']
    },
    {
      title: 'Decision table: A false short-circuits B',
      steps: [
        'A=false -> B is not evaluated',
        'Read the result -> the short-circuit outcome is recorded'
      ],
      tags: ['C05']
    }
  ];
  return seeds.map((seed) =>
    caseDraft(analysis, {
      source: 'decision-table',
      title: seed.title,
      preconditions: 'The feature is reachable and both conditions can be set.',
      steps: seed.steps,
      expected: 'The decision table outcome is applied -> HTTP 200',
      assertions:
        'The recorded outcome matches the decision row -> the opposite action did not run',
      tags: seed.tags,
      priority: 'P1',
      type: 'functional',
      testData: 'A=true; B=true',
      cleanup: 'Reset the condition flags.'
    })
  );
}

export function strategyAndStandardDrafts(analysis: RequirementAnalysis): CaseDraft[] {
  return [
    ...strategyDrafts(analysis),
    ...boundaryDrafts(analysis),
    ...decisionDrafts(analysis),
    ...standardCases(analysis, (seed) => caseDraft(analysis, seed)),
    ...apiDrafts(analysis, (seed) => caseDraft(analysis, seed))
  ];
}

export function assignCaseIds(
  analysis: RequirementAnalysis,
  drafts: readonly CaseDraft[]
): GeneratedCase[] {
  return drafts.map((draft, index) => ({
    ...draft,
    id: `TC-${analysis.slug}-${String(index + 1).padStart(2, '0')}`
  }));
}

export function buildAllCases(analysis: RequirementAnalysis): GeneratedCase[] {
  return assignCaseIds(analysis, strategyAndStandardDrafts(analysis));
}
