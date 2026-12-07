/**
 * GATE C — does a capsule's OWN `gateEvidence` declaration hold?
 *
 * Extracted verbatim from `gate-evidence-derivation.ts` so that module stays
 * under the raw-line cap; the parent re-exports both names below.
 */

import { join } from 'node:path';
import { pathExists } from 'peaks-loop-shared/fs';

import type { UnmetPrerequisite } from '../artifacts/prerequisite-checks.js';
import {
  readHandoffGateEvidence,
  type HandoffGateEvidenceResult
} from './handoff-gate-evidence.js';
import { resolveHandoffPath } from './handoff-service.js';
import { GATE_EVIDENCE_KEYS } from './handoff-types.js';

/** `missing` / `warnings` in the same shape `checkPrerequisites` reports. */
export interface GateEvidenceDeclarationCheck {
  readonly ok: boolean;
  readonly missing: ReadonlyArray<UnmetPrerequisite>;
  readonly warnings: ReadonlyArray<{ path: string; code: string; message: string }>;
}

/**
 * GATE C — is the capsule's OWN declaration true?
 *
 * The division of labour, stated so the two checks cannot drift: the
 * prerequisite table says which artifacts this type MUST produce (it owns the
 * requirement and its file existence); this function says the capsule must
 * not CLAIM evidence it does not have (it owns the declaration). Neither
 * re-implements the other, and both read their paths from wherever the path
 * really comes from.
 *
 * A missing declared path FAILS and names the key, because a declaration the
 * gate cannot verify is exactly the "prose pretending to be data" state this
 * field was created to end. Outcomes that are not failures, each for its own
 * reason:
 *   - no capsule → not this check's business (`AUDIT_REQUIRES_HANDOFF` owns it)
 *   - `field-absent` → the capsule declares nothing; every pre-B1 capsule,
 *     and every slice whose producer could not derive a type
 *   - an unknown key → a WARNING: the five-key vocabulary is a typo trap, and
 *     the type's real requirement is still enforced by the table, so this
 *     informs without blocking
 */
export async function checkDeclaredGateEvidence(opts: {
  readonly projectRoot: string;
  readonly sessionId: string;
  readonly requestId: string;
}): Promise<GateEvidenceDeclarationCheck> {
  const capsule = resolveHandoffPath({
    projectRoot: opts.projectRoot,
    sessionId: opts.sessionId,
    requestId: opts.requestId
  });
  if (capsule === null) return { ok: true, missing: [], warnings: [] };

  const declared = await readHandoffGateEvidence(capsule);
  if (declared.status !== 'ok') return unusableDeclarationResult(declared);

  const missing: UnmetPrerequisite[] = [];
  for (const key of GATE_EVIDENCE_KEYS) {
    const declaredPath = declared.evidence[key];
    if (declaredPath === undefined) continue;
    if (await pathExists(join(opts.projectRoot, declaredPath))) continue;
    missing.push({
      kind: 'absent',
      path: `gateEvidence.${key}`,
      description: `gateEvidence.${key} declares "${declaredPath}", which does not exist`
    });
  }
  const warnings = declared.unknownKeys.map((key) => ({
    path: `gateEvidence.${key}`,
    code: 'gate-evidence-unknown-key',
    message:
      `gateEvidence declares "${key}", which is not one of the five keys ` +
      `(${GATE_EVIDENCE_KEYS.join(', ')}) — a misspelled key is why a required gate ` +
      'can read as undeclared'
  }));
  return { ok: missing.length === 0, missing, warnings };
}

/**
 * Map a non-`ok` handoff read to its verdict, or null when the declaration is
 * present and usable.
 *
 * No capsule / no frontmatter block cannot declare anything, and
 * `AUDIT_REQUIRES_HANDOFF` — the prereq that owns capsule validity — accepts
 * that shape on a substring check (`schemaVersion: 2` + `sha256:` appearing
 * anywhere). So the line is drawn at the fence: no fence ⇒ nothing declared;
 * a fence whose YAML will not parse ⇒ a declaration that may be inside and
 * unreadable, and THAT fails.
 */
function unusableDeclarationResult(
  declared: Exclude<HandoffGateEvidenceResult, { readonly status: 'ok' }>
): GateEvidenceDeclarationCheck {
  if (declared.status === 'field-absent' || declared.status === 'file-missing') {
    return { ok: true, missing: [], warnings: [] };
  }
  if (declared.status === 'frontmatter-malformed' && declared.reason === 'no-frontmatter-fence') {
    return { ok: true, missing: [], warnings: [] };
  }
  return {
    ok: false,
    missing: [
      {
        kind: 'body',
        path: `gateEvidence(${declared.status})`,
        description:
          `the handoff's gateEvidence declaration is unusable (${declared.status}) — ` +
          'a declaration that cannot be read is not the same as no declaration'
      }
    ],
    warnings: []
  };
}
