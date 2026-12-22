// tests/unit/services/qa/browser-wrapper-service.test.ts
//
// Thin browser intent wrapper: selector validation, per-intent MCP tool
// mapping, caller invocation, result envelope and refusal messages.
// Dimensions covered: behavior, render, a11y.
// integration omitted: no real browser or MCP boundary; the caller is an
// injected closure and the wrapper performs no filesystem or network IO.

import { describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  runBrowserAction,
  type BrowserActionArgs,
  type BrowserIntent,
  type McpCaller
} from '../../../../src/services/qa/browser-wrapper-service.js';

declareDimensions(
  'tests/unit/services/qa/browser-wrapper-service.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'caller is an injected closure; no browser, filesystem or network boundary'
    }
  ]
);

function recordingCaller(result: unknown = { ok: true }): {
  caller: McpCaller;
  calls: Array<{ tool: string; args: Record<string, unknown> }>;
} {
  const calls: Array<{ tool: string; args: Record<string, unknown> }> = [];
  const caller: McpCaller = async (tool, args) => {
    calls.push({ tool, args });
    return result;
  };
  return { caller, calls };
}

describe('behavior — navigate intent', () => {
  it('when navigate receives a non-empty url, should call browser_navigate with the url and return a structured result', async () => {
    // given: a recording caller and a navigate intent with a url
    // when: runBrowserAction runs
    // then: exactly one browser_navigate call is made and the envelope reports ok
    const { caller, calls } = recordingCaller({ title: 'Home' });

    const result = await runBrowserAction('navigate', { url: 'https://example.test' }, caller);

    expect(calls).toEqual([
      { tool: 'mcp__playwright__browser_navigate', args: { url: 'https://example.test' } }
    ]);
    expect(result.intent).toBe('navigate');
    expect(result.ok).toBe(true);
    expect(result.data).toEqual({ title: 'Home' });
    expect(typeof result.elapsedMs).toBe('number');
    expect(result.elapsedMs).toBeGreaterThanOrEqual(0);
  });

  it('when navigate is missing a url or receives a non-string url, should throw the navigate validation error', async () => {
    // given: navigate argument sets with an empty, absent and numeric url
    // when: runBrowserAction runs for each
    // then: each throws the documented error and never calls the caller
    const { caller, calls } = recordingCaller();
    const badArgs: BrowserActionArgs[] = [{}, { url: '' }, { url: 42 as unknown as string }];

    for (const args of badArgs) {
      await expect(runBrowserAction('navigate', args, caller)).rejects.toThrow(
        'navigate requires a non-empty --url'
      );
    }
    expect(calls).toHaveLength(0);
  });
});

describe('behavior — click intent', () => {
  it('when click receives each simple selector form, should call browser_click with the selector', async () => {
    // given: every documented simple selector shape
    // when: runBrowserAction runs for each selector
    // then: each maps to browser_click and succeeds
    const selectors = ['#id', '.class-name', 'div', 'tag#id', 'tag.class_1'];
    for (const selector of selectors) {
      const { caller, calls } = recordingCaller('clicked');
      const result = await runBrowserAction('click', { selector }, caller);

      expect(calls).toEqual([{ tool: 'mcp__playwright__browser_click', args: { selector } }]);
      expect(result.intent).toBe('click');
      expect(result.ok).toBe(true);
      expect(result.data).toBe('clicked');
    }
  });

  it('when click receives a missing or complex selector, should throw the selector refusal messages', async () => {
    // given: empty/absent selectors and complex selectors outside the simple grammar
    // when: runBrowserAction runs for each
    // then: missing selectors report the required message and complex ones name the selector
    const { caller, calls } = recordingCaller();
    const missing: unknown[] = [undefined, '', 7];
    for (const selector of missing) {
      await expect(
        runBrowserAction('click', { selector: selector as string | undefined }, caller)
      ).rejects.toThrow('selector is required (fall back to raw MCP for complex selectors)');
    }
    for (const selector of ['div > span', '[data-x]', 'div:hover', 'a[href]']) {
      await expect(runBrowserAction('click', { selector }, caller)).rejects.toThrow(
        `selector "${selector}" is not a simple selector — fall back to raw MCP`
      );
    }
    expect(calls).toHaveLength(0);
  });
});

describe('behavior — fill, snapshot and extract intents', () => {
  it('when fill receives a simple selector and a string value, should call browser_fill_form with one field', async () => {
    // given: a selector and a non-empty value, plus a case with an empty string value
    // when: runBrowserAction runs for each
    // then: both pass the value through in the fields array
    const { caller, calls } = recordingCaller('filled');

    const first = await runBrowserAction('fill', { selector: '#email', value: 'a@b.test' }, caller);
    const second = await runBrowserAction('fill', { selector: '.note', value: '' }, caller);

    expect(calls).toEqual([
      {
        tool: 'mcp__playwright__browser_fill_form',
        args: { fields: [{ selector: '#email', value: 'a@b.test' }] }
      },
      {
        tool: 'mcp__playwright__browser_fill_form',
        args: { fields: [{ selector: '.note', value: '' }] }
      }
    ]);
    expect(first.intent).toBe('fill');
    expect(second.data).toBe('filled');
  });

  it('when fill is missing its selector or value, should throw the fill validation errors', async () => {
    // given: fill argument sets with a missing value, a numeric value and a missing selector
    // when: runBrowserAction runs for each
    // then: the selector guard fires first and the value guard rejects non-string values
    const { caller, calls } = recordingCaller();

    await expect(
      runBrowserAction('fill', { selector: '#ok', value: 5 as unknown as string }, caller)
    ).rejects.toThrow('fill requires both --selector and --value');
    await expect(runBrowserAction('fill', { selector: '#ok' }, caller)).rejects.toThrow(
      'fill requires both --selector and --value'
    );
    await expect(runBrowserAction('fill', { value: 'x' }, caller)).rejects.toThrow(
      'selector is required (fall back to raw MCP for complex selectors)'
    );
    expect(calls).toHaveLength(0);
  });

  it('when snapshot runs, should call browser_snapshot with empty args regardless of extra input', async () => {
    // given: a snapshot intent with unused arguments present
    // when: runBrowserAction runs
    // then: browser_snapshot is invoked with an empty argument object
    const { caller, calls } = recordingCaller({ tree: [] });

    const result = await runBrowserAction(
      'snapshot',
      { url: 'https://ignored.test', selector: '#ignored' },
      caller
    );

    expect(calls).toEqual([{ tool: 'mcp__playwright__browser_snapshot', args: {} }]);
    expect(result.intent).toBe('snapshot');
    expect(result.data).toEqual({ tree: [] });
  });

  it('when extract receives a non-empty expression, should call browser_evaluate with the function argument', async () => {
    // given: an extract intent with a non-empty expression
    // when: runBrowserAction runs
    // then: browser_evaluate receives the expression under the function key
    const { caller, calls } = recordingCaller(42);

    const result = await runBrowserAction('extract', { expression: '() => 42' }, caller);

    expect(calls).toEqual([
      {
        tool: 'mcp__playwright__browser_evaluate',
        args: { function: '() => 42' }
      }
    ]);
    expect(result.intent).toBe('extract');
    expect(result.data).toBe(42);
  });

  it('when extract is missing or passed an invalid expression, should throw the extract validation error', async () => {
    // given: extract argument sets with absent, empty and numeric expressions
    // when: runBrowserAction runs for each
    // then: each throws the non-empty expression error without calling the caller
    const { caller, calls } = recordingCaller();
    const badArgs: BrowserActionArgs[] = [
      {},
      { expression: '' },
      { expression: 99 as unknown as string }
    ];

    for (const args of badArgs) {
      await expect(runBrowserAction('extract', args, caller)).rejects.toThrow(
        'extract requires a non-empty --expression'
      );
    }
    expect(calls).toHaveLength(0);
  });
});

describe('a11y — unknown intent and caller failure propagation', () => {
  it('when an unsupported intent reaches the tool distributor, should throw the raw-MCP fallback error', async () => {
    // given: an intent string outside the supported five values
    // when: runBrowserAction runs with it
    // then: the unknown-intent error names the value and no caller invocation occurs
    const { caller, calls } = recordingCaller();

    await expect(
      runBrowserAction('hover' as BrowserIntent, { selector: '#x' }, caller)
    ).rejects.toThrow('unknown intent "hover" — fall back to raw MCP');
    expect(calls).toHaveLength(0);
  });

  it('when the injected caller rejects, should propagate the failure without retrying', async () => {
    // given: a caller that fails on its only invocation
    // when: runBrowserAction runs a valid navigate intent
    // then: the rejection surfaces and the caller was attempted exactly once
    const caller = vi.fn<McpCaller>().mockRejectedValue(new Error('mcp unavailable'));

    await expect(
      runBrowserAction('navigate', { url: 'https://example.test' }, caller)
    ).rejects.toThrow('mcp unavailable');
    expect(caller).toHaveBeenCalledTimes(1);
  });
});
