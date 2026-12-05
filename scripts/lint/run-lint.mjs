#!/usr/bin/env node
/**
 * `pnpm lint` — eslint over the file set the push is actually judged by, in two
 * modes that are deliberately different facts:
 *
 *   default      the whole-repo gate RATCHET. The measured per-file findings are
 *                judged against `.peaks/lint/gate-baseline.json` by the gate's
 *                OWN comparator (`evaluateRatchet` → `judgeFindingsTable`), so
 *                on an unchanged tree this exits 0 exactly when
 *                `node .husky/peaks-gate.mjs repo` holds. A new file with a
 *                finding, or a named row that grows, exits 1 and names the file.
 *   --report     the RAW full-tree report: every finding at every line, with no
 *                comparison to the baseline, exiting 1 on any error-severity
 *                finding and 2 when eslint could not run. `pnpm lint:report`.
 *
 * WHY A SCRIPT AND NOT AN ESLINT COMMAND LINE
 * -------------------------------------------
 * The file list comes from `./lint-file-list.mjs` (the one source of truth both
 * the gate and this command use). A list of ~1700 paths cannot be spelled in a
 * `package.json` script, so this file only batches and reports.
 *
 * Two details are inherited from `.husky/peaks-gate.mjs` because they change the
 * NUMBER, not just the speed:
 *   - `--no-ignore`: the config's `ignorePatterns` is read the .gitignore way, so
 *     without it a same-named directory at any depth is swallowed and reports
 *     "0 findings" without ever being parsed. Safe to combine with an explicit
 *     list precisely because every argument is a FILE.
 *   - the 150-file batch: one eslint process per batch keeps argv under the
 *     Windows command-line limit. CI runs on ubuntu, the dev host is win32.
 *
 * The raw report excludes the same three classes the gate excludes — findings
 * from ruleIds the pinned plugin does not define (config bugs, not debt), files
 * eslint could not parse, and files that belong to no TS project (a hole, not a
 * result). Counting either artifact as lint debt would let a config bug inflate
 * the number a developer is told to fix. The ratchet mode inherits the same
 * classification from the gate's `runEslint`, because the comparison must see
 * the numbers the gate sees.
 */
import { execFileSync } from 'node:child_process';
import { baseline, rel, ROOT } from '../../.husky/gate/context.mjs';
import { COVERAGE_GAP, isPhantom, runEslint } from '../../.husky/gate/eslint.mjs';
import { summarizeLintVerdicts } from '../../.husky/gate/findings-table.mjs';
import { lintFileList } from './lint-file-list.mjs';
import { evaluateRatchet } from './lint-ratchet.mjs';

const ESLINT_CONFIG = 'config/eslint/.peaks-rules.cjs';
const ESLINT_BIN = 'node_modules/eslint/bin/eslint.js';
const BATCH = 150; // keep argv well under the Windows command-line limit
// 512 MB — the same ceiling `.husky/peaks-gate.mjs` gives its eslint runs. The
// option exists so a big JSON report cannot kill the child mid-read and leave
// this script reporting nothing; the report for one batch is a few hundred KB.
const MAX_BUFFER_BYTES = 536870912;

/**
 * One eslint process over one batch, JSON on stdout (RAW report path only).
 *
 * The CLI is used rather than the Node API on purpose: the coverage-gap message
 * only takes this shape through the CLI (`inferSingleRun`), and the gate's
 * classifier keys on it. A second spelling of the same rule would drift.
 */
function eslintBatch(files) {
  let raw;
  try {
    raw = execFileSync(
      'node',
      [ESLINT_BIN, '--config', ESLINT_CONFIG, '--no-ignore', '--format', 'json', ...files],
      {
        cwd: ROOT,
        encoding: 'utf8',
        maxBuffer: MAX_BUFFER_BYTES,
        windowsHide: true
      }
    );
  } catch (err) {
    // eslint exits 1 whenever findings exist; the JSON report is still on stdout.
    raw = err.stdout ?? '';
    if (!raw.trim()) {
      // No report at all means eslint did not run (bad config, crash). Saying
      // "0 findings" here would be the one exit path that lies.
      console.error(`peaks-lint: eslint could not run over ${files.length} file(s).`);
      console.error(String(err.stderr ?? err.message).trim());
      process.exit(2);
    }
  }
  return raw.trim() ? JSON.parse(raw) : [];
}

/** The classes the baseline distinguishes, for one file's messages (RAW path). */
function classify(messages) {
  const fatal = messages.filter((m) => m.fatal);
  const real = messages.filter((m) => !m.fatal && !isPhantom(m));
  const coverageGap = fatal.length > 0 && fatal.every((m) => COVERAGE_GAP.test(m.message));
  return {
    real,
    findings: real.length,
    errors: real.filter((m) => m.severity === 2).length,
    phantom: messages.length - fatal.length - real.length,
    coverageGap,
    syntaxError: fatal.length > 0 && !coverageGap,
    fatalMessage: fatal[0] ? fatal[0].message.split('\n')[0] : ''
  };
}

/** The RAW full-tree report: every finding, judged against nothing. */
function runRawReport(files) {
  console.log(
    `peaks-lint: RAW FULL REPORT — ${files.length} file(s), no baseline comparison, ` +
      `--no-ignore, ${BATCH} per eslint process.`
  );
  const linted = [];
  let phantom = 0;
  let coverageGapFiles = 0;
  let syntaxErrorFiles = 0;
  const skipped = [];
  for (let i = 0; i < files.length; i += BATCH) {
    const results = eslintBatch(files.slice(i, i + BATCH));
    const reported = new Set(results.map((r) => rel(r.filePath)));
    for (const file of files.slice(i, i + BATCH)) {
      if (!reported.has(file)) skipped.push(file);
    }
    for (const result of results) {
      const v = classify(result.messages);
      if (v.coverageGap) {
        coverageGapFiles++;
        continue; // a hole is not a lint result
      }
      if (v.syntaxError) {
        syntaxErrorFiles++;
        console.error(`\n${rel(result.filePath)} cannot be parsed: ${v.fatalMessage}`);
        continue;
      }
      if (v.real.length === 0) continue;
      console.log(`\n${rel(result.filePath)}`);
      for (const m of v.real) {
        console.log(
          `  ${m.line}:${m.column}  ${m.severity === 2 ? 'error' : 'warning'}  ${m.message}  ${m.ruleId ?? ''}`.trimEnd()
        );
      }
      linted.push({ findings: v.findings, errors: v.errors });
      phantom += v.phantom;
    }
  }

  // The totals are the shared helper's, not this report's own arithmetic: the
  // raw path classifies per file and then asks the one summary function for
  // findings / errors / warnings, so a second sum cannot disagree with it.
  const totals = summarizeLintVerdicts(linted);
  console.log(
    `\n✖  RAW (no baseline comparison): ${totals.findings} problems ` +
      `(${totals.errors} errors, ${totals.warnings} warnings)`
  );

  // Printed only when non-zero: these are config / coverage numbers, and mixing
  // them into the line above is how a developer ends up "fixing" a rule that does
  // not exist in the pinned plugin.
  const excluded = [
    phantom > 0 ? `${phantom} phantom-rule finding(s)` : null,
    coverageGapFiles > 0 ? `${coverageGapFiles} file(s) belong to no TS project` : null,
    syntaxErrorFiles > 0 ? `${syntaxErrorFiles} unparsable file(s)` : null,
    skipped.length > 0 ? `${skipped.length} file(s) eslint reported nothing about` : null
  ].filter((s) => s !== null);
  if (excluded.length > 0) {
    console.log(`   excluded from the totals above: ${excluded.join(', ')}`);
    for (const file of skipped) console.log(`   not linted: ${file}`);
  }

  process.exit(totals.errors > 0 ? 1 : 0);
}

/** The default mode: the whole-repo gate RATCHET, via the gate's comparator. */
function runRatchet(files) {
  console.log(
    `peaks-lint: whole-repo gate RATCHET — ${files.length} file(s) judged against the per-file ` +
      'rows in .peaks/lint/gate-baseline.json (not a raw finding count).'
  );
  const measured = runEslint(files);
  const missing = files.filter((file) => !measured.has(file));
  if (missing.length > 0) {
    // A file handed to eslint that produced no verdict is a measurement hole,
    // not a clean file. Say so instead of comparing the files that answered.
    console.error(
      `peaks-lint: REFUSING to report a ratchet — eslint reported nothing for ${missing.length} ` +
        `file(s) (first: ${missing[0]}). That is not "0 findings".`
    );
    process.exit(2);
  }

  const verdict = evaluateRatchet({ measured, table: baseline.files });
  console.log(
    `peaks-lint: ${verdict.totals.findings} finding(s), ${verdict.totals.errors} error(s) — ` +
      'derived from the per-file rows.'
  );
  for (const line of verdict.lines) console.log(line);

  if (verdict.exitCode !== 0) {
    console.error(
      `\npeaks-lint: ${verdict.failures.length} file(s) are ABOVE the whole-repo ratchet.\n`
    );
    for (const failure of verdict.failures) console.error(`  ✗ ${failure}`);
    console.error(
      '\nA file the baseline does not name must be clean outright; a named row may only shrink.\n' +
        'The full per-finding report (no comparison) is `pnpm lint:report`.\n'
    );
  } else {
    console.log('peaks-lint: ratchet held — no file is above its baseline row.');
  }
  process.exit(verdict.exitCode);
}

const files = lintFileList();
if (process.argv.includes('--report')) runRawReport(files);
else runRatchet(files);
