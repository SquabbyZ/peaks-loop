// tests/unit/cli/commands/asset-crystallize-runner.test.ts
//
// The `asset.crystallize` action body and every failure envelope: invalid
// trigger, brief-section guard, recommendation rejection, service integrity
// errors, rethrow of unknown failures, and the happy path that writes the
// loop + bee + crystallization event.
//
// Dimensions covered: behavior, render, integration, a11y.

import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';

const control = vi.hoisted(() => ({
  briefError: null as unknown,
  safeRenderResult: null as unknown,
  serviceError: null as unknown,
  crystallizeResult: null as unknown
}));

vi.mock('../../../../src/services/crystallization/index.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/crystallization/index.js')>();
  return {
    ...actual,
    parseEvidenceBrief: (input: unknown) => {
      if (control.briefError !== null) throw control.briefError;
      return actual.parseEvidenceBrief(input);
    },
    safeRenderRecommendationPayload: (input: unknown) => {
      if (control.safeRenderResult !== null) {
        return control.safeRenderResult as ReturnType<
          typeof actual.safeRenderRecommendationPayload
        >;
      }
      return actual.safeRenderRecommendationPayload(input);
    }
  };
});

vi.mock('../../../../src/cli/commands/asset-command-shared.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/cli/commands/asset-command-shared.js')>();
  return {
    ...actual,
    createCrystallizationService: (
      db: Parameters<typeof actual.createCrystallizationService>[0]
    ) => {
      if (control.serviceError !== null) {
        const fake = {
          crystallize: () => {
            throw control.serviceError;
          }
        };
        return fake as unknown as ReturnType<typeof actual.createCrystallizationService>;
      }
      if (control.crystallizeResult !== null) {
        const fake = { crystallize: () => control.crystallizeResult };
        return fake as unknown as ReturnType<typeof actual.createCrystallizationService>;
      }
      return actual.createCrystallizationService(db);
    }
  };
});

import {
  BriefSectionError,
  CrystallizationIntegrityError
} from '../../../../src/services/crystallization/index.js';
import { runAssetCrystallize } from '../../../../src/cli/commands/asset-crystallize-runner.js';
import type { CrystallizeOptions } from '../../../../src/cli/commands/asset-crystallize-payload.js';

declareDimensions('tests/unit/cli/commands/asset-crystallize-runner.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command?: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  nextActions: string[];
};

let savedExitCode: typeof process.exitCode;
const roots: string[] = [];

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.briefError = null;
  control.safeRenderResult = null;
  control.serviceError = null;
  control.crystallizeResult = null;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  control.briefError = null;
  control.safeRenderResult = null;
  control.serviceError = null;
  control.crystallizeResult = null;
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-asset-runner-'));
  roots.push(root);
  return root;
}

function baseOptions(
  project: string,
  overrides: Partial<CrystallizeOptions> = {}
): CrystallizeOptions {
  return {
    fromTask: 'task-1',
    loopId: 'loop-onboarding',
    loopName: 'Loop Onboarding',
    loopScenario: 'Onboard a new contributor to peaks-loop.',
    loopTriggerPolicy: 'Match: onboard contributor',
    loopInteractionPolicy: 'Human-NL-Choice-Only',
    loopFeedbackPolicy: 'Brief is NL-primary; counts feed bullets.',
    loopEvolutionPolicy: 'Darwin-style ratchet.',
    loopSuccessCriterion: ['row written'],
    loopEvaluatorPolicy: ['independent scorer'],
    loopVersion: '0.1.0',
    beeName: 'bee-onboarding',
    beeVersion: '0.1.0',
    beeDescription: 'Main bee for onboarding.',
    beeRelationReason: 'primary bee',
    briefWhatHappened: 'Walked a new contributor through crystallization end-to-end.',
    briefWhyItMatters: 'Without this, contributors cannot land a real change.',
    briefWhatLearned: '4-section brief framing drives explicit user choice.',
    briefWhatAction: 'Promote this run to a stable loop after 2 cycles.',
    briefBullet: ['3 phases'],
    sourceTrace: ['trace-onboarding-1'],
    evaluatorSummary: 'scorer OK',
    userDecisionSummary: 'user picked create',
    trigger: 'user_explicit',
    project,
    json: true,
    ...overrides
  };
}

function envelopeOf(text: string): Envelope {
  return JSON.parse(text) as Envelope;
}

describe('(a11y) refusals before any database side effect', () => {
  it('when the trigger is invalid, should refuse in JSON and text modes', async () => {
    // given: a project and a trigger value outside the allowed enum
    // when: crystallize runs with JSON and then with text output
    // then: both report ASSET_INVALID_TRIGGER, exit 1 and write no .peaks tree
    const project = makeProject();
    const jsonRun = makeCapturedIo();
    await runAssetCrystallize(jsonRun.io, baseOptions(project, { trigger: 'bogus', json: true }));
    const envelope = envelopeOf(jsonRun.captured.text());
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('ASSET_INVALID_TRIGGER');
    expect(envelope.message).toContain('user_explicit');
    expect(envelope.data).toEqual({ trigger: 'bogus' });
    expect(envelope.nextActions).toContain('Pass a valid --trigger value.');
    expect(process.exitCode).toBe(1);
    expect(existsSync(join(project, '.peaks'))).toBe(false);

    process.exitCode = 0;
    const textRun = makeCapturedIo();
    await runAssetCrystallize(textRun.io, baseOptions(project, { trigger: 'bogus', json: false }));
    expect(textRun.captured.stderrText()).toContain('ASSET_INVALID_TRIGGER:');
    expect(textRun.captured.stdout).toEqual([]);
    expect(process.exitCode).toBe(1);
  });

  it('when parsing the brief throws BriefSectionError, should report MISSING_BRIEF_SECTION', async () => {
    // given: parseEvidenceBrief throwing the brief-section error with findings
    // when: crystallize runs with JSON output
    // then: the envelope names every finding, the provided flags, and the two next actions
    const project = makeProject();
    control.briefError = new BriefSectionError('brief action missing', [
      { path: 'what_action', message: 'Required' }
    ]);
    const { io, captured } = makeCapturedIo();
    await runAssetCrystallize(io, baseOptions(project, { json: true }));
    const envelope = envelopeOf(captured.text());
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('MISSING_BRIEF_SECTION');
    expect(envelope.message).toBe('brief action missing');
    expect(envelope.data).toEqual({
      findings: [{ path: 'what_action', message: 'Required' }],
      flagsProvided: ['what_happened', 'why_it_matters', 'what_learned', 'what_action']
    });
    expect(envelope.nextActions).toHaveLength(2);
    expect(process.exitCode).toBe(1);
    expect(existsSync(join(project, '.peaks'))).toBe(false);
  });

  it('when parsing the brief throws an unknown error, should rethrow it', async () => {
    // given: parseEvidenceBrief throwing a plain Error
    // when: crystallize runs
    // then: the error escapes the command instead of becoming an envelope
    const project = makeProject();
    const boom = new Error('unexpected parse failure');
    control.briefError = boom;
    const { io } = makeCapturedIo();
    await expect(runAssetCrystallize(io, baseOptions(project))).rejects.toBe(boom);
  });

  it('when the recommendation is rejected without a code, should fall back to MISSING_BRIEF_SECTION', async () => {
    // given: a brief that parses but an over-long evaluator summary rejected by the schema
    // when: crystallize runs with JSON output
    // then: the fallback code is MISSING_BRIEF_SECTION and the provided brief is echoed
    const project = makeProject();
    const { io, captured } = makeCapturedIo();
    await runAssetCrystallize(
      io,
      baseOptions(project, { evaluatorSummary: 'x'.repeat(1001), json: true })
    );
    const envelope = envelopeOf(captured.text());
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('MISSING_BRIEF_SECTION');
    expect(envelope.message).toContain('recommendation envelope rejected');
    expect(envelope.data.briefProvided).toMatchObject({
      what_happened: expect.stringContaining('Walked')
    });
    expect(envelope.nextActions).toHaveLength(2);
    expect(process.exitCode).toBe(1);
  });

  it('when the recommendation is rejected with a code, should print that code and its findings', async () => {
    // given: safeRenderRecommendationPayload returning an explicit refusal code
    // when: crystallize runs with JSON output
    // then: the envelope carries the explicit code and the returned findings
    const project = makeProject();
    control.safeRenderResult = {
      ok: false,
      code: 'MISSING_BRIEF_SECTION',
      findings: [{ path: 'brief.what_action', message: 'Required' }]
    };
    const { io, captured } = makeCapturedIo();
    await runAssetCrystallize(io, baseOptions(project, { json: true }));
    const envelope = envelopeOf(captured.text());
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('MISSING_BRIEF_SECTION');
    expect(envelope.data.findings).toEqual([{ path: 'brief.what_action', message: 'Required' }]);
    expect(process.exitCode).toBe(1);
  });
});

describe('(behavior) service failures are translated into envelopes', () => {
  it('when the service throws a CrystallizationIntegrityError, should pick the code-specific action', async () => {
    // given: the service throwing each integrity code in turn
    // when: crystallize runs with JSON output for each
    // then: the envelope code matches and the next action names the matching remediation
    const project = makeProject();
    type IntegrityCode = ConstructorParameters<typeof CrystallizationIntegrityError>[0];
    const cases: ReadonlyArray<readonly [IntegrityCode, string]> = [
      ['CRYSTALLIZATION_PRE_RUN', 'task_status=completed'],
      ['MISSING_BRIEF_SECTION', 'ALL FOUR brief sections'],
      ['CRYSTALLIZATION_TX_FAILED', 'Inspect the failure findings']
    ];
    for (const [code, expectedAction] of cases) {
      process.exitCode = 0;
      control.serviceError = new CrystallizationIntegrityError(code, `msg-${code}`, [
        { path: 'task', message: 'finding' }
      ]);
      const { io, captured } = makeCapturedIo();
      await runAssetCrystallize(io, baseOptions(project, { json: true }));
      const envelope = envelopeOf(captured.text());
      expect(envelope.ok).toBe(false);
      expect(envelope.code).toBe(code);
      expect(envelope.message).toBe(`msg-${code}`);
      expect(envelope.data).toEqual({ findings: [{ path: 'task', message: 'finding' }] });
      expect(envelope.nextActions[0]).toContain(expectedAction);
      expect(process.exitCode).toBe(1);
    }
  });

  it('when the service throws a BriefSectionError, should report MISSING_BRIEF_SECTION', async () => {
    // given: the service throwing BriefSectionError with a finding
    // when: crystallize runs with JSON output
    // then: the brief-section envelope is returned with its finding
    const project = makeProject();
    control.serviceError = new BriefSectionError('service brief missing', [
      { path: 'what_action', message: 'Required' }
    ]);
    const { io, captured } = makeCapturedIo();
    await runAssetCrystallize(io, baseOptions(project, { json: true }));
    const envelope = envelopeOf(captured.text());
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('MISSING_BRIEF_SECTION');
    expect(envelope.data).toEqual({ findings: [{ path: 'what_action', message: 'Required' }] });
    expect(envelope.nextActions).toEqual(['Pass all 4 brief sections (RL-7).']);
    expect(process.exitCode).toBe(1);
  });

  it('when the service throws an unknown error, should rethrow it', async () => {
    // given: the service throwing a plain Error
    // when: crystallize runs
    // then: the error escapes instead of being turned into a success
    const project = makeProject();
    const boom = new Error('service exploded');
    control.serviceError = boom;
    const { io } = makeCapturedIo();
    await expect(runAssetCrystallize(io, baseOptions(project))).rejects.toBe(boom);
  });
});

describe('(integration) the happy path persists the crystallized rows', () => {
  it('when every flag is valid, should print the recommendation and persisted result', async () => {
    // given: a temp project with a complete brief and valid trigger
    // when: crystallize runs with JSON output through the real service
    // then: the envelope is ok, the rows exist, and both next actions are offered
    const project = makeProject();
    const { io, captured } = makeCapturedIo();
    await runAssetCrystallize(io, baseOptions(project, { json: true }));
    const envelope = envelopeOf(captured.text());
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('asset.crystallize');
    const data = envelope.data as {
      recommendation: { brief: { what_action: string }; bullets: string[] };
      result: {
        loop_release_id: string;
        bee_release_id: number;
        crystallization_event_id: string;
      };
      nextActions: string[];
    };
    expect(data.recommendation.brief.what_action).toContain('Promote');
    expect(data.recommendation.bullets).toEqual(['3 phases']);
    expect(data.result.loop_release_id).toBe('loop-onboarding');
    expect(data.result.bee_release_id).toBeGreaterThan(0);
    expect(data.result.crystallization_event_id).toMatch(/^crys-[0-9a-f]{12}$/);
    expect(data.nextActions[0]).toContain('peaks loop show --loop loop-onboarding');
    expect(data.nextActions[1]).toContain('peaks asset dispose');
    expect(existsSync(join(project, '.peaks', 'state.db'))).toBe(true);
    expect(process.exitCode).not.toBe(1);
  });

  it('when optional arrays and summary are omitted, should default them to empty values', async () => {
    // given: options with briefBullet, sourceTrace and evaluatorSummary absent
    // when: crystallize runs with JSON output
    // then: the recommendation renders empty defaults and the envelope is still ok
    const project = makeProject();
    const sparse: Record<string, unknown> = { ...baseOptions(project, { json: true }) };
    delete sparse['briefBullet'];
    delete sparse['sourceTrace'];
    delete sparse['evaluatorSummary'];
    const { io, captured } = makeCapturedIo();
    await runAssetCrystallize(io, sparse as unknown as CrystallizeOptions);
    const envelope = envelopeOf(captured.text());
    expect(envelope.ok).toBe(true);
    const data = envelope.data as {
      recommendation: {
        bullets: string[];
        source_trace_pointers: string[];
        evaluator_summary: { one_liner: string };
      };
    };
    expect(data.recommendation.bullets).toEqual([]);
    expect(data.recommendation.source_trace_pointers).toEqual([]);
    expect(data.recommendation.evaluator_summary.one_liner).toBe('');
  });
});
