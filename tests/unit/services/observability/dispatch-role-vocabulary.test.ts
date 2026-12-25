// tests/unit/services/observability/dispatch-role-vocabulary.test.ts
//
// The observability sub-agent role vocabulary now covers the full internal
// orchestration set (prd / ui / rd / qa / sc / txt) alongside the review and
// audit roles, so dispatch events for prd / ui / sc / txt are no longer
// dropped by schema validation.
//
// Dimensions covered:
//   - behavior: the role vocabulary and the zod schema accept/reject decisions
//   - integration: emitted dispatch events and built dispatch tool calls read
//     back from the real metrics store on disk
// Dimensions omitted:
//   - render: the vocabulary is a schema record, not a rendered surface.
//   - a11y: no human-visible text or exit code is produced.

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
import {
  OBSERVABILITY_SUBAGENT_ROLES,
  ObservabilityEventSchema,
  emitDispatchEvent,
  readObservabilityEvents
} from '~/src/services/observability/observability-service.js';

declareDimensions(
  'tests/unit/services/observability/dispatch-role-vocabulary.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the vocabulary is a schema record, not a rendered surface' },
    { dim: 'a11y', reason: 'no human-visible text or exit code is produced' }
  ]
);

const EXPECTED_ROLES = [
  'rd',
  'qa',
  'code-reviewer',
  'karpathy-reviewer',
  'peaks-security-audit',
  'peaks-perf-audit',
  'prd',
  'ui',
  'sc',
  'txt'
] as const;

const ORCHESTRATION_ROLES = ['prd', 'ui', 'sc', 'txt'] as const;
const INVALID_ROLES = ['qa-business', 'security-reviewer', 'wizard', ''] as const;
const SID = '2026-12-25-session-role-vocab';
const PROMPT = 'do the slice';
const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

/** A throwaway project root; every emit and read below is scoped to it. */
function projectRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-obs-roles-'));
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

/** A dispatcher that returns a fixed Task call. */
function taskDispatcher(): IdeAdapter {
  return adapterWith(({ prompt, requestId }) => ({
    name: 'Task',
    args: { subagent_type: 'general-purpose', description: `rid=${requestId}`, prompt }
  }));
}

/** A schema-valid dispatch event; override the role to probe the vocabulary. */
function eventWithRole(role: string): unknown {
  return {
    schemaVersion: 1,
    ts: '2026-12-25T00:00:00.000Z',
    sessionId: SID,
    category: 'dispatch',
    role,
    detail: {}
  };
}

describe('Scenario: behavior — the schema role vocabulary', () => {
  it('when the role vocabulary is read, should contain every orchestration and review role', () => {
    // given: the exported sub-agent role vocabulary
    // when: it is compared with the full internal role set
    // then: every existing role is unchanged and prd/ui/sc/txt are included
    expect([...OBSERVABILITY_SUBAGENT_ROLES]).toEqual([...EXPECTED_ROLES]);
    expect(new Set(OBSERVABILITY_SUBAGENT_ROLES).size).toBe(EXPECTED_ROLES.length);
  });

  it('when each allowed role is parsed by the schema, should accept and preserve it', () => {
    // given: one schema-valid dispatch event per vocabulary role
    // when: each event is parsed by ObservabilityEventSchema
    // then: every event parses and the role round-trips unchanged
    for (const role of OBSERVABILITY_SUBAGENT_ROLES) {
      const parsed = ObservabilityEventSchema.safeParse(eventWithRole(role));
      expect(parsed.success).toBe(true);
      if (parsed.success) expect(parsed.data.role).toBe(role);
    }
  });

  it('when an unknown role is parsed by the schema, should reject it on the role field', () => {
    // given: dispatch events carrying roles outside the vocabulary
    // when: each event is parsed by ObservabilityEventSchema
    // then: parsing fails with an issue on the role field
    for (const role of INVALID_ROLES) {
      const parsed = ObservabilityEventSchema.safeParse(eventWithRole(role));
      expect(parsed.success).toBe(false);
      if (!parsed.success) {
        expect(parsed.error.issues.some((issue) => issue.path[0] === 'role')).toBe(true);
      }
    }
  });
});

describe('Scenario: integration — orchestration-role dispatches persist', () => {
  it('when a dispatch event is emitted for each orchestration role, should read it back with its role', () => {
    // given: a throwaway project root and a session
    // when: one dispatch event is emitted for each of prd/ui/sc/txt
    // then: each event is written and read back carrying its actual role
    const root = projectRoot();
    const results = ORCHESTRATION_ROLES.map((role) =>
      emitDispatchEvent({ projectRoot: root, sessionId: SID, role, rid: `rid-${role}` })
    );
    expect(results.every((result) => result.written)).toBe(true);
    const events = readObservabilityEvents(root, SID);
    expect(events.map((event) => event.role)).toEqual([...ORCHESTRATION_ROLES]);
  });

  it('when a dispatch tool call is built for an orchestration role, should store that role', () => {
    // given: a throwaway root and the dispatch builder
    // when: a tool call is built for each of prd/ui/sc/txt
    // then: every stored dispatch event carries the actual role instead of dropping it
    const root = projectRoot();
    const { io } = makeCapturedIo();
    for (const [index, role] of ORCHESTRATION_ROLES.entries()) {
      const toolCall = buildDispatchToolCall(io, {
        adapter: taskDispatcher(),
        role,
        effectivePrompt: PROMPT,
        rid: `rid-tool-${index}`,
        sid: SID,
        projectRoot: root,
        isolationMode: null,
        leaseId: null,
        asJson: true
      });
      expect(toolCall).not.toBeNull();
    }
    const events = readObservabilityEvents(root, SID);
    expect(events).toHaveLength(ORCHESTRATION_ROLES.length);
    expect(events.map((event) => event.role)).toEqual([...ORCHESTRATION_ROLES]);
    expect(events.every((event) => event.category === 'dispatch')).toBe(true);
  });

  it('when the IDE refuses an orchestration-role dispatch, should still return the refusal envelope', () => {
    // given: a dispatcher that throws SubAgentNotSupportedError for prd
    // when: the tool call is built for role prd
    // then: the builder returns null and no dispatch event is written
    const root = projectRoot();
    const { io } = makeCapturedIo();
    const adapter = adapterWith(() => {
      throw new SubAgentNotSupportedError('prd');
    });
    const result = buildDispatchToolCall(io, {
      adapter,
      role: 'prd',
      effectivePrompt: PROMPT,
      rid: 'rid-refused',
      sid: SID,
      projectRoot: root,
      isolationMode: null,
      leaseId: null,
      asJson: true
    });
    expect(result).toBeNull();
    expect(readObservabilityEvents(root, SID)).toEqual([]);
  });
});
