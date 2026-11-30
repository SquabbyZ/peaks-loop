// tests/unit/services/control/slice-declaration.test.ts
//
// Unit tests for the slice-declaration validator: a pure boundary check that
// turns an unknown declaration (execution or exploration) into either a typed
// SliceDeclaration or the full list of DeclarationError codes. The module has
// no fs, clock, env or network boundary and prints nothing, so only the
// behavior dimension applies.
//
// Dimensions covered:
//   - behavior: every accepted declaration keeps its trimmed field values and
//     every malformed declaration yields its documented error code(s)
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
    // then: the declaration is accepted with its fields intact
    const result = validateSliceDeclaration({
      rid: 'rid-1',
      kind: 'execution',
      discoveryPoint: 'gate:verify-pipeline'
    });
    expect(result).toEqual({
      ok: true,
      value: { rid: 'rid-1', kind: 'execution', discoveryPoint: 'gate:verify-pipeline' }
    });
  });

  it('when an execution slice carries surrounding whitespace, should return the trimmed values', () => {
    // given: an execution declaration whose rid and discovery point are padded
    // when: validateSliceDeclaration is called
    // then: the accepted value carries the trimmed strings
    const result = validateSliceDeclaration({
      rid: '  rid-9  ',
      kind: 'execution',
      discoveryPoint: '  gate:verify-pipeline  '
    });
    expect(result).toEqual({
      ok: true,
      value: { rid: 'rid-9', kind: 'execution', discoveryPoint: 'gate:verify-pipeline' }
    });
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

  it('when the discovery point is not a string, should report EMPTY_DISCOVERY_POINT', () => {
    // given: an execution declaration whose discovery point is a number
    // when: validateSliceDeclaration is called
    // then: it reports EMPTY_DISCOVERY_POINT because no text was declared
    const result = validateSliceDeclaration({
      rid: 'rid-1',
      kind: 'execution',
      discoveryPoint: 42
    });
    expect(result).toEqual({ ok: false, errors: ['EMPTY_DISCOVERY_POINT'] });
  });

  it('when an execution slice omits both the rid and the discovery point, should collect both errors', () => {
    // given: an execution declaration carrying only its kind
    // when: validateSliceDeclaration is called
    // then: the errors name the rid first and the discovery point second
    const result = validateSliceDeclaration({ kind: 'execution' });
    expect(result).toEqual({ ok: false, errors: ['MISSING_RID', 'MISSING_DISCOVERY_POINT'] });
  });

  it('when an execution slice blanks both the rid and the discovery point, should collect both empty errors', () => {
    // given: an execution declaration whose rid and discovery point are blank
    // when: validateSliceDeclaration is called
    // then: the errors name both blank fields
    const result = validateSliceDeclaration({ rid: ' ', kind: 'execution', discoveryPoint: '' });
    expect(result).toEqual({ ok: false, errors: ['MISSING_RID', 'EMPTY_DISCOVERY_POINT'] });
  });

  it('when the declaration is null, should report a missing rid and kind', () => {
    // given: null instead of a declaration record
    // when: validateSliceDeclaration is called
    // then: it reports MISSING_RID then MISSING_KIND
    const result = validateSliceDeclaration(null);
    expect(result).toEqual({ ok: false, errors: ['MISSING_RID', 'MISSING_KIND'] });
  });

  it('when the declaration is an array, should report a missing rid and kind', () => {
    // given: an array instead of a declaration record
    // when: validateSliceDeclaration is called
    // then: it reports MISSING_RID then MISSING_KIND
    const result = validateSliceDeclaration([]);
    expect(result).toEqual({ ok: false, errors: ['MISSING_RID', 'MISSING_KIND'] });
  });

  it('when the declaration is a string, should report a missing rid and kind', () => {
    // given: a string instead of a declaration record
    // when: validateSliceDeclaration is called
    // then: it reports MISSING_RID then MISSING_KIND
    const result = validateSliceDeclaration('rid-1');
    expect(result).toEqual({ ok: false, errors: ['MISSING_RID', 'MISSING_KIND'] });
  });

  it('when the declaration is a number, should report a missing rid and kind', () => {
    // given: a number instead of a declaration record
    // when: validateSliceDeclaration is called
    // then: it reports MISSING_RID then MISSING_KIND
    const result = validateSliceDeclaration(7);
    expect(result).toEqual({ ok: false, errors: ['MISSING_RID', 'MISSING_KIND'] });
  });

  it('when the declaration is a boolean, should report a missing rid and kind', () => {
    // given: a boolean instead of a declaration record
    // when: validateSliceDeclaration is called
    // then: it reports MISSING_RID then MISSING_KIND
    const result = validateSliceDeclaration(false);
    expect(result).toEqual({ ok: false, errors: ['MISSING_RID', 'MISSING_KIND'] });
  });

  it('when an array carries record-like properties, should still report a missing rid and kind', () => {
    // given: an array decorated with rid, kind and discoveryPoint properties
    // when: validateSliceDeclaration is called
    // then: the array is not a declaration record and both errors are reported
    const decorated = Object.assign([], {
      rid: 'rid-9',
      kind: 'execution',
      discoveryPoint: 'gate:verify-pipeline'
    });
    const result = validateSliceDeclaration(decorated);
    expect(result).toEqual({ ok: false, errors: ['MISSING_RID', 'MISSING_KIND'] });
  });

  it('when a function carries record-like properties, should still report a missing rid and kind', () => {
    // given: a function decorated with rid, kind and discoveryPoint properties
    // when: validateSliceDeclaration is called
    // then: only plain objects are declaration records, so both errors are reported
    const decorated = Object.assign(() => undefined, {
      rid: 'rid-9',
      kind: 'execution',
      discoveryPoint: 'gate:verify-pipeline'
    });
    const result = validateSliceDeclaration(decorated);
    expect(result).toEqual({ ok: false, errors: ['MISSING_RID', 'MISSING_KIND'] });
  });

  it('when an empty record is declared, should report a missing rid and kind', () => {
    // given: an empty object with no declaration fields
    // when: validateSliceDeclaration is called
    // then: it reports MISSING_RID then MISSING_KIND
    const result = validateSliceDeclaration({});
    expect(result).toEqual({ ok: false, errors: ['MISSING_RID', 'MISSING_KIND'] });
  });

  it('when only a rid is declared, should report MISSING_KIND', () => {
    // given: a record with a rid but no kind
    // when: validateSliceDeclaration is called
    // then: it reports MISSING_KIND alone
    const result = validateSliceDeclaration({ rid: 'rid-1' });
    expect(result).toEqual({ ok: false, errors: ['MISSING_KIND'] });
  });

  it('when the kind is not a known slice kind, should report MISSING_KIND', () => {
    // given: a record whose kind is an unrelated word
    // when: validateSliceDeclaration is called
    // then: it reports MISSING_KIND alone
    const result = validateSliceDeclaration({ rid: 'rid-1', kind: 'review' });
    expect(result).toEqual({ ok: false, errors: ['MISSING_KIND'] });
  });

  it('when the rid is not a string, should report EMPTY_RID', () => {
    // given: an execution declaration whose rid is a number
    // when: validateSliceDeclaration is called
    // then: it reports MISSING_RID because no text was declared
    const result = validateSliceDeclaration({
      rid: 42,
      kind: 'execution',
      discoveryPoint: 'gate:verify-pipeline'
    });
    expect(result).toEqual({ ok: false, errors: ['MISSING_RID'] });
  });

  it('when the rid is whitespace only, should report MISSING_RID', () => {
    // given: an execution declaration whose rid is blank after trim
    // when: validateSliceDeclaration is called
    // then: it reports MISSING_RID because no text was declared
    const result = validateSliceDeclaration({
      rid: '   ',
      kind: 'execution',
      discoveryPoint: 'gate:verify-pipeline'
    });
    expect(result).toEqual({ ok: false, errors: ['MISSING_RID'] });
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

  it('when the question is whitespace only, should report EMPTY_QUESTION', () => {
    // given: an exploration declaration whose question is blank after trim
    // when: validateSliceDeclaration is called
    // then: it reports EMPTY_QUESTION, not MISSING_QUESTION
    const result = validateSliceDeclaration({
      rid: 'rid-2',
      kind: 'exploration',
      question: '   ',
      timeBoxMinutes: 30
    });
    expect(result).toEqual({ ok: false, errors: ['EMPTY_QUESTION'] });
  });

  it('when the question is not a string, should report EMPTY_QUESTION', () => {
    // given: an exploration declaration whose question is a number
    // when: validateSliceDeclaration is called
    // then: it reports EMPTY_QUESTION because no text was declared
    const result = validateSliceDeclaration({
      rid: 'rid-2',
      kind: 'exploration',
      question: 7,
      timeBoxMinutes: 30
    });
    expect(result).toEqual({ ok: false, errors: ['EMPTY_QUESTION'] });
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

  it('when the time box is a numeric string, should report INVALID_TIME_BOX', () => {
    // given: an exploration declaration whose time box is the string "30"
    // when: validateSliceDeclaration is called
    // then: only a number counts as a time box
    const result = validateSliceDeclaration({
      rid: 'rid-2',
      kind: 'exploration',
      question: 'which layout?',
      timeBoxMinutes: '30'
    });
    expect(result).toEqual({ ok: false, errors: ['INVALID_TIME_BOX'] });
  });

  it('when the time box is fractional, should report INVALID_TIME_BOX', () => {
    // given: an exploration declaration whose time box is 1.5 minutes
    // when: validateSliceDeclaration is called
    // then: only an integer counts as a time box
    const result = validateSliceDeclaration({
      rid: 'rid-2',
      kind: 'exploration',
      question: 'which layout?',
      timeBoxMinutes: 1.5
    });
    expect(result).toEqual({ ok: false, errors: ['INVALID_TIME_BOX'] });
  });

  it('when the time box is negative, should report INVALID_TIME_BOX', () => {
    // given: an exploration declaration whose time box is minus five minutes
    // when: validateSliceDeclaration is called
    // then: only a positive integer counts as a time box
    const result = validateSliceDeclaration({
      rid: 'rid-2',
      kind: 'exploration',
      question: 'which layout?',
      timeBoxMinutes: -5
    });
    expect(result).toEqual({ ok: false, errors: ['INVALID_TIME_BOX'] });
  });

  it('when the time box is NaN, should report INVALID_TIME_BOX', () => {
    // given: an exploration declaration whose time box is NaN
    // when: validateSliceDeclaration is called
    // then: NaN is not an integer
    const result = validateSliceDeclaration({
      rid: 'rid-2',
      kind: 'exploration',
      question: 'which layout?',
      timeBoxMinutes: Number.NaN
    });
    expect(result).toEqual({ ok: false, errors: ['INVALID_TIME_BOX'] });
  });

  it('when the time box is Infinity, should report INVALID_TIME_BOX', () => {
    // given: an exploration declaration whose time box is Infinity
    // when: validateSliceDeclaration is called
    // then: Infinity is not a finite integer
    const result = validateSliceDeclaration({
      rid: 'rid-2',
      kind: 'exploration',
      question: 'which layout?',
      timeBoxMinutes: Number.POSITIVE_INFINITY
    });
    expect(result).toEqual({ ok: false, errors: ['INVALID_TIME_BOX'] });
  });

  it('when an exploration slice declares none of its fields, should collect all three errors', () => {
    // given: an exploration declaration carrying only its kind
    // when: validateSliceDeclaration is called
    // then: the errors name the rid, the question and the time box in order
    const result = validateSliceDeclaration({ kind: 'exploration' });
    expect(result).toEqual({
      ok: false,
      errors: ['MISSING_RID', 'MISSING_QUESTION', 'INVALID_TIME_BOX']
    });
  });

  it('when an exploration slice declares a question and a positive time box, should accept it', () => {
    // given: an exploration declaration with a padded question and a positive time box
    // when: validateSliceDeclaration is called
    // then: the declaration is accepted with the trimmed question and the time box
    const result = validateSliceDeclaration({
      rid: ' rid-2 ',
      kind: 'exploration',
      question: '  which layout?  ',
      timeBoxMinutes: 1
    });
    expect(result).toEqual({
      ok: true,
      value: { rid: 'rid-2', kind: 'exploration', question: 'which layout?', timeBoxMinutes: 1 }
    });
  });
});
