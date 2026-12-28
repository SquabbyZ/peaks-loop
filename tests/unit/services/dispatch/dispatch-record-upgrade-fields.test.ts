// tests/unit/services/dispatch/dispatch-record-upgrade-fields.test.ts
//
// Branch coverage for the dispatch-record upgrade field parsers:
// throwing legacy core fields, toolCall defaults and refusals, lifecycle and
// heartbeat defaults, serviceKill/autoCompact/tokenUsage filtering, stall and
// workflow guards, audit plan retention and the assembled 4.1.0 record shape.
//
// Dimensions covered:
//   - behavior: pure parsing and defaulting of legacy records
//   - a11y:     the error messages thrown for malformed legacy fields
// Omitted:
//   - render:      the parser returns a structured record, not stdout
//   - integration: the module is pure and reads no filesystem state

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  buildUpgradedRecord,
  parseUpgradeRecordLegacyFields,
  parseUpgradeRecordMigrationFields
} from '../../../../src/services/dispatch/dispatch-record-upgrade-fields.js';

declareDimensions(
  'tests/unit/services/dispatch/dispatch-record-upgrade-fields.test.ts',
  ['behavior', 'a11y'],
  [
    { dim: 'render', reason: 'the parser returns a structured record, not rendered output' },
    { dim: 'integration', reason: 'the module is pure and touches no filesystem or process state' }
  ]
);

const CREATED_AT = '2026-01-01T00:00:00.000Z';

function legacyBase(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    role: 'rd',
    requestId: 'rid-1',
    sessionId: 'sid-1',
    prompt: 'do the work',
    toolCall: { name: 'Task', args: { prompt: 'x' }, toolCallVersion: '3.0.0' },
    createdAt: CREATED_AT,
    ...overrides
  };
}

describe('Scenario: behavior — legacy core fields and toolCall parsing', () => {
  it('when a complete legacy record is parsed, should keep every core field and the tool call', () => {
    // given: a legacy record with a string toolCallVersion and object args
    // when: parseUpgradeRecordLegacyFields runs
    // then: the strings are returned unchanged and the tool call keeps its args and version
    const parsed = parseUpgradeRecordLegacyFields(
      legacyBase({ role: 'qa', requestId: 'rid-9', sessionId: 'sid-9', prompt: 'verify' })
    );

    expect(parsed).toEqual({
      role: 'qa',
      requestId: 'rid-9',
      sessionId: 'sid-9',
      prompt: 'verify',
      toolCall: { name: 'Task', args: { prompt: 'x' }, toolCallVersion: '3.0.0' },
      createdAt: CREATED_AT
    });
  });

  it('when toolCall args are non-object and the version is missing, should default them', () => {
    // given: a toolCall with an array args value and a numeric version
    // when: parseUpgradeRecordLegacyFields runs for each
    // then: args becomes an empty object and the version becomes 2.0.0
    const noVersion = parseUpgradeRecordLegacyFields(
      legacyBase({ toolCall: { name: 'Task', args: ['x'] } })
    );
    const numericVersion = parseUpgradeRecordLegacyFields(
      legacyBase({ toolCall: { name: 'Task', args: null, toolCallVersion: 7 } })
    );

    expect(noVersion.toolCall).toEqual({ name: 'Task', args: {}, toolCallVersion: '2.0.0' });
    expect(numericVersion.toolCall).toEqual({
      name: 'Task',
      args: {},
      toolCallVersion: '2.0.0'
    });
  });

  it('when toolCall is missing or malformed, should throw the documented error', () => {
    // given: malformed toolCall shapes — undefined, null, a string, an array and a non-string name
    // when: parseUpgradeRecordLegacyFields runs on each
    // then: each throws the exact toolCall error
    const badToolCalls: unknown[] = [undefined, null, 'Task', [], { name: 42, args: {} }, {}];
    for (const toolCall of badToolCalls) {
      expect(() => parseUpgradeRecordLegacyFields(legacyBase({ toolCall }))).toThrow(
        'Dispatch record toolCall must be { name, args }'
      );
    }
  });

  it('when a required legacy string field is missing or non-string, should name the field and type', () => {
    // given: records missing role, a numeric prompt, and missing createdAt
    // when: parseUpgradeRecordLegacyFields runs on each
    // then: the thrown message names the field and the observed type
    expect(() => parseUpgradeRecordLegacyFields(legacyBase({ role: undefined }))).toThrow(
      "Dispatch record field 'role' must be a string (got undefined)"
    );
    expect(() => parseUpgradeRecordLegacyFields(legacyBase({ prompt: 42 }))).toThrow(
      "Dispatch record field 'prompt' must be a string (got number)"
    );
    expect(() => parseUpgradeRecordLegacyFields(legacyBase({ createdAt: undefined }))).toThrow(
      "Dispatch record field 'createdAt' must be a string (got undefined)"
    );
  });
});

describe('Scenario: behavior — migration, stall, workflow and merge-back fields', () => {
  it('when migration fields are absent, should apply every legacy default', () => {
    // given: an empty record with no post-v3 fields
    // when: parseUpgradeRecordMigrationFields runs
    // then: every field receives its documented default
    expect(parseUpgradeRecordMigrationFields({})).toEqual({
      stage: null,
      leaseId: null,
      isolationStartedAt: null,
      serviceKill: [],
      mergeBackAttempts: 0,
      workflowId: null,
      graphNodeId: null,
      graphRef: null,
      mode: 'in-process',
      autoCompactEvents: [],
      tokenUsage: null,
      auditPlan: null,
      handoff: null,
      durationMs: null
    });
  });

  it('when migration fields are malformed or invalid, should reject them in favour of defaults', () => {
    // given: empty stage, bad lease/workflow ids and non-numeric or negative counters
    // when: parseUpgradeRecordMigrationFields runs
    // then: invalid values fall back to null, empty array or zero
    const parsed = parseUpgradeRecordMigrationFields({
      stage: '',
      leaseId: 'NOT-HEX',
      isolationStartedAt: '',
      serviceKill: 'not-an-array',
      mergeBackAttempts: -1,
      workflowId: 'has space',
      graphNodeId: 'x'.repeat(201),
      graphRef: 7,
      mode: 'another-mode',
      autoCompactEvents: { at: 1 },
      tokenUsage: { promptTokens: '1', completionTokens: 2 },
      auditPlan: { profile: 'cli', base: 'security:x' }
    });

    expect(parsed).toEqual({
      stage: null,
      leaseId: null,
      isolationStartedAt: null,
      serviceKill: [],
      mergeBackAttempts: 0,
      workflowId: null,
      graphNodeId: null,
      graphRef: null,
      mode: 'in-process',
      autoCompactEvents: [],
      tokenUsage: null,
      auditPlan: null,
      handoff: null,
      durationMs: null
    });
  });

  it('when mergeBackAttempts is non-finite or non-numeric, should default it to zero', () => {
    // given: NaN, Infinity, a string and undefined for mergeBackAttempts
    // when: parseUpgradeRecordMigrationFields runs on each
    // then: every malformed value becomes zero
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, '3', undefined]) {
      expect(
        parseUpgradeRecordMigrationFields({ mergeBackAttempts: value }).mergeBackAttempts
      ).toBe(0);
    }
  });

  it('when migration fields are valid, should keep them and filter malformed entries', () => {
    // given: a rich record with valid ids, counters, mixed serviceKill and autoCompact entries and token usage
    // when: parseUpgradeRecordMigrationFields runs
    // then: valid entries survive, invalid entries are dropped and counters are floored
    const auditPlan = {
      profile: 'cli',
      base: ['security:path-traversal-and-filesystem-trust'],
      added: [],
      removed: []
    };
    const parsed = parseUpgradeRecordMigrationFields({
      stage: 'implement',
      leaseId: '0123456789abcdef',
      isolationStartedAt: CREATED_AT,
      serviceKill: [
        { pid: 1, name: 'node', signal: 'SIGTERM', exitCode: null },
        { pid: 2, name: 'node', signal: 'SIGKILL', exitCode: 0, skipped: true, reason: 'done' },
        null,
        'bad',
        { pid: '1', name: 'node', signal: 'SIGTERM', exitCode: null },
        { pid: 1, name: 2, signal: 'SIGTERM', exitCode: null },
        { pid: 1, name: 'node', signal: 2, exitCode: null },
        { pid: 1, name: 'node', signal: 'SIGTERM', exitCode: '0' }
      ],
      mergeBackAttempts: 2.9,
      workflowId: 'wf-1_a.b',
      graphNodeId: 'node-1.b',
      graphRef: '/refs/heads/main',
      mode: 'detached',
      autoCompactEvents: [
        { at: 1, threshold: '0.85', tokensBefore: 100, tokensAfter: 80 },
        { at: 2, threshold: '0.95', tokensBefore: 200, tokensAfter: 20, scratchFile: 'notes.md' },
        { at: 3, threshold: '0.5', tokensBefore: 10, tokensAfter: 5 },
        { at: '4', threshold: '0.85', tokensBefore: 10, tokensAfter: 5 },
        { at: 5, threshold: '0.85', tokensBefore: 'x', tokensAfter: 5 },
        { at: 6, threshold: '0.85', tokensBefore: 10, tokensAfter: 'x' },
        null,
        'entry'
      ],
      tokenUsage: { promptTokens: 10, completionTokens: 5, totalCostUsd: 0.25 },
      auditPlan
    });

    expect(parsed.stage).toBe('implement');
    expect(parsed.leaseId).toBe('0123456789abcdef');
    expect(parsed.isolationStartedAt).toBe(CREATED_AT);
    expect(parsed.serviceKill).toEqual([
      { pid: 1, name: 'node', signal: 'SIGTERM', exitCode: null },
      { pid: 2, name: 'node', signal: 'SIGKILL', exitCode: 0, skipped: true, reason: 'done' }
    ]);
    expect(parsed.mergeBackAttempts).toBe(2);
    expect(parsed.workflowId).toBe('wf-1_a.b');
    expect(parsed.graphNodeId).toBe('node-1.b');
    expect(parsed.graphRef).toBe('/refs/heads/main');
    expect(parsed.mode).toBe('detached');
    expect(parsed.autoCompactEvents).toEqual([
      { at: 1, threshold: '0.85', tokensBefore: 100, tokensAfter: 80 },
      { at: 2, threshold: '0.95', tokensBefore: 200, tokensAfter: 20, scratchFile: 'notes.md' }
    ]);
    expect(parsed.tokenUsage).toEqual({
      promptTokens: 10,
      completionTokens: 5,
      totalCostUsd: 0.25
    });
    expect(parsed.auditPlan).toBe(auditPlan);
  });

  it('when totalCostUsd is absent or not a number, should omit it from tokenUsage', () => {
    // given: token usage without cost and with a string cost
    // when: parseUpgradeRecordMigrationFields runs on each
    // then: the numeric counters remain and no totalCostUsd key is present
    const withoutCost = parseUpgradeRecordMigrationFields({
      tokenUsage: { promptTokens: 1, completionTokens: 2 }
    });
    const stringCost = parseUpgradeRecordMigrationFields({
      tokenUsage: { promptTokens: 1, completionTokens: 2, totalCostUsd: '0.5' }
    });

    expect(withoutCost.tokenUsage).toEqual({ promptTokens: 1, completionTokens: 2 });
    expect(stringCost.tokenUsage).toEqual({ promptTokens: 1, completionTokens: 2 });
    expect('totalCostUsd' in (withoutCost.tokenUsage ?? {})).toBe(false);
  });
});

describe('Scenario: behavior — legacy state and assembled record shape', () => {
  it('when a legacy record has state fields, should keep valid values and filter invalid entries', () => {
    // given: valid heartbeats plus malformed ones, a valid status/outcome, mixed artifact paths and a batch id
    // when: buildUpgradedRecord runs
    // then: only valid heartbeats and string artifacts survive and all state fields are preserved
    const record = buildUpgradedRecord(
      legacyBase({
        heartbeats: [
          { at: CREATED_AT, status: 'running', progress: 0.5, note: null },
          { at: CREATED_AT, status: 'done', progress: 1, note: 'finished' },
          null,
          { at: 1, status: 'running', progress: 0.5, note: null },
          { at: CREATED_AT, status: 'bogus', progress: 0.5, note: null },
          { at: CREATED_AT, status: 'running', progress: '0.5', note: null },
          { at: CREATED_AT, status: 'running', progress: 0.5, note: 7 }
        ],
        lastBeatAt: CREATED_AT,
        status: 'cancelled',
        completedAt: CREATED_AT,
        outcome: 'timeout',
        artifactPaths: ['src/a.ts', 1, null, 'src/b.ts'],
        disposed: true,
        disposedAt: CREATED_AT,
        batchId: 'batch-x'
      }),
      'claude'
    );

    expect(record.heartbeats).toEqual([
      { at: CREATED_AT, status: 'running', progress: 0.5, note: null },
      { at: CREATED_AT, status: 'done', progress: 1, note: 'finished' }
    ]);
    expect(record.lastBeatAt).toBe(CREATED_AT);
    expect(record.status).toBe('cancelled');
    expect(record.completedAt).toBe(CREATED_AT);
    expect(record.outcome).toBe('timeout');
    expect(record.artifactPaths).toEqual(['src/a.ts', 'src/b.ts']);
    expect(record.disposed).toBe(true);
    expect(record.disposedAt).toBe(CREATED_AT);
    expect(record.batchId).toBe('batch-x');
  });

  it('when a minimal legacy record is upgraded, should fill every default and keep the vendor', () => {
    // given: a legacy record carrying only the required strings and a basic toolCall
    // when: buildUpgradedRecord runs
    // then: the full 4.1.0 record has safe defaults and the supplied vendor
    const record = buildUpgradedRecord(legacyBase({ toolCall: { name: 'Task', args: {} } }), null);

    expect(record).toEqual({
      version: '4.1.0',
      createdAt: CREATED_AT,
      completedAt: null,
      outcome: 'no-execution',
      artifactPaths: [],
      disposed: false,
      disposedAt: null,
      role: 'rd',
      requestId: 'rid-1',
      sessionId: 'sid-1',
      prompt: 'do the work',
      toolCall: { name: 'Task', args: {}, toolCallVersion: '2.0.0' },
      batchId: 'legacy-batch',
      heartbeats: [],
      lastBeatAt: null,
      status: 'unreadable',
      stage: null,
      leaseId: null,
      isolationStartedAt: null,
      serviceKill: [],
      mergeBackAttempts: 0,
      workflowId: null,
      graphNodeId: null,
      graphRef: null,
      mode: 'in-process',
      vendor: null,
      autoCompactEvents: [],
      tokenUsage: null,
      auditPlan: null,
      handoff: null,
      durationMs: null
    });
    expect(Object.keys(record)).toEqual([
      'version',
      'createdAt',
      'completedAt',
      'outcome',
      'artifactPaths',
      'disposed',
      'disposedAt',
      'role',
      'requestId',
      'sessionId',
      'prompt',
      'toolCall',
      'batchId',
      'heartbeats',
      'lastBeatAt',
      'status',
      'stage',
      'leaseId',
      'isolationStartedAt',
      'serviceKill',
      'mergeBackAttempts',
      'workflowId',
      'graphNodeId',
      'graphRef',
      'mode',
      'vendor',
      'autoCompactEvents',
      'tokenUsage',
      'auditPlan',
      'handoff',
      'durationMs'
    ]);
  });

  it('when batchId or telemetry fields are wrong types, should default them without throwing', () => {
    // given: an empty batchId, non-array heartbeats/artifactPaths and malformed token usage
    // when: buildUpgradedRecord runs
    // then: all malformed values degrade to documented defaults
    const record = buildUpgradedRecord(
      legacyBase({
        batchId: '',
        heartbeats: 'not-array',
        artifactPaths: 'not-array',
        lastBeatAt: 5,
        completedAt: 5,
        disposedAt: 5,
        disposed: 'true',
        outcome: 'weird',
        status: 'weird',
        tokenUsage: null
      }),
      'copilot'
    );

    expect(record.batchId).toBe('legacy-batch');
    expect(record.heartbeats).toEqual([]);
    expect(record.artifactPaths).toEqual([]);
    expect(record.lastBeatAt).toBeNull();
    expect(record.completedAt).toBeNull();
    expect(record.disposedAt).toBeNull();
    expect(record.disposed).toBe(false);
    expect(record.outcome).toBe('no-execution');
    expect(record.status).toBe('unreadable');
    expect(record.vendor).toBe('copilot');
  });
});
