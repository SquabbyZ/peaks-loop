// tests/unit/services/code-review/ecc-bridge-detection-branches.test.ts
//
// Branch coverage for the ECC detector and runEccCodeReview orchestrator:
// cache agent name fallback, every dispatchError formatting arm (Error,
// string, primitives, JSON object, unserializable), envelope malformed edges,
// and the dispatchable-vs-non-dispatchable run outcomes.
//
// Dimensions covered: behavior, render, a11y.
// Omitted:
//   integration — detectEcc and runEccCodeReview are pure over caller-supplied
//                 probes; there is no fs, subprocess, network or env boundary.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  detectEcc,
  runEccCodeReview,
  type EccEnvelope
} from '../../../../src/services/code-review/ecc-bridge.js';

declareDimensions(
  'tests/unit/services/code-review/ecc-bridge-detection-branches.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'pure detector and render orchestrator over caller-supplied probes; no boundary'
    }
  ]
);

const PASS_ENVELOPE: EccEnvelope = { passed: true, violations: [], gateAction: 'pass' };
const BLOCK_ENVELOPE: EccEnvelope = {
  passed: false,
  violations: [{ kind: 'correctness', line: 3, snippet: 'x = 1', hint: 'use ===' }],
  gateAction: 'block'
};

function dispatchFailedResult(dispatchError: unknown): {
  state: string;
  warning: string;
  nextActions: readonly string[];
} {
  const result = detectEcc({
    pluginInstalled: true,
    agentAvailable: true,
    dispatchError
  });
  if (result.state !== 'dispatch-failed') {
    throw new Error(`expected dispatch-failed, got ${result.state}`);
  }
  return {
    state: result.state,
    warning: result.warnings[0] ?? '',
    nextActions: result.nextActions
  };
}

describe('behavior — cache agent path resolution', () => {
  it('when the cache agent name is empty, should fall back to the default reviewer path', () => {
    // given: the plugin is missing but a cache agent is available with an empty name
    // when: detectEcc runs
    // then: the next action names the default code-reviewer materialized path
    const result = detectEcc({
      pluginInstalled: false,
      agentAvailable: false,
      cacheAgentAvailable: true,
      cacheAgentName: ''
    });

    expect(result.state).toBe('ready-via-cache');
    expect(result.nextActions.join(' ')).toContain('~/.peaks/agents/ecc/code-reviewer.md');
    expect(result.nextActions.join(' ')).not.toContain('~/.peaks/agents/ecc/.md');
  });

  it('when a custom cache agent name is provided, should name that resolved path', () => {
    // given: a cache agent named custom-reviewer
    // when: detectEcc runs with the plugin and agent both available via cache
    // then: the next action points at the custom materialized file
    const result = detectEcc({
      pluginInstalled: true,
      agentAvailable: false,
      cacheAgentAvailable: true,
      cacheAgentName: 'custom-reviewer'
    });

    expect(result.state).toBe('ready-via-cache');
    expect(result.warnings.join(' ')).toContain('code-reviewer');
    expect(result.nextActions.join(' ')).toContain('~/.peaks/agents/ecc/custom-reviewer.md');
  });
});

describe('a11y — dispatch error sentence formatting', () => {
  it('when the dispatch error is an Error, string, or primitive, should render its value', () => {
    // given: an Error, a plain string, a number, a boolean, and a bigint
    // when: detectEcc reports each dispatch error
    // then: each warning carries the readable value and never [object Object]
    const cases: ReadonlyArray<{ readonly value: unknown; readonly expected: string }> = [
      { value: new Error('boom'), expected: 'Agent dispatch failed: boom' },
      { value: 'plain failure', expected: 'Agent dispatch failed: plain failure' },
      { value: 42, expected: 'Agent dispatch failed: 42' },
      { value: true, expected: 'Agent dispatch failed: true' },
      { value: 10n, expected: 'Agent dispatch failed: 10' }
    ];

    for (const entry of cases) {
      const result = dispatchFailedResult(entry.value);
      expect(result.warning).toBe(entry.expected);
      expect(result.warning).not.toContain('[object Object]');
      expect(result.nextActions.join(' ')).toContain('code-review-ecc-degraded-to-inline');
    }
  });

  it('when the dispatch error is a JSON object or null, should serialize it as JSON', () => {
    // given: a plain object and null as dispatch errors
    // when: detectEcc reports each dispatch error
    // then: the warning echoes the JSON form rather than object coercion
    expect(dispatchFailedResult({ code: 'E_DENIED' }).warning).toBe(
      'Agent dispatch failed: {"code":"E_DENIED"}'
    );
    expect(dispatchFailedResult(null).warning).toBe('Agent dispatch failed: null');
  });

  it('when the dispatch error cannot be serialized, should fall back to unknown error', () => {
    // given: a function value and a circular object
    // when: detectEcc reports each dispatch error
    // then: both collapse to the unknown error placeholder
    const circular: Record<string, unknown> = { name: 'loop' };
    circular.self = circular;

    expect(dispatchFailedResult(() => undefined).warning).toBe(
      'Agent dispatch failed: unknown error'
    );
    expect(dispatchFailedResult(circular).warning).toBe('Agent dispatch failed: unknown error');
  });
});

describe('behavior — detector state branches', () => {
  it('when the plugin and agent are available with no envelope, should report ready', () => {
    // given: plugin installed and agent available with no dispatch error or envelope
    // when: detectEcc runs
    // then: state is ready with empty warnings and next actions
    const result = detectEcc({ pluginInstalled: true, agentAvailable: true });

    expect(result).toEqual({
      state: 'ready',
      pluginInstalled: true,
      agentAvailable: true,
      warnings: [],
      nextActions: []
    });
  });

  it('when the plugin and agent are available with a valid envelope, should report ready', () => {
    // given: plugin installed, agent available, and a valid pass envelope
    // when: detectEcc runs
    // then: the valid envelope does not downgrade the ready state
    const result = detectEcc({
      pluginInstalled: true,
      agentAvailable: true,
      envelope: PASS_ENVELOPE
    });

    expect(result.state).toBe('ready');
    expect(result.warnings).toEqual([]);
  });

  it('when the returned envelope is null, should report envelope-malformed', () => {
    // given: plugin and agent available but a null envelope
    // when: detectEcc runs
    // then: null is rejected as malformed rather than treated as absent
    const result = detectEcc({
      pluginInstalled: true,
      agentAvailable: true,
      envelope: null
    });

    expect(result.state).toBe('envelope-malformed');
    expect(result.warnings.join(' ')).toContain('failed envelope validation');
  });
});

describe('render — runEccCodeReview document outcomes', () => {
  it('when the native path is ready with a pass envelope, should adapt the markdown doc', () => {
    // given: plugin and agent available with a pass envelope
    // when: runEccCodeReview runs
    // then: the doc has pass verdict, zero critical count, and the Gate B3 marker
    const { detect, doc } = runEccCodeReview({
      rid: 'rid-ready',
      generatedAt: '2026-12-23T00:00:00.000Z',
      pluginInstalled: true,
      agentAvailable: true,
      envelope: PASS_ENVELOPE
    });

    expect(detect.state).toBe('ready');
    expect(doc).not.toBeNull();
    expect(doc?.verdict).toBe('pass');
    expect(doc?.counts).toEqual({ total: 0, byKind: {} });
    expect(doc?.body).toContain('## Findings');
    expect(doc?.body).toContain('CRITICAL: 0');
  });

  it('when the native path is ready but no envelope was returned, should return a null doc', () => {
    // given: plugin and agent available with no envelope
    // when: runEccCodeReview runs
    // then: the detector stays ready and the doc is null
    const { detect, doc } = runEccCodeReview({
      rid: 'rid-empty',
      generatedAt: '2026-12-23T00:00:00.000Z',
      pluginInstalled: true,
      agentAvailable: true
    });

    expect(detect.state).toBe('ready');
    expect(doc).toBeNull();
  });

  it('when a non-dispatchable state and an otherwise valid envelope are supplied, should return a null doc', () => {
    // given: dispatch errors, missing plugin, missing agent, and a malformed envelope
    // when: runEccCodeReview runs for each case
    // then: every non-dispatchable detect state returns doc null
    const cases = [
      runEccCodeReview({
        rid: 'rid-err',
        generatedAt: '2026-12-23T00:00:00.000Z',
        pluginInstalled: true,
        agentAvailable: true,
        dispatchError: new Error('boom'),
        envelope: BLOCK_ENVELOPE
      }),
      runEccCodeReview({
        rid: 'rid-plugin',
        generatedAt: '2026-12-23T00:00:00.000Z',
        pluginInstalled: false,
        agentAvailable: false,
        envelope: BLOCK_ENVELOPE
      }),
      runEccCodeReview({
        rid: 'rid-agent',
        generatedAt: '2026-12-23T00:00:00.000Z',
        pluginInstalled: true,
        agentAvailable: false,
        envelope: BLOCK_ENVELOPE
      }),
      runEccCodeReview({
        rid: 'rid-malformed',
        generatedAt: '2026-12-23T00:00:00.000Z',
        pluginInstalled: true,
        agentAvailable: true,
        envelope: { passed: 'nope' }
      })
    ];

    expect(cases.map((entry) => entry.detect.state)).toEqual([
      'dispatch-failed',
      'plugin-missing',
      'agent-missing',
      'envelope-malformed'
    ]);
    expect(cases.map((entry) => entry.doc)).toEqual([null, null, null, null]);
  });

  it('when the cache-backed path blocks with violations, should render the blocking doc', () => {
    // given: plugin and agent unavailable but a cache agent available with a block envelope
    // when: runEccCodeReview runs
    // then: the doc reports the block verdict and one critical violation
    const { detect, doc } = runEccCodeReview({
      rid: 'rid-cache-block',
      generatedAt: '2026-12-23T00:00:00.000Z',
      pluginInstalled: false,
      agentAvailable: false,
      cacheAgentAvailable: true,
      envelope: BLOCK_ENVELOPE
    });

    expect(detect.state).toBe('ready-via-cache');
    expect(doc?.verdict).toBe('block');
    expect(doc?.counts).toEqual({ total: 1, byKind: { correctness: 1 } });
    expect(doc?.body).toContain('CRITICAL: 1');
    expect(doc?.body).toContain('## Required Fixes');
  });
});
