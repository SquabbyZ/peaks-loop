// tests/unit/skills/concurrency-block-parity.test.ts
//
// WHAT THIS FILE PINS. Every top-level skill (`skills/*/`, excluding the
// `skills/bee/**` role pack) carries the SAME "## Concurrency — parallel by
// default, serial only on a dependency" block, byte-for-byte, exactly once, and
// immediately after the loop-hygiene closing marker with one blank line on each
// side.
//
// WHY A TEST. Thirty top-level skills each carry the block. The block states a
// shared operating rule, so a copy that falls behind is how the rule quietly
// stops applying to whichever skill fell behind. The canonical source is
// `config/skill-blocks/concurrency.md`, synced into every SKILL.md by
// `scripts/sync-skill-blocks.mjs`; this file stays the parity ratchet.
//
// THE CONTROL ARM. The matcher is driven over synthetic strings with the block
// removed, duplicated, altered and mis-placed, and each must be REJECTED. A
// matcher that only ever sees conforming input proves nothing; the control is
// what shows it can fail.
//
// Dimensions: behavior (matcher decisions), integration (the real tree walk),
// render (result shape), a11y (human-readable diagnostic).

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const SKILLS_ROOT = join(REPO_ROOT, 'skills');
const HYGIENE_END = '<!-- /peaks:loop-hygiene -->';

// The single source of truth. Every top-level skill must carry this text
// byte-for-byte; edit config/skill-blocks/concurrency.md, run
// `node scripts/sync-skill-blocks.mjs --write`, and mirror it here.
const CANONICAL = [
  '## Concurrency — parallel by default, serial only on a dependency',
  '',
  '- **Independent reads run together — in parallel tools, not serial Bash.** Every serial tool call pays its own full model/tool round-trip (measured ~9–10 s per call here while the command itself ran in under 1 s), so issue independent probes as parallel `Read` / `Grep` / `Glob` tool calls (or parallel read-only readers), never one `Bash` tool call per independent probe. Prefer the dedicated `Grep` / `Glob` tools over shell `grep` for code search; combine patterns over the same tree into one search and let it respect `.gitignore` (skipping `node_modules`, `.umi`, `dist`).',
  "- **Every command goes through one `peaks exec` manifest — a single command too.** Anything you would otherwise run in Bash goes into one `peaks exec --manifest <file> --json` manifest: one task for a single command, several tasks in parallel by default for independent ones (bounded OS-level concurrency, per-task cwd/argv, logs, timeouts, process-tree cleanup, structured summary; Go runner compiled once and cached per session, with a Node fallback). A session-scoped exec daemon makes a warm call ~0.16 s (first call in a session ~0.4 s), so the fixed cost is negligible next to any tool round-trip — measured: 10 serial Bash tool calls took 89 s wall for 0.67 s of command time, the same 10 tasks in one manifest ran in 2–5 s. One manifest per turn: never issue one `Bash` tool call per command, and do not hand-aggregate commands into one Bash with `&`/`wait`/`xargs -P` — it loses per-task exit codes, timeouts, logs and process-tree cleanup. Read a task's output from the `stdoutPath`/`stderrPath` the envelope returns (or use the dedicated `Read`/`Grep`/`Glob` tools for reads). Keep the harness Bash tool only for interactive or streaming work, commands that need shell state shared across calls (`cd`, exported env), or shell syntax you cannot express as argv (wrap it as `bash -c '…'` inside the manifest when you can). Order dependent commands with `serialGroup`; keep anything sharing writes, git index, ports, or daemon state serial. Minimal manifest:",
  '',
  '  ```json',
  '  {"schemaVersion": 1, "jobs": 2, "tasks": [',
  '    {"id": "typecheck", "argv": ["pnpm", "typecheck"]},',
  '    {"id": "lint", "argv": ["pnpm", "lint"]}',
  '  ]}',
  '  ```',
  '- **Batch what the CLI batches.** `peaks mut asserts` over file batches, `peaks sub-agent dispatch --from-dag` waves, multi-pass decompositions: one call per batch, never one call per file.',
  '- **A referenced document does not block the fan-out.** Hand an external fetch to its own reader and keep the rest of the work moving.',
  '- **Serialise only on a real dependency:** a write after its read, an ordered step, shared mutable state, or a gate that must pass first.',
  '- **Check the machine before adding a worker.** When the probe reports memory pressure or an active budget guard, lower concurrency instead of queueing more.',
  '- **Writes fan out only over disjoint files.** Parallel units are read-only unless the task says otherwise.'
].join('\n');

const CANONICAL_LINES = CANONICAL.split('\n');

type Defect =
  | 'missing-block'
  | 'duplicate-block'
  | 'altered-block'
  | 'hygiene-marker-missing'
  | 'not-after-hygiene-marker'
  | 'blank-line-after';

interface BlockCheck {
  readonly ok: boolean;
  readonly defects: readonly Defect[];
}

declareDimensions('tests/unit/skills/concurrency-block-parity.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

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

/**
 * The one matcher every arm drives. It returns a defect list rather than a bare
 * boolean so the failure names what drifted, not merely that something did.
 */
function checkConcurrencyBlock(source: string): BlockCheck {
  const lines = source.split('\n');
  const defects = new Set<Defect>();
  const occurrences = countCanonical(lines);

  if (occurrences === 0) {
    const hasHeading = lines.some((line) => line.startsWith('## Concurrency'));
    defects.add(hasHeading ? 'altered-block' : 'missing-block');
    return { ok: false, defects: [...defects] };
  }
  if (occurrences > 1) {
    defects.add('duplicate-block');
    return { ok: false, defects: [...defects] };
  }

  const start = firstCanonicalStart(lines);
  const marker = lines.indexOf(HYGIENE_END);
  if (marker === -1) {
    defects.add('hygiene-marker-missing');
  } else if (start !== marker + 2) {
    // marker line, then exactly one blank line, then the block heading.
    defects.add('not-after-hygiene-marker');
  }

  const after = start + CANONICAL_LINES.length;
  if (!(lines[after] === '' && lines[after + 1] !== '')) {
    // exactly one blank line, then the next section.
    defects.add('blank-line-after');
  }

  return { ok: defects.size === 0, defects: [...defects] };
}

const DEFECT_TEXT: Record<Defect, string> = {
  'missing-block': 'the concurrency block is absent',
  'duplicate-block': 'the concurrency block appears more than once',
  'altered-block': 'the concurrency block differs from the canonical copy',
  'hygiene-marker-missing': 'the loop-hygiene closing marker is absent',
  'not-after-hygiene-marker':
    'the concurrency block is not immediately after the loop-hygiene marker with one blank line',
  'blank-line-after': 'exactly one blank line does not follow the concurrency block'
};

function renderDiagnostic(file: string, check: BlockCheck): string {
  return `${file}: ${check.defects.map((defect) => DEFECT_TEXT[defect]).join('; ')}`;
}

function syntheticSkill(block: string | null): string {
  const lines = ['# Synthetic Skill', '', HYGIENE_END];
  if (block !== null) lines.push('', block);
  lines.push('', '## Next section', '');
  return lines.join('\n');
}

const CONFORMING = syntheticSkill(CANONICAL);
const REMOVED = syntheticSkill(null);
const DUPLICATED = CONFORMING.replace(CANONICAL, `${CANONICAL}\n\n${CANONICAL}`);
const ALTERED = CONFORMING.replace(
  'Parallel units are read-only unless the task says otherwise.',
  'Parallel units are read-write.'
);
const TWO_BLANKS_AFTER = CONFORMING.replace(`${CANONICAL}\n\n`, `${CANONICAL}\n\n\n`);
const BEFORE_MARKER = [
  '# Synthetic Skill',
  '',
  CANONICAL,
  '',
  HYGIENE_END,
  '',
  '## Next section',
  ''
].join('\n');

function topLevelSkillFiles(): string[] {
  return readdirSync(SKILLS_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== 'bee')
    .map((entry) => join(SKILLS_ROOT, entry.name, 'SKILL.md'))
    .sort();
}

// ── behavior: the matcher decides, and the control arms prove it can say no ──

describe('Scenario: behavior — the matcher accepts the canonical placement and rejects every drift', () => {
  it('when a synthetic skill carries the canonical block once in place, should accept it', () => {
    // given: a synthetic skill with the canonical block after the hygiene marker
    // when: the matcher checks it
    // then: it reports no defects
    expect(checkConcurrencyBlock(CONFORMING)).toEqual({ ok: true, defects: [] });
  });

  it('when the block is removed, should reject it as missing', () => {
    // given: a synthetic skill with no concurrency block
    // when: the matcher checks it
    // then: it names the missing block
    expect(checkConcurrencyBlock(REMOVED)).toEqual({ ok: false, defects: ['missing-block'] });
  });

  it('when the block is duplicated, should reject it', () => {
    // given: a synthetic skill that carries the block twice
    // when: the matcher checks it
    // then: it names the duplicate
    expect(checkConcurrencyBlock(DUPLICATED)).toEqual({
      ok: false,
      defects: ['duplicate-block']
    });
  });

  it('when the block text is altered, should reject it as drifted', () => {
    // given: a synthetic skill whose block heading survives but whose body changed
    // when: the matcher checks it
    // then: it names the drift rather than treating the block as absent
    expect(checkConcurrencyBlock(ALTERED)).toEqual({ ok: false, defects: ['altered-block'] });
  });

  it('when the block is followed by two blank lines, should reject the placement', () => {
    // given: a synthetic skill with an extra blank line after the block
    // when: the matcher checks it
    // then: it names the spacing defect
    expect(checkConcurrencyBlock(TWO_BLANKS_AFTER)).toEqual({
      ok: false,
      defects: ['blank-line-after']
    });
  });

  it('when the block precedes the hygiene marker, should reject the placement', () => {
    // given: a synthetic skill with the block before the closing marker
    // when: the matcher checks it
    // then: it names the placement defect
    expect(checkConcurrencyBlock(BEFORE_MARKER)).toEqual({
      ok: false,
      defects: ['not-after-hygiene-marker']
    });
  });

  it('when the canonical guidance is read, should require parallel tools and one exec manifest, not hand-aggregated Bash', () => {
    // given: the canonical concurrency block
    // when: it is scanned for stale queued-Bash and hand-aggregation guidance
    // then: stale advice is absent and the measured rule is present
    expect(CANONICAL).not.toContain('several Bash calls at once');
    expect(CANONICAL).not.toContain('parallel Bash calls');
    expect(CANONICAL).not.toContain('queues Bash calls');
    expect(CANONICAL).not.toContain('keep them in ONE Bash call');
    expect(CANONICAL).not.toContain('Two or more independent commands');
    expect(CANONICAL).not.toContain('break-even is 2');
    expect(CANONICAL).toContain('parallel `Read` / `Grep` / `Glob` tool calls');
    expect(CANONICAL).toContain('Every serial tool call pays its own full model/tool round-trip');
    expect(CANONICAL).toContain('Every command goes through one `peaks exec` manifest');
    expect(CANONICAL).toContain('a single command too');
    expect(CANONICAL).toContain('one `Bash` tool call per command');
    expect(CANONICAL).toContain(
      'do not hand-aggregate commands into one Bash with `&`/`wait`/`xargs -P`'
    );
    expect(CANONICAL).toContain('warm call ~0.16 s');
    expect(CANONICAL).toContain('89 s wall');
    expect(CANONICAL).toContain('"schemaVersion": 1');
  });
});

// ── integration: the real tree against the matcher ──────────────────────────

describe('Scenario: integration — every top-level skill carries the block and nothing else does', () => {
  const files = topLevelSkillFiles();

  it('when the skills tree is enumerated, should list every top-level skill and no bee role', () => {
    // given: the skills root
    // when: top-level directories are enumerated
    // then: the set is non-empty and excludes the bee role pack
    expect(files.length).toBeGreaterThanOrEqual(21);
    expect(files.some((file) => file.startsWith(join(SKILLS_ROOT, 'bee')))).toBe(false);
  });

  it('when each skill is checked, should contain the canonical block exactly once', () => {
    // given: every top-level skill document
    // when: the canonical block is counted in each
    // then: each document carries exactly one copy
    const counts = files.map((file) => ({
      file,
      count: readFileSync(file, 'utf8').split(CANONICAL).length - 1
    }));
    expect(counts.filter((entry) => entry.count !== 1)).toEqual([]);
  });

  it('when the skill set carrying the block is compared with the top-level set, should be equal', () => {
    // given: the enumerated top-level skill documents
    // when: only those that literally contain the canonical block are kept
    // then: the kept list equals the enumerated list, so a new skill without the block fails
    const carrying = files.filter((file) => readFileSync(file, 'utf8').includes(CANONICAL));
    expect(carrying).toEqual(files);
  });

  it('when each skill is checked for placement, should seat the block after the marker with one blank line each side', () => {
    // given: every top-level skill document
    // when: the matcher runs over each source
    // then: no document reports a defect, and the diagnostic names the offender if one does
    const failures = files
      .map((file) => ({ file, check: checkConcurrencyBlock(readFileSync(file, 'utf8')) }))
      .filter((entry) => !entry.check.ok)
      .map((entry) => renderDiagnostic(entry.file, entry.check));
    expect(failures).toEqual([]);
  });
});

// ── render: the verdict shape ───────────────────────────────────────────────

describe('Scenario: render — the matcher returns a stable verdict shape', () => {
  it('when a rejected source is checked, should return a boolean verdict and an array of defect codes', () => {
    // given: the duplicated-block fixture
    // when: the matcher checks it
    // then: the verdict is a boolean and the defects are a readable array of codes
    const result = checkConcurrencyBlock(DUPLICATED);
    expect(typeof result.ok).toBe('boolean');
    expect(Array.isArray(result.defects)).toBe(true);
    expect(result.defects).toEqual(['duplicate-block']);
  });
});

// ── a11y: the failure reads to a human ──────────────────────────────────────

describe('Scenario: a11y — a rejected skill is named with its defect in readable prose', () => {
  it('when an altered block is reported, should name the file and say the text drifted', () => {
    // given: an altered-block verdict for a named skill
    // when: the diagnostic is rendered
    // then: it names the file and states the drift in words
    const message = renderDiagnostic(
      'skills/peaks-example/SKILL.md',
      checkConcurrencyBlock(ALTERED)
    );
    expect(message).toContain('skills/peaks-example/SKILL.md');
    expect(message).toContain('differs from the canonical copy');
  });

  it('when a missing block is reported, should explain the absence rather than print nothing', () => {
    // given: a missing-block verdict for a named skill
    // when: the diagnostic is rendered
    // then: it states the absence and is never empty
    const message = renderDiagnostic(
      'skills/peaks-example/SKILL.md',
      checkConcurrencyBlock(REMOVED)
    );
    expect(message).toContain('the concurrency block is absent');
    expect(message.length).toBeGreaterThan(0);
  });
});
