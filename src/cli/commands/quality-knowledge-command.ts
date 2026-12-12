/**
 * `peaks quality knowledge check|match` — internal knowledge-base primitives.
 *
 * A miss is NOT-RUN with a plain-language ask; the loader never fabricates a
 * doc, a field or a step. The skills call these; the person never types them.
 */

import type { Command } from 'commander';
import { fail, getErrorMessage, ok } from 'peaks-loop-shared/result';

import { addJsonOption, printResult, type ProgramIO } from '../cli-helpers.js';
import { loadKnowledge, matchKnowledge } from '../../services/quality/quality-knowledge-load.js';
import type { KnowledgeReport } from '../../services/quality/quality-knowledge-types.js';

type CommonOptions = { project?: string; json?: boolean; dir?: string };
type MatchOptions = CommonOptions & { scenario?: string };

function projectRoot(options: CommonOptions): string {
  return options.project ?? process.cwd();
}

function summaryOf(report: KnowledgeReport): unknown {
  return {
    status: report.status,
    root: report.root,
    docs: report.docs.map((doc) => ({ path: doc.path, title: doc.title, kind: doc.kind })),
    gaps: report.gaps
  };
}

function runCheck(io: ProgramIO, options: CommonOptions): void {
  const asJson = options.json ?? false;
  const report = loadKnowledge({ projectRoot: projectRoot(options), knowledgeDir: options.dir });
  if (report.status === 'ready') {
    printResult(io, ok('quality.knowledge.check', summaryOf(report)), asJson);
    process.exitCode = 0;
    return;
  }
  const message = report.gaps[0]?.ask ?? 'the knowledge base is not ready';
  printResult(
    io,
    fail('quality.knowledge.check', 'QUALITY_KNOWLEDGE_NOT_RUN', message, summaryOf(report)),
    asJson
  );
  process.exitCode = 2;
}

function runMatch(io: ProgramIO, options: MatchOptions): void {
  const asJson = options.json ?? false;
  const report = loadKnowledge({ projectRoot: projectRoot(options), knowledgeDir: options.dir });
  const match = matchKnowledge(report, options.scenario ?? '');
  if (match.status === 'ready') {
    printResult(
      io,
      ok('quality.knowledge.match', {
        status: match.status,
        keywords: match.keywords,
        matched: match.matched.map((doc) => ({
          path: doc.path,
          title: doc.title,
          kind: doc.kind,
          sections: doc.sections.map((section) => section.heading)
        })),
        gaps: match.gaps
      }),
      asJson
    );
    process.exitCode = 0;
    return;
  }
  const message = match.gaps[0]?.ask ?? 'no knowledge matches the scenario';
  printResult(
    io,
    fail('quality.knowledge.match', 'QUALITY_KNOWLEDGE_NOT_RUN', message, {
      status: match.status,
      keywords: match.keywords,
      matched: [],
      gaps: match.gaps
    }),
    asJson
  );
  process.exitCode = 2;
}

export function registerKnowledgeCommands(quality: Command, io: ProgramIO): void {
  const knowledge = quality
    .command('knowledge')
    .description('Internal test knowledge-base loader and matcher (skills call this)');

  addJsonOption(
    knowledge
      .command('check')
      .description('Validate the index and every routed knowledge doc')
      .option('--dir <path>', 'knowledge directory (default: .peaks/quality/knowledge)')
      .option('--project <path>', 'target project root (default: cwd)')
  ).action((options: CommonOptions) => {
    try {
      runCheck(io, options);
    } catch (error) {
      printResult(
        io,
        fail('quality.knowledge.check', 'QUALITY_KNOWLEDGE_ERROR', getErrorMessage(error), {
          status: 'not-run'
        }),
        options.json ?? false
      );
      process.exitCode = 2;
    }
  });

  addJsonOption(
    knowledge
      .command('match')
      .description('Resolve a scenario keyword through index.md to its docs')
      .requiredOption('--scenario <text>', 'scenario text to match')
      .option('--dir <path>', 'knowledge directory (default: .peaks/quality/knowledge)')
      .option('--project <path>', 'target project root (default: cwd)')
  ).action((options: MatchOptions) => {
    try {
      runMatch(io, options);
    } catch (error) {
      printResult(
        io,
        fail('quality.knowledge.match', 'QUALITY_KNOWLEDGE_ERROR', getErrorMessage(error), {
          status: 'not-run'
        }),
        options.json ?? false
      );
      process.exitCode = 2;
    }
  });
}
