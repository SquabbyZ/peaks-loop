// src/services/scan/orphan-format.ts
//
// Renders an OrphanReport as the markdown section the RD/QA workflow reads.
// Each kind gets one heading, its capped list, and a remainder line.

import type { OrphanReport } from './orphan-types.js';

function sliceForDisplay<T>(items: T[], max: number): T[] {
  return items.slice(0, Number.isFinite(max) ? max : items.length);
}

function renderHeader(report: OrphanReport): string[] {
  return [
    '## Orphan inventory',
    '',
    `**Project:** ${report.projectRoot}`,
    `**Generated:** ${report.scannedAt}`,
    `**Scope:** ${report.scope}${report.strict ? ' (strict)' : ''}`,
    `**Counts:** export=${report.counts.export} import=${report.counts.import} cliSubcommand=${report.counts.cliSubcommand} docEndpoint=${report.counts.docEndpoint}`,
    ''
  ];
}

function renderExportSection(report: OrphanReport, max: number): string[] {
  const items = report.exportOrphans;
  const shown = sliceForDisplay(items, max);
  const lines = [
    `### Export orphans (declared but no in-repo importer) (${report.counts.export})`,
    ''
  ];
  for (const e of shown) {
    lines.push(`- \`${e.sourceFile}:${e.line}\` — \`${e.name}\` (${e.kind})`);
  }
  if (items.length > shown.length) {
    lines.push(`- ... and ${items.length - shown.length} more`);
  }
  return lines;
}

function renderImportSection(report: OrphanReport, max: number): string[] {
  const items = report.importOrphans;
  const shown = sliceForDisplay(items, max);
  const lines = [`### Import orphans (working-tree diff focus) (${report.counts.import})`, ''];
  for (const e of shown) {
    lines.push(
      `- \`${e.importer}:${e.line}\` imports \`${e.symbol}\` from \`${e.importedFrom}\` (not exported)`
    );
  }
  if (items.length > shown.length) {
    lines.push(`- ... and ${items.length - shown.length} more`);
  }
  return lines;
}

function renderCliSection(report: OrphanReport, max: number): string[] {
  const items = report.cliSubcommandOrphans;
  const shown = sliceForDisplay(items, max);
  const lines = [
    `### CLI subcommand orphans (declared but only used at declaration site) (${report.counts.cliSubcommand})`,
    ''
  ];
  for (const e of shown) {
    lines.push(`- \`peaks ${e.name}\` declared in \`${e.sourceFile}\` — ${e.reason}`);
  }
  if (items.length > shown.length) {
    lines.push(`- ... and ${items.length - shown.length} more`);
  }
  return lines;
}

function renderDocSection(report: OrphanReport, max: number): string[] {
  const items = report.docEndpointOrphans;
  const shown = sliceForDisplay(items, max);
  const lines = [
    `### Doc endpoint orphans (tech-doc declares; codebase lacks) (${report.counts.docEndpoint})`,
    ''
  ];
  for (const e of shown) {
    lines.push(`- \`${e.endpoint}\` declared in \`${e.declaredIn}\` — not implemented in src/`);
  }
  if (items.length > shown.length) {
    lines.push(`- ... and ${items.length - shown.length} more`);
  }
  return lines;
}

export function formatOrphanMarkdown(
  report: OrphanReport,
  opts: { maxPerKind?: number } = {}
): string {
  const max = opts.maxPerKind ?? Number.POSITIVE_INFINITY;
  const lines = [
    ...renderHeader(report),
    ...renderExportSection(report, max),
    '',
    ...renderImportSection(report, max),
    '',
    ...renderCliSection(report, max),
    '',
    ...renderDocSection(report, max),
    ''
  ];
  return lines.join('\n');
}
