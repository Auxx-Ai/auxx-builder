/**
 * The items of a detail board. Design-free: this folder imports nothing of `src/` but itself (the
 * `board-design-free` rule in `.dependency-cruiser.cjs`), so the library, the `.auxx` reader, Sets,
 * the PDF app and the agent tools all read the same shapes.
 *
 * The whole saved shape of every package was defined at `boardSchemaVersion` 1; `DB-9`
 * (`boardSchemaVersion` 2) adds the `loops` region kind, a clip's `masks` and its `outlineEdited`
 * flag (DB22 to DB26); `LG-6` (`boardSchemaVersion` 3) the `level-stack` type, the `area` subject
 * and a clip source's `area`; `BA-3` (`boardSchemaVersion` 4) replaces the `annotation` item with
 * the `markup` item (a PDF markup on the board's one page) and drops the tray and `collectDepth`;
 * `PS-11` (`boardSchemaVersion` 5) a clip source's optional `sheetId`:
 *
 * - **Coordinates.** The board is unbounded and measured in paper millimetres at 1:1, origin
 *   anywhere, **Y up**, as a PDF page (`src/pdf/model/document.ts`). Angles are degrees,
 *   counterclockwise positive (Y up), as `rotationDeg` of a PDF markup. Points on a source page
 *   (`BoardPagePoint`) are millimetres of the *unrotated* page, origin lower left, Y up: the PDF
 *   document's own coordinates, so an anchor on a page stays where it is when the page is turned.
 * - **Items** (`BoardItem`) are drawn in their order (the first at the back): clips (DB2), connectors
 *   (DB8, DB9), markups (DB13, BA1), perimeter strips (DB16) and frames (DB17). Every item has an
 *   `id` unique within the board.
 *
 * Every shape has a zod schema, strict (unknown keys refuse the whole document, as every saved
 * shape of the builder), checked against its interface at compile time.
 */
import { z } from 'zod'

// Identifiers and numbers ---------------------------------------------------------------------

const RESERVED = new Set(['__proto__', 'constructor', 'prototype'])
/** A stable id: non-blank text, not a reserved object key (as `isSafeId` of the model). */
export const boardIdSchema = z
  .string()
  .min(1)
  .max(200)
  .refine((id) => !RESERVED.has(id) && id.trim() === id, 'Not a valid id.')

const finite = z.number().finite()
const positive = z.number().finite().positive()
/** A hex colour `#rrggbb`, as the PDF app's markups save it. */
const colorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Not a color (#rrggbb).')

/** The smallest and largest zoom factor of a clip (1: printed size). */
export const BOARD_ZOOM_MIN = 0.05
export const BOARD_ZOOM_MAX = 50
const zoomSchema = z.number().finite().min(BOARD_ZOOM_MIN).max(BOARD_ZOOM_MAX)

// Points and regions --------------------------------------------------------------------------

/** A point in millimetres: on the board, or on a source page (`BoardPagePoint`). */
export interface BoardPoint {
  x: number
  y: number
}
/** A point on a source page: millimetres of the unrotated page, origin lower left, Y up. */
export type BoardPagePoint = BoardPoint
export const boardPointSchema = z.strictObject({ x: finite, y: finite })

/** An axis-aligned box on a source page, mm (lower-left corner and size). */
export interface BoardBox {
  x: number
  y: number
  width: number
  height: number
}
export const boardBoxSchema = z.strictObject({
  x: finite,
  y: finite,
  width: positive,
  height: positive,
})

/**
 * A vertex of a closed loop (`boardSchemaVersion` 2, DB22), page mm. `bulge` makes the segment it
 * starts an arc: `tan(sweep / 4)`, positive counterclockwise, finite and non-zero; a loop's last
 * vertex holds the closing segment's. The exact JSON shape of the PDF sketch's saved vertices
 * (`PdfMeasureVertex` without its measurement-only fields, `src/pdf/model/measurement.ts`; PDF
 * schema 11), mirrored here because `src/board` may not import `src/pdf` (`board-design-free`).
 */
export interface BoardLoopVertex {
  x: number
  y: number
  bulge?: number
}
export const boardLoopVertexSchema = z.strictObject({
  x: finite,
  y: finite,
  bulge: z
    .number()
    .finite()
    .refine((b) => b !== 0, 'A bulge is non-zero or absent.')
    .optional(),
})
/** A closed loop (closed implicitly): three vertices or more, or two joined by an arc. */
export type BoardLoop = BoardLoopVertex[]
export const boardLoopSchema = z
  .array(boardLoopVertexSchema)
  .min(2)
  .max(10_000)
  .refine(
    (loop) => loop.length >= 3 || loop.some((v) => v.bulge !== undefined),
    'A loop needs three points, or two joined by an arc.',
  )
/** One or more loops (a region's or a mask's). */
export const boardLoopsSchema = z.array(boardLoopSchema).min(1).max(1_000)

/**
 * The part of a source page a clip shows (DB2): a box, a polygon (at least three points, not
 * closed by repeating the first), or (DB22, `boardSchemaVersion` 2) `loops`: one or more closed
 * loops with arcs, combined even-odd, so a loop inside another is a hole (open: what lies behind
 * the clip shows through) and a loop inside a hole an island again. In page mm. Box and polygon
 * are kept as saved; Edit sketch writes `loops`.
 */
export type BoardRegion =
  | { kind: 'box'; box: BoardBox }
  | { kind: 'polygon'; points: BoardPagePoint[] }
  | { kind: 'loops'; loops: BoardLoop[] }
export const boardRegionSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('box'), box: boardBoxSchema }),
  z.strictObject({
    kind: z.literal('polygon'),
    points: z.array(boardPointSchema).min(3).max(10_000),
  }),
  z.strictObject({ kind: z.literal('loops'), loops: boardLoopsSchema }),
])

/**
 * Where an item lies on the board: `x`, `y` is where the centre of its content lands (for a clip,
 * the centre of its region's bounding box), `rotationDeg` turns it about that point
 * (counterclockwise), and `zoom` scales it (1: printed size, DB4).
 */
export interface BoardPlacement {
  x: number
  y: number
  rotationDeg: number
  zoom: number
}
export const boardPlacementSchema = z.strictObject({
  x: finite,
  y: finite,
  rotationDeg: finite,
  zoom: zoomSchema,
})

// Styles --------------------------------------------------------------------------------------

export type BoardDash = 'solid' | 'dashed' | 'dotted' | 'dash-dot'
export type BoardLineEnd = 'none' | 'arrow' | 'open-arrow' | 'dot' | 'bar'
/** A line's look: connectors, annotations, strips, frames. Widths in board mm. */
export interface BoardLineStyle {
  color: string
  widthMm: number
  dash: BoardDash
  /** Ends of open lines (connectors, arrows); absent: none. */
  startEnd?: BoardLineEnd
  endEnd?: BoardLineEnd
  /** 0 to 1; absent: 1. */
  opacity?: number
}
const dashSchema = z.enum(['solid', 'dashed', 'dotted', 'dash-dot'])
const lineEndSchema = z.enum(['none', 'arrow', 'open-arrow', 'dot', 'bar'])
export const boardLineStyleSchema = z.strictObject({
  color: colorSchema,
  widthMm: z.number().finite().min(0).max(50),
  dash: dashSchema,
  startEnd: lineEndSchema.optional(),
  endEnd: lineEndSchema.optional(),
  opacity: z.number().finite().min(0).max(1).optional(),
})

/**
 * A mask inside a clip (DB23, `boardSchemaVersion` 2): its loops (page mm, even-odd, so a mask may
 * have holes) filled paper white over the page and its markups, with an optional outline (board
 * line style; `null` or absent: none). It does not change the clip's outline.
 */
export interface BoardMask {
  id: string
  loops: BoardLoop[]
  outline?: BoardLineStyle | null
}
export const boardMaskSchema = z.strictObject({
  id: boardIdSchema,
  loops: boardLoopsSchema,
  outline: boardLineStyleSchema.nullable().optional(),
})

/** The connector style of a new board (DB9: a board default, changed per connector). */
export const DEFAULT_CONNECTOR_STYLE: BoardLineStyle = {
  color: '#d9480f',
  widthMm: 0.5,
  dash: 'solid',
  endEnd: 'arrow',
}

// Clips (DB2 to DB5, DB12) --------------------------------------------------------------------

/**
 * The drawing-index view a clip was made from (DB12): found again on a newer version of its page
 * by its detail number and title (`viewOfRegionSource`), the region kept otherwise. The index's
 * view ids are positional and never saved; the number, title and sheet are, as a region link's
 * `PdfLinkRegionSource`.
 */
export interface BoardViewRef {
  detail: string
  sheet: string
  title?: string
}
export const boardViewRefSchema = z.strictObject({
  detail: z.string().max(200),
  sheet: z.string().max(200),
  title: z.string().max(500).optional(),
})

/**
 * How a clip treats newer versions of its page (DB12). Absent: the board's setting
 * (`BoardSettings.revisions`). `pinned`: this clip stays on its page version and is never offered
 * an update. `declinedPageId`: Keep this version was chosen for that newer page; the badge comes
 * back only for a version newer than it.
 */
export interface BoardClipVersion {
  pinned?: true
  declinedPageId?: string
}
export const boardClipVersionSchema = z.strictObject({
  pinned: z.literal(true).optional(),
  declinedPageId: boardIdSchema.optional(),
})

/**
 * The project area a clip shows (`boardSchemaVersion` 3): a clip of a level-stack board is the area
 * (`ProjectArea.id`) on a level (`ProjectLevel.id` or a proposal's) in a discipline; its region is
 * the area mapped onto its view, made again when the area is edited.
 */
export interface BoardAreaRef {
  areaId: string
  levelId: string
  discipline: string
}
export const boardAreaRefSchema = z.strictObject({
  areaId: boardIdSchema,
  levelId: boardIdSchema,
  discipline: z.string().min(1).max(60),
})

/**
 * The page a clip shows: a page of a library PDF, by ids (never its bytes, DB2). With `sheetId`
 * (`boardSchemaVersion` 5) the page is a revision of that sheet of the project's drawing register:
 * Pin (`version.pinned`) keeps this revision, and Update and Follow (`declinedPageId`,
 * `settings.revisions`) move to the sheet's current revision through the register. Without it, as
 * before: newer versions are a slip sheet's inside the same PDF. A plain string here (this folder
 * imports nothing of the register).
 */
export interface BoardClipSource {
  /** The register sheet (`ProjectSheet.id`) the page is a revision of; absent: the page alone. */
  sheetId?: string
  documentId: string
  pageId: string
  region: BoardRegion
  viewRef?: BoardViewRef
  /** The project area it shows (`boardSchemaVersion` 3); absent: a region of its own. */
  area?: BoardAreaRef
}
export const boardClipSourceSchema = z.strictObject({
  sheetId: boardIdSchema.optional(),
  documentId: boardIdSchema,
  pageId: boardIdSchema,
  region: boardRegionSchema,
  viewRef: boardViewRefSchema.optional(),
  area: boardAreaRefSchema.optional(),
})

/** A live window onto a source page (DB2). */
export interface BoardClip {
  kind: 'clip'
  id: string
  /** Shown in the clip's label and the Inspector; absent: the view's title or the page label. */
  name?: string
  source: BoardClipSource
  placement: BoardPlacement
  /** The source page's markups drawn read only on top (DB5); on by default. */
  showMarkups: boolean
  version?: BoardClipVersion
  locked?: true
  /** Blanked patches inside the clip (DB23); absent: none (never empty). */
  masks?: BoardMask[]
  /**
   * The outline was changed by hand (Edit sketch, `edit_clip_outline`; DB26): Update keeps the
   * region and masks on the page and does not find the view again by its detail number.
   */
  outlineEdited?: true
}
export const boardClipSchema = z
  .strictObject({
    kind: z.literal('clip'),
    id: boardIdSchema,
    name: z.string().max(500).optional(),
    source: boardClipSourceSchema,
    placement: boardPlacementSchema,
    showMarkups: z.boolean(),
    version: boardClipVersionSchema.optional(),
    locked: z.literal(true).optional(),
    masks: z.array(boardMaskSchema).min(1).max(1_000).optional(),
    outlineEdited: z.literal(true).optional(),
  })
  .refine(
    (clip) => new Set((clip.masks ?? []).map((mask) => mask.id)).size === (clip.masks ?? []).length,
    'A clip’s mask ids are unique.',
  )

// Connectors (DB8, DB9) -----------------------------------------------------------------------

/**
 * The source end of a connector (DB8), on a page shown by a clip (`itemId`; a clip or a perimeter
 * strip), in page mm so it follows the clip:
 *
 * - `callout`: a callout of the drawing index (`calloutId`), with its `reference` text and `point`
 *   (the hotspot's centre) as the fallback when the index changes;
 * - `point`: a point on the page;
 * - `edge`: a segment on the page (a basement wall for an elevation strip, DB11).
 */
export type BoardSourceAnchor =
  | {
      kind: 'callout'
      itemId: string
      calloutId?: string
      reference: string
      point: BoardPagePoint
    }
  | { kind: 'point'; itemId: string; point: BoardPagePoint }
  | { kind: 'edge'; itemId: string; start: BoardPagePoint; end: BoardPagePoint }
export const boardSourceAnchorSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('callout'),
    itemId: boardIdSchema,
    calloutId: boardIdSchema.optional(),
    reference: z.string().max(200),
    point: boardPointSchema,
  }),
  z.strictObject({ kind: z.literal('point'), itemId: boardIdSchema, point: boardPointSchema }),
  z.strictObject({
    kind: z.literal('edge'),
    itemId: boardIdSchema,
    start: boardPointSchema,
    end: boardPointSchema,
  }),
])

/**
 * The target end of a connector (DB8): an item (a clip, a strip, an annotation), met at its
 * nearest side (`side`) or at a chosen point (`point`, in the item's own page mm for a clip, board
 * mm relative to its centre otherwise).
 */
export type BoardTargetAnchor =
  | { kind: 'side'; itemId: string }
  | { kind: 'point'; itemId: string; point: BoardPoint }
export const boardTargetAnchorSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('side'), itemId: boardIdSchema }),
  z.strictObject({ kind: z.literal('point'), itemId: boardIdSchema, point: boardPointSchema }),
])

export type BoardRouting = 'straight' | 'orthogonal'
/** A line from a place on a page to the clip that details it (DB8, DB9). */
export interface BoardConnector {
  kind: 'connector'
  id: string
  from: BoardSourceAnchor
  to: BoardTargetAnchor
  routing: BoardRouting
  /** Bend points the person dragged, board mm, in order from the source; empty: none. */
  bends: BoardPoint[]
  /** Shown at the target end; absent: the callout's reference, or none. */
  label?: string
  /** Absent: the board's connector style (`BoardSettings.connectorStyle`). */
  style?: BoardLineStyle
  /** Made when a referenced view was placed (DB9), not drawn with the Connector tool. */
  automatic?: true
}
export const boardConnectorSchema = z.strictObject({
  kind: z.literal('connector'),
  id: boardIdSchema,
  from: boardSourceAnchorSchema,
  to: boardTargetAnchorSchema,
  routing: z.enum(['straight', 'orthogonal']),
  bends: z.array(boardPointSchema).max(1_000),
  label: z.string().max(500).optional(),
  style: boardLineStyleSchema.optional(),
  automatic: z.literal(true).optional(),
})

// Markups (DB13, BA1) -------------------------------------------------------------------------

/** The page id board markups carry (the board is one page, board mm, Y up; BA1). */
export const BOARD_PAGE_ID = 'board'

/**
 * The PDF markup kinds a board holds (BA1, BA6): the markup tools' kinds without notes (a board's
 * sticky note is a `text-box`, BA7), stamps, images, links, zones, measurements or takeoff.
 */
export const BOARD_MARKUP_KINDS = [
  'text-box',
  'callout',
  'cloud',
  'rectangle',
  'ellipse',
  'line',
  'arrow',
  'polyline',
  'polygon',
  'pen',
] as const
export type BoardMarkupKind = (typeof BOARD_MARKUP_KINDS)[number]

/**
 * A PDF markup (`PdfMarkup`, `src/pdf/model/markup.ts`) on the board's one page (`pageId`
 * `BOARD_PAGE_ID`), in board mm with Y up (`boardSchemaVersion` 4, BA1). Only its envelope is read
 * here, because `src/board` may not import `src/pdf` (`board-design-free`): the id, the page, the
 * kind (one of `BOARD_MARKUP_KINDS`), the locked flag, and that `geometry` and `style` are objects.
 * The rest is checked by the PDF's own markup validation where the PDF app reads or writes a
 * board (`boardMarkupErrors`, `src/pdf/board/markups.ts`). Its `layerId` is always the default
 * layer and its `statusId` `none` (Q3).
 */
export interface BoardMarkup {
  id: string
  pageId: typeof BOARD_PAGE_ID
  kind: BoardMarkupKind
  geometry: { [key: string]: unknown }
  style: { [key: string]: unknown }
  locked: boolean
  [key: string]: unknown
}
export const boardMarkupSchema = z.looseObject({
  id: boardIdSchema,
  pageId: z.literal(BOARD_PAGE_ID),
  kind: z.enum(BOARD_MARKUP_KINDS),
  geometry: z.record(z.string(), z.unknown()),
  style: z.record(z.string(), z.unknown()),
  locked: z.boolean(),
})

/** A markup drawn on the board itself (BA1): text, clouds, shapes, lines, ink. */
export interface BoardMarkupItem {
  kind: 'markup'
  /** The markup's own id. */
  id: string
  markup: BoardMarkup
}
export const boardMarkupItemSchema = z
  .strictObject({
    kind: z.literal('markup'),
    id: boardIdSchema,
    markup: boardMarkupSchema,
  })
  .refine((item) => item.markup.id === item.id, 'A markup item has its markup’s id.')

// Perimeter strips (DB16) ---------------------------------------------------------------------

/**
 * A perimeter strip (DB16): a chain of edges picked on a plan clip (`clipId`, page mm), unrolled
 * into a straight band on the board, its length the chain's length times the placement's zoom.
 * `placement` puts the band's centre; `heightMm` is its height on the board. The edges' lengths
 * and corner marks are derived from `chain`; clips and annotations are placed on it as on the
 * board. It stays linked to its edges by connectors (`edge` anchors).
 */
export interface BoardStrip {
  kind: 'strip'
  id: string
  name?: string
  clipId: string
  chain: BoardPagePoint[]
  closed: boolean
  placement: BoardPlacement
  heightMm: number
  line?: BoardLineStyle
}
export const boardStripSchema = z.strictObject({
  kind: z.literal('strip'),
  id: boardIdSchema,
  name: z.string().max(500).optional(),
  clipId: boardIdSchema,
  chain: z.array(boardPointSchema).min(2).max(10_000),
  closed: z.boolean(),
  placement: boardPlacementSchema,
  heightMm: z.number().finite().positive().max(100_000),
  line: boardLineStyleSchema.optional(),
})

// Frames (DB17) -------------------------------------------------------------------------------

/**
 * A frame (DB17): a paper size and scale on the board that prints as a sheet. Saved now so
 * printing (after `DB-7`) needs no schema step; `DB-1` draws and edits none. `scale` is paper mm
 * per board mm (1: the board at printed size).
 */
export interface BoardFrame {
  kind: 'frame'
  id: string
  name: string
  paper: { widthMm: number; heightMm: number }
  placement: Omit<BoardPlacement, 'zoom'>
  scale: number
}
export const boardFrameSchema = z.strictObject({
  kind: z.literal('frame'),
  id: boardIdSchema,
  name: z.string().max(500),
  paper: z.strictObject({ widthMm: positive, heightMm: positive }),
  placement: z.strictObject({ x: finite, y: finite, rotationDeg: finite }),
  scale: z.number().finite().positive().max(1_000),
})

// Items ---------------------------------------------------------------------------------------

export type BoardItem = BoardClip | BoardConnector | BoardMarkupItem | BoardStrip | BoardFrame
export type BoardItemKind = BoardItem['kind']

/** Whether `item` is locked: a clip's `locked`, a markup's own `locked` flag (BA1). */
export const boardItemLocked = (item: BoardItem): boolean =>
  item.kind === 'markup' ? item.markup.locked : item.kind === 'clip' && !!item.locked
export const boardItemSchema = z.union([
  boardClipSchema,
  boardConnectorSchema,
  boardMarkupItemSchema,
  boardStripSchema,
  boardFrameSchema,
])

// Board type and subject (DB15) ---------------------------------------------------------------

/**
 * The starting recipe of a board (DB15); it restricts nothing added later. `level-stack`
 * (`boardSchemaVersion` 3): a project area clipped from each level, made by the level stack's Save
 * as board only, so it is not one of the types New board offers (`BOARD_TYPES`).
 */
export type BoardType = 'floor' | 'pour' | 'element' | 'free' | 'level-stack'
/** The types New board and the type chip offer. */
export const BOARD_TYPES: readonly BoardType[] = ['floor', 'pour', 'element', 'free']
export const boardTypeSchema = z.enum(['floor', 'pour', 'element', 'free', 'level-stack'])

/**
 * What a board is about (DB15): a level (Floor), a zone of a zone set (Pour), a drawing-index
 * element by its mark (Element), a region drawn on a plan page (an Element without a mark), or
 * (`boardSchemaVersion` 3) a project area (a level-stack board; `projectId` the project it belongs
 * to).
 */
export type BoardSubject =
  | { kind: 'level'; name: string; documentId?: string; pageId?: string }
  | { kind: 'zone'; documentId: string; zoneSetId: string; zoneId: string; name: string }
  | { kind: 'element'; mark: string; elementId?: string; documentId?: string }
  | { kind: 'region'; documentId: string; pageId: string; region: BoardRegion; name?: string }
  | { kind: 'area'; projectId: string; areaId: string; name: string }
export const boardSubjectSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('level'),
    name: z.string().max(200),
    documentId: boardIdSchema.optional(),
    pageId: boardIdSchema.optional(),
  }),
  z.strictObject({
    kind: z.literal('zone'),
    documentId: boardIdSchema,
    zoneSetId: boardIdSchema,
    zoneId: boardIdSchema,
    name: z.string().max(200),
  }),
  z.strictObject({
    kind: z.literal('element'),
    mark: z.string().min(1).max(200),
    elementId: boardIdSchema.optional(),
    documentId: boardIdSchema.optional(),
  }),
  z.strictObject({
    kind: z.literal('region'),
    documentId: boardIdSchema,
    pageId: boardIdSchema,
    region: boardRegionSchema,
    name: z.string().max(200).optional(),
  }),
  z.strictObject({
    kind: z.literal('area'),
    projectId: boardIdSchema,
    areaId: boardIdSchema,
    name: z.string().max(200),
  }),
])

// Settings ------------------------------------------------------------------------------------

/**
 * The board's settings. `revisions` (DB12): whether clips follow newer page versions by
 * themselves (`follow`) or show the Newer version badge (`ask`, the default). `connectorStyle`
 * (DB9): the style of connectors without their own. (`collectDepth`, the depth Collect references
 * offered, went away in `boardSchemaVersion` 4: BA17.)
 */
export interface BoardSettings {
  revisions: 'ask' | 'follow'
  connectorStyle: BoardLineStyle
}
export const boardSettingsSchema = z.strictObject({
  revisions: z.enum(['ask', 'follow']),
  connectorStyle: boardLineStyleSchema,
})
export const DEFAULT_BOARD_SETTINGS: BoardSettings = {
  revisions: 'ask',
  connectorStyle: DEFAULT_CONNECTOR_STYLE,
}

/** Zod's issues as sentences naming `what`. */
export function zodErrors(error: z.ZodError, what: string): string[] {
  return error.issues.map((issue) =>
    issue.path.length
      ? `${what}: ${issue.path.join('.')}: ${issue.message}`
      : `${what}: ${issue.message}`,
  )
}

// Compile-time checks: each schema reads exactly its interface.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
const check = <T extends true>(_: T) => _
check<Same<z.infer<typeof boardRegionSchema>, BoardRegion>>(true)
check<Same<z.infer<typeof boardAreaRefSchema>, BoardAreaRef>>(true)
check<Same<z.infer<typeof boardPlacementSchema>, BoardPlacement>>(true)
check<Same<z.infer<typeof boardLineStyleSchema>, BoardLineStyle>>(true)
check<Same<z.infer<typeof boardLoopVertexSchema>, BoardLoopVertex>>(true)
check<Same<z.infer<typeof boardMaskSchema>, BoardMask>>(true)
check<Same<z.infer<typeof boardClipSchema>, BoardClip>>(true)
check<Same<z.infer<typeof boardConnectorSchema>, BoardConnector>>(true)
check<Same<z.infer<typeof boardMarkupSchema>, BoardMarkup>>(true)
check<Same<z.infer<typeof boardMarkupItemSchema>, BoardMarkupItem>>(true)
check<Same<z.infer<typeof boardStripSchema>, BoardStrip>>(true)
check<Same<z.infer<typeof boardFrameSchema>, BoardFrame>>(true)
check<Same<z.infer<typeof boardSubjectSchema>, BoardSubject>>(true)
check<Same<z.infer<typeof boardSettingsSchema>, BoardSettings>>(true)
