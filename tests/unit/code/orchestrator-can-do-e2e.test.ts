// tests/unit/code/orchestrator-can-do-e2e.test.ts
//
// End-to-end verdict probes for the hard-blocked path families, split out of
// orchestrator-can-do.test.ts (5.0.8). Every case is moved verbatim.
//
// Dimensions covered: behavior (the verdict for each blocked/allowed family),
// integration (the public evaluateOrchestratorCanDo surface).
// Omitted: render (envelope-shape cases live in the sibling file), a11y (CLI
// hint wording lives in the sibling file).

import { describe, expect, it } from 'vitest';
import { declareDimensions } from '../_setup/4dim-template.js';
import { evaluateOrchestratorCanDo } from '~/src/services/code/orchestrator-can-do';

declareDimensions(
  'tests/unit/code/orchestrator-can-do-e2e.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'envelope and CLI shapes live in orchestrator-can-do.test.ts' },
    { dim: 'a11y', reason: 'nextActions CLI-hint wording lives in orchestrator-can-do.test.ts' }
  ]
);

// ---------------------------------------------------------------------------
// Slice 2026-08-06-codegate-vendor-neutral — end-to-end BDD probes
// ---------------------------------------------------------------------------

describe('Scenario: behavior — orchestrator-can-do end-to-end BDD for slice 2026-08-06-codegate', () => {
  it('given slice-spec mentioning src/, when probe runs, then canDoInSession=false with requires-sub-agent-dispatch', async () => {
    // given: a slice-spec naming a src/ path
    // when:  the public probe runs with an available sub-agent
    // then:  the verdict is blocked and names requires-sub-agent-dispatch
    const result = await evaluateOrchestratorCanDo({
      sliceSpec: 'modify src/services/foo.ts',
      projectRoot: '.',
      probeSubAgentAvailable: async () => true,
      probeContextRatio: async () => ({ ratio: 0.4, source: 'claude-code-env' })
    });
    expect(result.canDoInSession).toBe(false);
    expect(result.q1HardBlockedPath).toBe(true);
    expect(result.blockers.some((b) => b.includes('requires-sub-agent-dispatch'))).toBe(true);
  });

  it('given slice-spec mentioning tests/unit/, when probe runs, then canDoInSession=false', async () => {
    // given: a slice-spec naming a tests/unit/ path
    // when:  the public probe runs
    // then:  the verdict is blocked on the hard-blocked family
    const result = await evaluateOrchestratorCanDo({
      sliceSpec: 'add tests/unit/services/foo.test.ts',
      projectRoot: '.',
      probeSubAgentAvailable: async () => true,
      probeContextRatio: async () => ({ ratio: 0.4, source: 'claude-code-env' })
    });
    expect(result.canDoInSession).toBe(false);
    expect(result.q1HardBlockedPath).toBe(true);
  });

  it('given slice-spec mentioning tests/integration/, when probe runs, then canDoInSession=false', async () => {
    // given: a slice-spec naming a tests/integration/ path
    // when:  the public probe runs
    // then:  the verdict is blocked on the hard-blocked family
    const result = await evaluateOrchestratorCanDo({
      sliceSpec: 'add tests/integration/foo.test.ts',
      projectRoot: '.',
      probeSubAgentAvailable: async () => true,
      probeContextRatio: async () => ({ ratio: 0.4, source: 'claude-code-env' })
    });
    expect(result.canDoInSession).toBe(false);
    expect(result.q1HardBlockedPath).toBe(true);
  });

  it('given slice-spec mentioning config/, when probe runs, then canDoInSession=false', async () => {
    // given: a slice-spec naming a config/ path
    // when:  the public probe runs
    // then:  the verdict is blocked on the hard-blocked family
    const result = await evaluateOrchestratorCanDo({
      sliceSpec: 'update config/peaks.json',
      projectRoot: '.',
      probeSubAgentAvailable: async () => true,
      probeContextRatio: async () => ({ ratio: 0.4, source: 'claude-code-env' })
    });
    expect(result.canDoInSession).toBe(false);
    expect(result.q1HardBlockedPath).toBe(true);
  });

  it('given slice-spec mentioning bin/, when probe runs, then canDoInSession=false', async () => {
    // given: a slice-spec naming a bin/ path
    // when:  the public probe runs
    // then:  the verdict is blocked on the hard-blocked family
    const result = await evaluateOrchestratorCanDo({
      sliceSpec: 'rewrite bin/peaks.js',
      projectRoot: '.',
      probeSubAgentAvailable: async () => true,
      probeContextRatio: async () => ({ ratio: 0.4, source: 'claude-code-env' })
    });
    expect(result.canDoInSession).toBe(false);
    expect(result.q1HardBlockedPath).toBe(true);
  });

  it('given slice-spec mentioning scripts/, when probe runs, then canDoInSession=false', async () => {
    // given: a slice-spec naming a scripts/ path
    // when:  the public probe runs
    // then:  the verdict is blocked on the hard-blocked family
    const result = await evaluateOrchestratorCanDo({
      sliceSpec: 'update scripts/release.sh',
      projectRoot: '.',
      probeSubAgentAvailable: async () => true,
      probeContextRatio: async () => ({ ratio: 0.4, source: 'claude-code-env' })
    });
    expect(result.canDoInSession).toBe(false);
    expect(result.q1HardBlockedPath).toBe(true);
  });

  it('given slice-spec mentioning only .peaks/, when probe runs, then canDoInSession=true (allow-listed)', async () => {
    // given: a slice-spec naming only an allow-listed .peaks/ path
    // when:  the public probe runs
    // then:  the verdict is true with no blockers
    const result = await evaluateOrchestratorCanDo({
      sliceSpec: 'sediment lesson to .peaks/memory/2026-08-06-codegate.md',
      projectRoot: '.',
      probeSubAgentAvailable: async () => true,
      probeContextRatio: async () => ({ ratio: 0.4, source: 'claude-code-env' })
    });
    expect(result.canDoInSession).toBe(true);
    expect(result.q1HardBlockedPath).toBe(false);
    expect(result.q1SourceCodeTouched).toBe(false);
    expect(result.blockers).toEqual([]);
  });

  it('given slice-spec mentioning only skills/, when probe runs, then canDoInSession=true', async () => {
    // given: a slice-spec naming only an allow-listed skills/ path
    // when:  the public probe runs
    // then:  the verdict is true with no blockers
    const result = await evaluateOrchestratorCanDo({
      sliceSpec: 'update skills/peaks-code/SKILL.md',
      projectRoot: '.',
      probeSubAgentAvailable: async () => true,
      probeContextRatio: async () => ({ ratio: 0.4, source: 'claude-code-env' })
    });
    expect(result.canDoInSession).toBe(true);
    expect(result.q1HardBlockedPath).toBe(false);
    expect(result.blockers).toEqual([]);
  });
});
