/**
 * Readers for the small JSON shapes the official lark-cli prints.
 *
 * `auth status` prints a plain object, device authorization prints a JSON
 * object with a verification URL, and the shortcut commands wrap their payload
 * in an `{ ok, data }` envelope. These readers return `undefined` (never a
 * fabricated value) when the shape does not match.
 */
import { parseJsonRecord } from './feishu-errors.js';

type AuthStatusView = {
  readonly identity: string;
  readonly authenticated: boolean;
  readonly appId: string | null;
  readonly brand: string | null;
  readonly note: string | null;
};

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** Read `lark-cli auth status --json`. */
export function readAuthStatusView(stdout: string): AuthStatusView | undefined {
  const parsed = parseJsonRecord(stdout);
  if (!parsed.ok) return undefined;
  const identity = stringOrNull(parsed.value.identity) ?? 'none';
  return {
    identity,
    authenticated: identity === 'user',
    appId: stringOrNull(parsed.value.appId),
    brand: stringOrNull(parsed.value.brand),
    note: stringOrNull(parsed.value.note)
  };
}

/** The first semantic version in either stream, or null when there is none. */
export function parseLarkCliVersion(stdout: string, stderr: string): string | null {
  const match = /(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)/.exec(`${stdout}\n${stderr}`);
  return match?.[1] ?? null;
}

/** The first `https://` URL in arbitrary text, with trailing punctuation trimmed. */
function firstHttpsUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match = /https:\/\/[^\s"'<>]+/.exec(value);
  const raw = match?.[0];
  if (raw === undefined) return null;
  return raw.replace(/[),.;]+$/, '');
}

type ConnectNoWaitOutput = {
  readonly verificationUrl: string;
  readonly deviceCode: string | null;
  readonly expiresIn: number | null;
};

/** Read `lark-cli auth login --recommend --no-wait --json`. */
export function readConnectNoWaitOutput(stdout: string): ConnectNoWaitOutput | undefined {
  const parsed = parseJsonRecord(stdout);
  if (parsed.ok) {
    const url =
      firstHttpsUrl(parsed.value.verification_url) ??
      firstHttpsUrl(parsed.value.verification_uri_complete);
    if (url !== null) {
      return {
        verificationUrl: url,
        deviceCode: stringOrNull(parsed.value.device_code),
        expiresIn: typeof parsed.value.expires_in === 'number' ? parsed.value.expires_in : null
      };
    }
  }
  const fallback = firstHttpsUrl(stdout);
  if (fallback !== null) {
    return { verificationUrl: fallback, deviceCode: null, expiresIn: null };
  }
  return undefined;
}
