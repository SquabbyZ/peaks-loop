/** Manifest areas for the smaller ecosystems (csharp, fsharp, php, ruby, swift, dart, cpp). */

import { join } from 'node:path';

import { dartFrameworks, phpFrameworks, rubyFrameworks } from './frameworks.js';
import { joinRel, readJsonRecord, readTextIfExists } from './fs-util.js';
import type { ProjectArea, ProjectEcosystem } from './types.js';

interface WildcardSpec {
  readonly suffix: string;
  readonly ecosystem: ProjectEcosystem;
  readonly language: string;
}

interface SingleSpec {
  readonly manifest: string;
  readonly ecosystem: ProjectEcosystem;
  readonly language: string;
}

const CSHARP_SPEC: WildcardSpec = { suffix: '.csproj', ecosystem: 'csharp', language: 'csharp' };
const FSHARP_SPEC: WildcardSpec = { suffix: '.fsproj', ecosystem: 'fsharp', language: 'fsharp' };
const SWIFT_SPEC: SingleSpec = {
  manifest: 'Package.swift',
  ecosystem: 'swift',
  language: 'swift'
};
const CPP_SPEC: SingleSpec = { manifest: 'CMakeLists.txt', ecosystem: 'cpp', language: 'cpp' };

function wildcardArea(
  dirRel: string,
  names: ReadonlySet<string>,
  spec: WildcardSpec
): ProjectArea | null {
  const matches = [...names].filter((name) => name.toLowerCase().endsWith(spec.suffix)).sort();
  if (matches.length === 0) return null;
  return {
    path: dirRel,
    ecosystem: spec.ecosystem,
    language: spec.language,
    languages: [spec.language],
    manifests: matches.map((name) => joinRel(dirRel, name)),
    packageManager: null,
    frameworks: []
  };
}

function singleArea(
  dirRel: string,
  names: ReadonlySet<string>,
  spec: SingleSpec
): ProjectArea | null {
  if (!names.has(spec.manifest)) return null;
  return {
    path: dirRel,
    ecosystem: spec.ecosystem,
    language: spec.language,
    languages: [spec.language],
    manifests: [joinRel(dirRel, spec.manifest)],
    packageManager: null,
    frameworks: []
  };
}

function phpArea(dirAbs: string, dirRel: string, names: ReadonlySet<string>): ProjectArea | null {
  if (!names.has('composer.json')) return null;
  const raw = readTextIfExists(join(dirAbs, 'composer.json')) ?? '';
  const record = readJsonRecord(join(dirAbs, 'composer.json'));
  return {
    path: dirRel,
    ecosystem: 'php',
    language: 'php',
    languages: ['php'],
    manifests: [joinRel(dirRel, 'composer.json')],
    packageManager: null,
    frameworks: phpFrameworks(record, raw)
  };
}

function rubyArea(dirAbs: string, dirRel: string, names: ReadonlySet<string>): ProjectArea | null {
  if (!names.has('Gemfile')) return null;
  const text = readTextIfExists(join(dirAbs, 'Gemfile')) ?? '';
  return {
    path: dirRel,
    ecosystem: 'ruby',
    language: 'ruby',
    languages: ['ruby'],
    manifests: [joinRel(dirRel, 'Gemfile')],
    packageManager: null,
    frameworks: rubyFrameworks(text)
  };
}

function dartArea(dirAbs: string, dirRel: string, names: ReadonlySet<string>): ProjectArea | null {
  if (!names.has('pubspec.yaml')) return null;
  const text = readTextIfExists(join(dirAbs, 'pubspec.yaml')) ?? '';
  return {
    path: dirRel,
    ecosystem: 'dart',
    language: 'dart',
    languages: ['dart'],
    manifests: [joinRel(dirRel, 'pubspec.yaml')],
    packageManager: null,
    frameworks: dartFrameworks(text)
  };
}

function addIfPresent(areas: ProjectArea[], area: ProjectArea | null): void {
  if (area !== null) areas.push(area);
}

/** Areas from the non-primary ecosystems in deterministic order. */
export function detectOtherAreas(
  dirAbs: string,
  dirRel: string,
  names: ReadonlySet<string>
): ProjectArea[] {
  const areas: ProjectArea[] = [];
  addIfPresent(areas, wildcardArea(dirRel, names, CSHARP_SPEC));
  addIfPresent(areas, wildcardArea(dirRel, names, FSHARP_SPEC));
  addIfPresent(areas, phpArea(dirAbs, dirRel, names));
  addIfPresent(areas, rubyArea(dirAbs, dirRel, names));
  addIfPresent(areas, singleArea(dirRel, names, SWIFT_SPEC));
  addIfPresent(areas, dartArea(dirAbs, dirRel, names));
  addIfPresent(areas, singleArea(dirRel, names, CPP_SPEC));
  return areas;
}
