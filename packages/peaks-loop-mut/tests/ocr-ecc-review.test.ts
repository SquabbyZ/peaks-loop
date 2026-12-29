// packages/peaks-loop-mut/tests/ocr-ecc-review.test.ts
//
// OCR + ECC composition layer: the pure composer joins an injected ECC
// reviewer body with a delegation packet and the delegate-record output
// contract; the builder reads the materialized ECC agent and fails closed when
// it is missing or empty.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  OCR_DELEGATE_OUTPUT_CONTRACT,
  OcrEccReviewPromptError,
  buildOcrEccReviewPrompt,
  composeOcrEccReviewPrompt,
  composeOcrEccReviewersPrompt
} from '../src/services/agent/review/index.js';
import {
  ENVELOPE_SEVERITIES,
  parseEnvelope,
  type DelegatePacket
} from '../src/services/agent/ocr/index.js';

const AGENT_TEXT = '# ECC code reviewer\nCheck correctness and error handling.';

const BASE_PACKET: DelegatePacket = {
  schema_version: '1',
  mode: 'delegate',
  state: 'awaiting-envelope',
  findings: null,
  rid: 'ocr-ecc-v06',
  session: '2026-12-28-session-969edb',
  git: { from: 'main', to: 'HEAD', commit: null },
  detection: {
    languages: ['typescript'],
    changed_file_count: 2,
    unsupported_files: ['README.md']
  },
  cost: {
    total_files: 2,
    reviewable_count: 1,
    excluded_count: 1,
    total_insertions: 12,
    total_deletions: 3
  },
  selected_files: [
    {
      path: 'src/a.ts',
      status: 'modified',
      insertions: 12,
      deletions: 3,
      language: 'typescript',
      pattern: '**/*.ts'
    }
  ],
  excluded_files: [
    {
      path: 'README.md',
      status: 'modified',
      insertions: 1,
      deletions: 0,
      exclude_reason: 'unsupported_ext'
    }
  ],
  rules: [
    {
      group_id: 1,
      source: 'system',
      pattern: '**/*.ts',
      files: ['src/a.ts'],
      rule: '#### Dead Code\n- Remove unused declarations'
    }
  ],
  warnings: [],
  raw_output: null
};

function packetWith(overrides: Partial<DelegatePacket> = {}): DelegatePacket {
  return { ...BASE_PACKET, ...overrides };
}

let dir = '';

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ocr-ecc-review-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function materializeAgent(name: string, body: string): string {
  const agentsDir = join(dir, 'agents');
  mkdirSync(agentsDir, { recursive: true });
  writeFileSync(join(agentsDir, `${name}.md`), body, 'utf8');
  return agentsDir;
}

describe('Scenario: behavior — composeOcrEccReviewPrompt', () => {
  it('when given an agent body and a packet, should compose all packet sections and the contract', () => {
    // given: an injected ECC reviewer body and a full delegation packet
    // when: composeOcrEccReviewPrompt runs
    // then: the prompt carries the agent, files, rules, range, cost and output contract
    const result = composeOcrEccReviewPrompt({ agentText: AGENT_TEXT, packet: packetWith() });

    expect(result.prompt).toContain('## Reviewer instructions');
    expect(result.prompt).toContain(AGENT_TEXT);
    expect(result.prompt).toContain('## OCR delegation packet');
    expect(result.prompt).toContain('request: ocr-ecc-v06');
    expect(result.prompt).toContain('session: 2026-12-28-session-969edb');
    expect(result.prompt).toContain('state: awaiting-envelope');
    expect(result.prompt).toContain('git range: from=main, to=HEAD');
    expect(result.prompt).toContain('cost: 2 total, 1 reviewable, 1 excluded, +12/-3');
    expect(result.prompt).toContain(
      'src/a.ts (modified, +12/-3, language=typescript, pattern=**/*.ts)'
    );
    expect(result.prompt).toContain('README.md (modified, +1/-0, unsupported_ext)');
    expect(result.prompt).toContain('Dead Code');
    expect(result.prompt).toContain('Remove unused declarations');
    expect(result.prompt).toContain('## Required output');
    expect(result.prompt).toContain(OCR_DELEGATE_OUTPUT_CONTRACT);
    expect(result.bytes).toBe(Buffer.byteLength(result.prompt, 'utf8'));
  });

  it('when the packet is a workspace range with no cost, should name both plainly', () => {
    // given: a packet for the uncommitted workspace with no preview cost
    // when: composeOcrEccReviewPrompt runs
    // then: the prompt says workspace and not measured instead of blank fields
    const packet = packetWith({
      git: { from: null, to: null, commit: null },
      cost: null,
      selected_files: [],
      excluded_files: [],
      rules: []
    });
    const result = composeOcrEccReviewPrompt({ agentText: AGENT_TEXT, packet });

    expect(result.prompt).toContain('git range: workspace');
    expect(result.prompt).toContain('cost: not measured');
    expect(result.prompt).toContain('### Selected files (review these)\n(none)');
  });
});

describe('Scenario: behavior — composeOcrEccReviewPrompt contract and refusal', () => {
  it('when the agent body is blank, should refuse instead of composing an empty reviewer prompt', () => {
    // given: a whitespace-only agent body
    // when: composeOcrEccReviewPrompt runs
    // then: it throws the named EMPTY_AGENT_TEXT refusal
    expect(() => composeOcrEccReviewPrompt({ agentText: '   ', packet: packetWith() })).toThrow(
      OcrEccReviewPromptError
    );
    try {
      composeOcrEccReviewPrompt({ agentText: '   ', packet: packetWith() });
    } catch (error) {
      expect((error as OcrEccReviewPromptError).code).toBe('EMPTY_AGENT_TEXT');
    }
  });

  it('when an envelope matches the contract, should pass parseEnvelope validation', () => {
    // given: an envelope shaped exactly like the contract text describes
    // when: parseEnvelope validates it
    // then: it is accepted and every contract severity is named by the validator
    const envelope = JSON.stringify({
      schema_version: '1',
      packet: 'rd/ocr-delegate/ocr-ecc-v06-packet.json',
      findings: [
        {
          path: 'src/a.ts',
          content: 'Unchecked user input',
          start_line: 1,
          end_line: 2,
          severity: 'high',
          category: 'security'
        }
      ]
    });
    const parsed = parseEnvelope(envelope);

    expect(parsed.ok).toBe(true);
    for (const severity of ENVELOPE_SEVERITIES) {
      expect(OCR_DELEGATE_OUTPUT_CONTRACT).toContain(severity);
    }
    const invalid = parseEnvelope(
      JSON.stringify({
        schema_version: '1',
        packet: 'p.json',
        findings: [{ path: 'a.ts', content: 'x', start_line: 1, severity: 'blocker' }]
      })
    );
    expect(invalid.ok).toBe(false);
  });
});

describe('Scenario: behavior — buildOcrEccReviewPrompt fail-closed', () => {
  it('when no ECC agents are materialized, should throw ECC_AGENTS_NOT_MATERIALIZED', () => {
    // given: an empty materialized-agents directory
    // when: buildOcrEccReviewPrompt runs
    // then: it fails closed naming the missing materialization
    expect(() => buildOcrEccReviewPrompt({ packet: packetWith(), dirOverride: dir })).toThrow(
      /not materialized/i
    );
    try {
      buildOcrEccReviewPrompt({ packet: packetWith(), dirOverride: dir });
    } catch (error) {
      expect((error as OcrEccReviewPromptError).code).toBe('ECC_AGENTS_NOT_MATERIALIZED');
    }
  });

  it('when agents exist but none is a reviewer, should throw ECC_AGENT_UNKNOWN', () => {
    // given: a materialized directory holding only an unrelated agent
    // when: buildOcrEccReviewPrompt resolves the default reviewer
    // then: it refuses instead of falling back to an empty body
    const agentsDir = materializeAgent('planner', '# Planner');
    try {
      buildOcrEccReviewPrompt({ packet: packetWith(), dirOverride: agentsDir });
    } catch (error) {
      expect((error as OcrEccReviewPromptError).code).toBe('ECC_AGENT_UNKNOWN');
    }
  });

  it('when an explicit unknown agentName is passed, should throw ECC_AGENT_UNKNOWN', () => {
    // given: a materialized code-reviewer but an explicit missing agent name
    // when: buildOcrEccReviewPrompt reads the named agent
    // then: it refuses with ECC_AGENT_UNKNOWN
    const agentsDir = materializeAgent('code-reviewer', AGENT_TEXT);
    expect(() =>
      buildOcrEccReviewPrompt({
        packet: packetWith(),
        agentName: 'missing-reviewer',
        dirOverride: agentsDir
      })
    ).toThrow(/not found/);
  });

  it('when the reviewer agent is materialized, should resolve it and compose the prompt', () => {
    // given: a materialized code-reviewer agent body
    // when: buildOcrEccReviewPrompt builds the prompt
    // then: the prompt carries that agent body and the delegation packet
    const agentsDir = materializeAgent('code-reviewer', AGENT_TEXT);
    const result = buildOcrEccReviewPrompt({ packet: packetWith(), dirOverride: agentsDir });

    expect(result.prompt).toContain(AGENT_TEXT);
    expect(result.prompt).toContain('src/a.ts');
    expect(result.bytes).toBe(Buffer.byteLength(result.prompt, 'utf8'));
  });

  it('when the reviewer agent file is empty, should throw ECC_AGENT_EMPTY', () => {
    // given: a materialized code-reviewer whose body is empty
    // when: buildOcrEccReviewPrompt builds the prompt
    // then: it refuses an empty reviewer body
    const agentsDir = materializeAgent('code-reviewer', '   \n');
    try {
      buildOcrEccReviewPrompt({ packet: packetWith(), dirOverride: agentsDir });
    } catch (error) {
      expect((error as OcrEccReviewPromptError).code).toBe('ECC_AGENT_EMPTY');
    }
  });
});

describe('Scenario: behavior — composeOcrEccReviewersPrompt', () => {
  it('when a reviewer body is blank, should throw EMPTY_AGENT_TEXT', () => {
    // given: a reviewer entry with a whitespace-only body
    // when: composeOcrEccReviewersPrompt runs
    // then: it refuses instead of composing an empty section
    try {
      composeOcrEccReviewersPrompt({
        reviewers: [{ name: 'python-reviewer', agentText: '   ', languages: ['python'] }],
        packet: packetWith()
      });
    } catch (error) {
      expect((error as OcrEccReviewPromptError).code).toBe('EMPTY_AGENT_TEXT');
    }
  });
});
