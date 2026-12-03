/**
 * `status` and `connect` over the official lark-cli.
 *
 * `connect` starts the non-blocking device flow and returns the URL the person
 * must approve. The device code it carries is the only way to finish later; the
 * adapter neither opens the link nor persists the code.
 */
import {
  parseLarkCliVersion,
  readAuthStatusView,
  readConnectNoWaitOutput
} from './feishu-auth-output.js';
import { failure, success, type FeishuResult } from './feishu-errors.js';
import {
  invoke,
  invokeWithTimeout,
  mapped,
  resolveExecutable,
  type FeishuDeps
} from './feishu-runtime.js';
import { validateFeishuUrl } from './feishu-url-trust.js';

export type FeishuStatusData = {
  readonly installed: true;
  readonly executablePath: string;
  readonly version: string | null;
  readonly authenticated: boolean;
  readonly identity: string;
  readonly appId: string | null;
  readonly brand: string | null;
  readonly note: string | null;
};

/** Report install and authentication state without installing or configuring anything. */
export async function getFeishuStatus(
  deps: FeishuDeps = {}
): Promise<FeishuResult<FeishuStatusData>> {
  const executable = resolveExecutable(deps);
  if (!executable.ok) return executable;

  const versionRun = await invoke(deps, executable.path, ['--version']);
  const version = parseLarkCliVersion(versionRun.stdout, versionRun.stderr);
  const statusRun = await invoke(deps, executable.path, ['auth', 'status', '--json']);
  if (!statusRun.ok) return mapped(statusRun, executable.path);

  const view = readAuthStatusView(statusRun.stdout);
  if (view === undefined) {
    return failure(
      'FEISHU_CLI_ERROR',
      'lark-cli auth status returned output that was not a JSON object.',
      ['Run `peaks feishu status` again; if it repeats, inspect lark-cli directly.'],
      { executablePath: executable.path }
    );
  }

  return success(
    {
      installed: true,
      executablePath: executable.path,
      version,
      authenticated: view.authenticated,
      identity: view.identity,
      appId: view.appId,
      brand: view.brand,
      note: view.note
    },
    view.authenticated
      ? []
      : ['lark-cli is installed but no user identity is authenticated; run `peaks feishu connect`.']
  );
}

export type FeishuConnectData = {
  readonly url: string | null;
  readonly instruction: string;
  readonly state: 'connected' | 'pending';
  readonly deviceCode?: string | null | undefined;
  readonly expiresIn?: number | null | undefined;
};

export type FeishuConnectOptions = {
  readonly deviceCode?: string | undefined;
};

async function alreadyAuthenticated(deps: FeishuDeps, executablePath: string): Promise<boolean> {
  const status = await invoke(deps, executablePath, ['auth', 'status', '--json']);
  if (!status.ok) return false;
  return readAuthStatusView(status.stdout)?.authenticated === true;
}

// The resume call polls until the user approves or lark-cli's own window ends;
// it gets a 10-minute budget instead of the 30 s default so a slow approval is
// not reported as a timeout.
// eslint-disable-next-line no-magic-numbers -- 10 minutes in milliseconds
const RESUME_LOGIN_TIMEOUT_MS = 10 * 60 * 1000;

async function resumeLogin(
  deps: FeishuDeps,
  executablePath: string,
  deviceCode: string
): Promise<FeishuResult<FeishuConnectData>> {
  const resume = await invokeWithTimeout(
    deps,
    executablePath,
    ['auth', 'login', '--device-code', deviceCode, '--json'],
    deps.timeoutMs ?? RESUME_LOGIN_TIMEOUT_MS
  );
  if (!resume.ok) return mapped(resume, executablePath);

  const status = await invoke(deps, executablePath, ['auth', 'status', '--json']);
  if (!status.ok) return mapped(status, executablePath);
  const view = readAuthStatusView(status.stdout);
  if (view?.authenticated === true) {
    return success({
      url: null,
      instruction: 'Authorization completed. Run `peaks feishu status` to confirm.',
      state: 'connected'
    });
  }
  if (view === undefined) {
    return failure(
      'FEISHU_CLI_ERROR',
      'lark-cli auth status returned output that was not a JSON object.',
      ['Run `peaks feishu status` again; if it repeats, inspect lark-cli directly.'],
      { executablePath }
    );
  }
  return failure(
    'FEISHU_NOT_AUTHENTICATED',
    `lark-cli exited 0 but auth status still reports identity ${view.identity}.`,
    [
      'Ask the user to approve the link, then run `peaks feishu connect --device-code <code>` again.'
    ],
    { executablePath, identity: view.identity }
  );
}

async function startNoWaitLogin(
  deps: FeishuDeps,
  executablePath: string
): Promise<FeishuResult<FeishuConnectData>> {
  const login = await invoke(deps, executablePath, [
    'auth',
    'login',
    '--recommend',
    '--no-wait',
    '--json'
  ]);
  if (!login.ok) return mapped(login, executablePath);

  const output = readConnectNoWaitOutput(login.stdout);
  if (output === undefined) {
    return failure(
      'FEISHU_CLI_ERROR',
      'lark-cli did not return an authorization URL.',
      ['Retry `peaks feishu connect`; no authorization link was produced.'],
      { executablePath }
    );
  }

  const trust = validateFeishuUrl(output.verificationUrl);
  if (!trust.ok) {
    return failure(
      trust.code,
      trust.reason,
      ['Do not open the URL. Retry `peaks feishu connect`; the adapter refused a non-Feishu link.'],
      { executablePath }
    );
  }

  return success(
    {
      url: output.verificationUrl,
      instruction:
        'Open the link in a browser and approve access. Then finish with `peaks feishu connect --device-code <code>` using the device code in this envelope.',
      state: 'pending',
      deviceCode: output.deviceCode,
      expiresIn: output.expiresIn
    },
    ['peaks-loop does not open the link and does not persist the device code.']
  );
}

/** Start or finish the official device-authorization flow. */
export async function connectFeishu(
  options: FeishuConnectOptions = {},
  deps: FeishuDeps = {}
): Promise<FeishuResult<FeishuConnectData>> {
  const executable = resolveExecutable(deps);
  if (!executable.ok) return executable;

  const deviceCode = options.deviceCode?.trim();
  if (deviceCode !== undefined && deviceCode.length > 0) {
    return resumeLogin(deps, executable.path, deviceCode);
  }
  if (await alreadyAuthenticated(deps, executable.path)) {
    return success({ url: null, instruction: 'Already authenticated.', state: 'connected' });
  }
  return startNoWaitLogin(deps, executable.path);
}
