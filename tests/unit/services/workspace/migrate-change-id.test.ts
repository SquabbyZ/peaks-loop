// tests/unit/services/workspace/migrate-change-id.test.ts
//
// Change-id extraction for `peaks workspace migrate`: the 4-tier heuristic
// (filename regex -> content H1 -> body frontmatter -> per-session fallback)
// plus `deriveFallbackChangeId`, which reads a real `<session>/rd/requests/`
// directory.
//
// Dimensions covered:
//   - behavior:    tier ordering and extraction for every recognized shape
//   - integration: deriveFallbackChangeId reads a real requests directory
// Omitted:
//   - render: no formatted output surface; return values are structured data
//   - a11y:   no human-visible text or exit codes in this module

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  deriveFallbackChangeId,
  extractChangeId
} from '../../../../src/services/workspace/migrate-change-id.js';

declareDimensions(
  'tests/unit/services/workspace/migrate-change-id.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'no formatted output; results are plain structured objects' },
    { dim: 'a11y', reason: 'no human-visible text or exit codes in this module' }
  ]
);

describe('Scenario: behavior — tier 1 filename regex', () => {
  it('when the filename has a 1-3 digit prefix, should extract the change-id from it', () => {
    // given: a numbered markdown filename with no content and no fallback
    // when: extractChangeId runs
    // then: the tier 1 filename parser wins with the trailing slug
    expect(extractChangeId('001-my-change.md', null, null)).toEqual({
      sessionId: 'my-change',
      source: 'filename-regex'
    });
    expect(extractChangeId('12-a.b_c-d.md', null, null)).toEqual({
      sessionId: 'a.b_c-d',
      source: 'filename-regex'
    });
    expect(extractChangeId('999-UpperCase.md', null, null)).toEqual({
      sessionId: 'UpperCase',
      source: 'filename-regex'
    });
  });

  it('when the filename starts with a 4-digit year, should not treat it as tier 1', () => {
    // given: a year-prefixed filename and no content or fallback
    // when: extractChangeId runs
    // then: tier 1 does not match and there is nothing else to extract
    expect(extractChangeId('2026-03-01-slice.md', null, null)).toBeNull();
  });

  it('when the file is not markdown, should not match tier 1', () => {
    // given: a numbered non-markdown filename
    // when: extractChangeId runs
    // then: the regex requires the `.md` suffix so nothing is extracted
    expect(extractChangeId('001-notes.txt', null, null)).toBeNull();
  });
});

describe('Scenario: behavior — tier 2 content H1', () => {
  it('when the first line is a known role H1, should extract the change-id from it', () => {
    // given: a table of every documented H1 heading family
    // when: extractChangeId runs against each heading
    // then: every family yields the same change-id via content-h1
    const cases: ReadonlyArray<readonly [string, string]> = [
      ['# Tech Doc: my-slice', 'my-slice'],
      ['# Tech Doc — RD my-slice', 'my-slice'],
      ['# Code Review my-slice', 'my-slice'],
      ['# Security Review: my-slice', 'my-slice'],
      ['# Bug Analysis: my-slice', 'my-slice'],
      ['# Handoff: my-slice', 'my-slice'],
      ['# Handoff — RD my-slice', 'my-slice'],
      ['# Test Cases: my-slice', 'my-slice'],
      ['# Test Report: my-slice', 'my-slice'],
      ['# Security Findings: my-slice', 'my-slice'],
      ['# PRD Request my-slice', 'my-slice'],
      ['# RD Request: my-slice', 'my-slice'],
      ['# QA Request my-slice', 'my-slice'],
      ['# UI Request: my-slice', 'my-slice'],
      ['# SC Request my-slice', 'my-slice']
    ];

    for (const [h1, expected] of cases) {
      expect(extractChangeId('notes.md', h1, null), h1).toEqual({
        sessionId: expected,
        source: 'content-h1'
      });
    }
  });

  it('when the H1 uses lowercase or CRLF line endings, should still extract it', () => {
    // given: case-insensitive heading text and a CRLF-terminated heading line
    // when: extractChangeId inspects the first line
    // then: both forms resolve to the trailing identifier
    expect(extractChangeId('notes.md', '# tech doc: lower-slice', null)).toEqual({
      sessionId: 'lower-slice',
      source: 'content-h1'
    });
    expect(extractChangeId('notes.md', '# Tech Doc: crlf-slice\r\nbody line', null)).toEqual({
      sessionId: 'crlf-slice',
      source: 'content-h1'
    });
  });

  it('when the heading appears after the first line, should not use it', () => {
    // given: content whose first line is prose and whose second line is a heading
    // when: extractChangeId inspects only the first line
    // then: the heading is ignored
    expect(extractChangeId('notes.md', 'intro prose\n# Tech Doc: later', null)).toBeNull();
  });

  it('when the first line is a known non-id heading, should fall through to later tiers', () => {
    // given: baseline and scan headings whose H1 extractor returns null
    // when: a fallback change-id is supplied
    // then: extraction continues past the matched H1 pattern to the fallback
    for (const heading of [
      '# Performance Baseline',
      '# Perf Baseline: some-slice',
      '# Project Scan: some-project',
      '# Project Scan'
    ]) {
      expect(extractChangeId('notes.md', heading, 'fallback-cid'), heading).toEqual({
        sessionId: 'fallback-cid',
        source: 'session-fallback'
      });
      expect(extractChangeId('notes.md', heading, null), heading).toBeNull();
    }
  });

  it('when content is null or unrelated, should return null with no fallback', () => {
    // given: absent content and an unrecognized heading
    // when: extractChangeId runs without a fallback
    // then: no tier produces a change-id
    expect(extractChangeId('notes.md', null, null)).toBeNull();
    expect(extractChangeId('notes.md', '# Just A Title', null)).toBeNull();
  });
});

describe('Scenario: behavior — tier 3 body frontmatter', () => {
  it('when the body carries a rid line, should extract it as content-frontmatter', () => {
    // given: markdown whose body includes a `- rid:` metadata line
    // when: extractChangeId runs
    // then: the rid value is returned via the frontmatter tier
    expect(extractChangeId('notes.md', '# Request\n\n- rid: fm-slice\n\nbody', null)).toEqual({
      sessionId: 'fm-slice',
      source: 'content-frontmatter'
    });
  });

  it('when the body carries a legacy linked line, should extract its change-id', () => {
    // given: body metadata using the two-segment legacy path and slash variant
    // when: extractChangeId runs
    // then: both linked paths resolve to their trailing change-id
    expect(
      extractChangeId(
        'notes.md',
        '- linked-rd: .peaks/2026-06-04-session-89f7cb/rd/001-linked-slice.md',
        null
      )
    ).toEqual({ sessionId: 'linked-slice', source: 'content-frontmatter' });
    expect(
      extractChangeId('notes.md', '- linked-qa: .peaks/sess/qa/002/slash-slice.md', null)
    ).toEqual({ sessionId: 'slash-slice', source: 'content-frontmatter' });
  });

  it('when the linked path uses the canonical _runtime layout, should extract its change-id', () => {
    // given: body metadata following the documented .peaks/_runtime/<sid>/<role>/ path
    // when: extractChangeId runs
    // then: the path shape documented in the module comment is recognized
    expect(
      extractChangeId(
        'notes.md',
        '- linked-rd: .peaks/_runtime/2026-06-04-session-89f7cb/rd/001-runtime-slice.md',
        null
      )
    ).toEqual({ sessionId: 'runtime-slice', source: 'content-frontmatter' });
  });

  it('when both rid and linked lines exist, should prefer rid', () => {
    // given: a body containing both a rid line and a linked line
    // when: extractChangeId runs
    // then: the rid value wins over the linked value
    const content = '- rid: rid-wins\n- linked-rd: .peaks/sess/rd/001-linked-loses.md';
    expect(extractChangeId('notes.md', content, null)).toEqual({
      sessionId: 'rid-wins',
      source: 'content-frontmatter'
    });
  });

  it('when the linked line names an unknown role, should ignore it', () => {
    // given: a linked line whose role is not one of prd/rd/qa/sc/ui
    // when: extractChangeId runs
    // then: no frontmatter match is produced
    const content = '- linked-zz: .peaks/sess/rd/001-ignored.md';
    expect(extractChangeId('notes.md', content, null)).toBeNull();
  });
});

describe('Scenario: behavior — tier precedence', () => {
  it('when a filename match exists, should prefer it over H1, frontmatter, and fallback', () => {
    // given: content covering every tier at once
    // when: extractChangeId runs with all tiers populated
    // then: the filename tier wins
    const content = '# Tech Doc: h1-loses\n- rid: fm-loses';
    expect(extractChangeId('001-filename-wins.md', content, 'fb-loses')).toEqual({
      sessionId: 'filename-wins',
      source: 'filename-regex'
    });
  });

  it('when the H1 matches, should prefer it over frontmatter and fallback', () => {
    // given: a non-matching filename with an H1, frontmatter rid, and fallback
    // when: extractChangeId runs
    // then: the H1 tier wins
    const content = '# Tech Doc: h1-wins\n- rid: fm-loses';
    expect(extractChangeId('notes.md', content, 'fb-loses')).toEqual({
      sessionId: 'h1-wins',
      source: 'content-h1'
    });
  });

  it('when only frontmatter and fallback exist, should prefer frontmatter', () => {
    // given: a non-matching filename and no H1 match but a rid line and fallback
    // when: extractChangeId runs
    // then: the frontmatter tier wins over fallback
    expect(extractChangeId('notes.md', 'body\n- rid: fm-wins', 'fb-loses')).toEqual({
      sessionId: 'fm-wins',
      source: 'content-frontmatter'
    });
  });

  it('when no per-file tier matches, should use the session fallback', () => {
    // given: plain content with no tiers matching and a non-null fallback
    // when: extractChangeId runs
    // then: the fallback change-id is returned
    expect(extractChangeId('notes.md', 'plain body', 'session-fb')).toEqual({
      sessionId: 'session-fb',
      source: 'session-fallback'
    });
  });
});

describe('Scenario: integration — deriveFallbackChangeId reads a real requests dir', () => {
  let root: string;

  const writeRel = (rel: string, content: string): void => {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'peaks-migrate-cid-'));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('when the session has no rd/requests directory, should return null', async () => {
    // given: a session directory without rd/requests
    // when: deriveFallbackChangeId runs
    // then: there is no fallback change-id
    mkdirSync(join(root, 'rd'), { recursive: true });
    await expect(deriveFallbackChangeId(root)).resolves.toBeNull();
  });

  it('when several numbered requests exist, should read the newest filename first', async () => {
    // given: two requests whose numeric prefixes order them old then new
    // when: deriveFallbackChangeId runs
    // then: the newest request (002) yields the fallback change-id
    writeRel('rd/requests/001-old.md', 'old body');
    writeRel('rd/requests/002-new.md', 'new body');
    await expect(deriveFallbackChangeId(root)).resolves.toBe('new');
  });

  it('when the newest request has no extractable id, should fall through to the next one', async () => {
    // given: a lexicographically-later unnumbered file without any id shape
    // when: deriveFallbackChangeId runs
    // then: it skips that file and picks the numbered request
    writeRel('rd/requests/zzz-notes.md', 'plain text only');
    writeRel('rd/requests/001-real.md', 'real body');
    await expect(deriveFallbackChangeId(root)).resolves.toBe('real');
  });

  it('when a year-prefixed request carries an H1, should extract the H1 change-id', async () => {
    // given: a request filename with a 4-digit year prefix and a role H1
    // when: deriveFallbackChangeId runs
    // then: tier 1 skips the year prefix and tier 2 extracts the heading id
    writeRel('rd/requests/2026-04-01-note.md', '# Tech Doc: h1-derived\n');
    await expect(deriveFallbackChangeId(root)).resolves.toBe('h1-derived');
  });

  it('when a request carries only a rid frontmatter line, should extract it', async () => {
    // given: a request whose only change-id appears in frontmatter
    // when: deriveFallbackChangeId runs
    // then: the frontmatter tier resolves the id
    writeRel('rd/requests/zzz-front.md', 'notes\n- rid: front-cid\n');
    await expect(deriveFallbackChangeId(root)).resolves.toBe('front-cid');
  });

  it('when the requests directory holds only non-markdown entries, should return null', async () => {
    // given: a requests directory with a text file and a directory named .md
    // when: deriveFallbackChangeId runs
    // then: neither entry is treated as a request file
    writeRel('rd/requests/notes.txt', 'plain');
    mkdirSync(join(root, 'rd', 'requests', 'sub.md'), { recursive: true });
    await expect(deriveFallbackChangeId(root)).resolves.toBeNull();
  });
});
