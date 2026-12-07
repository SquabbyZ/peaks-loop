/**
 * peaks security-audit * CLI surface — independent security audit skill
 * driver. Per slice v2.12.0 (Group A, Tier 2). Decouples security
 * review from peaks-rd's 5-way fan-out's `security-reviewer` slot.
 *
 * Subcommands:
 *   - `peaks security-audit detect` — JSON envelope describing the
 *     5-state security-audit runtime (ready / handoff-missing /
 *     template-missing / dispatch-failed / envelope-malformed).
 *     Mirrors the ECC bridge detect semantics.
 *   - `peaks security-audit run` — runs the full pipeline:
 *     detect → read handoff + template → write audit artifact to
 *     `.peaks/_runtime/<sid>/audit/security-<rid>.md`. Reads the
 *     envelope JSON from --envelope file or stdin.
 *
 * The actual LLM-in-loop judgement is NOT in this CLI — the parent
 * LLM (peaks-security-audit skill prompt) is the judgement core.
 * This CLI is the I/O + validation shell, mirroring the ecc-bridge
 * pattern (slice 7 Group D).
 */
import type { Command } from 'commander';
import { addJsonOption, type ProgramIO } from '../cli-helpers.js';
import { runSecurityAuditDetect, type DetectOptions } from './security-audit-command-detect.js';
import { runSecurityAuditRun, type RunOptions } from './security-audit-command-run.js';

export function registerSecurityAuditCommands(program: Command, io: ProgramIO): void {
  const securityAudit = program
    .command('security-audit', { hidden: true })
    .description(
      'Independent security audit skill driver. Reads the immutable peaks-prd handoff (sha256-locked) + the project-level security-template.md, then writes a structured security-<rid>.md artifact. Decoupled from peaks-rd 5-way fan-out per slice v2.12.0 (Group A, Tier 2). See skills/bee/peaks-security-audit/SKILL.md for the full workflow.'
    );

  addJsonOption(
    securityAudit
      .command('detect')
      .description(
        'Read-only probe: returns the 5-state security-audit runtime as a JSON envelope (ready / handoff-missing / template-missing / dispatch-failed / envelope-malformed). The peaks-security-audit skill calls this first to decide whether to invoke `run`. Mirrors the ECC bridge detect semantics.'
      )
      .option('--rid <rid>', 'request id (e.g. 2026-06-27-v2-12-...)')
      .option('--sid <sid>', 'session id (e.g. 2026-06-27-session-...)')
      .option('--project <path>', 'project root (default: cwd)')
  ).action((options: DetectOptions) => runSecurityAuditDetect(io, options));

  addJsonOption(
    securityAudit
      .command('run')
      .description(
        'Run the full security-audit pipeline: detect → read handoff + template → write audit artifact to `.peaks/_runtime/<sid>/audit/security-<rid>.md`. Reads the envelope JSON from --envelope <path> or stdin. The peaks-security-audit skill emits the envelope; this CLI validates the shape via isSecurityAuditEnvelope and writes the artifact. Exits 0 on success, 1 on any failure mode (detection, validation, or write).'
      )
      .option('--rid <rid>', 'request id (e.g. 2026-06-27-v2-12-...)')
      .option('--sid <sid>', 'session id (e.g. 2026-06-27-session-...)')
      .option('--project <path>', 'project root (default: cwd)')
      .option(
        '--envelope <path>',
        'path to envelope JSON file; "-" reads from stdin (default: stdin)'
      )
      .option(
        '--judged <paths...>',
        'project-relative paths this audit judged; written into the artifact as the declaration the rd:qa-handoff gate reads back. Not enforced by the parser: an empty or unhashable list is refused by the run itself, which exits 1 and writes nothing.'
      )
  ).action((options: RunOptions) => runSecurityAuditRun(io, options));
}
