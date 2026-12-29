/**
 * `peaks ecc install|status|ls|show` — the ECC read layer.
 *
 * ECC's agent definitions come from the `ecc-universal` npm dependency of
 * `peaks-loop-mut`. `install` copies `<package>/agents/*.md` into the
 * plugin-free dir the LLM reads (`~/.peaks/agents/ecc/`); `status`, `ls` and
 * `show` read that copy. There is no download anywhere in this file: the
 * previous design fetched a GitHub release tarball on the premise that the
 * project was not on npm, and that premise was false (`ecc-universal`
 * `repository.url` is `git+https://github.com/affaan-m/ECC.git`).
 *
 *   - `peaks ecc install` — land/refresh the copy. Idempotent; prunes agents the
 *   - `peaks ecc status` — package version + what landed and when.
 *   - `peaks ecc ls` — the roster with declared name + description (D-009
 *     fallback to filename + first body line when frontmatter is malformed).
 *   - `peaks ecc show <name> [--section H] [--max-lines N]` — the agent body;
 *     this is the Skill-first path the LLM consumes directly.
 *
 * Per the "Enhancement, not new AI CLI" tenet: read-only access plus a local
 * copy. There is no `peaks ecc run`, and no ECC subprocess is spawned.
 */
import type { Command } from 'commander';
import {
  EccSourceError,
  installEccAgents,
  listEccAgents,
  readEccMaterializeManifest,
  readMaterializedAgent
} from 'peaks-loop-mut';
import { addJsonOption, getErrorMessage, printResult, type ProgramIO } from '../cli-helpers.js';
import { fail, ok, type ResultEnvelope } from 'peaks-loop-shared/result';
import { registerEccCodingContextCommand } from './ecc-coding-context-command.js';

type EccShowOptions = { section?: string; maxLines?: string; json?: boolean };

export function registerEccCommands(program: Command, io: ProgramIO): void {
  const ecc = program
    .command('ecc')
    .description(
      'ECC agents from the bundled `ecc-universal` dependency: copy + read-only access for the LLM (no subprocess; no peaks agent run).'
    );

  addJsonOption(
    ecc
      .command('install')
      .description(
        'Copy <node_modules>/ecc-universal/agents/*.md into ~/.peaks/agents/ecc/ (idempotent).'
      )
  ).action((_options: { json?: boolean }) => runEccInstall(io, _options));

  addJsonOption(
    ecc
      .command('status')
      .description('Show the materialized ECC copy: source version, agent list, when it landed.')
  ).action((options: { json?: boolean }) => runEccStatus(io, options));

  addJsonOption(
    ecc
      .command('ls')
      .description(
        'List materialized agents from ~/.peaks/agents/ecc/*.md with parsed frontmatter.'
      )
  ).action((options: { json?: boolean }) => runEccLs(io, options));

  addJsonOption(
    ecc
      .command('show <name>')
      .description('Print agent SKILL.md to stdout (LLM-consumable; Skill-first path).')
      .option(
        '--section <heading>',
        'extract only the named H1 section (# <heading> through next # )'
      )
      .option('--max-lines <n>', 'cap stdout at N lines (default: unlimited)')
  ).action((name: string, options: EccShowOptions) => runEccShow(io, name, options));

  registerEccCodingContextCommand(ecc, io);
}

function runEccInstall(io: ProgramIO, options: { json?: boolean }): void {
  const asJson = options.json === true;
  try {
    const result = installEccAgents();
    const envelope: ResultEnvelope<typeof result> = ok(
      'ecc.install',
      result,
      [],
      [
        `Materialized ${result.materialized.length} ECC agent(s) at ${result.targetDir}`,
        `Source: ecc-universal@${result.packageVersion}`,
        'Inspect with: peaks ecc ls',
        'Consume one agent with: peaks ecc show <name>'
      ]
    );
    printResult(io, envelope, asJson);
  } catch (error: unknown) {
    const missing = error instanceof EccSourceError;
    printResult(
      io,
      fail(
        'ecc.install',
        missing ? 'ECC_PACKAGE_MISSING' : 'ECC_INSTALL_FAILED',
        getErrorMessage(error),
        { source: missing ? error.failure : 'copy-failed' },
        missing
          ? [
              'The `ecc-universal` dependency is not resolvable from this installation.',
              'Reinstall peaks-loop (`npm i -g peaks-loop@latest`) — the ECC agents ship inside that dependency.',
              'A partial or `--ignore-scripts` install can leave the dependency tree incomplete.'
            ]
          : ['Check that ~/.peaks is writable, then re-run `peaks ecc install`.']
      ),
      asJson
    );
    process.exitCode = 1;
  }
}

function runEccStatus(io: ProgramIO, options: { json?: boolean }): void {
  const asJson = options.json === true;
  const manifest = readEccMaterializeManifest();
  if (manifest === null) {
    printResult(
      io,
      fail(
        'ecc.status',
        'NOT_INSTALLED',
        'No materialized ECC agents found. Run `peaks ecc install` first.',
        { installed: false },
        [
          'Run `peaks ecc install` to copy the bundled ecc-universal agents into ~/.peaks/agents/ecc/.'
        ]
      ),
      asJson
    );
    process.exitCode = 1;
    return;
  }
  // `status` reads the copy and reports it. It does not re-probe the package:
  // `manifest.packageVersion` already records which version landed the agents,
  // and probing again would need either a throw that hides the answer or a
  // swallowed error — the second is the class the repository's silent-catch
  // ratchet counts, the first would turn "here is what the LLM can read" into a
  // failure just because a dependency moved.
  printResult(
    io,
    ok(
      'ecc.status',
      manifest,
      [],
      [
        `Materialized from ecc-universal@${manifest.packageVersion}.`,
        'Inspect agents with: peaks ecc ls',
        'Print one agent with: peaks ecc show <name>'
      ]
    ),
    asJson
  );
}

function runEccLs(io: ProgramIO, options: { json?: boolean }): void {
  const asJson = options.json === true;
  const agents = listEccAgents();
  printResult(
    io,
    ok('ecc.ls', { agents }, [], ['Print one with: `peaks ecc show <name>`']),
    asJson
  );
}

function extractEccSection(body: string, section: string): string | null {
  const heading = section.trim();
  const lines = body.split(/\r?\n/);
  const startIdx = lines.findIndex((line) =>
    new RegExp(`^#\\s+${escapeRegExp(heading)}\\s*$`).test(line)
  );
  if (startIdx === -1) return null;
  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (/^#\s+/.test(line)) {
      endIdx = i;
      break;
    }
  }
  return lines.slice(startIdx, endIdx).join('\n');
}

function capEccLines(text: string, maxLines: string | undefined): string {
  if (typeof maxLines === 'string' && maxLines.length > 0) {
    const cap = Number.parseInt(maxLines, 10);
    if (Number.isInteger(cap) && cap > 0) {
      const lines = text.split(/\r?\n/);
      if (lines.length > cap) return lines.slice(0, cap).join('\n');
    }
  }
  return text;
}

function loadEccAgentBody(io: ProgramIO, name: string, options: EccShowOptions): string | null {
  const asJson = options.json === true;
  if (!/^[a-z][a-z0-9-]*$/.test(name)) {
    printResult(
      io,
      fail(
        'ecc.show',
        'INVALID_NAME',
        `agent name must match ^[a-z][a-z0-9-]*$ (got "${name}")`,
        { name },
        ['Run `peaks ecc ls` to see valid agent names.']
      ),
      asJson
    );
    process.exitCode = 1;
    return null;
  }
  const body = readMaterializedAgent(name);
  if (body === null) {
    printResult(
      io,
      fail('ecc.show', 'NOT_FOUND', `agent "${name}" is not in the materialized copy`, { name }, [
        'Run `peaks ecc ls` to see available agents.',
        'Or run `peaks ecc install` to (re-)copy the bundled agents into ~/.peaks/agents/ecc/.'
      ]),
      asJson
    );
    process.exitCode = 1;
    return null;
  }
  return body;
}

function runEccShow(io: ProgramIO, name: string, options: EccShowOptions): void {
  const asJson = options.json === true;
  const body = loadEccAgentBody(io, name, options);
  if (body === null) return;

  let filtered = body;
  if (typeof options.section === 'string' && options.section.length > 0) {
    const sectionBody = extractEccSection(body, options.section);
    if (sectionBody === null) {
      printResult(
        io,
        fail(
          'ecc.show',
          'SECTION_NOT_FOUND',
          `section "# ${options.section.trim()}" not found in ${name}.md`,
          { name, section: options.section.trim() },
          ['Open the file directly to see section names.']
        ),
        asJson
      );
      process.exitCode = 1;
      return;
    }
    filtered = sectionBody;
  }
  filtered = capEccLines(filtered, options.maxLines);

  if (asJson) {
    printResult(io, ok('ecc.show', { name, body: filtered }, [], []), asJson);
    return;
  }
  // Human-readable path: raw SKILL.md body to stdout (LLM-consumable).
  io.stdout(filtered);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
