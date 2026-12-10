/**
 * The OpenDesign fetch orchestrator.
 *
 * Local first: a package present in the supplied folder is used in place and
 * only inspected. Otherwise the canonical files are fetched from the fixed
 * official raw URL into `.peaks/_runtime/<sessionId>/design/open-design/`.
 * Nothing in the repository is written.
 */
import { fetchGithubTemplate, fetchGithubSystem } from './fetch-github.js';
import { fetchLocalSystem, fetchLocalTemplate, findLocalPackage } from './fetch-local.js';
import { fetchFailure, type FetchInput, type FetchResult } from './fetch-model.js';
import { isOpenDesignSlug } from './remote.js';

export type {
  FetchFailure,
  FetchInput,
  FetchProvenance,
  FetchResult,
  FetchSource,
  FetchSuccess
} from './fetch-model.js';

const SLUG_ACTIONS = ['Pick a package from the catalog instead of typing an id.'];
const LOCAL_ACTIONS = [
  'Provide a local OpenDesign folder that contains this package, or let the command fetch it.'
];

/** Local first; the fixed official GitHub path only when no local package exists. */
export async function fetchOpenDesign(input: FetchInput): Promise<FetchResult> {
  if (!isOpenDesignSlug(input.slug)) {
    return fetchFailure(
      'DESIGN_FETCH_SLUG_INVALID',
      'the slug must match /^[a-z0-9-]+$/',
      SLUG_ACTIONS
    );
  }
  const source = input.source ?? 'auto';
  const localDir = findLocalPackage(input);
  if (source !== 'github' && localDir !== null) {
    return input.kind === 'system'
      ? fetchLocalSystem(input, localDir)
      : fetchLocalTemplate(input, localDir);
  }
  if (source === 'local') {
    return fetchFailure(
      'DESIGN_FETCH_LOCAL_MISSING',
      `no local ${input.kind} package named ${input.slug} was found`,
      LOCAL_ACTIONS
    );
  }
  return input.kind === 'system' ? fetchGithubSystem(input) : fetchGithubTemplate(input);
}
