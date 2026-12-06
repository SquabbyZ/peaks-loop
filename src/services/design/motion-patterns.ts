/**
 * The motion pattern vocabulary `design/motion.json` names.
 *
 * The single source is `skills/peaks-design/references/motion-pattern-catalog.md`.
 * This list is that file's six pattern tables reduced to slugs (parenthetical
 * Chinese labels dropped, lowercase kebab-case). The catalog test re-derives the
 * same names and fails when either side gains an entry the other lacks, so the
 * vocabulary cannot drift into two hand-maintained lists.
 */

/** One catalog pattern: its declared name, whether it is a heavy motion, and whether it is a red line. */
export type MotionPattern = {
  readonly slug: string;
  readonly heavy: boolean;
  readonly redLine: boolean;
};

/** Patterns the catalog calls heavy scroll/narrative/animation: more than one per route is stacking. */
const HEAVY: ReadonlySet<string> = new Set([
  'parallax-scrolling',
  'scrollytelling',
  'scroll-triggered-animation',
  'sticky-card-stack',
  'full-page-scroll',
  'scroll-hijacking',
  'scroll-zoom',
  'video-scrubbing',
  'image-sequence-scrubbing',
  'split-screen-scroll',
  'horizontal-scroll',
  'mask-reveal',
  'mouse-parallax',
  'intro-animation',
  'page-transition',
  'shared-element-transition',
  'marquee',
  'carousel-slider',
  '3d-card-tilt'
]);

/** The catalog's "high risk, usually refuse" rows: refused unless a risk and a fallback are accepted. */
const RED_LINE: ReadonlySet<string> = new Set([
  'scroll-hijacking',
  'video-scrubbing',
  'image-sequence-scrubbing',
  'marquee',
  'carousel-slider'
]);

/** Every pattern name the catalog declares, in the catalog's own order. */
export const CATALOG_PATTERN_SLUGS = [
  'parallax-scrolling',
  'scroll-reveal',
  'scrollytelling',
  'scroll-progress',
  'scroll-triggered-animation',
  'sticky-element',
  'sticky-chapter-title',
  'sticky-card-stack',
  'full-page-scroll',
  'scroll-snap',
  'scroll-hijacking',
  'direction-aware-nav',
  'scroll-zoom',
  'video-scrubbing',
  'image-sequence-scrubbing',
  'split-screen-scroll',
  'horizontal-scroll',
  'mask-reveal',
  'scroll-lock',
  'anchor-toc',
  'back-to-top',
  'stagger',
  'entrance-exit-transitions',
  'mouse-parallax',
  'sticky-nav',
  'hover-menu',
  'mega-menu',
  'command-palette',
  'hamburger-menu',
  'full-screen-overlay-menu',
  'sidebar',
  'drawer',
  'bottom-sheet',
  'dropdown',
  'context-menu',
  'breadcrumbs',
  'tabs',
  'segmented-control',
  'stepper',
  'pagination',
  'hide-show-nav',
  'intro-animation',
  'skeleton-screen',
  'lazy-loading',
  'infinite-scroll',
  'load-more-button',
  'prefetch-preload',
  'progressive-image',
  'page-transition',
  'shared-element-transition',
  'modal',
  'lightbox',
  'toast',
  'snackbar',
  'banner',
  'empty-state',
  'error-state',
  'success-state',
  'progress-bar-ring',
  'onboarding-tour',
  'coach-mark',
  'tooltip',
  'popover',
  'pull-to-refresh',
  'scroll-pagination',
  'marquee',
  'carousel-slider',
  'masonry',
  'card-grid',
  'sticky-sidebar',
  'count-up',
  'typewriter',
  'lottie-svg-animation',
  '3d-card-tilt',
  'cursor-follow',
  'glassmorphism',
  'hover-preview',
  'hover-zoom',
  'hover-reveal',
  'magnifier',
  'image-crop',
  'comparison',
  'favorite-share-like',
  'notification-badge',
  'virtual-list',
  'sort-filter-drawer',
  'autocomplete',
  'form-validation',
  'drag-sort',
  'drag-upload',
  'swipe',
  'long-press',
  'double-tap',
  'pinch-zoom',
  'pull-to-close',
  'bottom-action-bar',
  'safe-area-adaptation',
  'touch-target-sizing',
  'hover-alternative',
  'reduced-motion',
  'focus-management',
  'keyboard-navigation',
  'aria',
  'contrast',
  'pause-animation',
  'performance-layering',
  'transform-opacity-animation',
  'intersectionobserver',
  'debounce-throttle',
  'responsive-downgrade',
  'content-first',
  'alternative-path',
  'anchor-offset',
  'scrollbar-styling',
  'rtl-internationalization',
  'print-styles',
  'seo-indexability',
  'analytics',
  'design-system-motion-spec'
] as const;

/** Every catalog pattern with its flags. */
export const MOTION_PATTERNS: readonly MotionPattern[] = CATALOG_PATTERN_SLUGS.map((slug) => ({
  slug,
  heavy: HEAVY.has(slug),
  redLine: RED_LINE.has(slug)
}));

const KNOWN: ReadonlySet<string> = new Set<string>(CATALOG_PATTERN_SLUGS);

export function isKnownMotionPattern(slug: string): boolean {
  return KNOWN.has(slug);
}

export function isRedLineMotionPattern(slug: string): boolean {
  return RED_LINE.has(slug);
}
