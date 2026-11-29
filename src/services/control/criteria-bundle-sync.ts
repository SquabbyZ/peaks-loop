/**
 * Rebuild a lane's ref-only criteria bundle from the full-criterion store.
 *
 * The store holds whole criteria; the registry holds the refs a dispatch record
 * is replayed against. This module is the seam between the two: it maps each
 * in-force criterion to its `{ id, layer, status }` ref, stamps the bundle with a
 * hash over exactly those refs, and writes it.
 *
 * Only `active` and `suspect` are in force — a candidate was never approved and a
 * retired one was withdrawn — so the rest are left out rather than mislabelled,
 * which is also the only mapping the ref type admits. Sorting is the store's:
 * `listCriteria` already returns id order, so two syncs over the same store hash
 * the same bundle.
 *
 * An empty (or absent) store is a valid state, not an error: it yields an empty
 * bundle, still written so the registry never keeps stale entries. An unsafe lane
 * is refused by the store and the registry before any write.
 */

import type { Criterion } from './criterion.js';
import { listCriteria } from './criterion-store.js';
import {
  emptyCriteriaBundle,
  hashCriteriaBundle,
  writeCriteriaBundle,
  type CriteriaBundle,
  type CriterionRef
} from './criteria-registry.js';

function toRef(criterion: Criterion): CriterionRef | null {
  if (criterion.status !== 'active' && criterion.status !== 'suspect') return null;
  return { id: criterion.id, layer: criterion.layer, status: criterion.status };
}

/** Rebuild the lane's ref-only bundle from the full-criterion store. */
export function syncCriteriaBundle(projectRoot: string, lane: string): CriteriaBundle {
  const criteria = listCriteria(projectRoot, lane)
    .map(toRef)
    .filter((ref): ref is CriterionRef => ref !== null);
  const draft: CriteriaBundle = { ...emptyCriteriaBundle(lane), criteria };
  const bundle: CriteriaBundle = { ...draft, version: hashCriteriaBundle(draft) };
  writeCriteriaBundle(projectRoot, lane, bundle);
  return bundle;
}
