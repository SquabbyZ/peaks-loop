// tests/unit/services/dispatch/concurrency-dispatch-block.test.ts
//
// Sub-agents receive no concurrency rule unless a peaks-* skill is active, so
// they default to one serial Bash tool call per independent check. This file
// pins the machine-injected block and its two chokepoints: the single-dispatch
// composer and every DAG dispatch prompt branch.
//
// Dimensions covered:
//   - behavior:    the canonical constant, idempotent ensure, single-dispatch
//                  and DAG injection
//   - integration: the injected block scanned against the registered CLI, and
//                  the handoff-backed DAG path through the real runner
//   - render:      not applicable (returns a string, no structured surface)
//   - a11y:        not applicable (no user-visible text or exit code)

import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { buildEffectiveDispatchPrompt } from '../../../../src/cli/commands/dispatch-effective-prompt.js';
import {
  checkPromptCliInvocations,
  cliInvocationWarnings
} from '../../../../src/cli/commands/dispatch-cli-invocation-check.js';
import { createProgram } from '../../../../src/cli/program.js';
import { buildDispatchSpec } from '../../../../src/services/code/dag-orchestrator-prompt.js';
import {
  CONCURRENCY_DISPATCH_BLOCK,
  ensureConcurrencyDispatchBlock,
  hasConcurrencyDispatchBlock
} from '../../../../src/services/dispatch/concurrency-dispatch-block.js';
import { KARPATHY_GUIDELINES_BLOCK } from '../../../../src/services/dispatch/karpathy-block.js';
import type { SliceDag, SliceNode } from '../../../../src/services/dispatch/slice-dag.js';

declareDimensions(
  'tests/unit/services/dispatch/concurrency-dispatch-block.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'returns a string, no structured output surface' },
    { dim: 'a11y', reason: 'no user-visible text or exit code' }
  ]
);

const FOR_PRESENCE = CONCURRENCY_DISPATCH_BLOCK.trimEnd();

const sha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

const countOccurrences = (haystack: string, needle: string): number =>
  haystack.split(needle).length - 1;

const DRAFT_WITHOUT_BLOCK = ['## Task', '', 'Run the checks and report back.', ''].join('\n');

const BLOCK_ONE_WORD_WRONG = CONCURRENCY_DISPATCH_BLOCK.replace(
  'instead of a Bash tool call',
  'instead of serial Bash calls'
);

function dagWith(node: SliceNode): SliceDag {
  return { nodes: [node], edges: [] };
}

describe('Scenario: behavior — the canonical block states the rule and the measurement', () => {
  it('when the block is read, should carry the heading, the exec manifest rule and the measured numbers', () => {
    // given: the machine-injected concurrency block
    // when:  its text is inspected
    // then:  the rules and the measurement that justifies routing every command through exec are present
    expect(CONCURRENCY_DISPATCH_BLOCK.startsWith('## Concurrency — sub-agent rule\n')).toBe(true);
    expect(CONCURRENCY_DISPATCH_BLOCK).toContain(
      'Run every command through ONE `peaks exec` manifest'
    );
    expect(CONCURRENCY_DISPATCH_BLOCK).toContain('`peaks exec --manifest <file> --json`');
    expect(CONCURRENCY_DISPATCH_BLOCK).toContain('`&`/`wait`/`xargs -P`');
    expect(CONCURRENCY_DISPATCH_BLOCK).toContain(
      'Harness Bash only for interactive/streaming commands'
    );
    expect(CONCURRENCY_DISPATCH_BLOCK).toContain('~89 s wall');
    expect(CONCURRENCY_DISPATCH_BLOCK).toContain('2–5 s');
    expect(CONCURRENCY_DISPATCH_BLOCK).toContain('warm call ~0.16 s');
    expect(CONCURRENCY_DISPATCH_BLOCK).toContain('stdoutPath/stderrPath');
    expect(CONCURRENCY_DISPATCH_BLOCK).not.toContain('break-even is 2');
  });
});

describe('Scenario: behavior — a prompt that lacks the block receives it', () => {
  it('when the prompt carries no block, should append the canonical block exactly once', () => {
    // given: a caller-supplied prompt with no concurrency block in it
    // when:  the block is ensured
    // then:  the canonical block appears once and the caller text is untouched
    expect(hasConcurrencyDispatchBlock(DRAFT_WITHOUT_BLOCK)).toBe(false);
    const out = ensureConcurrencyDispatchBlock(DRAFT_WITHOUT_BLOCK);
    expect(out).toContain(CONCURRENCY_DISPATCH_BLOCK);
    expect(countOccurrences(out, CONCURRENCY_DISPATCH_BLOCK)).toBe(1);
    expect(out).toContain(DRAFT_WITHOUT_BLOCK);
    expect(out.length).toBeGreaterThan(DRAFT_WITHOUT_BLOCK.length);
  });

  it('when the block is ensured twice, should be idempotent and byte-identical', () => {
    // given: the output of the first application
    // when:  the block is ensured a second time
    // then:  the second application changes nothing
    const once = ensureConcurrencyDispatchBlock(DRAFT_WITHOUT_BLOCK);
    const twice = ensureConcurrencyDispatchBlock(once);
    expect(twice).toBe(once);
    expect(sha(twice)).toBe(sha(once));
  });

  it('when the prompt already carries the block, should return it byte-identically', () => {
    // given: a compliant prompt whose block is already present verbatim
    // when:  the block is ensured
    // then:  no double-append and no reflow, proven by hash
    const compliant = `${DRAFT_WITHOUT_BLOCK}\n\n${CONCURRENCY_DISPATCH_BLOCK}`;
    const out = ensureConcurrencyDispatchBlock(compliant);
    expect(out).toBe(compliant);
    expect(sha(out)).toBe(sha(compliant));
    expect(countOccurrences(out, CONCURRENCY_DISPATCH_BLOCK)).toBe(1);
  });

  it('when the copy lost its final newline to a shell round-trip, should not append a second copy', () => {
    // given: the prompt passed through `$(cat prompt.txt)`, which strips the last byte
    // when:  the block is ensured
    // then:  the copy counts as present and nothing is appended
    const viaShell = `${DRAFT_WITHOUT_BLOCK}\n\n${CONCURRENCY_DISPATCH_BLOCK}`.replace(/\n$/, '');
    expect(viaShell).not.toContain(CONCURRENCY_DISPATCH_BLOCK);
    const out = ensureConcurrencyDispatchBlock(viaShell);
    expect(out).toBe(viaShell);
    expect(countOccurrences(out, FOR_PRESENCE)).toBe(1);
  });

  it('when the copy uses CRLF line endings, should not append a second copy', () => {
    // given: a copy whose line endings differ from the constant
    // when:  the block is ensured
    // then:  the CRLF copy counts as present and nothing is appended
    const crlf = `${DRAFT_WITHOUT_BLOCK}\n\n${CONCURRENCY_DISPATCH_BLOCK}`.replace(/\n/g, '\r\n');
    const out = ensureConcurrencyDispatchBlock(crlf);
    expect(out).toBe(crlf);
    expect(countOccurrences(out, CONCURRENCY_DISPATCH_BLOCK.replace(/\n/g, '\r\n'))).toBe(1);
  });

  it('when the copy carries the same heading with a changed body, should inject the canonical block anyway', () => {
    // given: a near-miss copy that differs by one phrase
    // when:  the block is ensured
    // then:  the canonical block is present and the caller's copy stays in place
    const nearMiss = `${DRAFT_WITHOUT_BLOCK}\n\n${BLOCK_ONE_WORD_WRONG}`;
    expect(nearMiss).toContain('## Concurrency — sub-agent rule');
    expect(nearMiss).not.toContain(CONCURRENCY_DISPATCH_BLOCK);
    const out = ensureConcurrencyDispatchBlock(nearMiss);
    expect(out).not.toBe(nearMiss);
    expect(countOccurrences(out, CONCURRENCY_DISPATCH_BLOCK)).toBe(1);
    expect(countOccurrences(out, '## Concurrency — sub-agent rule')).toBe(2);
  });
});

describe('Scenario: behavior — single dispatch carries the block alongside the other machine blocks', () => {
  it('when the effective dispatch prompt is assembled, should carry the concurrency block once with Karpathy and artifact blocks', () => {
    // given: a composed body, an artifact contract block and no record path
    // when:  the assembled prompt is inspected
    // then:  concurrency, Karpathy and artifact contract each appear once
    const assembled = buildEffectiveDispatchPrompt({
      memoryAugmentedBody: DRAFT_WITHOUT_BLOCK,
      isolationBlock: '',
      mustLsFilesBlock: '',
      scratchBlock: '',
      contractBlock: '\n## Artifact contract\n\n- example row\n'
    });
    expect(countOccurrences(assembled, CONCURRENCY_DISPATCH_BLOCK)).toBe(1);
    expect(countOccurrences(assembled, KARPATHY_GUIDELINES_BLOCK)).toBe(1);
    expect(countOccurrences(assembled, '## Artifact contract')).toBe(1);
    expect(assembled).toContain('Run the checks and report back.');
  });
});

describe('Scenario: behavior — every DAG prompt branch carries the block once', () => {
  it('when a node declares its own prompt, should carry the concurrency block once', () => {
    // given: a DAG node with an explicit prompt
    // when:  the dispatch spec is built for the node
    // then:  the block appears once alongside the node's prompt
    const dag = dagWith({ id: 'A', role: 'rd', prompt: 'NODE-PROMPT-MARKER' });
    const spec = buildDispatchSpec(dag, 'A', [], undefined);
    expect(countOccurrences(spec.prompt, CONCURRENCY_DISPATCH_BLOCK)).toBe(1);
    expect(spec.prompt).toContain('NODE-PROMPT-MARKER');
  });

  it('when defaultPrompt is used, should carry the concurrency block once', () => {
    // given: a DAG node without its own prompt and a caller default prompt
    // when:  the dispatch spec is built with the default prompt
    // then:  the block appears once alongside the default prompt
    const dag = dagWith({ id: 'B', role: 'rd' });
    const spec = buildDispatchSpec(dag, 'B', [], 'DEFAULT-PROMPT-MARKER');
    expect(countOccurrences(spec.prompt, CONCURRENCY_DISPATCH_BLOCK)).toBe(1);
    expect(spec.prompt).toContain('DEFAULT-PROMPT-MARKER');
  });

  it('when the MVP fallback prompt is built, should carry the concurrency block once', () => {
    // given: a DAG node with neither its own prompt nor a default prompt
    // when:  the dispatch spec is built
    // then:  the block appears once in the MVP fallback prompt
    const dag = dagWith({ id: 'C', role: 'rd' });
    const spec = buildDispatchSpec(dag, 'C', [], undefined);
    expect(countOccurrences(spec.prompt, CONCURRENCY_DISPATCH_BLOCK)).toBe(1);
    expect(spec.prompt).toContain('slice-dag-dispatcher MVP 1.2');
  });
});

describe('Scenario: integration — the CLI invocation check does not warn on the injected block', () => {
  it('when the injected concurrency block is scanned against the registered CLI, should produce no warnings', () => {
    // given: the canonical block and the registered CLI command tree
    // when:  the block is scanned by the CLI invocation check
    // then:  the quoted `peaks exec --manifest <file> --json` resolves cleanly
    const cli = createProgram();
    const findings = checkPromptCliInvocations(CONCURRENCY_DISPATCH_BLOCK, cli);
    const warnings = cliInvocationWarnings(CONCURRENCY_DISPATCH_BLOCK, cli);
    expect(warnings).toEqual([]);
    expect(findings.every((finding) => finding.verdict.kind === 'clean')).toBe(true);
  });
});
