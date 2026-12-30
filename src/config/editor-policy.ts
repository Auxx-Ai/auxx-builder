import { livePointerType, TOUCH_POINTER } from './touch-pointer'
import { PEN_MM, PEN_ROLES, PEN_TABLE, TEXT_HEIGHT_PRESETS_MM } from './drafting'
import { SOLID_FILL_PATTERN_ID, SOLID_LINE_PATTERN_ID } from '../model/pattern-ids'
import { MAX_PEN_WIDTH_MM } from '../model/pen-table'

export { livePointerType, TOUCH_POINTER } from './touch-pointer'

/** Scope invariants are named policies, not mutable interaction tuning. */
export const EDITOR_POLICY = Object.freeze({
  revision: 'v1',
  wallMove: 'adjust-direct-neighbors',
  wallDeletion: 'delete-hosted-items',
  openingFit: 'reject',
  objectCollision: 'warn',
  liftCeilingMaximum: 'warn',
  roomMerge: 'retain-conflicting-fields-for-review',
} as const)
/**
 * Phones: a viewport this wide or narrower, CSS px. The builder's Inspector becomes a sheet there
 * and the PDF app's Navigator does not show; tablets keep both.
 */
export const PHONE_MAX_WIDTH_PX = 600
/** Length equality is computational tolerance, never display rounding. */
export const NUMERIC_TOLERANCE_MM = 1e-7

/**
 * Selection modifiers in the builder and the PDF app (revised by the owner October 26): `'revit'`
 * as Revit, ⌘/Ctrl adds the picked items (click and marquee) and Shift removes them, with a + or −
 * badge on the cursor; `'toggle'` the earlier behaviour, a builder click with Shift, Ctrl or ⌘
 * toggles the item, a PDF click and every marquee add with Shift and toggle with ⌘/Ctrl, with the +
 * badge. Since the preferences delivery a setting per app, the preference `selection.modifiers`
 * (`selectionModifiers` in `editor/selection-merge.ts`), `'revit'` by default in both; the toggle
 * scheme is the Bluebeam preset (UP19).
 */
export type SelectionModifierScheme = 'revit' | 'toggle'

/**
 * The pick groups of Selection options, in menu order. The preference `selection.excludedGroups`
 * lists the ones turned off; `src/editor/pick-groups.ts` maps every kind to its group.
 */
export const PICK_GROUP_IDS = [
  'gridlines',
  'levels',
  'view-markers',
  'scope-boxes',
  'reference-planes',
  'underlays',
  'dimensions',
  'text-and-tags',
  'detail-items',
  'model-items',
  'joints-and-handles',
] as const
export type PickGroupId = (typeof PICK_GROUP_IDS)[number]

/** The pick groups' names, in the Selection options menu and the Settings dialog's row (SO14). */
export const PICK_GROUP_LABELS: Readonly<Record<PickGroupId, string>> = {
  gridlines: 'Gridlines',
  levels: 'Levels',
  'view-markers': 'View markers',
  'scope-boxes': 'Scope boxes',
  'reference-planes': 'Reference planes',
  underlays: 'Underlays',
  dimensions: 'Dimensions',
  'text-and-tags': 'Text and tags',
  'detail-items': 'Detail items',
  'model-items': 'Model items',
  'joints-and-handles': 'Joints and handles',
}

/**
 * Arrow-key nudge of the selection (as Revit): in plans, sections and sheets an arrow moves the
 * selection `stepPx` screen pixels at the view's zoom, rounded to 1, 2 or 5 × 10ⁿ mm (sheet mm on a
 * sheet); Shift moves `largeFactor` times that. Presses less than `runGapMs` apart on the same
 * selection, with no other edit between, are one undo step.
 */
export const NUDGE = Object.freeze({ stepPx: 2, largeFactor: 10, runGapMs: 1000 })

/**
 * Instant drags: while the pointer moves the scene moves what it already draws; the full preview
 * (joins, rooms, followers, validation) runs when the pointer rests for `restMs`, and at the latest
 * `maxWaitMs` into a drag that never rests. No catch-up during a continuous drag (`maxWaitMs`
 * infinite): a full preview renders the editor once more, 100 to 400 ms on the large benchmark
 * design, which forced every 250 ms brought the lag back.
 */
export const DRAG_PREVIEW = Object.freeze({ restMs: 100, maxWaitMs: Number.POSITIVE_INFINITY })

/** Gesture/presentation tuning; pixel distances are independent of geometry tolerances. */
export const INTERACTION_DEFAULTS = Object.freeze({
  wallDetachPx: 28,
  handleRadiusPx: 4,
  handleHitRadiusPx: 10,
  /**
   * Distance from a line element's end to the centre of its `+` continue button, along the line on
   * screen: the handle's hit radius, half the button and a small gap.
   */
  lineContinueOffsetPx: 22,
  cursorStabilityPx: 4,
  /** Travel from the press before a press on a sketch line, node or grip drags it. */
  sketchDragStartPx: 8,
  /** A sketch line shorter than this on screen shows its move grip beside it (SMG5). */
  sketchMoveGripMinLinePx: 48,
  cursorFaceTolerancePx: 14,
  /**
   * Align in 3D: a side whose face is under the cursor counts as this far from it, so a projected
   * edge nearer than this (of any side) wins over the face, and the face wins over farther edges.
   */
  cursorFaceEdgeBiasPx: 4,
  snapAttractionPx: 8,
  snapReleasePx: 12,
  /** Angular floor (degrees) for magnetic direction attraction and release hysteresis. */
  angleAttractDeg: 3,
  angleReleaseDeg: 5,
  /** Two letters typed within this many milliseconds form a canvas chord (`mv`, `di`, `of`). */
  chordWindowMs: 900,
  /**
   * A single-letter key that also starts a chord (Orbit's `o` and Offset's `of`) waits this long
   * for the chord's second letter before it runs; any other key runs it at once. Keys that start
   * no chord (`v`, `p`) run on their first press.
   */
  chordWaitMs: 350,
})

/** Release hysteresis shared by every snap: a held target or direction lets go at 12 px, not 8. */
export const SNAP_RELEASE_FACTOR =
  INTERACTION_DEFAULTS.snapReleasePx / INTERACTION_DEFAULTS.snapAttractionPx

/**
 * Snap attraction radius in millimeters at the given screen scale (0 when the scale is unknown);
 * wider for a touch pointer (`pointerPolicy`). Without a pointer type it is the live pointer's.
 */
export const snapRadius = (mmPerPixel: number, pointerType: string = livePointerType()) =>
  pointerPolicy(pointerType).snapAttractionPx * (Number.isFinite(mmPerPixel) ? mmPerPixel : 0)

/** The pointer-dependent tuning for a pointer event's `pointerType`: touch values for a finger. */
export function pointerPolicy(pointerType: string | undefined) {
  const source = pointerType === 'touch' ? TOUCH_POINTER : INTERACTION_DEFAULTS
  return {
    wallDetachPx: source.wallDetachPx,
    handleHitRadiusPx: source.handleHitRadiusPx,
    cursorFaceTolerancePx: source.cursorFaceTolerancePx,
    snapAttractionPx: source.snapAttractionPx,
  }
}

/**
 * The distance beyond which a press becomes a drag: the call site's own threshold for a mouse or
 * pen (`mousePx`, 2 to 5 px), the touch threshold for a finger.
 */
export const dragThresholdPx = (pointerType: string | undefined, mousePx: number) =>
  pointerType === 'touch' ? Math.max(mousePx, TOUCH_POINTER.dragThresholdPx) : mousePx

/**
 * Screen travel (px) before a mouse or pen press becomes a drag, by kind of press (`RF-SCN-5`;
 * the values each site had before). The sites that take a finger raise it to
 * `TOUCH_POINTER.dragThresholdPx` through `dragThresholdPx`. Sketch session presses use
 * `INTERACTION_DEFAULTS.cursorStabilityPx` and Walk `WALK_POLICY.clickSlopPx`, as before.
 */
export const DRAG_START_PX = Object.freeze({
  /** A drawn floor's or joist system's edge handle (`edge-loop-controls`). */
  edgeHandle: 2,
  /**
   * A pressed item or grip: model drags in plans and Sections, edge-grab and group-outline drags,
   * 2D items, section marker grips, datum and ridge grips, annotation grips, the section box
   * outline.
   */
  item: 3,
  /** The model marquee, a datum head field's click and a measurement badge's press. */
  marquee: 4,
  /** The click that places a section point or a symbol: up to this travel it is still a click. */
  placementClick: 5,
})

/** Acquired tracking points (AutoCAD OTRACK); see docs/plans/editor/snap-tracking.md. */
export const SNAP_TRACKING = Object.freeze({
  /** The pointer stops on a snap point this long to acquire it. */
  acquireDwellMs: 500,
  /** The pointer stops on an acquired `+` this long to release it. */
  releaseDwellMs: 150,
  /** At most this many acquired points at once; one more drops the oldest. */
  maxAcquired: 3,
  /** A pointer that travels further than this, CSS px, has not stopped: the dwell starts again. */
  stillPx: 2,
  /** A point closer than this to another `+`, CSS px, is not acquired. */
  minSpacingPx: 8,
  /** Today's tracking through every `align` point, beside acquired points. */
  automatic: true,
  /** Size of the `+` acquire marker, CSS pixels. */
  markerPx: 9,
  /** Extension snap: an arc's extension runs at most this far past its end along its circle, degrees. */
  extensionArcMaxDeg: 90,
})

/** How a selected item shows on the canvas; see docs/tasks/selection-visibility/README.md. */
export const SELECTION_HIGHLIGHT = Object.freeze({
  /** Outline of a selected item, in every view and visual style. */
  outlineWidthPx: 2.5,
  /** Opacity of the outline's dashed part, where the model hides the item. */
  hiddenOutlineOpacity: 0.6,
})

/**
 * Semi-transparent selection: the opacity a selected model item's fills draw with while the
 * `selection.semiTransparent` preference is on, multiplied into the opacity of its graphic
 * override. Its lines stay opaque.
 */
export const SELECTION_SURFACE_OPACITY = 0.45
/**
 * From this many selected items the Inspector follows the selection one render after the canvas
 * (`useDeferredValue`): Select All in a tower shows its highlight at once and fills the Inspector
 * after, interruptibly, instead of holding both for the time the Inspector's fields take.
 */
export const INSPECTOR_DEFER_FROM_ITEMS = 64

/**
 * Every edit handle of the canvas, in CSS pixels: a shape filled in the selection colour with a
 * ring in the canvas background colour. One description for the DOM overlays (`SvgHandle`,
 * `.section-grip`, `AnnotationGrips`) and the Three.js handles (`MeshHandle`). Mouse hits keep at
 * least the drawn shape; touch hits use `TOUCH_POINTER`.
 */
export const HANDLE_STYLE = Object.freeze({
  /** Point handle (element ends, sketch points, crop and marker grips): the filled disc. */
  radiusPx: 5.5,
  /** A smaller point handle (a schedule column's). */
  smallRadiusPx: 4.5,
  /** The ring in the background colour around every filled shape. */
  ringWidthPx: 2,
  /** The background-coloured centre dot of a reference end (a wall's or beam's drawn start, CH6). */
  referenceDotRadiusPx: 1.8,
  /** Crop edge pill: its length along the edge and its width across it. */
  edgeLengthPx: 16,
  edgeWidthPx: 7,
  /** Annotation crop pills: hollow and this much smaller than the crop's. */
  secondaryScale: 0.75,
  /** Crop corner: a rounded square. */
  cornerSizePx: 10,
  cornerRadiusPx: 2.5,
  /** Section box face: a disc with an arrow along the face normal. */
  faceRadiusPx: 8.5,
  faceArrowHalfPx: 3.5,
  /** Directional drag arrow (Variant A): solid triangle pointing +X (tip length × base width). */
  arrowLengthPx: 11,
  arrowHalfWidthPx: 5.5,
  /** Screen-space offset (px) separating a start axial arrow from the square origin grip. */
  startArrowOffsetPx: 16,
  /** Vertical screen-space offset (px) of a beam's Z elevation double-arrow below the end. */
  zArrowOffsetPx: 24,
  /** Double-headed vertical Z arrow half-span and half-width in CSS pixels. */
  zArrowHalfSpanPx: 9,
  zArrowHalfWidthPx: 4.5,
  /** Minimum inward screen-space offset (px) for the secondary inner end-extension handle. */
  innerExtensionOffsetPx: 20,
  /** Scale of the hollow inner end-extension triangle relative to `arrowLengthPx`. */
  innerExtensionScale: 0.78,
  /** A value on the model that is also its grip (a roof face's slope, RMO19): a hollow pill. */
  badgeHeightPx: 18,
  badgeCharPx: 6.5,
  badgePaddingPx: 6,
  /** Each half of a two-way switch on the model (an edge's Eave / Gable). */
  switchHalfPx: 38,
  switchRadiusPx: 4,
  /**
   * 2D annotation handles (text, detail lines, symbols; CH11): squares, or discs for a turn. The
   * outer side, ring included; it keeps the earlier 10 px footprint, so hit areas and the places
   * laid out around a grip (the PDF label grip beside its text) do not move.
   */
  annotationSizePx: 10,
  annotationCornerRadiusPx: 2.5,
  /** Grips on section box faces turned away from the camera, and grips that only say why they are off. */
  backOpacity: 0.4,
  /** Grips of a hovered frame that is not selected (a preview; drawn only, CH4 and CH5). */
  previewOpacity: 0.35,
  /** Hover (CH7): the handle grows, and a ring in the selection colour shows around it. */
  hoverScale: 1.15,
  hoverRingPx: 3,
  hoverRingOpacity: 0.45,
  /** Hit radius of a Three.js handle that has no hit target of its own. */
  meshHitRadiusPx: 9,
})

/**
 * Every canvas `+` (a line element's Continue, the piping `+` and `−`): a disc in the selection
 * colour with the background ring (`HANDLE_STYLE.ringWidthPx`) and the glyph in the background
 * colour, darker on hover, in CSS pixels.
 */
export const PLUS_HANDLE_STYLE = Object.freeze({
  /** The disc: a little larger than a point grip (`HANDLE_STYLE.radiusPx`), to hold the glyph. */
  radiusPx: 7.5,
  /** Half the length of each stroke of the `+`, and the strokes' width. */
  glyphHalfPx: 3.4,
  glyphStrokePx: 1.7,
  /** The button's square hit area: at least the 18 px badge button it replaced. */
  hitSizePx: 20,
})

/**
 * Round marks of a point that is not an edit handle (a snap candidate, Simplify's kept and removed
 * points, loose ends, modify points; `RoundMark`): a white disc with a coloured ring, in CSS pixels.
 */
export const ROUND_MARK_STYLE = Object.freeze({
  outerRadiusPx: 4.5,
  innerRadiusPx: 3.5,
})

/**
 * The marks of Edit framing, in CSS pixels: the dashed cross of a gap and of what Cut between would
 * remove, the lines of a picked member, and the pin over a pinned (solid) or held (hollow) member.
 */
export const FRAMING_MARK_STYLE = Object.freeze({
  gapDashPx: [6, 4] as readonly [number, number],
  gapWidthPx: 1,
  pickWidthPx: 2.5,
  pinRadiusPx: 4.5,
  pinStemPx: 7,
  pinLinePx: 1.5,
})

/**
 * Datum controls in screen pixels, including the line used to drag an Isometric level, and the pick
 * half width of a datum line in plans, sections and the Isometric view (`pickHalfWidthPx`: 3 px
 * either side, AutoCAD's default pickbox: 5 px in plans and the 14 px face tolerance in sections
 * grabbed gridlines by accident), and the elbow controls of datum-heads.md DH8, DH9
 * (`elbowMinOffsetPaperMm`, `elbowMinKneePaperMm`: the smallest offset and knee an elbow grip
 * reports, paper millimetres: an offset grip at that smallest offset is on the line, which
 * straightens the head on release; `elbowStraightPreviewPaperMm`: the hairline offset drawn while
 * it is held there, so the grip stays under the pointer until release).
 */
export const DATUM_CONTROL_STYLE = Object.freeze({
  pickHalfWidthPx: 3,
  elevationLineHitPx: 10,
  tagWidthPx: 24,
  tagHeightPx: 15,
  tagOffsetPx: 20,
  checkboxSizePx: 11,
  checkboxOffsetPx: 14,
  nameFieldWidthPx: 64,
  /** Gap between a head and its elbow chip. */
  elbowChipGapPx: 6,
  /** How near the pointer comes to a grip, tag, checkbox or chip of an end to show its tag. */
  hotReachPx: 14,
  elbowMinOffsetPaperMm: 0.5,
  elbowStraightPreviewPaperMm: 0.05,
  elbowMinKneePaperMm: 1,
})

/** Screen-space inference guides; alignment/edge guides keep the Lines hairline default. */
export const SNAP_GUIDE_STYLE = Object.freeze({
  inferenceWidthPx: 1,
  inferenceDashPx: [6, 5] as [number, number],
  inferenceOpacity: 0.9,
  alignmentOpacity: 0.6,
})

/** One snap glyph look for Three.js and DOM overlays. */
export const SNAP_GLYPH_STYLE = Object.freeze({
  radiusPx: 6,
  strokeWidthPx: 1.5,
  backingWidthPx: 3.5,
  backingOpacity: 0.85,
  dotRadiusPx: 2,
})

/** Sketch-session line states, separate from saved paper pens. */
export const SKETCH_SESSION_STYLE = Object.freeze({
  lineWidthPx: 1.5,
  activeLineWidthPx: SELECTION_HIGHLIGHT.outlineWidthPx,
  candidateWidthPx: 3,
  helperWidthPx: SNAP_GUIDE_STYLE.inferenceWidthPx,
  helperOpacity: SNAP_GUIDE_STYLE.inferenceOpacity,
  helperDashPx: SNAP_GUIDE_STYLE.inferenceDashPx,
  axisDashPx: [14, 4, 2, 4] as [number, number, number, number],
  planeHandleStemPx: 36,
  fillOpacity: 0.14,
})

/**
 * Named canvas styles for roof sketch inner lines (RSL2): Wall line (ticks on the side where the
 * roof is gone) and Break (dash-dot line). Screen pixels.
 */
export const ROOF_SKETCH_LINE_STYLE = Object.freeze({
  wallLineWidthPx: 2,
  wallLineTickLengthPx: 7,
  wallLineTickSpacingPx: 11,
  breakWidthPx: 2,
  breakDashPx: [9, 4, 2, 4] as [number, number, number, number],
})

/** Extra highlight over a detail line or region's saved pen. */
export const SKETCH_COMPONENT_HIGHLIGHT = Object.freeze({
  extraWidthPx: 3,
  selectedOpacity: 0.45,
  hoverOpacity: 0.3,
  segmentOpacity: 0.85,
  edgeOnlyOpacity: 0.9,
  edgeOpacity: 0.5,
})

/** Crop, section-box and viewport editing frames; dashes are screen pixels. */
export const EDITING_AID_STYLE = Object.freeze({
  widthPx: 1,
  activeWidthPx: 2,
  /** A selected crop or section box frame; a hovered one takes `activeWidthPx`. */
  selectedFrameWidthPx: 1.5,
  dashPx: [5, 4] as [number, number],
  boxEdgeHitPx: 10,
})

/** Selection feedback shared by viewport titles and schedule blocks on a sheet. */
export const SHEET_SELECTION_STYLE = Object.freeze({
  outlineWidthPx: EDITING_AID_STYLE.activeWidthPx,
  selectedFillOpacity: 0.18,
  hoverFillOpacity: 0.1,
  selectedOutlineOpacity: 0.9,
  hoverOutlineOpacity: 0.6,
})

export const SCHEDULE_CONTROL_STYLE = Object.freeze({
  gripGapPx: 3,
  overflowTintOpacity: 0.22,
})

/** Family reference-plane traces in every view. */
export const FAMILY_REFERENCE_STYLE = Object.freeze({
  dashPx: [10, 6] as [number, number],
  widthPx: 1,
  hoverWidthPx: 1.5,
  opacity: 0.4,
  hoverOpacity: 0.9,
})

/** Family reference planes in the 3D family editor. */
export const FAMILY_REFERENCE_PLANE_POLICY = Object.freeze({
  /** Hover draws the plane's outline and fill too; off, hover only colours the trace. */
  hoverShowsPlane: false,
  /**
   * Automatic extents (no saved extent): each end of a plane lies `extentReach` times as far from
   * the family origin as the farthest part on that side, at least `extentMinMm`, rounded up to 1, 2
   * or 5 × 10ⁿ mm, so moving parts around rarely changes (and redraws) the planes.
   */
  extentReach: 2,
  extentMinMm: 1000,
  /**
   * The 3D view (mockup variant I): each vertical plane is a faint dashed line on the ground across
   * the whole ground grid, fading with it; no plane rectangle on hover or selection, the name only
   * then, along the line. Horizontal axis planes (Ref. Level, Top) are not drawn there (they stay
   * in the side views and the Planes section).
   */
  isometricHorizontalPlanes: false,
  ground: Object.freeze({
    dashPx: [6, 5] as [number, number],
    widthPx: 1,
    hoverWidthPx: 1.25,
    selectedWidthPx: 1.75,
    opacity: 0.55,
    hoverOpacity: 0.9,
  }),
})

/** Fades have distinct roles even where today's values coincide. */
export const EDITING_FADE_STYLE = Object.freeze({
  editedStructureOpacity: 0.35,
  sketchComponentDimOpacity: 0.35,
  focusVeilOpacity: 0.6,
  /**
   * The halftone tier of the edit focus (`editFocusContextIds`, Edit joints' neighbouring walls):
   * their opacity over the veil, low enough to read apart from the edited walls, high enough to
   * keep their layer band boundaries legible (CE25).
   */
  focusContextOpacity: 0.5,
  slopePreviewOpacity: 0.22,
  hiddenTintFillOpacity: 0.22,
  hiddenTintWidthPx: 1.5,
})

/**
 * The one look of every feature pick in the 3D family editor and a placed 3D object's edit mode:
 * the step's candidates drawn faintly, the hovered feature lit (`featureHover`, refused in the
 * warning colour), the picked ones in the selection blue, the feature chip at the cursor. Lengths
 * are CSS pixels.
 */
export const FEATURE_PICK = Object.freeze({
  /** Pick radius on screen for points, edges and axes; faces are taken under the cursor. */
  radiusPx: 8,
  /**
   * Above this many candidates in a step, only the hovered part's are drawn faintly (FP5), so a
   * family with many parts does not turn into a web of lines.
   */
  maxFaintCandidates: 240,
  /** Opacity of the faint candidates' outlines, edges, axes and dots. */
  faintOpacity: 0.35,
  /** Opacity of a faint candidate face's fill. */
  faintFillOpacity: 0.06,
  /** Opacity of a ground plane's faint fill (the Isometric pads, a plan's level plane). */
  groundFillOpacity: 0.08,
  /** Opacity of the hovered and picked faces' fill. */
  fillOpacity: 0.4,
  /** Opacity of a hovered 3D model face's fill (Align / Trim). */
  modelHoverFillOpacity: 0.22,
  /** Opacity of a picked 3D model face's fill (Align / Trim). */
  modelPickedFillOpacity: 0.5,
  /** Opacity of a hovered 3D model face outline, edge-on line, or CAD side/edge (picked is 1). */
  modelHoverEdgeOpacity: 0.65,
  /** Line widths: faint, picked, hovered (an edge or axis under the pointer). */
  faintWidthPx: 1,
  pickedWidthPx: 2,
  hoverWidthPx: 3,
  /** Dot radii: faint, picked, hovered point. */
  faintDotPx: 2.5,
  pickedDotPx: 5,
  hoverDotPx: 6,
  /** Length of a picked face's normal arrow in a step that depends on direction (FP8). */
  normalArrowPx: 36,
  /** Feature chip offset from the cursor (FP7). */
  chipOffsetPx: 14,
  /**
   * An edge or axis at most this long on screen is seen end on: it is picked as a point, and an
   * axis is drawn as a ring with a center dot (its line has no length to see).
   */
  endOnPx: 4,
  /** An axis seen end on comes before lines at most this much nearer the cursor. */
  endOnPreferencePx: 1,
  /** Radii of an end-on axis' ring and center dot. */
  endOnRingPx: 9,
  endOnDotPx: 2.5,
})

/**
 * Veil colours of edit focus (`src/scene/edit-focus.tsx`): a white wash in the light theme, as in
 * Revit; the dark theme veils towards a grey lighter than its background, so the rest of the view
 * fades rather than sinking into the background. Shared with the PDF's veils.
 */
export const EDIT_FOCUS_LIGHT_VEIL = '#ffffff'
export const EDIT_FOCUS_DARK_VEIL = '#4b5563'

/**
 * The PDF sketch session's veil, two strengths (tuned in use): the page is washed lightly, since
 * the drawing is needed for takeoff, and every other markup more strongly (drawn at `1 - markups`
 * of its opacity); the sketch is drawn above both at full strength.
 */
export const PDF_SKETCH_VEIL = Object.freeze({ page: 0.25, markups: 0.65 })

/**
 * How a PDF sketch session draws: the builder's session look in the light scene's values, since the
 * sketch is drawn on paper in both themes (Q2). `line` is `LIGHT_SCENE.sketchEdit`, `selection` and
 * `warning` the light scene's own; the fill is the line colour at
 * `SKETCH_SESSION_STYLE.fillOpacity`. `lineWidthMm` is the session's line on paper; on screen it is
 * never drawn thinner than `minLinePx` (`SKETCH_SESSION_STYLE.lineWidthPx`).
 */
export const PDF_SKETCH_LOOK = Object.freeze({
  line: '#d417c8',
  fill: '#d417c8',
  fillOpacity: SKETCH_SESSION_STYLE.fillOpacity,
  selection: '#4c8de8',
  /** A hovered segment or node (the scene's light `hover`). */
  hover: '#8ab6f2',
  /** A selected segment or node that is also hovered (the scene's light `selectionHover`). */
  selectionHover: '#2875cc',
  warning: '#cb6049',
  lineWidthMm: 0.35,
  /** A selected segment's width over the line's (the builder's active width). */
  activeWidth: SKETCH_SESSION_STYLE.activeLineWidthPx / SKETCH_SESSION_STYLE.lineWidthPx,
  minLinePx: SKETCH_SESSION_STYLE.lineWidthPx,
})

/**
 * The transform tools' marks on the canvas (`transformMarks`), the same in the builder and the PDF
 * app. Sizes are CSS pixels at any zoom.
 */
export const TRANSFORM_MARKS = Object.freeze({
  /** One arm of the origin's `+` cross. */
  crossArmPx: 8,
  /** The shortest a ray from the origin is drawn, however near the pointer. */
  minRayPx: 60,
  /** The angle arc's radius: this share of the ray, up to `arcMaxRadiusPx`. */
  arcRadiusOfRay: 0.6,
  arcMaxRadiusPx: 80,
  arcSegments: 48,
  /** An angle at or below this, in radians, has no arc. */
  arcMinAngleRadians: 1e-9,
  /** The dash of the dashed rays. */
  dashPx: 6,
})

/** Numerical slack between a rendered surface and its thin selection handles, in model mm. */
export const SELECTION_VISIBILITY = Object.freeze({ surfaceDepthToleranceMm: 0.5 })

/**
 * Which item a click takes where several are under the cursor; see docs/plans/editor/pick-priority.md.
 * Pixel values are CSS pixels.
 */
export const PICK_PRIORITY = Object.freeze({
  /**
   * A datum line (gridline, level) beats the model only within this distance of its line (PP1);
   * beyond it, inside its pick strip, it yields to a model element under the cursor.
   */
  datumCoreBandPx: 2,
  /** Pick layer of a yielding datum line: after model items (0), before region fills (1) (PP3). */
  datumFringePriority: 0.5,
  /**
   * Tie rank of a rebar hit on its invisible pick padding when another rebar is hit directly on its
   * visible bar radius: yields to the direct bar (`rebarSets: -2`), while staying at model priority
   * ahead of connections (`-1`) and concrete hosts (`0`..`5`).
   */
  rebarPaddedTieRank: -1.5,
  /** Model items whose depths differ by at most this many millimetres are tied (PP5). */
  tieDepthMm: 50,
  /** Rank of a tied item's category, lowest first (PP5). Unlisted categories carry no rank. */
  tieRank: Object.freeze({
    // Connection hardware sits on its members: within a tie it is picked before the beam or column
    // it is fixed to; Tab still reaches the member.
    structuralConnections: -1,
    // A rebar set lies inside its host: where the pointer is on a bar, within a tie, the set is
    // picked before the wall, floor, beam or column it is in; Tab still reaches the host.
    rebarSets: -2,
    objects: 0,
    beams: 0,
    lifts: 0,
    openings: 1,
    cutOpenings: 1,
    walls: 2,
    railings: 3,
    stairs: 3,
    floors: 4,
    roofs: 4,
    structureZones: 4,
    toposolids: 5,
  }),
})

/** Hover feedback and edge-grab selection; see docs/plans/editor/hover-and-edge-grab-selection.md. */
export const HOVER_PICK = Object.freeze({
  // --- Grab regions (cursor distance to an item's projected silhouette) ---
  /** Cursor within this distance of a silhouette edge arms an edge grab. */
  edgeGrabPx: 6,
  /** Cursor within this distance of a silhouette corner arms a corner grab (beats edges). */
  cornerGrabPx: 12,
  /** An armed grab lets go only beyond this distance (hysteresis, as SNAP_RELEASE_FACTOR). */
  grabReleasePx: 10,
  /** Silhouettes smaller than this on screen are grabbed anywhere inside their hull. */
  minSilhouettePx: 16,

  // --- Reveal region (ghosts of hidden items near the cursor) ---
  /** Hidden items whose silhouette lies within this distance fade in as ghosts. 0 disables. */
  revealRadiusPx: 36,
  /** At most this many ghosts at once, nearest first. */
  revealMaxItems: 3,

  // --- Arming strategy ---
  /**
   * 'immediate': grab regions are live at once. 'after-reveal': an occluded item's edges arm only
   *  once its ghost has shown. 'dwell': they arm after the cursor rests for armDelayMs.
   */
  armMode: 'immediate' as 'immediate' | 'after-reveal' | 'dwell',
  /** Rest time before an occluded grab arms in 'dwell' mode, and minimum ghost time in 'after-reveal'. */
  armDelayMs: 150,
  /** Which edges count: the convex hull of the projected box ('silhouette') or all 12 box edges. */
  edgeSource: 'silhouette' as 'silhouette' | 'box-edges',
  /** Grabs through occluders apply to these categories only. */
  occludedGrabCategories: ['objects', 'lifts', 'cutOpenings'] as const,

  // --- Ranking ---
  /** Pick priority of an edge grab: above model surfaces (0), below 2D overlays (-1 and lower). */
  edgeGrabPriority: -0.5,

  // --- Visuals ---
  /** Hover outline of a visible item. */
  hoverOutlineWidthPx: 1.5,
  /** Outline of an armed grab (full silhouette, dashed where hidden). */
  grabOutlineWidthPx: 2,
  /** Extra width of the edge or corner the cursor is on. */
  grabEmphasisWidthPx: 3.5,
  /** Corner marker size of an armed corner grab. */
  cornerMarkerPx: 7,
  /** Dash and gap of hidden outline parts. */
  hiddenDashPx: 6,
  hiddenGapPx: 4,
  /** Opacity of reveal ghosts and of hidden outline parts. */
  ghostOpacity: 0.35,
  hiddenOutlineOpacity: 0.8,
  /** Fade-in of a reveal ghost. */
  ghostFadeMs: 120,
  /** Darkening of hovered object/lift surfaces (moves here from INTERACTION_DEFAULTS). */
  surfaceDarkenRatio: 0.1,

  // --- Tab hint ---
  /** Show the "Tab · 1/3" chip once the cursor rests this long over more than one candidate. */
  tabHintDelayMs: 400,
  /** Chip offset from the cursor. */
  tabHintOffsetPx: 14,

  // --- Debug ---
  /** Draw every grab and reveal region (development builds; also `?pick-zones` in the URL). */
  showZones: false,
})

/**
 * The lines Align and Trim/Extend draw instead of a result preview: a picked target is its side,
 * solid, on a dashed line that runs past both ends by the view's span; Trim's result is dashed at
 * its own length. Dashes are CSS pixels at any zoom. Model views and sketch sessions share the
 * values.
 */
export const MODIFY_REFERENCE = Object.freeze({
  /** Dash and gap of the dashed line. */
  dashPx: 8,
  gapPx: 5,
  /** Width of the dashed line. */
  lineWidthPx: 1.5,
  /** Width of the solid picked side (the part of the line that was clicked). */
  pickedWidthPx: 1.5,
  /** Width and opacity of the dashed line of a hovered side that is not picked yet. */
  hoverLineWidthPx: 1,
  hoverOpacity: 0.55,
  /**
   * A hovered hidden reference line (a lift's centerline: nothing else draws it): long dash, gap,
   * short dash, gap.
   */
  centerlinePx: [14, 4, 3, 4] as readonly [number, number, number, number],
  /** Sketch sessions: how far a straight reference runs past each end (they have no view span). */
  sketchReachMm: 100_000,
  /**
   * Whether a fixed reference (Align's target, Trim Single's boundary) and the side hovered before
   * Align's first pick are drawn on a dashed line past both ends of the picked part. Off: the
   * picked part only, solid (ARX). Every app and view reads this one value; drawing code takes it
   * as a defaulted option so tests cover both.
   */
  extendReference: false as boolean,
})

/**
 * Pin badge of a locked item (item lock, Visuals): drawn at the top-left corner of the item's
 * selection bounds on screen while the item is selected or hovered, and lighter on every locked
 * item while "Select locked items" is off.
 */
export const LOCK_BADGE = Object.freeze({
  /** Diameter of the badge (its round backing) in CSS pixels. */
  sizePx: 16,
  /** Gap between the selection bounds' top-left corner and the badge centre, in CSS pixels, along each screen axis. */
  offsetPx: 10,
  /** Opacity of the badge of a selected or hovered locked item. */
  selectedOpacity: 1,
  /** Opacity of the resting badge every locked item shows while "Select locked items" is off. */
  restingOpacity: 0.45,
})

/** Owner-selected starting values; users can edit them for their actual joists. */
export const JOIST_DEFAULTS = Object.freeze({ spacingMm: 406.4, offsetMm: 0 })

/**
 * Design-default drafting styles for sketch-based 2D components (detail lines, filled regions).
 * Color values are preset tokens resolved per theme at render time ('ink' adapts to dark mode;
 * PNG export uses the light palette). Records save only explicit overrides.
 */
export const SKETCH_STYLE_DEFAULTS = Object.freeze({
  /** Paper-mm pen width (schema 14); Solid as a line pattern ref (PT5). */
  line: Object.freeze({
    weightMm: PEN_MM[PEN_ROLES.sketchLine],
    color: 'ink',
    patternId: SOLID_LINE_PATTERN_ID,
  } as const),
  /**
   * The system layer of a filled region's fill (schema 90): a faint solid ink background under no
   * foreground pattern, the look every region had before region types. The Standard region type
   * saves nothing, so it is this look under a name. The layers are fill pattern refs (PT5):
   * `'none'`, and the system Solid fill.
   */
  regionFill: Object.freeze({
    foreground: Object.freeze({ patternId: 'none', color: 'ink' } as const),
    background: Object.freeze({ patternId: SOLID_FILL_PATTERN_ID, color: 'ink' } as const),
    /** 0–1, applies to the background. */
    backgroundOpacity: 0.12,
    masking: false,
  } as const),
  /** Paper mm (schema 14): the spacing a drafting pattern is matched at when none is given. */
  patternSpacingMm: 3,
  regionEdgeVisible: true,
})

/**
 * Saved-value ranges of the paper-mm drafting styles (schema 14): sketch and dimension line
 * weights, region and material pattern spacing, dimension and text heights. A custom line width
 * (and a pen table entry) may reach `MAX_PEN_WIDTH_MM` (2 mm before).
 */
export const SKETCH_STYLE_LIMITS = Object.freeze({
  maxLineWeightMm: MAX_PEN_WIDTH_MM,
  maxPatternSpacingMm: 50,
  maxTextHeightMm: 50,
})

/**
 * Connect, Merge points and Close gaps in sketch sessions: Close gaps merges a pair of loose ends
 * closer than `gapMergeMm` and connects any other pair with a line (1 mm).
 */
export const SKETCH_POINTS = Object.freeze({
  gapMergeMm: 1,
})

/**
 * Simplify in sketch sessions: the safe cleanup's tolerances and the special tools' default values,
 * model mm.
 */
export const SKETCH_SIMPLIFY = Object.freeze({
  /** A node within this distance of the line through its neighbours goes. */
  safeDeviationMm: 0.5,
  /** A node within this distance of the next one merges into it. */
  mergeDistanceMm: 1,
  /** Straighten steps: steps under this (3'-0"). */
  stepsUnderMm: 914.4,
  /** Sharpen corners: edges under this. */
  sharpenUnderMm: 300,
  /** Square corners: within this of square, radians (2°). */
  squareWithinRadians: (2 * Math.PI) / 180,
  /** Fewer nodes: within this. */
  fewerNodesWithinMm: 10,
})

/**
 * Sketch curves: a curved segment drawn or handed to straight-edge consumers as straight pieces
 * deviates from the true curve by at most the chord tolerance (model mm), with at most
 * `SKETCH_CURVE_MAX_PIECES` pieces per segment (the cap wins on very large radii). Separate from
 * `NUMERIC_TOLERANCE_MM` and from display rounding.
 */
export const SKETCH_CURVE_CHORD_TOLERANCE_MM = 0.5
export const SKETCH_CURVE_MAX_PIECES = 64
/**
 * Saved-value ranges of a sketch curve: |bulge| at most 1 (a half circle per segment); the
 * half-ellipse ratio (second semi-axis / first semi-axis) within [minRatio, maxRatio].
 */
export const SKETCH_CURVE_LIMITS = Object.freeze({ maxAbsBulge: 1, minRatio: 0.01, maxRatio: 100 })
/**
 * Wall profiles: the least height of an edited profile, its top above its bottom at every station.
 */
export const WALL_PROFILE_POLICY = Object.freeze({ minHeightMm: 50 })

/**
 * Levels (wave 5): default floor structure depth between a level's ceiling and the next level
 * (today's default drywall + joist + sheathing stack), used by the upgrade and Add level; the
 * ceiling height (8 ft) a storey takes where nothing gives one (a reference level turned storey)
 * and the height a reference level's plan range spans with no storey above.
 */
export const LEVEL_DEFAULTS = Object.freeze({ structureDepthMm: 266.75, ceilingHeightMm: 2438.4 })
/**
 * Default plan view range, offsets from the view's level.
 * - `cutOffsetMm`, `viewDepthMarginMm`: the ceiling mode (`preferences.planRangeDefault:
 *   'ceiling'`): the cut above the level (capped at half the storey) and how far under the ceiling
 *   plane of the level below the View depth lies (on the lowest level: under the level plane).
 *   `cutOffsetMm` is also the wall-layer cut fallback (`wall-plan-cuts.ts`), which is not a view
 *   range.
 * - `revit`: Revit's stock ranges by unit family, the default of every other design. Floor plans:
 *   `topOffsetMm`, `cutOffsetMm`, Bottom 0, `viewDepthOffsetMm`, fixed. Ceiling plans: Bottom 0,
 *   `ceilingCutOffsetMm`, Top at the level above. Imperial: 7'-6", 4'-0", −3'-0" and 7'-6".
 */
export const PLAN_RANGE_DEFAULTS = Object.freeze({
  cutOffsetMm: 1200,
  viewDepthMarginMm: 150,
  revit: Object.freeze({
    metric: Object.freeze({
      topOffsetMm: 2300,
      cutOffsetMm: 1200,
      viewDepthOffsetMm: -900,
      ceilingCutOffsetMm: 2300,
    }),
    imperial: Object.freeze({
      topOffsetMm: 2286,
      cutOffsetMm: 1219.2,
      viewDepthOffsetMm: -914.4,
      ceilingCutOffsetMm: 2286,
    }),
  }),
})
/** Plan crop box: minimum size, margin around visible records, half size around an empty level. */
export const PLAN_CROP = Object.freeze({ minSizeMm: 100, marginMm: 500, emptyHalfSizeMm: 5000 })
/**
 * Annotation crop of plans and sections: the offset of each side of a new annotation crop outside
 * the model crop, in paper millimetres (the same on paper at every scale), the largest offset a
 * side takes, and the screen dashes of its frame (dash-dot, apart from the model crop frame's
 * dashes). `defaultOffsetMm`: a plan's default, which is also its offset while its annotation crop
 * is off (Revit's 1″ / 25.4 mm cropped 3D gridline end offset plus ~10 mm bubble diameter).
 * `sectionDefaultOffsetMm`: a section's, which is also its offset while its annotation crop is off;
 * room for a level head with a short name (about 25 mm along the line, `LEVEL_LINE_STYLE`) and a
 * short line past the model crop (decision 5; 35 mm with the larger heads of
 * datum-crop-and-head-sizes.md DC11, 30 mm with datum-head-sizes-by-scale.md HSD8; longer names are
 * fitted inside by DC1).
 */
export const ANNOTATION_CROP = Object.freeze({
  defaultOffsetMm: 35,
  sectionDefaultOffsetMm: 30,
  maxOffsetMm: 1000,
  frameDashPx: [8, 3, 2, 3] as [number, number, number, number],
})
/**
 * Isometric section box: minimum size on every axis, the margin of the default box and the margin
 * of the box Selection Box fits around the selected items.
 */
export const SECTION_BOX = Object.freeze({ minSizeMm: 100, marginMm: 500, selectionMarginMm: 300 })
/**
 * Section Box to Level: the box runs this far below and above the chosen level's elevation, 2′-0″
 * each way. Fixed, no setting.
 */
export const LEVEL_SECTION_BOX_BAND_MM = 609.6
/**
 * Scope boxes: minimum size on every axis (as `PLAN_CROP`), the height of a new box drawn on a
 * level with no level above, and the margin of New Scope Box from Selection and Fit Scope Box to
 * Selection (as `SECTION_BOX`).
 */
export const SCOPE_BOX = Object.freeze({
  minSizeMm: 100,
  defaultHeightMm: 3000,
  selectionMarginMm: 300,
})
/**
 * Graphic overrides: the share a halftoned colour moves toward the view's background (0 =
 * unchanged, 1 = the background). `rangeGhostBlend`: the same share for a ghost of Edit view range,
 * an item the plan's range leaves out, drawn near-white in the session's section and as a faint
 * outline in the plan.
 */
export const GRAPHICS = Object.freeze({ halftoneBlend: 0.5, rangeGhostBlend: 0.85 })
/**
 * Edit view range: the smallest gap a dragged line keeps to its neighbour (VR11; View depth may
 * still meet Bottom), and the step past an item's top or bottom that Include this and Exclude this
 * move a line to (VR18, VR19), in millimetres; and how far the section pane's gridlines reach past
 * the lowest and highest range line, in paper millimetres at the bubbles' screen scale (like an
 * annotation crop's offset, `ANNOTATION_CROP.defaultOffsetMm`, the same on screen at every zoom).
 */
export const VIEW_RANGE_EDIT = Object.freeze({
  lineGapMm: 1,
  includeStepMm: 10,
  gridlineOffsetPaperMm: 5,
})
/** Drawn floors: default slab thickness and the maximum number of layers. */
export const FLOOR_DEFAULTS = Object.freeze({ slabThicknessMm: 101.6, maxLayers: 8 })
/** A locked floor or joist-system edge lies within this distance of its wall's line. */
export const EDGE_LOCK_TOLERANCE_MM = 1e-3
/**
 * Technical 3D edges of curved floor outlines (sketch curves): where a curve meets its neighbour
 * with tangents within this angle (degrees) the side is smooth and draws no vertical edge, as
 * between the flattened pieces of a curve. Joins with a larger turn keep their edge. The same as
 * three.js's `EdgesGeometry` default threshold (`src/scene/smooth-outline.ts`).
 */
export const OUTLINE_SMOOTH_JOIN_DEG = 1
/** Split (SP): a second pick within this distance of the first splits there (as Enter). */
export const SPLIT_SAME_POINT_MM = 1
/**
 * Gridlines: a new gridline spans from this far below the base level to this far above the highest
 * level's ceiling plane (2 ft, as a new section's crop margin).
 */
export const GRIDLINE_DEFAULTS = Object.freeze({ extentMarginMm: 609.6 })
/**
 * Datum heads (gridline bubbles, level heads, section heads), datum-head-sizes-by-scale.md HSD1,
 * HSD5, HSD6, HSD10: drawn at exactly their paper size × the view's scale × their type's size
 * factor, on screen at every zoom as on paper. `minPickPx`: a live head is picked within at least
 * this many CSS pixels around its anchor, however small it is drawn (HSD6), the only part of a head
 * that depends on zoom.
 */
export const DATUM_HEAD_SIZING = Object.freeze({
  minPickPx: 12,
})
/**
 * Gridline bubble paper diameter and its name's text height preset: 10 mm with `large` text
 * (3.5 mm metric, 1/8" imperial), datum-head-sizes-by-scale.md HSD8 (a bit smaller than the 12 mm
 * of datum-crop-and-head-sizes.md DC10). A gridline type's Head size scales it (HSD3).
 */
export const GRIDLINE_STYLE = Object.freeze({
  bubbleDiameterPaperMm: 10,
  textPreset: 'large' as const,
})
/**
 * Section heads: a head is as large as a gridline bubble, on paper and on screen, with a label as
 * large as the bubble's name, so both read as one family in a plan (DC10, HSD8: 10 mm). The
 * built-in bubbles are drawn at `bubbleDiameterPaperMm`, their label at `labelPaperMm` (the
 * symbols' fixed heading height, 3.5 mm).
 */
export const SECTION_HEAD_STYLE = Object.freeze({
  bubbleDiameterPaperMm: GRIDLINE_STYLE.bubbleDiameterPaperMm,
  labelPaperMm: 3.5,
})
/**
 * Gridline rules: the shortest model line; how far from a moved gridline's line an item still
 * follows it (Moves with grids); how far from a section's view direction a gridline may turn and
 * still show in that section; the shortest line a view draws (model ends plus the view's 2D ends).
 */
export const GRIDLINE_POLICY = Object.freeze({
  minLengthMm: 50,
  followToleranceMm: 1,
  sectionAngleToleranceRad: 1e-3,
  minViewLengthMm: 50,
})
/**
 * Section length grips: how far a wall or beam may turn from the section plane and still get its
 * end grips there; the same angle a gridline may turn and still show in a section.
 */
export const SECTION_LINE_GRIPS = Object.freeze({
  parallelToleranceRad: GRIDLINE_POLICY.sectionAngleToleranceRad,
})
/**
 * Level lines: the automatic 3D extent of a level is the plan bounds of the model grown by
 * `extentMarginMm` on each side (2 ft, as a new gridline's margin); an empty design uses a square
 * of `emptyExtentMm` around the origin.
 */
export const LEVEL_LINE_DEFAULTS = Object.freeze({ extentMarginMm: 609.6, emptyExtentMm: 6000 })
/**
 * Level line rules: the shortest side of a saved extent, and the shortest line a view draws (model
 * ends plus the view's 2D ends).
 */
export const LEVEL_LINE_POLICY = Object.freeze({ minLengthMm: 50, minViewLengthMm: 50 })
/**
 * Level head (the target with the level's name above the line and its elevation below it): sizes on
 * paper at the view's scale, as a gridline bubble's. `headPaperMm` is the head's height across the
 * line; along the line it is the target, the gap and at least the text width: a longer name or
 * elevation is never drawn smaller, the head grows along the line instead. HSD8: `large` text (3.5
 * mm metric, 1/8" imperial) with the rest scaled by 1.2 from the original 2.5 mm text's sizes (a
 * 4.8 mm target), about 25 mm along the line.
 */
export const LEVEL_LINE_STYLE = Object.freeze({
  headPaperMm: 9.6,
  targetDiameterPaperMm: 4.8,
  textGapPaperMm: 1.2,
  textWidthPaperMm: 19.2,
  /** Clear distance between the line's axis and the name above and the elevation below it. */
  textOffsetPaperMm: 0.72,
  textPreset: 'large' as const,
})
/**
 * Gridlines and levels in the Isometric view: the opacity of the fill of a hovered or selected
 * datum's 3D extent, in the hover or selection colour.
 */
export const ISO_DATUM_STYLE = Object.freeze({
  planeOpacity: 0.12,
  defaultMarginMm: 500,
  strokeDepthBiasMm: 0.5,
})
/**
 * Level heads of the Isometric view that would overlap on screen: heads are kept by rank and
 * spacing and the rest hidden (`thinLevelHeads`). `gapPaperMm`: the clear space kept between two
 * shown heads, paper mm at the head's drawn size (screen or view scale). Past a density (more than
 * `compactHiddenShare` of the heads hidden, with at least `compactMinLevels` heads) the heads are
 * tried with the name only, without the elevation, and drawn so when that shows more of them.
 */
export const ISO_LEVEL_HEAD_THINNING = Object.freeze({
  gapPaperMm: 1,
  compactHiddenShare: 0.25,
  compactMinLevels: 6,
})
/**
 * Move, Copy and Array of levels alone in the Isometric view: below `verticalEdgeOnShare`, the
 * horizontal share of the camera's back direction (about 3° from looking straight down or up), the
 * vertical picking plane counts as seen edge-on and the tools show "Turn the view to pick a point
 * here".
 */
export const ISO_DATUM_EDITING = Object.freeze({ verticalEdgeOnShare: 0.05 })
/**
 * Move and item drags from a side view of the Isometric view: below `edgeOnShare`, the vertical
 * share of the camera's view direction (about 3° from looking level), the horizontal work plane
 * counts as seen edge-on and they pick on a vertical plane facing the camera instead
 * (`sideViewPlane`): plan X and Y across the screen, the vertical part dropped.
 */
export const SIDE_VIEW_PICKING = Object.freeze({ edgeOnShare: 0.05 })
/**
 * The insertion option "Constrain to gridlines" of a new item, by kind, before the user sets it: on
 * for walls, beams and columns; off for objects, lifts and 3D objects. On: the new item gets a
 * relation to every gridline it is placed on.
 */
export const GRIDLINE_CONSTRAINT_DEFAULTS = Object.freeze({
  wall: true,
  beam: true,
  column: true,
  object: false,
  lift: false,
  generic: false,
})

/**
 * Paper-unit annotation sizing: drawn size = paper size × view scale, never below a legible minimum
 * on screen; pens stay constant on screen. Values from the plan's "Standard values"; `SIZ-S` owns
 * them (functions in `src/scene/annotation-sizing.ts`).
 */
export const ANNOTATION_SIZING = Object.freeze({
  /** Pattern lines closer than this on screen draw as a flat tint. */
  minPatternPx: 3,
  /** Opacity of the tint that replaces a pattern below `minPatternPx`. */
  patternTintOpacity: 0.25,
  /**
   * Text height presets in paper mm by display units; imperial ones are exact inch fractions
   * (1/16″, 3/32″, 1/8″, 3/16″, 1/4″), so standard text at 1/4″ = 1′-0″ is 114.3 mm in the model.
   */
  textHeightsMm: TEXT_HEIGHT_PRESETS_MM,
  /** Pen widths in paper mm, thinnest first, with their inspector names (alias of `PEN_TABLE`). */
  pens: PEN_TABLE,
  defaultPenMm: PEN_MM[PEN_ROLES.default],
  /**
   * Dimension proportions as fractions of the text height: tick length, text gap, extension-line
   * overrun past the dimension line and the gap between a witness and its extension line. `arrow`
   * is the length of a radius or diameter leader's arrowhead (`arrowHalfAngleRad` its half opening).
   */
  dimension: Object.freeze({
    tick: 0.8,
    gap: 0.4,
    extensionOverrun: 0.6,
    referenceGap: 0.4,
    arrow: 1,
    arrowHalfAngleRad: Math.PI / 12,
  }),
})

/**
 * Sketch dimensions drawn inside an edit session. In Plan, Ceiling and Sections their text is paper
 * size like the DI annotation (`ANNOTATION_SIZING`); the values here are what differs from it.
 */
export const SKETCH_DIMENSION = Object.freeze({
  /**
   * Text height in CSS pixels in the Isometric view, where a dimension keeps its size on screen
   * like the measurement badges. The text lies in the sketch plane, so a tilted plane shows it
   * shorter; two pixels above the badges' 10 px keep it legible there.
   */
  screenTextPx: 12,
  /** Pen widths in CSS pixels: a dimension, and the selected or hovered one. */
  linePx: 1,
  activeLinePx: 2,
  /** Pen of the reference the dimension tool would pick or has picked (the pick tool's candidate). */
  referenceLinePx: 3,
  /** Opacity of the dimension being placed by the tool. */
  pendingOpacity: 0.6,
  /** Side of the anchor square as a fraction of the text height. */
  anchorGlyph: 0.5,
  /** Largest step of a drawn arc in radians (5°). */
  arcStepRad: Math.PI / 36,
  /** Pick tolerances in canvas pixels: the dimension line or arc, and slack around the text box. */
  lineHitPx: 8,
  labelSlackPx: 4,
  /**
   * Dimensions hide while the sketch plane is seen nearly edge-on: below this |normal · view
   * direction| (sin 10°). Point picking refuses only the exactly parallel ray (`planeSeenEdgeOn`);
   * text in the plane stops being readable well before that.
   */
  minFacing: 0.17,
})

/** Sheets and off-screen viewport rendering; `REN-S` and `SHT-S` own the values. */
export const SHEET_RENDER = Object.freeze({
  /** Screen zoom buckets a viewport texture is rendered and cached at (device px per paper mm). */
  zoomBuckets: Object.freeze([1, 2, 4, 8, 16] as const),
  /**
   * How long the zoom rests in a new bucket before viewport textures render at it (ms): zooming
   * through several buckets renders once at the end; the shown texture is scaled meanwhile.
   */
  zoomSettleMs: 150,
  /**
   * Time spent rendering one viewport texture's tiles per frame (ms; at least one tile a frame):
   * a 4096 px texture is up to 16 tiles, which in one frame stalled zooming.
   */
  tileBudgetMs: 8,
  /** Largest viewport texture side (device px); a larger bucket size is scaled down to fit. */
  maxTexturePx: 4096,
  /** Margin around the model extent of a view without a crop, in model mm. */
  uncroppedMarginMm: 500,
  /** Room around the annotations of an uncropped plan (pens, glyph overhang), in paper mm. */
  uncroppedAnnotationMarginPaperMm: 2,
  /**
   * Tile side of a viewport texture render (the half-float MSAA scratch target is one tile, so
   * this bounds its GPU memory: 1024² × 8 B × 4 samples = 32 MB plus resolve and depth).
   */
  tilePx: 1024,
  /** MSAA samples of off-screen renders (lowered to the device's maximum). */
  msaaSamples: 4,
  /**
   * Frames a view waits once its assets are ready before its texture is rendered or its pixels
   * are read: layers that mount late update their camera-facing parts in their own frame callback
   * first.
   */
  settleFrames: 2,
})

/** Views whose scene content stays mounted while another view is shown (`scene/kept-views.tsx`). */
export const KEPT_VIEWS = Object.freeze({
  /** Hidden views kept beside the one on screen; the one unused longest is dropped first. */
  hidden: 4,
})

/** PDF export; `PDF-S` and `REN-S` own the values. */
export const PDF_EXPORT = Object.freeze({
  /** Raster viewport resolution. */
  dpi: 300,
  /**
   * Largest tile side of an off-screen read (also capped by the device's texture size; matches
   * `SHEET_RENDER.tilePx` so the half-float MSAA scratch target stays bounded in VRAM).
   */
  tilePx: 1024,
  /**
   * Pixels of one viewport above which the dpi is lowered (RGBA: 256 MB in memory). A whole ANSI D
   * sheet at 300 dpi (67 MP) prints at 292 dpi; a viewport inside its title block at 300.
   */
  maxPixels: 64_000_000,
  /** JPEG quality of shaded and isometric viewports (0–1). */
  jpegQuality: 0.85,
  /** PDF producer metadata. */
  producer: 'Auxx Lift Builder',
  /**
   * Plan, section and detail viewports print as vectors; off, every viewport prints as a raster
   * image again (the fallback of the first version).
   */
  vectorViewports: true,
})

/**
 * Typed lengths: the unit of a bare number in an imperial design. `'ft'` reads `5` as 5 ft and `5
 * 3/4` as 5 ft 0 3/4 in, as Revit does; `'in'` reads them as 5 in and 5 3/4 in. Every imperial
 * length field follows it.
 */
export const LENGTH_INPUT = Object.freeze({
  imperialBareUnit: 'ft' as 'ft' | 'in',
})

/**
 * Annotation text (TX): line spacing as a multiple of the text height, the paper margin of the
 * `paper` background around the text box, the paper margin between the text box and a frame
 * (`TextStyle.frame`; the pen is `ANNOTATION_SIZING.defaultPenMm`), and the character troika draws
 * in place of one the bundled Inter subset lacks (no fallback font is fetched).
 *
 * Rich text: superscript and subscript draw at `scriptScale` of their run's size, their baseline
 * raised `superscriptRiseEm` or lowered `subscriptDropEm` of the run's size. A list item's text
 * starts `listIndentEm` per level (level 0 included) of the whole-text size in from the left; its
 * marker ends `listMarkerGapEm` of its own size before the text. Bullets are drawn shapes, not
 * glyphs (◦ and ▪ are in no bundled face): a disc, a circle and a square by level, `bulletSizeEm`
 * across, centred `bulletCenterEm` above the baseline, the circle's pen `bulletPenEm` (all of the
 * marker's size).
 */
export const ANNOTATION_TEXT = Object.freeze({
  lineSpacing: 1.25,
  backgroundMarginMm: 0.5,
  frameMarginMm: 1,
  missingGlyph: '?',
  scriptScale: 0.65,
  superscriptRiseEm: 0.35,
  subscriptDropEm: 0.15,
  listIndentEm: 1.5,
  listMarkerGapEm: 0.5,
  bulletSizeEm: 0.32,
  bulletCenterEm: 0.27,
  bulletPenEm: 0.06,
  /**
   * Rich text tab stops, in spaces of the whole-text font (as CSS `tab-size` on the editing
   * surface): a tab advances to the next stop from the line's start, and to the one after when
   * less than half a space would remain.
   */
  tabSizeSpaces: 4,
})

/**
 * Leaders of text notes and elevation annotations, in paper millimetres. They scale and clamp with
 * the annotation's text, as one unit; the pen keeps its width on screen like every pen.
 */
export const ANNOTATION_LEADER = Object.freeze({
  /** Clear space between the text box and the leader's start. */
  textGapMm: 1,
  /** Length of the shoulder, along the text's baseline direction. */
  shoulderMm: 3,
  /**
   * The size a leader's arrowhead draws at when its arrowhead type saves none (`resolveArrowhead`),
   * per shape: the arrow's length along the leader, the dot's and the target's diameter, the tick's
   * length. These are the sizes every leader drew before arrowhead types, so the starters change no
   * drawing.
   */
  arrowheadMm: Object.freeze({ arrow: 2.5, dot: 1, target: 2.5, tick: 2.5 }),
  /** An arrow's width across as a fraction of its length (1 mm on the 2.5 mm arrow). */
  arrowWidthRatio: 0.4,
  penMm: PEN_MM[PEN_ROLES.leader],
})

/**
 * Stacked fractions of dimension labels, as multiples of the label's text height unless noted: the
 * size of the fraction's digits (AutoCAD `DIMTFAC`), the height of Inter's digits (its cap height,
 * not in the metrics table), the gap between the whole number and the fraction, the horizontal
 * bar's thickness, its clearance to the digits above and below, its overhang past the wider of the
 * two, and how far the diagonal's digits tuck under the slash. `NEW_DESIGN_DIMENSION_LABELS` is
 * what a design started from the new-design form shows (AutoCAD's defaults); a design saved before
 * schema 31 keeps inline fractions and unit words.
 */
export const NEW_DESIGN_DIMENSION_LABELS = Object.freeze({
  fractionFormat: 'horizontal',
  imperialNotation: 'marks',
} as const)

export const FRACTION_LABEL = Object.freeze({
  scale: 0.65,
  digitHeight: 0.727,
  gap: 0.12,
  ruleThickness: 0.06,
  ruleClearance: 0.07,
  ruleOverhang: 0.05,
  diagonalTuck: 0.04,
})
/**
 * Slopes of floors and roofs: the slope a newly slope-defining edge takes in a session (roofs 6/12,
 * floors 2 %), and the angle within which two edges count as parallel for the Gable preset. Gambrel
 * and Mansard: the slope below their break (24/12, for edges flatter than 45°), and the step their
 * first break height is rounded down to (6″, 100 mm).
 */
export const SLOPE_DEFAULTS = Object.freeze({
  roofRadians: Math.atan2(6, 12),
  floorRadians: Math.atan(0.02),
  parallelToleranceRadians: (1 * Math.PI) / 180,
  belowBreakRadians: Math.atan2(24, 12),
  steepEnoughRadians: Math.PI / 4,
  breakStepMm: Object.freeze({ imperial: 152.4, metric: 100 }),
})

/**
 * Shape mode of a floor (`ES`). The minimum fall of the "Flatter than minimum fall" overlay is the
 * project's active fall preset (`designMinimumFall` in `model/drainage.ts`).
 */
export const FLOOR_SHAPE_MODE = Object.freeze({
  /** Opacity of a face's tint by the direction it falls. */
  faceTintOpacity: 0.22,
  /** Opacity of the mark on a face flatter than the minimum fall. */
  flatFaceOpacity: 0.4,
  /** Colour of the mark on a face flatter than the minimum fall. */
  flatFaceColor: '#e11d48',
  /** Width of a slope line in Shape mode, CSS pixels; fold lines are hairlines, dashed. */
  slopeLineWidthPx: 2,
  /** Hit width around a slope line for a pick, CSS pixels. */
  lineHitWidthPx: 10,
})

/**
 * Pipe tool drawing. Screen distances in CSS pixels, independent of the geometry tolerances.
 */
export const PIPE_DRAWING = Object.freeze({
  /** PDU7: PgUp / PgDn step of the Offset, imperial designs (1″) and metric ones (25 mm). */
  offsetStepImperialMm: 25.4,
  offsetStepMetricMm: 25,
  /**
   * PDU14: a join target (a connector, an open end) counts as on an allowed ray when its direction
   * from the node is within this angle of one; farther, it is refused unless Alt is held.
   */
  joinToleranceDegrees: 2,
  /** PDU15: the fan shows while the pointer is within this distance of the ray it snapped to. */
  fanRevealPx: 36,
  /** PDU15: length of each ray of the fan on screen. */
  fanLengthPx: 64,
  /** PDU15: height of a fan label on screen. */
  fanLabelPx: 13,
})
