// tests/unit/cli/code-control-store.test.ts
//
// The fail-closed contract store (`src/services/control/contract-store.ts`) and
// the filesystem round trips the commands write through it. The command surface
// and its refusal messages live in `tests/unit/cli/code-control.test.ts`.
//
// Dimensions covered: behavior (the store's verdicts for every malformed
// document), integration (filesystem round trips over a throwaway project root,
// and a re-evaluated module after a registry reset). The command's render and
// a11y surface live in the sibling suite.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import {
  PREFIX,
  aContract,
  capture,
  makeProgram,
  tempRoot,
  writeRawDocument,
  writeRawText
} from './_code-control-helpers.js';
import {
  contractStorePath,
  readControlContract,
  writeControlContract
} from '~/src/services/control/contract-store.js';
import type { ControlContract } from '~/src/services/control/control-contract-types.js';
import {
  emptyCriteriaBundle,
  hashCriteriaBundle,
  writeCriteriaBundle
} from '~/src/services/control/criteria-registry.js';
import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/cli/code-control-store.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the emitted envelope is asserted in code-control.test.ts' },
    { dim: 'a11y', reason: 'the exit code and message are asserted in code-control.test.ts' }
  ]
);

describe('Scenario: behavior — the contract store validates fail-closed', () => {
  it('when every allowed quantity, cost and density is written, should round-trip it', () => {
    // given: a throwaway project root and one contract per allowed value
    // when: each contract is written and read back
    // then: the read value equals the written value
    const root = tempRoot();
    const variants: ControlContract[] = [
      aContract({
        lane: 'lane-0',
        controlledQuantity: 'correctness',
        failureCost: 'reversible',
        evidenceDensity: 'post-hoc-sample'
      }),
      aContract({
        lane: 'lane-1',
        controlledQuantity: 'information-gain',
        failureCost: 'needs-discovery',
        evidenceDensity: 'pre-and-post'
      }),
      aContract({
        lane: 'lane-2',
        controlledQuantity: 'correctness',
        failureCost: 'irreversible',
        evidenceDensity: 'pre-independent-full'
      })
    ];

    for (const contract of variants) {
      writeControlContract(root, contract.lane, contract);
      expect(readControlContract(root, contract.lane)).toEqual(contract);
    }
  });

  it('when a contract has been written, should persist it as pretty JSON with a newline', () => {
    // given: a throwaway project root and a contract
    // when: the contract is written and the file is read raw
    // then: the file is the pretty JSON form plus one trailing newline
    const root = tempRoot();
    const contract = aContract({ lane: 'pretty-lane' });

    writeControlContract(root, 'pretty-lane', contract);

    const raw = readFileSync(contractStorePath(root, 'pretty-lane'), 'utf8');
    expect(raw).toBe(`${JSON.stringify(contract, null, 2)}\n`);
  });

  it('when no contract has been declared, should resolve null instead of throwing', () => {
    // given: a throwaway project root with no contract for the lane
    // when: the lane is read
    // then: the result is null
    expect(readControlContract(tempRoot(), 'absent-lane')).toBeNull();
  });

  it('when the stored document is malformed JSON, should resolve null', () => {
    // given: a lane slot holding text that is not JSON
    // when: the lane is read
    // then: the result is null
    const root = tempRoot();
    writeRawText(root, 'malformed-lane', '{not json');

    expect(readControlContract(root, 'malformed-lane')).toBeNull();
  });

  it('when the stored document is not an object, should resolve null', () => {
    // given: lane slots holding null, an array, a string and a number
    // when: each lane is read
    // then: every read resolves null
    const root = tempRoot();
    const documents: Array<[string, unknown]> = [
      ['null-lane', null],
      ['array-lane', []],
      ['string-lane', 'contract'],
      ['number-lane', 7]
    ];

    for (const [lane, document] of documents) {
      writeRawDocument(root, lane, document);
      expect(readControlContract(root, lane)).toBeNull();
    }
  });

  it('when a required field is missing or wrongly typed, should resolve null', () => {
    // given: contracts with one required field missing, then one wrongly typed
    // when: each lane is read
    // then: every read resolves null
    const root = tempRoot();
    const complete = aContract();
    const keys: Array<keyof ControlContract> = [
      'lane',
      'constraint',
      'declaredAt',
      'criteriaSetVersion'
    ];

    for (const key of keys) {
      const missing: Record<string, unknown> = { ...complete };
      delete missing[key];
      writeRawDocument(root, `missing-${key}`, missing);
      expect(readControlContract(root, `missing-${key}`)).toBeNull();

      const wrong: Record<string, unknown> = { ...complete, [key]: 7 };
      writeRawDocument(root, `wrong-${key}`, wrong);
      expect(readControlContract(root, `wrong-${key}`)).toBeNull();
    }
  });

  it('when an enum field holds an unknown member, should resolve null', () => {
    // given: contracts whose quantity, cost or density is not an allowed member
    // when: each lane is read
    // then: every read resolves null
    const root = tempRoot();
    const complete = aContract();
    const cases: Array<[string, unknown]> = [
      ['controlledQuantity', 'bogus'],
      ['controlledQuantity', 7],
      ['failureCost', 'bogus'],
      ['failureCost', 7],
      ['evidenceDensity', 'bogus'],
      ['evidenceDensity', 7]
    ];

    for (const [index, [key, value]] of cases.entries()) {
      const lane = `enum-${index}`;
      const document: Record<string, unknown> = { ...complete, [key]: value };
      writeRawDocument(root, lane, document);
      expect(readControlContract(root, lane)).toBeNull();
    }
  });

  it('when a safe lane is resolved, should return the contracts file under the project', () => {
    // given: a throwaway project root and a safe lane
    // when: the store path is resolved
    // then: it is the lane file under .peaks/control/contracts
    const root = tempRoot();
    expect(contractStorePath(root, 'peaks-code')).toBe(
      join(root, '.peaks', 'control', 'contracts', 'peaks-code.json')
    );
  });

  it('when an unsafe lane is resolved, should refuse before touching the filesystem', () => {
    // given: a throwaway project root and lanes that would escape or skip the store
    // when: each unsafe lane is resolved
    // then: every resolution throws and names the safe-segment rule
    const root = tempRoot();

    for (const lane of ['a/b', '../escape', 'a b', '', '.', '..']) {
      expect(() => contractStorePath(root, lane)).toThrow(
        'lane must be a safe path segment: ' + lane
      );
    }
  });
});

describe('Scenario: integration — declarations land in the project store', () => {
  it('when a contract is set, should write it under the lane store path', async () => {
    // given: a throwaway project root and a captured stdout sink
    // when: contract set declares a lane's contract
    // then: the file the store resolves holds the emitted contract
    const root = tempRoot();
    const sink = capture();
    const program = makeProgram(sink.write);

    await program.parseAsync([
      ...PREFIX,
      'contract',
      'set',
      '--lane',
      'stored-lane',
      '--quantity',
      'correctness',
      '--constraint',
      'single slice',
      '--cost',
      'reversible',
      '--project',
      root
    ]);

    const emitted = (JSON.parse(sink.text()) as { data: unknown }).data;
    const stored: unknown = JSON.parse(
      readFileSync(contractStorePath(root, 'stored-lane'), 'utf8')
    );
    expect(stored).toEqual(emitted);
    expect(readControlContract(root, 'stored-lane')).toEqual(emitted);
  });

  it('when a lane already has a criteria bundle, should stamp the contract with that bundle hash', async () => {
    // given: a lane with a non-empty criteria bundle in the registry
    // when: contract set declares the lane's contract
    // then: criteriaSetVersion is the existing bundle's hash, not the empty one
    const root = tempRoot();
    const bundle = {
      version: '1',
      lane: 'bundled-lane',
      criteria: [{ id: 'c-1', layer: 'method', status: 'active' } as const]
    };
    writeCriteriaBundle(root, 'bundled-lane', bundle);
    const sink = capture();
    const program = makeProgram(sink.write);

    await program.parseAsync([
      ...PREFIX,
      'contract',
      'set',
      '--lane',
      'bundled-lane',
      '--quantity',
      'correctness',
      '--constraint',
      'single slice',
      '--cost',
      'needs-discovery',
      '--project',
      root
    ]);

    const data = (JSON.parse(sink.text()) as { data: { criteriaSetVersion: string } }).data;
    expect(data.criteriaSetVersion).toBe(hashCriteriaBundle(bundle));
    expect(data.criteriaSetVersion).not.toBe(
      hashCriteriaBundle(emptyCriteriaBundle('bundled-lane'))
    );
  });

  it('when an execution slice is declared, should write it under the slice store path', async () => {
    // given: a throwaway project root
    // when: slice declare stores an execution declaration
    // then: the file holds the validated declaration as pretty JSON
    const root = tempRoot();
    const program = makeProgram();

    await program.parseAsync([
      ...PREFIX,
      'slice',
      'declare',
      '--rid',
      'rid-4',
      '--kind',
      'execution',
      '--discovery-point',
      'the suite goes green',
      '--setpoint',
      'none',
      '--setpoint-reason',
      'no upstream brief',
      '--project',
      root
    ]);

    const stored = JSON.parse(
      readFileSync(join(root, '.peaks', 'control', 'slices', 'rid-4.json'), 'utf8')
    ) as unknown;
    expect(stored).toMatchObject({
      rid: 'rid-4',
      kind: 'execution',
      discoveryPoint: 'the suite goes green',
      setpoint: { kind: 'none', reason: 'no upstream brief' }
    });
    expect((stored as { setpointHistory: unknown[] }).setpointHistory).toEqual([]);
  });

  it('when an exploration slice is declared, should trim the question and store the time box as a number', async () => {
    // given: a throwaway project root
    // when: slice declare stores an exploration declaration with padded text and a numeric time box
    // then: the file holds the trimmed question and the numeric budget
    const root = tempRoot();
    const program = makeProgram();

    await program.parseAsync([
      ...PREFIX,
      'slice',
      'declare',
      '--rid',
      'rid-5',
      '--kind',
      'exploration',
      '--question',
      '  which loop?  ',
      '--time-box',
      '10',
      '--setpoint',
      'none',
      '--setpoint-reason',
      'no upstream brief',
      '--project',
      root
    ]);

    const stored: unknown = JSON.parse(
      readFileSync(join(root, '.peaks', 'control', 'slices', 'rid-5.json'), 'utf8')
    );
    expect(stored).toMatchObject({
      rid: 'rid-5',
      kind: 'exploration',
      question: 'which loop?',
      timeBoxMinutes: 10,
      setpoint: { kind: 'none', reason: 'no upstream brief' },
      setpointHistory: []
    });
  });

  it('when the store is re-imported, should still accept every allowed member and refuse an unsafe lane', async () => {
    // given: a reset module registry and a throwaway project root
    // when: the store module is imported afresh and its module-scope tables are exercised
    // then: a valid contract round-trips and an unsafe lane is still refused
    vi.resetModules();
    const fresh = await import('~/src/services/control/contract-store.js');
    const root = tempRoot();
    const contract = aContract({ lane: 'fresh-lane' });

    fresh.writeControlContract(root, 'fresh-lane', contract);
    expect(fresh.readControlContract(root, 'fresh-lane')).toEqual(contract);
    expect(fresh.contractStorePath(root, 'fresh-lane')).toBe(
      join(root, '.peaks', 'control', 'contracts', 'fresh-lane.json')
    );
    expect(() => fresh.contractStorePath(root, 'a/b')).toThrow(
      'lane must be a safe path segment: a/b'
    );
  });
});
