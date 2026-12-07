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

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { loadApiDocument } from './api-diff-openapi.js';
import {
  compareLocation,
  diffEndpoints,
  locationLabel,
  summarizeList,
  unpairedNote
} from './api-diff-compare.js';
import {
  MAX_CANDIDATE_NAMES,
  findHandoffWithApiMigration,
  findMockPlan,
  findRecordedInterfaceFiles,
  grepCandidateMentions,
  locationsForRole,
  operationKey,
  pairingKey,
  parseHandoffEndpoints,
  parseRecordedInterfaces,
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
  const interfaces: RecordedInterface[] = [];
  for (const file of interfaceFiles) {
    try {
      interfaces.push(...parseRecordedInterfaces(readFileSync(file, 'utf8'), file));
    } catch (error) {
      notes.push(
        `could not read recorded interface file ${toDisplayPath(projectRoot, file)}: ${(error as Error).message}`
      );
    }
  }
  if (interfaces.length === 0) {
    notes.push(
      'no recorded interfaces found — exact field diff limited to document-internal changes.'
    );
  }

  const handoff = findHandoffWithApiMigration(projectRoot);
  const recordedEndpoints =
    handoff === null ? [] : parseHandoffEndpoints(readFileSync(handoff, 'utf8'));
  if (handoff === null) {
    notes.push(
      'no TXT handoff with an `## API Migration` section found under .peaks/_runtime/*/txt/ — no recorded endpoint list to diff endpoints against.'
    );
  } else if (recordedEndpoints.length === 0) {
    notes.push(
      `the \`## API Migration\` section in ${toDisplayPath(projectRoot, handoff)} lists no \`METHOD /path\` endpoint — no recorded endpoint list to diff endpoints against.`
    );
  }

  // Pairing is by name AND by role. An operation may legitimately pair with two
  // interfaces — one `...Request` and one `...Response` — so a name collision is
  // only ambiguous within a single role.
  const byKey = new Map<string, RecordedInterface[]>();
  for (const iface of interfaces) {
    const key = pairingKey(iface.name);
    byKey.set(key, [...(byKey.get(key) ?? []), iface]);
  }

  const fields: FieldEntry[] = [];
  const matchedInterfaces = new Set<RecordedInterface>();
  const coveredLocations = new Set<string>();
  const suppressedInterfaces = new Map<RecordedInterface, string>();
  const operationsWithRecords = new Set<DocOperation>();
  const pairedWithoutLocation: string[] = [];
  const incompleteLocations: string[] = [];
  const unpairedOperations: string[] = [];

  for (const operation of document.operations) {
    const candidates = byKey.get(operationKey(operation)) ?? [];
    if (candidates.length === 0) {
      unpairedOperations.push(`${operation.method.toUpperCase()} ${operation.path}`);
      continue;
    }
    for (const candidate of candidates) matchedInterfaces.add(candidate);

    const byRole = new Map<InterfaceRole, RecordedInterface[]>();
    for (const candidate of candidates) {
      const role = roleOf(candidate.name);
      byRole.set(role, [...(byRole.get(role) ?? []), candidate]);
    }

    const where = `${operation.method.toUpperCase()} ${operation.path}`;
    for (const [role, list] of byRole) {
      if (role === 'unknown') {
        notes.push(
          `${where}: recorded interface(s) ${list.map((iface) => `\`${iface.name}\``).join(', ')} name neither a request nor a response, so this command cannot tell which part of the operation they describe — pairing refused rather than guessed; their fields are not in the exact diff.`
        );
        continue;
      }
      if (list.length > 1) {
        notes.push(
          `${where}: ${list.length} recorded ${role} interfaces match (${list.map((iface) => `\`${iface.name}\``).join(', ')}) — pairing refused rather than guessed; their fields are not in the exact diff.`
        );
        continue;
      }
      const iface = list[0]!;
      if (iface.incompleteReason !== null) {
        suppressedInterfaces.set(iface, iface.incompleteReason);
        continue;
      }
      const roleLocations = locationsForRole(operation, role);
      // A response interface's name carries no status, so with more than one
      // JSON response body there is no way to know which one it describes.
      if (role === 'response' && roleLocations.length > 1) {
        notes.push(
          `${where}: ${roleLocations.length} response statuses have JSON bodies (${roleLocations.map((location) => location.slice('response.'.length)).join(', ')}) and \`${iface.name}\` names no status, so this command cannot tell which one it describes — pairing refused rather than guessed; its fields are not in the exact diff.`
        );
        continue;
      }
      operationsWithRecords.add(operation);
      if (roleLocations.length === 0) {
        // A pairing that yields no location must still be named, or it is a
        // silent hole: the interface looks consumed and nothing was diffed.
        pairedWithoutLocation.push(
          `${where} (recorded \`${iface.name}\` describes the ${role === 'request' ? 'requestBody' : 'responses'})`
        );
        continue;
      }
      for (const location of roleLocations) {
        const label = locationLabel(operation, location);
        coveredLocations.add(label);
        // The doc-side half of the inverted rule: a location the DOC reader
        // could not fully account for is suppressed, because a partial field set
        // is indistinguishable from a complete one.
        const issue = operation.locationIssues.get(location);
        if (issue !== undefined) {
          incompleteLocations.push(`${label} (${issue})`);
          continue;
        }
        compareLocation(operation, location, iface.members, fields);
      }
    }
  }

  if (interfaces.length > 0) {
    if (matchedInterfaces.size === 0) {
      notes.push(unpairedNote(document.operations, interfaces));
    } else if (unpairedOperations.length > 0) {
      // A MIX must never be silent: one paired operation used to be enough for
      // the document to report "(no exact differences)" with no note at all.
      notes.push(
        `${unpairedOperations.length} document operation(s) matched no recorded interface, so their fields are not in the exact diff: ${summarizeList(unpairedOperations)}. Interfaces pair by name: operationId \`getUser\` pairs with an interface named \`GetUserResponse\`.`
      );
    }
  }
  if (incompleteLocations.length > 0) {
    notes.push(
      `${incompleteLocations.length} document location(s) could not be fully read, so every exact line for them is suppressed rather than guessed: ${summarizeList(incompleteLocations)}.`
    );
  }
  if (suppressedInterfaces.size > 0) {
    // The file is named too: a whole-file structural failure otherwise reads as
    // one stray interface, and the reader has no idea where to look.
    const listed = [...suppressedInterfaces]
      .map(
        ([iface, reason]) =>
          `\`${iface.name}\` in ${toDisplayPath(projectRoot, iface.file)} (${reason})`
      )
      .join('; ');
    notes.push(
      `${suppressedInterfaces.size} recorded interface(s) are not fully readable even though the file parsed, so every exact line they would have produced is suppressed rather than guessed: ${summarizeList([listed])}.`
    );
  }
  if (pairedWithoutLocation.length > 0) {
    notes.push(
      `${pairedWithoutLocation.length} recorded interface(s) paired with an operation that declares no matching location, so no exact line was produced for them: ${summarizeList(pairedWithoutLocation)}.`
    );
  }
  if (operationsWithRecords.size > 0) {
    const uncovered: string[] = [];
    for (const operation of operationsWithRecords) {
      for (const location of operation.locations.keys()) {
        // Only locations a body interface can actually describe. Path/query
        // params are structurally never recorded, so flagging them would fire
        // on nearly every operation and teach the reader to skip notes.
        if (location !== 'request' && !location.startsWith('response.')) continue;
        if (!coveredLocations.has(locationLabel(operation, location))) {
          uncovered.push(locationLabel(operation, location));
        }
      }
    }
    if (uncovered.length > 0) {
      notes.push(
        `${uncovered.length} document location(s) have no recorded interface of the matching role, so no exact line was produced for them: ${summarizeList(uncovered)}.`
      );
    }
  }

  // Candidate names come from the DIFF, never from "everything not verified
  // unchanged": grepping a field that did not change is pure noise, and a
  // section whose every line is noise trains the reader to ignore the section —
  // the exact failure this feature exists to prevent. A changed field
  // contributes BOTH spellings, because the old name is what the current code
  // still says; a one-sided field contributes only the side that exists.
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

  return {
    document: {
      file: toDisplayPath(projectRoot, docPath),
      openapi: document.openapi,
      title: document.title ?? null,
      operationCount: document.operations.length
    },
    exact: { endpoints: diffEndpoints(document.operations, recordedEndpoints), fields },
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
