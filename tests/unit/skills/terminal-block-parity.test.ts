// tests/unit/skills/terminal-block-parity.test.ts
//
// WHAT THIS FILE PINS. Every top-level skill (`skills/*/`, excluding the
// `skills/bee/**` role pack) carries the SAME terminal-discovery block,
// byte-for-byte, exactly once, immediately after the Concurrency block with one
// blank line on each side. The bee role pack does not carry it.
//
// WHY A TEST. Thirty hand-maintained copies drift. The block tells an agent how
// to see the other Claude terminals in the project and reserve a shared
// resource; a copy that falls behind is how the rule quietly stops applying to
// whichever skill fell behind. No generator keeps the copies equal; this file is
// the ratchet, and its control arms prove the matcher can fail.

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const SKILLS_ROOT = join(REPO_ROOT, 'skills');

const HEADING =
  '## Terminal discovery — when more than one Claude terminal works in the same project';
const CONCURRENCY_END =
  '- **Writes fan out only over disjoint files.** Parallel units are read-only unless the task says otherwise.';

const CANONICAL = [
  HEADING,
  '',
  "- **Who else is here.** `peaks terminal list --project <repo> [--all] [--json]` combines caller bindings, session metadata, active presence leases and current claims; it marks `current` and shows each terminal's caller id, session, active skill, last activity and held claims. Inactive sessions stay hidden unless `--all` is passed. The command is read-only and safe to run before any action.",
  '- **Reserve a shared resource.** Before touching something two terminals could fight over (a port, a dev server, a worktree, a fixture DB, a request id), claim a key with `peaks terminal claim <key> --project <repo> [--ttl <seconds>] [--take-over] [--json]`. The same holder renews idempotently (keeps `claimedAt`, refreshes `renewedAt`); a live different holder is refused with `TERMINAL_CLAIM_CONFLICT` (exit 1); an expired claim is taken over by the next claim, and `--take-over` takes a live claim and records `takenOverFrom`. TTL defaults to 1800 seconds (maximum 604800).',
  '- **Free the claim when done.** This takes no gate and no prompt: the holder frees it with `peaks terminal release <key> --project <repo> [--json]`; any other terminal gets `TERMINAL_CLAIM_NOT_HELD`, and an unknown key returns `TERMINAL_CLAIM_NOT_FOUND`. A claim key is 1-80 letters, digits, `.`, `_` or `-`, starting with a letter or digit.',
  "- **Ownership.** Claims belong to the caller id when present, falling back to the session id only for a claim with no caller, so two terminals sharing a session id still see each other's claims as held by someone else.",
  "- **The person never types these.** The LLM runs `peaks terminal ...` on the person's behalf and reports the outcome; the person only speaks or picks a choice. These commands are coordination, not a gate."
].join('\n');

const CANONICAL_LINES = CANONICAL.split('\n');

declareDimensions('tests/unit/skills/terminal-block-parity.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

type Defect = 'missing-block' | 'duplicate-block' | 'altered-block' | 'not-after-concurrency';

interface BlockCheck {
  readonly ok: boolean;
  readonly defects: readonly Defect[];
}

function matchesAt(lines: readonly string[], start: number): boolean {
  return CANONICAL_LINES.every((line, offset) => lines[start + offset] === line);
}

function countCanonical(lines: readonly string[]): number {
  let count = 0;
  for (let start = 0; start + CANONICAL_LINES.length <= lines.length; start += 1) {
    if (matchesAt(lines, start)) count += 1;
  }
  return count;
}

function firstCanonicalStart(lines: readonly string[]): number {
  for (let start = 0; start + CANONICAL_LINES.length <= lines.length; start += 1) {
    if (matchesAt(lines, start)) return start;
  }
  return -1;
}

function checkTerminalBlock(source: string): BlockCheck {
  const lines = source.split('\n');
  const occurrences = countCanonical(lines);
  if (occurrences === 0) {
    const hasHeading = lines.some((line) => line === HEADING);
    return { ok: false, defects: [hasHeading ? 'altered-block' : 'missing-block'] };
  }
  if (occurrences > 1) return { ok: false, defects: ['duplicate-block'] };
  const start = firstCanonicalStart(lines);
  const concurrencyEnd = lines.indexOf(CONCURRENCY_END);
  // concurrency end, then exactly one blank line, then the terminal heading.
  if (concurrencyEnd === -1 || start !== concurrencyEnd + 2) {
    return { ok: false, defects: ['not-after-concurrency'] };
  }
  const after = start + CANONICAL_LINES.length;
  if (!(lines[after] === '' && lines[after + 1] !== undefined && lines[after + 1] !== '')) {
    return { ok: false, defects: ['not-after-concurrency'] };
  }
  return { ok: true, defects: [] };
}

const DEFECT_TEXT: Record<Defect, string> = {
  'missing-block': 'the terminal-discovery block is absent',
  'duplicate-block': 'the terminal-discovery block appears more than once',
  'altered-block': 'the terminal-discovery block differs from the canonical copy',
  'not-after-concurrency':
    'the terminal-discovery block is not immediately after the concurrency block with one blank line each side'
};

function renderDiagnostic(file: string, check: BlockCheck): string {
  return `${file}: ${check.defects.map((defect) => DEFECT_TEXT[defect]).join('; ')}`;
}

function topLevelSkillFiles(): string[] {
  return readdirSync(SKILLS_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== 'bee')
    .map((entry) => join(SKILLS_ROOT, entry.name, 'SKILL.md'))
    .sort();
}

function beeSkillFiles(): string[] {
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === 'SKILL.md') found.push(full);
    }
  };
  walk(join(SKILLS_ROOT, 'bee'));
  return found.sort();
}

function synthetic(block: string | null, placement: 'after' | 'before' = 'after'): string {
  const head = ['# Synthetic Skill', '', CONCURRENCY_END];
  if (block === null) return [...head, '', '## Next section', ''].join('\n');
  if (placement === 'after') return [...head, '', block, '', '## Next section', ''].join('\n');
  return ['# Synthetic Skill', '', block, '', CONCURRENCY_END, '', '## Next section', ''].join(
    '\n'
  );
}

const CONFORMING = synthetic(CANONICAL);
const REMOVED = synthetic(null);
const DUPLICATED = CONFORMING.replace(CANONICAL, `${CANONICAL}\n\n${CANONICAL}`);
const ALTERED = CONFORMING.replace('Inactive sessions stay hidden', 'Old sessions are hidden');
const MISPLACED = synthetic(CANONICAL, 'before');

describe('Scenario: behavior — the matcher accepts the canonical block and rejects drift', () => {
  it('when a synthetic skill places the canonical block after concurrency, should accept it', () => {
    // given: a synthetic skill with the canonical block in place
    // when: the matcher checks it
    // then: it reports no defects
    expect(checkTerminalBlock(CONFORMING)).toEqual({ ok: true, defects: [] });
  });

  it('when the block is removed, should reject it as missing', () => {
    // given: a synthetic skill without the terminal block
    // when: the matcher checks it
    // then: it names the missing block
    expect(checkTerminalBlock(REMOVED)).toEqual({ ok: false, defects: ['missing-block'] });
  });

  it('when the block is duplicated, should reject it', () => {
    // given: a synthetic skill carrying the block twice
    // when: the matcher checks it
    // then: it names the duplicate
    expect(checkTerminalBlock(DUPLICATED)).toEqual({ ok: false, defects: ['duplicate-block'] });
  });

  it('when the block text is altered, should reject it as drifted', () => {
    // given: a synthetic skill whose heading survives but whose body changed
    // when: the matcher checks it
    // then: it names the drift instead of treating the block as absent
    expect(checkTerminalBlock(ALTERED)).toEqual({ ok: false, defects: ['altered-block'] });
  });

  it('when the block sits before concurrency, should reject the placement', () => {
    // given: a synthetic skill whose block precedes the concurrency block
    // when: the matcher checks it
    // then: it names the placement defect
    expect(checkTerminalBlock(MISPLACED)).toEqual({
      ok: false,
      defects: ['not-after-concurrency']
    });
  });
});

describe('Scenario: integration — every non-bee skill carries the block and bee skills do not', () => {
  const files = topLevelSkillFiles();

  it('when the skills tree is enumerated, should list every top-level skill and no bee role', () => {
    // given: the skills root
    // when: top-level directories are enumerated
    // then: the set covers the non-bee skills and excludes the bee pack
    expect(files.length).toBeGreaterThanOrEqual(30);
    expect(files.some((file) => file.startsWith(join(SKILLS_ROOT, 'bee')))).toBe(false);
  });

  it('when each non-bee skill is checked, should contain the canonical block exactly once', () => {
    // given: every non-bee skill document
    // when: the canonical block is counted in each
    // then: each document carries exactly one copy
    const counts = files.map((file) => ({
      file,
      count: readFileSync(file, 'utf8').split(CANONICAL).length - 1
    }));
    expect(counts.filter((entry) => entry.count !== 1)).toEqual([]);
  });

  it('when every top-level skill is checked for placement, should report no defect', () => {
    // given: every non-bee skill document
    // when: the matcher runs over each source
    // then: no document reports a defect and the diagnostic would name an offender
    const failures = files
      .map((file) => ({ file, check: checkTerminalBlock(readFileSync(file, 'utf8')) }))
      .filter((entry) => !entry.check.ok)
      .map((entry) => renderDiagnostic(entry.file, entry.check));
    expect(failures).toEqual([]);
  });

  it('when the bee role pack is scanned, should carry no terminal-discovery block', () => {
    // given: every bee role SKILL.md
    // when: each source is searched for the canonical block
    // then: none carries it, because the block is for non-bee skills only
    const carrying = beeSkillFiles().filter((file) =>
      readFileSync(file, 'utf8').includes(CANONICAL)
    );
    expect(carrying).toEqual([]);
  });

  it('when the shared command surface is read, should name terminal list and claim and release', () => {
    // given: the canonical block
    // when: its command examples are checked
    // then: it names the three verbs and the person-never-types rule
    expect(CANONICAL).toContain('peaks terminal list');
    expect(CANONICAL).toContain('peaks terminal claim');
    expect(CANONICAL).toContain('peaks terminal release');
    expect(CANONICAL).toContain('The person never types these');
  });
});

describe('Scenario: render — the matcher returns a stable verdict shape', () => {
  it('when a rejected source is checked, should return a boolean verdict and defect codes', () => {
    // given: the duplicated-block fixture
    // when: the matcher checks it
    // then: the verdict is a boolean and the defects are a readable array of codes
    const result = checkTerminalBlock(DUPLICATED);
    expect(typeof result.ok).toBe('boolean');
    expect(Array.isArray(result.defects)).toBe(true);
    expect(result.defects).toEqual(['duplicate-block']);
  });
});

describe('Scenario: a11y — a rejected skill names its defect in readable prose', () => {
  it('when an altered block is reported, should name the file and say the text drifted', () => {
    // given: an altered-block verdict for a named skill
    // when: the diagnostic is rendered
    // then: it names the file and states the drift in words
    const message = renderDiagnostic('skills/peaks-example/SKILL.md', checkTerminalBlock(ALTERED));
    expect(message).toContain('skills/peaks-example/SKILL.md');
    expect(message).toContain('differs from the canonical copy');
  });

  it('when a missing block is reported, should explain the absence rather than print nothing', () => {
    // given: a missing-block verdict for a named skill
    // when: the diagnostic is rendered
    // then: it states the absence and is never empty
    const message = renderDiagnostic('skills/peaks-example/SKILL.md', checkTerminalBlock(REMOVED));
    expect(message).toContain('the terminal-discovery block is absent');
    expect(message.length).toBeGreaterThan(0);
  });
});
