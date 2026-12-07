import {
  topologicalLevels,
  validateDag,
  DEFAULT_WAVE_OPTIONS,
  type SliceDag,
  type Wave,
  type WaveOptions
} from '../dispatch/slice-dag.js';
import { DagPlanError, type DispatchSpec } from './dag-orchestrator-types.js';

/* ──────────────────────────────────────────────────────────────────────────
 *
 * The flat `runDag` + `runLayeredDag` paths dispatch an ENTIRE topological
 * level in one `Promise.all` burst. For 24-hour scenarios with >=20 sub-agents
 * this saturates the host. The wave planner below chunks each level into Waves
 * of at most `maxConcurrency` slice IDs, and `runWaveWithArtifacts` runs one
 * Wave at a time, returning a `WaveArtifact` envelope that downstream Waves can
 * consume. The flat-dispatch APIs are untouched; the wave APIs are additive.
 * ────────────────────────────────────────────────────────────────────────── */

/**
 * Plan a slice DAG into ordered dispatch Waves.
 *
 * Each topological level is split into chunks of at most
 * `opts.maxConcurrency` slice IDs (default 6). Wave ordering follows
 * topological level order; within each level, slices preserve
 * `topologicalLevels`'s foundation / upstreamSync / id-asc priority sort.
 */
export function planDispatchWaves(
  dag: SliceDag,
  opts: WaveOptions = DEFAULT_WAVE_OPTIONS
): readonly Wave[] {
  validateDag(dag);
  if (opts.maxConcurrency <= 0) {
    throw new DagPlanError(`WaveOptions.maxConcurrency must be > 0 (got ${opts.maxConcurrency})`);
  }
  const levels = topologicalLevels(dag);
  const waves: Wave[] = [];
  let waveIndex = 0;
  for (const level of levels) {
    for (let i = 0; i < level.length; i += opts.maxConcurrency) {
      const chunk = level.slice(i, i + opts.maxConcurrency);
      waves.push({ waveIndex, slices: chunk });
      waveIndex += 1;
    }
  }
  return waves;
}

/**
 * Backward-compat wrapper: flatten `planDispatchWaves(dag)` into a flat
 * sequence of stub `DispatchSpec`s. The original `runDag` /
 * `runLayeredDag` do NOT consume this; the wrapper exists only so
 * external callers that imported `planDispatch(dag)` keep their shape.
 */
export function planDispatch(dag: SliceDag): readonly DispatchSpec[] {
  const waves = planDispatchWaves(dag);
  const out: DispatchSpec[] = [];
  for (const w of waves) {
    for (const sliceId of w.slices) {
      out.push({ sliceId, role: '', label: null, prompt: '', contractBlock: '' });
    }
  }
  return out;
}
