// tests/unit/services/workflow/workflow-autonomous-resume-validation.test.ts
//
// Direct coverage for the pure resume-artifact validators: JSON metadata for
// goal-package / rd-plan / checkpoint files, markdown front matter for
// validation-report and resume-instructions, body markers and list extraction.
//
// Dimensions covered: behavior, render, integration, a11y.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  extractMarkdownListSection,
  getCheckpointValidationRefs,
  getMarkdownBody,
  isValidResumeArtifact
} from '../../../../src/services/workflow/workflow-autonomous-resume-validation.js';

declareDimensions('tests/unit/services/workflow/workflow-autonomous-resume-validation.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const SID = 'sess-1';
const GOAL = 'goal-1';

function json(
  artifactPath: string,
  data: Record<string, unknown>,
  sid = SID,
  goal = GOAL
): boolean {
  return isValidResumeArtifact(artifactPath, JSON.stringify(data), sid, goal);
}

const GOAL_BASE = {
  sessionId: SID,
  artifactType: 'goal-package',
  status: 'ready',
  goal: GOAL,
  doneCondition: 'all tests pass',
  resumeCondition: 'resume from checkpoint',
  acceptanceCriteria: ['AC one']
};

const PLAN_BASE = {
  sessionId: SID,
  artifactType: 'rd-plan',
  status: 'ready',
  workerQueueStatus: 'ready',
  taskCount: 2,
  reducerRequired: true
};

const CHECKPOINT_BASE = {
  sessionId: SID,
  artifactType: 'checkpoint',
  status: 'ready',
  checkpointId: 'checkpoint-1',
  createdAt: '2026-12-22T00:00:00.000Z',
  workerQueueState: { tasks: [] },
  validationRefs: ['ref-1']
};

function markdown(
  artifactPath: string,
  lines: string[],
  metadata: Record<string, string> = {
    sessionId: SID,
    artifactType: artifactPath.endsWith('validation-report.md')
      ? 'validation-report'
      : 'resume-instructions',
    status: 'passed'
  }
): boolean {
  const content = [
    '---',
    ...Object.entries(metadata).map(([k, v]) => `${k}: ${v}`),
    '---',
    ...lines
  ].join('\n');
  return isValidResumeArtifact(artifactPath, content, SID, GOAL);
}

describe('behavior — JSON resume artifacts validate by type', () => {
  it('when goal-package has every required field, should accept it and reject each broken field', () => {
    // given: a valid goal-package JSON and variants with one bad field each
    // when: validated
    // then: only the complete record passes
    const path = 'rd/autonomous-goal-package.json';
    expect(json(path, GOAL_BASE)).toBe(true);
    expect(json(path, { ...GOAL_BASE, goal: 'other' })).toBe(false);
    expect(json(path, { ...GOAL_BASE, doneCondition: '  ' })).toBe(false);
    expect(json(path, { ...GOAL_BASE, doneCondition: 1 })).toBe(false);
    expect(json(path, { ...GOAL_BASE, resumeCondition: '' })).toBe(false);
    expect(json(path, { ...GOAL_BASE, acceptanceCriteria: [] })).toBe(false);
    expect(json(path, { ...GOAL_BASE, acceptanceCriteria: [''] })).toBe(false);
    expect(json(path, { ...GOAL_BASE, acceptanceCriteria: [1] })).toBe(false);
    expect(json(path, { ...GOAL_BASE, acceptanceCriteria: 'nope' })).toBe(false);
  });

  it('when rd-plan has valid queue metadata, should accept it and reject bad counts or flags', () => {
    // given: a valid rd-plan JSON and variants with one bad field each
    // when: validated
    // then: only ready integer task counts with reducerRequired pass
    const path = 'rd/autonomous-rd-plan.json';
    expect(json(path, PLAN_BASE)).toBe(true);
    expect(json(path, { ...PLAN_BASE, workerQueueStatus: 'blocked' })).toBe(false);
    expect(json(path, { ...PLAN_BASE, taskCount: 0 })).toBe(false);
    expect(json(path, { ...PLAN_BASE, taskCount: 1.5 })).toBe(false);
    expect(json(path, { ...PLAN_BASE, taskCount: '2' })).toBe(false);
    expect(json(path, { ...PLAN_BASE, reducerRequired: false })).toBe(false);
  });

  it('when checkpoint has valid metadata, should accept it and reject wrong id or state shapes', () => {
    // given: a valid checkpoint JSON and variants with one bad field each
    // when: validated
    // then: only checkpoint-1 with a record state and string refs passes
    const path = 'rd/checkpoint-1.json';
    expect(json(path, CHECKPOINT_BASE)).toBe(true);
    expect(json(path, { ...CHECKPOINT_BASE, checkpointId: 'checkpoint-2' })).toBe(false);
    expect(json(path, { ...CHECKPOINT_BASE, createdAt: ' ' })).toBe(false);
    expect(json(path, { ...CHECKPOINT_BASE, workerQueueState: [] })).toBe(false);
    expect(json(path, { ...CHECKPOINT_BASE, workerQueueState: null })).toBe(false);
    expect(json(path, { ...CHECKPOINT_BASE, validationRefs: [] })).toBe(false);
  });

  it('when common JSON metadata is wrong or JSON is malformed, should reject before type checks', () => {
    // given: bad session, type, status, invalid JSON and a non-object document
    // when: validated
    // then: every case fails
    const path = 'rd/autonomous-goal-package.json';
    expect(json(path, { ...GOAL_BASE, sessionId: 'other' })).toBe(false);
    expect(json(path, { ...GOAL_BASE, artifactType: 'rd-plan' })).toBe(false);
    expect(json(path, { ...GOAL_BASE, status: 'pending' })).toBe(false);
    expect(isValidResumeArtifact(path, '{bad', SID, GOAL)).toBe(false);
    expect(isValidResumeArtifact(path, '[]', SID, GOAL)).toBe(false);
    expect(isValidResumeArtifact(path, '   ', SID, GOAL)).toBe(false);
  });

  it('when a json artifact type has no dedicated validator, should reject it', () => {
    // given: a json path that falls through to resume-instructions
    // when: validated with otherwise ready metadata
    // then: no dedicated validator accepts it
    const path = 'rd/other.json';
    expect(
      json(path, {
        sessionId: SID,
        artifactType: 'resume-instructions',
        status: 'ready'
      })
    ).toBe(false);
  });
});

describe('render — markdown front matter and body markers', () => {
  it('when a validation-report has metadata and all body markers, should accept it', () => {
    // given: front matter plus the four required validation markers
    // when: validated
    // then: the report is accepted
    const accepted = markdown('rd/validation-report.md', [
      'Validation summary: ok',
      'Checks: unit',
      'Result: passed',
      'Evidence refs: ev-1'
    ]);
    expect(accepted).toBe(true);
  });

  it('when any validation body marker is missing, should reject the report', () => {
    // given: bodies missing one marker at a time
    // when: validated
    // then: each report is rejected
    const base = [
      'Validation summary: ok',
      'Checks: unit',
      'Result: passed',
      'Evidence refs: ev-1'
    ];
    for (let index = 0; index < base.length; index += 1) {
      const lines = base.filter((_, i) => i !== index);
      expect(markdown('rd/validation-report.md', lines)).toBe(false);
    }
  });

  it('when resume-instructions carries all four sections, should accept it and reject missing ones', () => {
    // given: a complete resume body and one missing a required section
    // when: validated
    // then: only the complete body passes
    const path = 'rd/resume-instructions.md';
    const complete = [
      'Resume steps: 1',
      'Preconditions: 2',
      'Blocked actions: 3',
      'Next actions: 4'
    ];
    expect(markdown(path, complete)).toBe(true);
    expect(markdown(path, complete.slice(0, 3))).toBe(false);
  });

  it('when markdown metadata is malformed, should reject without throwing', () => {
    // given: missing front matter, unclosed front matter, a line without a colon and bad values
    // when: validated
    // then: each malformed document fails
    const path = 'rd/resume-instructions.md';
    expect(isValidResumeArtifact(path, 'no frontmatter', SID, GOAL)).toBe(false);
    expect(isValidResumeArtifact(path, '---\nsessionId: x\n', SID, GOAL)).toBe(false);
    expect(isValidResumeArtifact(path, '---\ninvalid-line\n---\nbody', SID, GOAL)).toBe(false);
    expect(
      markdown(path, ['Resume steps: a'], {
        sessionId: 'other',
        artifactType: 'resume-instructions',
        status: 'passed'
      })
    ).toBe(false);
    expect(
      markdown(path, ['Resume steps: a'], {
        sessionId: SID,
        artifactType: 'other',
        status: 'passed'
      })
    ).toBe(false);
    expect(
      markdown(path, ['Resume steps: a'], {
        sessionId: SID,
        artifactType: 'resume-instructions',
        status: 'failed'
      })
    ).toBe(false);
  });

  it('when getMarkdownBody is asked for the body, should return text after the closing delimiter', () => {
    // given: documents with and without a closing delimiter
    // when: getMarkdownBody runs
    // then: the body follows the delimiter or is empty when it is missing
    expect(getMarkdownBody('---\na: b\n---\nline 1\nline 2')).toBe('line 1\nline 2');
    expect(getMarkdownBody('---\na: b\nline')).toBe('');
    expect(getMarkdownBody('plain body')).toBe('');
  });
});

describe('integration — list and checkpoint helpers', () => {
  it('when extractMarkdownListSection finds a heading, should return trimmed bullets until the next heading', () => {
    // given: markdown with a target heading, non-bullet noise, empty bullets and another heading
    // when: extracted
    // then: only non-empty bullet contents before the next heading are returned
    const body = [
      'Title',
      'Refs:',
      '- one',
      '-  two  ',
      '- ',
      'plain line',
      'Next:',
      '- ignored'
    ].join('\n');
    expect(extractMarkdownListSection(body, 'Refs:')).toEqual(['one', 'two']);
    expect(extractMarkdownListSection(body, 'Missing:')).toEqual([]);
  });

  it('when extractMarkdownListSection has no following heading, should read to the end', () => {
    // given: a heading whose section runs to the end of the document
    // when: extracted
    // then: trailing bullets are returned
    expect(extractMarkdownListSection('Refs:\n- a\n- b', 'Refs:')).toEqual(['a', 'b']);
  });

  it('when checkpoint content is valid, should return validation refs and otherwise empty', () => {
    // given: valid checkpoint JSON and malformed or ref-less documents
    // when: getCheckpointValidationRefs runs
    // then: only a valid object with a non-empty string array returns refs
    expect(getCheckpointValidationRefs(JSON.stringify(CHECKPOINT_BASE))).toEqual(['ref-1']);
    expect(getCheckpointValidationRefs('{bad')).toEqual([]);
    expect(getCheckpointValidationRefs('[]')).toEqual([]);
    expect(getCheckpointValidationRefs(JSON.stringify({ validationRefs: [] }))).toEqual([]);
  });
});

describe('a11y — negative decisions are boolean without leaking exceptions', () => {
  it('when inputs are empty or malformed, should return false rather than throw', () => {
    // given: a sparse JSON document and blank content
    // when: validated
    // then: a boolean false is returned
    expect(isValidResumeArtifact('rd/autonomous-goal-package.json', '{}', SID, GOAL)).toBe(false);
    expect(isValidResumeArtifact('rd/checkpoint-1.json', '', SID, GOAL)).toBe(false);
    expect(isValidResumeArtifact('rd/validation-report.md', '\n', SID, GOAL)).toBe(false);
  });

  it('when a markdown artifact uses CRLF front matter, should still read the body markers', () => {
    // given: a validation report with CRLF line endings
    // when: validated
    // then: front matter and body both parse
    const content = [
      '---',
      `sessionId: ${SID}`,
      'artifactType: validation-report',
      'status: passed',
      '---',
      'Validation summary: ok',
      'Checks: unit',
      'Result: passed',
      'Evidence refs: ev'
    ].join('\r\n');
    expect(isValidResumeArtifact('rd/validation-report.md', content, SID, GOAL)).toBe(true);
  });
});
