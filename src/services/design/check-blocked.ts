/**
 * The sentence and the next action each blocked design check code reports.
 *
 * Extracted verbatim from `acceptance.ts` (S6 round 6) so the new
 * `DESIGN_ROUTE_MISMATCH` entry fits the file-size cap. Mechanical move only —
 * `acceptance.ts` re-exports every symbol from its original path, so no caller
 * changes. A blocked code with no next action tells the LLM nothing to do, so
 * the two records are kept side by side and every code is registered in both.
 */

/** The sentence each blocked check code reports; `blockedMessage` falls back to the code. */
export const CHECK_BLOCKED_MESSAGES: Record<string, string> = {
  DESIGN_ENGINE_UNAVAILABLE:
    'designlang is not installed; it is an optional add-on, installed on demand.',
  DESIGN_ENGINE_VERSION_UNSUPPORTED:
    'The installed designlang major is not the one this adapter was written against.',
  DESIGN_BROWSER_UNAVAILABLE:
    'No reusable Chrome or cached Chromium was found; set CHROME_PATH or install Chrome in the standard app location (peaks never downloads a browser).',
  DESIGN_RENDER_URL_MISSING:
    'No render URL is configured: pass --url, set PEAKS_DESIGN_URL, or record render.url or render.port in design/engine.json.',
  DESIGN_URL_UNTRUSTED:
    'The render URL or page is outside the trust boundary: use a loopback URL, or record this exact URL as render.url in design/engine.json.',
  DESIGN_RENDER_UNREACHABLE: 'The render URL did not answer; start the app or re-run with --start.',
  DESIGN_RENDER_NO_EVIDENCE:
    'A designlang check exited 0 without its JSON evidence; the render verdict cannot pass.',
  DESIGN_PAGE_UNUSABLE:
    'The page cannot be judged: it is blank, redirected to a sign-in wall, or rendered no text. An unusable page is blocked, never a fail.',
  DESIGN_ROUTE_MISMATCH:
    'The page did not render the route under check: its identity text, or the marker design/paved-road.json declared for the route, did not match. A route mismatch is blocked, never a fail.',
  DESIGN_RENDER_RETRYABLE:
    'designlang could not navigate the page before its budget elapsed; this is retryable — start the app and re-run the check.',
  DESIGN_START_COMMAND_MISSING:
    'No render.startCommand is recorded in design/engine.json; record one or start the app yourself.',
  DESIGN_START_COMMAND_EXITED:
    'The start command exited before the render URL answered; fix the command or start the app yourself.',
  DESIGN_START_NOT_ALLOWED:
    'design/engine.json records startPolicy "never"; only a policy of "on-request" allows --start.',
  DESIGN_SESSION_ID_INVALID:
    'The session id used for the grade output must be a single path segment (no "..", "/", or "\\").',
  DESIGN_CONTRACT_INVALID:
    'design/tokens.json or design/engine.json is invalid; run `peaks design init` to rewrite both.',
  DESIGN_SCREENSHOT_PATH_UNSAFE:
    'A --screenshots path escapes the project root (or is not a file path); use a path inside the project.',
  DESIGN_SCREENSHOT_UNSUPPORTED:
    'A --screenshots entry has an unsupported extension; use .png, .jpg, .jpeg or .webp.',
  DESIGN_SCREENSHOT_TOO_LARGE:
    'A --screenshots entry exceeds the 2 MiB cap; shrink the screenshot and re-run.',
  DESIGN_SCREENSHOT_UNREADABLE:
    'A --screenshots entry could not be read; check the path and permissions.',
  DESIGN_SCREENSHOT_INVALID:
    'A --screenshots entry has no readable PNG/JPEG/WebP header, so its dimensions cannot be measured.',
  DESIGN_SCREENSHOT_REVIEW_UNREADABLE:
    'The --screenshot-review JSON file could not be read; check the path.',
  DESIGN_SCREENSHOT_REVIEW_INVALID:
    'The --screenshot-review document does not match the review schema (schemaVersion 1, reviewedBy, 1..5 rubric).',
  DESIGN_SCREENSHOT_REVIEW_MISMATCH:
    'The --screenshot-review entries do not match the inspected screenshots by path or sha256; never invent scores.',
  DESIGN_CRITIQUE_REVIEW_UNREADABLE:
    'The --review critique JSON file could not be read; check the path.',
  DESIGN_CRITIQUE_REVIEW_INVALID:
    'The --review document does not match the critique schema v2 (eight 1..5 dimensions, findings and exactly three directions).',
  DESIGN_CRITIQUE_SCHEMA_UNSUPPORTED:
    'The --review document schemaVersion is not 2; write the critique with schemaVersion 2.',
  DESIGN_CRITIQUE_IMAGE_MISSING:
    'The critique review has no entry for a supplied screenshot; every --screenshots path needs one review image.',
  DESIGN_CRITIQUE_IMAGE_EXTRA:
    'The critique review names screenshots that were not supplied; match every review image to a --screenshots path.',
  DESIGN_CRITIQUE_IMAGE_MISMATCH:
    'A critique review digest does not match the inspected screenshot; never invent a score.',
  DESIGN_CRITIQUE_OUT_PATH_UNSAFE:
    'The --out path escapes the project root; write the critique report inside the project.',
  DESIGN_CRITIQUE_WRITE_FAILED:
    'The critique report could not be written; check the project directory permissions.'
};

export function blockedMessage(code: string): string {
  return CHECK_BLOCKED_MESSAGES[code] ?? code;
}

/** The next action each blocked check code offers; `pass` and `fail` carry their own. */
export const CHECK_BLOCKED_ACTIONS: Record<string, string[]> = {
  DESIGN_RENDER_REQUIRED: [
    'Re-run without --source-only to run G2, or record an acceptance with --allow-source-only and --accept-note "<their words>".'
  ],
  DESIGN_ENGINE_UNAVAILABLE: [
    'Ask the person before installing the optional designlang add-on on demand (set PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 to reuse system Chrome, or point Playwright at a browser mirror).'
  ],
  DESIGN_ENGINE_VERSION_UNSUPPORTED: [
    'Update peaks-loop or designlang so the installed major matches the adapter.'
  ],
  DESIGN_BROWSER_UNAVAILABLE: [
    'Reuse an installed Chrome (set CHROME_PATH or put Chrome in the standard app location) or use the Chromium cached by Playwright MCP (peaks never downloads a browser), then re-run the check.'
  ],
  DESIGN_RENDER_URL_MISSING: [
    'Pass --url, set PEAKS_DESIGN_URL, or record render.url or render.port in design/engine.json.'
  ],
  DESIGN_URL_UNTRUSTED: [
    'Use a loopback URL, or record the exact URL as render.url in design/engine.json.'
  ],
  DESIGN_RENDER_UNREACHABLE: [
    'Start the app, or record render.startCommand and re-run with --start.'
  ],
  DESIGN_RENDER_NO_EVIDENCE: [
    'Run the designlang check by hand to see why it printed no JSON, then re-run the check.'
  ],
  DESIGN_PAGE_UNUSABLE: [
    'Start the app, open the exact page URL yourself, and point --url at a route that renders its content.'
  ],
  DESIGN_ROUTE_MISMATCH: [
    'Open the exact page URL yourself and confirm it renders the route under check; fix the route or sign in, or declare the marker design/paved-road.json routeMarkers matches in the page title or a heading.'
  ],
  DESIGN_RENDER_RETRYABLE: [
    'Start the app so the page answers, then re-run the check; a navigation timeout is not a design verdict.'
  ],
  DESIGN_START_COMMAND_MISSING: [
    'Record render.startCommand with `peaks design init --start <command>`, or start the app yourself.'
  ],
  DESIGN_START_COMMAND_EXITED: [
    'Fix the recorded start command so it keeps running, then re-run with --start.'
  ],
  DESIGN_START_NOT_ALLOWED: [
    'Re-run `peaks design init --start <command>` so the policy is on-request, or start the app yourself.'
  ],
  DESIGN_SESSION_ID_INVALID: [
    'Pass --session-id with a single path segment (no ".." or path separators).'
  ],
  DESIGN_CHANGE_SET_UNKNOWN: [
    'Supply --files, or --rid with --session-id, or a --base ref so the change set is known.'
  ],
  DESIGN_SOURCE_CHECK_DEGRADED: [
    'Move the changed pages under design/paved-road.json pageRoots, or narrow --files to files the source scanner covers.'
  ],
  DESIGN_CONTRACT_INVALID: [
    'Run `peaks design init` to rewrite design/tokens.json and design/engine.json.'
  ],
  DESIGN_BASELINE_INVALID: [
    'Re-record the route baseline on a green run: schemaVersion 1 plus route, baseCommit and baselineUrl.'
  ],
  DESIGN_FIDELITY_MIN_INVALID: [
    'Pass --min as an integer 0..100 (the G3a default is 90), then re-run the check.'
  ],
  DESIGN_FIDELITY_URL_UNREACHABLE: [
    'Start the baseline and candidate renders; both must answer HTTP 200 before the comparison runs.'
  ],
  DESIGN_FIDELITY_NO_EVIDENCE: [
    'Run `designlang fidelity` by hand to see why it wrote no fidelity.json, then re-run the check.'
  ],
  DESIGN_FIDELITY_SELF_COMPARE: [
    'Point the baseline at a render of the base revision, not at the candidate URL.'
  ],
  DESIGN_RUBRIC_MISSING: [
    'Ask peaks-ui to write the archetype rubric under the session design directory, then re-run.'
  ],
  DESIGN_RUBRIC_INVALID: [
    'Ask peaks-ui to fix the rubric envelope (schemaVersion 1, matching rid/archetype, six 1-5 scores).'
  ],
  DESIGN_SCREENSHOT_PATH_UNSAFE: [
    'Pass a screenshot path inside the project root (no ".." escape).'
  ],
  DESIGN_SCREENSHOT_UNSUPPORTED: [
    'Convert the screenshot to PNG, JPEG or WebP, then re-run with --screenshots.'
  ],
  DESIGN_SCREENSHOT_TOO_LARGE: [
    'Shrink or recompress the screenshot below 2 MiB, then re-run with --screenshots.'
  ],
  DESIGN_SCREENSHOT_UNREADABLE: [
    'Confirm the screenshot exists and is readable, then re-run with --screenshots.'
  ],
  DESIGN_SCREENSHOT_INVALID: [
    'Re-capture the screenshot as a valid PNG, JPEG or WebP, then re-run with --screenshots.'
  ],
  DESIGN_SCREENSHOT_REVIEW_UNREADABLE: [
    'Write the judged review JSON to a readable path and pass it with --screenshot-review.'
  ],
  DESIGN_SCREENSHOT_REVIEW_INVALID: [
    'Write the review with schemaVersion 1, reviewedBy, and a 1..5 rubric per image, then re-run.'
  ],
  DESIGN_SCREENSHOT_REVIEW_MISMATCH: [
    'Match each review entry to a --screenshots path (and its sha256), then re-run; never invent scores.'
  ],
  DESIGN_CRITIQUE_REVIEW_UNREADABLE: [
    'Write the judged critique JSON to a readable path and pass it with --review.'
  ],
  DESIGN_CRITIQUE_REVIEW_INVALID: [
    'Score all eight dimensions 1..5 with findings, and give exactly conservative/balanced/bold directions, then re-run.'
  ],
  DESIGN_CRITIQUE_SCHEMA_UNSUPPORTED: [
    'Write the critique with schemaVersion 2, then re-run `peaks design critique`.'
  ],
  DESIGN_CRITIQUE_IMAGE_MISSING: [
    'Add one review image (path, rubric, findings) for every --screenshots path, then re-run.'
  ],
  DESIGN_CRITIQUE_IMAGE_EXTRA: [
    'Pass every screenshot the review names with --screenshots, or remove the extra review image.'
  ],
  DESIGN_CRITIQUE_IMAGE_MISMATCH: [
    'Re-inspect the screenshot and copy its sha256 into the review; never invent a score.'
  ],
  DESIGN_CRITIQUE_OUT_PATH_UNSAFE: ['Pass an --out path inside the project root (no ".." escape).'],
  DESIGN_CRITIQUE_WRITE_FAILED: [
    'Fix the report directory permissions, then re-run `peaks design critique`.'
  ]
};
