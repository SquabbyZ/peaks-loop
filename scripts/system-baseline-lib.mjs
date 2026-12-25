/**
 * Pure helpers behind `scripts/system-baseline.mjs`.
 *
 * No fs, process, clock or network here: the CLI owns measurement and file I/O;
 * this module turns metrics and a capacity budget into a verdict plus the two
 * deterministic views (stable pretty JSON and readable markdown, no timestamps).
 */

const BUDGET_METRICS = [
  {
    label: 'capabilities.registered',
    path: ['capabilities', 'registered'],
    read: (m) => m.capabilities.registered
  },
  {
    label: 'capabilities.unreferenced',
    path: ['capabilities', 'unreferenced'],
    read: (m) => m.capabilities.unreferenced
  },
  {
    label: 'skills.topLevel',
    path: ['skills', 'topLevel'],
    read: (m) => m.skillTopLevel
  },
  {
    label: 'skills.skillDocs',
    path: ['skills', 'skillDocs'],
    read: (m) => m.skillDocs
  },
  {
    label: 'skills.referenceDocs',
    path: ['skills', 'referenceDocs'],
    read: (m) => m.referenceDocs
  },
  {
    label: 'docs.backlogArchives',
    path: ['docs', 'backlogArchives'],
    read: (m) => m.backlogArchives
  }
];

const METRIC_ROWS = [
  ['trackedFiles', (m) => m.trackedFiles],
  ['srcTsFiles', (m) => m.srcTsFiles],
  ['testFiles', (m) => m.testFiles],
  ['skillTopLevel', (m) => m.skillTopLevel],
  ['skillDocs', (m) => m.skillDocs],
  ['referenceDocs', (m) => m.referenceDocs],
  ['backlogArchives', (m) => m.backlogArchives],
  ['adrFiles', (m) => m.adrFiles],
  ['capabilities.registered', (m) => m.capabilities.registered],
  ['capabilities.referenced', (m) => m.capabilities.referenced],
  ['capabilities.unreferenced', (m) => m.capabilities.unreferenced],
  ['concurrencySkills', (m) => m.concurrencySkills],
  ['loopHygieneSkills', (m) => m.loopHygieneSkills],
  ['browserEvidenceDocs', (m) => m.browserEvidenceDocs]
];

function readCeiling(ceilings, path) {
  let value = ceilings;
  for (const key of path) {
    if (value === null || typeof value !== 'object') return null;
    value = value[key];
  }
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Compare every budgeted metric against its ceiling. A metric exceeds its
 * ceiling when its value is strictly above it; a missing ceiling is a breach.
 *
 * @param {Record<string, any>} metrics measured metrics
 * @param {{ ceilings?: Record<string, any> } | null | undefined} budget parsed budget
 * @returns {{ ok: boolean, rows: Array<{ metric: string, value: number, ceiling: number | null, status: string }>, breaches: Array<{ metric: string, value: number, ceiling: number | null }> }}
 */
export function evaluateBudget(metrics, budget) {
  const ceilings = budget?.ceilings;
  const rows = [];
  const breaches = [];
  for (const entry of BUDGET_METRICS) {
    const ceiling = readCeiling(ceilings, entry.path);
    const value = entry.read(metrics);
    if (ceiling === null) {
      rows.push({ metric: entry.label, value, ceiling: null, status: 'invalid' });
      breaches.push({ metric: entry.label, value, ceiling: null });
      continue;
    }
    const exceeded = value > ceiling;
    rows.push({ metric: entry.label, value, ceiling, status: exceeded ? 'exceeded' : 'ok' });
    if (exceeded) breaches.push({ metric: entry.label, value, ceiling });
  }
  return { ok: breaches.length === 0, rows, breaches };
}

/** One line per breach, each naming the metric, its value and its ceiling. */
export function formatBreaches(breaches) {
  return breaches
    .map((breach) =>
      breach.ceiling === null
        ? `${breach.metric}: no numeric ceiling in the budget file (measured ${breach.value})`
        : `${breach.metric}: ${breach.value} exceeds ceiling ${breach.ceiling} (by ${breach.value - breach.ceiling})`
    )
    .join('\n');
}

/** The JSON document written to `.peaks/docs/system-baseline.json`. */
export function buildBaselineDocument(version, metrics, budget) {
  const evaluation = evaluateBudget(metrics, budget);
  return {
    version,
    metrics,
    budget: {
      version: budget?.version ?? null,
      usage: evaluation.rows
    }
  };
}

/** Stable pretty JSON with a trailing newline, so `--check` can compare bytes. */
export function renderBaselineJson(version, metrics, budget) {
  return `${JSON.stringify(buildBaselineDocument(version, metrics, budget), null, 2)}\n`;
}

/** Readable tables for `.peaks/docs/system-baseline.md`. */
export function renderBaselineMarkdown(version, metrics, budget) {
  const evaluation = evaluateBudget(metrics, budget);
  const lines = [
    '# peaks-loop system baseline',
    '',
    `- Version: \`${version}\``,
    `- Budget file: \`.peaks/system-baseline-budget.json\` (version ${budget?.version ?? 'unknown'})`,
    '',
    '## Metrics',
    '',
    '| Metric | Value |',
    '|---|---:|',
    ...METRIC_ROWS.map(([label, read]) => `| ${label} | ${read(metrics)} |`),
    '',
    '## Budget usage',
    '',
    '| Budget metric | Value | Ceiling | Status |',
    '|---|---:|---:|---|',
    ...evaluation.rows.map(
      (row) => `| ${row.metric} | ${row.value} | ${row.ceiling ?? 'missing'} | ${row.status} |`
    ),
    '',
    '## Note',
    '',
    'Generated by `node scripts/system-baseline.mjs --write` and verified by `node scripts/system-baseline.mjs --check`. It is deterministic: no timestamp is stored, so an unchanged tree produces identical bytes.',
    '',
    'The tracked population comes from `git ls-files`. New files must be staged or declared with `git add -N` before running the baseline, because `git ls-files` is the canonical population.',
    '',
    'Capability counts come from `scripts/audit-capability-usage.mjs`; the run fails closed when that audit fails or reports `matcher: SUSPECT`. Duplicate-copy counters are measured from files on disk under `skills/`.',
    '',
    'A metric above its ceiling fails both `--write` and `--check`. Ceilings live in `.peaks/system-baseline-budget.json` and are changed only by a reviewed edit; the tool never raises them.',
    ''
  ];
  return lines.join('\n');
}
