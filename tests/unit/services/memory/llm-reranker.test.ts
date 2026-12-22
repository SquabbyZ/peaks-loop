// tests/unit/services/memory/llm-reranker.test.ts
//
// Coverage for the LLM rerank service: response parsing, fail-open
// degradations, ordering/score preservation, token accounting, option clamping
// and the injected chat timeout boundary. Chat calls are local spies; no
// network or external LLM is used.
// Dimensions covered: behavior, render, integration, a11y.

import { describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  estimateTokens,
  noopRerankChat,
  parseRerankResponse,
  renderRerankPrompt,
  rerank,
  type RerankChatFn,
  type RerankChatMessage
} from '../../../../src/services/memory/llm-reranker.js';
import type { MemorySearchResult } from '../../../../src/services/memory/memory-search-service.js';

declareDimensions('tests/unit/services/memory/llm-reranker.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

function makeCandidate(index: number): MemorySearchResult {
  return {
    name: `memory-${index}`,
    kind: 'project',
    description: `description for memory ${index}`,
    sourcePath: `.peaks/memory/memory-${index}.md`,
    score: 100 - index,
    positions: [index]
  };
}

function makeCandidates(count: number): MemorySearchResult[] {
  return Array.from({ length: count }, (_, index) => makeCandidate(index));
}

describe('behavior — response parsing and ranking outcome', () => {
  it('when the response is empty or whitespace, should parse as null', () => {
    // given: empty and whitespace-only LLM responses
    // when: parseRerankResponse runs on each
    // then: every one returns null
    expect(parseRerankResponse('')).toBeNull();
    expect(parseRerankResponse('   \n\t ')).toBeNull();
  });

  it('when the response is a pure JSON array, should return its indices in order', () => {
    // given: a plain JSON index array with surrounding whitespace
    // when: parseRerankResponse runs
    // then: the exact integer order is preserved
    expect(parseRerankResponse('  [2, 0, 1]  ')).toEqual([2, 0, 1]);
  });

  it('when the response is wrapped in a markdown code fence, should parse the inner array', () => {
    // given: json-fenced and language-less fenced arrays
    // when: parseRerankResponse runs on each
    // then: both fenced forms yield the same index list
    expect(parseRerankResponse('```json\n[3, 0, 4, 1, 2]\n```')).toEqual([3, 0, 4, 1, 2]);
    expect(parseRerankResponse('```\n[1, 0]\n```')).toEqual([1, 0]);
  });

  it('when the response contains prose around an array, should extract the first array', () => {
    // given: an LLM reply with prose before and after a JSON array
    // when: parseRerankResponse runs
    // then: the first bracketed array is parsed
    expect(parseRerankResponse('Here is the order: [2, 0, 1]. Hope that helps.')).toEqual([
      2, 0, 1
    ]);
  });

  it('when the response is invalid JSON or a non-array value, should return null', () => {
    // given: plain prose, a non-array object and a malformed fenced body
    // when: parseRerankResponse runs on each
    // then: each parse failure returns null
    expect(parseRerankResponse('not json at all')).toBeNull();
    expect(parseRerankResponse('{"order": 1}')).toBeNull();
    expect(parseRerankResponse('```json\n{oops}\n```')).toBeNull();
  });

  it('when an array item is not a non-negative integer, should reject the whole response', () => {
    // given: arrays containing a float, a string, a negative number and null
    // when: parseRerankResponse runs on each
    // then: every malformed element invalidates the response
    expect(parseRerankResponse('[1.5, 0]')).toBeNull();
    expect(parseRerankResponse('["1", 0]')).toBeNull();
    expect(parseRerankResponse('[-1, 0]')).toBeNull();
    expect(parseRerankResponse('[null, 0]')).toBeNull();
  });

  it('when the default chat function is called, should reject with the fail-open marker', async () => {
    // given: the no-op chat function and an abort signal
    // when: it is invoked
    // then: it rejects with the NO_CHAT_FN message
    const signal = new AbortController().signal;
    await expect(noopRerankChat([{ role: 'user', content: 'hi' }], signal)).rejects.toThrow(
      'NO_CHAT_FN: rerank chat function not provided (default fail-open)'
    );
  });

  it('when candidates already fit within topK, should skip the chat call entirely', async () => {
    // given: three candidates and a chat spy with topK set to three
    // when: rerank runs
    // then: the original order is returned with zero tokens and no chat call
    const chat = vi.fn<RerankChatFn>(async () => '[2, 1, 0]');
    const candidates = makeCandidates(3);

    const result = await rerank('query', candidates, { topK: 3, chat });

    expect(result.topK).toEqual(candidates);
    expect(result.tokens).toEqual({ promptTokens: 0, responseTokens: 0, total: 0 });
    expect(result.degradation).toBe('noop-empty-input');
    expect(result.warning).toBeNull();
    expect(chat).not.toHaveBeenCalled();
  });

  it('when chat returns an ordering, should rank candidates by those indices', async () => {
    // given: six candidates and a chat returning indices 4, 2, 0
    // when: rerank runs with topN 5 and topK 3
    // then: the named candidates follow the LLM order and degradation is reranked
    const candidates = makeCandidates(6);
    const chat: RerankChatFn = async () => '[4, 2, 0]';

    const result = await rerank('find auth', candidates, { topN: 5, topK: 3, chat });

    expect(result.topK.map((item) => item.name)).toEqual(['memory-4', 'memory-2', 'memory-0']);
    expect(result.degradation).toBe('reranked');
    expect(result.warning).toBeNull();
  });

  it('when the order has duplicates or out-of-range indices, should skip them and fill from fuzzy order', async () => {
    // given: five candidates and an order with an out-of-range index and a duplicate
    // when: rerank runs with topK 4
    // then: valid unique indices come first and remaining slots fill in original order
    const candidates = makeCandidates(5);
    const chat: RerankChatFn = async () => '[9, 1, 1, 2]';

    const result = await rerank('query', candidates, { topK: 4, chat });

    expect(result.topK.map((item) => item.name)).toEqual([
      'memory-1',
      'memory-2',
      'memory-0',
      'memory-3'
    ]);
    expect(result.degradation).toBe('reranked');
  });
});

describe('render — result envelopes, prompt and token accounting', () => {
  it('when candidates are empty, should return the empty noop envelope', async () => {
    // given: an empty candidate list and a chat spy
    // when: rerank runs
    // then: the exact empty result is returned without calling chat
    const chat = vi.fn<RerankChatFn>(async () => '[0]');

    const result = await rerank('query', [], { chat });

    expect(result).toEqual({
      topK: [],
      tokens: { promptTokens: 0, responseTokens: 0, total: 0 },
      degradation: 'noop-empty-input',
      warning: null
    });
    expect(chat).not.toHaveBeenCalled();
  });

  it('when no chat function is provided, should fail open with prompt tokens only', async () => {
    // given: twelve candidates and no injected chat function
    // when: rerank runs with defaults
    // then: top-5 fuzzy results return with estimated prompt tokens and no response tokens
    const candidates = makeCandidates(12);
    const expectedPrompt = renderRerankPrompt('query', candidates.slice(0, 10));
    const expectedPromptTokens = estimateTokens(expectedPrompt);

    const result = await rerank('query', candidates);

    expect(result.topK).toEqual(candidates.slice(0, 5));
    expect(result.tokens).toEqual({
      promptTokens: expectedPromptTokens,
      responseTokens: 0,
      total: expectedPromptTokens
    });
    expect(result.degradation).toBe('skipped-no-chat-fn');
  });

  it('when rerank succeeds, should expose the documented envelope keys and summed tokens', async () => {
    // given: six candidates and a chat returning a known JSON response
    // when: rerank runs with topK 2
    // then: envelope keys exist and total equals prompt plus response estimates
    const candidates = makeCandidates(6);
    const raw = '[5, 4]';
    const chat: RerankChatFn = async () => raw;
    const expectedPrompt = renderRerankPrompt('query', candidates.slice(0, 10));

    const result = await rerank('query', candidates, { topK: 2, chat });

    expect(Object.keys(result).sort()).toEqual(['degradation', 'tokens', 'topK', 'warning']);
    expect(result.tokens.promptTokens).toBe(estimateTokens(expectedPrompt));
    expect(result.tokens.responseTokens).toBe(estimateTokens(raw));
    expect(result.tokens.total).toBe(result.tokens.promptTokens + result.tokens.responseTokens);
  });

  it('when a response is not parseable, should preserve fuzzy order with response tokens counted', async () => {
    // given: six candidates and a chat returning non-JSON prose
    // when: rerank runs with topK 2
    // then: the fallback envelope keeps fuzzy top-2 and counts the response tokens
    const candidates = makeCandidates(6);
    const raw = 'I cannot decide';
    const chat: RerankChatFn = async () => raw;
    const expectedPrompt = renderRerankPrompt('query', candidates.slice(0, 10));
    const promptTokens = estimateTokens(expectedPrompt);

    const result = await rerank('query', candidates, { topK: 2, chat });

    expect(result.topK).toEqual(candidates.slice(0, 2));
    expect(result.degradation).toBe('parse-failed-fallback');
    expect(result.tokens).toEqual({
      promptTokens,
      responseTokens: estimateTokens(raw),
      total: promptTokens + estimateTokens(raw)
    });
  });

  it('when prompt rendering truncates a long description, should keep the prompt bounded', async () => {
    // given: a candidate with a description longer than the 240-char cap
    // when: rerank captures the rendered prompt
    // then: the prompt shows a truncated description ending in an ellipsis
    const long = { ...makeCandidate(0), description: 'x'.repeat(400) };
    const candidates = [long, makeCandidate(1)];
    let prompt = '';
    const chat: RerankChatFn = async (messages) => {
      prompt = messages[0]?.content ?? '';
      return '[0, 1]';
    };

    await rerank('query', candidates, { topK: 1, chat });

    expect(prompt.length).toBeLessThan(long.description.length + 400);
    expect(prompt).toContain(`${'x'.repeat(239)}…`);
  });
});

describe('integration — chat injection, option clamping and timeout boundary', () => {
  it('when chat is injected, should pass one user message and an abort signal for the topN slice', async () => {
    // given: six candidates and a chat spy capturing messages and signal
    // when: rerank runs with topN 5
    // then: one user message contains only the topN candidates and a signal is supplied
    const candidates = makeCandidates(6);
    const captured: Array<{ messages: readonly RerankChatMessage[]; signal: AbortSignal }> = [];
    const chat: RerankChatFn = async (messages, signal) => {
      captured.push({ messages, signal });
      return '[0, 1]';
    };

    await rerank('find auth', candidates, { topN: 5, topK: 2, chat });

    expect(captured).toHaveLength(1);
    const call = captured[0];
    expect(call?.messages).toHaveLength(1);
    expect(call?.messages[0]?.role).toBe('user');
    expect(call?.messages[0]?.content).toBe(
      renderRerankPrompt('find auth', candidates.slice(0, 5))
    );
    expect(call?.messages[0]?.content).not.toContain('[5] memory-5');
    expect(call?.signal).toBeInstanceOf(AbortSignal);
  });

  it('when topN and topK are below one, should clamp both to one', async () => {
    // given: two candidates and topN 0 with topK 0
    // when: rerank captures the prompt and returns an ordering
    // then: only one candidate is prompted and only one result returns
    const candidates = makeCandidates(2);
    let prompt = '';
    const chat: RerankChatFn = async (messages) => {
      prompt = messages[0]?.content ?? '';
      return '[1, 0]';
    };

    const result = await rerank('query', candidates, { topN: 0, topK: 0, chat });

    expect(prompt).toContain('Rank the following 1 candidate memories');
    expect(prompt).not.toContain('[1] memory-1');
    expect(result.topK).toEqual([candidates[0]]);
  });

  it('when topN exceeds the candidate cap, should truncate the prompt to thirty candidates', async () => {
    // given: forty candidates with topN 100 and topK 31
    // when: rerank captures the prompt and returns a full ordering
    // then: the prompt names thirty candidates and topK clamps to topN
    const candidates = makeCandidates(40);
    let prompt = '';
    const order = Array.from({ length: 30 }, (_, index) => 29 - index);
    const chat: RerankChatFn = async (messages) => {
      prompt = messages[0]?.content ?? '';
      return JSON.stringify(order);
    };

    const result = await rerank('query', candidates, { topN: 100, topK: 31, chat });

    expect(prompt).toContain('Rank the following 30 candidate memories');
    expect(prompt).not.toContain('[30] memory-30');
    expect(result.topK).toHaveLength(30);
    expect(result.topK[0]?.name).toBe('memory-29');
  });

  it('when topK exceeds topN, should clamp results to topN', async () => {
    // given: four candidates with topN 3 and topK 10
    // when: rerank runs with a chat returning indices in range
    // then: only three candidates are prompted and at most three return
    const candidates = makeCandidates(4);
    const chat: RerankChatFn = async () => '[2, 1, 0]';

    const result = await rerank('query', candidates, { topN: 3, topK: 10, chat });

    expect(result.topK).toHaveLength(3);
    expect(result.topK.map((item) => item.name)).toEqual(['memory-2', 'memory-1', 'memory-0']);
  });

  it('when chat throws an Error, should fall back with the message and prompt tokens', async () => {
    // given: a chat that rejects with an Error
    // when: rerank runs with topK 2
    // then: the chat-failed fallback returns fuzzy top-2 with zero response tokens
    const candidates = makeCandidates(6);
    const chat: RerankChatFn = async () => {
      throw new Error('boom');
    };
    const promptTokens = estimateTokens(renderRerankPrompt('query', candidates.slice(0, 10)));

    const result = await rerank('query', candidates, { topK: 2, chat });

    expect(result.topK).toEqual(candidates.slice(0, 2));
    expect(result.degradation).toBe('chat-failed-fallback');
    expect(result.tokens).toEqual({
      promptTokens,
      responseTokens: 0,
      total: promptTokens
    });
  });

  it('when chat throws a non-Error value, should stringify it in the fallback', async () => {
    // given: a chat that rejects with a plain string
    // when: rerank runs
    // then: the degradation is chat-failed-fallback and the warning includes the string
    const candidates = makeCandidates(6);
    const chat: RerankChatFn = async () => {
      throw 'plain-failure';
    };

    const result = await rerank('query', candidates, { topK: 2, chat });

    expect(result.degradation).toBe('chat-failed-fallback');
    expect(result.warning).toContain('plain-failure');
  });

  it('when chat waits past the timeout and rejects as aborted, should degrade as timeout', async () => {
    // given: a chat that rejects with an abort error once the signal aborts
    // when: rerank runs with a five millisecond timeout
    // then: the timeout fallback returns the fuzzy order
    const candidates = makeCandidates(6);
    const chat: RerankChatFn = (_messages, signal) =>
      new Promise<string>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('The operation was aborted')));
      });

    const result = await rerank('query', candidates, { topK: 2, chatTimeoutMs: 5, chat });

    expect(result.topK).toEqual(candidates.slice(0, 2));
    expect(result.degradation).toBe('timeout-fallback');
  });

  it('when the signal aborts but the error message lacks abort wording, should use chat-failed', async () => {
    // given: a chat that rejects with a non-abort message after the signal aborts
    // when: rerank runs with a five millisecond timeout
    // then: the failure is classified as chat-failed, not timeout
    const candidates = makeCandidates(6);
    const chat: RerankChatFn = (_messages, signal) =>
      new Promise<string>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('socket closed')));
      });

    const result = await rerank('query', candidates, { topK: 2, chatTimeoutMs: 5, chat });

    expect(result.degradation).toBe('chat-failed-fallback');
    expect(result.warning).toContain('socket closed');
  });
});

describe('a11y — degradation warnings explain the fallback in plain language', () => {
  it('when no chat function is provided, should say the original fuzzy order is returned', async () => {
    // given: six candidates and no chat injection
    // when: rerank runs
    // then: the warning tells the caller the fuzzy order was kept
    const result = await rerank('query', makeCandidates(6));

    expect(result.warning).toBe('No chat function provided; returning original fuzzy order.');
  });

  it('when the reply cannot be parsed, should explain that the fuzzy order is kept', async () => {
    // given: a chat returning non-JSON text
    // when: rerank runs
    // then: the warning names the invalid JSON index array fallback
    const chat: RerankChatFn = async () => 'not-json';

    const result = await rerank('query', makeCandidates(6), { chat });

    expect(result.warning).toBe(
      'LLM response was not a valid JSON index array; returning original fuzzy order.'
    );
  });

  it('when chat fails, should include the original message in the warning', async () => {
    // given: a chat rejecting with a specific error message
    // when: rerank runs
    // then: the warning echoes the message and promises the fuzzy order
    const chat: RerankChatFn = async () => {
      throw new Error('provider unavailable');
    };

    const result = await rerank('query', makeCandidates(6), { chat });

    expect(result.warning).toBe(
      'Chat failed: provider unavailable; returning original fuzzy order.'
    );
  });

  it('when chat times out, should report the timeout duration in the warning', async () => {
    // given: a chat that only rejects after the abort signal fires
    // when: rerank runs with a 7ms timeout
    // then: the warning names 7ms and the fuzzy order fallback
    const chat: RerankChatFn = (_messages, signal) =>
      new Promise<string>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')));
      });

    const result = await rerank('query', makeCandidates(6), { chatTimeoutMs: 7, chat });

    expect(result.warning).toBe('Chat timeout after 7ms; returning original fuzzy order.');
  });
});
