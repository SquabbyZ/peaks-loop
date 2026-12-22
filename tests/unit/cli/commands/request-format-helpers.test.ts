// tests/unit/cli/commands/request-format-helpers.test.ts
// Format defaults, per-artifact overrides, artifact-name inference and the
// Commander value parsers extracted from `request-commands.ts`.
// Dimensions covered: behavior, render, a11y.
// Omitted: integration — these are pure helpers with no fs/subprocess/network.

import { InvalidArgumentError } from 'commander';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  applyPerArtifactFormat,
  inferArtifactName,
  parseRequestType,
  parseRole,
  parseStateForRole,
  resolveDefaultFormat,
  VALID_ROLES
} from '../../../../src/cli/commands/request-format-helpers.js';
import { allowedStatesForRole } from '../../../../src/services/artifacts/request-artifact-service.js';
import { formatMdCompact } from '../../../../src/shared/format-md-compact.js';

declareDimensions(
  'tests/unit/cli/commands/request-format-helpers.test.ts',
  ['behavior', 'render', 'a11y'],
  [{ dim: 'integration', reason: 'pure formatting/parsing helpers; no I/O boundary' }]
);

describe('(behavior) format resolution and overrides', () => {
  it('when a known artifact name is resolved, should return its default format', () => {
    // given: the artifact default table
    // when: prd and code-review defaults are resolved
    // then: prd is pretty and code-review is compact
    expect(resolveDefaultFormat('prd')).toBe('pretty');
    expect(resolveDefaultFormat('tech-doc')).toBe('pretty');
    expect(resolveDefaultFormat('code-review')).toBe('compact');
  });

  it('when an unknown artifact name is resolved, should fall back to compact', () => {
    // given: an artifact name absent from the default table
    // when: its default format is resolved
    // then: compact is returned
    expect(resolveDefaultFormat('unlisted-artifact')).toBe('compact');
  });

  it('when the override is null, should return the envelope unchanged', () => {
    // given: an envelope with a body and a null override
    // when: applyPerArtifactFormat runs
    // then: the exact same envelope reference is returned
    const envelope = { body: 'a\n\n\n\nb' };
    expect(applyPerArtifactFormat(envelope, null)).toBe(envelope);
  });

  it('when the envelope is not an object or is null, should return it unchanged', () => {
    // given: null and primitive envelopes with a compact override
    // when: applyPerArtifactFormat runs on each
    // then: each value is returned untouched
    expect(applyPerArtifactFormat(null, 'compact')).toBeNull();
    expect(applyPerArtifactFormat('plain text', 'compact')).toBe('plain text');
    expect(applyPerArtifactFormat(42, 'pretty')).toBe(42);
  });

  it('when the envelope object has no string body, should return it unchanged', () => {
    // given: an object envelope whose body is absent and one whose body is numeric
    // when: applyPerArtifactFormat runs with a compact override
    // then: neither object is modified
    const absent = { id: 'a' };
    const numeric = { id: 'b', body: 7 };
    expect(applyPerArtifactFormat(absent, 'compact')).toBe(absent);
    expect(applyPerArtifactFormat(numeric, 'compact')).toBe(numeric);
  });

  it('when a compact override is applied to a string body, should compact the body and tag the format', () => {
    // given: an envelope with padded markdown body
    // when: applyPerArtifactFormat runs with compact
    // then: the body matches formatMdCompact and format is compact
    const body = '# Title\n\n\n\n\nBody text   \n';
    const result = applyPerArtifactFormat({ id: 'x', body }, 'compact') as Record<string, unknown>;
    expect(result['body']).toBe(formatMdCompact(body));
    expect(result['format']).toBe('compact');
    expect(result['id']).toBe('x');
  });

  it('when a pretty override is applied to a string body, should keep the body unchanged and tag the format', () => {
    // given: an envelope with padded markdown body
    // when: applyPerArtifactFormat runs with pretty
    // then: the original body is preserved and format is pretty
    const body = '# Title\n\n\n\n\nBody text   \n';
    const result = applyPerArtifactFormat({ id: 'x', body }, 'pretty') as Record<string, unknown>;
    expect(result['body']).toBe(body);
    expect(result['format']).toBe('pretty');
  });
});

describe('(render) artifact name inference', () => {
  it('when the envelope is not an object or has no path, should fall back to the role', () => {
    // given: null, a string and path-less or non-string-path envelopes
    // when: inferArtifactName runs with role rd
    // then: each case returns rd
    expect(inferArtifactName(null, 'rd')).toBe('rd');
    expect(inferArtifactName('not-an-object', 'rd')).toBe('rd');
    expect(inferArtifactName({ id: 'a' }, 'rd')).toBe('rd');
    expect(inferArtifactName({ path: 12 }, 'rd')).toBe('rd');
  });

  it('when the path stem is an exact artifact key, should return the stem', () => {
    // given: POSIX and Windows request artifact paths
    // when: inferArtifactName runs on each
    // then: the matching artifact key is returned
    expect(
      inferArtifactName({ path: '.peaks/_runtime/sid/rd/requests/code-review.md' }, 'rd')
    ).toBe('code-review');
    expect(
      inferArtifactName({ path: '.peaks\\_runtime\\sid\\rd\\requests\\tech-doc.md' }, 'rd')
    ).toBe('tech-doc');
  });

  it('when the path stem carries a numeric suffix, should strip the suffix to match a key', () => {
    // given: a code-review-002.md path
    // when: inferArtifactName runs
    // then: the code-review key is returned
    expect(
      inferArtifactName({ path: '.peaks/_runtime/sid/rd/requests/code-review-002.md' }, 'rd')
    ).toBe('code-review');
  });

  it('when the path stem starts with a known key, should match by prefix', () => {
    // given: a bug-analysis-detail.md path that is neither exact nor numeric-suffixed
    // when: inferArtifactName runs
    // then: the bug-analysis key is returned
    expect(
      inferArtifactName({ path: '.peaks/_runtime/sid/rd/requests/bug-analysis-detail.md' }, 'rd')
    ).toBe('bug-analysis');
  });

  it('when the path has no matching stem, should fall back to the role', () => {
    // given: unknown, numeric-suffixed unknown, empty and directory-only paths
    // when: inferArtifactName runs on each
    // then: the supplied role is returned every time
    expect(inferArtifactName({ path: '.peaks/_runtime/sid/rd/requests/notes.md' }, 'rd')).toBe(
      'rd'
    );
    expect(inferArtifactName({ path: '.peaks/_runtime/sid/rd/requests/notes-002.md' }, 'rd')).toBe(
      'rd'
    );
    expect(inferArtifactName({ path: '.peaks/_runtime/sid/rd/requests/' }, 'rd')).toBe('rd');
    expect(inferArtifactName({ path: '' }, 'rd')).toBe('rd');
  });
});

describe('(a11y) value parsers and their error messages', () => {
  it('when valid roles are parsed, should accept every member of the role list', () => {
    // given: the canonical role list
    // when: each role value is parsed
    // then: parseRole returns the same value
    for (const role of VALID_ROLES) {
      expect(parseRole(role)).toBe(role);
    }
  });

  it('when an invalid role is parsed, should throw an InvalidArgumentError listing the roles', () => {
    // given: an unknown role value
    // when: parseRole runs
    // then: an InvalidArgumentError names the allowed roles
    expect(() => parseRole('wizard')).toThrow(InvalidArgumentError);
    expect(() => parseRole('wizard')).toThrow(/must be one of prd, ui, rd, qa, sc, design/);
  });

  it('when a valid state for a role is parsed, should accept every allowed state', () => {
    // given: every role and its allowed states
    // when: each allowed state is parsed for that role
    // then: parseStateForRole returns the state
    for (const role of VALID_ROLES) {
      for (const state of allowedStatesForRole(role)) {
        expect(parseStateForRole(role, state)).toBe(state);
      }
    }
  });

  it('when a state is not allowed for the role, should throw naming the role', () => {
    // given: a qa role and an rd-only state
    // when: parseStateForRole runs
    // then: an InvalidArgumentError mentions qa and the allowed states
    expect(() => parseStateForRole('qa', 'spec-locked')).toThrow(InvalidArgumentError);
    expect(() => parseStateForRole('qa', 'spec-locked')).toThrow(
      /must be one of draft, running, verdict-issued, blocked for role qa/
    );
  });

  it('when valid request types are parsed, should return each type', () => {
    // given: the six valid request types
    // when: each is parsed
    // then: parseRequestType returns the same type
    for (const type of ['feature', 'bugfix', 'refactor', 'docs', 'config', 'chore']) {
      expect(parseRequestType(type)).toBe(type);
    }
  });

  it('when an invalid request type is parsed, should throw listing the valid types', () => {
    // given: an unknown request type
    // when: parseRequestType runs
    // then: an InvalidArgumentError lists the valid request types
    expect(() => parseRequestType('epic')).toThrow(InvalidArgumentError);
    expect(() => parseRequestType('epic')).toThrow(
      /must be one of feature, bugfix, refactor, docs, config, chore/
    );
  });
});
