/**
 * Adjustable constants of Compare, Overlay Pages and Align pages (brief decision 4). Lengths in
 * page mm unless named otherwise. The thresholds are starting values until the synthetic revision
 * pairs and the ARCH D budget are measured (`P5-h`, `P5-z`).
 */

/** Compare's three sensitivities (L7 options). */
export type PdfCompareSensitivity = 'low' | 'medium' | 'high'

export const PDF_COMPARE = Object.freeze({
  /** Matching points Align pages asks for on each page (C14); two fix the transform, three check it. */
  alignPoints: 3,
  /**
   * An alignment whose residual (root mean square, mm) is above this is shown as a warning in the
   * Align pages dialog: the points were likely picked on different features. It is still saved.
   */
  alignResidualWarningMm: 1,
  /**
   * Picked points closer together than this (on either page) cannot fix a rotation and scale;
   * Compute refuses them, mm.
   */
  alignMinSpreadMm: 5,
  /** Resolution both pages are rendered at for the diff, dots per inch. */
  dpi: 150,
  /**
   * Pixels of one rendered page at most; a larger page is rendered at a lower resolution. ARCH E1
   * (30 × 42 in) at 150 dpi is 4500 × 6300 = 28.4 MP, so every ANSI and ARCH sheet up to E1
   * compares at the full 150 dpi; ARCH E (36 × 48 in, 38.9 MP) and larger roll sizes drop to
   * about 130 dpi. Two grayscale bitmaps and the difference mask stay near 100 MB in the worker.
   */
  maxPixels: 30_000_000,
  /**
   * Gray-level difference (0 to 255) above which two pixels differ, per sensitivity: higher
   * sensitivity finds fainter changes (light hatching, gray text) and more antialiasing noise.
   */
  thresholds: Object.freeze({ low: 128, medium: 64, high: 32 } as const) satisfies Readonly<
    Record<PdfCompareSensitivity, number>
  >,
  /** The sensitivity a new Compare starts with. */
  defaultSensitivity: 'medium' as PdfCompareSensitivity,
  /**
   * A pixel differs only when it is darker than every pixel of the other page within this many
   * pixels: a reprint's antialiasing or a sub-pixel shift gives no difference, a real line however
   * thin does (`P5-h`: a tolerance window instead of an erosion, which removed one-pixel lines).
   */
  noisePx: 1,
  /** Differences are grown by this many pixels before grouping, so a changed symbol is one region. */
  dilationPx: 6,
  /** A region whose bounds are smaller than this on both sides is dropped, mm (default; L7 option). */
  minChangeMm: 2,
  /** A cloud is drawn this far outside its region's bounds, mm. */
  cloudMarginMm: 3,
  /** Arc length of the clouds' scallops, mm (the rectangle markup's `arcLengthMm`). */
  cloudArcMm: 8,
  /** Line width of the clouds, mm. */
  cloudLineWidthMm: 0.5,
  /** Color of changes on the newer page only (added), hex (L7 option default). */
  addedColor: '#16A34A',
  /** Color of changes on the older page only (removed), hex (L7 option default). */
  removedColor: '#DC2626',
  /** Color of a region with ink on both pages (changed), hex (`P5-h`). */
  changedColor: '#D97706',
  /**
   * A region with both added and removed ink is `changed` when the smaller of the two is at least
   * this share of its differing pixels; else it takes the larger kind (`P5-h`).
   */
  changedMinShare: 0.1,
  /**
   * Overlay Pages' input colors in order (L8: red, green, blue, then the markup palette); hex,
   * full strength, so black lines take the color under the Lighten blend.
   */
  overlayColors: Object.freeze(['#FF0000', '#00A000', '#0000FF'] as const),
})
