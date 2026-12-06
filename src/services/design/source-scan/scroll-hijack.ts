/**
 * The scroll-hijack source rule (G1 motion).
 *
 * Scrolling is taken over only when a wheel listener is paired with
 * `preventDefault`; a plain wheel listener or `onWheel` observer is normal and
 * silent. A known hijack library is reported at its import. The scan reads the
 * comment-stripped view and never executes the page.
 */
import { DEFAULT_MOTION_RULES } from '../design-rules.js';
import type { DesignFinding } from './scan-file.js';
import { lineAt, lineStarts } from './line-index.js';
import { stripViews } from './strip-comments.js';

/** A wheel listener, and the property spelling a framework or the DOM uses. */
const WHEEL_LISTENER = /\baddEventListener\s*\(\s*['"`]wheel['"`]/g;
const WHEEL_PROPERTY = /\bon(?:wheel|Wheel)\s*=/g;
const PREVENT_DEFAULT = /\bpreventDefault\s*\(/;
const ANY_IMPORT = /\b(?:import\s*\(\s*|from\s*|require\s*\(\s*)['"]([^'"]+)['"]/g;
/** Libraries whose imported module is a scroll hijack, not a helper. */
const HIJACK_LIBRARIES = [
  'locomotive-scroll',
  'fullpage.js',
  '@fullpage/react-fullpage',
  'scrollify',
  'smooth-scrollbar',
  'lenis',
  '@studio-freight/lenis',
  '@studio-freight/react-lenis'
];

function isHijackLibrary(specifier: string): boolean {
  return HIJACK_LIBRARIES.some((lib) => specifier === lib || specifier.startsWith(`${lib}/`));
}

export function scrollHijackFindings(file: string, source: string): DesignFinding[] {
  const view = stripViews(source).comments;
  const lines = lineStarts(source);
  const findings: DesignFinding[] = [];
  const report = (index: number, message: string): void => {
    findings.push({
      code: 'DESIGN_MOTION_SCROLL_HIJACK',
      file,
      line: lineAt(lines, index),
      severity: DEFAULT_MOTION_RULES.DESIGN_MOTION_SCROLL_HIJACK,
      message
    });
  };
  if (PREVENT_DEFAULT.test(view)) {
    for (const pattern of [WHEEL_LISTENER, WHEEL_PROPERTY]) {
      for (const match of view.matchAll(pattern)) {
        report(match.index ?? 0, 'wheel listener with preventDefault takes over scrolling');
      }
    }
  }
  for (const match of view.matchAll(ANY_IMPORT)) {
    const specifier = match[1];
    if (specifier !== undefined && isHijackLibrary(specifier)) {
      report(match.index ?? 0, `scroll-hijack library ${specifier}`);
    }
  }
  return findings;
}
