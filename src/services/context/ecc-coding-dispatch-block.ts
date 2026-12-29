/**
 * Dispatch-site loader for the ECC coding-capabilities block.
 *
 * Same role gate as the project-stack block: only rd and ui receive it. The
 * load is fail-soft — an unreadable ECC package, a detection error or "no
 * language detected" all degrade to `null` so the prompt stays byte-identical
 * to the legacy shape.
 */
import { buildEccCodingContextBlock } from 'peaks-loop-mut';

export type EccCodingDispatchInput = { readonly eccCodingBlock?: string | null };

export function loadEccCodingBlock(projectRoot: string, role: string): EccCodingDispatchInput {
  if (role !== 'rd' && role !== 'ui') return {};
  try {
    const block = buildEccCodingContextBlock({ projectRoot });
    if (block === null || block.trim().length === 0) return { eccCodingBlock: null };
    return { eccCodingBlock: block };
  } catch {
    return { eccCodingBlock: null };
  }
}
