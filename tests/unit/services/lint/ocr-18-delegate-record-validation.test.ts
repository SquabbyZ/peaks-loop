// tests/unit/services/lint/ocr-18-delegate-record-validation.test.ts
//
// Edge coverage for the OCR 1.x delegation recorder: non-object envelopes and
// entries, optional end_line/category fields, invalid categories and line
// numbers, malformed / non-object / unknown-state / incomplete packets,
// relative packet paths, unrouted languages and the invalid-envelope refusal.
//
// Dimensions covered:
//   - behavior:    envelope validation accept/reject branches
//   - render:      the recorded document attribution and summary shape
//   - integration: real packet and findings files in a temporary project root
// Omitted:
//   - a11y: machine-facing artifact; refusal messages are asserted under behavior

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  parseEnvelope,
  recordDelegateFindings,
  type DelegateFindingsDocument
} from '../../../../src/services/lint/ocr-18-delegate-record.js';

declareDimensions(
  'tests/unit/services/lint/ocr-18-delegate-record-validation.test.ts',
  ['behavior', 'render', 'integration'],
  [{ dim: 'a11y', reason: 'machine-facing artifact; refusal messages are asserted under behavior' }]
);

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-delegate-validation-'));
  roots.push(root);
  return root;
}

function packetRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema_version: '1',
    mode: 'delegate',
    state: 'awaiting-envelope',
    rid: 'ocr-delegate-review',
    session: '2026-10-20-session-a545d0',
    ...overrides
  };
}

function envelope(packet: string, findings: readonly unknown[]): string {
  return JSON.stringify({ schema_version: '1', packet, findings });
}

const FINDING = {
  path: 'src/a.ts',
  content: 'SQL string concatenation',
  start_line: 12,
  end_line: 14,
  severity: 'critical',
  category: 'security'
};

function writePacket(packetPath: string, record: Record<string, unknown>): void {
  mkdirSync(dirname(packetPath), { recursive: true });
  writeFileSync(packetPath, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
}

describe('behavior — envelope validation branches', () => {
  it('when the envelope root is not a JSON object, should refuse with the object message', () => {
    // given: JSON roots that are null, an array and a number
    // when: each is parsed as an envelope
    // then: every one is refused as not a JSON object
    const rootsJson = ['null', '[]', '42'];
    for (const text of rootsJson) {
      const parsed = parseEnvelope(text);
      expect(parsed.ok).toBe(false);
      if (parsed.ok) continue;
      expect(parsed.message).toBe('envelope is not a JSON object');
    }
  });

  it('when a finding entry is not an object, should refuse and name the entry index', () => {
    // given: findings arrays whose first entry is null, an array, a string and a number
    // when: each envelope is parsed
    // then: every refusal names findings[0] as not an object
    const entries: unknown[] = [null, [], 'x', 7];
    for (const entry of entries) {
      const parsed = parseEnvelope(envelope('p.json', [entry]));
      expect(parsed.ok).toBe(false);
      if (parsed.ok) continue;
      expect(parsed.message).toBe('findings[0] is not an object');
    }
  });

  it('when end_line is omitted and category is undefined or null, should accept with a null ruleId', () => {
    // given: two findings — one omitting end_line and category, one with category null
    // when: the envelope is parsed
    // then: both are accepted, category becomes null and the message is trimmed
    const withoutCategory = {
      path: 'src/a.ts',
      content: '  trimmed note  ',
      start_line: 5,
      severity: 'low'
    };
    const nullCategory = {
      path: 'src/b.py',
      content: 'second note',
      start_line: 7,
      end_line: 7,
      severity: 'info',
      category: null
    };
    const parsed = parseEnvelope(envelope('p.json', [withoutCategory, nullCategory]));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.findings).toHaveLength(2);
    expect(parsed.findings[0]).toEqual({
      filePath: 'src/a.ts',
      line: 5,
      ruleId: null,
      severity: 'info',
      message: 'trimmed note',
      attribution: 'ocr-delegate'
    });
    expect(parsed.findings[1]?.ruleId).toBeNull();
    expect(parsed.findings[1]?.severity).toBe('info');
  });

  it('when category is empty or non-string, should refuse naming the category constraint', () => {
    // given: findings whose category is an empty string and a number
    // when: each is parsed
    // then: every refusal points at findings[0].category
    const categories: unknown[] = ['', 7, '   '];
    for (const category of categories) {
      const parsed = parseEnvelope(envelope('p.json', [{ ...FINDING, category }]));
      expect(parsed.ok).toBe(false);
      if (parsed.ok) continue;
      expect(parsed.message).toContain(
        'findings[0].category must be a non-empty string when present'
      );
    }
  });

  it('when start_line is not a positive integer, should refuse naming start_line', () => {
    // given: start_line values that are fractional and zero
    // when: each is parsed
    // then: every refusal points at findings[0].start_line
    const starts: unknown[] = [1.5, 0, -2];
    for (const start of starts) {
      const parsed = parseEnvelope(envelope('p.json', [{ ...FINDING, start_line: start }]));
      expect(parsed.ok).toBe(false);
      if (parsed.ok) continue;
      expect(parsed.message).toBe('findings[0].start_line must be a positive integer');
    }
  });
});

describe('integration — packet binding edge paths', () => {
  it('when a packet file is not readable JSON, should refuse PACKET_INVALID', () => {
    // given: a packet file that is not valid JSON
    // when: findings are recorded against it
    // then: the refusal names the unreadable packet
    const root = makeRoot();
    const packetPath = join(root, 'packet.json');
    writeFileSync(packetPath, '{broken', 'utf8');
    const result = recordDelegateFindings({
      projectRoot: root,
      packetPath,
      envelopeText: envelope(packetPath, [])
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('PACKET_INVALID');
    expect(result.message).toContain('packet is not readable JSON');
  });

  it('when a packet file is a JSON array, should refuse as not a JSON object', () => {
    // given: a packet file whose root is an array
    // when: findings are recorded against it
    // then: the refusal says the packet is not a JSON object
    const root = makeRoot();
    const packetPath = join(root, 'packet.json');
    writeFileSync(packetPath, '[]', 'utf8');
    const result = recordDelegateFindings({
      projectRoot: root,
      packetPath,
      envelopeText: envelope(packetPath, [])
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain('packet is not a JSON object');
  });

  it('when a packet state is unknown or not a string, should refuse with the state message', () => {
    // given: packets with an unrecognised string state and a numeric state
    // when: findings are recorded against each
    // then: the refusal names the missing recognised state
    const root = makeRoot();
    const packetPath = join(root, 'packet.json');
    for (const state of ['weird-state', 7]) {
      writePacket(packetPath, packetRecord({ state }));
      const result = recordDelegateFindings({
        projectRoot: root,
        packetPath,
        envelopeText: envelope(packetPath, [])
      });
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.message).toContain('packet has no recognised state');
    }
  });

  it('when a packet lacks rid or session, should refuse as missing rid/session', () => {
    // given: packets missing rid and missing session respectively
    // when: findings are recorded against each
    // then: the refusal names both required identity fields
    const root = makeRoot();
    const packetPath = join(root, 'packet.json');
    const missingRid: Record<string, unknown> = { ...packetRecord() };
    delete missingRid['rid'];
    const missingSession: Record<string, unknown> = { ...packetRecord() };
    delete missingSession['session'];
    for (const record of [missingRid, missingSession]) {
      writePacket(packetPath, record);
      const result = recordDelegateFindings({
        projectRoot: root,
        packetPath,
        envelopeText: envelope(packetPath, [])
      });
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.message).toContain('packet is missing rid/session');
    }
  });

  it('when packet and envelope paths are relative, should resolve them and report replaced on re-record', () => {
    // given: a packet at a relative path under the project root
    // when: findings are recorded twice through the relative path
    // then: the absolute packet is recorded and the second run reports replaced
    const root = makeRoot();
    const relative = 'nested/packet.json';
    writePacket(resolve(root, relative), packetRecord());
    const first = recordDelegateFindings({
      projectRoot: root,
      packetPath: relative,
      envelopeText: envelope(relative, [FINDING])
    });
    const second = recordDelegateFindings({
      projectRoot: root,
      packetPath: relative,
      envelopeText: envelope(relative, [FINDING])
    });
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(first.replaced).toBe(false);
    expect(second.replaced).toBe(true);
    expect(first.document.packet).toBe(resolve(root, relative));
    expect(first.findingsPath).toBe(resolve(root, 'nested', 'packet.findings.json'));
    const written = JSON.parse(
      readFileSync(first.findingsPath, 'utf8')
    ) as DelegateFindingsDocument;
    expect(written.rid).toBe('ocr-delegate-review');
  });

  it('when a finding path has no routed language, should count it in total but no language bucket', () => {
    // given: a packet and a finding whose path has no routed extension
    // when: the finding is recorded
    // then: the total counts it while every language bucket stays zero
    const root = makeRoot();
    const packetPath = join(root, 'packet.json');
    writePacket(packetPath, packetRecord());
    const unrouted = {
      path: 'Makefile',
      content: 'unrouted finding',
      start_line: 1,
      severity: 'info'
    };
    const result = recordDelegateFindings({
      projectRoot: root,
      packetPath,
      envelopeText: envelope(packetPath, [unrouted])
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.summary.total).toBe(1);
    expect(result.document.summary.bySeverity.info).toBe(1);
    expect(Object.values(result.document.summary.byLanguage).every((count) => count === 0)).toBe(
      true
    );
  });

  it('when the envelope is invalid, should return ENVELOPE_INVALID before binding any packet', () => {
    // given: a project root and a non-JSON envelope for a packet that does not exist
    // when: findings are recorded
    // then: the envelope refusal fires before the packet is looked up
    const root = makeRoot();
    const result = recordDelegateFindings({
      projectRoot: root,
      packetPath: join(root, 'missing.json'),
      envelopeText: 'not json'
    });
    expect(result).toMatchObject({
      ok: false,
      code: 'ENVELOPE_INVALID',
      message: 'envelope is not JSON'
    });
  });
});

describe('render — recorded document attribution and summary', () => {
  it('when recorded, should attribute every finding and count routed languages', () => {
    // given: a packet and two findings — one TypeScript and one unrouted
    // when: the findings are recorded
    // then: the document keeps delegate attribution and counts only the routed language
    const root = makeRoot();
    const packetPath = join(root, 'packet.json');
    writePacket(packetPath, packetRecord());
    const routed = { ...FINDING };
    const unrouted = {
      path: 'Makefile',
      content: 'unrouted note',
      start_line: 2,
      severity: 'warn'
    };
    const result = recordDelegateFindings({
      projectRoot: root,
      packetPath,
      envelopeText: envelope(packetPath, [routed, unrouted])
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const document = result.document;
    expect(document.schema_version).toBe('1');
    expect(document.mode).toBe('delegate');
    expect(document.state).toBe('recorded');
    expect(document.attribution).toBe('ocr-delegate');
    expect(document.findings.every((finding) => finding.attribution === 'ocr-delegate')).toBe(true);
    expect(document.summary.total).toBe(2);
    expect(document.summary.bySeverity.error).toBe(1);
    expect(document.summary.bySeverity.warn).toBe(1);
    expect(document.summary.byLanguage.typescript).toBe(1);
  });
});
