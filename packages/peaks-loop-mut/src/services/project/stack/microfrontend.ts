/** Micro-frontend umbrella detection (qiankun host + sibling app dirs). */

import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { dependencyNames } from './frameworks.js';
import {
  isDirectory,
  isSkippedDir,
  isSourceFile,
  listDirEntries,
  readJsonRecord,
  readTextIfExists
} from './fs-util.js';
import type { MicroFrontendInfo } from './types.js';

const QIANKUN = 'qiankun';
const REGISTER_MICRO_APPS = 'registerMicroApps';
const MICRO_SCAN_DEPTH = 2;
const MICRO_SCAN_FILE_CAP = 200;

interface AppProbe {
  readonly app: string;
  readonly declaresQiankun: boolean;
  readonly registerHit: string | null;
}

function directChildApps(projectRoot: string): string[] {
  const apps: string[] = [];
  for (const entry of listDirEntries(projectRoot)) {
    if (!entry.isDirectory() || isSkippedDir(entry.name)) continue;
    if (existsSync(join(projectRoot, entry.name, 'package.json'))) apps.push(entry.name);
  }
  return apps.sort();
}

function collectScanFiles(dirAbs: string, depth: number, prefix: string): string[] {
  const out: string[] = [];
  for (const entry of listDirEntries(dirAbs)) {
    if (out.length >= MICRO_SCAN_FILE_CAP) break;
    const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      if (depth < MICRO_SCAN_DEPTH && !isSkippedDir(entry.name)) {
        out.push(...collectScanFiles(join(dirAbs, entry.name), depth + 1, rel));
      }
      continue;
    }
    if (isSourceFile(entry.name)) out.push(rel);
  }
  return out.sort();
}

function findRegisterMicroApps(appAbs: string): string | null {
  const srcAbs = join(appAbs, 'src');
  if (!isDirectory(srcAbs)) return null;
  for (const rel of collectScanFiles(srcAbs, 1, '')) {
    const text = readTextIfExists(join(srcAbs, rel));
    if (text !== null && text.includes(REGISTER_MICRO_APPS)) return `src/${rel}`;
  }
  return null;
}

function probeApp(projectRoot: string, app: string): AppProbe {
  const appAbs = join(projectRoot, app);
  const record = readJsonRecord(join(appAbs, 'package.json'));
  return {
    app,
    declaresQiankun: dependencyNames(record).has(QIANKUN),
    registerHit: findRegisterMicroApps(appAbs)
  };
}

function pickMainApp(probes: readonly AppProbe[]): string | null {
  const host = probes.find((probe) => probe.registerHit !== null);
  if (host !== undefined) return host.app;
  const named = probes.find((probe) => probe.app === 'main' || probe.app.endsWith('-main'));
  return named === undefined ? null : named.app;
}

function buildEvidence(probes: readonly AppProbe[]): string[] {
  const evidence: string[] = [];
  for (const probe of probes) {
    if (probe.declaresQiankun) evidence.push(`${probe.app}/package.json:${QIANKUN}`);
    if (probe.registerHit !== null) {
      evidence.push(`${probe.app}/${probe.registerHit}:${REGISTER_MICRO_APPS}`);
    }
  }
  return evidence;
}

/** Detect a micro-frontend umbrella; null when the qiankun/registerMicroApps signal is absent. */
export function detectMicroFrontend(projectRoot: string): MicroFrontendInfo | null {
  const apps = directChildApps(projectRoot);
  if (apps.length < 2) return null;
  const probes = apps.map((app) => probeApp(projectRoot, app));
  const hasSignal = probes.some((probe) => probe.declaresQiankun || probe.registerHit !== null);
  if (!hasSignal) return null;
  return {
    mainApp: pickMainApp(probes),
    apps,
    qiankunApps: probes
      .filter((probe) => probe.declaresQiankun || probe.registerHit !== null)
      .map((probe) => probe.app),
    evidence: buildEvidence(probes)
  };
}
