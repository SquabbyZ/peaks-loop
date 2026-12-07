// src/services/codegraph/codegraph-exclude-config-read.ts
//
// The read-only boundary adapters of the codegraph exclude reconciler:
// git's tracked-file list, the installed upstream's config glob lists, and
// the read-provenance brand that keeps a hand-built value out of the shared
// input seam. Split out of `codegraph-exclude-reconciler.ts`, which
// re-exports this module's public surface.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { normalizePath } from '../../shared/path-utils.js';
import {
  codegraphConfigSourceFor,
  resolveCodegraphConfigSource,
  type CodegraphConfigModel
} from './codegraph-project-config.js';

/**
 * Buffer `git ls-files` may write before the spawn fails. Generous because a
 * monorepo tracks far more paths than a one-off command expects.
 */
const GIT_LS_FILES_BUFFER_MB = 64;
const BYTES_PER_KB = 1024;
const MAX_GIT_LS_FILES_BUFFER_BYTES = GIT_LS_FILES_BUFFER_MB * BYTES_PER_KB * BYTES_PER_KB;

// `CODEGRAPH_CONFIG_FILENAME` used to live here as the literal `config.json`.
// It is gone: the config's location is a property of the installed upstream,
// not a constant this module can spell — see `codegraph-project-config.ts`.

export type CodegraphExcludeConfig = {
  // Absolute path of the file this config was read from, and whether it was
  // there at all. Both ride on the value so no consumer has to re-derive the
  // source (and re-probe upstream) to name the file it just read.
  readonly configPath: string;
  readonly present: boolean;
  readonly model: CodegraphConfigModel;
  readonly include: readonly string[];
  readonly exclude: readonly string[];
};

// ─────────────────────────────────────────────────────────────────────
// Read provenance — why the shared-input seam refuses a fabricated value
// ─────────────────────────────────────────────────────────────────────

// Code review R4-1. The shared-input seam (perf F1) hands an inspector the
// ALREADY-READ inputs. Before this block, `trackedFiles?: readonly string[]`
// could not tell "field omitted" (read it yourself) from "field supplied as
// `[]`" (silently: nothing is tracked) — and the second one turned a real
// gap into a CLEAN verdict on BOTH axes:
//
//     E(root, { trackedFiles: [] })
//       exclude axis: gap true -> false, trackedSourceCount 1 -> 0, violations [] -> dropped
//       index   axis: includeGap ['scripts/tool.mjs'] -> []
//
// That is a silent false pass inside the guard built to prevent silent false
// passes. Emptiness alone cannot be the discriminator — a repository that
// genuinely tracks nothing has a legitimately EMPTY list, and rejecting that
// would turn `peaks codegraph status` on such a repo from "clean" into a
// spurious warning. Provenance can discriminate, so that is what we key on.
//
// Every value this module's readers produce is marked, non-enumerably, with
// this symbol at the ONE place that owns the readers; the seam accepts only
// marked values. A hand-built `[]` is therefore unreachable at compile time
// (the brand is a required property) AND loud at run time (a JS caller or a
// cast trips the assertion instead of silently reporting clean).
//
// `Symbol.for` rather than `Symbol()` so the mark survives the same module
// being loaded twice (dual ESM/CJS evaluation of a linked package).
const READ_PROVENANCE = Symbol.for('peaks-loop.codegraph.read-provenance');

type ReadProvenance = { readonly [READ_PROVENANCE]: true };

/** A tracked-file list that provably came out of `readTrackedFiles`. */
export type ReadTrackedFiles = readonly string[] & ReadProvenance;

/** A config that provably came out of `readCodegraphExcludeConfig`. */
export type ReadCodegraphExcludeConfig = CodegraphExcludeConfig & ReadProvenance;

// `enumerable: false` on purpose: the mark is provenance, not content. A
// `JSON.stringify`, a spread or a deep-equality assertion over the list must
// not see it, so branding stays invisible to every existing consumer.
function markAsRead<T extends object>(value: T): T & ReadProvenance {
  Object.defineProperty(value, READ_PROVENANCE, {
    value: true,
    enumerable: false,
    configurable: false,
    writable: false
  });

  return value as T & ReadProvenance;
}

// The run-time half of the brand. Reached only by a caller the type system
// could not police (JS, a cast, or a future `as` in a hurry), so it must be
// loud and must say what the silent alternative would have done.
function assertReadProvenance<T extends object>(
  value: T,
  field: string,
  producer: string
): T & ReadProvenance {
  if (!Object.prototype.hasOwnProperty.call(value, READ_PROVENANCE)) {
    throw new Error(
      `codegraph shared inputs: "${field}" did not come from ${producer}(), so it is not a ` +
        'value this module can trust. A hand-built value is indistinguishable from a real read, ' +
        'and an empty one means "nothing is tracked / nothing is admitted" — which reports a ' +
        'real gap as CLEAN on both codegraph axes. Pass the result of ' +
        'readCodegraphProjectInputs(projectRoot) verbatim, or omit the field to read from disk.'
    );
  }

  return value as T & ReadProvenance;
}

// Project-relative paths of every git-tracked file, exactly as
// `git ls-files` reports them. Why git and not an fs walk: the index
// must cover what git tracks (see the anti-fake-green contract in
// `src/services/dispatch/dispatch-sub-agent.ts`), so git is the only
// admissible source of truth.
//
// Throws when `projectRoot` is not inside a git work tree — callers
// decide whether that is fatal; this function never swallows it.
//
// Returns a READ-MARKED list: the seam helpers below accept only marked
// values, so a fabricated `[]` cannot be passed off as this read's result.
export function readTrackedFiles(projectRoot: string): ReadTrackedFiles {
  const stdout = execFileSync('git', ['-C', projectRoot, 'ls-files'], {
    encoding: 'utf8',
    maxBuffer: MAX_GIT_LS_FILES_BUFFER_BYTES,
    windowsHide: true
  });

  return markAsRead(
    stdout
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .map((line) => normalizePath(line))
  );
}

// Exported for S2's repair writer, which re-validates `exclude` on the
// way out so the read and write paths agree on what a valid config is.
export function assertStringArray(
  value: unknown,
  field: string,
  configPath: string
): readonly string[] {
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) {
    throw new Error(`codegraph config ${configPath}: "${field}" must be an array of strings`);
  }

  return value as readonly string[];
}

// Every key of the 1.6.x project config is OPTIONAL: upstream returns an empty
// list for an absent one and only warns-and-skips a wrong-typed one. So a
// hand-authored `codegraph.json` carrying only `exclude` is VALID, and treating
// it as malformed would turn a legitimate project into exit 76. The line is
// kept exact — absent → `[]`, present-but-not-an-array → throw, because
// ignoring the second is how a wrong list survives a gate that reported clean.
export function optionalStringArray(
  value: unknown,
  field: string,
  configPath: string
): readonly string[] {
  return value === undefined ? [] : assertStringArray(value, field, configPath);
}

// Read this project's codegraph config — the file the INSTALLED upstream reads
// (`resolveCodegraphConfigSource`), not a path spelled here — and return just
// the glob lists the reconciler needs, plus the source they came from.
// Read-only, and READ-MARKED (see `readTrackedFiles`).
//
// ABSENCE IS NOT ONE THING — it is read per model:
//
//   - `force-include` (1.6.x): a missing `<root>/codegraph.json` is upstream's
//     own documented ZERO-CONFIG DEFAULT, and its parser returns an empty
//     config for it without throwing. Throwing here WAS the 1.6.2 defect:
//     every freshly initialised project reported `index integrity could not be
//     evaluated` and exited 76, over a config whose absence means "nothing
//     withheld, nothing forced in".
//   - `include-whitelist` (0.7.x): a missing config means the withholding list
//     is unknown, so the read still throws.
//
// A file that EXISTS but does not parse throws in BOTH models: upstream
// degrades a malformed config to the defaults, which is exactly the silent
// pass this gate exists to prevent.
export function readCodegraphExcludeConfig(projectRoot: string): ReadCodegraphExcludeConfig {
  return readCodegraphConfigFrom(projectRoot, resolveCodegraphConfigSource(projectRoot).model);
}

// `readCodegraphExcludeConfig` for a KNOWN model — the same split
// `codegraphConfigSourceFor` makes, for the same reason: the model decides the
// ABSENCE semantics as well as the path, so both arms must be drivable without
// an install of the upstream that selects them.
export function readCodegraphConfigFrom(
  projectRoot: string,
  model: CodegraphConfigModel
): ReadCodegraphExcludeConfig {
  const source = codegraphConfigSourceFor(projectRoot, model);
  const { configPath } = source;

  if (!source.present) {
    if (model === 'force-include') {
      return markAsRead({ configPath, present: false, model, include: [], exclude: [] });
    }

    // `readFileSync` still raises the ENOENT, so the operator-facing message
    // keeps naming the path it looked for, as it always did.
    readFileSync(configPath, 'utf8');
  }

  const parsed: unknown = JSON.parse(readFileSync(configPath, 'utf8'));

  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error(`codegraph config ${configPath}: expected a JSON object`);
  }

  const record = parsed as Record<string, unknown>;

  return markAsRead({
    configPath,
    present: true,
    model,
    include: optionalStringArray(record.include, 'include', configPath),
    exclude: optionalStringArray(record.exclude, 'exclude', configPath)
  });
}

// The two reads that BOTH codegraph integrity axes need: git's tracked
// file list and the config's glob lists. Reading them is the expensive
// part of an inspection (one `git ls-files` spawn plus one config read);
// the pure reconciliation over them is not.
//
// Why this type exists (perf audit F1, measured): `peaks codegraph status`
// and `peaks doctor` each run two integrity axes in ONE process, and
// before this seam existed each axis read the same two inputs itself —
// `GIT_TRACE` showed the `git ls-files` spawn going 1 -> 2 per command,
// with the second spawn, the second config read and the second run of the
// identical 32-glob `include` filter accounting for 61 % of the new cost.
// A caller that has already read them hands them over instead.
//
// It is additive and optional everywhere it is consumed: omit it and the
// reader runs exactly as before.
//
// Both fields are READ-MARKED types, not bare arrays: only a value that came
// out of the readers can be put here (see the provenance block above).
export type CodegraphProjectInputs = {
  readonly trackedFiles: ReadTrackedFiles;
  readonly config: ReadCodegraphExcludeConfig;
};

// Read both shared inputs exactly once, in the one place that owns the
// readers. Callers that need both axes (the CLI, and anything added later)
// should call this and pass the result to each inspector rather than
// letting each inspector read for itself.
export function readCodegraphProjectInputs(projectRoot: string): CodegraphProjectInputs {
  return {
    trackedFiles: readTrackedFiles(projectRoot),
    config: readCodegraphExcludeConfig(projectRoot)
  };
}

// ─────────────────────────────────────────────────────────────────────
// Seam resolution — what each inspector's shared-input seam resolves through
// ─────────────────────────────────────────────────────────────────────

// OMITTED (or `undefined`) always means "read it yourself": that is the
// original, seam-free behaviour and it must stay bit-identical. SUPPLIED
// means "here is a value you already read" — and the only way to prove that
// is the read mark, which is why an unmarked value is refused rather than
// used. An empty marked list is perfectly legal (a repo that tracks nothing
// really does have none); an empty unmarked one is the false clean.
export function resolveSharedTrackedFiles(
  supplied: ReadTrackedFiles | undefined,
  projectRoot: string
): ReadTrackedFiles {
  return supplied === undefined
    ? readTrackedFiles(projectRoot)
    : assertReadProvenance(supplied, 'trackedFiles', 'readTrackedFiles');
}

export function resolveSharedConfig(
  supplied: ReadCodegraphExcludeConfig | undefined,
  projectRoot: string
): ReadCodegraphExcludeConfig {
  return supplied === undefined
    ? readCodegraphExcludeConfig(projectRoot)
    : assertReadProvenance(supplied, 'config', 'readCodegraphExcludeConfig');
}
