// tests/unit/observability/first-pass-boundary.test.ts
//
// WHY THIS FILE EXISTS. The slice-boundary hook must never fail the transition
// that triggered it. This file pins both halves of that contract: a writable
// project records the artifact, and an unwritable one returns a note instead of
// throwing. Without the second arm the "never blocks the caller" claim would be
// untested — the same silent-failure class the codegraph hook's history warns
// about.
//
// Dimensions:
//   - behavior:    the recorded / failed result shape
//   - integration: a real temp project tree and the real artifact write
//   - render:      OMITTED — the result is consumed by the caller, not printed
//   - a11y:        OMITTED — the note is rendered by the existing warning path

import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  firstPassBoundaryNotice,
  refreshFirstPassAtSliceBoundary
} from '~/src/services/observability/first-pass-boundary.js';
import { isInsidePath } from '~/src/shared/path-utils.js';
import { declareDimensions } from '../_setup/4dim-template.js';
import { check, cleanupRoots, makeRoot, seedStream } from './first-pass-fixture.js';

declareDimensions(
  'tests/unit/observability/first-pass-boundary.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the result is consumed by the caller, not printed here' },
    { dim: 'a11y', reason: 'the existing caller warning path renders the note' }
  ]
);

afterEach(cleanupRoots);

describe('Scenario: behavior — the boundary hook never throws', () => {
  it('when the project is writable, should record the artifact under the runtime tree', () => {
    // given: a temp project holding one passing slice-transition stream
    // when:  the slice-boundary hook runs
    // then:  it reports recorded, the verdict, and a runtime artifact that exists
    const root = makeRoot();
    seedStream(root, [check('rid-boundary', 'qa-handoff', true)]);

    const result = refreshFirstPassAtSliceBoundary(root);

    expect(result.recorded).toBe(true);
    if (result.recorded) {
      expect(result.verdict).toBe('insufficient-data');
      expect(isInsidePath(result.artifactPath, join(root, '.peaks', '_runtime'))).toBe(true);
      expect(existsSync(result.artifactPath)).toBe(true);
    }
    expect(existsSync(join(root, '.peaks', 'observability', 'first-pass'))).toBe(false);
    expect(firstPassBoundaryNotice(result)).toBeNull();
  });

  it('when the artifact cannot be written, should return a note instead of throwing', () => {
    // given: a project root that is a regular FILE, so the artifact mkdir cannot succeed
    // when:  the slice-boundary hook runs
    // then:  it reports not recorded with a re-run note and never throws
    const root = join(makeRoot(), 'not-a-directory');
    writeFileSync(root, 'x', 'utf8');

    const result = refreshFirstPassAtSliceBoundary(root);

    expect(result.recorded).toBe(false);
    if (!result.recorded) {
      expect(result.note).toContain('auto first-pass projection failed');
      expect(result.note).toContain('peaks observability first-pass');
    }
    expect(firstPassBoundaryNotice(result)).toContain('auto first-pass projection failed');
  });
});
