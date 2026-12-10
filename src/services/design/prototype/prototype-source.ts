/**
 * Prototype source policy: a local HTML/PNG file, a loopback URL, or a private
 * LAN URL whose exact host the caller allowlisted. A public HTTPS URL is
 * deferred to phase 2. Metadata, link-local, unspecified, multicast and reserved
 * addresses are refused BEFORE the allowlist is read, so listing one cannot
 * launder it.
 *
 * The file half lives in `prototype-file-source.ts`, the URL half in
 * `prototype-url-policy.ts`; this module is the single entry point.
 */
import { classifyFile } from './prototype-file-source.js';
import {
  PROTOTYPE_SOURCE_CODES,
  prototypeFailure,
  type PrototypeSource
} from './prototype-source-model.js';
import { classifyUrl, looksLikeUrl } from './prototype-url-policy.js';

export type {
  PrototypeSource,
  PrototypeSourceFailure,
  PrototypeSourceOk
} from './prototype-source-model.js';
export { PROTOTYPE_SOURCE_CODES } from './prototype-source-model.js';
export { isAlwaysRefusedHost, shouldAllowRequest } from './prototype-url-policy.js';

/** Classify one prototype value against the local/loopback/LAN policy. */
export function classifyPrototypeSource(input: {
  projectRoot: string;
  value: string;
  allowPrivateHosts?: readonly string[];
}): PrototypeSource {
  const value = input.value.trim();
  if (value === '') {
    return prototypeFailure(PROTOTYPE_SOURCE_CODES.usage, 'a prototype path or URL is required');
  }
  if (looksLikeUrl(value)) {
    return classifyUrl(value, input.allowPrivateHosts ?? []);
  }
  return classifyFile(input.projectRoot, value);
}
