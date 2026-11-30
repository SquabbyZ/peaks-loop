// tests/unit/cli/commands/dispatch-tool-call-slice-attribution.test.ts
//
// `buildDispatchToolCall` stamps a dispatch tool call with the isolation
// lease and records one dispatch observability event. This file pins the
// slice-attribution field rid-507 added (`sliceRid`), the role-vocabulary
// filter beside it, the isolation env stamp (worktree vs container), and the
// refusal envelope for an IDE that cannot dispatch the role.
//
// WHY THE EVENT IS READ BACK FROM DISK. The emit is fire-and-forget; the only
// honest witness to what it recorded is the session's metrics file.
//
// Dimensions covered:
//   - behavior: the returned tool call — args, env, and the unstamped path
//   - integration: the real metrics store and the real provenance store
//   - render: the rejection envelope the CLI prints
//   - a11y: the refusal's exit code and message

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { buildDispatchToolCall } from '~/src/cli/commands/dispatch-tool-call.js';
import {
  SubAgentNotSupportedError,
  type SubAgentDispatcher
} from '~/src/services/dispatch/sub-agent-dispatcher.js';
import type { IdeAdapter } from '~/src/services/ide/ide-types.js';
import { readObservabilityEvents } from '~/src/services/observability/observability-service.js';
import {
  createDispatchProvenanceToken,
  DISPATCH_PROVENANCE_ENV,
  readDispatchProvenance
} from '~/src/services/worktree/dispatch-provenance.js';

declareDimensions('tests/unit/cli/commands/dispatch-tool-call-slice-attribution.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SID = '2026-11-29-session-tool-call';
const PROMPT = 'do the slice';
const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

function projectRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-tool-call-'));
  roots.push(root);
  return root;
}

/** The module under test reads only `subAgentDispatcher`, so the fixture is that field. */
function adapterWith(buildToolCall: SubAgentDispatcher['buildToolCall']): IdeAdapter {
  const dispatcher: SubAgentDispatcher = {
    label: 'claude-code',
    supportsRole: () => true,
    buildToolCall
  };
  return { subAgentDispatcher: dispatcher } as unknown as IdeAdapter;
}

/** A dispatcher that returns a fixed Task call, echoing its prompt in the args. */
function taskDispatcher(args: Record<string, unknown> = {}): IdeAdapter {
  return adapterWith(({ prompt, requestId }) => ({
    name: 'Task',
    args: { subagent_type: 'general-purpose', description: `rid=${requestId}`, prompt, ...args }
  }));
}

describe('Scenario: integration — a dispatch is attributed to its slice', () => {
  it('when a dispatch is built, should record the slice rid and the dispatch detail', () => {
    // given: a throwaway root and a plain dispatch with no isolation
    // when: the tool call is built
    // then: the event on disk names the slice, the role, the IDE and the prompt size
    const root = projectRoot();
    const { io } = makeCapturedIo();
    const toolCall = buildDispatchToolCall(io, {
      adapter: taskDispatcher(),
      role: 'rd',
      effectivePrompt: PROMPT,
      rid: 'rid-tool-1',
      sid: SID,
      projectRoot: root,
      isolationMode: null,
      leaseId: null,
      asJson: true
    });
    expect(toolCall).not.toBeNull();
    const [event] = readObservabilityEvents(root, SID);
    expect(event?.category).toBe('dispatch');
    expect(event?.sliceRid).toBe('rid-tool-1');
    expect(event?.role).toBe('rd');
    expect(event?.detail).toEqual({
      requestId: 'rid-tool-1',
      ide: 'claude-code',
      promptBytes: PROMPT.length
    });
  });

  it('when a worktree lease is active, should stamp the env and write the provenance', () => {
    // given: a dispatch under a worktree lease, whose tool call already has env
    // when: the tool call is built
    // then: the lease id and the profile paths are stamped, existing env is kept, and the provenance reads back
    const root = projectRoot();
    const { io } = makeCapturedIo();
    const toolCall = buildDispatchToolCall(io, {
      adapter: taskDispatcher({ env: { KEEP: 'yes' } }),
      role: 'rd',
      effectivePrompt: PROMPT,
      rid: 'rid-tool-2',
      sid: SID,
      projectRoot: root,
      isolationMode: 'worktree',
      leaseId: 'lease-1',
      asJson: true
    });
    expect(toolCall?.args['isolation']).toBe('worktree');
    const env = toolCall?.args['env'] as Record<string, string>;
    expect(env['KEEP']).toBe('yes');
    expect(env['PEAKS_WORKTREE_LEASE_ID']).toBe('lease-1');
    expect(env['PEAKS_PLAYWRIGHT_USER_DATA_DIR']).toBe(
      join(root, '.peaks', '_runtime', SID, 'pw-profiles', 'rid-tool-2')
    );
    expect(env['PEAKS_PLAYWRIGHT_PROFILE_NAME']).toBe('dispatch-rid-tool-2');
    const token = env[DISPATCH_PROVENANCE_ENV];
    expect(token).toBe(
      createDispatchProvenanceToken({ sessionId: SID, requestId: 'rid-tool-2', leaseId: 'lease-1' })
    );
    expect(
      readDispatchProvenance({ projectRoot: root, sessionId: SID, token: String(token) })
    ).toMatchObject({
      sessionId: SID,
      requestId: 'rid-tool-2',
      leaseId: 'lease-1',
      isolation: 'worktree'
    });
  });

  it('when a container lease is active, should stamp the env without a provenance token', () => {
    // given: a dispatch under a container lease
    // when: the tool call is built
    // then: the lease id is stamped but no worktree provenance is written
    const root = projectRoot();
    const { io } = makeCapturedIo();
    const toolCall = buildDispatchToolCall(io, {
      adapter: taskDispatcher(),
      role: 'rd',
      effectivePrompt: PROMPT,
      rid: 'rid-tool-3',
      sid: SID,
      projectRoot: root,
      isolationMode: 'container',
      leaseId: 'lease-2',
      asJson: true
    });
    expect(toolCall?.args['isolation']).toBe('container');
    const env = toolCall?.args['env'] as Record<string, string>;
    expect(env['PEAKS_WORKTREE_LEASE_ID']).toBe('lease-2');
    expect(env[DISPATCH_PROVENANCE_ENV]).toBeUndefined();
    expect(
      readDispatchProvenance({
        projectRoot: root,
        sessionId: SID,
        token: createDispatchProvenanceToken({
          sessionId: SID,
          requestId: 'rid-tool-3',
          leaseId: 'lease-2'
        })
      })
    ).toBeNull();
  });
});

describe('Scenario: behavior — the role filter and the unstamped path', () => {
  it('when the role is outside the schema vocabulary, should record no role', () => {
    // given: a business subdivision role the schema does not know
    // when: the tool call is built
    // then: the event still carries the slice, but no role that would drop it at schema validation
    const root = projectRoot();
    const { io } = makeCapturedIo();
    buildDispatchToolCall(io, {
      adapter: taskDispatcher(),
      role: 'qa-business',
      effectivePrompt: PROMPT,
      rid: 'rid-tool-4',
      sid: SID,
      projectRoot: root,
      isolationMode: null,
      leaseId: null,
      asJson: true
    });
    const [event] = readObservabilityEvents(root, SID);
    expect(event?.sliceRid).toBe('rid-tool-4');
    expect(event?.role).toBeUndefined();
  });

  it('when isolation is requested without a lease, should return the call unstamped', () => {
    // given: a worktree isolation mode with no lease id
    // when: the tool call is built
    // then: no isolation stamp and no env block are added
    const root = projectRoot();
    const { io } = makeCapturedIo();
    const toolCall = buildDispatchToolCall(io, {
      adapter: taskDispatcher(),
      role: 'rd',
      effectivePrompt: PROMPT,
      rid: 'rid-tool-5',
      sid: SID,
      projectRoot: root,
      isolationMode: 'worktree',
      leaseId: null,
      asJson: true
    });
    expect(toolCall?.args).toEqual({
      subagent_type: 'general-purpose',
      description: 'rid=rid-tool-5',
      prompt: PROMPT
    });
  });

  it('when the builder throws an unexpected error, should rethrow it', () => {
    // given: a dispatcher that fails for a reason other than an unsupported role
    // when: the tool call is built
    // then: the error escapes — only the unsupported-role class is caught
    const { io } = makeCapturedIo();
    const adapter = adapterWith(() => {
      throw new Error('boom');
    });
    expect(() =>
      buildDispatchToolCall(io, {
        adapter,
        role: 'rd',
        effectivePrompt: PROMPT,
        rid: 'rid-tool-6',
        sid: SID,
        projectRoot: projectRoot(),
        isolationMode: null,
        leaseId: null,
        asJson: true
      })
    ).toThrow('boom');
  });
});

describe('Scenario: render — the unsupported-IDE envelope', () => {
  it('when the IDE cannot dispatch the role, should print the failure envelope', () => {
    // given: a dispatcher that throws SubAgentNotSupportedError
    // when: the tool call is built
    // then: the JSON envelope names the failure code and carries no tool call
    const root = projectRoot();
    const { io, captured } = makeCapturedIo();
    const adapter = adapterWith(() => {
      throw new SubAgentNotSupportedError('qa');
    });
    const result = buildDispatchToolCall(io, {
      adapter,
      role: 'qa',
      effectivePrompt: PROMPT,
      rid: 'rid-tool-7',
      sid: SID,
      projectRoot: root,
      isolationMode: null,
      leaseId: null,
      asJson: true
    });
    expect(result).toBeNull();
    const envelope = JSON.parse(captured.text()) as {
      ok: boolean;
      command: string;
      code: string;
      data: { role: string; toolCall: null };
    };
    expect(envelope.ok).toBe(false);
    expect(envelope.command).toBe('sub-agent.dispatch');
    expect(envelope.code).toBe('IDE_NOT_SUPPORTED');
    expect(envelope.data).toEqual({ role: 'qa', toolCall: null, dispatchRecordPath: null });
  });
});

describe('Scenario: a11y — the refusal is visible to the operator', () => {
  it('when the dispatch is refused, should message the failure and set the exit code', () => {
    // given: a dispatcher that cannot support the role
    // when: the tool call is built with text output
    // then: the operator sees the reason and the process reports failure
    const exitBefore = process.exitCode;
    try {
      const { io, captured } = makeCapturedIo();
      const adapter = adapterWith(() => {
        throw new SubAgentNotSupportedError('qa');
      });
      buildDispatchToolCall(io, {
        adapter,
        role: 'qa',
        effectivePrompt: PROMPT,
        rid: 'rid-tool-8',
        sid: SID,
        projectRoot: projectRoot(),
        isolationMode: null,
        leaseId: null,
        asJson: false
      });
      expect(captured.stderrText()).toContain('IDE_NOT_SUPPORTED');
      expect(captured.stderrText()).toContain('Switch IDE');
      expect(process.exitCode).toBe(1);
    } finally {
      process.exitCode = exitBefore;
    }
  });
});
