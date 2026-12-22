// tests/unit/services/design/motion-contract.test.ts
//
// Motion contract reader and rules: read statuses, schema/shape validation,
// warnings, refusal messages, gate wiring and every deterministic motion rule.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { MAX_SOURCE_BYTES } from '../../../../src/services/design/file-cap.js';
import {
  MOTION_CONTRACT_INVALID,
  MOTION_CONTRACT_PATH,
  MOTION_CONTRACT_TOO_LARGE,
  checkMotionContract,
  motionRefusalMessage,
  readMotionContract,
  runMotionGate,
  type MotionContractRead,
  type MotionEntry
} from '../../../../src/services/design/motion-contract.js';

declareDimensions('tests/unit/services/design/motion-contract.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

function makeDesignRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-motion-svc-'));
  roots.push(root);
  return root;
}

function writeText(root: string, text: string): string {
  const path = join(root, 'motion.json');
  writeFileSync(path, text, 'utf8');
  return root;
}

function writeJson(root: string, value: unknown): string {
  return writeText(root, JSON.stringify(value));
}

function okRoutes(value: MotionContractRead): ReturnType<typeof routesOf> {
  if (value.status !== 'ok') throw new Error(`expected ok, got ${value.status}`);
  return routesOf(value);
}

function routesOf(value: Extract<MotionContractRead, { status: 'ok' }>) {
  return value.routes;
}

const VALID_ENTRY = {
  name: 'parallax-scrolling',
  heavy: true,
  fallback: 'static hero image',
  reducedMotion: 'static hero, no parallax',
  acceptedRisk: 'decorative depth only'
};

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

describe('(behavior) reading contract states', () => {
  it('when the contract file is absent, should be not-applicable with a plain refusal message', () => {
    // given: a design root with no motion.json
    // when: the contract is read and judged
    // then: it is not-applicable and the gate allows with empty arrays
    const read = readMotionContract(makeDesignRoot());
    expect(read).toEqual({ status: 'not-applicable' });
    expect(motionRefusalMessage(read)).toBe(`${MOTION_CONTRACT_PATH} declares no motion rules.`);
    expect(runMotionGate(makeDesignRoot())).toEqual({ refusal: null, findings: [], warnings: [] });
  });

  it('when the contract exceeds the byte cap, should refuse by measured size', () => {
    // given: a motion.json one byte over the shared design cap
    // when: the contract is read and gated
    // then: the too-large status and refusal carry the size and cap
    const root = makeDesignRoot();
    const bytes = MAX_SOURCE_BYTES + 1;
    writeText(root, 'x'.repeat(bytes));
    const read = readMotionContract(root);
    expect(read).toEqual({ status: 'too-large', bytes });
    expect(motionRefusalMessage(read)).toContain(`${bytes} bytes`);
    expect(motionRefusalMessage(read)).toContain(`${MAX_SOURCE_BYTES}-byte cap`);
    const gate = runMotionGate(root);
    expect(gate.refusal?.errorCode).toBe(MOTION_CONTRACT_TOO_LARGE);
    expect(gate.findings).toEqual([]);
    expect(gate.warnings).toEqual([]);
  });

  it('when the file is not JSON, should be invalid with the parse reason', () => {
    // given: a motion.json containing broken JSON
    // when: the contract is read and gated
    // then: it is invalid and the refusal names the invalid code and reason
    const root = writeText(makeDesignRoot(), '{not json');
    const read = readMotionContract(root);
    expect(read).toEqual({ status: 'invalid', reason: 'the file is not valid JSON' });
    expect(motionRefusalMessage(read)).toBe(
      `${MOTION_CONTRACT_PATH} is not a readable motion contract: the file is not valid JSON.`
    );
    const gate = runMotionGate(root);
    expect(gate.refusal?.errorCode).toBe(MOTION_CONTRACT_INVALID);
    expect(gate.refusal?.message).toContain('not a readable motion contract');
  });

  it('when the JSON document is an array, null or primitive, should reject it as not an object', () => {
    // given: three valid JSON texts that are not objects
    // when: each is read as a contract
    // then: all report the not-a-JSON-object reason
    for (const text of ['[]', 'null', '"text"']) {
      const read = readMotionContract(writeText(makeDesignRoot(), text));
      expect(read).toEqual({ status: 'invalid', reason: 'the document is not a JSON object' });
    }
  });

  it('when schemaVersion is not 1, should reject with the schemaVersion reason', () => {
    // given: a contract declaring schemaVersion 2
    // when: it is read
    // then: it is invalid and names schemaVersion
    const read = readMotionContract(writeJson(makeDesignRoot(), { schemaVersion: 2 }));
    expect(read).toEqual({ status: 'invalid', reason: 'schemaVersion must be 1' });
  });

  it('when optional root fields are omitted, should accept schemaVersion 1 and absent routes', () => {
    // given: a contract with only schemaVersion and one with an unknown root field
    // when: each is read
    // then: both are ok, routes default empty and the unknown field warns
    const bare = readMotionContract(writeJson(makeDesignRoot(), { schemaVersion: 1 }));
    expect(bare).toEqual({ status: 'ok', routes: [], warnings: [] });
    const extra = readMotionContract(writeJson(makeDesignRoot(), { schemaVersion: 1, budget: 3 }));
    expect(extra).toEqual({
      status: 'ok',
      routes: [],
      warnings: [`${MOTION_CONTRACT_PATH} has an unknown field 'budget'; it is ignored`]
    });
  });

  it('when routes is not an object, should reject with the routes reason', () => {
    // given: contracts whose routes field is an array or a string
    // when: each is read
    // then: both report that routes is not an object
    const arrayRead = readMotionContract(writeJson(makeDesignRoot(), { routes: [] }));
    const stringRead = readMotionContract(writeJson(makeDesignRoot(), { routes: 'none' }));
    expect(arrayRead).toEqual({
      status: 'invalid',
      reason: 'routes is not an object of route -> patterns'
    });
    expect(stringRead).toEqual({
      status: 'invalid',
      reason: 'routes is not an object of route -> patterns'
    });
  });

  it('when a route value is not a list, should reject with the route reason', () => {
    // given: a routes object whose route maps to a string
    // when: the contract is read
    // then: the invalid reason names the route
    const read = readMotionContract(writeJson(makeDesignRoot(), { routes: { '/': 'nope' } }));
    expect(read).toEqual({ status: 'invalid', reason: "route '/' is not a list of patterns" });
  });
});

describe('(behavior) entry validation and warnings', () => {
  it('when an entry is not an object, should reject it', () => {
    // given: a route listing a number as a pattern
    // when: the contract is read
    // then: the reason names the route entry shape
    const read = readMotionContract(writeJson(makeDesignRoot(), { routes: { '/': [1] } }));
    expect(read).toEqual({
      status: 'invalid',
      reason: "route '/' has an entry that is not an object"
    });
  });

  it('when an entry has no usable name, should reject it', () => {
    // given: entries with a missing, whitespace and numeric name
    // when: each contract is read
    // then: every one reports the entry-without-name reason
    const base = { heavy: true, fallback: 'f', reducedMotion: 'r' };
    for (const name of [undefined, '   ', 7]) {
      const read = readMotionContract(
        writeJson(makeDesignRoot(), {
          routes: { '/': [{ ...base, ...(name === undefined ? {} : { name }) }] }
        })
      );
      expect(read).toEqual({
        status: 'invalid',
        reason: "route '/' has an entry without a name"
      });
    }
  });

  it('when heavy is not a boolean, should reject it', () => {
    // given: a heavy field written as a string
    // when: the contract is read
    // then: the reason demands a boolean heavy
    const read = readMotionContract(
      writeJson(makeDesignRoot(), {
        routes: {
          '/': [
            {
              name: 'parallax-scrolling',
              heavy: 'yes',
              fallback: 'f',
              reducedMotion: 'r'
            }
          ]
        }
      })
    );
    expect(read).toEqual({
      status: 'invalid',
      reason: "pattern 'parallax-scrolling' on route '/' must declare heavy as a boolean"
    });
  });

  it('when fallback or reducedMotion is not a string, should reject each', () => {
    // given: entries with a numeric fallback and a missing reducedMotion
    // when: each contract is read
    // then: the matching field reason is returned
    const badFallback = readMotionContract(
      writeJson(makeDesignRoot(), {
        routes: { '/': [{ name: 'p', heavy: false, fallback: 1, reducedMotion: 'r' }] }
      })
    );
    expect(badFallback).toEqual({
      status: 'invalid',
      reason: "pattern 'p' on route '/' must declare fallback as a string"
    });
    const badReduced = readMotionContract(
      writeJson(makeDesignRoot(), {
        routes: { '/': [{ name: 'p', heavy: false, fallback: 'f' }] }
      })
    );
    expect(badReduced).toEqual({
      status: 'invalid',
      reason: "pattern 'p' on route '/' must declare reducedMotion as a string"
    });
  });

  it('when acceptedRisk is present but not a string, should reject it', () => {
    // given: an entry whose acceptedRisk is null
    // when: the contract is read
    // then: the reason demands a string acceptedRisk
    const read = readMotionContract(
      writeJson(makeDesignRoot(), {
        routes: {
          '/': [{ name: 'p', heavy: false, fallback: 'f', reducedMotion: 'r', acceptedRisk: null }]
        }
      })
    );
    expect(read).toEqual({
      status: 'invalid',
      reason: "pattern 'p' on route '/' must declare acceptedRisk as a string"
    });
  });

  it('when entries omit acceptedRisk or add unknown fields, should normalise and warn', () => {
    // given: a route with a valid entry omitting acceptedRisk and an extra easing field
    // when: the contract is read
    // then: acceptedRisk becomes empty and the unknown entry field is warned
    const read = readMotionContract(
      writeJson(makeDesignRoot(), {
        routes: { '/': [{ ...VALID_ENTRY, acceptedRisk: undefined, easing: 'linear' }] }
      })
    );
    const routes = okRoutes(read);
    expect(routes).toHaveLength(1);
    expect(routes[0]?.entries[0]?.acceptedRisk).toBe('');
    if (read.status === 'ok') {
      expect(read.warnings).toEqual([
        "pattern 'parallax-scrolling' on route '/' has an unknown field 'easing'; it is ignored"
      ]);
    }
  });

  it('when a contract is valid with acceptedRisk, should parse every entry field', () => {
    // given: a valid route carrying a complete entry
    // when: the contract is read
    // then: the entry round-trips with its acceptedRisk text
    const read = readMotionContract(
      writeJson(makeDesignRoot(), { routes: { '/': [VALID_ENTRY] } })
    );
    expect(read).toEqual({
      status: 'ok',
      routes: [{ route: '/', entries: [VALID_ENTRY] }],
      warnings: []
    });
  });
});

describe('(behavior) deterministic motion rules', () => {
  const entry = (overrides: Partial<MotionEntry> = {}): MotionEntry => ({
    name: 'scroll-reveal',
    heavy: false,
    fallback: 'visible content',
    reducedMotion: 'no animation',
    ...overrides
  });

  it('when a route stacks more than one heavy pattern, should emit one stacking finding', () => {
    // given: a route with two heavy known patterns and one with a single heavy pattern
    // when: each is judged
    // then: only the stacked route gets one stacking finding on the contract path
    const stacked = checkMotionContract([
      {
        route: '/a',
        entries: [
          entry({ name: 'parallax-scrolling', heavy: true }),
          entry({ name: 'scrollytelling', heavy: true })
        ]
      }
    ]);
    expect(stacked).toHaveLength(1);
    expect(stacked[0]).toMatchObject({
      code: 'DESIGN_MOTION_STACKING',
      file: MOTION_CONTRACT_PATH,
      line: 0,
      severity: 'fail'
    });
    expect(stacked[0]?.message).toContain('stacks 2 heavy patterns');
    expect(checkMotionContract([{ route: '/a', entries: [entry({ heavy: true })] }])).toEqual([]);
  });

  it('when a pattern name is not in the catalog, should warn but keep judging other rules', () => {
    // given: an unknown heavy pattern missing its fallback and reduced motion
    // when: it is judged
    // then: unknown (warn), fallback and reduced-motion findings are all emitted
    const findings = checkMotionContract([
      {
        route: '/x',
        entries: [entry({ name: 'not-a-pattern', heavy: true, fallback: ' ', reducedMotion: '' })]
      }
    ]);
    expect(findings.map((finding) => finding.code)).toEqual([
      'DESIGN_MOTION_UNKNOWN_PATTERN',
      'DESIGN_MOTION_FALLBACK_MISSING',
      'DESIGN_MOTION_REDUCED_MOTION_MISSING'
    ]);
    expect(findings[0]?.severity).toBe('warn');
    expect(findings[1]?.severity).toBe('fail');
    expect(findings[2]?.message).toContain('declares no reducedMotion');
  });

  it('when a non-heavy pattern has empty safeguards, should not emit heavy-only findings', () => {
    // given: a known non-heavy pattern with empty fallback and reducedMotion
    // when: it is judged
    // then: no fallback or reduced-motion finding is emitted
    const findings = checkMotionContract([
      {
        route: '/x',
        entries: [entry({ name: 'scroll-reveal', heavy: false, fallback: '', reducedMotion: '' })]
      }
    ]);
    expect(findings).toEqual([]);
  });

  it('when a red-line pattern lacks acceptedRisk or fallback, should emit the red-line finding', () => {
    // given: red-line entries missing acceptedRisk, missing fallback, and carrying both
    // when: each is judged
    // then: the incomplete ones fail the red-line rule and the complete one passes
    const missingRisk = checkMotionContract([
      {
        route: '/r',
        entries: [
          { name: 'scroll-hijacking', heavy: true, fallback: 'static', reducedMotion: 'static' }
        ]
      }
    ]);
    expect(missingRisk.map((finding) => finding.code)).toEqual(['DESIGN_MOTION_RED_LINE']);
    const missingFallback = checkMotionContract([
      {
        route: '/r',
        entries: [
          {
            name: 'scroll-hijacking',
            heavy: true,
            fallback: '',
            reducedMotion: 'static',
            acceptedRisk: 'accepted'
          }
        ]
      }
    ]);
    expect(missingFallback.map((finding) => finding.code)).toEqual([
      'DESIGN_MOTION_FALLBACK_MISSING',
      'DESIGN_MOTION_RED_LINE'
    ]);
    const complete = checkMotionContract([
      {
        route: '/r',
        entries: [
          {
            name: 'scroll-hijacking',
            heavy: true,
            fallback: 'static',
            reducedMotion: 'static',
            acceptedRisk: 'accepted'
          }
        ]
      }
    ]);
    expect(complete).toEqual([]);
  });
});

describe('(integration) gate wiring', () => {
  it('when a valid contract carries rule violations and warnings, should return findings and warnings', () => {
    // given: a contract with an unknown root field and a heavy pattern with no fallback
    // when: the gate runs
    // then: refusal is null, warnings propagate and the fallback finding is present
    const root = writeJson(makeDesignRoot(), {
      extra: true,
      routes: {
        '/': [
          {
            name: 'parallax-scrolling',
            heavy: true,
            fallback: '',
            reducedMotion: 'static'
          }
        ]
      }
    });
    const gate = runMotionGate(root);
    expect(gate.refusal).toBeNull();
    expect(gate.warnings).toEqual([
      `${MOTION_CONTRACT_PATH} has an unknown field 'extra'; it is ignored`
    ]);
    expect(gate.findings.map((finding) => finding.code)).toEqual([
      'DESIGN_MOTION_FALLBACK_MISSING'
    ]);
  });

  it('when an invalid contract is gated, should propagate the exact refusal message', () => {
    // given: a contract whose route maps to a non-list
    // when: the gate runs
    // then: the refusal message equals motionRefusalMessage of the same read
    const root = writeJson(makeDesignRoot(), { routes: { '/': 3 } });
    const read = readMotionContract(root);
    const gate = runMotionGate(root);
    expect(gate.refusal).toEqual({
      errorCode: MOTION_CONTRACT_INVALID,
      message: motionRefusalMessage(read)
    });
  });
});
