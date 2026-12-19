// tests/unit/runtime/vendor/claude-adapter-max-steps.test.ts
//
// ClaudeAdapter.headlessArgs accepts maxSteps only as a positive safe integer;
// every other value is ignored without throwing and leaves the other arguments
// unchanged.
//
// Dimensions covered: behavior (argument translation).
// Omitted: render (returns an argument array, no text surface), integration
// (pure), a11y (no user-visible text or exit code).

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { ClaudeAdapter } from '../../../../packages/peaks-loop-internal-runtime/src/vendor/claude-adapter.js';

declareDimensions(
  'tests/unit/runtime/vendor/claude-adapter-max-steps.test.ts',
  ['behavior'],
  [
    { dim: 'render', reason: 'returns a structured argument array, not user-facing text' },
    { dim: 'integration', reason: 'pure argv translation with no IO or clock' },
    { dim: 'a11y', reason: 'no user-visible text or exit code' }
  ]
);

const adapter = new ClaudeAdapter();

function withoutMaxTurns(args: readonly string[]): string[] {
  const index = args.indexOf('--max-turns');
  if (index < 0) return [...args];
  return args.filter((_, position) => position !== index && position !== index + 1);
}

describe('Scenario: behavior — valid positive safe integers are translated', () => {
  it('when maxSteps is a positive safe integer, should emit --max-turns with that value', () => {
    // given: a fresh ClaudeAdapter and valid step limits
    // when:  headlessArgs is called with each value
    // then:  each emits --max-turns immediately before the decimal value
    for (const maxSteps of [1, 5, 24, Number.MAX_SAFE_INTEGER]) {
      const args = adapter.headlessArgs('do X', { maxSteps });
      const index = args.indexOf('--max-turns');
      expect(index).toBeGreaterThanOrEqual(0);
      expect(args[index + 1]).toBe(String(maxSteps));
    }
  });

  it('when maxSteps is omitted, should keep the argument list without --max-turns', () => {
    // given: a fresh ClaudeAdapter with no options
    // when:  headlessArgs is called
    // then:  no --max-turns flag appears and the base arguments are intact
    const args = adapter.headlessArgs('do X');
    expect(args).not.toContain('--max-turns');
    expect(args).toEqual(['-p', 'do X', '--output-format', 'json', '--include-partial-messages']);
  });
});

describe('Scenario: behavior — invalid values are ignored without throwing', () => {
  it('when maxSteps is zero, negative, fractional, non-finite or unsafe, should ignore it', () => {
    // given: numeric values outside the positive safe integer range
    // when:  headlessArgs is called with each value
    // then:  each returns the base arguments without --max-turns and does not throw
    const base = adapter.headlessArgs('do X');
    const invalid: number[] = [
      0,
      -1,
      -24,
      2.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1
    ];
    for (const maxSteps of invalid) {
      const args = adapter.headlessArgs('do X', { maxSteps });
      expect(args).not.toContain('--max-turns');
      expect(withoutMaxTurns(args)).toEqual(base);
    }
  });

  it('when maxSteps is a string, object or null, should ignore it and keep other options', () => {
    // given: non-numeric values cast through unknown plus a tool face option
    // when:  headlessArgs is called with each value
    // then:  the flag is absent, other options remain and nothing throws
    const baseWithFace = adapter.headlessArgs('do X', { toolFace: ['read'] });
    for (const maxSteps of ['3', {}, [], null, true] as unknown[]) {
      const args = adapter.headlessArgs('do X', {
        toolFace: ['read'],
        maxSteps: maxSteps as number
      });
      expect(args).not.toContain('--max-turns');
      expect(args).toEqual(baseWithFace);
    }
  });
});
