// tests/unit/services/design/layout-graph-parse.test.ts
//
// Malformed-header, malformed-node, duplicate/parent, close-line and re-cut
// branches of the ASCII entry reader. Every damaged line must come back as a
// reason value, never a throw or a silent renumber.
//
// Dimensions:
//   - behavior:    valid reads and every refusal branch
//   - render:      the entry fields and anchors a parsed entry exposes
//   - integration: OMITTED — parseEntry reads only its string argument; the
//                  fixture text is built in memory from the shared layout fixture
//   - a11y:        OMITTED — the reader has no human-facing text surface

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { entryOf, textOf } from '../../design/_layout-graph-fixtures.js';
import { parseEntry } from '../../../../src/services/design/layout/layout-graph-parse.js';

declareDimensions(
  'tests/unit/services/design/layout-graph-parse.test.ts',
  ['behavior', 'render'],
  [
    { dim: 'integration', reason: 'parseEntry reads only its string argument' },
    { dim: 'a11y', reason: 'the reader returns structured reasons, not display text' }
  ]
);

function linesOf(name = 'aligned'): string[] {
  return textOf(entryOf(name)).slice(0, -1).split('\n');
}

function entryText(lines: readonly string[]): string {
  return `${lines.join('\n')}\n`;
}

function refusal(text: string): string {
  const read = parseEntry(text);
  expect(read.ok).toBe(false);
  return read.ok ? '' : read.reason;
}

function replaceLine(
  lines: string[],
  index: number,
  search: string,
  replacement: string
): string[] {
  const copy = [...lines];
  const line = copy[index];
  if (line === undefined || !line.includes(search)) {
    throw new Error(`line ${String(index)} does not contain ${search}`);
  }
  copy[index] = line.replace(search, replacement);
  return copy;
}

describe('(behavior) valid reads', () => {
  it('when a serialized entry is parsed, should return its header, nodes and derived anchors', () => {
    // given: the aligned fixture entry serialized with a capture version
    // when: it is parsed
    // then: every header field and the derived anchors match the fixture
    const entry = entryOf('aligned');
    const read = parseEntry(textOf(entry));
    expect(read.ok).toBe(true);
    if (read.ok) {
      expect(read.entry.route).toBe('/');
      expect(read.entry.state).toBe('default');
      expect(read.entry.viewport).toEqual({ width: 390, height: 844 });
      expect(read.entry.captureVersion).toBe('2');
      expect(read.entry.tokensFingerprint).toBe(entry.tokensFingerprint);
      expect(read.entry.nodes.map((node) => node.id)).toEqual(entry.nodes.map((node) => node.id));
      expect(read.entry.anchors).toEqual(entry.anchors);
    }
  });

  it('when the close line carries no capture version, should read the entry as versionless', () => {
    // given: an entry whose close line is the bare end count
    // when: it is parsed
    // then: the read succeeds and captureVersion is absent
    const lines = replaceLine(linesOf(), 12, 'end 5 capture 2', 'end 5');
    const read = parseEntry(entryText(lines));
    expect(read.ok).toBe(true);
    if (read.ok) expect(read.entry.captureVersion).toBeUndefined();
  });

  it('when the token table is the absent marker, should parse an empty token list', () => {
    // given: an entry whose tokens line is a dash
    // when: it is parsed
    // then: the read succeeds with no declared tokens
    const lines = replaceLine(
      linesOf(),
      5,
      'tokens space.page=0px space.roomy=24px space.section=16px',
      'tokens -'
    );
    const read = parseEntry(entryText(lines));
    expect(read.ok).toBe(true);
    if (read.ok) expect(read.entry.tokens).toEqual([]);
  });

  it('when a node carries present and absent parent/text fields, should read empty markers correctly', () => {
    // given: the card entry whose root has an absent parent and text marker
    // when: it is parsed
    // then: root parent is null and the repeated text resolves to own text
    const read = parseEntry(textOf(entryOf('card')));
    expect(read.ok).toBe(true);
    if (read.ok) {
      expect(read.entry.nodes[0]?.parentId).toBeNull();
      expect(read.entry.nodes[0]?.ownText).toBe('');
      expect(read.entry.nodes[1]?.parentId).toBe(read.entry.nodes[0]?.id);
      expect(read.entry.nodes[1]?.text).toBe('Card title Body copy');
    }
  });
});

describe('(behavior) file framing and header refusals', () => {
  it('when the text framing is broken, should refuse newline, CR and magic violations', () => {
    // given: entries missing the trailing newline, carrying CR, or with another magic
    // when: each is parsed
    // then: each returns its framing reason
    const valid = textOf(entryOf('aligned'));
    expect(refusal(valid.slice(0, -1))).toBe('the entry does not end with a newline');
    expect(refusal(valid.replace('\n', '\r\n'))).toBe('the entry is not newline-normalised');
    expect(refusal(valid.replace('lg 1', 'lg 2'))).toBe('the entry is not lg 1');
  });

  it('when a header line is missing or malformed, should refuse with the field reason', () => {
    // given: one damaged copy per header field
    // when: each is parsed
    // then: each returns the matching header refusal
    const base = linesOf();
    const cases: Array<{ lines: string[]; reason: string }> = [
      { lines: replaceLine(base, 1, 'route /', 'route'), reason: 'no readable route' },
      { lines: replaceLine(base, 1, 'route /', 'route / two'), reason: 'no readable route' },
      {
        lines: replaceLine(base, 2, 'state default', 'state Default'),
        reason: 'no readable state'
      },
      {
        lines: replaceLine(base, 3, 'viewport 390x844', 'viewport 390'),
        reason: 'no readable viewport'
      },
      {
        lines: replaceLine(
          base,
          4,
          /fingerprint [0-9a-f]{16}/.exec(base[4] ?? '')?.[0] ?? '',
          'fingerprint zzz'
        ),
        reason: 'no source fingerprint'
      },
      {
        lines: replaceLine(
          base,
          5,
          'tokens space.page=0px space.roomy=24px space.section=16px',
          'tokens'
        ),
        reason: 'no readable token table'
      }
    ];
    for (const entry of cases) expect(refusal(entryText(entry.lines))).toBe(entry.reason);
    expect(refusal('lg 1\n')).toBe('no readable route');
  });

  it('when a token entry is malformed, should refuse the token table', () => {
    // given: token lines with a missing equals, a bad name prefix and a bad unit
    // when: each is parsed
    // then: each returns no readable token table
    const base = linesOf();
    const tokenLine = 'tokens space.page=0px space.roomy=24px space.section=16px';
    for (const bad of ['tokens space.page 0px', 'tokens gap.page=1px', 'tokens space.page=1em']) {
      const lines = replaceLine(base, 5, tokenLine, bad);
      expect(refusal(entryText(lines))).toBe('no readable token table');
    }
  });

  it('when the declared node count is invalid, should refuse the entry', () => {
    // given: node declarations of zero and non-numeric text
    // when: each is parsed
    // then: each returns the declares-no-nodes reason
    for (const count of ['nodes 0', 'nodes x']) {
      const lines = replaceLine(linesOf(), 6, 'nodes 5', count);
      expect(refusal(entryText(lines))).toBe('the entry declares no nodes');
    }
  });
});

describe('(behavior) node line refusals', () => {
  it('when a node line has a wrong field count, should refuse it', () => {
    // given: a node line with only three fields
    // when: the entry is parsed
    // then: the reader reports the ten-field requirement
    const lines = [...linesOf()];
    lines[7] = 'n only three';
    expect(refusal(entryText(lines))).toBe('a node line needs 10 fields');
  });

  it('when declared nodes have no lines, should refuse the missing line as malformed', () => {
    // given: a header declaring five nodes followed by no node lines
    // when: the entry is parsed
    // then: the missing line reads as an empty node line and is refused
    const text = `${[
      'lg 1',
      'route /',
      'state default',
      'viewport 390x844',
      'fingerprint 0323fe31102daa3d',
      'tokens -',
      'nodes 5'
    ].join('\n')}\n`;
    expect(refusal(text)).toBe('a node line needs 10 fields');
  });

  it('when a node field has an invalid grammar, should refuse it with the field message', () => {
    // given: one damaged node line per node field
    // when: each entry is parsed
    // then: each returns the field-specific reason
    const base = linesOf();
    const root = 'n a403576f4984 c body document 0,0,390,146 - 0,0,0,0 - ~';
    const h2 = 'n 2049eb1de483 o h2 heading 16,24,366,49 b02001e72c1f 0,0,0,0 "Quarterly report" ~';
    const cases: Array<{ lines: string[]; reason: string }> = [
      {
        lines: replaceLine(base, 7, root, root.replace('a403576f4984', 'zzz')),
        reason: 'a node id is malformed'
      },
      {
        lines: replaceLine(base, 7, root, root.replace(' c body ', ' x body ')),
        reason: 'node a403576f4984 has no valid kind'
      },
      {
        lines: replaceLine(base, 7, root, root.replace(' body ', ' BODY ')),
        reason: 'node a403576f4984 has no valid tag'
      },
      {
        lines: replaceLine(base, 7, root, root.replace(' document ', ' Document ')),
        reason: 'node a403576f4984 has no valid role'
      },
      {
        lines: replaceLine(base, 7, root, root.replace('0,0,390,146', '0.5,0,390,146')),
        reason: 'node a403576f4984 has no integer box'
      },
      {
        lines: replaceLine(base, 7, root, root.replace('0,0,390,146', '0,0,390')),
        reason: 'node a403576f4984 has no integer box'
      },
      {
        lines: replaceLine(base, 7, root, root.replace('0,0,0,0 - ~', 'wide - ~')),
        reason: 'node a403576f4984 has no numeric padding'
      },
      {
        lines: replaceLine(base, 7, root, root.replace('0,0,0,0 - ~', '0,0,0,0 ~ ~')),
        reason: 'node a403576f4984 has no readable own text'
      },
      {
        lines: replaceLine(base, 7, root, root.replace('0,0,0,0 - ~', '0,0,0,0 bad ~')),
        reason: 'node a403576f4984 has an unreadable own text'
      },
      {
        lines: replaceLine(
          base,
          9,
          h2,
          h2.replace('"Quarterly report" ~', '"Quarterly report" bad')
        ),
        reason: 'node 2049eb1de483 has an unreadable text'
      }
    ];
    for (const entry of cases) expect(refusal(entryText(entry.lines))).toBe(entry.reason);
  });

  it('when node ids repeat or a parent is absent or later, should refuse the entry', () => {
    // given: a duplicate-id entry and one whose child names an unknown parent
    // when: each is parsed
    // then: both return the structural refusal
    const base = linesOf();
    const h2 = 'n 2049eb1de483 o h2 heading 16,24,366,49 b02001e72c1f 0,0,0,0 "Quarterly report" ~';
    const duplicate = replaceLine(base, 9, h2, h2.replace('2049eb1de483', 'b02001e72c1f'));
    expect(refusal(entryText(duplicate))).toBe('node id b02001e72c1f repeats');
    const orphan = replaceLine(base, 9, h2, h2.replace('b02001e72c1f', 'ffffffffffff'));
    expect(refusal(entryText(orphan))).toBe(
      'node 2049eb1de483 names a parent that is absent or later'
    );
  });
});

describe('(behavior) close line and re-cut refusals', () => {
  it('when the close line is missing, wrong or carries a bad version, should refuse it', () => {
    // given: entries with a truncated close, wrong count and malformed capture version
    // when: each is parsed
    // then: each returns the close-line reason
    const base = linesOf();
    expect(refusal(entryText(base.slice(0, -1)))).toBe('the entry does not close with "end 5"');
    expect(refusal(entryText(replaceLine(base, 12, 'end 5 capture 2', 'end 4 capture 2')))).toBe(
      'the entry does not close with "end 5"'
    );
    expect(
      refusal(entryText(replaceLine(base, 12, 'end 5 capture 2', 'end 5 capture one two')))
    ).toBe('the capture version is not one field');
    expect(refusal(entryText(replaceLine(base, 12, 'end 5 capture 2', 'end 5 capture ')))).toBe(
      'the capture version is not one field'
    );
  });

  it('when extra lines follow the close, should refuse the entry', () => {
    // given: a valid entry followed by one more line
    // when: it is parsed
    // then: the reader reports lines past the close
    const lines = [...linesOf(), 'stray'];
    expect(refusal(entryText(lines))).toBe('the entry carries lines past its close');
  });

  it('when the stored nodes cut to a different set, should refuse the entry', () => {
    // given: a one-node entry whose textless body node the cut folds away
    // when: it is parsed
    // then: the node-count mismatch is refused
    const text = [
      'lg 1',
      'route /',
      'state default',
      'viewport 390x844',
      'fingerprint 0323fe31102daa3d',
      'tokens space.page=0px',
      'nodes 1',
      'n 000000000000 c body document 0,0,390,140 - 0,0,0,0 - ~',
      'end 1 capture 2'
    ].join('\n');
    expect(refusal(`${text}\n`)).toBe('the stored nodes do not cut to the same set');
  });

  it('when a stored node id or kind no longer matches its own cut, should refuse the entry', () => {
    // given: entries whose leaf id or kind was edited after numbering
    // when: each is parsed
    // then: the re-cut mismatch is refused
    const base = linesOf();
    const h2 = 'n 2049eb1de483 o h2 heading 16,24,366,49 b02001e72c1f 0,0,0,0 "Quarterly report" ~';
    const idChanged = replaceLine(base, 9, h2, h2.replace('2049eb1de483', '000000000000'));
    expect(refusal(entryText(idChanged))).toContain('no longer matches');
    const kindChanged = replaceLine(base, 9, h2, h2.replace(' o h2 ', ' c h2 '));
    expect(refusal(entryText(kindChanged))).toContain('no longer matches');
  });
});

describe('(render) entry shape', () => {
  it('when a parsed entry is returned, should expose tokens and anchors in stable order', () => {
    // given: the aligned entry text
    // when: it is parsed
    // then: the token table is ordered as declared and anchors are re-derived in node order
    const read = parseEntry(textOf(entryOf('aligned')));
    expect(read.ok).toBe(true);
    if (read.ok) {
      expect(read.entry.tokens.map((token) => token.name)).toEqual([
        'space.page',
        'space.roomy',
        'space.section'
      ]);
      expect(read.entry.anchors.length).toBeGreaterThan(0);
      expect(
        read.entry.nodes.every((node) => node.kind === 'object' || node.kind === 'container')
      ).toBe(true);
    }
  });
});
