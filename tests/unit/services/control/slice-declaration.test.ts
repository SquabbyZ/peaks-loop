// tests/unit/services/control/slice-declaration.test.ts
//
// Unit tests for the slice-declaration validator: a pure boundary check that
// turns an unknown declaration (execution or exploration) into either a typed
// SliceDeclaration or the full list of DeclarationError codes. The module has
// no fs, clock, env or network boundary and prints nothing, so only the
// behavior dimension applies.
//
// Dimensions covered:
//   - behavior: each malformed declaration yields its documented error code
// Dimensions omitted:
//   - render: the returned value IS the behavior; there is no separate
//     serialized output surface to assert.
//   - integration: the module is pure — no boundary to mock.
//   - a11y: no human-visible text or exit code.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { validateSliceDeclaration } from '~/src/services/control/slice-declaration.js';

declareDimensions(
  'tests/unit/services/control/slice-declaration.test.ts',
  ['behavior'],
  [
    { dim: 'render', reason: 'the returned value is the behavior; no separate output surface' },
    { dim: 'integration', reason: 'pure module: no fs/clock/env/network boundary to mock' },
    { dim: 'a11y', reason: 'no human-visible text or exit code' }
  ]
);

describe('Scenario: behavior — validateSliceDeclaration', () => {
  it('when an execution slice declares a discovery point, should accept it', () => {
    // given: an execution declaration with a discovery point
    // when: validateSliceDeclaration is called
    // then: the declaration is accepted
    const result = validateSliceDeclaration({
      rid: 'rid-1',
      kind: 'execution',
      discoveryPoint: 'gate:verify-pipeline'
    });
    expect(result.ok).toBe(true);
  });

  it('when an execution slice omits its discovery point, should report MISSING_DISCOVERY_POINT', () => {
    // given: an execution declaration with no discovery point key
    // when: validateSliceDeclaration is called
    // then: it reports MISSING_DISCOVERY_POINT only
    const result = validateSliceDeclaration({ rid: 'rid-1', kind: 'execution' });
    expect(result).toEqual({ ok: false, errors: ['MISSING_DISCOVERY_POINT'] });
  });

  it('when the discovery point is whitespace only, should report EMPTY_DISCOVERY_POINT', () => {
    // given: an execution declaration whose discovery point is blank after trim
    // when: validateSliceDeclaration is called
    // then: it reports EMPTY_DISCOVERY_POINT, not MISSING_DISCOVERY_POINT
    const result = validateSliceDeclaration({
      rid: 'rid-1',
      kind: 'execution',
      discoveryPoint: '   '
    });
    expect(result).toEqual({ ok: false, errors: ['EMPTY_DISCOVERY_POINT'] });
  });

  it('when an exploration slice omits its question, should report MISSING_QUESTION', () => {
    // given: an exploration declaration with a time box but no question key
    // when: validateSliceDeclaration is called
    // then: it reports MISSING_QUESTION only
    const result = validateSliceDeclaration({
      rid: 'rid-2',
      kind: 'exploration',
      timeBoxMinutes: 30
    });
    expect(result).toEqual({ ok: false, errors: ['MISSING_QUESTION'] });
  });

  it('when the time box is not a positive integer, should report INVALID_TIME_BOX', () => {
    // given: an exploration declaration whose time box is zero
    // when: validateSliceDeclaration is called
    // then: it reports INVALID_TIME_BOX only
    const result = validateSliceDeclaration({
      rid: 'rid-2',
      kind: 'exploration',
      question: 'which layout?',
      timeBoxMinutes: 0
    });
    expect(result).toEqual({ ok: false, errors: ['INVALID_TIME_BOX'] });
  });

  it('when an exploration slice declares a question and a positive time box, should accept it', () => {
    // given: an exploration declaration with a question and a positive time box
    // when: validateSliceDeclaration is called
    // then: the declaration is accepted
    const result = validateSliceDeclaration({
      rid: 'rid-2',
      kind: 'exploration',
      question: 'which layout?',
      timeBoxMinutes: 30
    });
    expect(result.ok).toBe(true);
  });
});
