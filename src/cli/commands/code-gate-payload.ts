/**
 * Read the PreToolUse hook JSON payload from stdin and parse it.
 *
 * Split out of `code-gate-command.ts` so the command stays under the
 * repository's file-size cap. The fail-open contract is unchanged and
 * deliberate: an empty or malformed payload is ALLOWED, and the command
 * reports that on stderr with the undecidable marker.
 */

type ParsedPayload = Record<string, unknown>;

/** The payload as bytes, or `''` when stdin could not be read. */
export async function readPayload(): Promise<string> {
  try {
    return await readStdin();
  } catch {
    // Empty / unreadable stdin → fail-open allow. The shell-script
    // sibling does the same.
    return '';
  }
}

/** The payload as an object, or `null` when it is empty or malformed. */
export function parsePayload(raw: string): ParsedPayload | null {
  if (raw.trim().length === 0) return null;
  let parsed: ParsedPayload | null = null;
  try {
    parsed = JSON.parse(raw) as ParsedPayload;
  } catch {
    // Malformed JSON → fail-open allow. Cannot decide safely.
    parsed = null;
  }
  return parsed;
}

function readStdin(): Promise<string> {
  return new Promise<string>((resolveFn, reject) => {
    let buf = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      buf += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    });
    process.stdin.on('end', () => resolveFn(buf));
    process.stdin.on('error', (err) => reject(err));
  });
}
