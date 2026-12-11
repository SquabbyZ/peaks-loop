// tests/unit/standards/fast-lane-norm-single-source.test.ts
//
// Two fast lanes need the same two statements: what counts as "done" for a fast
// lane, and when a task is not a fast-lane task. Those statements live once, in
// the canonical `skills/peaks-code/references/fast-lane-norm.md`, and
// `peaks-race-code` ships a byte-identical copy at its own
// `references/fast-lane-norm.md` so a layout that exposes only the race skill
// can still read the norm.
//
// The guard has to be a TREE walk, not a check of the one file that used to
// carry the text. An earlier version of this test asserted only that
// fast-mode.md no longer restates the gate — while the norm's own prose claimed
// "if you find a second copy of either one, this test fails on it". It did not:
// any other file could restate either statement and the suite stayed green. A
// claim stronger than the code is the defect the norm exists to prevent, so the
// guard and the claim were brought back into line.
//
// THE CONTRACT IS TWO FILES, NOT ONE. The tree walk must find exactly the
// canonical norm and the race copy carrying the gate sentence and the risk-list
// heading, and the two files must be byte-equal. A missing copy, a one-byte
// divergence, or a third file that restates either statement fails here without
// anyone remembering to add it.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const NORM = 'skills/peaks-code/references/fast-lane-norm.md';
const RACE_COPY = 'skills/peaks-race-code/references/fast-lane-norm.md';
const GATE = 'test pass + tsc pass + lint pass';
// The norm's own heading for the second statement. A third file that keeps this
// heading fails here; the two shipped files are the only allowed statements.
const RISK_HEADING = 'When a task is not a fast-lane task';
const BOTH = [NORM, RACE_COPY].sort();

/** Walk with `fs`, never `execSync('find …')` — that resolves to Windows' find.exe. */
function markdown(roots: readonly string[]): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.md')) out.push(full.replace(/\\/g, '/'));
    }
  };
  for (const root of roots) walk(root);
  return out.sort();
}

// Walks `skills/` — the shipped surface an LLM actually loads. The design
// record under `docs/` keeps its own quotes of the gate, because a design doc
// has to name what it specifies; that is a documentation-drift concern, not the
// lane-drift this guard is for.
const FILES = markdown(['skills']);
const stating = (needle: string): string[] =>
  FILES.filter((file) => readFileSync(file, 'utf8').includes(needle));

describe('the fast-lane norm is single-sourced', () => {
  it('when the tree walk runs, should find files including both norm copies', () => {
    // given: the shipped markdown tree
    // when: the walk enumerates it
    // then: it is non-empty and names both files, so no assertion below is vacuous
    expect(FILES.length).toBeGreaterThan(20);
    expect(FILES).toContain(NORM);
    expect(FILES).toContain(RACE_COPY);
  });

  it('when the gate sentence is searched, should appear in exactly the norm and its race copy', () => {
    // given: the walked markdown tree
    // when: files containing the gate sentence are listed
    // then: the list is exactly the two shipped copies
    expect(stating(GATE)).toEqual(BOTH);
  });

  it('when the risk-list heading is searched, should appear in exactly the norm and its race copy', () => {
    // given: the walked markdown tree
    // when: files containing the risk-list heading are listed
    // then: the list is exactly the two shipped copies
    expect(stating(RISK_HEADING)).toEqual(BOTH);
  });

  it('when the two copies are compared, should be byte-identical', () => {
    // given: the canonical norm and the copy peaks-race-code ships
    // when: their bytes are compared
    // then: they are equal, so a stale copy cannot diverge by even one byte
    expect(readFileSync(RACE_COPY).equals(readFileSync(NORM))).toBe(true);
  });

  it('when the norm is read, should state only what this test asserts', () => {
    // given: the canonical norm
    // when: its guard paragraph is read
    // then: it names both files, the tree walk and the byte-equality check, and
    //       it does not claim a copy under another heading is caught
    const norm = readFileSync(NORM, 'utf8');
    expect(norm).toContain('every markdown file under skills/');
    expect(norm).toContain(NORM);
    expect(norm).toContain(RACE_COPY);
    expect(norm).toContain('byte-equal');
    expect(norm).not.toContain('under a different heading');
  });

  it('when the race-code skill is read, should point at its local norm and not restate the gate', () => {
    // given: the skill that consumes the norm
    // when: its references and body are read
    // then: it points at the local copy and carries no second statement of the gate
    const skill = readFileSync('skills/peaks-race-code/SKILL.md', 'utf8');
    expect(skill).toContain('references/fast-lane-norm.md');
    expect(skill).not.toContain('../peaks-code/references/fast-lane-norm.md');
    expect(skill).not.toContain(GATE);
  });

  it('when the norm is read, should say the rules are unenforced, not that the document is inert', () => {
    // given: the canonical norm
    // when: its advisory and pinning claims are read
    // then: it separates "unenforced rules" from "the document is pinned by a test"
    const norm = readFileSync(NORM, 'utf8').toLowerCase();
    expect(norm).toContain('nothing enforces the rules stated here');
    expect(norm).toContain('the document itself is pinned by a test');
  });
});
