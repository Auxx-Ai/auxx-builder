/**
 * Adjustable constants of apps kept alive between switches (owner answer S3). The router keeps the
 * last instance of each app mounted and hidden after leaving its routes (`src/app/app-routes.tsx`,
 * `src/shell/app-visibility.ts`).
 */
export const APP_KEEP_ALIVE = Object.freeze({
  /** Apps kept mounted and hidden at most; the one hidden longest is unmounted first. */
  maxHidden: 2,
  /**
   * A hidden PDF app drops the page tiles of every reader down to the low-resolution page images
   * after this long, ms; coming back draws the tiles again over those images.
   */
  pdfTrimAfterMs: 60 * 1000,
  /**
   * A hidden design app is unmounted after this long, ms, which releases its WebGL context; coming
   * back mounts it again from the saved design.
   */
  designReleaseAfterMs: 5 * 60 * 1000,
})
