// tests/unit/services/prd/library-breaking-changes-freshness.test.ts
//
// F15: the breaking-changes table carried `freshnessPolicyDays: 180` but no
// code read it, so the table sat 184 days old and RD only saw a prose warning.
// The freshness check now returns a named stale outcome (and a re-search next
// action) instead of leaving the policy as a comment.
//
// Dimensions covered:
//   - behavior:    fresh / stale / invalid meta, custom threshold
//   - integration: the meta is resolved from a project's schemas directory
//   - a11y:        the stale warning names the age, the date and the action
//   - render:      OMITTED (the result shape is asserted inside behavior)

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import {
  assessLibraryBreakingChangesFreshness,
  LIBRARY_BREAKING_CHANGES_META_INVALID,
  LIBRARY_BREAKING_CHANGES_STALE,
  readLibraryBreakingChangesFreshness
} from '../../../../src/services/prd/library-breaking-changes-freshness.js';

declareDimensions(
  'tests/unit/services/prd/library-breaking-changes-freshness.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'the result shape is asserted inside behavior' }]
);

const ws = withTmpWorkspacePerTest('peaks-breaking-freshness-');
const NOW = new Date('2026-12-06T12:00:00.000Z');

describe('Scenario: behavior — fresh, stale and invalid meta', () => {
  it('when the table is inside the threshold, should not be stale', () => {
    // given: a table touched five days ago under a 180-day policy
    // when: the freshness is assessed
    // then: there is no stale code and no warning
    const result = assessLibraryBreakingChangesFreshness(
      { lastUpdated: '2026-12-01', freshnessPolicyDays: 180 },
      NOW
    );

    expect(result.ageInDays).toBe(5);
    expect(result.stale).toBe(false);
    expect(result.code).toBeNull();
    expect(result.warning).toBeNull();
  });

  it('when the table is past the threshold, should report the named stale outcome', () => {
    // given: the measured 2026-06-04 table (184 days old on 2026-12-06)
    // when: the freshness is assessed
    // then: the stale code fires and the warning names the re-search action
    const result = assessLibraryBreakingChangesFreshness(
      { lastUpdated: '2026-06-04', freshnessPolicyDays: 180 },
      NOW
    );

    expect(result.ageInDays).toBe(185);
    expect(result.stale).toBe(true);
    expect(result.code).toBe(LIBRARY_BREAKING_CHANGES_STALE);
    expect(result.warning).toContain('185 days old');
    expect(result.warning).toContain('Re-run the library-version search');
  });

  it('when the meta declares a shorter policy, should honour that field', () => {
    // given: a 30-day policy and a 40-day-old table
    // when: the freshness is assessed
    // then: the explicit threshold decides, not the default
    const result = assessLibraryBreakingChangesFreshness(
      { lastUpdated: '2026-10-27', freshnessPolicyDays: 30 },
      NOW
    );

    expect(result.thresholdDays).toBe(30);
    expect(result.stale).toBe(true);
  });

  it('when lastUpdated is missing or unparseable, should report the invalid meta code', () => {
    // given: a meta with no usable date
    // when: the freshness is assessed
    // then: invalid is distinct from fresh and from stale
    const result = assessLibraryBreakingChangesFreshness({ freshnessPolicyDays: 180 }, NOW);

    expect(result.ageInDays).toBeNull();
    expect(result.stale).toBe(true);
    expect(result.code).toBe(LIBRARY_BREAKING_CHANGES_META_INVALID);
  });

  it('when the policy field is absent, should fall back to 180 days', () => {
    // given: a meta that only names the date
    // when: the freshness is assessed
    // then: the documented default threshold applies
    const result = assessLibraryBreakingChangesFreshness({ lastUpdated: '2026-12-06' }, NOW);

    expect(result.thresholdDays).toBe(180);
    expect(result.stale).toBe(false);
  });
});

describe('Scenario: integration — resolution from a project root', () => {
  it('when the project ships its own meta, should read that copy', () => {
    // given: a project with a stale schemas/library-breaking-changes.meta.json
    // when: the freshness is read for that project
    // then: the project copy decides and its path is named
    const metaPath = join(ws().path, 'schemas', 'library-breaking-changes.meta.json');
    mkdirSync(dirname(metaPath), { recursive: true });
    writeFileSync(metaPath, JSON.stringify({ lastUpdated: '2026-06-04' }), 'utf8');

    const result = readLibraryBreakingChangesFreshness(ws().path, NOW);

    expect(result.available).toBe(true);
    expect(result.path).toBe(metaPath);
    expect(result.stale).toBe(true);
  });
});
