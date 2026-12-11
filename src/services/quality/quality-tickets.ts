/**
 * Requirement and bug ticket parsing for a release scope.
 *
 * The source may be a JSON export or a Markdown table. Both readers normalize to
 * the fixed status enums; an unrecognised status or an unreadable source is a
 * refusal, never a guessed classification.
 */

import { existsSync, readFileSync } from 'node:fs';

import { projectPath } from './quality-config.js';
import { normalizeRoute } from './quality-manifest.js';
import {
  QualityInputError,
  type BugTicket,
  type RequirementTicket,
  type TicketRecord
} from './quality-types.js';

/* eslint-disable-next-line no-magic-numbers -- milliseconds per hour is a protocol constant */
const MS_PER_HOUR = 60 * 60 * 1000;

type TicketKind = 'requirement' | 'bug';

const REQUIREMENT_STATUSES = new Set(['accepted', 'unaccepted']);
const BUG_STATUSES = new Set(['open', 'verified', 'closed']);

function normalizeStatus(
  kind: TicketKind,
  raw: string,
  path: string
): RequirementTicket['status'] | BugTicket['status'] {
  const status = raw.trim().toLowerCase();
  const allowed = kind === 'requirement' ? REQUIREMENT_STATUSES : BUG_STATUSES;
  if (!allowed.has(status)) {
    throw new QualityInputError(
      'QUALITY_SCOPE_STATUS_UNKNOWN',
      `${path} carries an unrecognised ${kind} status "${raw}"`
    );
  }
  return status as RequirementTicket['status'] | BugTicket['status'];
}

function splitList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .filter((entry): entry is string => typeof entry === 'string')
      .map((entry) => entry.trim());
  }
  if (typeof value !== 'string') return [];
  return value
    .split(/[,;]+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function parseJsonTickets(kind: TicketKind, parsed: unknown, path: string): TicketRecord[] {
  const list = Array.isArray(parsed)
    ? parsed
    : (() => {
        const root = parsed as Record<string, unknown> | null;
        const key = kind === 'requirement' ? 'requirements' : 'bugs';
        return root?.[key] ?? root?.['tickets'] ?? root?.['items'];
      })();
  if (!Array.isArray(list)) {
    throw new QualityInputError('QUALITY_SCOPE_SOURCE_CORRUPT', `${path} carries no ticket array`);
  }
  return list.map((raw, index) => {
    const entry = (raw ?? {}) as Record<string, unknown>;
    const id = entry['id'];
    const status = entry['status'];
    if (typeof id !== 'string' || typeof status !== 'string') {
      throw new QualityInputError(
        'QUALITY_SCOPE_SOURCE_CORRUPT',
        `${path} ticket[${index}] must carry string id and status`
      );
    }
    return {
      id,
      status: normalizeStatus(kind, status, path),
      routes: splitList(entry['routes']).map(normalizeRoute),
      apis: splitList(entry['apis'] ?? entry['api']),
      updatedAt: typeof entry['updatedAt'] === 'string' ? entry['updatedAt'] : null
    };
  });
}

function tableCells(line: string): string[] {
  const trimmed = line.trim();
  const inner = trimmed.startsWith('|') ? trimmed.slice(1) : trimmed;
  const withoutTail = inner.endsWith('|') ? inner.slice(0, -1) : inner;
  return withoutTail.split('|').map((cell) => cell.trim());
}

function findColumn(header: readonly string[], names: readonly string[]): number {
  return header.findIndex((cell) => names.includes(cell.toLowerCase()));
}

function findHeaderRow(lines: readonly string[]): number {
  return lines.findIndex((line) => {
    if (!line.includes('|')) return false;
    const header = tableCells(line).map((cell) => cell.toLowerCase());
    return header.includes('id') && header.includes('status');
  });
}

type Columns = {
  readonly id: number;
  readonly status: number;
  readonly routes: number;
  readonly apis: number;
  readonly updated: number;
};

function columnsFor(header: readonly string[]): Columns {
  return {
    id: findColumn(header, ['id']),
    status: findColumn(header, ['status']),
    routes: findColumn(header, ['routes', 'route', 'pages', 'page']),
    apis: findColumn(header, ['apis', 'api', 'interfaces']),
    updated: findColumn(header, ['updatedat', 'updated', 'updated at'])
  };
}

function isSeparatorRow(cells: readonly string[]): boolean {
  return cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function routesFor(cells: readonly string[], columns: Columns): string[] {
  return columns.routes === -1 ? [] : splitList(cells[columns.routes] ?? '').map(normalizeRoute);
}

function apisFor(cells: readonly string[], columns: Columns): string[] {
  return columns.apis === -1 ? [] : splitList(cells[columns.apis] ?? '');
}

function updatedFor(cells: readonly string[], columns: Columns): string | null {
  return columns.updated === -1 ? null : (cells[columns.updated] ?? '');
}

function parseRow(
  kind: TicketKind,
  cells: readonly string[],
  columns: Columns,
  path: string
): TicketRecord | null {
  if (isSeparatorRow(cells)) return null;
  const id = cells[columns.id] ?? '';
  const status = cells[columns.status] ?? '';
  if (id.length === 0 && status.length === 0) return null;
  return {
    id,
    status: normalizeStatus(kind, status, path),
    routes: routesFor(cells, columns),
    apis: apisFor(cells, columns),
    updatedAt: updatedFor(cells, columns)
  };
}

function parseMarkdownTickets(kind: TicketKind, text: string, path: string): TicketRecord[] {
  const lines = text.split(/\r?\n/);
  const headerIndex = findHeaderRow(lines);
  if (headerIndex === -1) {
    throw new QualityInputError(
      'QUALITY_SCOPE_SOURCE_CORRUPT',
      `${path} has no id/status table header`
    );
  }
  const header = tableCells(lines[headerIndex] ?? '').map((cell) => cell.toLowerCase());
  const columns = columnsFor(header);
  const tickets: TicketRecord[] = [];
  for (const line of lines.slice(headerIndex + 1)) {
    if (!line.includes('|')) break;
    const row = parseRow(kind, tableCells(line), columns, path);
    if (row !== null) tickets.push(row);
  }
  return tickets;
}

function parseTicketFile(kind: TicketKind, file: string, relativePath: string): TicketRecord[] {
  if (!existsSync(file)) {
    throw new QualityInputError(
      'QUALITY_SCOPE_SOURCE_UNAVAILABLE',
      `${kind} source not found: ${relativePath}`
    );
  }
  const text = readFileSync(file, 'utf8');
  if (text.trim().length === 0) return [];
  try {
    return parseJsonTickets(kind, JSON.parse(text), relativePath);
  } catch (error) {
    if (error instanceof QualityInputError) throw error;
    return parseMarkdownTickets(kind, text, relativePath);
  }
}

function assertFresh(tickets: readonly TicketRecord[], maxAgeHours: number, now: Date): void {
  if (maxAgeHours <= 0) return;
  const limitMs = maxAgeHours * MS_PER_HOUR;
  for (const ticket of tickets) {
    const updated = ticket.updatedAt === null ? NaN : Date.parse(ticket.updatedAt);
    if (!Number.isFinite(updated)) {
      throw new QualityInputError(
        'QUALITY_SCOPE_STALE',
        `ticket ${ticket.id} has no readable updatedAt; the status cannot be trusted`
      );
    }
    if (now.getTime() - updated > limitMs) {
      throw new QualityInputError(
        'QUALITY_SCOPE_STALE',
        `ticket ${ticket.id} was last updated at ${ticket.updatedAt}, older than ${maxAgeHours}h`
      );
    }
  }
}

export function asRequirementTickets(records: readonly TicketRecord[]): RequirementTicket[] {
  return records.map((record) => ({
    id: record.id,
    status: record.status as RequirementTicket['status'],
    routes: record.routes,
    apis: record.apis,
    updatedAt: record.updatedAt
  }));
}

export function asBugTickets(records: readonly TicketRecord[]): BugTicket[] {
  return records.map((record) => ({
    id: record.id,
    status: record.status as BugTicket['status'],
    routes: record.routes,
    apis: record.apis,
    updatedAt: record.updatedAt
  }));
}

export type LoadTicketsInput = {
  readonly projectRoot: string;
  readonly relativePath: string;
  readonly kind: TicketKind;
  readonly maxAgeHours: number;
  readonly now: Date;
};

export function loadTickets(input: LoadTicketsInput): TicketRecord[] {
  const records = parseTicketFile(
    input.kind,
    projectPath(input.projectRoot, input.relativePath),
    input.relativePath
  );
  assertFresh(records, input.maxAgeHours, input.now);
  return records;
}
