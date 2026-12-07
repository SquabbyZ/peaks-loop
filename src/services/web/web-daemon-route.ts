import type { BrowserSessionManager } from './browser-session-manager.js';
import { failureResponse, succeeded } from './web-daemon-envelope.js';
import type { WebOp, WebOpResponse } from './web-protocol.js';

/** The request's `dispatchId` when the caller sent none — same default as the CLI. */
const DEFAULT_DISPATCH_ID = 'current';

/**
 * Serve one op. Exported separately from the server so every verb's payload
 * shape and failure code are unit-testable without a socket.
 *
 * The manager arrives as a PROVIDER, not a value: acquiring it is what launches
 * chromium, so it must happen only for ops that actually need a page. An op the
 * daemon does not serve (`install`, `login`, a typo) must answer without
 * starting a browser at all.
 */
export async function routeOp(
  op: WebOp,
  args: Readonly<Record<string, unknown>>,
  managerFor: () => Promise<BrowserSessionManager>
): Promise<WebOpResponse> {
  const dispatchId = stringArg(args['dispatchId']) || DEFAULT_DISPATCH_ID;
  try {
    switch (op) {
      case 'open': {
        const manager = await managerFor();
        // The ONLY verb that accepts a profile (design §2). The name is passed
        // down raw and validated again in the manager: it arrives off the wire,
        // so the CLI's own check is not evidence here (same rule as S1's
        // `assertUnder` / sid-slug pair). A mistyped optional arg means "not
        // provided", never `[object Object]` — like every other optional arg.
        return succeeded(
          await manager.open(dispatchId, stringArg(args['url']), optionalArg(args['profile']))
        );
      }
      case 'text': {
        const manager = await managerFor();
        return succeeded(await manager.text(dispatchId, optionalArg(args['selector'])));
      }
      case 'snap': {
        const manager = await managerFor();
        return succeeded(await manager.snap(dispatchId, optionalArg(args['selector'])));
      }
      case 'click': {
        const manager = await managerFor();
        return succeeded(await manager.click(dispatchId, stringArg(args['selector'])));
      }
      case 'shot': {
        const manager = await managerFor();
        return succeeded(await manager.shot(dispatchId, optionalArg(args['selector'])));
      }
      case 'metrics': {
        const manager = await managerFor();
        return succeeded(await manager.metrics(dispatchId));
      }
      default:
        // `install` / `login` are S3/S4's; the slot exists so they can be
        // added here as one `case` each rather than by reshaping the router.
        return failureResponse(
          new Error(`WEB_OP_UNSUPPORTED: the daemon does not serve '${op}' yet`)
        );
    }
  } catch (error) {
    // Covers both the op itself and chromium acquisition (a missing download,
    // a resolvable-but-broken playwright).
    return failureResponse(error);
  }
}

function stringArg(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** An absent OR mistyped optional argument means "not provided", never `[object Object]`. */
function optionalArg(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}
