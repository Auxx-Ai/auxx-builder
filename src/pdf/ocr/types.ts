/**
 * Shared contracts and policy constants for local PDF OCR and SHX/scan detection. Pure types and
 * constants only.
 */
import type { PdfBox, PdfTextRun } from '../../integrations/pdf'

/** Thresholds for deciding whether a PDF page needs OCR (`detectOcrNeed`). */
export const OCR_DETECT = Object.freeze({
  /** Minimum fraction of page area covered by raster images to treat a sparse page as a scan. */
  minScanImageAreaShare: 0.5,
  /** Pages with raster images above `minScanImageAreaShare` and fewer than this many real runs are scans. */
  maxScanRealRuns: 40,
  /** Minimum geometrically detected SHX text rows to flag a page as stroked CAD/SHX text. */
  minShxRows: 25,
  /** SHX rows must exceed this multiple of native text lines (handles stamped SHX drawings). */
  shxToRealLineRatio: 1.5,
  /** Pages with at least this many real runs skip SHX/scan detection during fast volume sampling. */
  sparseTextCeiling: 80,
})

/** Recognition, tiling, and merge policy constants. */
export const OCR_POLICY = Object.freeze({
  /** Default render resolution in dots per inch (~11.81 px/mm). */
  defaultDpi: 300,
  /** Higher-resolution option for tiny drawing text. */
  highDpi: 400,
  /** Maximum tile side length in pixels so ARCH E sheets stay within bounded memory. */
  tileSizePx: 2048,
  /**
   * Tile overlap in pixels (about 14 mm): longer than most words, so a word at a tile border is
   * whole in one of the two tiles, and a longer line shares enough letters to be joined.
   */
  tileOverlapPx: 160,
  /** Drop an OCR/SHX run when more than this share of its box overlaps an existing native run. */
  overlapDropShare: 0.5,
  /** Right-edge strip share of page width for fast title-block OCR at intake. */
  titleBlockRightShare: 0.25,
  /** Bottom-edge strip share of page height for fast title-block OCR at intake. */
  titleBlockBottomShare: 0.2,
  /**
   * The model bundle with how its lines are read, saved with each `ocr` entry
   * (`-2`: whole words across tile borders). Stored entries are read again only when
   * `PASS_VERSIONS.ocr` rises.
   */
  modelVersion: 'ppocr-v4-det-v5-en-rec-1',
})

/** Why a page was classified as needing OCR. */
export type OcrNeedReason = 'scan' | 'shx'

/** Outcome of `detectOcrNeed` on one page. */
export type OcrNeedResult =
  | { needed: false }
  | {
      needed: true
      reason: OcrNeedReason
      /** Fraction of page area covered by raster images, when computed. */
      imageAreaShare?: number
      /** Geometrically detected SHX text row count, when computed. */
      shxRowCount?: number
    }

/** Whether an OCR pass covered only the title-block edge strips or the full page. */
export type OcrPageMode = 'title-block' | 'full'

/** Stored value of the `ocr` pass in `DrawingIndexStore` (keyed by file SHA-256 + page). */
export interface OcrEntry {
  mode: OcrPageMode
  modelVersion: string
  dpi: number
  runs: PdfTextRun[]
  /** Mean recognition confidence in [0, 1] across `runs` (1 when empty). */
  meanConfidence: number
}

/** Pixels a tile shares with the neighboring tile on each side (0 or absent: no neighbor). */
export interface OcrTileOverlap {
  left?: number
  right?: number
  top?: number
  bottom?: number
}

/** How a run sits in its tile, kept until the runs of all tiles are merged (`mergeTiledRuns`). */
export interface OcrTilePiece {
  /** Position of each UTF-16 unit of `text` along the reading direction, page mm. */
  charsMm: number[]
  /** The tile's border cuts the text before its first or after its last letter. */
  cutStart: boolean
  cutEnd: boolean
}

/** A recognized run as an `OcrEngine` returns it for one tile. */
export interface OcrTileRun extends PdfTextRun {
  piece?: OcrTilePiece
}

/** One rendered tile handed to an `OcrEngine`. */
export interface OcrTileImage {
  /** RGBA pixel buffer (`width * height * 4` bytes). */
  data: Uint8ClampedArray
  width: number
  height: number
  /** Region of the unrotated page covered by this tile, in page mm. */
  boxMm: PdfBox
  /** Render resolution of this tile, DPI. */
  dpi: number
  /** What neighboring tiles also show; the engine leaves text they hold whole to them. */
  overlapPx?: OcrTileOverlap
}

/** A planned tile on a page (before rendering pixels). */
export interface OcrTilePlan {
  boxMm: PdfBox
  widthPx: number
  heightPx: number
  dpi: number
  overlapPx?: OcrTileOverlap
}

/** Recognition options for one page. */
export interface OcrRecognizeOptions {
  mode?: OcrPageMode
  dpi?: number
  signal?: AbortSignal
  onProgress?: (done: number, total: number) => void
}

/** Pluggable local OCR engine (PaddleOCR ONNX in production; deterministic mocks in unit tests). */
export interface OcrEngine {
  readonly modelVersion: string
  recognizeTile(tile: OcrTileImage, signal?: AbortSignal): Promise<OcrTileRun[]>
  dispose?(): void
}

/** Whether a project automatically runs OCR on scanned and stroked-SHX drawings at intake (absent: on). */
export const autoOcrOn = (project: { autoOcr?: boolean } | null | undefined): boolean =>
  project?.autoOcr !== false
