// tests/unit/services/design/layout-graph-parse-boundaries.test.ts
//
// Boundary behavior of the ASCII entry reader: decimal spacing tokens parse to
// their exact pixel value, framing checks run before header checks, and the
// token table rejects a value without a px unit.
//
// Dimensions:
//   - behavior:    valid decimal tokens and refusal precedence
//   - render:      the parsed token and header fields the reader exposes
//   - integration: omitted — parseEntry reads only its string argument
//   - a11y:        omitted — refusals are structured reasons, not display text

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { entryOf, textOf } from '../../design/_layout-graph-fixtures.js';
import { parseEntry } from '../../../../src/services/design/layout/layout-graph-parse.js';

declareDimensions(
  'tests/unit/services/design/layout-graph-parse-boundaries.test.ts',
  ['behavior', 'render'],
  [
    { dim: 'integration', reason: 'parseEntry reads only its string argument' },
    { dim: 'a11y', reason: 'the reader returns structured reasons, not display text' }
  ]
);

function linesOf(): string[] {
  return textOf(entryOf('aligned')).slice(0, -1).split('\n');
}

function entryText(lines: readonly string[]): string {
  return `${lines.join('\n')}\n`;
}

function refusal(text: string): string {
  const read = parseEntry(text);
  expect(read.ok).toBe(false);
  return read.ok ? '' : read.reason;
}

describe('Scenario: behavior — token grammar and framing precedence', () => {
  it('when a decimal token is declared, should parse its exact pixel number', () => {
    // given: an entry whose token line adds a decimal spacing token
    // when: the entry is parsed
    // then: the decimal token keeps its value and numeric px
    const lines = [...linesOf()];
    lines[5] = 'tokens space.page=0px space.roomy=24px space.section=16px space.half=2.5px';
    const read = parseEntry(entryText(lines));
    expect(read.ok).toBe(true);
    if (read.ok) {
      expect(read.entry.tokens[read.entry.tokens.length - 1]).toEqual({
        name: 'space.half',
        value: '2.5px',
        px: 2.5
      });
    }
  });

  it('when framing and header are both broken, should report the framing reason first', () => {
    // given: entries with a wrong magic line and a broken route, plus a missing newline and CR
    // when: each is parsed
    // then: the framing check wins before header parsing
    const broken = entryText(linesOf()).replace('lg 1', 'lg 2').replace('route /', 'route');
    expect(refusal(broken)).toBe('the entry is not lg 1');
    const valid = entryText(linesOf());
    expect(refusal(valid.slice(0, -1))).toBe('the entry does not end with a newline');
    expect(refusal(valid.replace('\n', '\r\n'))).toBe('the entry is not newline-normalised');
  });

  it('when a token value omits the px unit, should refuse the token table', () => {
    // given: an entry whose token value has digits but no px suffix
    // when: the entry is parsed
    // then: the token table is refused as unreadable
    const lines = [...linesOf()];
    lines[5] = 'tokens space.page=0';
    expect(refusal(entryText(lines))).toBe('no readable token table');
  });
});
