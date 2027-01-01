/**
 * `peaks scan api-diff <doc>` — the public entrypoint of the API-diff feature.
 * Read-only: diffs an OpenAPI 3.x document against `mock-plan.md`, the recorded
 * `*-api.types.ts` interfaces and the TXT handoff's endpoint list.
 *
 * Rule 1: each document LOCATION is diffed against the interface that
 * describes it — a `...Request` is never compared against a response.
 * Rule 2: exactness requires BOTH sides fully known; any uncertainty on the
 * recorded side SUPPRESSES the exact claim rather than annotating it.
 *
 * Parsing, sources, types, comparison and rendering live in sibling modules
 * and are re-exported here.
 */

import { resolve } from 'node:path';

import { loadApiDocument } from './api-diff-openapi.js';
import { compareLocation, diffEndpoints, locationLabel } from './api-diff-compare.js';
import {
  MAX_CANDIDATE_NAMES,
  findHandoffWithApiMigration,
  findMockPlan,
  findRecordedInterfaceFiles,
  grepCandidateMentions,
  locationsForRole,
  operationKey,
  roleOf
} from './api-diff-recorded.js';
import {
  ABSENT,
  NOT_DETECTABLE,
  toDisplayPath,
  type ApiDiffReport,
  type DocOperation,
  type FieldEntry,
  type InterfaceRole,
  type RecordedInterface
} from './api-diff-types.js';
import {
  groupInterfacesByName,
  loadRecordedInterfaces,
  recordEndpoints
} from './api-diff-service-load.js';
import {
  appendCoverageNotes,
  appendSuppressionNotes,
  appendUnpairedNotes,
  createPairingState,
  type PairingState
} from './api-diff-service-notes.js';

// The public surface of the whole api-diff feature.
export * from './api-diff-openapi.js';
export * from './api-diff-recorded.js';
export * from './api-diff-types.js';
export { formatApiDiffText } from './api-diff-render.js';

export function diffApiDocument(input: { projectRoot: string; docPath: string }): ApiDiffReport {
  // The doc path is the user's own argument, so a relative one resolves against
  // the process CWD — the shell convention. `--project` scopes the analysis; it
  // must NOT re-root the argument, which produced doubled paths such as
  // `<project>/<project>/docs/api.json`.
  const projectRoot = resolve(input.projectRoot);
  const docPath = resolve(input.docPath);
  const document = loadApiDocument(docPath);

  const notes: string[] = [];
  const mockPlan = findMockPlan(projectRoot);
  if (mockPlan === null) {
    notes.push('no mock-plan.md found under .peaks/_runtime/*/rd/ — mock file paths are unknown.');
  }

  const interfaceFiles = findRecordedInterfaceFiles(projectRoot, mockPlan);
  const interfaces = loadRecordedInterfaces(projectRoot, interfaceFiles, notes);
  if (interfaces.length === 0) {
    notes.push(
      'no recorded interfaces found — exact field diff limited to document-internal changes.'
    );
  }

  const handoff = findHandoffWithApiMigration(projectRoot);
  const recordedEndpoints = recordEndpoints(projectRoot, handoff, notes);

  const byKey = groupInterfacesByName(interfaces);
  const state = pairOperations(document, byKey, notes);
  appendPairingNotes(notes, projectRoot, document.operations, { interfaces, state });
  const mentions = collectCandidateMentions(projectRoot, docPath, state.fields, {
    interfaces,
    notes
  });

  return {
    document: {
      file: toDisplayPath(projectRoot, docPath),
      openapi: document.openapi,
      title: document.title ?? null,
      operationCount: document.operations.length
    },
    exact: {
      endpoints: diffEndpoints(document.operations, recordedEndpoints),
      fields: state.fields
    },
    candidates: mentions,
    sources: {
      mockPlan: mockPlan === null ? null : toDisplayPath(projectRoot, mockPlan),
      interfaceFiles: interfaceFiles.map((file) => toDisplayPath(projectRoot, file)),
      handoff: handoff === null ? null : toDisplayPath(projectRoot, handoff),
      recordedEndpoints: recordedEndpoints.length
    },
    notes,
    notDetectable: NOT_DETECTABLE
  };
}

function pairOperations(
  document: { operations: readonly DocOperation[] },
  byKey: Map<string, RecordedInterface[]>,
  notes: string[]
): PairingState {
  const state = createPairingState();
  for (const operation of document.operations) {
    pairOperation(operation, byKey, state, notes);
  }
  return state;
}

function pairOperation(
  operation: DocOperation,
  byKey: Map<string, RecordedInterface[]>,
  state: PairingState,
  notes: string[]
): void {
  const candidates = byKey.get(operationKey(operation)) ?? [];
  if (candidates.length === 0) {
    state.unpairedOperations.push(`${operation.method.toUpperCase()} ${operation.path}`);
    return;
  }
  for (const candidate of candidates) state.matchedInterfaces.add(candidate);

  const byRole = new Map<InterfaceRole, RecordedInterface[]>();
  for (const candidate of candidates) {
    const role = roleOf(candidate.name);
    byRole.set(role, [...(byRole.get(role) ?? []), candidate]);
  }

  const where = `${operation.method.toUpperCase()} ${operation.path}`;
  for (const [role, list] of byRole) {
    pairRole({ where, operation, role, list, state, notes });
  }
}

interface PairRoleContext {
  readonly where: string;
  readonly operation: DocOperation;
  readonly role: InterfaceRole;
  readonly list: readonly RecordedInterface[];
  readonly state: PairingState;
  readonly notes: string[];
}

function pairRole({ where, operation, role, list, state, notes }: PairRoleContext): void {
  if (role === 'unknown') {
    notes.push(
      `${where}: recorded interface(s) ${list.map((iface) => `\`${iface.name}\``).join(', ')} name neither a request nor a response, so this command cannot tell which part of the operation they describe — pairing refused rather than guessed; their fields are not in the exact diff.`
    );
    return;
  }
  if (list.length > 1) {
    notes.push(
      `${where}: ${list.length} recorded ${role} interfaces match (${list.map((iface) => `\`${iface.name}\``).join(', ')}) — pairing refused rather than guessed; their fields are not in the exact diff.`
    );
    return;
  }
  const iface = list[0];
  if (iface === undefined) return;
  if (iface.incompleteReason !== null) {
    state.suppressedInterfaces.set(iface, iface.incompleteReason);
    return;
  }
  const roleLocations = locationsForRole(operation, role);
  // A response interface's name carries no status, so with more than one
  // JSON response body there is no way to know which one it describes.
  if (role === 'response' && roleLocations.length > 1) {
    notes.push(
      `${where}: ${roleLocations.length} response statuses have JSON bodies (${roleLocations.map((location) => location.slice('response.'.length)).join(', ')}) and \`${iface.name}\` names no status, so this command cannot tell which one it describes — pairing refused rather than guessed; its fields are not in the exact diff.`
    );
    return;
  }
  state.operationsWithRecords.add(operation);
  if (roleLocations.length === 0) {
    // A pairing that yields no location must still be named, or it is a
    // silent hole: the interface looks consumed and nothing was diffed.
    state.pairedWithoutLocation.push(
      `${where} (recorded \`${iface.name}\` describes the ${role === 'request' ? 'requestBody' : 'responses'})`
    );
    return;
  }
  for (const location of roleLocations) {
    pairLocation(operation, location, iface, state);
  }
}

function pairLocation(
  operation: DocOperation,
  location: string,
  iface: RecordedInterface,
  state: PairingState
): void {
  const label = locationLabel(operation, location);
  state.coveredLocations.add(label);
  // The doc-side half of the inverted rule: a location the DOC reader could not
  // fully account for is suppressed, because a partial field set is
  // indistinguishable from a complete one.
  const issue = operation.locationIssues.get(location);
  if (issue !== undefined) {
    state.incompleteLocations.push(`${label} (${issue})`);
    return;
  }
  compareLocation(operation, location, iface.members, state.fields);
}

function appendPairingNotes(
  notes: string[],
  projectRoot: string,
  operations: readonly DocOperation[],
  { interfaces, state }: { interfaces: readonly RecordedInterface[]; state: PairingState }
): void {
  appendUnpairedNotes(notes, operations, interfaces, state);
  appendSuppressionNotes(notes, projectRoot, state);
  appendCoverageNotes(notes, state);
}

// Candidate names come from the DIFF, never from "everything not verified
// unchanged": grepping a field that did not change is pure noise, and a
// section whose every line is noise trains the reader to ignore the section —
// the exact failure this feature exists to prevent. A changed field
// contributes BOTH spellings, because the old name is what the current code
// still says; a one-sided field contributes only the side that exists.
function collectCandidateMentions(
  projectRoot: string,
  docPath: string,
  fields: readonly FieldEntry[],
  { interfaces, notes }: { interfaces: readonly RecordedInterface[]; notes: string[] }
): ReturnType<typeof grepCandidateMentions>['mentions'] {
  const candidateNames = new Set<string>();
  for (const entry of fields) {
    if (entry.before.type !== ABSENT) candidateNames.add(entry.before.field);
    if (entry.after.type !== ABSENT) candidateNames.add(entry.after.field);
  }
  const { mentions, truncated, hitsTruncated } = grepCandidateMentions(
    projectRoot,
    [...candidateNames],
    [docPath]
  );
  if (truncated) {
    notes.push(
      `candidate names capped at ${MAX_CANDIDATE_NAMES}; some changed fields were not name-grepped.`
    );
  }
  if (hitsTruncated) {
    notes.push(
      'candidate hits are capped per name; some change-site lines were not listed, so treat those lists as examples rather than the full set.'
    );
  }
  if (fields.length === 0) {
    // Only claim "nothing was parsed" when that is actually the case — after a
    // suppression the interface WAS parsed, and saying otherwise misdirects.
    notes.push(
      interfaces.length === 0
        ? 'no candidate change-sites: change-site lookup needs a parsed recorded interface to know what changed.'
        : 'no candidate change-sites: no exact field change was produced (see the notes above), so there is nothing to search for.'
    );
  } else if (mentions.length === 0) {
    notes.push('name-grep found no mentions of the changed names in this project.');
  }
  return mentions;
}
