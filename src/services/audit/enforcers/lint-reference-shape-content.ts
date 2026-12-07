/**
 * lint-reference-shape-content — P2-b Themes K-P enforcers plus the
 * reference-file reader. `lint-reference-shape.ts` owns Themes H-J and
 * re-exports everything here, so the public surface is unchanged.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LintHit, SkillFile } from './lint-style.js';
import { findLine, hit, type ReferenceFile } from './lint-reference-shape-helpers.js';

const FALLBACK_PATTERN = /(> Fallback:|^\*\*Fallback\*\*:)/m;
const TOP_LEVEL_SUDO = /^\s*sudo\s+/m;
const CURL_PIPE_BASH = /curl[^\n]*\|\s*bash/;
const HEREDOC_PATTERN = /<<-?\s*\w+/;
const CHMOD_777 = /chmod\s+777/;
const FENCED_BLOCK = /```(\w*)\n([\s\S]*?)\n```/g;
const FAKE_PROMPT = /^[\s]*(?:#|\$)\s*fake\b/im;
const ABSOLUTE_PATH_WINDOWS = /[A-Z]:\\[\w\\]/;
const ABSOLUTE_PATH_UNIX = /\/usr\/(?:local|bin|opt)\b/;
const MAGIC_NUMBER = /\b(\d{3,})\b/;
const LOAD_STRATEGY_PATTERN = /loadStrategy:\s*(always|on-demand)/i;

/**
 * PRD-002b slice 2 — extract cross-cutting thresholds used by
 * multiple enforcers (file-size cap, magic-number digit floor).
 * Per-rule spec literals (≤800 lines, ≤12 H2 headings, ≤10 magic
 * digits, top-N aggregation cap) are kept inline because they ARE
 * the rule spec; extracting them would change the rule semantics to
 * depend on a constant with no semantic gain. Names here describe
 * the role only.
 */
const KB_PER_FILE = 1024;
const LOAD_STRATEGY_FILE_SIZE_KB = 5;
const LOAD_STRATEGY_PROBE_LINES = 20;

// ==================== Theme K — loadStrategy behavior ====================

export function lintLoadStrategyOnDemandFallback(ref: ReferenceFile): readonly LintHit[] {
  if (!/loadStrategy:\s*on-demand/i.test(ref.body)) return [];
  if (FALLBACK_PATTERN.test(ref.body)) return [];
  return [
    hit({
      catalogId: 'rl-ref-loadstrategy-on-demand-fallback-001',
      rule: 'loadStrategy: on-demand references must declare a fallback path',
      file: ref.path,
      line: 1,
      matchedText: '(missing `> Fallback:` or `**Fallback**:` declaration)'
    })
  ];
}

export function lintLoadStrategyAlwaysCacheable(ref: ReferenceFile): readonly LintHit[] {
  if (!/loadStrategy:\s*always/i.test(ref.body)) return [];
  // Heuristic: a loadStrategy: always reference must not have a
  // top-level shell command. This is a soft check — we look at
  // the first 10 non-frontmatter lines for I/O patterns.
  const lines = ref.lines.slice(0, LOAD_STRATEGY_PROBE_LINES);
  for (const line of lines) {
    if (/^\s*(npm|pnpm|yarn|npx|git|curl|wget|docker)\s+/.test(line)) {
      return [
        hit({
          catalogId: 'rl-ref-loadstrategy-always-cacheable-001',
          rule: 'loadStrategy: always references must not run I/O at top of file',
          file: ref.path,
          line: 1,
          matchedText: `(I/O pattern at top of file: ${line.trim()})`
        })
      ];
    }
  }
  return [];
}

// ==================== Theme M — inline shell patterns ====================

export function lintNoBashHeredoc(ref: ReferenceFile): readonly LintHit[] {
  if (!HEREDOC_PATTERN.test(ref.body)) return [];
  const line = findLine(ref.lines, HEREDOC_PATTERN);
  return [
    hit({
      catalogId: 'rl-ref-no-bash-heredoc-001',
      rule: 'no `cat <<EOF` in inline shell snippets',
      file: ref.path,
      line: line === -1 ? 1 : line,
      matchedText: '(bash heredoc pattern found)'
    })
  ];
}

export function lintNoSudo(ref: ReferenceFile): readonly LintHit[] {
  if (!TOP_LEVEL_SUDO.test(ref.body)) return [];
  const line = findLine(ref.lines, TOP_LEVEL_SUDO);
  return [
    hit({
      catalogId: 'rl-ref-no-sudo-001',
      rule: 'no `sudo` in inline shell snippets',
      file: ref.path,
      line: line === -1 ? 1 : line,
      matchedText: '(sudo command found)'
    })
  ];
}

export function lintNoCurlPipeBash(ref: ReferenceFile): readonly LintHit[] {
  if (!CURL_PIPE_BASH.test(ref.body)) return [];
  const line = findLine(ref.lines, CURL_PIPE_BASH);
  return [
    hit({
      catalogId: 'rl-ref-no-curl-pipe-bash-001',
      rule: 'no `curl ... | bash` in inline shell snippets',
      file: ref.path,
      line: line === -1 ? 1 : line,
      matchedText: '(curl-pipe-bash pattern found)'
    })
  ];
}

// ==================== Theme N — code blocks ====================

export function lintCodeBlockLanguage(ref: ReferenceFile): readonly LintHit[] {
  const hits: LintHit[] = [];
  // Reset regex state.
  FENCED_BLOCK.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = FENCED_BLOCK.exec(ref.body)) !== null) {
    const lang = m[1] ?? '';
    if (lang === '') {
      const line = ref.body.slice(0, m.index ?? 0).split('\n').length;
      hits.push(
        hit({
          catalogId: 'rl-ref-code-block-language-declared-001',
          rule: 'every fenced block has a language tag',
          file: ref.path,
          line,
          matchedText: '(untyped fenced code block — ` ``` ` without language tag)'
        })
      );
    }
  }
  return hits;
}

export function lintNoFakePrompt(ref: ReferenceFile): readonly LintHit[] {
  if (!FAKE_PROMPT.test(ref.body)) return [];
  const line = findLine(ref.lines, FAKE_PROMPT);
  return [
    hit({
      catalogId: 'rl-ref-no-fake-prompt-001',
      rule: 'no `# fake prompt` / `$ fake` markers in code blocks',
      file: ref.path,
      line: line === -1 ? 1 : line,
      matchedText: '(fake-prompt marker found)'
    })
  ];
}

export function lintNoAbsolutePaths(ref: ReferenceFile): readonly LintHit[] {
  const hits: LintHit[] = [];
  if (ABSOLUTE_PATH_WINDOWS.test(ref.body)) {
    const line = findLine(ref.lines, ABSOLUTE_PATH_WINDOWS);
    hits.push(
      hit({
        catalogId: 'rl-ref-no-absolute-paths-001',
        rule: 'no `C:\\` or `/usr/local` in code blocks',
        file: ref.path,
        line: line === -1 ? 1 : line,
        matchedText: '(Windows absolute path found)'
      })
    );
  }
  if (ABSOLUTE_PATH_UNIX.test(ref.body)) {
    const line = findLine(ref.lines, ABSOLUTE_PATH_UNIX);
    hits.push(
      hit({
        catalogId: 'rl-ref-no-absolute-paths-001',
        rule: 'no `C:\\` or `/usr/local` in code blocks',
        file: ref.path,
        line: line === -1 ? 1 : line,
        matchedText: '(Unix absolute path found)'
      })
    );
  }
  return hits;
}

// ==================== Theme O — permissions + numbers ====================

export function lintNoChmod777(ref: ReferenceFile): readonly LintHit[] {
  if (!CHMOD_777.test(ref.body)) return [];
  const line = findLine(ref.lines, CHMOD_777);
  return [
    hit({
      catalogId: 'rl-ref-no-chmod-777-001',
      rule: 'no `chmod 777` in inline shell',
      file: ref.path,
      line: line === -1 ? 1 : line,
      matchedText: '(chmod 777 found — security red flag)'
    })
  ];
}

export function lintNoMagicNumbers(ref: ReferenceFile): readonly LintHit[] {
  // Look at code blocks for unsigned integers ≥ 100. We don't
  // try to be smart about hex / decimal distinction; the
  // enforcer is pattern-only.
  const hits: LintHit[] = [];
  FENCED_BLOCK.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = FENCED_BLOCK.exec(ref.body)) !== null) {
    const block = m[2] ?? '';
    const numMatch = block.match(MAGIC_NUMBER);
    if (!numMatch) continue;
    const offset = (m.index ?? 0) + m[0].indexOf(numMatch[0] ?? '');
    const line = ref.body.slice(0, offset).split('\n').length;
    hits.push(
      hit({
        catalogId: 'rl-ref-no-magic-numbers-001',
        rule: 'no unsigned integer ≥ 100 that is not a named constant',
        file: ref.path,
        line,
        matchedText: `(magic number ${numMatch[0]} in code block)`
      })
    );
  }
  return hits;
}

// ==================== Theme P — dogfooding ====================

export function lintSkillCitesEveryReference(
  ref: ReferenceFile,
  skill: SkillFile
): readonly LintHit[] {
  // A reference IS cited if its name appears anywhere in the
  // parent SKILL.md body, OR if its content includes a forward
  // link to the SKILL.md.
  const refName = ref.name;
  const skillName = skill.name;
  const citedInSkill =
    skill.body.includes(refName) || skill.body.includes(`./references/${refName}`);
  const citedInRef = ref.body.includes(`../SKILL.md`) || ref.body.includes(`SKILL.md#`);
  if (citedInSkill || citedInRef) return [];
  return [
    hit({
      catalogId: 'rl-ref-skill-cites-every-existing-reference-001',
      rule: 'every reference IS cited in its parent SKILL.md (or links to it)',
      file: ref.path,
      line: 1,
      matchedText: `(uncited reference ${refName} in skill ${skillName})`
    })
  ];
}

export function lintLoadStrategyMatchesSize(ref: ReferenceFile): readonly LintHit[] {
  const sizeBytes = Buffer.byteLength(ref.body, 'utf8');
  if (sizeBytes <= LOAD_STRATEGY_FILE_SIZE_KB * KB_PER_FILE) return [];
  // >5KB file should declare loadStrategy: on-demand (always
  // is a context-budget bug).
  const strategy = LOAD_STRATEGY_PATTERN.exec(ref.body);
  if (strategy && strategy[1]?.toLowerCase() === 'on-demand') return [];
  return [
    hit({
      catalogId: 'rl-ref-loadstrategy-matches-size-001',
      rule: 'loadStrategy: on-demand is required for files > 5KB',
      file: ref.path,
      line: 1,
      matchedText: `(size ${sizeBytes} bytes; loadStrategy must be \`on-demand\`)`
    })
  ];
}

export function readReferenceFiles(
  skillsRoot: string,
  skillName: string,
  refNames: readonly string[]
): readonly ReferenceFile[] {
  const refsDir = join(skillsRoot, skillName, 'references');
  const out: ReferenceFile[] = [];
  for (const name of refNames) {
    const path = join(refsDir, name);
    if (!existsSync(path)) continue;
    const body = readFileSync(path, 'utf8');
    out.push({ skill: skillName, name, path, body, lines: body.split(/\r?\n/) });
  }
  return out;
}
