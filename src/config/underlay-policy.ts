const MIB = 1024 * 1024

/**
 * Underlay images: the limits of an imported image or PDF page and of the image the asset store
 * keeps, and the defaults of a new underlay. The pixel and byte limits are estimates until they are
 * measured on a tablet (open point A).
 */
export const UNDERLAY = Object.freeze({
  /** Longest side of the stored image, pixels: an import is scaled down to it. */
  maxSidePx: 4096,
  /** Largest image or PDF file an import reads. */
  maxSourceBytes: 64 * MIB,
  /**
   * Largest `.dwg` a CAD underlay import reads and keeps (as recommended: the PDF app's 300 MiB;
   * plumbing drawings of 121 and 132 MB are in the corpus).
   */
  maxCadSourceBytes: 300 * MIB,
  /** A PNG result above this is stored as JPEG instead. */
  maxAssetBytes: 8 * MIB,
  jpegQuality: 0.85,
  /** Decoded images the texture cache keeps; the least recently used is dropped first. */
  textureCacheCount: 2,
  /** Largest and smallest real size of an underlay's longer side, mm (500 m, 100 mm). */
  maxRealSizeMm: 500_000,
  minRealSizeMm: 100,
  /**
   * Largest real size of a CAD underlay's longer side, mm (20 km): survey and site drawings. Its
   * smallest is `minRealSizeMm`; image limits are unchanged.
   */
  maxCadRealSizeMm: 20_000_000,
  /** Share of the open view's width and height an import without a known scale fills. */
  viewFillFraction: 2 / 3,
  /** Longest side of a page thumbnail in the PDF page dialog, pixels. */
  thumbnailSidePx: 192,
  /** Opacity of a new underlay, 0 to 1. */
  defaultOpacity: 0.6,
  /**
   * Resolutions, dpi, an image file states without knowing its paper size: the defaults of cameras
   * and screens. A file with one of them (within `placeholderDpiTolerance`) has no paper size.
   */
  placeholderDpi: Object.freeze([72, 96] as const),
  /** A PNG saves pixels per metre, so 72 dpi reads back as 72.009. */
  placeholderDpiTolerance: 0.5,
  /** How much of an image file is read for its resolution (PNG `pHYs`, JFIF, EXIF), from its start. */
  resolutionScanBytes: MIB,
  /**
   * An underlay whose drawing scale is within this share of a listed scale (0.1 %) shows as that
   * scale in the Scale list; any other shows as Custom.
   */
  drawingScaleTolerance: 1e-3,
})
