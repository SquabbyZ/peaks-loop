// tests/unit/evolution/evolution-measurement-evidence.test.ts
//
// WHY THIS FILE EXISTS. The service boundary cannot read the benchmark files,
// so it accepts a measurement marker on shape alone while the evaluate-side
// reader hash-binds it. Both sides must agree on one shape: a marker the
// service accepts must not later be rejected by evaluate as malformed. These
// tests pin the shared shape in both directions, including the documented limit
// that a structurally complete but unverified marker still passes the service.
//
// Dimensions:
//   - behavior:    the accepted and refused marker shapes
//   - integration: a real state DB and a direct EvolutionService call
//   - render:      OMITTED — the service boundary emits no output
//   - a11y:        OMITTED — no human-visible surface

import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { recordedMeasurementOf } from '~/src/services/evolution/evolution-measured-proposal.js';
import { EvolutionService } from '~/src/services/evolution/evolution-service.js';
import { openStateDb } from '~/src/services/skillhub/sqlite-store.js';
import { declareDimensions } from '../_setup/4dim-template.js';
import { withEnv } from '../_setup/io.js';
import { cleanupRoots } from '../observability/first-pass-fixture.js';
import { setupMeasurement, stateDbPath } from './measured-fixture.js';

declareDimensions(
  'tests/unit/evolution/evolution-measurement-evidence.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the service boundary emits no output to render' },
    { dim: 'a11y', reason: 'the service boundary renders no human surface' }
  ]
);

beforeEach(() => {
  process.exitCode = 0;
  withEnv('PEAKS_CALLER_ID', undefined);
  withEnv('CLAUDE_CODE_SESSION_ID', undefined);
});

afterEach(() => {
  process.exitCode = 0;
  cleanupRoots();
});

describe('Scenario: behavior — the marker shape is shared with evaluate', () => {
  it('when a marker omits path and benchmarkHash, should refuse it rather than treat it as legacy', () => {
    // given: a snapshot whose measurement marker carries only benchmarkId, score and hash
    // when:  the evaluate-side reader parses it
    // then:  the malformed marker is refused instead of being skipped as a legacy proposal
    expect(() =>
      recordedMeasurementOf({
        measurement: { benchmarkId: 'bench-1', score: 9, hash: 'a'.repeat(64) }
      })
    ).toThrowError(/malformed/);
  });
});

describe('Scenario: integration — the service boundary uses the shared shape', () => {
  it('when a policy marker omits path and benchmarkHash, should refuse it at the service boundary', () => {
    // given: a state DB and a direct service call with a partial measurement marker
    // when:  the marker lacks the path and benchmarkHash the evaluate reader requires
    // then:  the service refuses it instead of accepting a marker evaluate would reject
    const setup = setupMeasurement();
    const db = openStateDb(stateDbPath(setup.root));
    const marker = { benchmarkId: 'bench-x', score: 9, hash: 'a'.repeat(64) };
    try {
      const service = new EvolutionService(db);
      expect(() =>
        service.createProposal({
          target_kind: 'policy',
          target_release_id: 'policy-1',
          optimization_dimension: 'clarity',
          before_snapshot: { measurement: marker },
          after_snapshot: { measurement: marker },
          before_score: 5,
          after_score: 9,
          author_id: 'agent-1',
          single_object: true,
          single_optimization_dimension: true
        })
      ).toThrowError(/policy/i);
    } finally {
      db.close();
    }
  });

  it('when a full-shaped marker is forged, should accept it at the service boundary', () => {
    // given: a direct service caller supplying a complete but unverified marker
    // when:  the service cannot read the benchmark files to check its values
    // then:  the shape passes and the documented service-boundary limitation is pinned
    const setup = setupMeasurement();
    const db = openStateDb(stateDbPath(setup.root));
    const marker = {
      benchmarkId: 'bench-forged',
      benchmarkHash: 'b'.repeat(64),
      score: 9,
      hash: 'a'.repeat(64),
      path: join(setup.root, 'forged-after.json')
    };
    try {
      const service = new EvolutionService(db);
      const proposal = service.createProposal({
        target_kind: 'policy',
        target_release_id: 'policy-1',
        optimization_dimension: 'clarity',
        before_snapshot: { measurement: marker },
        after_snapshot: { measurement: marker },
        before_score: 5,
        after_score: 9,
        author_id: 'agent-1',
        single_object: true,
        single_optimization_dimension: true
      });
      expect(proposal.after_score).toBe(9);
    } finally {
      db.close();
    }
  });
});
