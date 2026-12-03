/**
 * URL trust for the optional Feishu capability.
 *
 * Only `https:` URLs on a Feishu/Lark tenant domain are accepted. Spark app
 * links (`/page/...`), raw IP hosts, localhost and URLs with embedded
 * credentials are refused before any lark-cli process starts, so an untrusted
 * link never reaches the external CLI.
 */
import { isIP } from 'node:net';

/** Tenant domains the public Feishu/Lark cloud uses. */
const FEISHU_ALLOWED_SUFFIXES = ['feishu.cn', 'larksuite.com', 'larksuite.com.cn'] as const;

type FeishuUrlRejectionCode =
  | 'FEISHU_URL_INVALID'
  | 'FEISHU_URL_NOT_HTTPS'
  | 'FEISHU_URL_IP_HOST'
  | 'FEISHU_URL_LOCALHOST'
  | 'FEISHU_URL_PAGE_NOT_DOCUMENT'
  | 'FEISHU_URL_UNTRUSTED_HOST';

type FeishuUrlValidation =
  | { readonly ok: true; readonly url: URL }
  | { readonly ok: false; readonly code: FeishuUrlRejectionCode; readonly reason: string };

function hostMatches(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

type Rejection = Extract<FeishuUrlValidation, { ok: false }>;

function reject(code: FeishuUrlRejectionCode, reason: string): Rejection {
  return { ok: false, code, reason };
}

function parseHttpsUrl(input: string): { ok: true; url: URL } | Rejection {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return reject('FEISHU_URL_INVALID', 'The value is not a valid URL.');
  }
  if (url.protocol !== 'https:') {
    return reject('FEISHU_URL_NOT_HTTPS', `Only https URLs are accepted; received ${url.protocol}`);
  }
  if (url.username.length > 0 || url.password.length > 0) {
    return reject('FEISHU_URL_INVALID', 'URLs with embedded credentials are not accepted.');
  }
  return { ok: true, url };
}

function hostRejection(host: string): Rejection | undefined {
  if (host === 'localhost' || host.endsWith('.localhost')) {
    return reject('FEISHU_URL_LOCALHOST', 'localhost is not a Feishu tenant host.');
  }
  const ipCandidate = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  if (isIP(ipCandidate) !== 0) {
    return reject('FEISHU_URL_IP_HOST', 'Raw IP hosts are not accepted.');
  }
  return undefined;
}

function pagePathRejection(pathname: string): Rejection | undefined {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return reject('FEISHU_URL_INVALID', 'The URL path is not valid percent-encoding.');
  }
  if (/^\/page(?:\/|$)/i.test(decoded)) {
    return reject(
      'FEISHU_URL_PAGE_NOT_DOCUMENT',
      'The /page/ path is a Spark app link, not a cloud document; use the document URL instead.'
    );
  }
  return undefined;
}

/** Validate one user-supplied document URL against the Feishu allowlist. */
export function validateFeishuUrl(input: string): FeishuUrlValidation {
  const parsed = parseHttpsUrl(input);
  if (!parsed.ok) return parsed;

  const host = parsed.url.hostname.toLowerCase().replace(/\.$/, '');
  const hostProblem = hostRejection(host);
  if (hostProblem !== undefined) return hostProblem;

  const pageProblem = pagePathRejection(parsed.url.pathname);
  if (pageProblem !== undefined) return pageProblem;

  if (!FEISHU_ALLOWED_SUFFIXES.some((domain) => hostMatches(host, domain))) {
    return reject(
      'FEISHU_URL_UNTRUSTED_HOST',
      `Host ${host} is not a Feishu/Lark tenant domain. Allowed: ` +
        '*.feishu.cn, *.larksuite.com, *.larksuite.com.cn.'
    );
  }
  return { ok: true, url: parsed.url };
}
