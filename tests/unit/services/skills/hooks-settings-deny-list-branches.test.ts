// tests/unit/services/skills/hooks-settings-deny-list-branches.test.ts
//
// Branch coverage for the pure peaks-managed deny-list transforms: adding and
// removing the superpowers Skill deny entries, adding and removing the
// trigger-phrase Edit deny entries, malformed permissions shapes, preservation
// of user entries and the empty-permissions removal rule.
//
// Dimensions covered: behavior, render.
// Omitted:
//   - integration: pure in-memory object transforms, no fs or process edge
//   - a11y: returns plain settings objects, no user-facing text or exit code

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { SUPERPOWERS_DENIED_SKILLS } from '../../../../src/services/skills/hooks-codegate-superpowers-deny.js';
import {
  TRIGGER_PHRASES,
  listSuperpowersDenyEntries,
  withSuperpowersSkillDenylist,
  withTriggeredDenyList,
  withoutSuperpowersSkillDenylist,
  withoutTriggeredDenyList
} from '../../../../src/services/skills/hooks-settings-deny-list.js';

declareDimensions(
  'tests/unit/services/skills/hooks-settings-deny-list-branches.test.ts',
  ['behavior', 'render'],
  [
    { dim: 'integration', reason: 'pure in-memory object transforms, no fs or process edge' },
    { dim: 'a11y', reason: 'returns plain settings objects, no user-facing text or exit code' }
  ]
);

const OUR_ENTRIES = SUPERPOWERS_DENIED_SKILLS.map((skill) => `UseSkill(${skill})`);
const TRIGGER_ENTRIES = TRIGGER_PHRASES.map((phrase) => `Edit(deny-trigger:${phrase})`);

describe('behavior — listSuperpowersDenyEntries', () => {
  it('when the list is read, should wrap every denied skill in UseSkill and match the source list', () => {
    // given: the canonical denied-skill list
    // when: listSuperpowersDenyEntries runs
    // then: every entry is the wrapped form in the same order and a fresh array
    const entries = listSuperpowersDenyEntries();
    expect(entries).toEqual(OUR_ENTRIES);
    expect(entries).toContain('UseSkill(superpowers:using-git-worktrees)');
  });
});

describe('behavior — withSuperpowersSkillDenylist', () => {
  it('when permissions is missing or not a plain object, should create a fresh permissions object with our entries', () => {
    // given: settings whose permissions value is absent, null, primitive or an array
    // when: withSuperpowersSkillDenylist runs on each
    // then: each output has a fresh permissions object holding only our entries
    const cases: Record<string, unknown>[] = [
      { theme: 'dark' },
      { permissions: null },
      { permissions: 'bad' },
      { permissions: 42 },
      { permissions: ['UseSkill(x)'] }
    ];
    for (const settings of cases) {
      const out = withSuperpowersSkillDenylist(settings);
      expect(out.permissions).toEqual({ deny: OUR_ENTRIES });
      if ('theme' in settings) expect(out.theme).toBe('dark');
    }
  });

  it('when permissions.deny is missing or not an array, should replace deny with only our entries', () => {
    // given: settings whose permissions object has no array deny field
    // when: withSuperpowersSkillDenylist runs on each
    // then: deny becomes our entries while the other permission keys survive
    for (const deny of [undefined, 'Bash(rm)', { a: 1 }]) {
      const out = withSuperpowersSkillDenylist({ permissions: { allow: ['Read'], deny } });
      expect(out.permissions).toEqual({ allow: ['Read'], deny: OUR_ENTRIES });
    }
  });

  it('when existing deny entries mix strings, non-strings, duplicates and our sentinels, should keep user entries once and append ours', () => {
    // given: a deny array with user entries, a duplicate, a number and an existing sentinel
    // when: withSuperpowersSkillDenylist runs
    // then: non-strings are dropped, duplicates collapse and our entries appear once at the end
    const settings = {
      permissions: {
        allow: ['Read'],
        deny: ['Bash(git status)', 42, 'Bash(git status)', OUR_ENTRIES[0]!, null, 'Bash(git diff)']
      }
    };
    const out = withSuperpowersSkillDenylist(settings);
    expect(out.permissions).toEqual({
      allow: ['Read'],
      deny: ['Bash(git status)', 'Bash(git diff)', ...OUR_ENTRIES]
    });
  });

  it('when an install runs in different insertion orders, should produce deterministic output and not mutate input', () => {
    // given: two settings objects with the same user deny entries in opposite orders
    // when: withSuperpowersSkillDenylist runs on both
    // then: each preserves its own order and the original arrays are untouched
    const first = { permissions: { deny: ['A', 'B'] } };
    const second = { permissions: { deny: ['B', 'A'] } };
    const outFirst = withSuperpowersSkillDenylist(first);
    const outSecond = withSuperpowersSkillDenylist(second);
    expect(outFirst.permissions).toEqual({ deny: ['A', 'B', ...OUR_ENTRIES] });
    expect(outSecond.permissions).toEqual({ deny: ['B', 'A', ...OUR_ENTRIES] });
    expect(first.permissions.deny).toEqual(['A', 'B']);
  });
});

describe('behavior — withoutSuperpowersSkillDenylist', () => {
  it('when permissions is absent, malformed or deny is not an array, should return the same settings object', () => {
    // given: settings with no usable permissions.deny array
    // when: withoutSuperpowersSkillDenylist runs on each
    // then: each call returns the original reference untouched
    const cases: Record<string, unknown>[] = [
      {},
      { permissions: null },
      { permissions: 'bad' },
      { permissions: [] },
      { permissions: { allow: ['Read'] } },
      { permissions: { deny: 'UseSkill(superpowers:using-superpowers)' } }
    ];
    for (const settings of cases) {
      expect(withoutSuperpowersSkillDenylist(settings)).toBe(settings);
    }
  });

  it('when deny mixes our entries with user entries and non-strings, should remove only ours and keep other fields', () => {
    // given: a permissions object with allow, another key and mixed deny entries
    // when: withoutSuperpowersSkillDenylist runs
    // then: our sentinels and non-strings are gone while user denial and other keys remain
    const settings = {
      permissions: {
        allow: ['Read'],
        model: 'x',
        deny: ['Bash(ls)', OUR_ENTRIES[1]!, 7, 'Bash(cat)']
      }
    };
    const out = withoutSuperpowersSkillDenylist(settings);
    expect(out).toEqual({
      permissions: { allow: ['Read'], model: 'x', deny: ['Bash(ls)', 'Bash(cat)'] }
    });
  });

  it('when deny is left empty and permissions has another field, should delete deny but keep permissions', () => {
    // given: permissions where deny only holds our sentinels beside an allow key
    // when: withoutSuperpowersSkillDenylist runs
    // then: deny disappears and permissions keeps allow
    const out = withoutSuperpowersSkillDenylist({
      permissions: { allow: ['Read'], deny: [...OUR_ENTRIES] }
    });
    expect(out).toEqual({ permissions: { allow: ['Read'] } });
  });

  it('when deny is left empty and permissions has no other fields, should drop the permissions field entirely', () => {
    // given: settings whose permissions only holds our sentinels
    // when: withoutSuperpowersSkillDenylist runs
    // then: the output has no permissions key and other top-level fields survive
    const out = withoutSuperpowersSkillDenylist({
      theme: 'dark',
      permissions: { deny: [...OUR_ENTRIES] }
    });
    expect(out).toEqual({ theme: 'dark' });
    expect('permissions' in out).toBe(false);
  });
});

describe('behavior — withTriggeredDenyList', () => {
  it('when no trigger phrase appears in allow or deny, should return the same settings object', () => {
    // given: settings without any trigger phrase, including malformed permissions shapes
    // when: withTriggeredDenyList runs on each
    // then: each call returns the original reference unchanged
    const cases: Record<string, unknown>[] = [
      {},
      { permissions: null },
      { permissions: [] },
      { permissions: { deny: ['Bash(ls)'], allow: ['Read'] } },
      { permissions: { deny: 'Bash(ls)', allow: 42 } }
    ];
    for (const settings of cases) {
      expect(withTriggeredDenyList(settings)).toBe(settings);
    }
  });

  it('when trigger phrases appear in deny and allow, should append Edit deny entries and preserve other entries', () => {
    // given: deny holding one trigger plus a non-string, and allow holding another trigger
    // when: withTriggeredDenyList runs
    // then: both triggers become Edit deny entries after the user deny entries and allow is untouched
    const settings = {
      permissions: {
        allow: ['Read', 'superpowers:brainstorming', 99],
        model: 'x',
        deny: ['Bash(ls)', 'superpowers:using-git-worktrees', 12]
      }
    };
    const out = withTriggeredDenyList(settings);
    expect(out).toEqual({
      permissions: {
        allow: ['Read', 'superpowers:brainstorming', 99],
        model: 'x',
        deny: [
          'Bash(ls)',
          'superpowers:using-git-worktrees',
          'Edit(deny-trigger:superpowers:using-git-worktrees)',
          'Edit(deny-trigger:superpowers:brainstorming)'
        ]
      }
    });
  });

  it('when deny already holds a trigger entry and allow adds another, should dedupe and keep existing trigger order', () => {
    // given: deny with an existing trigger Edit entry plus a user entry, and allow with a second trigger
    // when: withTriggeredDenyList runs
    // then: the existing trigger entry is not duplicated and the new one appends once
    const existingTrigger = 'Edit(deny-trigger:superpowers:brainstorming)';
    const out = withTriggeredDenyList({
      permissions: {
        deny: ['Bash(ls)', existingTrigger],
        allow: ['Bash(podman run --rm)']
      }
    });
    expect(out).toEqual({
      permissions: {
        deny: ['Bash(ls)', existingTrigger, 'Edit(deny-trigger:Bash(podman run)'],
        allow: ['Bash(podman run --rm)']
      }
    });
  });

  it('when permissions is an array carrying a deny trigger property, should replace it with a plain permissions object', () => {
    // given: an array-shaped permissions value that still exposes an own deny array with a trigger
    // when: withTriggeredDenyList runs
    // then: the malformed permissions is replaced by a plain object holding the trigger entries
    const permissions = Object.assign([], { deny: ['superpowers:brainstorming'] });
    const out = withTriggeredDenyList({ theme: 'dark', permissions });
    expect(out).toEqual({
      theme: 'dark',
      permissions: {
        deny: ['superpowers:brainstorming', 'Edit(deny-trigger:superpowers:brainstorming)']
      }
    });
  });
});

describe('behavior — withoutTriggeredDenyList', () => {
  it('when permissions is missing or not an object, should return settings without a permissions key', () => {
    // given: settings whose permissions value is absent, null, primitive or an array
    // when: withoutTriggeredDenyList runs on each
    // then: the output keeps unrelated keys and never retains permissions
    for (const permissions of [undefined, null, 'bad', []]) {
      const settings: Record<string, unknown> =
        permissions === undefined ? { theme: 'dark' } : { theme: 'dark', permissions };
      const out = withoutTriggeredDenyList(settings);
      expect(out).toEqual({ theme: 'dark' });
      expect('permissions' in out).toBe(false);
    }
  });

  it('when permissions has a non-array deny beside allow, should drop deny but keep allow', () => {
    // given: a permissions object with a string deny and an allow list
    // when: withoutTriggeredDenyList runs
    // then: deny is deleted and allow survives
    const out = withoutTriggeredDenyList({
      permissions: { allow: ['Read'], deny: 'not-an-array' }
    });
    expect(out).toEqual({ permissions: { allow: ['Read'] } });
  });

  it('when deny mixes trigger entries with user entries and non-strings, should keep only user strings', () => {
    // given: deny with a trigger entry, a user entry and a number
    // when: withoutTriggeredDenyList runs
    // then: the trigger and the number are removed while the user entry and other fields stay
    const out = withoutTriggeredDenyList({
      permissions: {
        allow: ['Read'],
        deny: [TRIGGER_ENTRIES[0]!, 'Bash(ls)', 5]
      }
    });
    expect(out).toEqual({ permissions: { allow: ['Read'], deny: ['Bash(ls)'] } });
  });

  it('when deny holds only trigger entries and no other permission fields, should drop the permissions key', () => {
    // given: permissions whose deny array contains every trigger entry
    // when: withoutTriggeredDenyList runs
    // then: the empty permissions object is removed from the result
    const out = withoutTriggeredDenyList({
      theme: 'dark',
      permissions: { deny: [...TRIGGER_ENTRIES] }
    });
    expect(out).toEqual({ theme: 'dark' });
    expect('permissions' in out).toBe(false);
  });

  it('when deny holds only trigger entries beside allow, should delete deny and keep allow', () => {
    // given: permissions with an allow list and a deny list of only trigger entries
    // when: withoutTriggeredDenyList runs
    // then: permissions keeps allow and has no deny key
    const out = withoutTriggeredDenyList({
      permissions: { allow: ['Read'], deny: [...TRIGGER_ENTRIES] }
    });
    expect(out).toEqual({ permissions: { allow: ['Read'] } });
    const perms = out.permissions as Record<string, unknown>;
    expect('deny' in perms).toBe(false);
  });
});
