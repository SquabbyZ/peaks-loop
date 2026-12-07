/**
 * Pairing state and note builders for `api-diff-service.ts`. Extracted so that
 * module stays under the 300 raw-line cap; every note string is unchanged.
 */

import { locationLabel, summarizeList, unpairedNote } from './api-diff-compare.js';
import {
  toDisplayPath,
  type DocOperation,
  type FieldEntry,
  type RecordedInterface
} from './api-diff-types.js';

export interface PairingState {
  fields: FieldEntry[];
  matchedInterfaces: Set<RecordedInterface>;
  coveredLocations: Set<string>;
  suppressedInterfaces: Map<RecordedInterface, string>;
  operationsWithRecords: Set<DocOperation>;
  pairedWithoutLocation: string[];
  incompleteLocations: string[];
  unpairedOperations: string[];
}

export function createPairingState(): PairingState {
  return {
    fields: [],
    matchedInterfaces: new Set<RecordedInterface>(),
    coveredLocations: new Set<string>(),
    suppressedInterfaces: new Map<RecordedInterface, string>(),
    operationsWithRecords: new Set<DocOperation>(),
    pairedWithoutLocation: [],
    incompleteLocations: [],
    unpairedOperations: []
  };
}

export function appendUnpairedNotes(
  notes: string[],
  operations: readonly DocOperation[],
  interfaces: readonly RecordedInterface[],
  state: PairingState
): void {
  if (interfaces.length > 0) {
    if (state.matchedInterfaces.size === 0) {
      notes.push(unpairedNote(operations, interfaces));
    } else if (state.unpairedOperations.length > 0) {
      // A MIX must never be silent: one paired operation used to be enough for
      // the document to report "(no exact differences)" with no note at all.
      notes.push(
        `${state.unpairedOperations.length} document operation(s) matched no recorded interface, so their fields are not in the exact diff: ${summarizeList(state.unpairedOperations)}. Interfaces pair by name: operationId \`getUser\` pairs with an interface named \`GetUserResponse\`.`
      );
    }
  }
  if (state.incompleteLocations.length > 0) {
    notes.push(
      `${state.incompleteLocations.length} document location(s) could not be fully read, so every exact line for them is suppressed rather than guessed: ${summarizeList(state.incompleteLocations)}.`
    );
  }
}

export function appendSuppressionNotes(
  notes: string[],
  projectRoot: string,
  state: PairingState
): void {
  if (state.suppressedInterfaces.size > 0) {
    // The file is named too: a whole-file structural failure otherwise reads as
    // one stray interface, and the reader has no idea where to look.
    const listed = [...state.suppressedInterfaces]
      .map(
        ([iface, reason]) =>
          `\`${iface.name}\` in ${toDisplayPath(projectRoot, iface.file)} (${reason})`
      )
      .join('; ');
    notes.push(
      `${state.suppressedInterfaces.size} recorded interface(s) are not fully readable even though the file parsed, so every exact line they would have produced is suppressed rather than guessed: ${summarizeList([listed])}.`
    );
  }
  if (state.pairedWithoutLocation.length > 0) {
    notes.push(
      `${state.pairedWithoutLocation.length} recorded interface(s) paired with an operation that declares no matching location, so no exact line was produced for them: ${summarizeList(state.pairedWithoutLocation)}.`
    );
  }
}

export function appendCoverageNotes(notes: string[], state: PairingState): void {
  if (state.operationsWithRecords.size === 0) return;
  const uncovered: string[] = [];
  for (const operation of state.operationsWithRecords) {
    for (const location of operation.locations.keys()) {
      // Only locations a body interface can actually describe. Path/query
      // params are structurally never recorded, so flagging them would fire
      // on nearly every operation and teach the reader to skip notes.
      if (location !== 'request' && !location.startsWith('response.')) continue;
      if (!state.coveredLocations.has(locationLabel(operation, location))) {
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
