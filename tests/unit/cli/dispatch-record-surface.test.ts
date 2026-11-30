// tests/unit/cli/dispatch-record-surface.test.ts
//
// rid-532 follow-up (mutation-coverage): the dispatch surface behind
// `--applied-criteria`. The record writer, the command spec and the shared
// role/status vocabulary were only partly exercised, so mutated branches
// survived. These cases assert the OBSERVABLE contract (help text, record
// fields, warnings, refusals) — each one names the behaviour a mutant breaks.
//
// Dimensions covered: render (help text), behavior, integration (fs + record).
// Dimensions omitted:
//   - a11y: no separate accessibility surface; refusal text is asserted as
//     behaviour, not as a screen-reader-visible affordance.

import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo } from '../_setup/io.js';
import { buildDispatchCommandSpec } from '../../../src/cli/commands/dispatch-command-spec.js';
import { writeDispatchRecord } from '../../../src/cli/commands/dispatch-record-write.js';
import { validateHeartbeatArguments } from '../../../src/cli/commands/heartbeat-commands-validation.js';
import {
  deprecatedReviewerWarnings,
  summarizeBatchResults,
  validateRole,
  type DispatchOptions
} from '../../../src/cli/commands/sub-agent-shared.js';
import { batchCounterPath } from '../../../src/services/dispatch/batch-counter.js';
import type { SubAgentToolCall } from '../../../src/services/dispatch/sub-agent-dispatcher-types.js';

declareDimensions(
  'tests/unit/cli/dispatch-record-surface.test.ts',
  ['render', 'behavior', 'integration'],
  [
    {
      dim: 'a11y',
      reason: 'no separate accessibility surface; refusal text is asserted as behaviour'
    }
  ]
);

const SESSION_ID = 'rid-532-surface';
const ARTIFACT_DIR = join('.peaks', '_sub_agents', SESSION_ID, 'artifacts');

let project: string;
let exitCodeBefore: typeof process.exitCode;

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), 'rid-532-surface-'));
  exitCodeBefore = process.exitCode;
});

afterEach(() => {
  process.exitCode = exitCodeBefore;
  try {
    rmSync(project, { recursive: true, force: true });
  } catch {
    // Windows open-handle race on the tmp dir; it is reapable either way.
  }
});

function makeToolCall(): SubAgentToolCall {
  return { name: 'Task', args: {}, toolCallVersion: '2.0.0' };
}

interface WriteOverrides {
  options?: DispatchOptions;
  isolationMode?: 'worktree' | 'container' | null;
  batchId?: string;
}

function runWriteRecord(overrides: WriteOverrides = {}): {
  record: Record<string, unknown>;
  artifactMeta: ReturnType<typeof writeDispatchRecord>['artifactMeta'];
  warnings: string[];
} {
  const warnings: string[] = [];
  const result = writeDispatchRecord({
    options: overrides.options ?? {},
    projectRoot: project,
    sid: SESSION_ID,
    rid: 'rid-532',
    role: 'rd',
    effectivePrompt: 'probe prompt',
    toolCall: makeToolCall(),
    batchId: overrides.batchId ?? 'batch-test',
    isolationMode: overrides.isolationMode ?? null,
    leaseId: null,
    auditPlan: null,
    warnings
  });
  const record = JSON.parse(readFileSync(result.dispatchRecordPath, 'utf8')) as Record<
    string,
    unknown
  >;
  return { record, artifactMeta: result.artifactMeta, warnings };
}

function artifactPath(name: string): string {
  return join(project, ARTIFACT_DIR, name);
}

describe('Scenario: render — the dispatch help documents its contract', () => {
  it('when the dispatch spec is freshly loaded, should carry every documented phrase', async () => {
    // given: a freshly evaluated dispatch command spec module
    // when:  its description and option help are read
    // then:  each documented phrase survives and no option is left undescribed
    vi.resetModules();
    const fresh = await import('../../../src/cli/commands/dispatch-command-spec.js');
    const dispatch = fresh.buildDispatchCommandSpec(new Command('sub-agent'));
    const description = dispatch.description();
    expect(description).toContain('Build an IDE-specific tool-call descriptor');
    expect(description).toContain('Dry-run by design');
    expect(description).toContain('environment. Flags: --write-artifact (G7)');
    expect(description).toContain('--force (G9 CLI');
    expect(description).toContain('sub-agent-dispatch.md');
    expect(description).toContain('orchestrator contract');
    for (const option of dispatch.options) {
      expect(option.description.length).toBeGreaterThan(0);
    }
  });

  it('when the role argument is declared, should be optional and documented', () => {
    // given: the dispatch command spec
    // when:  its first registered argument is inspected
    // then:  it is the optional role and its help names the --from-dag exemption
    const roleArgument = buildDispatchCommandSpec(new Command('sub-agent')).registeredArguments[0];
    if (roleArgument === undefined) {
      throw new Error('the dispatch command must declare its role argument');
    }
    expect(roleArgument.name()).toBe('role');
    expect(roleArgument.required).toBe(false);
    expect(roleArgument.description).toContain('required unless --from-dag is provided');
  });
});

describe('Scenario: behavior — role validation', () => {
  it('when the role is a plain word, should be accepted', () => {
    // given: a well-formed role string
    // when:  validateRole checks it
    // then:  there is no rejection reason
    expect(validateRole('rd')).toBeNull();
  });

  it('when the role is empty, should refuse it', () => {
    // given: an empty role string
    // when:  validateRole checks it
    // then:  it is refused as non-empty-required
    expect(validateRole('')).toBe('role must be a non-empty string');
  });

  it('when the role is not a string, should refuse it', () => {
    // given: a non-string value cast past the type system
    // when:  validateRole checks it
    // then:  it is refused as non-empty-required rather than crashed on
    expect(validateRole(123 as unknown as string)).toBe('role must be a non-empty string');
  });

  it('when the role exceeds 256 chars, should refuse it as too long', () => {
    // given: a 257-character role
    // when:  validateRole checks it
    // then:  the length ceiling rejects it
    expect(validateRole('a'.repeat(257))).toBe('role must be ≤ 256 chars');
  });

  it('when the role is exactly 256 chars, should accept it', () => {
    // given: a role at the length ceiling
    // when:  validateRole checks it
    // then:  the boundary itself is still valid
    expect(validateRole('a'.repeat(256))).toBeNull();
  });

  it('when the role contains a space, should refuse it', () => {
    // given: a role with a word-separating space
    // when:  validateRole checks it
    // then:  whitespace is rejected
    expect(validateRole('a b')).toBe('role must not contain whitespace or control characters');
  });

  it('when the role contains a control character, should refuse it', () => {
    // given: a role with a C0 control byte
    // when:  validateRole checks it
    // then:  the control character is rejected
    expect(validateRole('a\u0001b')).toBe('role must not contain whitespace or control characters');
  });

  it('when the role contains DEL, should refuse it', () => {
    // given: a role with a 0x7F delete byte
    // when:  validateRole checks it
    // then:  DEL is rejected even though it is not whitespace
    expect(validateRole('a\u007fb')).toBe('role must not contain whitespace or control characters');
  });
});

describe('Scenario: behavior — deprecated reviewer routing', () => {
  it('when the role is current, should return no warnings', () => {
    // given: a role still in the fan-out
    // when:  deprecatedReviewerWarnings is asked
    // then:  the list is empty
    expect(deprecatedReviewerWarnings('rd')).toEqual([]);
  });

  it('when the role is a removed reviewer, should warn and name the audit reroute', () => {
    // given: a reviewer removed from the RD fan-out
    // when:  deprecatedReviewerWarnings is asked
    // then:  one advisory names the deprecation and both audit skills
    const warnings = deprecatedReviewerWarnings('security-reviewer');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('removed from the RD fan-out');
    expect(warnings[0]).toContain('security-audit run');
    expect(warnings[0]).toContain('proceeds for back-compat');
    expect(warnings[0]).toContain('accepted by the rd:qa-handoff prereq');
  });
});

describe('Scenario: behavior — batch result summary', () => {
  it('when results mix the four statuses, should count each status on its own', () => {
    // given: two cancelled results, one timeout, and one done and failed
    // when:  the batch is summarised
    // then:  cancelled and timeout are counted separately, not swapped
    const results = [
      { status: 'done' },
      { status: 'failed' },
      { status: 'cancelled' },
      { status: 'cancelled' },
      { status: 'timeout' }
    ] as unknown as Parameters<typeof summarizeBatchResults>[0];
    expect(summarizeBatchResults(results)).toEqual({
      total: 5,
      done: 1,
      failed: 1,
      cancelled: 2,
      timeout: 1
    });
  });
});

describe('Scenario: behavior — the graph binding on the record', () => {
  it('when a graph node is named, should persist the node and its graph handles', () => {
    // given: a dispatch naming a node, workflow and graph ref
    // when:  the record is written
    // then:  all three handles land on the record unchanged
    const { record } = runWriteRecord({
      options: { graphNode: 'n1', workflowId: 'wf-1', graphRef: 'graphs/wf-1.json' }
    });
    expect(record.graphNodeId).toBe('n1');
    expect(record.workflowId).toBe('wf-1');
    expect(record.graphRef).toBe('graphs/wf-1.json');
  });

  it('when no graph node is named, should provision one on demand', () => {
    // given: a dispatch that names no graph node
    // when:  the record is written
    // then:  a node is provisioned and bound to the derived workflow
    const { record } = runWriteRecord({ options: {} });
    expect(typeof record.graphNodeId).toBe('string');
    expect(String(record.graphNodeId)).toMatch(/^dispatch-rd-/);
    expect(record.workflowId).toBe(`dispatch-${SESSION_ID}`);
    expect(record.graphRef).toBe(`graphs/dispatch-${SESSION_ID}.json`);
  });

  it('when the graph node is an empty string, should provision one instead of binding an empty id', () => {
    // given: a dispatch whose graph node is the empty string
    // when:  the record is written
    // then:  the empty value is treated as absent and a real node is bound
    const { record } = runWriteRecord({ options: { graphNode: '' } });
    expect(record.graphNodeId).not.toBeNull();
    expect(String(record.graphNodeId)).toMatch(/^dispatch-rd-/);
  });
});

describe('Scenario: integration — the G7 artifact meta', () => {
  it('when the artifact file exists, should attach its size, digest and index', () => {
    // given: a real artifact file under the session's artifacts directory
    // when:  the record is written with --write-artifact
    // then:  the returned meta describes that file
    const content = 'artifact body';
    const file = artifactPath('probe.md');
    mkdirSync(join(project, ARTIFACT_DIR), { recursive: true });
    writeFileSync(file, content, 'utf8');
    const { artifactMeta } = runWriteRecord({ options: { writeArtifact: file } });
    expect(artifactMeta).not.toBeNull();
    expect(artifactMeta?.path).toBe(file);
    expect(artifactMeta?.size).toBe(Buffer.byteLength(content));
    expect(artifactMeta?.sha256).toBe(createHash('sha256').update(content).digest('hex'));
    expect(artifactMeta?.idx).toBe(1);
    expect(artifactMeta?.summary).toBeNull();
    expect(artifactMeta?.status).toBe('created');
  });

  it('when the artifact file is missing, should warn instead of attaching a meta', () => {
    // given: a safe artifact path with no file behind it
    // when:  the record is written with --write-artifact
    // then:  no meta is attached and the warning names the missing file
    mkdirSync(join(project, ARTIFACT_DIR), { recursive: true });
    const { artifactMeta, warnings } = runWriteRecord({
      options: { writeArtifact: artifactPath('absent.md') }
    });
    expect(artifactMeta).toBeNull();
    expect(warnings).toContain('ARTIFACT_NOT_FOUND');
  });

  it('when the artifact path escapes the artifacts directory, should warn that it is invalid', () => {
    // given: an absolute path outside .peaks/_sub_agents/
    // when:  the record is written with --write-artifact
    // then:  no meta is attached and the warning marks the path invalid
    const outside = join(project, 'outside.md');
    writeFileSync(outside, 'x', 'utf8');
    const { artifactMeta, warnings } = runWriteRecord({ options: { writeArtifact: outside } });
    expect(artifactMeta).toBeNull();
    expect(warnings.some((w) => w.startsWith('ARTIFACT_PATH_INVALID:'))).toBe(true);
  });

  it('when --write-artifact is absent, should attach no meta and warn nothing', () => {
    // given: a dispatch that names no artifact
    // when:  the record is written
    // then:  the artifact branch is skipped entirely
    const { artifactMeta, warnings } = runWriteRecord({ options: { graphNode: 'n1' } });
    expect(artifactMeta).toBeNull();
    expect(warnings).toEqual([]);
  });

  it('when the artifact path is an empty string, should treat it as absent', () => {
    // given: an empty --write-artifact value
    // when:  the record is written
    // then:  the empty path is skipped exactly as if the flag were omitted
    const { artifactMeta, warnings } = runWriteRecord({ options: { writeArtifact: '' } });
    expect(artifactMeta).toBeNull();
    expect(warnings).toEqual([]);
  });
});

describe('Scenario: behavior — the isolation stamp and batch warning', () => {
  it('when an isolation mode is set, should stamp a parseable start timestamp', () => {
    // given: a dispatch recorded under an isolation mode
    // when:  the record is written
    // then:  the start timestamp is an ISO string the dashboard can read
    const { record } = runWriteRecord({
      options: { graphNode: 'n1' },
      isolationMode: 'container'
    });
    expect(typeof record.isolationStartedAt).toBe('string');
    expect(Number.isNaN(Date.parse(String(record.isolationStartedAt)))).toBe(false);
  });

  it('when no isolation mode is set, should leave the start timestamp null', () => {
    // given: a dispatch recorded without isolation
    // when:  the record is written
    // then:  the start timestamp stays null
    const { record } = runWriteRecord({ options: { graphNode: 'n1' }, isolationMode: null });
    expect(record.isolationStartedAt).toBeNull();
  });

  it('when the batch counter is already over the limit, should append the RL-1 warning', () => {
    // given: a batch counter pre-seeded at the empirical limit
    // when:  another dispatch is recorded in the same batch
    // then:  the dispatch warnings carry the over-limit notice
    const batchId = 'batch-over';
    const sessionDir = join(project, '.peaks', '_sub_agents', SESSION_ID);
    mkdirSync(sessionDir, { recursive: true });
    writeFileSync(
      batchCounterPath(project, SESSION_ID, batchId),
      JSON.stringify({
        batchId,
        sessionId: SESSION_ID,
        createdAt: new Date().toISOString(),
        count: 6
      }),
      'utf8'
    );
    const { warnings } = runWriteRecord({ options: { graphNode: 'n1' }, batchId });
    expect(warnings.some((w) => w.includes('RL-1'))).toBe(true);
  });
});

describe('Scenario: behavior — the shared vocabularies', () => {
  it('when the preflight is freshly loaded, should accept a short prompt and name the roles on refusal', async () => {
    // given: a freshly evaluated preflight module
    // when:  a short prompt is accepted and an invalid role is refused
    // then:  the short prompt passes the size limit and the refusal lists the roles
    vi.resetModules();
    const fresh = await import('../../../src/cli/commands/dispatch-preflight.js');
    const accepted = makeCapturedIo();
    expect(
      fresh.preflightDispatch(accepted.io, 'rd', { prompt: 'short prompt' }, true)
    ).not.toBeNull();
    const refused = makeCapturedIo();
    expect(fresh.preflightDispatch(refused.io, 'bad role', { prompt: 'x' }, true)).toBeNull();
    const envelope = JSON.parse(refused.captured.text()) as { nextActions: string[] };
    const hints = envelope.nextActions.join(' ');
    expect(hints).toContain('qa-business-<*>');
    expect(hints).toContain('general-purpose');
  });

  it('when the validator is freshly loaded, should accept every documented heartbeat status', async () => {
    // given: a freshly evaluated heartbeat validator module
    // when:  each status the runtime documents is checked
    // then:  none of them is refused
    vi.resetModules();
    const fresh = await import('../../../src/cli/commands/heartbeat-commands-validation.js');
    const { io } = makeCapturedIo();
    const statuses = [
      'queued',
      'running',
      'finalizing',
      'done',
      'failed',
      'stale',
      'cancelled',
      'no-execution',
      'never-started',
      'unreadable'
    ];
    for (const status of statuses) {
      const result = fresh.validateHeartbeatArguments(
        io,
        true,
        { status, progress: '50' },
        '/tmp/r.json'
      );
      expect(result.ok).toBe(true);
    }
  });

  it('when an unknown heartbeat status is checked, should refuse it and name the vocabulary', () => {
    // given: a status outside the documented set
    // when:  the heartbeat argument validator checks it
    // then:  it is refused and the message lists "unreadable"
    const { io, captured } = makeCapturedIo();
    const result = validateHeartbeatArguments(
      io,
      true,
      { status: 'bogus', progress: '50' },
      '/tmp/r.json'
    );
    expect(result.ok).toBe(false);
    expect(captured.text()).toContain('unreadable');
  });
});
