/**
 * Loop Engineering readiness linter (M6 — peak-spec §7.5 + §8.4).
 *
 * Pure function over the raw markdown of a peaks-* SKILL.md: it returns
 * `{ ok, findings }`. It asserts four structural properties every
 * Loop-Engineering-participating peaks-* skill is bound to. All four read the
 * skill's OWN text: the shared loop-hygiene insert is blanked first.
 *
 *   1. The skill references the shared guideline file
 *      `.peaks/standards/loop-engineering-guidelines.md` (spec §7.5 / §8.4).
 *   2. The skill does NOT introduce a CLI verb that bypasses the
 *      LLM-coordinated model: a "Run `peaks <verb>` to …" line whose verb sits
 *      outside the sediment / asset / evolution allowlist (RL-1).
 *   3. The skill does NOT introduce a JSON / manifest hand-authoring surface
 *      ("Edit the manifest", "write the JSON", …) addressed to the user (RL-1).
 *   4. A judgment question or one of its option labels does not carry a bare
 *      internal term from the canonical term map. That check lives in
 *      `plain-language-judgment-check.ts`; `.peaks/standards/common/plain-language.md`
 *      is the rule it implements.
 *
 * ADVISORY RULE 4. Rules 1-3 are hard: any finding makes `ok` false. Rule 4 is
 * advisory in THIS lint — `ok` stays true when plain-language findings are the
 * only findings, so existing skill debt never turns `peaks skill lint` red. The
 * findings are still returned, and the whole-tree ratchet in
 * `tests/unit/standards/plain-language-judgment.test.ts` is their hard gate.
 *
 * Each finding is one human-readable line, "<rule>: <offending excerpt>", so a
 * CLI can render it without further parsing. The lint never touches application
 * code: `peaks skill lint --category loop-engineering-readiness --path <skill-dir>`
 * (registered in src/cli/commands/skill-loop-engineering-readiness-commands.ts)
 * reads the SKILL.md and calls this function. Per RL-1 / Human-NL-Choice-Only
 * and `.peaks/memory/two-forms-only-rule.md`, the user only picks or describes;
 * the LLM runs the CLI, and this lint stops a skill regressing that in text.
 */

import {
  checkPlainLanguageAtJudgment,
  PLAIN_LANGUAGE_FINDING_PREFIX
} from './plain-language-judgment-check.js';

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type LintFinding = string;

const EXCERPT_MAX_CHARS = 120;

/** Loop-hygiene block delimiters — a shared, non-per-skill insert; skip it. */
export const HYGIENE_BLOCK_OPEN_MARKER = '<!-- peaks:loop-hygiene';
export const HYGIENE_BLOCK_CLOSE_MARKER = '<!-- /peaks:loop-hygiene -->';

export type ReadinessLintResult = { ok: boolean; findings: LintFinding[] };

/**
 * The shared guideline file that every Loop-Engineering-participating
 * peaks-* skill must reference. Both the canonical path and the
 * common alias are accepted.
 *
 * The alias is intentionally identical to the canonical path here:
 * the spec sometimes renders it as
 *   `.peaks/standards/loop-engineering-guidelines.md`
 * with a slash prefix and sometimes without. We accept both.
 */
export const LOOP_ENGINEERING_GUIDELINE_PATHS = [
  '.peaks/standards/loop-engineering-guidelines.md'
] as const;

/**
 * The allowlist of CLI verbs that a peaks-* SKILL.md may legitimately
 * instruct an LLM to invoke on the user's behalf. These are the
 * sediment / asset / evolution surface verbs introduced in
 * 18-verb sediment pool from 2026-07-04-peaks-maker-dynamic-skill-
 * sediment-design §4.2.
 *
 * Any other `peaks <verb>` token that appears in the form
 *   "Run `peaks <verb>` to …"
 * is treated as a CLI-verb-bypass attempt and flagged.
 */
export const ALLOWED_CLI_VERBS = new Set<string>([
  // sediment pool verbs (M6 reference; peak-maker's owned surface)
  'add-segment',
  'add-bee',
  'refine-bee',
  'clone-bee',
  'promote',
  'retire',
  'dispose',
  'releases',
  'release-show',
  'release-diff',
  'export',
  'import',
  'gc-blobs',
  'list',
  'show',
  'search',
  'recent',
  'rebuild-index',
  // loop crystallizer surface (§7.4)
  'loop',
  'crystallize',
  // evolution ratchet surface (§7.4)
  'evolution',
  'propose',
  'evaluate',
  'revert',
  'mark-keep',
  // umbrella asset surface (§7.4)
  'asset',
  'status',
  // adapter surface (peaks-maker's owned skill runtime)
  'adapter',
  // lint surface (this command's own kind)
  'lint',
  'standards',
  'skill',
  'ready'
]);

/**
 * Phrases that constitute a JSON / manifest hand-authoring surface.
 * If a SKILL.md instructs the user to perform one of these actions,
 * it violates RL-1 / Human-NL-Choice-Only and is flagged.
 *
 * Each entry is a lowercase substring matched against each line of
 * the SKILL.md. The match is case-insensitive; the surrounding
 * `<verb>` placeholders in the original spec are matched literally.
 */
export const JSON_HAND_AUTHORING_PHRASES: ReadonlyArray<string> = [
  'edit the manifest',
  'edit your manifest',
  'edit the json',
  'edit the .json file',
  'write the json',
  'write the json manifest',
  'write the manifest json',
  'fill the json',
  'fill in the json',
  'fill in the manifest',
  'fill in the manifest.json',
  'hand-author the manifest',
  'hand-author the json',
  'open the manifest and',
  'open the manifest.json and',
  'manually edit the manifest',
  'manually edit the json'
];

/**
 * Phrases that explicitly reference a JSON / manifest surface but
 * in an ALLOWED way — e.g. "the manifest is written by the CLI" or
 * "see manifest schema for details". A line that contains one of
 * these allowlisted phrases is NOT flagged even if it contains a
 * JSON-hand-authoring phrase elsewhere on the same line.
 *
 * The allowlist is intentionally narrow; it must mention either
 * the CLI as the writer OR a schema reference, NOT an instructional
 * verb targeting the user.
 */
export const JSON_REFERENCE_ALLOWLIST: ReadonlyArray<string> = [
  'the cli writes',
  'written by the cli',
  'written by peaks',
  'manifest schema',
  'see the manifest schema',
  'see manifest schema',
  'schema_version',
  'peaks.bundle/1',
  'peaks.loop/1',
  'peaks.bee/1'
];

// ---------------------------------------------------------------------------
// Pure function
// ---------------------------------------------------------------------------

/**
 * Blank the shared loop-hygiene block so the readiness checks skip it: only text
 * BETWEEN two paired markers goes. The region is blanked, not deleted, so a
 * later finding keeps its ORIGINAL line number. A malformed region (one marker
 * with no pair) strips nothing — a lint that one deleted line can switch off is
 * worse than the false positive this exemption exists to fix.
 */
export function stripHygieneBlock(text: string): string {
  const start = text.indexOf(HYGIENE_BLOCK_OPEN_MARKER);
  const closeAt = start === -1 ? -1 : text.indexOf(HYGIENE_BLOCK_CLOSE_MARKER, start);
  if (start === -1 || closeAt === -1) return text;
  const end = closeAt + HYGIENE_BLOCK_CLOSE_MARKER.length;
  return text.slice(0, start) + text.slice(start, end).replace(/[^\r\n]/g, '') + text.slice(end);
}

/**
 * Lint a SKILL.md text for Loop Engineering readiness.
 *
 * Checks run on {@link stripHygieneBlock}(input); see the helper for why.
 *
 * @param skillMdText raw markdown text of a peaks-* SKILL.md
 * @returns a ReadinessLintResult
 */
export function lintSkillLoopEngineeringReadiness(skillMdText: string): ReadinessLintResult {
  const findings: string[] = [];

  if (typeof skillMdText !== 'string' || skillMdText.trim().length === 0) {
    return {
      ok: false,
      findings: ['skill-md-empty: SKILL.md text is empty or missing']
    };
  }

  const checkedText = stripHygieneBlock(skillMdText);

  checkGuidelineReference(checkedText, findings);
  checkCliVerbBypass(checkedText, findings);
  checkJsonHandAuthoring(checkedText, findings);
  checkPlainLanguageAtJudgment(checkedText, findings);

  const blocking = findings.filter((finding) => !finding.startsWith(PLAIN_LANGUAGE_FINDING_PREFIX));
  if (blocking.length > 0) {
    return { ok: false, findings };
  }
  return { ok: true, findings };
}

// ---------------------------------------------------------------------------
// Individual checks
// ---------------------------------------------------------------------------

function checkGuidelineReference(text: string, findings: string[]): void {
  for (const ref of LOOP_ENGINEERING_GUIDELINE_PATHS) {
    if (text.includes(ref)) {
      return;
    }
  }
  findings.push(
    `missing-guideline-reference: SKILL.md must reference ${LOOP_ENGINEERING_GUIDELINE_PATHS[0]} (spec §7.5 / §8.4 / RL-8)`
  );
}

function checkCliVerbBypass(text: string, findings: string[]): void {
  // Match lines that contain `peaks <verb>` in a run-this-command
  // pattern: "Run `peaks <verb>` to …" or "`peaks <verb>` to …" or
  // "use `peaks <verb>` to …".
  //
  // The regex is intentionally narrow: it requires backticks around
  // `peaks <verb>` so prose that mentions "peaks <verb>" as a noun
  // (e.g. "peaks skill sediment list") is not flagged. The verb
  // token is captured as the first `[a-z][a-z0-9-]*` chunk after
  // "peaks "; everything between the verb and the closing backtick
  // is allowed (e.g. `peaks custom-evolve my-bee` — verb is
  // "custom-evolve", args are "my-bee").
  const lineRegex = /^\s*[-*]?\s*(?:Run|Use|Type|Execute)\s+`peaks\s+([a-z][a-z0-9-]*)[^`]*`/gim;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line === undefined) continue;
    let m: RegExpExecArray | null;
    lineRegex.lastIndex = 0;
    while ((m = lineRegex.exec(line)) !== null) {
      const verb = m[1] ?? '';
      if (!ALLOWED_CLI_VERBS.has(verb)) {
        const excerpt = line.trim().slice(0, EXCERPT_MAX_CHARS);
        findings.push(
          `cli-verb-bypass: line ${i + 1} introduces CLI verb \`peaks ${verb}\` to be typed by the user (${excerpt}) — only LLM-coordinated verbs from the sediment/asset/evolution surface are allowed (RL-1)`
        );
      }
    }
  }
}

function checkJsonHandAuthoring(text: string, findings: string[]): void {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line === undefined) continue;
    const lowered = line.toLowerCase();

    const matchedPhrase = JSON_HAND_AUTHORING_PHRASES.find((p) => lowered.includes(p));
    if (!matchedPhrase) continue;

    const isAllowlisted = JSON_REFERENCE_ALLOWLIST.some((p) => lowered.includes(p));
    if (isAllowlisted) continue;

    const excerpt = line.trim().slice(0, EXCERPT_MAX_CHARS);
    findings.push(
      `json-hand-authoring: line ${i + 1} introduces JSON / manifest hand-authoring surface ("${matchedPhrase}") — ${excerpt} (RL-1: user only picks or describes in NL)`
    );
  }
}
