/**
 * Functional, performance and automation-standard drafts. The caller supplies
 * the case factory so IDs stay in one stable order.
 */

import type {
  CaseSeed,
  GeneratedCase,
  RequirementAnalysis
} from './quality-testcase-generate-types.js';

type CaseDraft = Omit<GeneratedCase, 'id'>;
export type CaseMake = (seed: CaseSeed) => CaseDraft;

function branchDraft(analysis: RequirementAnalysis, make: CaseMake): CaseDraft {
  return make({
    source: 'functional',
    title: `${analysis.functionPoint} branch handles a false condition`,
    preconditions: 'A valid user is signed in.',
    steps: [
      'Set the branch condition to false -> the alternate branch is selected',
      'Submit -> the alternate result is returned'
    ],
    expected: 'The false branch runs -> HTTP 200 with the alternate result',
    assertions: 'The alternate result is returned -> the primary action did not run',
    tags: ['C02'],
    priority: 'P1',
    type: 'functional',
    testData: 'condition=false',
    cleanup: 'Reset the condition.'
  });
}

function roleDraft(analysis: RequirementAnalysis, make: CaseMake): CaseDraft {
  return make({
    source: 'functional',
    title: `${analysis.functionPoint} role matrix separates admin and viewer`,
    preconditions: 'An admin and a viewer account exist.',
    steps: [
      'Run the action as admin -> the action is allowed (200)',
      'Run the action as viewer -> the action is refused (403)'
    ],
    expected: 'The role matrix is enforced -> admin 200, viewer 403',
    assertions: 'The viewer response is 403 -> the admin response is 200',
    tags: ['C05'],
    priority: 'P1',
    type: 'functional',
    testData: 'roles=admin,viewer',
    cleanup: 'Delete test accounts.'
  });
}

function uiDraft(analysis: RequirementAnalysis, make: CaseMake): CaseDraft {
  return make({
    source: 'functional',
    title: `${analysis.functionPoint} UI interaction validates the form`,
    preconditions: 'The page is open in a browser.',
    steps: [
      'Click the submit button with an empty field -> an inline error is shown',
      'Fill the field and click submit -> the success message is shown'
    ],
    expected: 'The UI shows the inline error then the success message -> both states are visible',
    assertions: 'The inline error names the field -> the success message appears after correction',
    tags: ['C06'],
    priority: 'P2',
    type: 'ui',
    testData: 'fieldA=; fieldA=valid-value',
    cleanup: 'Reload the page.'
  });
}

function dependencyDraft(analysis: RequirementAnalysis, make: CaseMake): CaseDraft {
  return make({
    source: 'functional',
    title: `${analysis.functionPoint} dependency failure is surfaced`,
    preconditions: 'The downstream dependency can be made unavailable.',
    steps: [
      'Stop the dependency -> the feature shows a retry message',
      'Restore the dependency and retry -> the request succeeds'
    ],
    expected: 'The failure is surfaced and the retry succeeds -> HTTP 503 then 200',
    assertions: 'The retry message is shown -> no data is lost and the retry returns 200',
    tags: ['C04'],
    priority: 'P2',
    type: 'functional',
    testData: 'dependency=down; retry=once',
    cleanup: 'Restore the dependency.'
  });
}

function functionalCases(analysis: RequirementAnalysis, make: CaseMake): CaseDraft[] {
  const drafts = [branchDraft(analysis, make), roleDraft(analysis, make)];
  if (analysis.ui) drafts.push(uiDraft(analysis, make));
  drafts.push(dependencyDraft(analysis, make));
  return drafts;
}

function performanceDraft(analysis: RequirementAnalysis, make: CaseMake): CaseDraft {
  return make({
    source: 'performance',
    title: `${analysis.functionPoint} baseline, steady and peak load stay stable`,
    preconditions: 'The test environment is isolated and the target is healthy.',
    steps: [
      'Run the baseline load for 5 minutes -> response time and CPU are recorded',
      'Run the steady load for 10 minutes -> throughput and memory are recorded',
      'Step the load to peak -> the error rate, CPU and memory are recorded',
      'Hold peak for 5 minutes -> the latency does not degrade and resources stay under budget'
    ],
    expected:
      'The system stays within budget at every load stage -> RT <= budget, CPU <= 70%, memory <= 512 MB, errors <= 1%',
    assertions:
      'Response time <= budget; throughput >= baseline; CPU <= 70%; memory <= 512 MB; error rate <= 1%; stepped-load degradation <= 20%',
    tags: ['C13'],
    priority: 'P2',
    type: 'performance',
    testData: 'baseline=10rps; steady=50rps; peak=100rps; cpuBudget=70%; memoryBudget=512MB',
    cleanup: 'Stop the load generator and reset the environment.'
  });
}

function automationDraft(analysis: RequirementAnalysis, make: CaseMake): CaseDraft {
  return make({
    source: 'automation',
    title: `${analysis.functionPoint} visual layout review is subjective`,
    preconditions: 'A reviewer is available and the page is open.',
    steps: [
      'Compare the page with the design draft -> the reviewer records a judgement',
      'Record the judgement -> the result is stored'
    ],
    expected: 'The reviewer records a subjective judgement -> the result is stored',
    assertions:
      'The judgement is stored with the reviewer name -> the score is not machine-computed',
    tags: ['C14'],
    priority: 'P3',
    type: 'manual',
    testData: 'reviewer=design-owner',
    cleanup: 'None.',
    automation: {
      candidate: false,
      reason: 'subjective visual judgement; not stable or repeatable as an automated assertion'
    }
  });
}

export function standardCases(analysis: RequirementAnalysis, make: CaseMake): CaseDraft[] {
  const drafts = functionalCases(analysis, make);
  if (analysis.performance) drafts.push(performanceDraft(analysis, make));
  if (analysis.ui) drafts.push(automationDraft(analysis, make));
  return drafts;
}
