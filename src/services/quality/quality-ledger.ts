/**
 * The hash-chained check ledger.
 *
 * Each line is one check record plus the hash of the previous line, so editing
 * any earlier line invalidates every later hash. The gate verifies the chain and
 * the evidence files before it trusts a record; a broken chain is a refusal,
 * never a warning.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { hashValue } from './quality-canonical.js';
import { qualityDir, hashEvidenceFile } from './quality-evidence.js';
import {
  QualityInputError,
  type QualityCheckReport,
  type QualityLedgerEntry,
  type QualityLedgerRecord
} from './quality-types.js';

/* eslint-disable-next-line no-magic-numbers -- sha256 hex length is fixed by the hash algorithm */
const HASH_HEX_LENGTH = 64;

export const GENESIS_HASH = '0'.repeat(HASH_HEX_LENGTH);

export function ledgerPath(projectRoot: string): string {
  return join(qualityDir(projectRoot), 'ledger.jsonl');
}

function entryHash(prevHash: string, record: QualityLedgerRecord): string {
  return hashValue({ prevHash, record });
}

/** Read and verify every line. A missing ledger is reported as `null`. */
export function readLedger(projectRoot: string): QualityLedgerEntry[] | null {
  const file = ledgerPath(projectRoot);
  if (!existsSync(file)) return null;
  const lines = readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0);
  const entries: QualityLedgerEntry[] = [];
  let previous = GENESIS_HASH;
  lines.forEach((line, index) => {
    let parsed: QualityLedgerEntry;
    try {
      parsed = JSON.parse(line) as QualityLedgerEntry;
    } catch (error) {
      throw new QualityInputError(
        'QUALITY_LEDGER_TAMPERED',
        `ledger line ${index + 1} is not valid JSON: ${(error as Error).message}`
      );
    }
    if (parsed.seq !== index) {
      throw new QualityInputError(
        'QUALITY_LEDGER_TAMPERED',
        `ledger line ${index + 1} has seq ${parsed.seq}`
      );
    }
    if (parsed.prevHash !== previous) {
      throw new QualityInputError(
        'QUALITY_LEDGER_TAMPERED',
        `ledger line ${index + 1} does not link to the previous record`
      );
    }
    const expected = entryHash(previous, parsed.record);
    if (parsed.hash !== expected) {
      throw new QualityInputError(
        'QUALITY_LEDGER_TAMPERED',
        `ledger line ${index + 1} record hash does not match its contents`
      );
    }
    entries.push(parsed);
    previous = parsed.hash;
  });
  return entries;
}

/** Verify the evidence file of each record still matches its recorded hash. */
export function verifyLedgerEvidence(
  projectRoot: string,
  entries: readonly QualityLedgerEntry[]
): void {
  for (const entry of entries) {
    if (entry.record.evidenceHash === null || entry.record.evidencePath === null) continue;
    const actual = hashEvidenceFile(projectRoot, entry.record.evidencePath);
    if (actual === null) {
      throw new QualityInputError(
        'QUALITY_LEDGER_TAMPERED',
        `evidence file is missing: ${entry.record.evidencePath}`
      );
    }
    if (actual !== entry.record.evidenceHash) {
      throw new QualityInputError(
        'QUALITY_LEDGER_TAMPERED',
        `evidence file changed after it was recorded: ${entry.record.evidencePath}`
      );
    }
  }
}

/** Append one record, refusing when the existing chain does not verify. */
export function appendLedger(projectRoot: string, record: QualityLedgerRecord): QualityLedgerEntry {
  const existing = readLedger(projectRoot) ?? [];
  const previous = existing.at(-1)?.hash ?? GENESIS_HASH;
  const entry: QualityLedgerEntry = {
    seq: existing.length,
    prevHash: previous,
    record,
    hash: entryHash(previous, record)
  };
  const file = ledgerPath(projectRoot);
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify(entry)}\n`, 'utf8');
  return entry;
}

/** The newest record for one release/check/stage triple. */
export function latestRecord(
  entries: readonly QualityLedgerEntry[],
  releaseId: string,
  checkId: string,
  stage: string
): QualityLedgerEntry | null {
  let found: QualityLedgerEntry | null = null;
  for (const entry of entries) {
    const record = entry.record;
    if (record.releaseId !== releaseId) continue;
    if (record.checkId !== checkId) continue;
    if (record.stage !== stage) continue;
    found = entry;
  }
  return found;
}

/** Build the record a check writes after it has written its evidence. */
export function ledgerRecordFor(input: {
  readonly report: QualityCheckReport;
  readonly commit: string;
  readonly buildId: string;
  readonly owner: string;
  readonly evidencePath: string;
  readonly evidenceHash: string;
}): QualityLedgerRecord {
  return {
    releaseId: input.report.releaseId,
    checkId: input.report.checkId,
    version: input.report.version,
    requirementId: input.report.releaseId,
    commit: input.commit,
    buildId: input.buildId,
    stage: input.report.stage,
    status: input.report.status,
    evidencePath: input.evidencePath,
    evidenceHash: input.evidenceHash,
    toolVersion: input.report.toolVersion,
    scopeHash: input.report.scopeHash,
    startedAt: input.report.startedAt,
    finishedAt: input.report.finishedAt,
    owner: input.owner
  };
}
