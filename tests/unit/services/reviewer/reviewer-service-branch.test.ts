// tests/unit/services/reviewer/reviewer-service-branch.test.ts
//
// Branch coverage for reviewer-service: envelope validation, JSON extraction,
// provider dispatch (unknown/anthropic/openai/unavailable), schema refusal with
// context metadata, selection state/rng plumbing, and prompt construction.
//
// Dimensions covered:
//   - behavior:    validation, extraction, selection state transitions
//   - render:      envelope fields and prompt body shape
//   - integration: temp config/schema filesystem and injected fetch boundary
//   - a11y:        skip/refusal reasons and unknown-provider messages

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  extractFirstJsonObject,
  runReviewer,
  validateReviewerEnvelope,
  type ReviewerEnvelope
} from '../../../../src/services/reviewer/reviewer-service.js';
import type { ReviewerConfig } from '../../../../src/services/reviewer/reviewer-config.js';
import type { ReviewerContextMeta } from '../../../../src/services/reviewer/reviewer-types.js';

declareDimensions('tests/unit/services/reviewer/reviewer-service-branch.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const roots: string[] = [];
let configPath: string;

const VALID_ENVELOPE: ReviewerEnvelope = {
  reviewerId: 'third-party-reviewer-v2.14.0',
  modelId: 'llama3.2:8b',
  modelFamily: 'llama',
  passed: true,
  violations: [],
  gateAction: 'allow',
  reason: 'no findings'
};

function makeRoot(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function writeConfig(overrides: Partial<ReviewerConfig> = {}): void {
  const config: ReviewerConfig = {
    providers: [
      { name: 'ollama', model: 'llama3.2:8b' },
      { name: 'ollama', model: 'qwen2.5:7b' }
    ],
    selection: 'round-robin',
    rdProviderName: null,
    requireDistinctModelFamily: true,
    fallbackOnError: 'skip',
    schemaPath: 'schemas/reviewer-envelope.schema.json',
    ...overrides
  };
  writeFileSync(configPath, JSON.stringify({ reviewer: config }), 'utf8');
}

function ollamaReply(text: string, onPrompt?: (prompt: string) => void): typeof fetch {
  return (async (_url: string | URL | Request, init?: RequestInit) => {
    if (onPrompt !== undefined && typeof init?.body === 'string') {
      onPrompt(init.body);
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({ message: { content: text } })
    };
  }) as unknown as typeof fetch;
}

beforeEach(() => {
  configPath = join(makeRoot('reviewer-service-branch-'), 'config.json');
});

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

describe('validateReviewerEnvelope', () => {
  it('when the envelope is well-formed, should normalize it and drop unknown keys', () => {
    // given: a valid envelope carrying a violation at line zero plus an extra key
    // when:  validation runs
    // then:  only the schema fields survive and line zero is accepted
    const violation = { kind: 'security', file: 'src/a.ts', line: 0, hint: 'fix it' };
    const value = { ...VALID_ENVELOPE, violations: [violation], extra: true };
    expect(validateReviewerEnvelope(value)).toEqual({
      ...VALID_ENVELOPE,
      violations: [violation]
    });
  });

  it('when fields or violations are malformed, should reject each candidate', () => {
    // given: a battery of non-object and wrong-field shapes
    // when:  validateReviewerEnvelope checks each
    // then:  every candidate returns null
    const base = { ...VALID_ENVELOPE };
    const v = { kind: 'perf', file: 'src/a.ts', line: 1, hint: 'faster' };
    const bad: unknown[] = [
      null,
      'envelope',
      42,
      [],
      { ...base, reviewerId: '' },
      { ...base, reviewerId: 1 },
      { ...base, modelId: '' },
      { ...base, modelId: 1 },
      { ...base, modelFamily: '' },
      { ...base, modelFamily: 1 },
      { ...base, passed: 'true' },
      { ...base, violations: 'none' },
      { ...base, violations: [null] },
      { ...base, violations: ['x'] },
      { ...base, violations: [{ ...v, kind: 'nope' }] },
      { ...base, violations: [{ ...v, kind: 9 }] },
      { ...base, violations: [{ ...v, file: '' }] },
      { ...base, violations: [{ ...v, file: 9 }] },
      { ...base, violations: [{ ...v, line: -1 }] },
      { ...base, violations: [{ ...v, line: 1.5 }] },
      { ...base, violations: [{ ...v, line: '1' }] },
      { ...base, violations: [{ ...v, hint: '' }] },
      { ...base, violations: [{ ...v, hint: 9 }] },
      { ...base, gateAction: 'maybe' },
      { ...base, gateAction: 9 },
      { ...base, reason: '' },
      { ...base, reason: 9 }
    ];
    for (const candidate of bad) {
      expect(validateReviewerEnvelope(candidate)).toBeNull();
    }
  });
});

describe('extractFirstJsonObject', () => {
  it('when text carries fenced, plain or prose-wrapped JSON, should extract the object', () => {
    // given: JSON inside json fences, bare fences, plain text and prose with nesting
    // when:  extractFirstJsonObject parses each form
    // then:  the first object is returned in every case
    expect(extractFirstJsonObject('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractFirstJsonObject('```\n{"b":2}\n```')).toEqual({ b: 2 });
    expect(extractFirstJsonObject('  {"c":3}  ')).toEqual({ c: 3 });
    expect(extractFirstJsonObject('prose { "d": { "e": 4 } } tail')).toEqual({
      d: { e: 4 }
    });
  });

  it('when text has no object or malformed braces, should return null', () => {
    // given: prose without braces, invalid braced JSON and an unclosed brace
    // when:  extractFirstJsonObject scans each
    // then:  every non-object shape returns null
    expect(extractFirstJsonObject('no object here')).toBeNull();
    expect(extractFirstJsonObject('prefix {"broken": }')).toBeNull();
    expect(extractFirstJsonObject('prefix {"open": 1')).toBeNull();
  });
});

describe('runReviewer provider dispatch and selection', () => {
  it('when an unknown provider is selected, should record a skip and never throw', async () => {
    // given: a config whose first provider name has no dispatcher
    // when:  the reviewer runs
    // then:  the run is a skipped provider-error envelope
    writeConfig({
      providers: [
        { name: 'mystery', model: 'm1' },
        { name: 'ollama', model: 'llama3.2:8b' }
      ]
    });
    const result = await runReviewer({
      rid: 'r1',
      context: 'x',
      configPath,
      fetchImpl: ollamaReply(JSON.stringify(VALID_ENVELOPE))
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.skipped).toBe(true);
    expect(result.distinctness).toBe('not-checked');
    expect(result.envelope.reason).toContain('unknown provider mystery');
  });

  it('when an unknown provider runs with fallbackOnError error, should throw', async () => {
    // given: a fail-closed config selecting the unknown provider
    // when:  the reviewer runs
    // then:  the provider error propagates
    writeConfig({
      providers: [
        { name: 'mystery', model: 'm1' },
        { name: 'ollama', model: 'llama3.2:8b' }
      ],
      fallbackOnError: 'error'
    });
    await expect(runReviewer({ rid: 'r1', context: 'x', configPath })).rejects.toThrow(
      /peaks-reviewer: unknown provider mystery/
    );
  });

  it('when anthropic or openai has no API key, should return providerUnavailable skip', async () => {
    // given: anthropic and openai providers whose env vars are unset
    // when:  each reviewer runs without an injected fetch
    // then:  the missing env is reported in the skip reason
    const cases = [
      { name: 'anthropic', model: 'claude-3', env: 'PEAKS_TEST_ABSENT_ANTHROPIC_KEY' },
      { name: 'openai', model: 'gpt-4o-mini', env: 'PEAKS_TEST_ABSENT_OPENAI_KEY' }
    ] as const;
    for (const item of cases) {
      delete process.env[item.env];
      writeConfig({
        providers: [
          { name: item.name, model: item.model, apiKeyEnv: item.env },
          { name: item.name, model: 'backup', apiKeyEnv: item.env }
        ]
      });
      const result = await runReviewer({ rid: 'r1', context: 'x', configPath });
      expect(result.ok).toBe(true);
      if (!result.ok) continue;
      expect(result.skipped).toBe(true);
      expect(result.envelope.reason).toContain(`missing env ${item.env}`);
    }
  });

  it('when round-robin state is supplied, should select by cursor and advance it', async () => {
    // given: a two-provider config and a cursor pointing at the second provider
    // when:  the reviewer runs
    // then:  the second model is chosen and nextState advances to cursor 2
    writeConfig();
    const result = await runReviewer({
      rid: 'r1',
      context: 'x',
      configPath,
      state: { mode: 'round-robin', cursor: 1 },
      fetchImpl: ollamaReply(JSON.stringify(VALID_ENVELOPE))
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.nextState).toEqual({ mode: 'round-robin', cursor: 2 });
    expect(result.envelope.modelId).toBe('qwen2.5:7b');
  });

  it('when random selection is configured, should use the injected rng', async () => {
    // given: random selection with an rng that always returns near one
    // when:  the reviewer runs
    // then:  the last provider is selected and initial state is preserved
    writeConfig({ selection: 'random' });
    const result = await runReviewer({
      rid: 'r1',
      context: 'x',
      configPath,
      rng: () => 0.99,
      fetchImpl: ollamaReply(JSON.stringify(VALID_ENVELOPE))
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.envelope.modelId).toBe('qwen2.5:7b');
    expect(result.nextState).toEqual({ mode: 'round-robin', cursor: 0 });
  });
});

describe('runReviewer schema, prompt and context', () => {
  it('when the schema is missing and contextMeta is supplied, should echo it on refusal', async () => {
    // given: a schemaPath absent from project and package plus context metadata
    // when:  the reviewer runs against a temp project root
    // then:  the refusal carries searched candidates and the same contextMeta
    writeConfig({ schemaPath: 'schemas/absent-branch-envelope.schema.json' });
    const contextMeta: ReviewerContextMeta = {
      present: [],
      absent: ['rd-request (missing)'],
      truncated: [],
      karpathyFamily: null
    };
    const result = await runReviewer({
      rid: 'r1',
      context: 'x',
      configPath,
      projectRoot: makeRoot('reviewer-service-schema-'),
      contextMeta
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('schema-missing');
    expect(result.schemaCandidates).toHaveLength(2);
    expect(result.contextMeta).toEqual(contextMeta);
    expect(result.envelope.reason).toContain('refused: schema-missing');
    expect(result.envelope.passed).toBe(false);
  });

  it('when projectRoot is omitted, should resolve the schema from the current working directory', async () => {
    // given: a valid config with the default schema path and no projectRoot input
    // when:  the reviewer runs
    // then:  the schema resolves and the verdict returns real
    writeConfig();
    const result = await runReviewer({
      rid: 'r1',
      context: 'x',
      configPath,
      fetchImpl: ollamaReply(JSON.stringify(VALID_ENVELOPE))
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.skipped).toBe(false);
    expect(result.envelope.passed).toBe(true);
  });

  it('when context exceeds the prompt window, should truncate to 8192 bytes and parse fenced verdicts', async () => {
    // given: a 9000-character context and a fenced reply carrying one violation
    // when:  the reviewer runs and the request body is captured
    // then:  the prompt slices the context at 8192 and the verdict keeps violations
    writeConfig();
    const violation = { kind: 'security', file: 'src/a.ts', line: 0, hint: 'tighten' };
    const replyText = `Here it is:\n\`\`\`json\n${JSON.stringify({
      ...VALID_ENVELOPE,
      violations: [violation]
    })}\n\`\`\``;
    let bodyText = '';
    const result = await runReviewer({
      rid: 'r9',
      context: 'A'.repeat(9000),
      configPath,
      contextMeta: { present: [], absent: [], truncated: [], karpathyFamily: 'claude' },
      fetchImpl: ollamaReply(replyText, (body) => {
        bodyText = body;
      })
    });
    const body = JSON.parse(bodyText) as { messages: Array<{ content: string }> };
    const prompt = body.messages[0]?.content ?? '';
    expect(prompt).toContain('rid: r9');
    expect(prompt).toContain('contextSha256:');
    expect(prompt.match(/A+/)?.[0]?.length).toBe(8192);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.skipped).toBe(false);
    expect(result.envelope.violations).toEqual([violation]);
    expect(result.envelope.modelFamily).toBe('llama');
  });
});
