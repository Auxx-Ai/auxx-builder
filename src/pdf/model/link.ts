/**
 * Link markups and the tags of generated markups (schema 9).
 *
 * A link is a markup of the kind `link`: a hotspot in page mm (a turned box drawn as a rectangle or
 * an ellipse, or a polygon, from `/QuadPoints` on import) and the action a click follows. Since PDF
 * schema 34 it saves its look: `appearance` (hidden, outline, underline or highlight, drawn with
 * the markup's style) and `hover`. A hidden link draws nothing and shows its outline on hover and
 * selection only, in the selection blue of plan decision 19. Links live on the seeded **Links**
 * layer and are left out of flattened exports.
 *
 * Markups made by a run are tagged so a later run can find them: a link made by Batch Link (L5)
 * carries `generated`, a cloud made by Compare (L7) carries `compare`. Markups drawn by hand carry
 * neither and are never touched by a run.
 */
import type { Point2 } from '../../geometry/vec2'
import type { PdfMarkupBox, PdfMarkupStyle } from './markup'

/** The shapes of a link's hotspot. */
export const PDF_LINK_SHAPES = ['rectangle', 'ellipse', 'polygon'] as const
export type PdfLinkShape = (typeof PDF_LINK_SHAPES)[number]

/** URL schemes a URL action may open (L1): anything else is refused. */
export const PDF_LINK_URL_PROTOCOLS = ['http:', 'https:', 'mailto:'] as const

/** The view a page action opens at: the page point at the center of the pane and the zoom. */
export interface PdfLinkView {
  /** Page mm (lower-left origin of the unrotated page, Y up). */
  centerMm: Point2
  /** As the page view's zoom: a share of the page's actual size (1 = 100 %); positive. */
  zoom: number
}

/** An axis-aligned box on a page, mm (lower-left origin of the unrotated page, Y up). */
export interface PdfLinkBoxMm {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/**
 * Where a region came from (LK7): the view on the target sheet by what identifies it there, the
 * sheet number and the detail number in its bubble (null when the view has none), and its title
 * when it has one. Never the drawing index's positional view id.
 */
export interface PdfLinkRegionSource {
  sheet: string
  detail: string | null
  title?: string
}

/**
 * A region target (PDF schema 34): a box on the target page, fitted to the window when the link is
 * followed (PDF `/FitR`), with the view it was taken from (`from`, LK7) when it was picked from the
 * drawing index rather than drawn.
 */
export interface PdfLinkRegion {
  kind: 'region'
  boxMm: PdfLinkBoxMm
  from?: PdfLinkRegionSource
}

/** Whether a page action's `view` is a region (LK6) rather than a centre and zoom. */
export const isLinkRegion = (view: PdfLinkView | PdfLinkRegion): view is PdfLinkRegion =>
  (view as { kind?: unknown }).kind === 'region'

/** A page action's centre-and-zoom view; undefined for none or a region. */
export const linkCenterView = (
  view: PdfLinkView | PdfLinkRegion | undefined,
): PdfLinkView | undefined => (view && !isLinkRegion(view) ? view : undefined)

/**
 * What a link opens (L1):
 * - `page`: a page of this document, at a view, at a region (LK6) or fitted. A page that no longer exists is not an
 *   error in the saved data; following it says the target cannot be found (L2).
 * - `document`: a page of another PDF, found by `documentId` (library) and then by `fileName` /
 *   `relativePath`; the page by `pageLabel`, then `pageIndex` (from 0), at a `region` (LK6) or
 *   fitted. `documentId` is `null` while unresolved (an imported `/GoToR` whose file is not in the
 *   library, L4).
 * - `url`: http, https or mailto only.
 */
export type PdfLinkAction =
  | { kind: 'page'; pageId: string; view?: PdfLinkView | PdfLinkRegion }
  | {
      kind: 'document'
      documentId: string | null
      fileName: string
      /** Path of the target relative to this document's file (desktop); absent on the web. */
      relativePath?: string
      pageLabel?: string
      pageIndex?: number
      region?: PdfLinkRegion
    }
  | { kind: 'url'; url: string }
export type PdfLinkActionKind = PdfLinkAction['kind']
export const PDF_LINK_ACTION_KINDS = [
  'page',
  'document',
  'url',
] as const satisfies readonly PdfLinkActionKind[]

/** A link's hotspot: a turned box (rectangle or ellipse) or a polygon of at least three points. */
export type PdfLinkHotspot =
  | { shape: 'rectangle' | 'ellipse'; box: PdfMarkupBox }
  | { shape: 'polygon'; points: Point2[] }

/**
 * How a link draws at rest (LK10): `hidden` nothing (every link saved before schema 34),
 * `outline` the hotspot's shape with the markup's stroke color, width and pattern, `underline` a
 * line under the hotspot's lower edge with the same, `highlight` the hotspot filled with the fill
 * color at the markup's opacity.
 */
export const PDF_LINK_APPEARANCES = ['hidden', 'outline', 'underline', 'highlight'] as const
export type PdfLinkAppearance = (typeof PDF_LINK_APPEARANCES)[number]
/** How a link shows under the pointer (LK10; PDF `/H`): nothing, its outline, or inverted. */
export const PDF_LINK_HOVERS = ['none', 'outline', 'invert'] as const
export type PdfLinkHover = (typeof PDF_LINK_HOVERS)[number]

/** A link's look as its geometry saves it (LK10). */
export interface PdfLinkLook {
  appearance: PdfLinkAppearance
  hover: PdfLinkHover
}

/** The look of every link saved before PDF schema 34 (the upgrade's): drawn as it was. */
export const PDF_LINK_LEGACY_LOOK: Readonly<PdfLinkLook> = Object.freeze({
  appearance: 'hidden',
  hover: 'outline',
})

/** The look of a new link before anyone sets one: a light blue highlight. */
export const PDF_LINK_DEFAULT_LOOK: Readonly<PdfLinkLook> = Object.freeze({
  appearance: 'highlight',
  hover: 'outline',
})

/**
 * A link's style and look together (LK10 and LK11): what the Link tool remembers per browser, a
 * Tool Chest link tool carries and Match properties copies.
 */
export type PdfLinkStyle = PdfLinkLook & { style: PdfMarkupStyle }

/** The geometry a `link` markup saves: its hotspot, its action and its look. */
export type PdfLinkGeometry = PdfLinkHotspot & { action: PdfLinkAction } & PdfLinkLook

/**
 * The tag of a link made by Batch Link (L5): the run that made it and the text it matched. A
 * re-run in the same scope replaces or removes the links of earlier runs by this tag.
 */
export interface PdfGeneratedLinkTag {
  batchLinkRunId: string
  /** The text run the link covers, as matched (not blank). */
  matchedText: string
}

export const PDF_COMPARE_SIDES = ['older', 'newer'] as const
export type PdfCompareSide = (typeof PDF_COMPARE_SIDES)[number]
/** `added`: only on the newer page; `removed`: only on the older; `changed`: on both. */
export const PDF_COMPARE_CHANGES = ['added', 'removed', 'changed'] as const
export type PdfCompareChange = (typeof PDF_COMPARE_CHANGES)[number]

/**
 * The tag of a markup made by Compare (L7): the run, which side of the pair the markup's page is
 * and what changed there. The Markups List groups and filters by it; Remove compare results
 * removes the markups of one run.
 */
export interface PdfCompareTag {
  runId: string
  side: PdfCompareSide
  change: PdfCompareChange
}

/** The Links layer (L1) and the Compare layer (L7), seeded on first use with these ids. */
export const LINKS_LAYER_ID = 'links'
export const COMPARE_LAYER_ID = 'compare'
