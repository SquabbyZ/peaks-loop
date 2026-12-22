// tests/unit/services/workspace/migrate-change-id-branches.test.ts
//
// Branch coverage for the 4-tier change-id heuristic: filename edge cases,
// every H1 family and separator, both frontmatter forms (rid and linked),
// fallback extraction, and the fallback reader's error-skipping path when a
// listed request file cannot be read.
//
// Dimensions covered:
//   - behavior:    tier ordering and extraction for accepted/rejected shapes
//   - integration: deriveFallbackChangeId over a real requests directory
// Omitted:
//   - render: results are structured data, no formatted output
//   - a11y: no human-visible text or exit codes in this module

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/services/workspace/migrate-change-id-branches.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'results are plain structured objects, never formatted output' },
    { dim: 'a11y', reason: 'no human-visible text or exit codes are produced by this module' }
  ]
);

const hooks = vi.hoisted(() => ({ failFileName: '' as string }));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const readFile = (async (...args: unknown[]) => {
    const target = String(args[0]);
    if (hooks.failFileName !== '' && target.endsWith(hooks.failFileName)) {
      throw new Error('simulated read failure');
    }
    return (actual.readFile as unknown as (...a: unknown[]) => Promise<unknown>)(...args);
  }) as unknown as typeof actual.readFile;
  return { ...actual, readFile };
});

import {
  deriveFallbackChangeId,
  extractChangeId
} from '../../../../src/services/workspace/migrate-change-id.js';

let root = '';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'peaks-migrate-cid-branches-'));
  hooks.failFileName = '';
});

afterEach(() => {
  hooks.failFileName = '';
  rmSync(root, { recursive: true, force: true });
});

function writeRel(rel: string, content: string): string {
  const path = join(root, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, 'utf8');
  return path;
}

describe('Scenario: behavior — filename tier boundaries', () => {
  it('when a filename has one to three digits and a slug, should extract the slug', () => {
    // given: filenames at both digit-count boundaries
    // when: each is extracted without content or fallback
    // then: tier 1 returns the trailing slug
    const cases: ReadonlyArray<readonly [string, string]> = [
      ['1-a.md', 'a'],
      ['01-a.b_c-d.md', 'a.b_c-d'],
      ['123-Slug9.md', 'Slug9']
    ];
    for (const [fileName, expected] of cases) {
      expect(extractChangeId(fileName, null, null), fileName).toEqual({
        sessionId: expected,
        source: 'filename-regex'
      });
    }
  });

  it('when a filename has no usable numeric prefix or suffix, should not match tier 1', () => {
    // given: year prefixes, four digits, missing slugs, extra suffix, leading slash
    // when: each is extracted without other tiers
    // then: tier 1 produces nothing
    const fileNames = [
      '2026-03-01-year.md',
      '0001-four.md',
      '001-.md',
      '001-a.md.bak',
      '/001-leading.md',
      'tech-doc.md'
    ];
    for (const fileName of fileNames) {
      expect(extractChangeId(fileName, null, null), fileName).toBeNull();
    }
  });
});

describe('Scenario: behavior — H1 and frontmatter tiers', () => {
  it('when the first line matches any role heading family, should extract the change-id', () => {
    // given: each heading family with varied separators and optional RD prefix
    // when: each heading is the first line of content
    // then: tier 2 returns the trimmed identifier
    const cases: ReadonlyArray<readonly [string, string]> = [
      ['# Tech Doc: tech-a', 'tech-a'],
      ['# Tech Doc — RD tech-b', 'tech-b'],
      ['# Code Review code-a', 'code-a'],
      ['# Security Review - sec-a', 'sec-a'],
      ['# Bug Analysis – bug-a', 'bug-a'],
      ['# Handoff: handoff-a', 'handoff-a'],
      ['# Handoff — RD handoff-b', 'handoff-b'],
      ['# Test Cases: cases-a', 'cases-a'],
      ['# Test Report: report-a', 'report-a'],
      ['# Security Findings: findings-a', 'findings-a'],
      ['# PRD Request prd-a', 'prd-a'],
      ['# RD Request: rd-a', 'rd-a'],
      ['# QA Request qa-a', 'qa-a'],
      ['# UI Request: ui-a', 'ui-a'],
      ['# SC Request sc-a', 'sc-a']
    ];
    for (const [heading, expected] of cases) {
      expect(extractChangeId('notes.md', heading, null), heading).toEqual({
        sessionId: expected,
        source: 'content-h1'
      });
    }
  });

  it('when the H1 is a null-extracting heading, should fall through to the fallback', () => {
    // given: baseline and project-scan headings whose extractors intentionally return null
    // when: each is extracted with and without a fallback
    // then: content-h1 yields nothing and the later tier decides
    const headings = [
      '# Performance Baseline',
      '# Perf Baseline: slice-a',
      '# Project Scan: project-a',
      '# Project Scan'
    ];
    for (const heading of headings) {
      expect(extractChangeId('notes.md', heading, 'fb-a'), heading).toEqual({
        sessionId: 'fb-a',
        source: 'session-fallback'
      });
      expect(extractChangeId('notes.md', heading, null), heading).toBeNull();
    }
  });

  it('when content is null, should return null unless a fallback exists', () => {
    // given: no content at all
    // when: extraction runs with and without fallback
    // then: only the fallback tier can produce a result
    expect(extractChangeId('notes.md', null, null)).toBeNull();
    expect(extractChangeId('notes.md', null, 'fallback-cid')).toEqual({
      sessionId: 'fallback-cid',
      source: 'session-fallback'
    });
  });

  it('when the body carries a rid line in spacing variants, should extract it', () => {
    // given: rid metadata with no space, extra spacing, and trailing spaces
    // when: each body is extracted
    // then: the rid value is returned as content-frontmatter
    const cases: ReadonlyArray<readonly [string, string]> = [
      ['-rid: tight-rid', 'tight-rid'],
      ['-   rid:   spaced-rid   ', 'spaced-rid'],
      ['body\n- rid: middle-rid\nmore', 'middle-rid']
    ];
    for (const [content, expected] of cases) {
      expect(extractChangeId('notes.md', content, null), content).toEqual({
        sessionId: expected,
        source: 'content-frontmatter'
      });
    }
  });

  it('when the body carries a linked role line, should extract each supported role', () => {
    // given: linked lines for prd, rd, qa, sc, and ui with canonical and slash paths
    // when: each linked line is extracted
    // then: the trailing slice id is returned
    const roles = ['prd', 'rd', 'qa', 'sc', 'ui'];
    for (const role of roles) {
      const content = `- linked-${role}: .peaks/_runtime/sid/${role}/001-my-slice.md`;
      expect(extractChangeId('notes.md', content, null), role).toEqual({
        sessionId: 'my-slice',
        source: 'content-frontmatter'
      });
    }
  });

  it('when the linked line is malformed or uses an unknown role, should ignore it', () => {
    // given: unknown role, too-shallow path, and missing numeric prefix
    // when: each body is extracted without fallback
    // then: no frontmatter match is produced
    const contents = [
      '- linked-zz: .peaks/sid/rd/001-x.md',
      '- linked-rd: .peaks/rd/001-shallow.md',
      '- linked-rd: .peaks/sid/rd/not-numbered.md'
    ];
    for (const content of contents) {
      expect(extractChangeId('notes.md', content, null), content).toBeNull();
    }
  });
});

describe('Scenario: integration — fallback requests directory', () => {
  it('when the requests directory is empty, should return null', async () => {
    // given: an existing rd/requests directory with no entries
    // when: the fallback change-id is derived
    // then: no request file means no fallback
    mkdirSync(join(root, 'rd', 'requests'), { recursive: true });
    await expect(deriveFallbackChangeId(root)).resolves.toBeNull();
  });

  it('when a listed request file cannot be read, should skip it and use the next file', async () => {
    // given: a newest unreadable request and an older readable numbered request
    // when: the fallback reader walks the files newest first
    // then: the read failure is swallowed and the next request resolves the id
    writeRel('rd/requests/zzz-z-broken.md', 'unreadable');
    writeRel('rd/requests/001-real.md', 'plain body');
    hooks.failFileName = 'zzz-z-broken.md';
    const derived = await deriveFallbackChangeId(root);
    expect(derived).toBe('real');
  });

  it('when a request file is a directory or non-markdown, should ignore it', async () => {
    // given: a directory named with .md plus a text file
    // when: the fallback reader filters for markdown files
    // then: neither entry is read as a request
    mkdirSync(join(root, 'rd', 'requests', '001-dir.md'), { recursive: true });
    writeRel('rd/requests/002-notes.txt', '# Tech Doc: text-id\n');
    await expect(deriveFallbackChangeId(root)).resolves.toBeNull();
  });

  it('when several request files match, should prefer the lexicographically latest id', async () => {
    // given: two non-numbered request files whose names order old before new
    // when: the fallback reader sorts names descending
    // then: the lexicographically latest file's id wins
    writeRel('rd/requests/aaa-old.md', '# Tech Doc: old-id\n');
    writeRel('rd/requests/zzz-new.md', '# Tech Doc: new-id\n');
    await expect(deriveFallbackChangeId(root)).resolves.toBe('new-id');
  });
});
