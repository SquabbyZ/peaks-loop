/**
 * Evidence and session-directory plumbing for the quality lane.
 *
 * Every check writes a machine JSON document and a human Markdown summary under
 * `.peaks/_runtime/<session-id>/quality/`. With no bound session the id is the
 * stable literal `ci`, so a CI runner without a peaks session still produces the
 * same layout and the same relative paths.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

import { normalizePath } from '../../shared/path-utils.js';
import { getSessionDir } from '../session/getSessionDir.js';
import { getSessionId } from '../session/session-manager.js';
import { sha256Hex } from './quality-canonical.js';

export const QUALITY_SESSION_FALLBACK = 'ci';

export function resolveQualitySessionId(projectRoot: string): string {
  return getSessionId(projectRoot) ?? QUALITY_SESSION_FALLBACK;
}

export function qualityDir(projectRoot: string): string {
  return join(getSessionDir(projectRoot, resolveQualitySessionId(projectRoot)), 'quality');
}

/** A project-relative, forward-slash path for evidence and reports. */
export function toProjectRelative(projectRoot: string, absolutePath: string): string {
  return normalizePath(relative(projectRoot, absolutePath));
}

export function safeFileStem(value: string): string {
  const stem = value.replace(/[^A-Za-z0-9._-]+/g, '_');
  return stem.length > 0 ? stem : 'release';
}

export type WrittenEvidence = {
  readonly jsonPath: string;
  readonly markdownPath: string;
  readonly jsonHash: string;
};

/** Write `<stem>.json` and `<stem>.md`; returns project-relative paths. */
export function writeEvidence(
  projectRoot: string,
  stem: string,
  json: unknown,
  markdown: string
): WrittenEvidence {
  const dir = qualityDir(projectRoot);
  mkdirSync(dir, { recursive: true });
  const jsonText = `${JSON.stringify(json, null, 2)}\n`;
  const jsonFile = join(dir, `${stem}.json`);
  const markdownFile = join(dir, `${stem}.md`);
  writeFileSync(jsonFile, jsonText, 'utf8');
  writeFileSync(markdownFile, markdown, 'utf8');
  return {
    jsonPath: toProjectRelative(projectRoot, jsonFile),
    markdownPath: toProjectRelative(projectRoot, markdownFile),
    jsonHash: sha256Hex(jsonText)
  };
}

/** Write one raw evidence file; returns its project-relative path. */
export function writeQualityFile(projectRoot: string, fileName: string, content: string): string {
  const dir = qualityDir(projectRoot);
  const file = join(dir, fileName);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
  return toProjectRelative(projectRoot, file);
}

/** Hash an evidence file, or null when the file is absent. */
export function hashEvidenceFile(projectRoot: string, relativePath: string): string | null {
  const file = join(projectRoot, relativePath);
  return existsSync(file) ? sha256Hex(readFileSync(file, 'utf8')) : null;
}
