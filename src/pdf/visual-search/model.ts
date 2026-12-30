/**
 * Visual Search: the shared types every package codes against. The matcher
 * (`src/pdf/drawing/visual-match.ts`), the set walk and job, tags and variants, legends, saved
 * searches and the raster fallback are built in parallel; extend these types, do not rename or
 * remove fields. Positions are page mm (origin lower left, the unrotated page, as `readLinework`
 * gives them); angles are radians counterclockwise from +X.
 */
import type { PdfBox } from '../../integrations/pdf'
import type { ViewKind } from '../drawing-index/passes'
import type { SetDiscipline } from '../../persistence/set-disciplines'

/** The bands of P5, best first. */
export type VisualBand = 'exact' | 'strong' | 'review'

/** How a hit was found: shape hash, coverage, a form fingerprint, the text layer, or pixels. */
export type VisualHitSource = 'hash' | 'coverage' | 'form' | 'text' | 'raster'

/** Where a template symbol lands on a page: its length-weighted centroid moved by the pose. */
export interface VisualPose {
  x: number
  y: number
  /** In [0, 2π). */
  rotation: number
  /** Mirrored across the template's own Y axis before turning. */
  mirrored: boolean
  /** Paper size relative to the template; 1 unless Any size (P2). */
  scale: number
}

/** The tag of P6 and `SSR-3`: text inside the template, as a pattern by character class. */
export interface VisualTagPattern {
  /** The template's text as read ("D1"). */
  literal: string
  /** A regular expression source by character class (`^[A-Z]\d+$`). */
  pattern: string
  /** The text's centre relative to the template centroid, template mm, before the pose. */
  offset: { x: number; y: number }
  /**
   * For the pictures only (not saved): the text's height, mm, and its reading direction, radians
   * counterclockwise from +X. Absent (a saved search): the text is fitted to the symbol.
   */
  heightMm?: number
  angle?: number
}

/**
 * A normalized template (P6): segments relative to the length-weighted centroid, in paper mm.
 * `kind: 'text'` is a symbol that is only text (symbol fonts); `raster` a template boxed on an
 * image or a page too dense to read.
 */
export interface VisualTemplate {
  kind: 'vector' | 'text' | 'raster'
  /** Where it was boxed. */
  source: { documentId: string | null; pageIndex: number; boxMm: PdfBox }
  /**
   * The centroid `segments` are relative to, page mm of the source page (`SSR-1` UI: the preview
   * draws the kept segments there); absent: the preview shows the box alone.
   */
  originMm?: { x: number; y: number }
  /** `[ax, ay, bx, by]` per segment, template mm around the centroid. */
  segments: number[]
  /** Radii of the recognized arcs and circles, mm, largest first. */
  arcRadii: number[]
  /** Has a filled path. */
  filled: boolean
  /** Bounding circle radius, mm. */
  radiusMm: number
  /** `shapeHash` of the template and of its mirror (exact path). */
  hash: string | null
  mirrorHash: string | null
  /** Text inside the box (P6); null when none. */
  tag: VisualTagPattern | null
  /** For `kind: 'text'`: the font name and characters matched through the text layer. */
  text?: { font: string; chars: string }
  /**
   * Stroke width per segment of `segments`, paper mm (NaN when the paths were not read): only ink
   * of the template's pen covers it (a wall line through a square column covered 94 % of a narrower
   * column's outline).
   */
  widths?: number[]
  /** For `kind: 'raster'`: grayscale pixels at `pxPerMm`, row-major, top row first. */
  raster?: {
    width: number
    height: number
    pxPerMm: number
    pixels: Uint8Array
    /** The template's centroid, pixels from the top-left corner; absent: the bitmap's centre. */
    origin?: { x: number; y: number }
  }
}

/** Options of a search. */
export interface VisualSearchOptions {
  /** Match up to scale (P2). Default false. */
  anySize: boolean
  /** Keep only matches within `PDF_VISUAL_SEARCH.sameRotationRad` of the template (P3). */
  sameRotation: boolean
  /** Default `set`. */
  scope: VisualSearchScope
  /** View kinds counted; default plan and rcp; others go to Not counted. */
  countedViewKinds: ViewKind[]
  /**
   * The literal tag filter (Togal's behaviour; the Only switch): keep only hits whose mark is this
   * text (any case), several tags separated by commas (`tagLiteralsOf`). Absent or '': off (the
   * default; tags split the count, they do not filter it).
   */
  tagLiteral?: string
  /**
   * Raster pages also try angles between the quarter turns, every
   * `PDF_VISUAL_SEARCH.raster.fineAngleStepDeg`, at a time cost. Default false.
   */
  fineAngles?: boolean
  /**
   * Only sheets of these disciplines are searched (the sheet's, else its member's); absent or
   * empty: every discipline.
   */
  disciplines?: SetDiscipline[]
  /**
   * Only hits in views of these levels (`IndexedView.level`, compared without case) are kept; a
   * page with no indexed views keeps its hits. Absent or empty: every level.
   */
  levels?: string[]
}

export type VisualSearchScope =
  | { kind: 'set' }
  | { kind: 'document' }
  | { kind: 'page' }
  | { kind: 'pages'; documentPages: { documentId: string; pageIndexes: number[] }[] }

/** Why a hit is listed under Not counted (P8). */
export type VisualExcludedReason =
  | 'legend'
  | 'schedule'
  | 'detail'
  | 'section'
  | 'elevation'
  | 'other-view'
  | 'title-block'
  /** The Only switch: its tag is not one of the Only value's. */
  | 'other-tag'

/** Notes that move a hit to the Review band or explain it. */
export type VisualHitNote = 'may-be-counted-twice' | 'different-tag' | 'already-counted'

/** One hit on one page. */
export interface VisualHit {
  /** Stable within a run: `${documentId}:${pageIndex}:${round(x)}:${round(y)}`. */
  id: string
  documentId: string
  pageIndex: number
  pose: VisualPose
  /** 0 to 1 (P4). */
  score: number
  band: VisualBand
  source: VisualHitSource
  /** The posed template's outline (hull), page mm, for the overlay. */
  outlineMm: { x: number; y: number }[]
  /** The tag read at the hit; '' when none was found. */
  mark?: string
  excluded?: VisualExcludedReason
  notes?: VisualHitNote[]
  /** The view the hit lies in, from the drawing index. */
  view?: { kind: ViewKind; title: string | null; level: string | null }
  /**
   * What the score was made of: the share of the template's ink found, the ink wholly inside the
   * posed box that the template does not explain, and all such ink (lines crossing the whole box
   * left out), each over the template's length.
   */
  metrics?: { coverage: number; extraInk: number; clutter: number }
  /**
   * The page's id (`PdfPage.id`); `pageIndex` is the page's place in its document's page order,
   * from 0 (not `PdfPage.sourceIndex`).
   */
  pageId?: string
  /**
   * `SSR-2`, with the note `may-be-counted-twice`: the other plan views of the same level the
   * enlarged plan the hit lies in may repeat.
   */
  countedTwiceWith?: VisualTwinView[]
}

/** A plan view another (enlarged) plan view may repeat (`VisualHit.countedTwiceWith`). */
export interface VisualTwinView {
  documentId: string
  pageId: string
  sheetNumber: string | null
  title: string | null
}

/** A near-miss group of P9: hits under the bands that share the anchor, by their own shape. */
export interface VisualSimilarGroup {
  id: string
  /** The group's shape hash, or a coverage signature when the shape touches other linework. */
  signature: string
  hits: VisualHit[]
}

/** One near-miss as the matcher measured it (`SSR-1` measures, `SSR-3` groups). */
export interface VisualNearMiss {
  hit: VisualHit
  /**
   * A signature of the near-miss's own shape: `SSR-1`'s is of the ink inside the posed box (the
   * shape whether or not it touches other linework); null when there is none.
   */
  hash: string | null
  /** The template's covered share, 0 to 1. */
  coverage: number
  /** The length-weighted centre of the unexplained ink, template mm (pose undone); null for none. */
  extraInk: { x: number; y: number } | null
}

/** What the matcher returns for one page. */
export interface VisualPageResult {
  documentId: string
  pageIndex: number
  hits: VisualHit[]
  similar: VisualSimilarGroup[]
  /** The near-misses behind `similar`, as `SSR-3`'s `groupNearMisses` groups them. */
  nearMisses?: VisualNearMiss[]
  /** The page could not be searched by geometry (`tooDense`, scanned): `SSR-6` covers it. */
  notSearched?: 'too-dense' | 'no-linework'
  ms: number
  /** The page's id (`PdfPage.id`); `pageIndex` is its place in the page order. */
  pageId?: string
  /** The sheet number the drawing index read for the page, when it has one. */
  sheetNumber?: string | null
  /**
   * The hits were placed before the page's views were indexed (they count everywhere but the title
   * block); the same page comes again once its index is read.
   */
  scopePending?: true
}

/** The results of one search, streamed page by page. */
export interface VisualSearchRun {
  template: VisualTemplate
  options: VisualSearchOptions
  pages: VisualPageResult[]
  done: boolean
  /** Pages searched and to search, for progress. */
  progress: { done: number; total: number }
}
