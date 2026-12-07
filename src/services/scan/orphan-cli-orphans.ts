// src/services/scan/orphan-cli-orphans.ts
//
// The CLI subcommand phase: every `.command('x')` declared in `src/cli/commands`
// that is never referenced from any other file. Top-level parent commands are
// excluded because they are wired through the program constructor.

import { COMMAND_RE, PARENT_COMMANDS } from './orphan-scan-config.js';
import type { CliSubcommandOrphan } from './orphan-types.js';

const CLI_COMMANDS_PREFIX = 'src/cli/commands/';
const INDEX_FILE_SUFFIX = 'index.ts';

/** The subcommands declared in `src/cli/commands`, mapped to their source. */
export type DeclaredCommands = Map<string, { sourceFile: string }>;

export function declaredCommandsOf(
  files: string[],
  fileContents: Map<string, string>
): DeclaredCommands {
  const declared = new Map<string, { sourceFile: string }>();
  const cliFiles = files.filter(
    (file) => file.startsWith(CLI_COMMANDS_PREFIX) && !file.endsWith(INDEX_FILE_SUFFIX)
  );
  for (const rel of cliFiles) {
    const content = fileContents.get(rel);
    if (!content) continue;
    COMMAND_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = COMMAND_RE.exec(content)) !== null) {
      const name = m[1] as string;
      // Top-level commands are wired through `register*Commands(program)`,
      // not through string references.
      if (PARENT_COMMANDS.has(name)) continue;
      declared.set(name, { sourceFile: rel });
    }
  }
  return declared;
}

function commandUsageCounts(
  declared: DeclaredCommands,
  fileContents: Map<string, string>
): Map<string, number> {
  const usage = new Map<string, number>();
  for (const [name, meta] of declared) {
    // Exclude the declaration file itself. A subcommand is "wired" iff its
    // name appears as a string literal in any other file.
    let count = 0;
    for (const [rel, content] of fileContents) {
      if (rel === meta.sourceFile) continue;
      const useRe = new RegExp(`['"]${name}['"]`, 'g');
      const matches = content.match(useRe);
      if (matches) count += matches.length;
    }
    usage.set(name, count);
  }
  return usage;
}

function cliOrphansOf(
  declared: DeclaredCommands,
  usage: Map<string, number>
): CliSubcommandOrphan[] {
  const orphans: CliSubcommandOrphan[] = [];
  for (const [name, meta] of declared) {
    if ((usage.get(name) ?? 0) !== 0) continue;
    orphans.push({
      name,
      sourceFile: meta.sourceFile,
      reason: `declared in ${meta.sourceFile} but not referenced in any other file`
    });
  }
  return orphans;
}

export function findCliSubcommandOrphans(
  declared: DeclaredCommands,
  fileContents: Map<string, string>
): CliSubcommandOrphan[] {
  return cliOrphansOf(declared, commandUsageCounts(declared, fileContents));
}
