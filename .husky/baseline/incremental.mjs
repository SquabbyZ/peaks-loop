/**
 * `.husky/baseline/incremental.mjs` — the fast `--add-new-files` path for
 * `.husky/peaks-gate-baseline.mjs` (slice v0.3, 2026-12-28).
 *
 * A full regeneration measures the whole tracked tree (~10 minutes on this host); commit/push
 * only need the new tracked files accounted for. This path measures ONLY files the artifact
 * does not account for: new gated files (no `files[]` row) and new shadow files (shadow
 * population count minus `shadow.measuredFiles`). It reuses the generator's own legs — scope,
 * eslint batch + classification, prettier check, silent-warning/comment-hygiene detectors,
 * the file-size census, and the artifact row/serialization helpers — so no scope, rule, policy
 * or cap is spelled a second time.
 *
 * SAFETY: ceilings may only stay unchanged or fall (this path never raises one), existing rows
 * are never modified, and anything the fast path cannot attribute (deleted row, shrunk shadow
 * population, a new gated file that is not clean) is refused with a full-regeneration
 * instruction and NO write.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

import { deriveScopeDirs, isLintScoped, shadowScopeDirs } from '../lint-scope.mjs';
import { measureFileSizeOverCap } from '../peaks-gate-file-size.mjs';

import { buildFileRecords, serializeArtifactDocument } from './artifact.mjs';
import { measureEslintLeg } from './eslint-leg.mjs';
import { OUT_PATH, OUT_REL, ROOT, refuse } from './paths.mjs';
import { measurePrettierLeg } from './prettier-leg.mjs';
import { scopeTally } from './rescope.mjs';
import { measureScope } from './scope.mjs';
import { measureCommentHygieneLeg, measureSilentWarningLeg } from './tool-legs.mjs';

export const ADD_NEW_FILES_FLAG = '--add-new-files';

const FULL_REGEN = 'run the full regeneration: node .husky/peaks-gate-baseline.mjs';
const LIST_KEYS = ['coverageGapFiles', 'syntaxErrorFiles', 'notLinted', 'prettierUnparsable'];

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isCount = (value) => Number.isInteger(value) && value >= 0;
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

/** Why the artifact on disk may not be incrementally updated, or `null` when it may. */
function artifactProblem(doc) {
  if (!isObject(doc)) return 'is not a JSON object';
  if (!isObject(doc.files)) return 'has no `files` object';
  if (
    !isObject(doc.shadow) ||
    !Array.isArray(doc.shadow.scopeDirs) ||
    !isCount(doc.shadow.measuredFiles) ||
    !isCount(doc.shadow.eslintFindings) ||
    !isCount(doc.shadow.eslintErrors) ||
    !isCount(doc.shadow.fileSizeOverCap) ||
    !isCount(doc.shadow.fileSizeExcessLines)
  ) {
    return 'has no readable `shadow` block';
  }
  if (!isObject(doc.ceilings)) return 'has no `ceilings` object';
  if (
    !isObject(doc.scope) ||
    !Array.isArray(doc.scope.dirs) ||
    !isObject(doc.scope.silentWarning) ||
    !isCount(doc.scope.silentWarning.scannedFiles)
  ) {
    return 'has no readable `scope` block';
  }
  if (!isObject(doc.invocation) || !isCount(doc.invocation.linted)) {
    return 'has no readable `invocation` block';
  }
  if (!Array.isArray(doc.phantomRules)) return 'has no `phantomRules` list';
  for (const key of LIST_KEYS) {
    if (!Array.isArray(doc[key])) return `has no \`${key}\` list`;
  }
  return null;
}

/** Parse + validate the working artifact; any problem refuses with the full-regen instruction. */
function readArtifact() {
  let text = '';
  try {
    text = readFileSync(OUT_PATH, 'utf8');
  } catch (err) {
    refuse(`the baseline artifact ${OUT_REL} could not be read (${err.code ?? err.message}); ${FULL_REGEN}`);
  }
  let doc;
  try {
    doc = JSON.parse(text);
  } catch (err) {
    refuse(`the baseline artifact ${OUT_REL} is not valid JSON (${err.message}); ${FULL_REGEN}`);
  }
  const problem = artifactProblem(doc);
  if (problem !== null) refuse(`the baseline artifact ${OUT_REL} ${problem}; ${FULL_REGEN}`);
  return doc;
}

/** The tracked paths in the commit that last changed the artifact (fallback: HEAD), or `null`. */
function artifactBaselineTree() {
  let commit = '';
  try {
    commit = execFileSync('git', ['log', '-1', '--format=%H', '--', OUT_REL], {
      cwd: ROOT,
      encoding: 'utf8',
      windowsHide: true
    }).trim();
  } catch {
    commit = '';
  }
  const ref = commit === '' ? 'HEAD' : commit;
  try {
    const out = execFileSync('git', ['ls-tree', '-r', '--name-only', ref], {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      windowsHide: true
    });
    return new Set(out.split('\n').filter((line) => line !== ''));
  } catch {
    return null;
  }
}

/** The tracked shadow files the artifact does not yet count; refuses on shrink/attribution gaps. */
function newShadowFiles(measured, doc) {
  const delta = measured.shadow.length - doc.shadow.measuredFiles;
  if (delta < 0) {
    refuse(
      `the shadow population shrank (${doc.shadow.measuredFiles} -> ${measured.shadow.length} ` +
        `tracked shadow file(s)); --add-new-files only handles additions — ${FULL_REGEN}`
    );
  }
  if (delta === 0) return [];
  const tree = artifactBaselineTree();
  if (tree === null) {
    refuse(`cannot identify the ${delta} new shadow file(s) — no git baseline tree; ${FULL_REGEN}`);
  }
  const added = measured.shadow.filter((file) => !tree.has(file));
  if (added.length !== delta) {
    refuse(
      `the shadow population grew by ${delta} file(s) but git shows ${added.length} newly ` +
        `tracked shadow file(s); --add-new-files cannot attribute the delta — ${FULL_REGEN}`
    );
  }
  return added;
}

/** Every ceiling row the new gated files would raise, with the file(s) responsible. */
function gatedViolations({ doc, newGated, lint, format, sw, ch, size }) {
  const row = (file) => lint.classify(lint.messagesByFile[file]);
  const perFile = new Map(newGated.map((file) => [file, row(file)]));
  const named = (pred) => newGated.filter((file) => pred(perFile.get(file)));
  const violations = [];
  const push = (key, count, detail) => {
    if (count > 0) violations.push(`${key} +${String(count)} (${detail})`);
  };
  const phantom = [...lint.phantomRules].filter((rule) => !doc.phantomRules.includes(rule));
  if (phantom.length > 0) violations.push(`phantomRules would gain ${phantom.join(', ')}`);
  push(
    'eslintFindings',
    scopeTally(newGated, lint).findings,
    named((v) => !v.notLinted && !v.syntaxError && !v.coverageGap && v.eslint > 0).join(', ')
  );
  push(
    'eslintErrors',
    scopeTally(newGated, lint).errors,
    named((v) => v.eslintErrors > 0).join(', ')
  );
  const tally = scopeTally(newGated, lint);
  push('eslintPhantomFindings', tally.phantomFindings, named((v) => v.phantomFindings > 0).join(', '));
  push('eslintCoverageGapFiles', tally.coverageGapFiles.length, tally.coverageGapFiles.join(', '));
  push('eslintSyntaxErrorFiles', tally.syntaxErrorFiles.length, tally.syntaxErrorFiles.join(', '));
  push('eslintNotLintedFiles', tally.notLinted.length, tally.notLinted.join(', '));
  const unparsable = format.unparsable.map((entry) => entry.file);
  const unformatted = Object.entries(format.prettierCleanByFile)
    .filter(([file, clean]) => !clean && !unparsable.includes(file))
    .map(([file]) => file);
  push('prettierUnformatted', format.prettierDirty, unformatted.join(', '));
  push('prettierUnparsableFiles', unparsable.length, unparsable.join(', '));
  const gatedList = newGated.join(', ');
  push('silentWarningCatchReturnNull', sw?.catchReturnNull ?? 0, `in new gated file(s): ${gatedList}`);
  push('silentWarningEmptyCatch', sw?.emptyCatch ?? 0, `in new gated file(s): ${gatedList}`);
  push('commentDeadReferences', ch?.deadReferences ?? 0, `in new gated file(s): ${gatedList}`);
  push('commentNarrativeLines', ch?.narrative ?? 0, `in new gated file(s): ${gatedList}`);
  const over = size.env.files.filter((entry) => isLintScoped(entry.file));
  const overText = over.map((entry) => `${entry.file} (${String(entry.excess)} over cap)`).join(', ');
  push('fileSizeOverCap', size.partition.gated.overCap, overText);
  push('fileSizeExcessLines', size.partition.gated.excessLines, overText);
  return violations;
}

/** Run the `--add-new-files` fast path; returns 0 on a no-op/write, refuses (exit 1) otherwise. */
export async function runAddNewFiles() {
  const doc = readArtifact();
  const measured = measureScope();

  const gatedSet = new Set(measured.gated);
  const gone = Object.keys(doc.files).filter((file) => !gatedSet.has(file));
  if (gone.length > 0) {
    const shown = gone.slice(0, 8).join(', ') + (gone.length > 8 ? ' ...' : '');
    refuse(`files[] row(s) name no tracked gated file (${shown}); ${FULL_REGEN}`);
  }
  const newGated = measured.gated.filter((file) => !own(doc.files, file));
  const newShadow = newShadowFiles(measured, doc);
  if (newGated.length === 0 && newShadow.length === 0) {
    console.error(
      `[--add-new-files] no new tracked files: ${measured.gated.length} gated row(s) and ` +
        `${measured.shadow.length} shadow file(s) are all accounted for in ${OUT_REL}; nothing written.`
    );
    return 0;
  }

  const lint = await measureEslintLeg({ scope: [...newGated, ...newShadow] });
  for (const rule of doc.phantomRules) lint.phantomRules.add(rule);
  const shadowTally = scopeTally(newShadow, lint);
  const format =
    newGated.length > 0
      ? await measurePrettierLeg({ scope: newGated })
      : { prettierCleanByFile: {}, unparsable: [], prettierDirty: 0 };
  const sw = newGated.length > 0 ? measureSilentWarningLeg({ scope: newGated }) : null;
  const ch = newGated.length > 0 ? measureCommentHygieneLeg({ scope: newGated }) : null;
  const size = measureFileSizeOverCap([...newGated, ...newShadow], ROOT);
  if (size.failure !== null) {
    refuse(`the file-size census could not measure the new files (${size.failure}); ${FULL_REGEN}`);
  }

  const violations = gatedViolations({ doc, newGated, lint, format, sw, ch, size });
  if (violations.length > 0) {
    refuse(
      'the new tracked gated file(s) would raise ceiling row(s) — new files must be clean:\n' +
        violations.map((line) => `  - ${line}`).join('\n') +
        '\n  Fix the new file(s) and re-run'
    );
  }

  const newRows = buildFileRecords({ scope: newGated, lint, format });
  const files = {};
  for (const file of measured.gated) {
    files[file] = own(doc.files, file) ? doc.files[file] : newRows[file];
  }
  const tally = scopeTally(newGated, lint);
  doc.generatedAt = new Date().toISOString();
  doc.invocation = {
    ...doc.invocation,
    linted: doc.invocation.linted + (newGated.length - tally.notLinted.length)
  };
  doc.scope = {
    ...doc.scope,
    dirs: deriveScopeDirs(measured.gated),
    silentWarning: {
      ...doc.scope.silentWarning,
      scannedFiles: doc.scope.silentWarning.scannedFiles + (sw?.scannedFiles ?? 0)
    }
  };
  doc.shadow = {
    ...doc.shadow,
    scopeDirs: shadowScopeDirs(measured.shadow),
    measuredFiles: measured.shadow.length,
    eslintFindings: doc.shadow.eslintFindings + shadowTally.findings,
    eslintErrors: doc.shadow.eslintErrors + shadowTally.errors,
    fileSizeOverCap: doc.shadow.fileSizeOverCap + size.partition.shadow.overCap,
    fileSizeExcessLines: doc.shadow.fileSizeExcessLines + size.partition.shadow.excessLines
  };
  doc.files = files;
  writeFileSync(OUT_PATH, serializeArtifactDocument(doc));
  console.error(
    `[--add-new-files] added ${newGated.length} gated row(s) and ${newShadow.length} shadow ` +
      `file(s); ceilings unchanged; wrote ${OUT_REL}`
  );
  return 0;
}
