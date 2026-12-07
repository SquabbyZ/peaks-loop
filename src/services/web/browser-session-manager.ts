/**
 *
 * One browser process per session; one browser CONTEXT per dispatch (Q8). The
 * context is what isolates cookies/localStorage between dispatches, which is
 * why the per-dispatch `pw-profiles/<dispatchId>` convention stores a
 * Playwright `storageState.json` and never a Chromium `userDataDir`
 * (orchestrator decision C1 — `launchPersistentContext` would spawn one browser
 * process per dispatch and violate Q8).
 *
 * Every write target is passed through `assertUnder` and every screenshot uses
 * an explicit absolute `path`, so nothing can land in the project root (AC1).
 *
 * `open` may additionally name a user-level LOGIN PROFILE (design §2:
 * `peaks web open <url> [--profile <name>]`, the only verb that takes one). That
 * profile is **READ-ONLY here**: it is loaded into the dispatch's context and is
 * never written back. Whether an automated browse should refresh a user-level
 * credential file is an undecided design question, so this module does not
 * decide it — see `contextFor`.
 *
 * The vitals, URL/shape guards, teardown and profile-path helpers live in the
 * `browser-session-*` siblings beside this file; all public names are
 * re-exported here.
 */
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname } from 'node:path';

import { capText, MAX_SNAP_BYTES, MAX_SNAP_DEPTH, MAX_TEXT_BYTES } from './bounded-output.js';
import { existingProfileStatePath } from './browser-session-profile.js';
import { closeSessions } from './browser-session-teardown.js';
import { assertNavigableUrl, asAriaNodes, shotTimestamp } from './browser-session-guards.js';
import type {
  BrowserSessionManagerOptions,
  CloseAllResult,
  DispatchSession,
  WebMetricsResult,
  WebSnapResult,
  WebTextResult
} from './browser-session-types.js';
import { readVitals, VITALS_INIT_SCRIPT } from './browser-session-vitals.js';
import type { PwBrowser, PwContext, PwPage } from './playwright-loader.js';
import { pruneAriaSnapshot, renderSnapshot } from './snapshot-pruner.js';
import {
  assertUnder,
  webContextStatePath,
  webDir,
  webProfilesDir,
  webShotPath
} from './web-artifact-paths.js';
import { resolveProfileName } from './web-login-profile.js';

export type {
  BrowserSessionManagerOptions,
  CloseAllResult,
  StateWriteFailure,
  WebMetricsResult,
  WebSnapResult,
  WebTextResult
} from './browser-session-types.js';
export { boundedTeardownStep } from './browser-session-teardown.js';

/**
 * The most distinct dispatch contexts one daemon will hold open.
 *
 * A `dispatchId` comes off the wire and there is deliberately no idle-exit
 * (Q7), so an unbounded map would let a token-holder grow the daemon's memory
 * one context at a time for its whole life. Past the cap the op is refused by
 * name rather than silently evicting a context a live dispatch is still using.
 */
const MAX_DISPATCH_CONTEXTS = 32;

export class BrowserSessionManager {
  private readonly browser: PwBrowser;
  private readonly projectRoot: string;
  private readonly sessionId: string;
  private readonly sessions = new Map<string, DispatchSession>();

  constructor(browser: PwBrowser, options: BrowserSessionManagerOptions) {
    this.browser = browser;
    this.projectRoot = options.projectRoot;
    this.sessionId = options.sessionId;
  }

  /**
   * The context for a dispatch, created on first use and reused afterwards.
   *
   * `profile` names a user-level login profile (`peaks web login --profile`) to
   * build the context from. When given it REPLACES the dispatch's own state: a
   * context holds one storage state, so "start from the profile" and "start from
   * the per-dispatch state" are alternatives, not layers.
   *
   * The profile is **READ-ONLY**. This module reads it into the context and
   * never writes, refreshes or trims it — write-back is an undecided design
   * question (it would keep a login fresh without re-running `login`, and it
   * would also let an automated browse silently rewrite a user-level credential
   * file), so this slice does not decide it. `closeAll` still persists the
   * dispatch's OWN `pw-profiles/<dispatchId>/storageState.json`; nothing under
   * `~/.peaks/web-profiles/` is ever created or modified from here.
   *
   * The name is validated HERE and not only in the CLI, because it arrives off
   * the wire: `resolveProfileName` is the SAME resolver `login` uses (folds to
   * lower case, refuses a traversing name, a leading dot, a device name), and
   * the read is anchored with `assertUnder`. A profile that does not exist is a
   * NAMED failure — falling through to an unauthenticated context would answer
   * "open this with my profile" with a logged-out browser and no signal.
   */
  async contextFor(dispatchId: string, rawProfile?: string): Promise<PwContext> {
    // Resolved before the dedup check, so the value compared below is the
    // canonical, ≤64-char name and never the raw text off the wire.
    const profile = rawProfile === undefined ? null : resolveProfileName(rawProfile);
    const existing = this.sessions.get(dispatchId);
    if (existing !== undefined) {
      if (profile !== null && profile !== existing.profile) {
        // Not a silent wrong answer: this dispatch already has a context and it
        // was NOT built from the profile just asked for, so reusing it would
        // serve a request for one profile with a browser logged in as another
        // (or as nobody).
        throw new Error(
          `WEB_PROFILE_CONFLICT: dispatch ${dispatchId} already has a browser context ` +
            (existing.profile === null
              ? 'that was not created from a profile'
              : `created from profile "${existing.profile}"`) +
            `; it cannot be reopened as "${profile}" — use a fresh dispatch id or stop the daemon`
        );
      }
      return existing.context;
    }
    if (this.sessions.size >= MAX_DISPATCH_CONTEXTS) {
      throw new Error(
        `WEB_DISPATCH_LIMIT: this daemon already holds ${String(MAX_DISPATCH_CONTEXTS)} dispatch contexts; ` +
          'stop the daemon to release them'
      );
    }
    const statePath = webContextStatePath(this.projectRoot, this.sessionId, dispatchId);
    // The state file lives under `pw-profiles/`, a SIBLING of `web/` — guarding
    // it with `webDir` rejects every dispatch.
    assertUnder(statePath, webProfilesDir(this.projectRoot, this.sessionId));
    const profileStatePath = profile === null ? null : existingProfileStatePath(profile);
    const context = await this.browser.newContext({
      acceptDownloads: false,
      ...(profileStatePath !== null
        ? { storageState: profileStatePath }
        : existsSync(statePath)
          ? { storageState: statePath }
          : {})
    });
    await context.addInitScript(VITALS_INIT_SCRIPT);
    this.sessions.set(dispatchId, { context, profile, page: null });
    return context;
  }

  async open(
    dispatchId: string,
    url: string,
    profile?: string
  ): Promise<{ url: string; title: string }> {
    assertNavigableUrl(url);
    const page = await this.pageFor(dispatchId, profile);
    await page.goto(url, { waitUntil: 'load' });
    // `url()` after redirects and `title()` are both page-controlled.
    return {
      url: capText(page.url(), MAX_TEXT_BYTES).text,
      title: capText(await page.title(), MAX_TEXT_BYTES).text
    };
  }

  async text(dispatchId: string, selector?: string): Promise<WebTextResult> {
    const page = await this.pageFor(dispatchId);
    const raw = await page.locator(selector ?? 'body').innerText();
    const capped = capText(raw, MAX_TEXT_BYTES);
    return { text: capped.text, truncated: capped.truncated, droppedBytes: capped.droppedBytes };
  }

  /**
   * Primary path is `locator.ariaSnapshotJSON()` (Playwright 1.63, our exact
   * pin). We do NOT re-derive the tree from the YAML form: parsing YAML by
   * indentation is the fragile option, and under an exact pin the JSON API is
   * always present (tech-doc §4.1/§4.2). A missing API is an explicit error
   * rather than a silent degradation.
   */
  async snap(dispatchId: string, selector?: string): Promise<WebSnapResult> {
    const page = await this.pageFor(dispatchId);
    const locator = page.locator(selector ?? 'body');
    const captureJson = locator.ariaSnapshotJSON?.bind(locator);
    if (captureJson === undefined) {
      throw new Error(
        `WEB_SNAP_UNSUPPORTED: locator.ariaSnapshotJSON is missing (peaks web pins playwright@1.63.0)`
      );
    }
    const raw = await captureJson({ mode: 'default', depth: MAX_SNAP_DEPTH });
    const pruned = pruneAriaSnapshot(asAriaNodes(raw));
    const capped = capText(renderSnapshot(pruned.nodes), MAX_SNAP_BYTES);
    return {
      snapshot: capped.text,
      droppedNodes: pruned.droppedNodes,
      depthCapped: pruned.depthCapped,
      nodeCapped: pruned.nodeCapped,
      truncated: capped.truncated,
      droppedBytes: capped.droppedBytes
    };
  }

  async click(dispatchId: string, selector: string): Promise<{ result: string }> {
    const page = await this.pageFor(dispatchId);
    await page.locator(selector).click();
    // The interpolated title is page-controlled; only the selector is ours.
    return {
      result: capText(`clicked ${selector} (page: ${await page.title()})`, MAX_TEXT_BYTES).text
    };
  }

  /**
   * Screenshot to an absolute path under `web/`. Always an explicit `path`:
   * never the Playwright default, and never a Buffer we write ourselves
   * (tech-doc §7.2 rule 3).
   */
  async shot(dispatchId: string, selector?: string): Promise<{ path: string; bytes: number }> {
    const page = await this.pageFor(dispatchId);
    const target = webShotPath(this.projectRoot, this.sessionId, shotTimestamp());
    assertUnder(target, webDir(this.projectRoot, this.sessionId));
    mkdirSync(dirname(target), { recursive: true });
    if (selector === undefined) {
      await page.screenshot({ path: target, type: 'png' });
    } else {
      await page.locator(selector).screenshot({ path: target, type: 'png' });
    }
    return { path: target, bytes: statSync(target).size };
  }

  /**
   * Core Web Vitals for the dispatch's page. Returns `available: false` with a
   * reason — never fabricated zeros — when there is no observation window
   * (orchestrator decision C4), and never echoes the page's object back: only
   * the three contract keys, only finite numbers (R2).
   */
  async metrics(dispatchId: string): Promise<WebMetricsResult> {
    const session = this.sessions.get(dispatchId);
    if (session === undefined || session.page === null) {
      return { available: false, reason: 'no-observation-window', values: null };
    }
    const values = readVitals(
      await session.page.evaluate<unknown>('globalThis.__peaksWebVitals ?? null')
    );
    if (values === null) {
      return { available: false, reason: 'no-observation-window', values: null };
    }
    return { available: true, reason: null, values };
  }

  /**
   * Persist each dispatch's storage state, then close every context exactly
   * once. A state file that cannot be written must not block shutdown — but it
   * must be reported: a silent skip here kills S4's persistence with no signal
   * anywhere (R1).
   */
  async closeAll(): Promise<CloseAllResult> {
    return closeSessions(this.sessions, this.projectRoot, this.sessionId);
  }

  private async pageFor(dispatchId: string, profile?: string): Promise<PwPage> {
    // Called on EVERY path, not only when the dispatch has no session yet:
    // `contextFor` is already the dedup lookup (it returns the existing
    // context), and reuse is where a profile mismatch has to be caught.
    await this.contextFor(dispatchId, profile);
    const active = this.sessions.get(dispatchId);
    if (active === undefined) {
      throw new Error(`WEB_CONTEXT_MISSING: no browser context for dispatch ${dispatchId}`);
    }
    if (active.page === null) {
      active.page = await active.context.newPage();
    }
    return active.page;
  }
}
