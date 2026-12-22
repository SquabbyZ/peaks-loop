// tests/unit/services/workflow/workflow-autonomous-resume-helpers.test.ts
//
// Direct coverage for the autonomous-resume artifact pipeline: required
// artifact descriptors, ready/missing/invalid status transitions, evidence-ref
// matching, path containment and size guards, and the resume-plan envelope.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  createResumePlan,
  getResumeArtifactsStatus,
  getResumeRequiredArtifacts
} from '../../../../src/services/workflow/workflow-autonomous-resume-helpers.js';
import { getSessionDir } from '../../../../src/services/session/getSessionDir.js';

declareDimensions('tests/unit/services/workflow/workflow-autonomous-resume-helpers.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SID = 'sess-resume';
const GOAL = 'goal-resume';
const roots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-resume-helpers-'));
  roots.push(root);
  return root;
}

function writeArtifact(root: string, relativePath: string, content: string): void {
  const full = join(getSessionDir(root, SID), relativePath);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, content, 'utf8');
}

function goalJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    sessionId: SID,
    artifactType: 'goal-package',
    status: 'ready',
    goal: GOAL,
    doneCondition: 'all checks pass',
    resumeCondition: 'resume from checkpoint',
    acceptanceCriteria: ['criterion one'],
    ...overrides
  });
}

function rdPlanJson(): string {
  return JSON.stringify({
    sessionId: SID,
    artifactType: 'rd-plan',
    status: 'ready',
    workerQueueStatus: 'ready',
    taskCount: 2,
    reducerRequired: true
  });
}

function checkpointJson(refs: string[]): string {
  return JSON.stringify({
    sessionId: SID,
    artifactType: 'checkpoint',
    status: 'ready',
    checkpointId: 'checkpoint-1',
    createdAt: '2026-12-22T00:00:00.000Z',
    workerQueueState: { tasks: [] },
    validationRefs: refs
  });
}

function markdown(artifactType: string, body: string[]): string {
  return [
    '---',
    `sessionId: ${SID}`,
    `artifactType: ${artifactType}`,
    'status: passed',
    '---',
    ...body
  ].join('\n');
}

function validationReport(refs: string[], omitHeading = false): string {
  const body = ['Validation summary: ok', 'Checks: unit', 'Result: passed'];
  if (!omitHeading) {
    body.push('Evidence refs:', ...refs.map((ref) => `- ${ref}`));
  }
  return markdown('validation-report', body);
}

const RESUME_BODY = [
  'Resume steps: verify checkpoint',
  'Preconditions: artifacts present',
  'Blocked actions: install capabilities',
  'Next actions: continue plan'
];

interface BundleOptions {
  goal?: string;
  rdPlan?: string;
  checkpoint?: string;
  report?: string;
  resume?: string;
  refs?: string[];
  reportRefs?: string[];
  writeEvidence?: boolean;
  omit?: string[];
}

function writeBundle(root: string, options: BundleOptions = {}): void {
  const refs = options.refs ?? ['evidence-1.md'];
  const reportRefs = options.reportRefs ?? refs;
  const omit = new Set(options.omit ?? []);
  const write = (path: string, content: string): void => {
    if (!omit.has(path)) writeArtifact(root, path, content);
  };
  write('prd/autonomous-goal-package.json', options.goal ?? goalJson());
  write('rd/swarm/autonomous-rd-plan.json', options.rdPlan ?? rdPlanJson());
  write('rd/swarm/checkpoints/checkpoint-1.json', options.checkpoint ?? checkpointJson(refs));
  write('rd/swarm/evidence/validation-report.md', options.report ?? validationReport(reportRefs));
  write(
    'rd/swarm/resume-instructions.md',
    options.resume ?? markdown('resume-instructions', RESUME_BODY)
  );
  if (options.writeEvidence !== false) {
    for (const ref of refs) {
      const isPlainName = !ref.includes('/') && !ref.includes('\\') && ref.length > 0;
      if (isPlainName && ref !== 'validation-report.md') {
        writeArtifact(root, `rd/swarm/evidence/${ref}`, '# evidence');
      }
    }
  }
}

function status(root: string, artifacts?: string[]): string {
  return getResumeArtifactsStatus(root, artifacts ?? getResumeRequiredArtifacts(SID), SID, GOAL);
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — required artifacts and resume plan', () => {
  it('when the required artifact list is requested, should return the canonical five role-relative paths', () => {
    // given: two different session ids
    // when: getResumeRequiredArtifacts runs
    // then: the same ordered role-relative list is returned regardless of session id
    const expected = [
      'prd/autonomous-goal-package.json',
      'rd/swarm/autonomous-rd-plan.json',
      'rd/swarm/checkpoints/checkpoint-1.json',
      'rd/swarm/evidence/validation-report.md',
      'rd/swarm/resume-instructions.md'
    ];
    expect(getResumeRequiredArtifacts('sess-1')).toEqual(expected);
    expect(getResumeRequiredArtifacts('sess-2')).toEqual(expected);
  });

  it('when createResumePlan is called with ready true or false, should choose ready or preview status and instructions', () => {
    // given: ready and blocked planning states
    // when: createResumePlan runs for each
    // then: status, checkpoints and instruction text follow the ready flag
    const ready = createResumePlan(SID, true);
    expect(ready.status).toBe('ready');
    expect(ready.checkpoints).toEqual([
      'goal-package-created',
      'capabilities-planned',
      'rd-swarm-planned',
      'validation-evidence-required'
    ]);
    expect(ready.requiredArtifacts).toEqual(getResumeRequiredArtifacts(SID));
    expect(ready.resumeInstructions).toContain('verify checkpoint artifacts');
    const preview = createResumePlan(SID, false);
    expect(preview.status).toBe('preview');
    expect(preview.resumeInstructions).toContain('Resolve blocked planning reasons');
  });

  it('when a complete valid bundle exists, should report ready', () => {
    // given: all five artifacts plus a matching validation evidence file
    // when: getResumeArtifactsStatus runs
    // then: the status is ready
    const root = tempRoot();
    writeBundle(root);
    expect(status(root)).toBe('ready');
  });

  it('when goal-package or markdown artifact contents are invalid, should report invalid', () => {
    // given: bundles with a wrong goal, wrong session, malformed JSON and a marker-less report
    // when: getResumeArtifactsStatus runs for each
    // then: each bundle is invalid rather than missing
    const wrongGoal = tempRoot();
    writeBundle(wrongGoal, { goal: goalJson({ goal: 'other-goal' }) });
    expect(status(wrongGoal)).toBe('invalid');
    const wrongSession = tempRoot();
    writeBundle(wrongSession, { goal: goalJson({ sessionId: 'other-session' }) });
    expect(status(wrongSession)).toBe('invalid');
    const badJson = tempRoot();
    writeBundle(badJson, { goal: '{not json' });
    expect(status(badJson)).toBe('invalid');
    const badReport = tempRoot();
    writeBundle(badReport, { report: markdown('validation-report', ['Validation summary: ok']) });
    expect(status(badReport)).toBe('invalid');
    const badInstructions = tempRoot();
    writeBundle(badInstructions, {
      resume: markdown('resume-instructions', ['Resume steps: only one marker'])
    });
    expect(status(badInstructions)).toBe('invalid');
    const badCheckpoint = tempRoot();
    writeBundle(badCheckpoint, { checkpoint: 'not json' });
    expect(status(badCheckpoint)).toBe('invalid');
  });

  it('when evidence refs disagree with the checkpoint or lack evidence files, should report invalid', () => {
    // given: mismatched refs, extra report refs, missing evidence and missing heading
    // when: getResumeArtifactsStatus runs for each
    // then: every evidence mismatch is invalid
    const mismatch = tempRoot();
    writeBundle(mismatch, { refs: ['evidence-1.md'], reportRefs: ['evidence-2.md'] });
    expect(status(mismatch)).toBe('invalid');
    const extra = tempRoot();
    writeBundle(extra, { refs: ['evidence-1.md'], reportRefs: ['evidence-1.md', 'extra.md'] });
    expect(status(extra)).toBe('invalid');
    const missingFile = tempRoot();
    writeBundle(missingFile, { refs: ['missing-ref.md'], writeEvidence: false });
    expect(status(missingFile)).toBe('invalid');
    const noHeading = tempRoot();
    writeBundle(noHeading, {
      refs: ['evidence-1.md'],
      report: validationReport(['evidence-1.md'], true)
    });
    expect(status(noHeading)).toBe('invalid');
  });

  it('when checkpoint refs contain unsafe or forbidden evidence names, should report invalid even when matching', () => {
    // given: matching report and checkpoint lists naming forbidden or unsafe refs
    // when: getResumeArtifactsStatus runs for each
    // then: every unsafe ref is rejected
    const forbidden = tempRoot();
    writeBundle(forbidden, { refs: ['validation-report.md'] });
    expect(status(forbidden)).toBe('invalid');
    for (const ref of ['ev..1.md', 'bad name.md', '.hidden.md', 'notes.txt']) {
      const root = tempRoot();
      writeBundle(root, { refs: [ref] });
      expect(status(root)).toBe('invalid');
    }
  });
});

describe('integration — filesystem guards and missing artifacts', () => {
  it('when each required artifact is absent, should report missing', () => {
    // given: one bundle per required artifact with that artifact omitted
    // when: getResumeArtifactsStatus runs for each
    // then: every omission reports missing
    for (const omitted of getResumeRequiredArtifacts(SID)) {
      const root = tempRoot();
      writeBundle(root, { omit: [omitted] });
      expect(status(root)).toBe('missing');
    }
  });

  it('when an artifact path is a directory or exceeds the byte ceiling, should report missing', () => {
    // given: a directory at the instructions path and an oversized rd-plan file
    // when: getResumeArtifactsStatus runs
    // then: both refuse the artifact as missing
    const asDir = tempRoot();
    writeBundle(asDir);
    const dirPath = join(getSessionDir(asDir, SID), 'rd/swarm/resume-instructions.md');
    rmSync(dirPath, { force: true });
    mkdirSync(dirPath, { recursive: true });
    expect(status(asDir)).toBe('missing');
    const oversized = tempRoot();
    writeBundle(oversized, { rdPlan: 'x'.repeat(256_001) });
    expect(status(oversized)).toBe('missing');
  });

  it('when a required artifact escapes the allowed role root, should report missing', () => {
    // given: a readable JSON file placed outside the rd swarm root but inside the runtime dir
    // when: getResumeArtifactsStatus is asked for an escaping descriptor
    // then: containment check refuses it and reports missing
    const root = tempRoot();
    writeBundle(root);
    const runnerDir = getSessionDir(root, SID);
    const escapePath = join(runnerDir, '..', 'escape.json');
    writeFileSync(escapePath, goalJson(), 'utf8');
    expect(status(root, ['rd/../../escape.json'])).toBe('missing');
  });

  it('when an artifact, role root, rd swarm or session root is a symlink, should report missing', () => {
    // given: four bundles where a symlink replaces the artifact, prd root, swarm root or session dir
    // when: getResumeArtifactsStatus runs for each
    // then: every symlinked path is refused as missing
    const linkDir = (target: string, linkPath: string): void => {
      symlinkSync(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
    };
    const linkedArtifact = tempRoot();
    writeBundle(linkedArtifact);
    const sessionDir = getSessionDir(linkedArtifact, SID);
    const goalPath = join(sessionDir, 'prd/autonomous-goal-package.json');
    const goalTarget = join(sessionDir, 'prd/real-goal.json');
    renameSync(goalPath, goalTarget);
    symlinkSync(goalTarget, goalPath, 'file');
    expect(status(linkedArtifact)).toBe('missing');
    const linkedRoleRoot = tempRoot();
    writeBundle(linkedRoleRoot);
    const roleSession = getSessionDir(linkedRoleRoot, SID);
    renameSync(join(roleSession, 'prd'), join(roleSession, 'prd-real'));
    linkDir(join(roleSession, 'prd-real'), join(roleSession, 'prd'));
    expect(status(linkedRoleRoot)).toBe('missing');
    const linkedSwarm = tempRoot();
    writeBundle(linkedSwarm);
    const swarmSession = getSessionDir(linkedSwarm, SID);
    renameSync(join(swarmSession, 'rd/swarm'), join(swarmSession, 'rd/swarm-real'));
    linkDir(join(swarmSession, 'rd/swarm-real'), join(swarmSession, 'rd/swarm'));
    expect(status(linkedSwarm)).toBe('missing');
    const linkedSession = tempRoot();
    writeBundle(linkedSession);
    const realSession = getSessionDir(linkedSession, SID);
    renameSync(realSession, `${realSession}-real`);
    linkDir(`${realSession}-real`, realSession);
    expect(status(linkedSession)).toBe('missing');
  });

  it('when the workspace root does not exist, should report missing without throwing', () => {
    // given: a non-existent workspace root
    // when: getResumeArtifactsStatus runs
    // then: the filesystem failure collapses to missing
    const root = tempRoot();
    expect(status(join(root, 'does-not-exist'))).toBe('missing');
  });

  it('when descriptors carry a leading slash, should normalize them and still report invalid for mismatched keys', () => {
    // given: a valid bundle queried with leading-slash descriptors
    // when: getResumeArtifactsStatus runs
    // then: files are read (not missing) but canonical key lookups fail, yielding invalid
    const root = tempRoot();
    writeBundle(root);
    const slashed = getResumeRequiredArtifacts(SID).map((artifact) => `/${artifact}`);
    expect(status(root, slashed)).toBe('invalid');
  });
});

describe('render — plan and status vocabulary', () => {
  it('when a valid bundle is checked, should expose the literal ready status and fixed artifact order', () => {
    // given: a complete valid bundle
    // when: getResumeArtifactsStatus and the plan are read
    // then: the status is the exact string ready and requiredArtifacts keep their order
    const root = tempRoot();
    writeBundle(root);
    expect(status(root)).toBe('ready');
    const plan = createResumePlan(SID, true);
    expect(plan.requiredArtifacts[0]).toBe('prd/autonomous-goal-package.json');
    expect(plan.requiredArtifacts).toHaveLength(5);
  });
});

describe('a11y — refusal statuses stay plain values', () => {
  it('when artifacts are missing or invalid, should return plain status strings without throwing', () => {
    // given: an empty project root and a bundle with a broken checkpoint
    // when: getResumeArtifactsStatus runs
    // then: plain missing/invalid strings are returned and instructions stay readable
    const empty = tempRoot();
    expect(status(empty)).toBe('missing');
    const broken = tempRoot();
    writeBundle(broken, { checkpoint: checkpointJson([]) });
    expect(status(broken)).toBe('invalid');
    expect(createResumePlan(SID, false).resumeInstructions).toContain(
      'Resolve blocked planning reasons'
    );
  });
});
