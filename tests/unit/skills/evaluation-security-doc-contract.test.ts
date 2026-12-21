// tests/unit/skills/evaluation-security-doc-contract.test.ts
//
// Doc contract for the 2026-12-21 thematic additions: QA evaluation calibration,
// durable/sub-agent recovery, memory/rules hygiene, auditable test assets plus
// Agent/MCP security, and the low-priority E notes (state layering, Hyperfine,
// decision layer, rule-engine design). Each reference stays within the 250-line
// topic cap and is linked from its owning skill entry, with the concrete markers
// the workflow depends on.

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/skills/evaluation-security-doc-contract.test.ts',
  ['render', 'behavior', 'integration'],
  [{ dim: 'a11y', reason: 'the guard reads doc files; it prints nothing of its own' }]
);

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

const REFERENCE_DOCS = [
  'skills/bee/peaks-qa/references/agent-evaluation-calibration.md',
  'skills/bee/peaks-qa/references/test-case-generation.md',
  'skills/peaks-quality/references/test-confidence-metrics.md',
  'skills/peaks-maker/references/measured-effect.md',
  'skills/peaks-code/references/checkpoint-resume.md',
  'skills/peaks-code/references/step-11-memory-sediment.md',
  'skills/bee/peaks-txt/references/context-capsule.md',
  'skills/bee/peaks-security-audit/references/agent-and-mcp-security.md',
  'skills/peaks-code/references/frontend-architecture-and-delivery.md',
  'skills/peaks-quality/references/benchmark-evidence.md',
  'skills/peaks-idea/references/readiness-checklist.md',
  'skills/bee/peaks-prd/references/rule-engine-design.md'
] as const;

function read(relative: string): string {
  return readFileSync(join(REPO_ROOT, relative), 'utf8');
}

describe('(render) every thematic reference exists inside the topic line budget', () => {
  it('when the reference docs are measured, should each stay at or below 250 lines', () => {
    // given: the twelve reference docs touched by themes A-E
    // when: each file is read and counted by line
    // then: every topic document stays within the 250-line budget
    for (const relative of REFERENCE_DOCS) {
      const lines = read(relative).split('\n').length;
      expect(lines, relative).toBeLessThanOrEqual(251);
    }
  });
});

describe('(behavior) each theme carries its concrete reusable markers', () => {
  it('when the evaluation docs are read, should name Pass@k, Pass^k, Kappa and detection gaps', () => {
    // given: the A-theme evaluation calibration and quality references
    // when: the docs are searched for the metric and judge controls
    // then: the key calibration rules are present in both carriers
    const calibration = read('skills/bee/peaks-qa/references/agent-evaluation-calibration.md');
    expect(calibration).toContain('Pass@k');
    expect(calibration).toContain('Pass^k');
    expect(calibration).toContain('Kappa > 0.6');
    expect(calibration).toContain('not applicable');
    expect(calibration).toContain('valid failure');
    expect(calibration).toContain('detection gap');
    const confidence = read('skills/peaks-quality/references/test-confidence-metrics.md');
    expect(confidence).toContain('Kappa > 0.6');
    expect(confidence).toContain('detection gap');
    const effect = read('skills/peaks-maker/references/measured-effect.md');
    expect(effect).toContain('variance');
    expect(effect).toContain('Quality@K');
    expect(effect).toContain('shortcut');
  });

  it('when the recovery and memory docs are read, should name durable turns, idempotency and AGENTS hygiene', () => {
    // given: the B/C-theme recovery, memory and rules docs
    // when: the docs are searched for the recovery and memory contract
    // then: the durable identity, intent-first retry and rules hygiene markers are present
    const recovery = read('skills/peaks-code/references/checkpoint-resume.md');
    expect(recovery).toContain('Session');
    expect(recovery).toContain('Thread');
    expect(recovery).toContain('Turn');
    expect(recovery).toContain('idempotency key');
    expect(recovery).toContain('intent');
    expect(recovery).toContain('Context quarantine');
    const memory = read('skills/peaks-code/references/step-11-memory-sediment.md');
    expect(memory).toContain('Working');
    expect(memory).toContain('Episodic');
    expect(memory).toContain('Semantic');
    expect(memory).toContain('Procedural');
    expect(memory).toContain('AGENTS.md');
    expect(memory).toContain('program constraints');
    const capsule = read('skills/bee/peaks-txt/references/context-capsule.md');
    expect(capsule).toContain('Memory kinds and provenance');
    expect(capsule).toContain('source artifact');
  });

  it('when the asset and security docs are read, should name source_refs, roundtrip and the six MCP cases', () => {
    // given: the D-theme test-asset and Agent/MCP security docs
    // when: the docs are searched for the audit and boundary rows
    // then: traceability and all six automated MCP acceptance cases are present
    const assets = read('skills/bee/peaks-qa/references/test-case-generation.md');
    expect(assets).toContain('source_refs');
    expect(assets).toContain('roundtrip');
    expect(assets).toContain('valid=true');
    const security = read('skills/bee/peaks-security-audit/references/agent-and-mcp-security.md');
    expect(security).toContain('Six automated MCP acceptance cases');
    for (const row of [
      'Path traversal',
      'Private URL',
      'Oversized response',
      'Bad Origin',
      'Tool timeout',
      'Secret echo'
    ]) {
      expect(security, row).toContain(row);
    }
    expect(security).toContain('Host approval is a one-time decision');
    expect(security).toContain('idempotency key');
  });

  it('when the E-theme docs are read, should name state layering, Hyperfine v2, the decision layer and rule engine modules', () => {
    // given: the E-theme frontend, benchmark, readiness and PRD docs
    // when: the docs are searched for their concrete sections
    // then: each minimal E addition keeps its key checklist markers
    const frontend = read('skills/peaks-code/references/frontend-architecture-and-delivery.md');
    expect(frontend).toContain('State layering and scope');
    expect(frontend).toContain('subscribe');
    expect(frontend).toContain('unsubscribe');
    expect(frontend).toContain('Escalate only on a trigger');
    const benchmark = read('skills/peaks-quality/references/benchmark-evidence.md');
    expect(benchmark).toContain('Hyperfine v2.0');
    expect(benchmark).toContain('hardware');
    expect(benchmark).toContain('shell mode (`-S`)');
    const readiness = read('skills/peaks-idea/references/readiness-checklist.md');
    expect(readiness).toContain('Decision layer and responsibility boundary');
    expect(readiness).toContain('Three self-check signals');
    const engine = read('skills/bee/peaks-prd/references/rule-engine-design.md');
    expect(engine).toContain('Four modules');
    expect(engine).toContain('PRD six-step checklist');
    expect(engine).toContain('Gray release');
    expect(engine).toContain('Explain each hit');
  });
});

describe('(integration) the owning skills link their new references', () => {
  it('when each SKILL.md is read, should link its added reference', () => {
    // given: the five owning skill entry documents
    // when: each is searched for the reference link
    // then: the new or extended reference is discoverable from the entry doc
    expect(read('skills/bee/peaks-qa/SKILL.md')).toContain(
      'references/agent-evaluation-calibration.md'
    );
    expect(read('skills/bee/peaks-security-audit/SKILL.md')).toContain(
      'references/agent-and-mcp-security.md'
    );
    const code = read('skills/peaks-code/SKILL.md');
    expect(code).toContain('references/checkpoint-resume.md');
    expect(code).toContain('references/step-11-memory-sediment.md');
    expect(read('skills/bee/peaks-prd/SKILL.md')).toContain('references/rule-engine-design.md');
  });
});
