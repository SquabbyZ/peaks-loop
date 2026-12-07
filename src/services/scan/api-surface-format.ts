/**
 * Markdown rendering for the API-surface report. Re-exported by
 * `api-surface-service.ts` so the public import path is unchanged.
 */

import type { ApiSurfaceReport, CliEntry, ServiceEntry } from './api-surface-types.js';

export function formatApiSurfaceMarkdown(
  report: ApiSurfaceReport,
  opts: {
    maxPerKind?: number;
    truncatedCounts?: { cli: number; service: number; type: number; constant: number };
  } = {}
): string {
  const truncated = opts.truncatedCounts;
  const lines = renderReportHeader(report);

  const sections: Array<[string, number, (n: string) => string]> = [
    ['CLI subcommands', report.counts.cli, (n) => `\`peaks ${n}\``],
    ['Service exports', report.counts.service, (n) => `\`${n}\``],
    ['Public types', report.counts.type, (n) => `\`${n}\``],
    ['Module constants', report.counts.constant, (n) => `\`${n}\``]
  ];

  const arrays = [report.cli, report.service, report.type, report.constant];
  const trunc = truncated
    ? [
        truncated.cli - report.cli.length,
        truncated.service - report.service.length,
        truncated.type - report.type.length,
        truncated.constant - report.constant.length
      ]
    : [0, 0, 0, 0];

  for (let i = 0; i < sections.length; i++) {
    const [title, count, fmt] = sections[i] as [string, number, (n: string) => string];
    const arr = arrays[i] as Array<{
      name: string;
      sourceFile?: string;
      kind?: string;
      description?: string;
    }>;
    const more = trunc[i] as number;
    lines.push(`### ${title} (${count})`);
    lines.push('');
    for (const entry of arr) {
      lines.push(formatEntryLine(title, entry, fmt));
    }
    if (more > 0) {
      lines.push(`- ... and ${more} more`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

function renderReportHeader(report: ApiSurfaceReport): string[] {
  return [
    '## API surface inventory',
    '',
    `**Project:** ${report.projectRoot}`,
    `**Generated:** ${report.scannedAt}`,
    `**Counts:** cli=${report.counts.cli} service=${report.counts.service} type=${report.counts.type} constant=${report.counts.constant}`,
    ''
  ];
}

function formatEntryLine(
  title: string,
  entry: { name: string; sourceFile?: string; kind?: string; description?: string },
  fmt: (n: string) => string
): string {
  if (title === 'CLI subcommands') {
    const e = entry as CliEntry;
    return `- ${fmt(e.name)} — ${e.description}`;
  }
  if (title === 'Service exports') {
    const e = entry as ServiceEntry;
    return `- \`${e.sourceFile}:${e.name}\` — ${e.isAsync ? 'async ' : ''}${e.kind}`;
  }
  const e = entry as { name: string; sourceFile: string; kind?: string };
  return `- ${fmt(e.name)} — \`${e.kind ?? 'const'}\` (from \`${e.sourceFile}\`)`;
}
