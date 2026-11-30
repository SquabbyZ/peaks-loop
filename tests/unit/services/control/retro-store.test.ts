// tests/unit/services/control/retro-store.test.ts
//
// Unit tests for the project-scoped retro-ticket store and the failure-cost
// override guard. The guard is pure; writing and reading cross the filesystem
// boundary. Reading is fail-closed: a missing, corrupt or wrongly shaped file
// resolves to null, never to a default ticket and never to an error.
//
// Dimensions covered:
//   - behavior: the cost-order rule — upgrades are free, downgrades need evidence
//   - integration: round-trip, missing and corrupt tickets on a real temp tree
// Dimensions omitted:
//   - render: the persisted JSON is asserted through the read round-trip, not as
//     a separate byte-level output surface.
//   - a11y: no human-visible text or exit code.

import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  checkCostOverride,
  readRetroTicket,
  retroTicketPath,
  writeRetroTicket
} from '~/src/services/control/retro-store.js';
import type { FailureCost } from '~/src/services/control/control-contract-types.js';
import type { RetroTicket } from '~/src/services/control/retro-ticket.js';

declareDimensions(
  'tests/unit/services/control/retro-store.test.ts',
  ['behavior', 'integration'],
  [
    {
      dim: 'render',
      reason: 'the persisted JSON is asserted through the read round-trip, not as an output surface'
    },
    { dim: 'a11y', reason: 'no human-visible text or exit code' }
  ]
);

const ticket: RetroTicket = {
  rid: 'rid-513',
  observedAt: '2026-11-29T00:00:00Z',
  mechanism: 'the gate read the wrong project root',
  clarity: 'clear',
  layer: 'execution',
  evidenceRefs: ['gate:verify-pipeline'],
  proposal: 'pin the project root before the gate',
  signature: {
    decidedBy: 'SquabbyZ',
    decidedAt: '2026-11-29T00:00:00Z',
    verbatimChoice: 'yes, pin the project root'
  },
  promotesCriterion: true
};

describe('Scenario: behavior — checkCostOverride', () => {
  it('when the cost rises with no evidence, should allow it', () => {
    // given: an override from reversible to irreversible with empty evidence
    // when: checkCostOverride is called
    // then: it is allowed — a raise needs no justification
    expect(checkCostOverride({ from: 'reversible', to: 'irreversible', evidence: '' })).toEqual({
      ok: true
    });
  });

  it('when the cost falls with whitespace-only evidence, should refuse with DOWNGRADE_NEEDS_EVIDENCE', () => {
    // given: an override from irreversible to reversible with blank evidence
    // when: checkCostOverride is called
    // then: it refuses because a downgrade needs proof
    expect(checkCostOverride({ from: 'irreversible', to: 'reversible', evidence: '   ' })).toEqual({
      ok: false,
      reason: 'DOWNGRADE_NEEDS_EVIDENCE'
    });
  });

  it('when the cost is unchanged, should allow it', () => {
    // given: an override whose from and to are the same cost
    // when: checkCostOverride is called
    // then: it is allowed without evidence
    expect(
      checkCostOverride({ from: 'needs-discovery', to: 'needs-discovery', evidence: '' })
    ).toEqual({ ok: true });
  });

  it('when either cost is unrecognised, should refuse with UNKNOWN_COST', () => {
    // given: an override naming a cost outside the three known values
    // when: checkCostOverride is called
    // then: it refuses rather than guessing an order
    expect(
      checkCostOverride({
        from: 'reversible',
        to: 'cheap' as FailureCost,
        evidence: 'proof'
      })
    ).toEqual({ ok: false, reason: 'UNKNOWN_COST' });
  });

  it('when the cost falls with real evidence, should allow it', () => {
    // given: an override from irreversible to reversible with evidence
    // when: checkCostOverride is called
    // then: a justified downgrade is allowed
    expect(
      checkCostOverride({ from: 'irreversible', to: 'reversible', evidence: 'measured twice' })
    ).toEqual({ ok: true });
  });

  it('when the from cost is unrecognised, should refuse with UNKNOWN_COST', () => {
    // given: an override whose from names an unknown cost
    // when: checkCostOverride is called
    // then: it refuses with UNKNOWN_COST rather than ordering it
    expect(
      checkCostOverride({ from: 'cheap' as FailureCost, to: 'reversible', evidence: 'proof' })
    ).toEqual({ ok: false, reason: 'UNKNOWN_COST' });
  });
});

describe('Scenario: integration — the retro store on disk', () => {
  it('when a ticket is written and read back, should equal the written ticket', () => {
    // given: a project root and one valid ticket
    // when: writeRetroTicket is called and readRetroTicket reads it back
    // then: the read ticket equals the written one
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));

    writeRetroTicket(root, ticket);

    expect(readRetroTicket(root, 'rid-513')).toEqual(ticket);
    expect(retroTicketPath(root, 'rid-513')).toBe(
      join(root, '.peaks', 'control', 'retro', 'rid-513.json')
    );
  });

  it('when no ticket file exists, should return null', () => {
    // given: a project root with no retro store
    // when: readRetroTicket is called
    // then: it returns null instead of throwing
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));

    expect(readRetroTicket(root, 'rid-513')).toBeNull();
  });

  it('when the ticket file holds corrupt JSON, should return null', () => {
    // given: a retro file that is not valid JSON
    // when: readRetroTicket is called
    // then: it returns null instead of throwing
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));
    mkdirSync(join(root, '.peaks', 'control', 'retro'), { recursive: true });
    writeFileSync(join(root, '.peaks', 'control', 'retro', 'rid-513.json'), '{not json');

    expect(readRetroTicket(root, 'rid-513')).toBeNull();
  });

  it('when a ticket has a blank mechanism, should refuse the write and create no file', () => {
    // given: a project root and a ticket whose mechanism is whitespace only
    // when: writeRetroTicket is called
    // then: it throws and no ticket file is created
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));

    expect(() => writeRetroTicket(root, { ...ticket, mechanism: '   ' })).toThrow(
      /EMPTY_MECHANISM/
    );
    expect(existsSync(retroTicketPath(root, 'rid-513'))).toBe(false);
  });

  it('when an unsafe rid escapes the store, should read null and refuse the write', () => {
    // given: a rid that is not a single path segment
    // when: readRetroTicket and writeRetroTicket are called
    // then: the read is null and the write throws before any path is built
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));

    expect(readRetroTicket(root, '../escape')).toBeNull();
    expect(() => writeRetroTicket(root, { ...ticket, rid: '../escape' })).toThrow(
      /safe path segment/
    );
  });

  it('when a rid is a dot segment or carries an unsafe character, should refuse with the exact message', () => {
    // given: rids that are not one safe path segment
    // when: retroTicketPath is called with each
    // then: each throws the exact refusal message naming the rid
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));

    for (const rid of ['.', '..', 'a/b', 'a b', 'x\u0000abc']) {
      expect(() => retroTicketPath(root, rid)).toThrow(`rid must be a safe path segment: ${rid}`);
    }
  });

  it('when an unclear ticket still promotes, should refuse the write and create no file', () => {
    // given: a ticket marked reproducible-unclear that also promotes a criterion
    // when: writeRetroTicket is called
    // then: it throws CRITERION_FORBIDDEN and creates no ticket file
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));

    expect(() => writeRetroTicket(root, { ...ticket, clarity: 'reproducible-unclear' })).toThrow(
      /CRITERION_FORBIDDEN/
    );
    expect(existsSync(retroTicketPath(root, 'rid-513'))).toBe(false);
  });

  it('when a ticket carries no human signature, should refuse the write', () => {
    // given: a ticket whose signature has no decider and no decision time
    // when: writeRetroTicket is called
    // then: it names MISSING_SIGNATURE and writes nothing
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));

    expect(() =>
      writeRetroTicket(root, {
        ...ticket,
        signature: { decidedBy: '', decidedAt: '', verbatimChoice: 'ok' }
      })
    ).toThrow(/MISSING_SIGNATURE/);
    expect(existsSync(retroTicketPath(root, 'rid-513'))).toBe(false);
  });

  it('when several fields are invalid, should name every error in the refusal', () => {
    // given: a ticket with a blank mechanism and no signature decision time
    // when: writeRetroTicket is called
    // then: the refusal names both errors, not only the first
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));

    expect(() =>
      writeRetroTicket(root, {
        ...ticket,
        mechanism: '',
        signature: { decidedBy: 'SquabbyZ', decidedAt: '', verbatimChoice: 'ok' }
      })
    ).toThrow('refusing to write an invalid retro ticket: EMPTY_MECHANISM, MISSING_SIGNATURE');
  });

  it('when a ticket is written, should persist the validated value not the caller object', () => {
    // given: a ticket whose mechanism carries surrounding whitespace
    // when: writeRetroTicket is called
    // then: the stored JSON holds the trimmed mechanism
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));

    writeRetroTicket(root, { ...ticket, mechanism: '  the gate read the wrong root  ' });

    expect(readRetroTicket(root, 'rid-513')?.mechanism).toBe('the gate read the wrong root');
  });

  it('when the stored ticket parses but does not validate, should return null', () => {
    // given: a well-formed JSON document whose mechanism is blank
    // when: readRetroTicket is called
    // then: it returns null rather than the invalid value
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));
    mkdirSync(join(root, '.peaks', 'control', 'retro'), { recursive: true });
    writeFileSync(
      join(root, '.peaks', 'control', 'retro', 'rid-513.json'),
      JSON.stringify({ ...ticket, mechanism: '   ' })
    );

    expect(readRetroTicket(root, 'rid-513')).toBeNull();
  });
});
