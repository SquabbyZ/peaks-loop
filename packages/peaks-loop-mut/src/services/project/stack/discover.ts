/** Deterministic multi-language project stack discovery (v0.10 shared module). */

import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { isSkippedDir, isSourceFile, joinRel, listDirEntries } from './fs-util.js';
import { detectDirAreas, ECOSYSTEM_ORDER } from './manifests.js';
import { detectMicroFrontend } from './microfrontend.js';
import type { DiscoverProjectStackInput, ProjectArea, ProjectStack } from './types.js';
import { discoverWorkspaceMembers } from './workspaces.js';

const DEFAULT_MAX_DEPTH = 3;
const AREA_CAP = 64;
const SOURCE_FILE_CAP = 2000;

interface WalkState {
  readonly projectRootAbs: string;
  readonly maxDepth: number;
  readonly areas: Map<string, ProjectArea>;
  sourceFileCount: number;
}

function areaKey(area: ProjectArea): string {
  return `${area.path}\u0000${area.ecosystem}`;
}

function addAreasForDir(state: WalkState, dirAbs: string, dirRel: string): void {
  for (const area of detectDirAreas(state.projectRootAbs, dirAbs, dirRel)) {
    const key = areaKey(area);
    if (!state.areas.has(key)) state.areas.set(key, area);
  }
}

function hasSkippedSegment(relPath: string): boolean {
  return relPath.split('/').some((segment) => isSkippedDir(segment));
}

function addWorkspaceMembers(state: WalkState, dirRel: string): void {
  for (const member of discoverWorkspaceMembers(state.projectRootAbs, dirRel)) {
    if (member.dir.startsWith('..') || hasSkippedSegment(member.dir)) continue;
    const memberAbs = join(state.projectRootAbs, member.dir);
    if (!existsSync(join(memberAbs, member.manifest))) continue;
    addAreasForDir(state, memberAbs, member.dir);
  }
}

function walkDir(state: WalkState, dirAbs: string, dirRel: string, depth: number): void {
  for (const entry of listDirEntries(dirAbs)) {
    if (entry.isDirectory()) {
      if (depth >= state.maxDepth || isSkippedDir(entry.name)) continue;
      const childRel = joinRel(dirRel, entry.name);
      const childAbs = join(dirAbs, entry.name);
      addAreasForDir(state, childAbs, childRel);
      addWorkspaceMembers(state, childRel);
      walkDir(state, childAbs, childRel, depth + 1);
      continue;
    }
    if (state.sourceFileCount < SOURCE_FILE_CAP && isSourceFile(entry.name)) {
      state.sourceFileCount += 1;
    }
  }
}

function compareAreas(a: ProjectArea, b: ProjectArea): number {
  if (a.path === '' && b.path !== '') return -1;
  if (a.path !== '' && b.path === '') return 1;
  if (a.path !== b.path) return a.path < b.path ? -1 : 1;
  return ECOSYSTEM_ORDER.indexOf(a.ecosystem) - ECOSYSTEM_ORDER.indexOf(b.ecosystem);
}

function sortAreas(areas: readonly ProjectArea[]): ProjectArea[] {
  return [...areas].sort(compareAreas).slice(0, AREA_CAP);
}

function orderedUnique(values: readonly string[]): string[] {
  const out: string[] = [];
  for (const value of values) {
    if (value.length > 0 && !out.includes(value)) out.push(value);
  }
  return out;
}

function collectStack(projectRootAbs: string, maxDepth: number): WalkState {
  const state: WalkState = {
    projectRootAbs,
    maxDepth,
    areas: new Map<string, ProjectArea>(),
    sourceFileCount: 0
  };
  addAreasForDir(state, projectRootAbs, '');
  addWorkspaceMembers(state, '');
  walkDir(state, projectRootAbs, '', 0);
  return state;
}

/** Discover every project area, language, framework and micro-frontend signal under a root. */
export function discoverProjectStack(input: DiscoverProjectStackInput): ProjectStack {
  const projectRootAbs = input.projectRoot;
  const state = collectStack(projectRootAbs, input.maxDepth ?? DEFAULT_MAX_DEPTH);
  const areas = sortAreas([...state.areas.values()]);
  const packageManagers = areas
    .map((area) => area.packageManager)
    .filter((manager): manager is string => manager !== null);
  return {
    areas,
    languages: orderedUnique(areas.flatMap((area) => area.languages)),
    frameworks: orderedUnique(areas.flatMap((area) => area.frameworks)),
    packageManagers: orderedUnique(packageManagers),
    microFrontend: detectMicroFrontend(projectRootAbs),
    hasRootPackageJson: existsSync(join(projectRootAbs, 'package.json')),
    hasSources: areas.length > 0 || state.sourceFileCount > 0,
    sourceFileCount: state.sourceFileCount
  };
}
