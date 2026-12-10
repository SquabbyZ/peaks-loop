/**
 * The URL half of the prototype source policy: loopback, an explicitly
 * allowlisted private host, public deferral, and the addresses no allowlist may
 * ever reach.
 */
import { isLoopbackUrl, isPrivateHost } from '../url-trust.js';
import {
  PROTOTYPE_SOURCE_CODES,
  prototypeFailure,
  type PrototypeSource
} from './prototype-source-model.js';

const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const WINDOWS_DRIVE = /^[a-zA-Z]:[\\/]/;
const UNC_PREFIX = '\\\\';

const PUBLIC_DEFERRED_ACTIONS = [
  'Ask the LLM to screenshot the page at 390x844, 834x1112 and 1280x800 (or export it from the design tool), then pass the local HTML or PNG as the prototype.'
];

function unbracket(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
}

/* eslint-disable no-magic-numbers -- IPv4-mapped IPv6 packs two address bytes per group. */
/** A WHATWG-canonicalised IPv4-mapped IPv6 host as dotted IPv4, or null. */
function mappedIpv4(host: string): string | null {
  const match = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
  if (match === null) return null;
  const high = Number.parseInt(match[1] ?? '', 16);
  const low = Number.parseInt(match[2] ?? '', 16);
  return `${String(high >> 8)}.${String(high & 0xff)}.${String(low >> 8)}.${String(low & 0xff)}`;
}
/* eslint-enable no-magic-numbers */

const RESERVED_IPV4 =
  /^(?:0\.|169\.254\.|192\.0\.2\.|198\.18\.|198\.51\.100\.|203\.0\.113\.|22[4-9]\.|2[3-5]\d\.)/;

/**
 * True for an address no allowlist may ever reach: unspecified, link-local,
 * metadata, multicast, reserved or broadcast. The mapped-IPv6 case is decoded
 * first so `[::ffff:a9fe:a9fe]` cannot hide 169.254.169.254.
 */
export function isAlwaysRefusedHost(hostname: string): boolean {
  const host = unbracket(hostname).toLowerCase();
  const mapped = mappedIpv4(host);
  if (mapped !== null) return RESERVED_IPV4.test(mapped);
  if (host === '::') return true;
  if (
    host.startsWith('fe8') ||
    host.startsWith('fe9') ||
    host.startsWith('fea') ||
    host.startsWith('feb')
  ) {
    return true;
  }
  if (host.startsWith('ff')) return true;
  return RESERVED_IPV4.test(host);
}

export function looksLikeUrl(value: string): boolean {
  if (WINDOWS_DRIVE.test(value) || value.startsWith(UNC_PREFIX)) return false;
  return URL_SCHEME.test(value);
}

function allowlisted(host: string, hosts: readonly string[]): boolean {
  return hosts.some((candidate) => unbracket(candidate).toLowerCase() === host);
}

type ParsedHttpUrl = { ok: true; host: string } | ReturnType<typeof prototypeFailure>;

function parseHttpUrl(value: string): ParsedHttpUrl {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return prototypeFailure(
      PROTOTYPE_SOURCE_CODES.urlUnsafe,
      `${value} is not an absolute http(s) URL`
    );
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return prototypeFailure(PROTOTYPE_SOURCE_CODES.urlUnsafe, `${value} must use http or https`);
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return prototypeFailure(
      PROTOTYPE_SOURCE_CODES.urlUnsafe,
      'a prototype URL must not carry credentials'
    );
  }
  const host = unbracket(parsed.hostname).toLowerCase();
  if (host === '') {
    return prototypeFailure(PROTOTYPE_SOURCE_CODES.urlUnsafe, `${value} names no host`);
  }
  return { ok: true, host };
}

function urlSource(value: string, host: string, allowedPrivate: boolean): PrototypeSource {
  return {
    ok: true,
    kind: 'url',
    ref: value,
    url: value,
    host,
    loopback: !allowedPrivate && isLoopbackUrl(value),
    allowedPrivate
  };
}

function hostPolicy(
  value: string,
  host: string,
  allowPrivateHosts: readonly string[]
): PrototypeSource {
  if (isLoopbackUrl(value)) return urlSource(value, host, false);
  if (isAlwaysRefusedHost(host)) {
    return prototypeFailure(
      PROTOTYPE_SOURCE_CODES.urlUnsafe,
      `${host} is a metadata, link-local, multicast or reserved address; an allowlist cannot open it`
    );
  }
  if (!isPrivateHost(host)) {
    return prototypeFailure(
      PROTOTYPE_SOURCE_CODES.publicDeferred,
      `${host} is a public URL; phase 1 does not fetch public pages`,
      PUBLIC_DEFERRED_ACTIONS
    );
  }
  if (!allowlisted(host, allowPrivateHosts)) {
    return prototypeFailure(
      PROTOTYPE_SOURCE_CODES.urlPrivate,
      `${host} is a private/LAN host; pass it as --allow-private-host to capture it`
    );
  }
  return urlSource(value, host, true);
}

export function classifyUrl(value: string, allowPrivateHosts: readonly string[]): PrototypeSource {
  const parsed = parseHttpUrl(value);
  return parsed.ok ? hostPolicy(value, parsed.host, allowPrivateHosts) : parsed;
}

/**
 * Whether one in-page request may proceed. Loopback, an explicitly allowlisted
 * exact host and a public host continue; a private host that was not listed,
 * and any always-refused address, aborts.
 */
export function shouldAllowRequest(url: string, allowPrivateHosts: readonly string[]): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return true;
  const host = unbracket(parsed.hostname).toLowerCase();
  if (isLoopbackUrl(url)) return true;
  if (isAlwaysRefusedHost(host)) return false;
  if (allowlisted(host, allowPrivateHosts)) return true;
  return !isPrivateHost(host);
}
