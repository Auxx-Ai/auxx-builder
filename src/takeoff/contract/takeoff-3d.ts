/**
 * Takeoff in 3D: the plain data the PDF side produces (`src/pdf/takeoff-3d/sheet-scene.ts`) and the
 * design side draws (`src/building/takeoff-design.ts`, `src/scene/takeoff-3d/`). The two sides
 * share only this file (`takeoff-contract-neutral`).
 *
 * **Coordinates:** real millimetres, X/Y plan, Z up, the sheet's plane at Z 0. Plan X and Y are
 * page millimetres of the unrotated page (origin at its lower-left corner, Y up, as
 * `src/pdf/model/markup.ts` saves them) times `sheet.realMmPerPaperMm`: a rotated page's solids are
 * not turned, and its image is (see `Takeoff3dSheet.rotationDeg`). Depth goes down from the sheet's
 * plane and Height goes up from it: an area's top and a wall's or column's bottom lie at Z 0,
 * unless a solid says otherwise by `referenceZMm` and `extends` (deciding T12).
 */

/** A point of an area's outline. Arcs are already flattened; their extra points have ids too. */
export interface Takeoff3dPoint {
  id: string
  x: number
  y: number
}

export interface Takeoff3dPathPoint {
  x: number
  y: number
}

/** The sheet the solids were taken off, and how to place its image. */
export interface Takeoff3dSheet {
  documentId: string
  pageId: string
  /** The sheet's label (A2.20, or the page number). */
  sheetLabel: string
  /** The scale region shown (T7); null: the page scale, or an uncalibrated page. */
  regionName: string | null
  /** The unrotated page, paper mm. The image covers X 0 to width and Y 0 to height, times the scale. */
  pageWidthMm: number
  pageHeightMm: number
  /** Real mm per paper mm; null on an uncalibrated page, which has no solids and no image. */
  realMmPerPaperMm: number | null
  /** The region's bounding box in page mm; the whole page without a region. */
  paperBox: { minX: number; minY: number; maxX: number; maxY: number }
  /**
   * The page's clockwise rotation, as `/Rotate`. `SheetPageRenderer.render` draws the page as shown,
   * so the image is turned back by this much to lie on the unrotated page.
   */
  rotationDeg: 0 | 90 | 180 | 270
}

/** What every solid has: one per markup. */
interface Takeoff3dSolidBase {
  markupId: string
  /** The markup's condition; null: a measurement with no condition. */
  conditionId: string | null
  name: string
  /** `#rrggbb`: the color on the sheet, or its Color by value (T11). */
  color: string
  /**
   * Where the solid's reference face lies: its top if it extends down, its bottom if it extends up,
   * signed, in real mm. Absent: 0, the sheet's plane.
   */
  referenceZMm?: number
  /** Which way the solid goes from its reference. Absent: as today for its kind. */
  extends?: 'down' | 'up'
  /**
   * Counts as Void (VF3, TP10): it adds nothing and cuts the solids it overlaps, where it is placed.
   * Absent: a solid that draws.
   */
  void?: true
}

/** An area: a slab hanging from a flat top at its reference, or on a flat bottom there if it goes up. */
export interface Takeoff3dAreaSolid extends Takeoff3dSolidBase {
  kind: 'area'
  /** The outer loop first, then its holes. */
  loops: readonly (readonly Takeoff3dPoint[])[]
  /** The depth everywhere a point has none of its own (> 0). */
  depthMm: number
  /** Varying depth: how far from its reference at a point, by point id; absent: constant. */
  pointDepthsMm?: Readonly<Record<string, number>>
  /** Points inside the outline that carry a depth; absent: none. */
  interiorPoints?: readonly Takeoff3dPoint[]
  /** The folds of a varying depth, as pairs of point ids; absent: none given. */
  folds?: readonly (readonly [string, string])[]
  /**
   * Side slope: `loops[0]` is the flat bottom, `depthMm` the slope's height, and this is each of
   * its edges' angle from horizontal (π/2: vertical), as the soffit engine reads it (the edge from
   * point `i` to point `i + 1`). Absent: every edge vertical. Never with `pointDepthsMm`.
   */
  edgeRadians?: readonly number[]
}

/** A Linear with a band and a height, or a perimeter with a height: standing on its reference. */
export interface Takeoff3dBandSolid extends Takeoff3dSolidBase {
  kind: 'band'
  /** The band's centerline, with justification already applied. */
  path: readonly Takeoff3dPathPoint[]
  /** Closed: the last point joins the first and is not repeated. */
  closed: boolean
  thicknessMm: number
  heightMm: number
}

/** A count's footprint. */
export type Takeoff3dColumnShape =
  | { kind: 'round'; diameterMm: number }
  | { kind: 'rectangular'; widthMm: number; lengthMm: number }

/** A sized count: one column per point, standing on its reference. */
export interface Takeoff3dColumnSolid extends Takeoff3dSolidBase {
  kind: 'column'
  /** Each with its own `referenceZMm`, over the solid's (TP2: each point looks up its own host). */
  points: readonly (Takeoff3dPathPoint & { rotationRad: number; referenceZMm?: number })[]
  shape: Takeoff3dColumnShape
  heightMm: number
}

export type Takeoff3dSolid = Takeoff3dAreaSolid | Takeoff3dBandSolid | Takeoff3dColumnSolid

/** Why a markup of the sheet is not drawn. */
export type Takeoff3dNotShownReason =
  /** The page or region has no scale. */
  | 'uncalibrated'
  /** Outside the scale region shown (T7). */
  | 'outside-region'
  /** It has no depth, height or size. */
  | 'no-size'
  /** An area whose Depth varies and does not read yet (too few values, a fold wanted, below 0). */
  | 'varying-incomplete'
  /** A kind with no 3D form. */
  | 'unsupported'

/** A takeoff markup not drawn, listed rather than silently dropped. */
export interface Takeoff3dNotShown {
  markupId: string
  name: string
  reason: Takeoff3dNotShownReason
}

export interface Takeoff3dScene {
  /** Stays while the same sheet and region are shown; a new key frames the camera again. */
  key: string
  /** Changes with any change of the content. */
  revision: string
  sheet: Takeoff3dSheet
  solids: readonly Takeoff3dSolid[]
  notShown: readonly Takeoff3dNotShown[]
  /** Objects placed Under or On that overlap no area, which draw from the plane with a note (TP2). */
  noHost?: readonly { markupId: string; name: string }[]
  /** Objects with a Side slope whose own Depth varies, which draw without it, as the takeoff warns (TP11). */
  slopeLeftOut?: readonly { markupId: string; name: string }[]
}

/** The keys held at a click; the PDF side applies the person's selection modifiers. */
export interface Takeoff3dPickModifiers {
  shift: boolean
  /** ⌘ or Ctrl. */
  meta: boolean
  alt: boolean
}

/** The tile's camera (T13): the angle and the zoom over the fit, in the workspace preference. */
export interface Takeoff3dCamera {
  turn: number
  tilt: number
  roll: number
  zoom: number
}

/** The toolbar's Color by menu: the PDF's per-tab state, with `''` as the sheet's own colors. */
export interface Takeoff3dColorBy {
  value: string
  label: string
  choices: readonly { value: string; label: string }[]
  onChange(value: string): void
}

/** The PDF app's Select Multiple switch, in the toolbar's Selection options. */
export interface Takeoff3dSelectMultiple {
  on: boolean
  onChange(on: boolean): void
}

/**
 * A row of the tile's Conditions panel: a family, a condition, the row for markups with no
 * condition, or a Color by value. The words and the states are the PDF side's; the viewer draws
 * them.
 */
export interface Takeoff3dConditionRow {
  /** Stable within the panel; what `onToggle` gets. */
  key: string
  kind: 'family' | 'condition' | 'value'
  name: string
  /** `#rrggbb`: a Color by value's swatch. */
  color?: string
  /** The takeoff markups on the sheet under this row, hidden or not. */
  count: number
  /** What the panel holds for this row, whatever the sheet hides. */
  visibility: 'shown' | 'hidden' | 'mixed'
  /** How many of `count` the sheet hides. All of them: the panel's eye has nothing to show. */
  sheetHiddenCount: number
  /** What the row says while the sheet hides some of it. */
  sheetNote?: string
  /** A family's rows. */
  children?: readonly Takeoff3dConditionRow[]
}

/** The panel's data and callbacks (TP8), never saved in the PDF. */
export interface Takeoff3dConditionsPanel {
  /** The panel's heading: Conditions, or the Color by field's name. */
  title: string
  rows: readonly Takeoff3dConditionRow[]
  /** How many of the sheet's takeoff markups the panel hides now. */
  hiddenCount: number
  onToggle(key: string): void
  onShowAll(): void
}

/** The read-only viewer's props (T2). */
export interface Takeoff3dViewerProps {
  scene: Takeoff3dScene
  /** `scene` shows a running drag or Edit sketch: the camera holds still, so a cancel changes nothing. */
  previewing?: boolean
  /** Where the camera starts; absent: the builder's standard isometric, fitted. Read once, at mount. */
  initialCamera?: Takeoff3dCamera
  /** The camera came to rest. */
  onCameraRest?(camera: Takeoff3dCamera): void
  selectedMarkupIds: readonly string[]
  /** A click on solids; an empty list is a click on nothing. */
  onPick(markupIds: readonly string[], modifiers: Takeoff3dPickModifiers): void
  /** The first frame of the scene was drawn. */
  onReady?(): void
  /** The solids' opacity, 0 to 1, whatever the sheet's; absent: solid. Read once, at mount. */
  initialSolidOpacity?: number
  /** The opacity slider came to rest. */
  onSolidOpacityRest?(opacity: number): void
  /** Absent: no Color by menu. */
  colorBy?: Takeoff3dColorBy
  /** Absent: no Selection options button. */
  selectMultiple?: Takeoff3dSelectMultiple
  /** Absent: no Conditions button. */
  conditionsPanel?: Takeoff3dConditionsPanel
}
