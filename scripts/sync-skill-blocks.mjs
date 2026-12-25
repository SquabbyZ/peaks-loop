#!/usr/bin/env node
/**
 * Sync the canonical shared blocks into every SKILL.md.
 *
 * Canonical sources: config/skill-blocks/loop-hygiene.md and concurrency.md.
 * Usage: node scripts/sync-skill-blocks.mjs [--check|--write] [--project <path>]
 *
 * --check is the default. Missing markers or headings fail closed: the run
 * prints every error and empties nothing, exiting 1 without writing.
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HYGIENE_START = '<!-- peaks:loop-hygiene';
const HYGIENE_END = '<!-- /peaks:loop-hygiene -->';
const CONCURRENCY_REL = /^skills\/peaks-[^/]+\/SKILL\.md$/;

function usage(message) {
  console.error(`sync-skill-blocks: ${message}`);
  console.error('usage: node scripts/sync-skill-blocks.mjs [--check|--write] [--project <path>]');
  process.exit(2);
}

function parseArgs(argv) {
  let mode = null;
  let project = DEFAULT_ROOT;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--check' || arg === '--write') {
      if (mode !== null) usage(`duplicate mode flag: ${arg}`);
      mode = arg === '--write' ? 'write' : 'check';
    } else if (arg === '--project') {
      const value = argv[index + 1];
      if (value === undefined) usage('--project requires a path');
      project = resolve(value);
      index += 1;
    } else {
      usage(`unknown argument: ${arg}`);
    }
  }
  return { mode: mode ?? 'check', project };
}

function canonicalLines(project, fileName) {
  const local = join(project, 'config', 'skill-blocks', fileName);
  const path = existsSync(local) ? local : join(DEFAULT_ROOT, 'config', 'skill-blocks', fileName);
  if (!existsSync(path)) usage(`canonical source missing: config/skill-blocks/${fileName}`);
  const raw = readFileSync(path, 'utf8');
  return (raw.endsWith('\n') ? raw.slice(0, -1) : raw).split('\n');
}

function skillFiles(root) {
  const skillsDir = join(root, 'skills');
  if (!existsSync(skillsDir)) usage(`skills directory missing: ${skillsDir}`);
  const found = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === 'SKILL.md') found.push(full);
    }
  };
  walk(skillsDir);
  return found.sort();
}

function locateHygiene(lines) {
  const starts = [];
  const ends = [];
  lines.forEach((line, index) => {
    if (line.startsWith(HYGIENE_START)) starts.push(index);
    if (line === HYGIENE_END) ends.push(index);
  });
  if (starts.length === 0) return { error: 'missing loop-hygiene start marker' };
  if (starts.length > 1) return { error: `duplicate loop-hygiene start marker (${starts.length})` };
  if (ends.length === 0) return { error: 'missing loop-hygiene end marker' };
  if (ends.length > 1) return { error: `duplicate loop-hygiene end marker (${ends.length})` };
  if (ends[0] < starts[0]) return { error: 'loop-hygiene end marker precedes start marker' };
  return { start: starts[0], end: ends[0] };
}

function locateConcurrency(lines, heading) {
  const starts = [];
  lines.forEach((line, index) => {
    if (line === heading) starts.push(index);
  });
  if (starts.length === 0) return { error: 'missing concurrency heading' };
  if (starts.length > 1) return { error: `duplicate concurrency heading (${starts.length})` };
  const start = starts[0];
  let next = start + 1;
  while (next < lines.length && !lines[next].startsWith('## ')) next += 1;
  return { start, next };
}

function sameLines(a, b) {
  return a.length === b.length && a.every((line, index) => line === b[index]);
}

function buildPlan(project) {
  const hygiene = canonicalLines(project, 'loop-hygiene.md');
  const concurrency = canonicalLines(project, 'concurrency.md');
  const problems = [];
  const drifts = new Map();

  for (const file of skillFiles(project)) {
    const rel = relative(project, file).split(sep).join('/');
    const source = readFileSync(file, 'utf8');
    const eol = source.endsWith('\n');
    const lines = source.split('\n');
    const ops = [];
    const kinds = [];

    const h = locateHygiene(lines);
    if (h.error) problems.push(`ERROR ${rel}: ${h.error}`);
    else if (!sameLines(lines.slice(h.start, h.end + 1), hygiene)) {
      kinds.push('loop-hygiene');
      ops.push({ start: h.start, end: h.end + 1, replacement: hygiene });
    }

    if (CONCURRENCY_REL.test(rel)) {
      const c = locateConcurrency(lines, concurrency[0]);
      if (c.error) problems.push(`ERROR ${rel}: ${c.error}`);
      else {
        const atEof = c.next === lines.length;
        const replacement = atEof && !eol ? concurrency : [...concurrency, ''];
        if (!sameLines(lines.slice(c.start, c.next), replacement)) {
          kinds.push('concurrency');
          ops.push({ start: c.start, end: c.next, replacement });
        }
      }
    }

    if (ops.length > 0) drifts.set(file, { file, rel, lines, ops, kinds });
  }

  return { problems, drifts };
}

function applyOps(entry) {
  let lines = entry.lines;
  const ordered = [...entry.ops].sort((a, b) => b.start - a.start);
  for (const op of ordered) {
    lines = [...lines.slice(0, op.start), ...op.replacement, ...lines.slice(op.end)];
  }
  return lines.join('\n');
}

function main() {
  const { mode, project } = parseArgs(process.argv.slice(2));
  const { problems, drifts } = buildPlan(project);

  if (problems.length > 0) {
    for (const problem of problems) console.error(problem);
    process.exit(1);
  }

  const entries = [...drifts.values()].sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));

  if (mode === 'check') {
    if (entries.length > 0) {
      for (const entry of entries) {
        console.log(`DRIFT ${entry.rel} (${entry.kinds.join(', ')})`);
      }
      process.exit(1);
    }
    console.log('sync-skill-blocks: ok');
    return;
  }

  for (const entry of entries) {
    writeFileSync(entry.file, applyOps(entry), 'utf8');
    console.log(`UPDATED ${entry.rel} (${entry.kinds.join(', ')})`);
  }
  if (entries.length === 0) {
    console.log('sync-skill-blocks: no changes');
  } else {
    console.log(`sync-skill-blocks: updated ${entries.length} file(s)`);
  }
}

main();
