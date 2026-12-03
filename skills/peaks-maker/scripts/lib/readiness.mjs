/**
 * A dependency-free mirror of the repo's loop-engineering-readiness lint.
 *
 * The scorer ships with a skill, so it cannot import TypeScript from `src/`.
 * The three rules below are therefore a deliberate reimplementation of
 * `src/services/standards/loop-engineering-readiness-lint.ts`, and
 * `tests/unit/skills/peaks-maker-skill-quality-scorer.test.ts` holds the two
 * implementations to the same verdict over every skill in the repo. Finding
 * strings are byte-identical on purpose: a parity test that normalises text
 * can hide the drift it exists to catch.
 */

import { stripHygieneBlock } from './markdown.mjs';

/** The shared guideline file every Loop-Engineering-participating skill cites. */
export const LOOP_ENGINEERING_GUIDELINE_PATHS = ['.peaks/standards/loop-engineering-guidelines.md'];

/**
 * Verbs a SKILL.md may legitimately tell the LLM to invoke on the user's
 * behalf. Everything else in a `Run \`peaks <verb>\`` line is a zero-basis
 * regression: the user speaks or picks, the LLM runs the CLI.
 */
export const ALLOWED_CLI_VERBS = new Set([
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
  'loop',
  'crystallize',
  'evolution',
  'propose',
  'evaluate',
  'revert',
  'mark-keep',
  'asset',
  'status',
  'adapter',
  'lint',
  'standards',
  'skill',
  'ready'
]);

/** Phrases that ask the user to hand-author a JSON / manifest surface. */
export const JSON_HAND_AUTHORING_PHRASES = [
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

/** Legitimate references to the JSON surface: the CLI writes it, or it is a schema. */
export const JSON_REFERENCE_ALLOWLIST = [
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

/** Rule 1: the skill references the shared guideline file. */
function checkGuidelineReference(text, findings) {
  if (LOOP_ENGINEERING_GUIDELINE_PATHS.some((ref) => text.includes(ref))) return;
  findings.push(
    `missing-guideline-reference: SKILL.md must reference ${LOOP_ENGINEERING_GUIDELINE_PATHS[0]} (spec §7.5 / §8.4 / RL-8)`
  );
}

/** Rule 2: no `Run \`peaks <verb>\`` line asks the USER to type a CLI verb. */
function checkCliVerbBypass(text, findings) {
  const lineRegex = /^\s*[-*]?\s*(?:Run|Use|Type|Execute)\s+`peaks\s+([a-z][a-z0-9-]*)[^`]*`/gim;
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    lineRegex.lastIndex = 0;
    let match = lineRegex.exec(line);
    while (match !== null) {
      const verb = match[1] ?? '';
      if (!ALLOWED_CLI_VERBS.has(verb)) {
        const excerpt = line.trim().slice(0, 120);
        findings.push(
          `cli-verb-bypass: line ${index + 1} introduces CLI verb \`peaks ${verb}\` to be typed by the user (${excerpt}) — only LLM-coordinated verbs from the sediment/asset/evolution surface are allowed (RL-1)`
        );
      }
      match = lineRegex.exec(line);
    }
  }
}

/** Rule 3: no line asks the user to hand-author JSON / a manifest. */
function checkJsonHandAuthoring(text, findings) {
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    const lowered = line.toLowerCase();
    const matched = JSON_HAND_AUTHORING_PHRASES.find((phrase) => lowered.includes(phrase));
    if (matched === undefined) continue;
    if (JSON_REFERENCE_ALLOWLIST.some((phrase) => lowered.includes(phrase))) continue;
    const excerpt = line.trim().slice(0, 120);
    findings.push(
      `json-hand-authoring: line ${index + 1} introduces JSON / manifest hand-authoring surface ("${matched}") — ${excerpt} (RL-1: user only picks or describes in NL)`
    );
  }
}

/**
 * Run the three readiness rules. Same strip, same order, same messages as the
 * canonical lint — the parity test insists on it.
 */
export function lintReadiness(rawText) {
  if (typeof rawText !== 'string' || rawText.trim().length === 0) {
    return ['skill-md-empty: SKILL.md text is empty or missing'];
  }
  const findings = [];
  const checked = stripHygieneBlock(rawText);
  checkGuidelineReference(checked, findings);
  checkCliVerbBypass(checked, findings);
  checkJsonHandAuthoring(checked, findings);
  return findings;
}
