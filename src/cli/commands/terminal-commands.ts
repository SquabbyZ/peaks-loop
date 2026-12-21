// `peaks terminal` — discover the Claude terminals working in one project and
// claim a named resource so only one terminal owns it at a time.
//
// Discovery is read-only: it merges the per-caller bindings, session metadata,
// presence leases and claim files. A claim is a locked file under
// `.peaks/_runtime/terminal-claims/`; a different holder is refused until the
// claim expires or `--take-over` is passed.

import type { Command } from 'commander';
import { fail, ok } from 'peaks-loop-shared/result';

import { addJsonOption, getErrorMessage, printResult, type ProgramIO } from '../cli-helpers.js';
import { resolveCanonicalProjectRoot } from '../../services/config/config-service.js';
import {
  claimTerminalKey,
  describeHolder,
  releaseTerminalClaim,
  type ClaimResult,
  type ReleaseResult,
  type TerminalClaim
} from '../../services/terminal/terminal-claim-store.js';
import { discoverTerminals } from '../../services/terminal/terminal-discovery.js';

interface TerminalListOptions {
  project?: string;
  all?: boolean;
  json?: boolean;
}

interface TerminalClaimOptions {
  project?: string;
  ttl?: string;
  takeOver?: boolean;
  json?: boolean;
}

interface TerminalReleaseOptions {
  project?: string;
  json?: boolean;
}

function claimData(claim: TerminalClaim): Record<string, unknown> {
  return {
    key: claim.key,
    holder: claim.holder,
    claimedAt: claim.claimedAt,
    renewedAt: claim.renewedAt,
    expiresAt: claim.expiresAt,
    ...(claim.takenOverFrom !== undefined ? { takenOverFrom: claim.takenOverFrom } : {})
  };
}

function handleList(io: ProgramIO, options: TerminalListOptions): void {
  const json = options.json === true;
  try {
    const projectRoot = resolveCanonicalProjectRoot(options.project ?? process.cwd());
    const result = discoverTerminals(projectRoot, { includeAll: options.all === true });
    const { warnings, ...data } = result;
    printResult(io, ok('terminal.list', data, [...warnings]), json);
  } catch (error) {
    printResult(
      io,
      fail('terminal.list', 'TERMINAL_LIST_FAILED', getErrorMessage(error), {}),
      json
    );
    process.exitCode = 1;
  }
}

function claimFailure(
  result: Extract<ClaimResult, { ok: false }>,
  key: string
): {
  code: string;
  nextActions: string[];
  data: Record<string, unknown>;
} {
  const existing = result.existing;
  const data: Record<string, unknown> = {
    key,
    ...(existing !== undefined ? { existing: claimData(existing) } : {})
  };
  switch (result.code) {
    case 'CONFLICT':
      return {
        code: 'TERMINAL_CLAIM_CONFLICT',
        data,
        nextActions: [
          `Claim held by ${existing !== undefined ? describeHolder(existing.holder) : 'another terminal'} until ${existing?.expiresAt ?? 'expiry'}; retry after expiry or pass --take-over.`
        ]
      };
    case 'INVALID_KEY':
      return {
        code: 'TERMINAL_CLAIM_INVALID_KEY',
        data,
        nextActions: ['Use 1-80 letters, digits, ".", "_" or "-", starting with a letter or digit.']
      };
    case 'INVALID_TTL':
      return {
        code: 'TERMINAL_CLAIM_INVALID_TTL',
        data,
        nextActions: ['Pass a positive integer --ttl in seconds (maximum 604800).']
      };
    case 'CORRUPT':
      return {
        code: 'TERMINAL_CLAIM_CORRUPT',
        data,
        nextActions: [`Inspect or remove the malformed claim file outside the lock: ${result.path}`]
      };
    default:
      return { code: 'TERMINAL_CLAIM_FAILED', data, nextActions: [] };
  }
}

function handleClaim(io: ProgramIO, key: string, options: TerminalClaimOptions): void {
  const json = options.json === true;
  try {
    const projectRoot = resolveCanonicalProjectRoot(options.project ?? process.cwd());
    const ttlSeconds = options.ttl === undefined ? undefined : Number(options.ttl);
    const result = claimTerminalKey(projectRoot, key, {
      ...(ttlSeconds !== undefined ? { ttlSeconds } : {}),
      ...(options.takeOver === true ? { takeOver: true } : {})
    });
    if (result.ok) {
      printResult(
        io,
        ok('terminal.claim', { key, outcome: result.outcome, claim: claimData(result.claim) }),
        json
      );
      return;
    }
    const failure = claimFailure(result, key);
    printResult(
      io,
      fail('terminal.claim', failure.code, result.message, failure.data, failure.nextActions),
      json
    );
    process.exitCode = 1;
  } catch (error) {
    printResult(
      io,
      fail('terminal.claim', 'TERMINAL_CLAIM_FAILED', getErrorMessage(error), { key }),
      json
    );
    process.exitCode = 1;
  }
}

function releaseFailure(
  result: Extract<ReleaseResult, { ok: false }>,
  key: string
): {
  code: string;
  nextActions: string[];
  data: Record<string, unknown>;
} {
  const existing = result.existing;
  const data: Record<string, unknown> = {
    key,
    ...(existing !== undefined ? { existing: claimData(existing) } : {})
  };
  if (result.code === 'NOT_FOUND') {
    return { code: 'TERMINAL_CLAIM_NOT_FOUND', data, nextActions: [] };
  }
  if (result.code === 'NOT_HELD') {
    return {
      code: 'TERMINAL_CLAIM_NOT_HELD',
      data,
      nextActions: [
        'Only the terminal that holds a claim can release it; pass --take-over on `claim` to take ownership.'
      ]
    };
  }
  return { code: 'TERMINAL_CLAIM_FAILED', data, nextActions: [] };
}

function handleRelease(io: ProgramIO, key: string, options: TerminalReleaseOptions): void {
  const json = options.json === true;
  try {
    const projectRoot = resolveCanonicalProjectRoot(options.project ?? process.cwd());
    const result = releaseTerminalClaim(projectRoot, key);
    if (result.ok) {
      printResult(io, ok('terminal.release', { key, released: true }), json);
      return;
    }
    const failure = releaseFailure(result, key);
    printResult(
      io,
      fail('terminal.release', failure.code, result.message, failure.data, failure.nextActions),
      json
    );
    process.exitCode = 1;
  } catch (error) {
    printResult(
      io,
      fail('terminal.release', 'TERMINAL_RELEASE_FAILED', getErrorMessage(error), { key }),
      json
    );
    process.exitCode = 1;
  }
}

export function registerTerminalCommands(program: Command, io: ProgramIO): void {
  const terminal = program
    .command('terminal')
    .description(
      'Discover the Claude terminals working in this project and claim a named resource mutually exclusively (terminal list / claim / release)'
    );

  addJsonOption(
    terminal
      .command('list')
      .description(
        'List discovered terminals (caller binding, session, active skill, last activity) and their claims; --all includes stale sessions'
      )
      .option('--project <path>', 'target project root (defaults to cwd)')
      .option('--all', 'include terminals whose last activity is outside the active window', false)
  ).action((options: TerminalListOptions) => handleList(io, options));

  addJsonOption(
    terminal
      .command('claim <key>')
      .description(
        'Claim a named resource (for example a request id) for this terminal; renews the same holder, refuses a different live holder unless --take-over or the claim expired'
      )
      .option('--project <path>', 'target project root (defaults to cwd)')
      .option('--ttl <seconds>', 'claim lifetime in seconds (default 1800, maximum 604800)')
      .option('--take-over', 'take the claim from another holder or an expired claim', false)
  ).action((key: string, options: TerminalClaimOptions) => handleClaim(io, key, options));

  addJsonOption(
    terminal
      .command('release <key>')
      .description('Release a claim held by this terminal')
      .option('--project <path>', 'target project root (defaults to cwd)')
  ).action((key: string, options: TerminalReleaseOptions) => handleRelease(io, key, options));
}
