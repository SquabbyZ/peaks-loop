/**
 * Recorded-interface loading and endpoint recording for
 * `api-diff-service.ts`. Extracted so that module stays under the 300
 * raw-line cap; notes and return shapes are unchanged.
 */

import { readFileSync } from 'node:fs';

import { pairingKey, parseHandoffEndpoints, parseRecordedInterfaces } from './api-diff-recorded.js';
import { toDisplayPath, type RecordedInterface } from './api-diff-types.js';

export function loadRecordedInterfaces(
  projectRoot: string,
  interfaceFiles: readonly string[],
  notes: string[]
): RecordedInterface[] {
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
  return interfaces;
}

export function recordEndpoints(
  projectRoot: string,
  handoff: string | null,
  notes: string[]
): ReturnType<typeof parseHandoffEndpoints> {
  const recordedEndpoints: ReturnType<typeof parseHandoffEndpoints> =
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
  return recordedEndpoints;
}

// Pairing is by name AND by role. An operation may legitimately pair with two
// interfaces — one `...Request` and one `...Response` — so a name collision is
// only ambiguous within a single role.
export function groupInterfacesByName(
  interfaces: readonly RecordedInterface[]
): Map<string, RecordedInterface[]> {
  const byKey = new Map<string, RecordedInterface[]>();
  for (const iface of interfaces) {
    const key = pairingKey(iface.name);
    byKey.set(key, [...(byKey.get(key) ?? []), iface]);
  }
  return byKey;
}
