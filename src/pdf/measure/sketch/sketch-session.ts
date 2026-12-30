/**
 * The builder's sketch session on a PDF page (completes M8 of PDF-3): the record-free sketch
 * machine (`src/editor/sketch/core`) with no layer drives an area's, perimeter's or polylength's
 * chains in page mm, so Edit sketch gets what the builder's sessions have: Line, Rectangle (at any
 * time), Circle, Arc, Ellipse (saved as chords) and Pick lines; the session modify tools (Move,
 * Copy, Array, Rotate, Scale, Mirror with a picked or a drawn axis, Align, Trim/Extend, Split,
 * Offset); sketch dimensions of every kind (`DI`; a typed value drives the geometry once, in the
 * page's calibrated units; a digit opens the selected one's badge); Draw offset in the bar, Space
 * flipping its side (else a quarter turn of the selection); grips that join chains end to end; undo
 * and redo inside the session; snap tracking through the host's acquired points. Pick lines takes
 * the PDF's linework and the markups' edges, as before.
 *
 * What stays the PDF's own: Finish validates with the PDF's rules (`./chains.ts`: closed simple
 * loops as a filled region, nested by depth (A5), one line for a polylength) and its refusal messages, and the
 * result is one geometry: the caller commits it (`./edit-sketch-tool.ts` as one geometry edit,
 * the chain measure tools' runs as a new markup). Sketch dimensions are session-only.
 *
 * Pure: nothing here touches the document.
 */
import { pageToStack } from '../../view/page-layout'
import {
  coreSessionApply,
  coreSessionRedo,
  coreSessionUndo,
  PLAIN_SKETCH_LAYER,
  type SketchCoreSession,
} from '../../../editor/sketch/core/session'
import {
  dimensionToolState,
  machineCanFlipDrawOffset,
  machineDrawOffset,
  machineFlipDrawOffset,
  machineRegionHeld,
  machineRegionMode,
  machineRegionModeOffered,
  machineShapeMode,
  machineSelectDimension,
  machineSelectedDimensionIds,
  machineSelecting,
  machinePreview,
  machineShownPreview,
  machineToolBusy,
  modifyToolState,
  PLAIN_SKETCH_MACHINE,
  type SketchCoreMachine,
  type SketchMachineContext,
  type SketchMachineToolEvent,
} from '../../../editor/sketch/core/machine'
import {
  SKETCH_REGION_MODE_LABELS,
  SKETCH_REGION_MODE_TOOLTIPS,
  SKETCH_REGION_MODES,
  type SketchRegionMode,
} from '../../../editor/sketch/core/shape-mode'
import { SKETCH_DIMENSION_TOOL, sketchDimensionPrompt } from '../../../editor/sketch/dimension-tool'
import { sketchBarKeyLabel } from '../../../editor/sketch/bar-keys'
import {
  drawOffsetOutput,
  drawOffsetPreview,
  drawOffsetUnavailableReason,
} from '../../../editor/sketch/draw-offset'
import {
  type SketchGripHit,
  type SketchSelectionModifier,
  sketchItemsInRect,
} from '../../../editor/sketch/grip-edit'
import { sketchGripMoveView } from '../../../editor/sketch/grip-move'
import { previewPolyline } from '../../../editor/sketch/curve-tool-common'
import {
  type SketchHover,
  sketchHoverOf,
  sketchHoversSegment,
  sketchHoversVertex,
  sketchMarkColor,
  sketchMarkState,
} from '../../../editor/sketch/hover-look'
import {
  sketchMeasurements,
  typedWithMeasurement,
  typedWithoutMeasurement,
} from '../../../editor/sketch/measurements'
import { affectedVertices, transformAffected } from '../../../editor/sketch/modify-tools/selection'
import { translation } from '../../../editor/actions/transform'
import {
  isSketchModifyTool,
  modifyOverlay,
  modifyPickSegment,
  SKETCH_MODIFY_LABELS,
  sketchModifyPrompt,
  type SketchModifyState,
  type SketchModifyToolKind,
} from '../../../editor/sketch/modify-tools'
import type { OffsetOptions } from '../../../editor/actions/tools/offset-options'
import {
  REPEAT_TOOLTIP,
  TRIM_MULTI_TOOLTIP,
  TRIM_SINGLE_TOOLTIP,
} from '../../../shell/ui/editor-action-status'
import type { StatusButton } from '../../../shell/ui/tool-status-bar'
import { activePickCandidate } from '../../../editor/sketch/pick-tool'
import { CLOSE_MINIMUM_MESSAGE } from '../../../editor/sketch/chain-tool'
import type { SketchPlane } from '../../../editor/sketch/plane-types'
import { SKETCH_TOOL_LABELS, type SketchToolKind } from '../../../editor/sketch/policy'
import type { SketchPointInference } from '../../../editor/sketch/sketch-inference'
import type { SketchToolOutput } from '../../../editor/sketch/tool-types'
import { sketchCurvePreview, sketchCurvePrompt } from '../../../editor/sketch/tools'
import {
  chainSegments,
  type CurveSegment,
  deleteSegment,
  deleteVertex,
  insertVertex,
  type SketchChain,
  SketchEditError,
} from '../../../geometry/sketch'
import { signedArea2 } from '../../model/polygon'
import {
  MAKE_ARC_BULGE,
  NODE_LINE_MINIMUM_MESSAGE,
  NODE_LOOP_MINIMUM_MESSAGE,
} from '../../edit/nodes'
import {
  isSketchArcLengthMeasure,
  isSketchRadiusMeasure,
  isSketchSpanMeasure,
  measureSketchDimension,
} from '../../../geometry/sketch/dimensions'
import type { Point2 } from '../../../geometry/vec2'
import {
  DIMENSION_TOOL_KIND_LABELS,
  DIMENSION_TOOL_KINDS,
  isDimensionToolKind,
} from '../../../editor/dimension-tool-kinds'
import { arrayRow } from '../../../editor/actions/tools/array-row'
import type { CopyOptions } from '../../../editor/actions/tools/copy-options'
import {
  isMirrorAxis,
  mirrorAxisField,
  mirrorCopyField,
} from '../../../editor/actions/tools/mirror-row'
import { copyRow } from '../../../ui/copy-array-status'
import type { SketchDimension } from '../../../model/sketch'
import { sketchDimensionLine } from '../../../editor/sketch/dimensions'
import type { PdfDisplayUnits } from '../../app/format'
import type { PdfDocument } from '../../model/document'
import type { PdfMarkup, PdfMarkupGeometry, PdfMarkupStyle } from '../../model/markup'
import {
  cancelButton,
  doneButton,
  dropButton,
  greenButton,
  markupFromDraft,
  OFF_PAGES_MESSAGE,
  type PdfEndButton,
  type PdfPagePointer,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolPointer,
  type PdfToolFill,
  type PdfToolMarker,
  type PdfSketchModifyMarks,
  type PdfToolMeasurement,
  type PdfToolPreview,
  type PdfToolStatusField,
  pagePointer,
  PDF_FINISH_FIELD,
  PDF_SPACE_FIELD,
  PDF_TAB_FIELD,
} from '../../tools/common'
import { snapRoleOfKind } from '../../snap/relevance'
import { inferenceMarks } from '../../tools/shapes/sketch-bridge'
import { beginMeasureSetup, measureDraft } from '../../tools/measure/chain/measure-tool-common'
import { edgeAt } from '../../markups/geometry/edge-hits'
import { hasTaggableEdges, type PdfEdgeTagMarkup } from '../../model/edge-tags'
import {
  type PdfLengthScale,
  pdfLengthBarFormat,
  pdfLengthScale,
  pdfLengthScaleAt,
} from '../length-scale'
import type { PdfEdgeTags } from '../../model/edge-tags'
import type { PdfSketchOffsetDistance } from './offset-memory'
import { edgeHoverTitle } from '../../inspector/edge-fields'
import { edgeTagsStatusField, withEdgeTagChip } from '../../tools/edge-tags/edge-tag-field'
import { setStickyEdgeTags } from '../../tools/measure/chain/measure-tool-common'
import { SIDE_SLOPE_FIELD_ID } from '../../../project-records/fixed-fields'
import { rememberedToolMode } from '../../tools/tool-mode-memory'
import {
  checkPdfSketch,
  isPdfSketchShapeKind,
  isSketchLoopKind,
  PDF_SKETCH_TOOLS,
  type PdfSketchKind,
  type PdfSketchCheck,
  type PdfSketchSegmentRef,
  pdfSketchPolicy,
  pdfSketchSegmentEnds,
  pdfSketchSegmentOnHole,
  pdfSketchSegmentTags,
  type PdfSketchSides,
  withDrawnSegmentTags,
  withSketchSegmentFields,
  withSketchSegmentTags,
} from './chains'
import {
  foldPickOf,
  newFoldTool,
  type PdfSketchFold,
  type PdfSketchFoldTool,
  type PdfSketchSurface,
  SKETCH_FOLD_MODE,
  sketchFoldLines,
  withSketchFold,
  withSketchPointValues,
} from './fold-tool'
import {
  ARROW_PROMPTS,
  newArrowTool,
  type PdfSketchArrowEdit,
  type PdfSketchArrowInput,
  type PdfSketchArrowTool,
  readSketchArrowInput,
  SKETCH_ARROW_FIELD,
  SKETCH_ARROW_MODE,
  SKETCH_ARROW_VALUES,
  sketchArrowAt,
  SKETCH_TOOL_CLICK_SLOP_PX,
  sketchArrowNote,
  sketchArrowStrokes,
  withSketchArrow,
} from './arrow-tool'
import type { PdfMeasureAreaGeometry, PdfVaryingArrow } from '../../model/measurement'
import { inferSketchPoint } from '../../../editor/sketch/sketch-inference'
import { carriedSnapSettings } from '../../../editor/snap/settings'
import { PDF_SKETCH_MODIFY_ICON_IDS } from './modify-icons'
import {
  isSketchMoveInput,
  pdfSketchFollowCanceled,
  pdfSketchFollowing,
  SKETCH_FOLLOW_PROMPT,
  sketchMoveEventOf,
  sketchMoveGripMarks,
  sketchMoveHud,
} from './sketch-grip-move'
import {
  angularRadius,
  dimensionPathOf,
  pdfSketchDimensionAt,
  pdfSketchHitAt,
  SKETCH_HIT_PX,
  sketchPointer,
} from './sketch-pointer'
import {
  parsePdfSketchSimplifyValue,
  SKETCH_SIMPLIFY_FIELD,
  simplifyPdfSketch,
} from './sketch-simplify'
import {
  isPdfSketchPointsCommand,
  PDF_SKETCH_POINTS_LABELS,
  type PdfSketchPointsCommand,
  pdfSketchPointsPreview,
  pdfSketchPointsReasons,
  pdfSketchPointsStep,
  SKETCH_POINTS_FIELD,
  SKETCH_POINTS_HOVER_FIELD,
} from './sketch-points'
import {
  dragThresholdPx,
  INTERACTION_DEFAULTS,
  PDF_SKETCH_LOOK,
  snapRadius,
} from '../../../config/editor-policy'
import {
  isPdfSketchFixHover,
  PDF_SKETCH_FIX_TEXTS,
  type PdfSketchFixHover,
  type PdfSketchRefusal,
  pdfSketchAutoClose,
  pdfSketchFixPreview,
  pdfSketchFixStep,
  pdfSketchIssueFields,
  pdfSketchIssueFocus,
  pdfSketchIssueStep,
  pdfSketchRefusalFor,
  pdfSketchRefusalOf,
  pdfSketchTakesIssueTab,
  plainPoint,
  SKETCH_CLEAN_UP_VALUE,
  SKETCH_FIX_FIELD,
  SKETCH_FIX_HOVER_FIELD,
  SKETCH_ISSUE_FIELD,
} from './sketch-issues'
import { isMeasurementMarkup, measurementScale } from '../scale'
import { changedArrow } from '../varying-arrow'
import { fieldMayVaryOn } from '../varying-read'
import { VARYING_TEXTS } from '../../commands/varying-fields'

/** The bar's Draw field (`modify`: no tool, grips and selection). */
export const SKETCH_MODE_FIELD = 'sketch.mode'
/**
 * The arrow-key nudge: typed input whose value is `pdfSketchNudgeValue` (the page-mm delta and the
 * run's undo tag), from the app's arrow keys.
 */
export const SKETCH_NUDGE_FIELD = 'sketch.nudge'
/** The bar's Modify field (the session modify tools). */
export const SKETCH_MODIFY_FIELD = 'sketch.modify'
/**
 * The bar's Mode: Separate, Add or Subtract, what a closed shape does to the outlines, held for the
 * session; shown in sessions of closed outlines only.
 */
export const SKETCH_REGION_MODE_FIELD = 'sketch.regionMode'
/**
 * ⌘Z, ⇧⌘Z and Delete while the session runs (`undo`, `redo`, `delete`); `finish`: the session's
 * Finish (as `PDF_FINISH_FIELD`).
 */
export const SKETCH_COMMAND_FIELD = 'sketch.command'
/** Draw offset: the switch and the distance (real mm on a calibrated page, else paper mm). */
export const SKETCH_OFFSET_FIELD = 'sketch.drawOffset'
export const SKETCH_OFFSET_DISTANCE_FIELD = 'sketch.drawOffsetDistance'
/** The accessible name of Draw offset's Distance; the Offset tool's is `Offset distance`. */
const DRAW_OFFSET_DISTANCE_NAME = 'Draw offset distance'
/** Offset (the modify tool): Graphical or Numerical, its distance and Copy. */
export const SKETCH_OFFSET_TOOL_MODE_FIELD = 'sketch.offsetMode'
export const SKETCH_OFFSET_TOOL_DISTANCE_FIELD = 'sketch.offsetDistance'
/** Offset's Copy switch (off: the picked chain moves). */
export const SKETCH_OFFSET_TOOL_COPY_FIELD = 'sketch.offsetCopy'
/** Mirror's Copy switch and axis mode (Pick axis or Draw axis, the builder's). */
export const SKETCH_MIRROR_COPY_FIELD = 'sketch.mirrorCopy'
export const SKETCH_MIRROR_AXIS_FIELD = 'sketch.mirrorAxis'
/** Copy's From (Last copy or Original) and Multiple (the builder's `copyRow`). */
export const SKETCH_COPY_FROM_FIELD = 'sketch.copyFrom'
export const SKETCH_COPY_MULTIPLE_FIELD = 'sketch.copyMultiple'
/** Align's and Trim/Extend's Repeat switch, Trim/Extend's Single and Multi (the builder's). */
export const SKETCH_REPEAT_FIELD = 'sketch.repeat'
export const SKETCH_TRIM_SINGLE_FIELD = 'sketch.trimSingle'
export const SKETCH_TRIM_MULTI_FIELD = 'sketch.trimMulti'
/**
 * The Edge tags chip: with segments selected, their tags (one session step per change); with none,
 * the tags every segment drawn in the session takes (sticky, shared with the Linear, Area and
 * Perimeter tools' chip). Emitted as `edgeTagChipValue`.
 */
export const SKETCH_EDGE_TAGS_FIELD = 'sketch.edgeTags'
/** The Inspector's Side slope row of the selected edges. */
export const SKETCH_EDGE_SIDE_SLOPE_FIELD = 'sketch.edgeSideSlope'
/** The Inspector's depth rows of the selected edges: `PdfSketchEdgePoints`, by `sketchEdgesInput`. */
export const SKETCH_EDGE_POINTS_FIELD = 'sketch.edgePoints'
/** The Inspector's turning of a field to Varies: the field's id. */
export const SKETCH_EDGE_VARIES_FIELD = 'sketch.edgeVaries'
export const SKETCH_HOLE_SIDE_SLOPE_MESSAGE =
  'A hole’s edges stay vertical: they take no Side slope.'
/** Array's Count and Spacing or Fit (`spacing`, `fit`). */
export const SKETCH_ARRAY_COUNT_FIELD = 'sketch.arrayCount'
export const SKETCH_ARRAY_MODE_FIELD = 'sketch.arrayMode'
/** The dimension tool's Kind (Linear, Angular, Radius, Diameter, Arc length). */
export const SKETCH_DIMENSION_KIND_FIELD = 'sketch.dimensionKind'
/** The selected sketch dimension's badge (a length; the digit hand-off opens `:length`). */
export const SKETCH_DIMENSION_VALUE_FIELD = 'sketch-dimension:length'
/** The selected angular dimension's badge (degrees; `:typed` lets digits open it). */
export const SKETCH_DIMENSION_ANGLE_FIELD = 'sketch-dimension-angle:typed'

/** The Draw field's values: Modify, the drawing tools and the dimension tool. */
export type PdfSketchMode = 'modify' | SketchToolKind | typeof SKETCH_DIMENSION_TOOL
export const PDF_SKETCH_MODIFY_TOOLS = [
  'move',
  'copy',
  'array',
  'rotate',
  'scale',
  'mirror',
  'mirror-draw',
  'align',
  'trim',
  'split',
  'offset',
] as const satisfies readonly SketchModifyToolKind[]

/** Whether a markup modify tool id is one the session has (the chords route there). */
export const isPdfSketchModifyTool = (
  tool: string,
): tool is (typeof PDF_SKETCH_MODIFY_TOOLS)[number] =>
  (PDF_SKETCH_MODIFY_TOOLS as readonly string[]).includes(tool)

/** Said when a session is left with a sketch Finish refuses (another tool, another tab). */
export const SKETCH_NOT_KEPT_MESSAGE = 'The sketch was not kept:'

export interface PdfSketchState {
  kind: PdfSketchKind
  /** The markup being edited; null: a new measurement (the chain measure tools' runs). */
  markupId: string | null
  /** The page; null until the first point of a new measurement. */
  pageId: string | null
  /** The markup's geometry at the start (null for a new measurement). */
  original: PdfMarkupGeometry | null
  /** The style the working chains are drawn in. */
  style: PdfMarkupStyle | null
  /**
   * An edited measurement's values per segment as the session began: a Linear's segment
   * justifications and the edge tags of a Linear's, area's or perimeter's edges, which Finish and
   * the preview put back on the geometry; absent for other kinds, an area without tags and a new
   * measurement.
   */
  sides?: PdfSketchSides | null
  machine: SketchCoreMachine
  hover: PdfPagePointer | null
  error: string
  /**
   * The modify tools' options kept for the session: Offset's mode, distance and Copy, the Repeat
   * switch of Align and Trim/Extend, Trim/Extend's Single and Multi. Applied when the tool starts
   * again; Offset's distance comes from `rememberedOffset`.
   */
  options?: PdfSketchToolOptions
  /**
   * Offset's last distance (SOF6): given by the host from the app's store before a step and left
   * for it after a placement or a bar edit (`withSketchOffsetMemory`). Each new value is a new
   * object.
   */
  rememberedOffset?: PdfSketchOffsetDistance | null
  /**
   * A window or crossing selection being dragged from empty space in Modify or in a modify tool's
   * selection step (page mm; right to left on screen is crossing), as the builder's session marquee.
   */
  marquee?: { from: Point2; to: Point2 } | null
  /**
   * The arrow-key nudge run the last press belonged to: its tag and the chains it left. A press of
   * the same run while the chains are still those joins its session undo step.
   */
  nudgeRun?: { tag: string; chains: readonly SketchChain[] } | null
  /**
   * Whether the session edits edge tags: Edit sketch on an area, perimeter or Linear. Its bar then
   * holds the Edge tags chip, and the segments drawn take `edgeTags`.
   */
  tagsEdges?: boolean
  /** The chip's tags for segments drawn in the session (sticky; absent: none). */
  edgeTags?: PdfEdgeTags
  /**
   * The session's own live check in place of the kind's (`checkPdfSketch`): a session that edits
   * something other than a markup (a board clip's outline and masks, `region-sketch.ts`). Its
   * `geometry` is what Finish gives; absent: the kind's check.
   */
  rule?: PdfSketchChecker
  /**
   * Save on close: a new item's session (Area, Perimeter, Draw zone, Polygon) finishes as soon as
   * its first loop closes (`pdfSketchClosesFirstLoop`). Never set for Edit sketch.
   */
  saveOnClose?: boolean
  /**
   * What the session holds of a varying area (`fold-tool.ts`): its points' values, which Finish
   * puts back. Present: the Draw field offers Fold.
   */
  surface?: PdfSketchSurface
  /** The area's folds in the session, by the vertices they end on; session Undo takes them back. */
  folds?: readonly PdfSketchFold[]
  /** The Fold tool runs (the machine rests in Modify). */
  foldTool?: PdfSketchFoldTool
  /** The area's slope arrows in the session, by field; session Undo takes them back. */
  arrows?: Readonly<Record<string, PdfVaryingArrow>>
  /** The Slope arrow tool runs (the machine rests in Modify). */
  arrowTool?: PdfSketchArrowTool
  /** A drawn arrow whose fields the bar shows (VF39). */
  arrowEdit?: PdfSketchArrowEdit
  /**
   * The Connect, Merge points or Close gaps button the pointer is on: the preview draws what it
   * would do. Any other event of the session drops it.
   */
  pointsHover?: PdfSketchPointsCommand | null
  /**
   * The Finish refusal the bar's Show issue and Fix *n* issues belong to: kept with the chains it
   * was refused for, so the next edit ends it (`pdfSketchRefusalOf`). Region sessions only.
   */
  refusal?: PdfSketchRefusal | null
  /** The Fix button or ▾ entry the pointer is on (SLP18); any other event drops it. */
  fixHover?: PdfSketchFixHover | null
}

/** A session's own live check of its chains (`PdfSketchState.rule`). */
export type PdfSketchChecker = (chains: readonly SketchChain[]) => PdfSketchCheck

/** The session's remembered modify tool options (`PdfSketchState.options`). */
export interface PdfSketchToolOptions {
  offset?: OffsetOptions
  repeat?: Partial<Record<'align' | 'trim', boolean>>
  single?: boolean
  multi?: boolean
  copy?: CopyOptions
}

/**
 * Offset in a PDF session starts Graphical with Copy off: with Copy on an outline's copy became a
 * second outline (another loop of an area, or a second line of a polylength). The distance starts
 * blank (SOF5), held as 0.
 */
export const PDF_SKETCH_OFFSET_DEFAULT: Readonly<OffsetOptions> = Object.freeze({
  mode: 'graphical',
  distanceMm: 0,
  copy: false,
  blankAllowed: true,
})

/** What a step of the session gives its tool. */
export interface PdfSketchStep {
  state: PdfSketchState
  /** Finish: the validated geometry (the caller commits it). */
  finished?: PdfMarkupGeometry
  /** The session ended (Finish, Cancel, the tool left). */
  done?: boolean
  error?: string
  /** Said to the person (a toast, `PdfToolStep.notice`): what Simplify removed. */
  notice?: string
  /** `notice` offers Undo (`PdfToolStep.noticeUndo`): Finish closed gaps by itself (SLP8). */
  noticeUndo?: boolean
  /** A box the view fits (`PdfToolStep.frame`): Show issue's problem (SLP12). */
  frame?: {
    pageId: string
    box: { minX: number; minY: number; maxX: number; maxY: number }
    maxPxPerMm?: number
  }
}

/**
 * What a session step tells its tool's host beside its state (`PdfToolStep`'s notice, its Undo
 * offer and the view's frame), to spread into the tool's step.
 */
export const pdfSketchStepExtras = (
  step: Pick<PdfSketchStep, 'notice' | 'noticeUndo' | 'frame'>,
): Pick<PdfSketchStep, 'notice' | 'noticeUndo' | 'frame'> => ({
  ...(step.notice ? { notice: step.notice } : {}),
  ...(step.notice && step.noticeUndo ? { noticeUndo: true } : {}),
  ...(step.frame ? { frame: step.frame } : {}),
})

let idCounter = 0
const newIdOf = (context: PdfToolContext) => context.newId ?? (() => `s${++idCounter}`)

/** A session on `chains` (`markupId` null: a new measurement on no page yet). */
export function beginPdfSketch(options: {
  kind: PdfSketchKind
  markupId: string | null
  pageId: string | null
  original: PdfMarkupGeometry | null
  style: PdfMarkupStyle | null
  chains: readonly SketchChain[]
  /** The Draw field at the start (Edit sketch: Modify; a new measurement: Line). */
  tool?: PdfSketchMode
  /** An edited measurement's values per segment: justifications, edge tags (`pdfSketchSides`). */
  sides?: PdfSketchSides | null
  /** The session edits edge tags (`PdfSketchState.tagsEdges`), drawing with `edgeTags`. */
  tagsEdges?: boolean
  edgeTags?: PdfEdgeTags
  /** The session's own live check (`PdfSketchState.rule`). */
  rule?: PdfSketchChecker
  /** Save on close (`PdfSketchState.saveOnClose`): only for a new item (`markupId` null). */
  saveOnClose?: boolean
}): PdfSketchState {
  const policy = pdfSketchPolicy(options.kind)
  const tool = options.tool ?? 'modify'
  return {
    kind: options.kind,
    markupId: options.markupId,
    pageId: options.pageId,
    original: options.original,
    style: options.style,
    ...(options.sides ? { sides: options.sides } : {}),
    ...(options.tagsEdges ? { tagsEdges: true } : {}),
    ...(options.tagsEdges && options.edgeTags ? { edgeTags: options.edgeTags } : {}),
    ...(options.rule ? { rule: options.rule } : {}),
    ...(options.saveOnClose && options.markupId === null ? { saveOnClose: true } : {}),
    machine: PLAIN_SKETCH_MACHINE.openSketchMachine(
      { mode: 'session', policy },
      tool === SKETCH_DIMENSION_TOOL ? 'modify' : tool,
      options.chains,
    ),
    hover: null,
    error: '',
  }
}

const sessionOf = (state: PdfSketchState): SketchCoreSession => state.machine.session!

function machineContext(state: PdfSketchState, context: PdfToolContext): SketchMachineContext {
  const newId = newIdOf(context)
  // A point placed this near a loose end lands on it: the node snap distance at the current zoom,
  // page mm.
  const landing = state.hover ? snapRadius(state.hover.mmPerPixel) : 0
  return {
    mode: 'session',
    policy: sessionOf(state).policy,
    newVertexId: newId,
    newChainId: newId,
    chains: [],
    ...(landing > 0 ? { landingSnapMm: landing } : {}),
  }
}

/**
 * How a session-wide length (a Draw offset or Offset distance) shows and reads where the session
 * works (A1): the scale under the cursor, else under the sketch's first point; paper lengths in
 * `paperUnits` on an uncalibrated page. Badges are resolved per badge by the host instead.
 */
export function pdfSketchLengthScale(
  document: PdfDocument,
  state: Pick<PdfSketchState, 'pageId' | 'hover' | 'machine'>,
  paperUnits: PdfDisplayUnits = 'mm',
): PdfLengthScale {
  const pageId = state.pageId ?? state.hover?.page.pageId ?? null
  if (!pageId) return pdfLengthScale(null, paperUnits)
  const hover = state.hover?.page.pageId === pageId ? state.hover.point : undefined
  const at = hover ?? state.machine.session?.chains[0]?.vertices[0] ?? { x: 0, y: 0 }
  return pdfLengthScaleAt(document, pageId, at, paperUnits)
}

/**
 * The options the Offset tool starts with: the session's mode and Copy, and the remembered distance
 * at this page's scale (2 ft stays 2 ft); blank with none, or one from a page of the other sort
 * (calibrated or not), which does not convert.
 */
function offsetOptionsAtStart(state: PdfSketchState, context: PdfToolContext): OffsetOptions {
  const scale = pdfSketchLengthScale(context.document, state, context.paperUnits)
  const remembered = state.rememberedOffset
  return {
    ...(state.options?.offset ?? PDF_SKETCH_OFFSET_DEFAULT),
    distanceMm:
      remembered && remembered.calibrated === !!scale.calibration ? scale.paper(remembered.mm) : 0,
  }
}

/** What keeps Offset's distance in `options`: for a restart and for the app's store (SOF6). */
function offsetDistanceKept(
  state: PdfSketchState,
  options: OffsetOptions,
  context: PdfToolContext,
): Pick<PdfSketchState, 'options' | 'rememberedOffset'> {
  const scale = pdfSketchLengthScale(context.document, state, context.paperUnits)
  const { typed: _typed, ...kept } = options
  return {
    options: { ...state.options, offset: kept },
    rememberedOffset: { mm: scale.shown(options.distanceMm), calibrated: !!scale.calibration },
  }
}

/** The middle point of a path (a badge's anchor). */
const pathMiddle = (path: readonly Point2[]): Point2 =>
  path.length === 2
    ? { x: (path[0].x + path[1].x) / 2, y: (path[0].y + path[1].y) / 2 }
    : path[Math.floor(path.length / 2)]

// ── Steps ────────────────────────────────────────────────────────────────────────────────────

/** A click's selection change: ⇧ adds or removes the item, else it is the selection. */
const modifierOf = (sample: PdfPagePointer): SketchSelectionModifier =>
  sample.shift ? 'toggle' : 'replace'

/** The segment under `point` (its line or midpoint, not a vertex), or null. */
export function pdfSketchSegmentAt(
  chains: readonly SketchChain[],
  point: Point2,
  mmPerPixel: number,
): PdfSketchSegmentRef | null {
  const hit = pdfSketchHitAt(chains, point, mmPerPixel)
  return hit && hit.kind !== 'vertex'
    ? { chainId: hit.chainId, startVertexId: hit.startVertexId }
    : null
}

/** The selected segments of the session (the chip's picked edges). */
export const pdfSketchSelectedSegments = (state: PdfSketchState): PdfSketchSegmentRef[] =>
  state.machine.grip.selection.flatMap((item) =>
    item.kind === 'segment' ? [{ chainId: item.chainId, startVertexId: item.startVertexId }] : [],
  )

/**
 * A double-click in Modify, or in a modify tool's selection step, on a segment or a node (as ET8 on
 * the canvas; Select chain): every segment of its chain and of the chains joined to it end to end
 * selected (`machineSelectChain`), ⇧ adding them.
 */
function loopSelect(state: PdfSketchState, context: PdfToolContext): PdfSketchStep {
  const hover = state.hover
  if (!hover) return { state }
  const hit = pdfSketchHitAt(sessionOf(state).chains, hover.point, hover.mmPerPixel)
  if (!hit) return { state }
  const machine = PLAIN_SKETCH_MACHINE.machineSelectChain(
    state.machine,
    hit.chainId,
    hover.shift ? 'add' : 'replace',
    machineContext(state, context),
  )
  return machine === state.machine ? { state } : { state: { ...state, machine, error: '' } }
}

/**
 * A value an Inspector row sends for the edges it captured at focus (risk 1), so that it lands on
 * those edges whatever is selected by the time it arrives. As `sketchArrowInput`.
 */
export const sketchEdgesInput = (refs: readonly PdfSketchSegmentRef[], value: unknown): string =>
  JSON.stringify({ refs, value })

/** The edges and value of a `sketchEdgesInput`; null for anything else (the bar's chip). */
export function readSketchEdgesInput(
  input: unknown,
): { refs: PdfSketchSegmentRef[]; value: unknown } | null {
  if (typeof input !== 'string') return null
  try {
    const read = JSON.parse(input) as { refs?: PdfSketchSegmentRef[]; value?: unknown } | null
    return read && Array.isArray(read.refs) ? { refs: read.refs, value: read.value } : null
  } catch {
    return null
  }
}

/**
 * The Edge tags chip's change: the selected segments' tags (one session step, so the session's Undo
 * takes it back), else the sticky tags for segments drawn. An Inspector row's change
 * (`sketchEdgesInput`) goes to the edges it names, and never to the sticky tags.
 */
function edgeTagsChanged(
  state: PdfSketchState,
  input: unknown,
  context: PdfToolContext,
): PdfSketchStep {
  if (!state.tagsEdges) return { state }
  const document = context.document
  const row = readSketchEdgesInput(input)
  const value = row ? row.value : input
  const picked = row ? row.refs : pdfSketchSelectedSegments(state)
  if (!picked.length) {
    if (row) return { state }
    const changed = withEdgeTagChip(document, state.edgeTags, value)
    if (!changed) return { state }
    setStickyEdgeTags(document, changed.tags)
    const { edgeTags: _old, ...rest } = state
    return { state: { ...rest, ...(changed.tags ? { edgeTags: changed.tags } : {}), error: '' } }
  }
  if (!withEdgeTagChip(document, undefined, value)) return { state }
  const session = sessionOf(state)
  const sides = withSketchSegmentTags(
    state.sides,
    session.chains,
    picked,
    (tags) => withEdgeTagChip(document, tags, value)?.tags ?? tags,
  )
  return sidesStep(state, sides)
}

/** New values per segment as one step of the session, so its Undo takes them back; null: none. */
function sidesStep(state: PdfSketchState, sides: PdfSketchSides | null): PdfSketchStep {
  if (!sides) return { state }
  const session = sessionOf(state)
  const applied = coreSessionApply(
    PLAIN_SKETCH_LAYER,
    session,
    session.chains,
    session.lastPickChainId,
    session.dimensions,
  )
  if (applied.refusedStep) return { state }
  return { state: { ...state, sides, machine: { ...state.machine, session: applied }, error: '' } }
}

/**
 * The Inspector's Side slope row: a run on the edges it names, or null to go back to the object's
 * value. An area's only, and never on a hole's edges, which a selection may include. Held by the
 * session until Finish, which adds the fixed field (`finished`, `edit-sketch-tool.ts`).
 */
function edgeSideSlopeChanged(state: PdfSketchState, input: unknown): PdfSketchStep {
  const row = readSketchEdgesInput(input)
  if (!state.tagsEdges || state.kind !== 'measure-area' || !row?.refs.length) return { state }
  const run = row.value
  if (run !== null && !(typeof run === 'number' && Number.isFinite(run) && run >= 0))
    return { state }
  const { chains } = sessionOf(state)
  const refs = row.refs.filter((ref) => !pdfSketchSegmentOnHole(chains, ref))
  if (!refs.length) {
    const error = SKETCH_HOLE_SIDE_SLOPE_MESSAGE
    return { state: { ...state, error }, error }
  }
  return sidesStep(
    state,
    withSketchSegmentFields(state.sides, chains, refs, (fields) => {
      const { [SIDE_SLOPE_FIELD_ID]: _old, ...others } = fields ?? {}
      return run === null ? others : { ...others, [SIDE_SLOPE_FIELD_ID]: run }
    }),
  )
}

/** Which of its two vertices a depth row writes to on each edge it names. */
export type PdfSketchEdgeEnd = 'start' | 'end' | 'both'

/** What a depth row sends: `value` in mm on those points; null unsets them. */
export interface PdfSketchEdgePoints {
  fieldId: string
  end: PdfSketchEdgeEnd
  value: number | null
}

/** The session with `surface`, as one step of its Undo (`surfaceByChains`); null: no change. */
function surfaceStep(state: PdfSketchState, surface: PdfSketchSurface | null): PdfSketchStep {
  if (!surface) return { state }
  const session = sessionOf(state)
  surfaceByChains.set(session.chains, state.surface!)
  foldsByChains.set(session.chains, state.folds ?? [])
  arrowsByChains.set(session.chains, state.arrows ?? {})
  sidesByChains.set(session.chains, state.sides ?? null)
  const applied = coreSessionApply(
    PLAIN_SKETCH_LAYER,
    session,
    session.chains,
    session.lastPickChainId,
    session.dimensions,
  )
  if (applied.refusedStep) return { state }
  return {
    state: { ...state, surface, machine: { ...state.machine, session: applied }, error: '' },
  }
}

const refused = (state: PdfSketchState, error: string): PdfSketchStep => ({
  state: { ...state, error },
  error,
})

/** The fields that vary in the session: the saved ones, and those the Inspector turned on. */
const sessionVaryingIds = (state: PdfSketchState): readonly string[] => [
  ...((state.original as PdfMeasureAreaGeometry | null)?.varyingFieldIds ?? []),
  ...(state.surface?.varyingFieldIds ?? []),
]

/**
 * The Inspector's depth rows: a value on the points of the edges a row names, held until Finish
 * (SI1). A field a slope arrow holds is refused, as `setVaryingValueMutation`; the row is read only
 * there already.
 */
function edgePointsChanged(
  state: PdfSketchState,
  input: unknown,
  context: PdfToolContext,
): PdfSketchStep {
  const row = readSketchEdgesInput(input)
  const surface = state.surface
  if (!row?.refs.length || !surface) return { state }
  const { fieldId, end, value } = (row.value ?? {}) as Partial<PdfSketchEdgePoints>
  if (!fieldId || !end || value === undefined) return { state }
  if (value !== null && !(typeof value === 'number' && Number.isFinite(value))) return { state }
  if (!sessionVaryingIds(state).includes(fieldId) && !state.arrows?.[fieldId]) return { state }
  const field = context.document.records.fields?.find((each) => each.id === fieldId)
  if (field?.kind !== 'length') return refused(state, VARYING_TEXTS.notLength)
  if (state.arrows?.[fieldId]) return refused(state, VARYING_TEXTS.arrowHolds(field.name))
  if (value !== null && value < 0) return refused(state, VARYING_TEXTS.negative)
  const { chains } = sessionOf(state)
  const vertexIds = row.refs.flatMap((ref) => {
    const ends = pdfSketchSegmentEnds(chains, ref)
    if (!ends) return []
    return end === 'both' ? [ends.start, ends.end] : [ends[end]]
  })
  return surfaceStep(
    state,
    withSketchPointValues(
      surface,
      chains,
      (state.original as PdfMeasureAreaGeometry).loops,
      vertexIds,
      fieldId,
      value,
    ),
  )
}

/**
 * The Inspector's turning of a field to Varies, held until Finish; Cancel drops it. An area offered
 * only the arrow until now is a varying one, so Fold comes on too.
 */
function edgeVariesChanged(
  state: PdfSketchState,
  fieldId: unknown,
  context: PdfToolContext,
): PdfSketchStep {
  const surface = state.surface
  if (!surface || typeof fieldId !== 'string' || sessionVaryingIds(state).includes(fieldId))
    return { state }
  const fields = context.document.records.fields
  const field = fields?.find((each) => each.id === fieldId)
  if (field?.kind !== 'length') return refused(state, VARYING_TEXTS.notLength)
  if (!fieldMayVaryOn(fields, {}, field)) return refused(state, VARYING_TEXTS.notSetUp(field.name))
  const { arrowsOnly: _arrowsOnly, ...rest } = surface
  return surfaceStep(state, {
    ...rest,
    varyingFieldIds: [...(surface.varyingFieldIds ?? []), fieldId],
  })
}

function withMachine(
  state: PdfSketchState,
  step: { machine: SketchCoreMachine; error: string },
  extra: Partial<PdfSketchState> = {},
): PdfSketchStep {
  const next = { ...state, ...extra, machine: step.machine, error: step.error }
  return { state: next, ...(step.error ? { error: step.error } : {}) }
}

/**
 * The session's live check (A3): the working chains as Finish would see them (a running tool's
 * unfinished points are not part of them). Cached per session object, so the preview, the bar and
 * Finish share one analysis per change.
 */
const checks = new WeakMap<
  SketchCoreSession,
  { rule: PdfSketchChecker | undefined; check: PdfSketchCheck }
>()
export function pdfSketchCheck(
  state: Pick<PdfSketchState, 'kind' | 'machine' | 'sides' | 'rule'>,
): PdfSketchCheck {
  const session = sessionOf(state as PdfSketchState)
  const cached = checks.get(session)
  if (cached && cached.rule === state.rule) return cached.check
  const check = checkOf(state, session.chains)
  checks.set(session, { rule: state.rule, check })
  return check
}

/** The live check of `chains`: the session's own rule, else the kind's. */
const checkOf = (
  state: Pick<PdfSketchState, 'kind' | 'sides' | 'rule'>,
  chains: readonly SketchChain[],
): PdfSketchCheck =>
  state.rule ? state.rule(chains) : checkPdfSketch(state.kind, chains, undefined, state.sides)

/**
 * The geometry Finish would give with a running drag's or tool's chains as they are shown now;
 * null: not valid at the moment.
 */
/** The chains shown now: a running drag's or tool's, else the committed ones. */
export const pdfSketchRunningChains = (state: PdfSketchState): readonly SketchChain[] =>
  machinePreview(state.machine) ?? state.machine.session?.chains ?? []

export function pdfSketchShownGeometry(state: PdfSketchState): PdfMarkupGeometry | null {
  const session = state.machine.session
  if (!session) return null
  const chains = machineShownPreview(state.machine) ?? session.chains
  const check = chains === session.chains ? pdfSketchCheck(state) : checkOf(state, chains)
  return check.valid ? (check.geometry ?? null) : null
}

/**
 * Finish: the validated geometry, or the first issue (the session stays). A tool running inside
 * the session ends first (its unfinished points are dropped), so Finish never acts as its Enter.
 */
export function finishPdfSketch(session: PdfSketchState, context?: PdfToolContext): PdfSketchStep {
  // A grip still following the pointer goes back first.
  const state = pdfSketchFollowCanceled(session)
  const check = pdfSketchCheck(state)
  if (!check.valid || !check.geometry) {
    // Gaps under 1 mm as the only problems close by themselves, and Finish goes on (SLP8).
    const closed = pdfSketchAutoClose(state, check, context)
    const after = closed && pdfSketchCheck(closed.state)
    if (closed && after?.valid && after.geometry)
      return {
        state: {
          ...closed.state,
          machine: { ...closed.state.machine, tool: 'modify', toolState: null },
        },
        finished: after.geometry,
        done: true,
        notice: PDF_SKETCH_FIX_TEXTS.autoClosed(closed.closed),
        noticeUndo: true,
      }
    const error = check.message
    // Show issue and Fix stand beside the refusal until the next edit (SLP5).
    const refusal = pdfSketchRefusalFor(state, check)
    return { state: { ...state, error, refusal }, error }
  }
  return {
    state: { ...state, machine: { ...state.machine, tool: 'modify', toolState: null }, error: '' },
    finished: check.geometry,
    done: true,
  }
}

/**
 * The first problem of the sketch for the bar (A3), while no step of a tool is under way and the
 * session holds something: a step's own error comes first.
 */
export function pdfSketchError(state: PdfSketchState): string {
  if (state.error) return state.error
  const session = state.machine.session
  if (!session?.chains.length || machineToolBusy(state.machine)) return ''
  return pdfSketchCheck(state).message
}

/** The bar's Finish: disabled with the first problem while the sketch is invalid (A3). */
export function pdfSketchAccept(state: PdfSketchState, label: string): StatusButton {
  const check = pdfSketchCheck(state)
  return {
    label,
    text: 'Finish',
    command: { run: 'finish' },
    ...(check.valid ? {} : { disabledReason: check.message }),
  }
}

// ── The red and green buttons of a new drawing's session ───────────

/** The session's words of the green button (TF3); the rest are `PDF_END_BUTTON_TEXT`'s. */
export const PDF_SKETCH_END_TEXT = Object.freeze({
  save: (item: string) => `Save ${item}`,
  closeOutline: 'Close outline',
  /** A Linear's later line, which Enter ends without saving (no outline to close). */
  finishLine: 'Finish line',
})

/** Why the green button is refused while a drawing tool's outline cannot end yet (TF9). */
const SHAPE_UNFINISHED_MESSAGE = 'Finish the shape on the page first.'

/**
 * Whether a drawing tool of the session (Line, Rectangle, Circle, Arc, Ellipse, Pick lines) holds
 * points of an outline not closed yet: the red button's Discard points (TF6).
 */
export function pdfSketchOpenOutline(state: PdfSketchState): boolean {
  const machine = state.machine
  return (
    !!machine.toolState &&
    (PDF_SKETCH_TOOLS as readonly string[]).includes(machine.tool) &&
    machineToolBusy(machine)
  )
}

/** Whether the session holds outlines (or a Linear's ended lines) not saved yet. */
export const pdfSketchHoldsOutlines = (state: PdfSketchState): boolean =>
  !!state.machine.session?.chains.length

/**
 * Whether the session holds a closed outline (a Linear's or polyline's: an ended line), what
 * Escape saves (TF8). Open points kept as a line of an area are not: Escape steps back from them
 * and then cancels, as before.
 */
const pdfSketchHoldsClosedOutlines = (state: PdfSketchState): boolean => {
  const chains = state.machine.session?.chains ?? []
  return isSketchLoopKind(state.kind) ? chains.some((chain) => chain.closed) : chains.length > 0
}

/**
 * Whether closing the outline now would save the item (S6): what `pdfSketchClosesFirstLoop` asks
 * of the session before the close, without the event (⌘/Ctrl as held now; ⇧ is the pointer's).
 */
export function pdfSketchSavesOnClose(state: PdfSketchState): boolean {
  const machine = state.machine
  const session = machine.session
  if (!state.saveOnClose || state.markupId !== null || !session) return false
  if (!CLOSING_TOOLS.has(machine.tool)) return false
  if (
    machineRegionModeOffered(machine) &&
    (machineRegionMode(machine) === 'subtract' || !!machine.regionHeld)
  )
    return false
  const offset = machineDrawOffset(machine)
  if (offset.on && offset.distanceMm !== 0) return false
  return (
    session.chains.length === 0 &&
    session.past.length === 0 &&
    session.future.length === 0 &&
    session.dimensions.length === 0
  )
}

/**
 * Why Enter cannot end the open outline now, or '' when it can: Line closes an area's outline
 * from three points (`closeOutline`) and ends a Linear's line from two; the other drawing tools end
 * on the page (or with their typed values).
 */
function openOutlineRefusal(state: PdfSketchState): string {
  const machine = state.machine
  const tool = machine.toolState
  if (tool && Object.keys(heldTyped(machine)).length) return ''
  if (!tool || tool.tool !== 'chain' || tool.axis) return SHAPE_UNFINISHED_MESSAGE
  const vertices = tool.vertices
  if (!isSketchLoopKind(state.kind)) return vertices.length >= 2 ? '' : 'Click at least two points.'
  return vertices.length >= 3 || (vertices.length === 2 && vertices.some((v) => v.curve))
    ? ''
    : `${CLOSE_MINIMUM_MESSAGE}.`
}

/**
 * The red and green buttons of a new item's session (design C; Polygon, Area, Perimeter, Linear,
 * Draw zone). `tool` names the tool ("area", "draw zone"), `item` what it saves ("area", "zone").
 *
 * - An outline open: green **Save ‹item›** where closing it saves the item (S6), else **Close
 *   outline** (a Linear's **Finish line**), the tool's Enter, refused while it cannot end (too few
 *   points); red **Discard points**.
 * - Outlines held, nothing open: green **Save ‹item›** (the session's Finish, refused with the
 *   session check's message, TF9); red **Discard outlines**.
 * - Nothing: **Cancel** and **Done**, both leaving the tool (TF2, TF4).
 *
 * Edit sketch keeps its Finish (`pdfSketchAccept`, TF12).
 */
export function pdfSketchEndButtons(
  state: PdfSketchState,
  names: { tool: string; item: string },
): { cancel: PdfEndButton; accept: PdfEndButton } {
  const save = PDF_SKETCH_END_TEXT.save(names.item)
  if (pdfSketchOpenOutline(state)) {
    const refusal = openOutlineRefusal(state)
    const text = pdfSketchSavesOnClose(state)
      ? save
      : isSketchLoopKind(state.kind)
        ? PDF_SKETCH_END_TEXT.closeOutline
        : PDF_SKETCH_END_TEXT.finishLine
    return {
      cancel: dropButton('points'),
      accept: greenButton(text, refusal ? { disabledReason: refusal } : {}),
    }
  }
  if (pdfSketchHoldsOutlines(state)) {
    const check = pdfSketchCheck(state)
    return {
      cancel: dropButton('outlines'),
      accept: greenButton(save, {
        command: { run: 'finish' },
        ...(check.valid ? {} : { disabledReason: check.message }),
      }),
    }
  }
  return { cancel: cancelButton(names.tool), accept: doneButton(names.tool) }
}

/**
 * The red button's drop in the session (`drop-draft`, TF6): a drawing tool's open outline goes
 * and the tool stays armed for a new one. Closed outlines are the host's to drop (it opens a fresh
 * session); anything else stays as it is.
 */
function dropOpenOutline(state: PdfSketchState): PdfSketchStep {
  if (!pdfSketchOpenOutline(state)) return { state }
  const machine = state.machine
  const restarted = PLAIN_SKETCH_MACHINE.machineSetTool(
    { ...machine, toolState: null, tool: 'modify' },
    machine.tool,
    sessionOf(state).policy,
  )
  return { state: { ...state, machine: restarted, error: '' } }
}

/**
 * Enter with nothing in progress (TF5): an empty session with no tool step under way and no typed
 * value held; the drawing tool then ends, as its Done.
 */
export const pdfSketchEnterEnds = (state: PdfSketchState): boolean =>
  !state.foldTool &&
  !state.arrowTool &&
  !state.arrowEdit &&
  pdfSketchIdle(state) &&
  !Object.keys(heldTyped(state.machine)).length

/**
 * Escape on a new item's session with nothing left to step back but closed outlines held: they are
 * saved, as Escape on an existing markup accepts its changes (SOF14). An armed drawing tool with no
 * point placed counts as nothing to step back, as in an empty session (`pdfSketchIdle`), so one
 * Escape after the last close saves. The host saves through `finishPdfSketch`; a refused check
 * keeps the session with the reason.
 */
export function pdfSketchEscapeSaves(state: PdfSketchState): boolean {
  if (pdfSketchRefusalOf(state)) return false
  if (state.markupId !== null || !pdfSketchHoldsClosedOutlines(state)) return false
  if (pdfSketchEscapeEnds(state)) return true
  const machine = state.machine
  return (
    !state.foldTool &&
    !state.arrowTool &&
    !state.arrowEdit &&
    !state.marquee &&
    !machine.grip.drag &&
    !machine.grip.selection.length &&
    !machine.grip.dimensionId &&
    (PDF_SKETCH_TOOLS as readonly string[]).includes(machine.tool) &&
    !machineToolBusy(machine) &&
    !Object.keys(heldTyped(machine)).length
  )
}

/**
 * Enter while Line draws an outline of an area or perimeter: the chain closes (as before PSM-3);
 * null when that does not apply (a polylength, another tool, too few points).
 */
function closeOutline(state: PdfSketchState, context: PdfToolContext): PdfSketchStep | null {
  const tool = state.machine.toolState
  if (!isSketchLoopKind(state.kind) || !tool || tool.tool !== 'chain' || tool.axis) return null
  const vertices = tool.vertices
  if (vertices.length < 3 && !(vertices.length === 2 && vertices.some((v) => v.curve))) return null
  let output: SketchToolOutput = {
    tool: 'chain',
    vertices: vertices.map((v) => ({ ...v })),
    closed: true,
  }
  try {
    output = drawOffsetOutput(output, state.machine.drawOffset)
  } catch (error) {
    if (!(error instanceof SketchEditError)) throw error
    return { state: { ...state, error: error.message }, error: error.message }
  }
  const newId = newIdOf(context)
  // The Mode: Separate keeps it a loop of its own, Add merges, Subtract cuts it out; a refusal
  // keeps the points.
  const added = PLAIN_SKETCH_MACHINE.machineAddOutput(state.machine, output, {
    newVertexId: newId,
    newChainId: newId,
  })
  if (added.error) return { state: { ...state, error: added.error }, error: added.error }
  const session = added.machine.session!
  const restarted = PLAIN_SKETCH_MACHINE.machineSetTool(
    { ...added.machine, toolState: null, tool: 'modify' },
    'chain',
    session.policy,
  )
  return { state: { ...state, machine: restarted, error: '' } }
}

function toolEvent(
  state: PdfSketchState,
  event: SketchMachineToolEvent,
  context: PdfToolContext,
  extra: Partial<PdfSketchState> = {},
): PdfSketchStep {
  return withMachine(
    state,
    PLAIN_SKETCH_MACHINE.machineToolEvent(state.machine, event, machineContext(state, context)),
    extra,
  )
}

function gripEvent(
  state: PdfSketchState,
  event: Parameters<typeof PLAIN_SKETCH_MACHINE.machineGripEvent>[1],
  context: PdfToolContext,
  extra: Partial<PdfSketchState> = {},
): PdfSketchStep {
  return withMachine(
    state,
    PLAIN_SKETCH_MACHINE.machineGripEvent(state.machine, event, machineContext(state, context)),
    extra,
  )
}

/** The typed values the running tool holds (drawing and modify tools). */
function heldTyped(machine: SketchCoreMachine) {
  const tool = machine.toolState
  return tool && tool.tool !== 'pick' && tool.tool !== SKETCH_DIMENSION_TOOL
    ? ((tool as { typed?: Record<string, number> }).typed ?? {})
    : {}
}

function setMode(state: PdfSketchState, value: string, context: PdfToolContext): PdfSketchStep {
  const session = sessionOf(state)
  const newChainId = newIdOf(context)
  const tool = value === 'select' ? 'modify' : value
  const known =
    tool === 'modify' ||
    tool === SKETCH_DIMENSION_TOOL ||
    isSketchModifyTool(tool) ||
    (session.policy.tools as readonly string[]).includes(tool)
  if (!known) return { state }
  let machine = PLAIN_SKETCH_MACHINE.machineSetTool(
    state.machine,
    tool as Parameters<typeof PLAIN_SKETCH_MACHINE.machineSetTool>[1],
    session.policy,
    newChainId,
  )
  // The session's options for the starting tool: Offset Graphical with Copy off on a PDF page (a
  // copy is a second outline), then what was set before.
  const options = state.options ?? {}
  const events: SketchMachineToolEvent[] = []
  if (tool === 'offset')
    events.push({ type: 'offset-options', options: offsetOptionsAtStart(state, context) })
  if ((tool === 'align' || tool === 'trim') && options.repeat?.[tool] !== undefined)
    events.push({ type: 'repeat-options', repeat: options.repeat[tool]! })
  if (tool === 'trim' && options.single)
    events.push({ type: 'trim-options', single: true, multiple: !!options.multi })
  if (tool === 'copy' && options.copy) events.push({ type: 'copy-options', options: options.copy })
  for (const event of events)
    machine = PLAIN_SKETCH_MACHINE.machineToolEvent(
      machine,
      event,
      machineContext({ ...state, machine }, context),
    ).machine
  // Offset on selected segments: a cursor already on the page previews at once (SOF7).
  const started = modifyToolState(machine)
  if (
    started?.tool === 'offset' &&
    started.offsetRuns &&
    !started.pointer &&
    state.hover &&
    (!state.pageId || state.hover.page.pageId === state.pageId)
  )
    machine = PLAIN_SKETCH_MACHINE.machineToolEvent(
      machine,
      { type: 'move', pointer: sketchPointer({ ...state, machine }, state.hover) },
      machineContext({ ...state, machine }, context),
    ).machine
  const error = (machine.toolState as { error?: string } | null)?.error ?? ''
  return { state: { ...state, machine, error }, ...(error ? { error } : {}) }
}

function typed(
  state: PdfSketchState,
  input: Extract<PdfToolEvent, { type: 'typed' }>['input'],
  context: PdfToolContext,
): PdfSketchStep {
  const { field, value } = input
  // Bar lengths come in shown mm (real on a calibrated page); badges reach here in paper mm.
  const scale = pdfSketchLengthScale(context.document, state, context.paperUnits)
  switch (field) {
    case SKETCH_MODE_FIELD:
    case SKETCH_MODIFY_FIELD:
      return setMode(state, String(value), context)
    case PDF_FINISH_FIELD:
      return finishPdfSketch(state, context)
    // Simplify: the bar's split command and `SN`; its ▾'s Close gaps & clean up.
    case SKETCH_SIMPLIFY_FIELD:
      return value === SKETCH_CLEAN_UP_VALUE
        ? pdfSketchFixStep(state, undefined, context)
        : simplifyPdfSketch(state, scale, parsePdfSketchSimplifyValue(value))
    // Fix *n* issues ▾, its hover and Show issue.
    case SKETCH_FIX_FIELD:
      return isPdfSketchFixHover(value)
        ? pdfSketchFixStep(state, value === 'all' ? undefined : value, context)
        : { state }
    case SKETCH_FIX_HOVER_FIELD: {
      const hover = isPdfSketchFixHover(value) ? value : null
      return (state.fixHover ?? null) === hover
        ? { state }
        : { state: { ...state, fixHover: hover } }
    }
    case SKETCH_ISSUE_FIELD:
      return pdfSketchIssueStep(state, value, pdfSketchCheck(state))
    // Tab and ⇧Tab step the problems of a refused Finish (SLP11).
    case PDF_TAB_FIELD:
      return pdfSketchTakesIssueTab(state)
        ? pdfSketchIssueStep(state, Number(value) < 0 ? -1 : 1, pdfSketchCheck(state))
        : { state }
    case SKETCH_NODE_FIELD: {
      const node = parseNodeValue(value)
      return node
        ? pdfSketchNodeCommand(state, node.command, node.point, node.mmPerPixel, context)
        : { state }
    }
    case SKETCH_NUDGE_FIELD: {
      const nudge = parseNudge(value)
      return nudge ? nudgePdfSketch(state, nudge.delta, nudge.tag) : { state }
    }
    case SKETCH_COMMAND_FIELD: {
      if (value === 'finish') return finishPdfSketch(state, context)
      const session = sessionOf(state)
      // Undo takes the running Line's last point first, as a plain drawing's (B3).
      if (value === 'undo' && pdfSketchLineRuns(state))
        return toolEvent(state, { type: 'step-back' }, context)
      if (value === 'undo' || value === 'redo') {
        const next =
          value === 'undo'
            ? coreSessionUndo(PLAIN_SKETCH_LAYER, session)
            : coreSessionRedo(PLAIN_SKETCH_LAYER, session)
        // Offset picks by hover again after Undo or Redo: what it would start on may be another
        // shape now, or the segments of the step just undone (SOF7).
        const machine = PLAIN_SKETCH_MACHINE.machineSetTool(
          {
            ...state.machine,
            session: next,
            ...(state.machine.tool === 'offset'
              ? { grip: { ...state.machine.grip, selection: [] } }
              : {}),
          },
          state.machine.toolState ? state.machine.tool : 'modify',
          next.policy,
        )
        // The running tool started afresh: Offset goes on with the session's options, not the
        // shared tool's default distance.
        const restarted = { ...machine, session: next }
        return {
          state: {
            ...state,
            machine:
              machine.tool === 'offset'
                ? PLAIN_SKETCH_MACHINE.machineToolEvent(
                    restarted,
                    { type: 'offset-options', options: offsetOptionsAtStart(state, context) },
                    machineContext({ ...state, machine: restarted }, context),
                  ).machine
                : restarted,
            error: '',
          },
        }
      }
      if (value === 'delete') return gripEvent(state, { type: 'delete' }, context)
      return { state }
    }
    case SKETCH_REGION_MODE_FIELD:
      return (SKETCH_REGION_MODES as readonly unknown[]).includes(value)
        ? toolEvent(state, { type: 'region-mode', mode: value as SketchRegionMode }, context)
        : { state }
    case SKETCH_OFFSET_FIELD:
      return toolEvent(state, { type: 'draw-offset-options', options: { on: !!value } }, context)
    case SKETCH_OFFSET_DISTANCE_FIELD: {
      const real = Number(value)
      // Negative: the other side, as the builder's (`drawOffsetOutput` takes a signed distance).
      if (!Number.isFinite(real)) return { state }
      return toolEvent(
        state,
        { type: 'draw-offset-options', options: { distanceMm: scale.paper(real) } },
        context,
      )
    }
    case SKETCH_OFFSET_TOOL_MODE_FIELD:
    case SKETCH_OFFSET_TOOL_DISTANCE_FIELD:
    case SKETCH_OFFSET_TOOL_COPY_FIELD: {
      const modify = modifyToolState(state.machine)
      if (!modify || modify.tool !== 'offset') return { state }
      const options: OffsetOptions | null =
        field === SKETCH_OFFSET_TOOL_MODE_FIELD
          ? { ...modify.offset, mode: value === 'numerical' ? 'numerical' : 'graphical' }
          : field === SKETCH_OFFSET_TOOL_COPY_FIELD
            ? { ...modify.offset, copy: !!value }
            : Number.isFinite(Number(value)) && Number(value) > 0
              ? { ...modify.offset, distanceMm: scale.paper(Number(value)), typed: true }
              : null
      if (!options) return { state }
      const { typed: _typed, ...kept } = options
      return toolEvent(
        state,
        { type: 'offset-options', options },
        context,
        field === SKETCH_OFFSET_TOOL_DISTANCE_FIELD
          ? offsetDistanceKept(state, options, context)
          : { options: { ...state.options, offset: kept } },
      )
    }
    case SKETCH_REPEAT_FIELD: {
      const modify = modifyToolState(state.machine)
      if (!modify || (modify.tool !== 'align' && modify.tool !== 'trim')) return { state }
      return toolEvent(state, { type: 'repeat-options', repeat: !!value }, context, {
        options: {
          ...state.options,
          repeat: { ...state.options?.repeat, [modify.tool]: !!value },
        },
      })
    }
    case SKETCH_TRIM_SINGLE_FIELD:
    case SKETCH_TRIM_MULTI_FIELD: {
      const modify = modifyToolState(state.machine)
      if (!modify || modify.tool !== 'trim') return { state }
      const single = field === SKETCH_TRIM_SINGLE_FIELD ? !!value : modify.single === true
      const multi = field === SKETCH_TRIM_MULTI_FIELD ? !!value : modify.multiple === true
      return toolEvent(
        state,
        { type: 'trim-options', single, multiple: single && multi },
        context,
        {
          options: { ...state.options, single, multi: single && multi },
        },
      )
    }
    case SKETCH_MIRROR_COPY_FIELD:
      return toolEvent(state, { type: 'mirror-options', copy: !!value }, context)
    case SKETCH_MIRROR_AXIS_FIELD:
      return isMirrorAxis(value)
        ? toolEvent(state, { type: 'mirror-options', axis: value }, context)
        : { state }
    case SKETCH_COPY_FROM_FIELD:
    case SKETCH_COPY_MULTIPLE_FIELD: {
      const modify = modifyToolState(state.machine)
      if (!modify || modify.tool !== 'copy') return { state }
      const copy: CopyOptions =
        field === SKETCH_COPY_FROM_FIELD
          ? { ...modify.copy, from: value === 'original' ? 'original' : 'last' }
          : { ...modify.copy, multiple: !!value }
      return toolEvent(state, { type: 'copy-options', options: copy }, context, {
        options: { ...state.options, copy },
      })
    }
    case SKETCH_ARRAY_COUNT_FIELD: {
      const count = Number(value)
      if (!Number.isFinite(count)) return { state }
      return toolEvent(state, { type: 'array-options', count }, context)
    }
    case SKETCH_ARRAY_MODE_FIELD:
      return toolEvent(state, { type: 'array-options', fit: value === 'fit' }, context)
    case SKETCH_DIMENSION_KIND_FIELD: {
      if (!isDimensionToolKind(value)) return { state }
      const machine = PLAIN_SKETCH_MACHINE.machineSetDimensionKind(
        state.machine,
        value,
        sessionOf(state).policy,
        newIdOf(context),
      )
      return { state: { ...state, machine, error: '' } }
    }
    case PDF_SPACE_FIELD:
      return space(state)
    case SKETCH_EDGE_TAGS_FIELD:
      return edgeTagsChanged(state, value, context)
    // Connect, Merge points and Close gaps.
    case SKETCH_POINTS_FIELD:
      return isPdfSketchPointsCommand(value)
        ? pdfSketchPointsStep(state, value, context, pdfSketchCheck(state))
        : { state }
    case SKETCH_POINTS_HOVER_FIELD: {
      const hover = isPdfSketchPointsCommand(value) ? value : null
      return (state.pointsHover ?? null) === hover
        ? { state }
        : { state: { ...state, pointsHover: hover } }
    }
    case SKETCH_EDGE_SIDE_SLOPE_FIELD:
      return edgeSideSlopeChanged(state, value)
    case SKETCH_DIMENSION_VALUE_FIELD:
    case SKETCH_DIMENSION_ANGLE_FIELD: {
      const id = state.machine.grip.dimensionId
      const number = Number(value)
      if (!id || value === null || !Number.isFinite(number)) return { state }
      const typedValue = field === SKETCH_DIMENSION_ANGLE_FIELD ? (number * Math.PI) / 180 : number
      return withMachine(
        state,
        PLAIN_SKETCH_MACHINE.machineDimensionCommand(state.machine, {
          type: 'value',
          id,
          typed: typedValue,
        }),
      )
    }
  }
  if (!state.machine.toolState) return { state }
  if (field === null) return toolEvent(state, { type: 'type', values: {} }, context)
  // A badge's lock glyph frees its value, as the builder's `unlockMeasurement`.
  if (value === null)
    return toolEvent(
      state,
      { type: 'type', values: typedWithoutMeasurement(heldTyped(state.machine), field) },
      context,
    )
  const number = Number(value)
  if (!Number.isFinite(number)) return { state }
  const values = typedWithMeasurement(heldTyped(state.machine), field, number)
  return toolEvent(
    state,
    { type: input.commit ? 'type-and-place' : 'type', values } as SketchMachineToolEvent,
    context,
  )
}

/**
 * Space (the builder's session): flips the draw offset side while a drawing tool runs with it on,
 * otherwise turns the selected vertices and segments a quarter turn about their middle.
 */
function space(state: PdfSketchState): PdfSketchStep {
  if (machineCanFlipDrawOffset(state.machine))
    return { state: { ...state, machine: machineFlipDrawOffset(state.machine), error: '' } }
  return withMachine(state, PLAIN_SKETCH_MACHINE.machineQuarterTurn(state.machine))
}

/**
 * Whether the arrow keys nudge now: Modify with no tool running, no grip drag and no marquee, and
 * selected vertices or segments. A clicked grip that follows the pointer goes back first, so a node
 * still nudges right after the click that selected it.
 */
export const pdfSketchTakesNudge = (state: PdfSketchState): boolean =>
  !!state.machine.session &&
  !state.machine.toolState &&
  (!state.machine.grip.drag || pdfSketchFollowing(state)) &&
  !state.marquee &&
  state.machine.grip.selection.length > 0

/** The selection a nudge run moves, as keys (`nextNudgeRun`). */
export const pdfSketchNudgeKeys = (state: PdfSketchState): string[] =>
  state.machine.grip.selection.map((item) =>
    item.kind === 'vertex'
      ? `v:${item.chainId}:${item.vertexId}`
      : `s:${item.chainId}:${item.startVertexId}`,
  )

/** The typed value of a nudge by `delta` page mm in the run tagged `tag` (`SKETCH_NUDGE_FIELD`). */
export const pdfSketchNudgeValue = (delta: Point2, tag: string): string =>
  JSON.stringify({ x: delta.x, y: delta.y, tag })

function parseNudge(value: unknown): { delta: Point2; tag: string } | null {
  if (typeof value !== 'string') return null
  try {
    const parsed = JSON.parse(value) as { x?: unknown; y?: unknown; tag?: unknown }
    const { x, y, tag } = parsed
    if (typeof x !== 'number' || typeof y !== 'number' || typeof tag !== 'string') return null
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null
    return { delta: { x, y }, tag }
  } catch {
    return null
  }
}

/**
 * The arrow-key nudge: the selected vertices and segments move by `delta` page mm (neighbours
 * stretch, as the session's Move), one session undo step per run: a press of the run tagged `tag`
 * right after its previous press replaces that press's step.
 */
export function nudgePdfSketch(state: PdfSketchState, delta: Point2, tag: string): PdfSketchStep {
  if (!pdfSketchTakesNudge(state)) return { state }
  const session = sessionOf(state)
  let chains: SketchChain[]
  try {
    chains = transformAffected(
      session.chains,
      affectedVertices(session.chains, state.machine.grip.selection),
      translation(delta),
    )
  } catch (error) {
    if (!(error instanceof SketchEditError)) throw error
    return { state: { ...state, error: error.message }, error: error.message }
  }
  const applied = coreSessionApply(PLAIN_SKETCH_LAYER, session, chains)
  if (applied.refusedStep) return { state }
  const joins = state.nudgeRun?.tag === tag && state.nudgeRun.chains === session.chains
  const next = joins
    ? { ...applied, past: session.past, dimensionPast: session.dimensionPast }
    : applied
  return {
    state: {
      ...state,
      machine: { ...state.machine, session: next },
      nudgeRun: { tag, chains: next.chains },
      error: '',
    },
  }
}

// ── Nodes ─────────────────────────────────────────────────────────

/** The entries of the session's right-click menu on a point or a line of the sketch. */
export const PDF_SKETCH_NODE_COMMANDS = [
  'add-node',
  'delete-node',
  'make-arc',
  'straighten-edge',
  'delete-edge',
] as const
export type PdfSketchNodeCommand = (typeof PDF_SKETCH_NODE_COMMANDS)[number]

export const PDF_SKETCH_NODE_LABELS: Readonly<Record<PdfSketchNodeCommand, string>> = Object.freeze(
  {
    'add-node': 'Insert vertex',
    'delete-node': 'Delete node',
    'make-arc': 'Make arc',
    'straighten-edge': 'Straighten',
    'delete-edge': 'Delete edge',
  },
)

/** Typed input of a menu entry: `pdfSketchNodeValue` (the command, its point and the zoom). */
export const SKETCH_NODE_FIELD = 'sketch.node'

/** A node click or a menu entry goes to the session in Modify with no tool running. */
export const pdfSketchTakesNodeClick = (state: PdfSketchState): boolean =>
  !!state.machine.session && !state.machine.toolState

/**
 * Whether a ⌘/Ctrl press goes to the session (`PdfHostedTool.modClick`): a node click with no
 * drawing tool running, and, in a session of closed outlines, any press while a drawing tool that
 * closes shapes runs (its Mode flips for the shape).
 */
export const pdfSketchTakesModClick = (state: PdfSketchState): boolean =>
  pdfSketchTakesNodeClick(state) || pdfSketchFlipsMode(state)

/** Whether ⌘/Ctrl would flip the Mode now (a closing drawing tool in a session that has it). */
const pdfSketchFlipsMode = (state: PdfSketchState): boolean =>
  machineRegionHeld({ ...state.machine, regionHeld: true })

type SketchNodeTarget =
  | { kind: 'vertex'; chainId: string; vertexId: string }
  | { kind: 'segment'; chainId: string; startVertexId: string }

/** The point or line of the sketch at `point` (`pdfSketchHitAt`). */
function sketchNodeTarget(
  chains: readonly SketchChain[],
  point: Point2,
  mmPerPixel: number,
): SketchNodeTarget | null {
  const hit = pdfSketchHitAt(chains, point, mmPerPixel)
  if (!hit) return null
  return hit.kind === 'vertex'
    ? { kind: 'vertex', chainId: hit.chainId, vertexId: hit.vertexId }
    : { kind: 'segment', chainId: hit.chainId, startVertexId: hit.startVertexId }
}

/**
 * The menu's entries at `point` (N7 and N8 in the session): on a point Delete node; on a line Add
 * node here, Make arc or Straighten (a cloud's lines stay straight, Q2) and Delete edge (Q4: an
 * outline opens, Finish needs it closed again). None away from the sketch or while a tool runs.
 */
export function pdfSketchNodeEntries(
  state: PdfSketchState,
  point: Point2,
  mmPerPixel: number,
): PdfSketchNodeCommand[] {
  if (!pdfSketchTakesNodeClick(state)) return []
  const chains = sessionOf(state).chains
  const target = sketchNodeTarget(chains, point, mmPerPixel)
  if (!target) return []
  if (target.kind === 'vertex') return ['delete-node']
  const chain = chains.find((c) => c.id === target.chainId)
  const curved = !!chain?.vertices.find((v) => v.id === target.startVertexId)?.curve
  const arc: PdfSketchNodeCommand[] = curved
    ? ['straighten-edge']
    : state.kind === 'cloud'
      ? []
      : ['make-arc']
  return ['add-node', ...arc, 'delete-edge']
}

/** A Connect or Merge points entry of the menu on a selected node (`SKETCH_POINTS_FIELD`). */
export interface PdfSketchPointsMenuEntry {
  command: PdfSketchPointsCommand
  label: string
  /** Its key, as the menu shows it. */
  shortcut: string
  /** Why it is greyed, or null. */
  disabledReason: string | null
}

/**
 * Connect (`J`) and Merge points (`⇧J`) in the menu of a selected node, greyed with their reasons;
 * none on a node not selected, a line or empty paper.
 */
export function pdfSketchPointsMenuEntries(
  state: PdfSketchState,
  point: Point2,
  mmPerPixel: number,
): PdfSketchPointsMenuEntry[] {
  if (!pdfSketchTakesNodeClick(state)) return []
  const target = sketchNodeTarget(sessionOf(state).chains, point, mmPerPixel)
  if (target?.kind !== 'vertex') return []
  const selected = state.machine.grip.selection.some(
    (item) =>
      item.kind === 'vertex' &&
      item.chainId === target.chainId &&
      item.vertexId === target.vertexId,
  )
  if (!selected) return []
  const reasons = pdfSketchPointsReasons(state)
  return [
    {
      command: 'connect',
      label: PDF_SKETCH_POINTS_LABELS.connect,
      shortcut: 'J',
      disabledReason: reasons.connect,
    },
    {
      command: 'merge',
      label: PDF_SKETCH_POINTS_LABELS.merge,
      shortcut: '⇧J',
      disabledReason: reasons.merge,
    },
  ]
}

/** The typed value of a menu entry at `point` (`SKETCH_NODE_FIELD`). */
export const pdfSketchNodeValue = (
  command: PdfSketchNodeCommand,
  point: Point2,
  mmPerPixel: number,
): string => JSON.stringify({ command, x: point.x, y: point.y, mmPerPixel })

function parseNodeValue(
  value: unknown,
): { command: PdfSketchNodeCommand; point: Point2; mmPerPixel: number } | null {
  try {
    const parsed = JSON.parse(String(value)) as Record<string, unknown>
    const { command, x, y, mmPerPixel } = parsed
    if (!(PDF_SKETCH_NODE_COMMANDS as readonly unknown[]).includes(command)) return null
    if (![x, y, mmPerPixel].every((n) => typeof n === 'number' && Number.isFinite(n))) return null
    return {
      command: command as PdfSketchNodeCommand,
      point: { x: x as number, y: y as number },
      mmPerPixel: mmPerPixel as number,
    }
  } catch {
    return null
  }
}

/**
 * Entry `command` at `point` as one session step (its own undo): Insert vertex (on the line, on
 * the arc for an arc), Delete node (the merged line straight; refused below a line's two points or
 * an outline's three), Make arc (bowing out of an outline) or Straighten, Delete edge.
 */
export function pdfSketchNodeCommand(
  state: PdfSketchState,
  command: PdfSketchNodeCommand,
  point: Point2,
  mmPerPixel: number,
  context: PdfToolContext,
): PdfSketchStep {
  if (!pdfSketchTakesNodeClick(state)) return { state }
  const session = sessionOf(state)
  const target = sketchNodeTarget(session.chains, point, mmPerPixel)
  const chain = target && session.chains.find((c) => c.id === target.chainId)
  if (!target || !chain) return { state }
  const newId = newIdOf(context)
  const refuse = (message: string): PdfSketchStep => ({
    state: { ...state, error: message },
    error: message,
  })
  let pieces: SketchChain[]
  try {
    if (target.kind === 'vertex') {
      if (command !== 'delete-node') return { state }
      const after = deleteVertex(chain, target.vertexId)
      if (!after)
        return refuse(chain.closed ? NODE_LOOP_MINIMUM_MESSAGE : NODE_LINE_MINIMUM_MESSAGE)
      pieces = [after]
    } else if (command === 'add-node') {
      pieces = [insertVertex(chain, target.startVertexId, point, newId)]
    } else if (command === 'delete-edge') {
      pieces = deleteSegment(chain, target.startVertexId, newId)
    } else if (command === 'make-arc' || command === 'straighten-edge') {
      const bulge = !chain.closed
        ? MAKE_ARC_BULGE
        : signedArea2(chain.vertices) >= 0
          ? MAKE_ARC_BULGE
          : -MAKE_ARC_BULGE
      pieces = [
        {
          ...chain,
          vertices: chain.vertices.map((v) => {
            if (v.id !== target.startVertexId) return v
            const { curve: _curve, ...straight } = v
            return command === 'make-arc'
              ? { ...straight, curve: { kind: 'arc' as const, bulge } }
              : straight
          }),
        },
      ]
    } else return { state }
  } catch (error) {
    if (!(error instanceof SketchEditError)) throw error
    return refuse(error.message)
  }
  const chains = session.chains.flatMap((c) => (c.id === chain.id ? pieces : [c]))
  const applied = coreSessionApply(
    PLAIN_SKETCH_LAYER,
    session,
    chains,
    session.lastPickChainId,
    session.dimensions,
  )
  if (applied.refusedStep) return { state }
  return {
    state: {
      ...state,
      machine: {
        ...state.machine,
        session: applied,
        grip: { ...state.machine.grip, selection: [] },
      },
      error: '',
    },
  }
}

/** A ⌘/Ctrl click in the session (N4, N5): on a point removes it, on a line adds a node there. */
function sketchNodeClick(
  state: PdfSketchState,
  sample: PdfPagePointer,
  context: PdfToolContext,
): PdfSketchStep {
  const target = sketchNodeTarget(sessionOf(state).chains, sample.point, sample.mmPerPixel)
  if (!target) return { state: { ...state, hover: sample } }
  const command = target.kind === 'vertex' ? 'delete-node' : 'add-node'
  const step = pdfSketchNodeCommand(state, command, sample.point, sample.mmPerPixel, context)
  return { ...step, state: { ...step.state, hover: sample } }
}

/** Whether Space goes to the session now (a drawing tool to flip, or Modify with a selection). */
export const pdfSketchTakesSpace = (state: PdfSketchState): boolean =>
  machineCanFlipDrawOffset(state.machine) ||
  (!state.machine.toolState && !state.machine.grip.drag && state.machine.grip.selection.length > 0)

/**
 * The marquee's direction, as ordinary selection's: right to left on screen is a crossing, however
 * the page or a board's clip is turned. What it selects and what it looks like both read this.
 */
function marqueeCrossing(
  state: PdfSketchState,
  context: PdfToolContext,
  from: Point2,
  to: Point2,
): boolean {
  const right = context.screenRight
  if (right) return (to.x - from.x) * right.x + (to.y - from.y) * right.y < 0
  const pageId = state.pageId ?? state.hover?.page.pageId
  const slot = pageId ? context.stack.byId.get(pageId) : undefined
  return slot ? pageToStack(slot, to).x < pageToStack(slot, from).x : to.x < from.x
}

/**
 * The end of a marquee: the session's items inside it selected (window left to right: wholly
 * inside; crossing right to left: touching), Shift adding, as the builder's session.
 */
function marqueeSelect(
  state: PdfSketchState,
  to: Point2,
  event: Extract<PdfToolEvent, { type: 'drag-end' }>,
  context: PdfToolContext,
): PdfSketchStep {
  const from = state.marquee!.from
  const cleared = { ...state, marquee: null }
  const rect = {
    left: Math.min(from.x, to.x),
    right: Math.max(from.x, to.x),
    top: Math.min(from.y, to.y),
    bottom: Math.max(from.y, to.y),
    crossing: marqueeCrossing(state, context, from, to),
  }
  const selection = sketchItemsInRect(sessionOf(state).chains, (point) => point, rect)
  return gripEvent(
    cleared,
    { type: 'select', selection, modifier: event.pointer.shift ? 'add' : 'replace' },
    context,
  )
}

/**
 * The values per segment of each chains a session showed: a tag edit is a session step of the same
 * chains, so Undo and Redo, which bring back an earlier chains object, bring back its values too.
 */
const sidesByChains = new WeakMap<readonly SketchChain[], PdfSketchSides | null>()

/**
 * One event of the session (the tool's events; `finish` and `cancel` are its caller's). A session
 * that saves on close (S6) gives `finished` when the event closed its first loop.
 */
/**
 * A step that placed an Offset, however its distance was set (the bar, two points, the canvas's
 * badge): the distance it used is kept (SOF6). The machine holds it only until the tool ends.
 */
function withOffsetPlaced(
  before: PdfSketchState,
  step: PdfSketchStep,
  context: PdfToolContext,
): PdfSketchStep {
  const was = modifyToolState(before.machine)
  const now = modifyToolState(step.state.machine)
  if (was?.tool !== 'offset' || now?.tool !== 'offset' || now.placed <= was.placed) return step
  return {
    ...step,
    state: { ...step.state, ...offsetDistanceKept(step.state, now.offset, context) },
  }
}

export function reducePdfSketch(
  state: PdfSketchState,
  event: PdfToolEvent,
  context: PdfToolContext,
): PdfSketchStep {
  // A button's hover preview (SCM17, SLP18) lasts until anything else reaches the session.
  if (
    state.pointsHover &&
    !(event.type === 'typed' && event.input.field === SKETCH_POINTS_HOVER_FIELD)
  )
    state = { ...state, pointsHover: null }
  if (state.fixHover && !(event.type === 'typed' && event.input.field === SKETCH_FIX_HOVER_FIELD))
    state = { ...state, fixHover: null }
  if (pdfSketchFollowing(state)) {
    const input = event.type === 'typed' ? event.input : null
    const undo = input?.field === SKETCH_COMMAND_FIELD && input.value === 'undo'
    // Undo takes back the move under way alone; a hover of the bar, Space and Tab leave it.
    if (undo) return { state: pdfSketchFollowCanceled(state) }
    if (
      input &&
      (input.field === SKETCH_POINTS_HOVER_FIELD ||
        input.field === SKETCH_FIX_HOVER_FIELD ||
        input.field === PDF_SPACE_FIELD ||
        input.field === PDF_TAB_FIELD)
    )
      return { state }
    // Not the move's own event (a tool, Finish, a double-click): the grip goes back first.
    // Shift and ⌘/Ctrl on a click only change the selection (SMG3).
    const picks = event.type === 'click' && !!(event.pointer.shift || event.pointer.mod)
    if (event.type === 'double-click' || picks || (input && !isSketchMoveInput(input.field)))
      state = pdfSketchFollowCanceled(state)
  }
  // Esc ends Show issue and the dimming of a refused Finish first (SLP12).
  if (
    event.type === 'escape' &&
    !pdfSketchFollowing(state) &&
    pdfSketchRefusalOf(state) &&
    !machineToolBusy(state.machine)
  )
    return { state: { ...state, refusal: null } }
  const step = withOffsetPlaced(state, reduceWithFolds(state, event, context), context)
  if (!state.saveOnClose || step.finished || !pdfSketchClosesFirstLoop(state, event, step.state))
    return step
  const check = pdfSketchCheck(step.state)
  return check.valid && check.geometry ? { ...step, finished: check.geometry } : step
}

/** The drawing tools whose closing counts for save on close (S6); Arc and Pick lines do not. */
const CLOSING_TOOLS: ReadonlySet<string> = new Set(['chain', 'rectangle', 'circle', 'ellipse'])

/**
 * Whether `event` took a new item's session from nothing to its first closed loop (a Linear's: its
 * first ended line), with no other step in the session's history: no modify tool, grip edit,
 * dimension, Draw offset result or undone step before or in it (so a Redo never saves), a drawing
 * tool's close (Line, Rectangle, Circle, Ellipse), and ⇧ not held at the close (the session then
 * waits for Enter).
 */
export function pdfSketchClosesFirstLoop(
  before: PdfSketchState,
  event: PdfToolEvent,
  after: PdfSketchState,
): boolean {
  const from = before.machine.session
  const to = after.machine.session
  if (before.markupId !== null || !from || !to || from === to) return false
  if ('pointer' in event && event.pointer.shift) return false
  if (!CLOSING_TOOLS.has(before.machine.tool)) return false
  // The Mode: a close in Separate or Add saves. A shape closed in Subtract, or with ⌘/Ctrl held (it
  // flips the Mode for that shape), leaves the session open.
  if (machineRegionModeOffered(before.machine)) {
    if (machineRegionMode(before.machine) === 'subtract') return false
    const held = 'pointer' in event ? !!event.pointer.mod : !!before.machine.regionHeld
    if (held) return false
  }
  const offset = machineDrawOffset(before.machine)
  if (offset.on && offset.distanceMm !== 0) return false
  return (
    from.chains.length === 0 &&
    from.past.length === 0 &&
    from.future.length === 0 &&
    from.dimensions.length === 0 &&
    to.chains.length === 1 &&
    // A Linear has no loop to close: its line ended (not by a change of tool).
    (to.chains[0].closed || (before.kind === 'measure-polylength' && event.type !== 'typed')) &&
    to.past.length === 1 &&
    to.dimensions.length === 0
  )
}

/**
 * Whether a new item's session holds nothing to keep or step back from: no chain, no step of a
 * tool under way, no selection or dimension picked. Escape there ends the drawing tool that runs
 * it (Area, Perimeter, Linear, Draw zone, Polygon), as their click-by-click drawing did.
 */
export function pdfSketchIdle(state: PdfSketchState): boolean {
  const machine = state.machine
  return (
    !machine.session?.chains.length &&
    !machineToolBusy(machine) &&
    !machine.grip.selection.length &&
    !machine.grip.dimensionId &&
    !state.marquee
  )
}

/**
 * Whether Escape has nothing left to step back: a drag, the running tool's points and the tool
 * itself (back to Modify), the marquee, then the selection come first. A new item's session then
 * saves the outlines it holds (`pdfSketchEscapeSaves`) and its empty session ends, an armed drawing
 * tool too (`pdfSketchIdle`). Edit sketch accepts a changed session instead (`reduceEditSketch`,
 * SOF14).
 */
export function pdfSketchEscapeEnds(state: PdfSketchState): boolean {
  // Esc ends Show issue first (SLP12).
  if (pdfSketchRefusalOf(state) && !machineToolBusy(state.machine)) return false
  if (state.foldTool || state.arrowTool || state.arrowEdit) return false
  if (pdfSketchIdle(state)) return true
  const machine = state.machine
  return (
    !state.marquee &&
    !machine.toolState &&
    !machine.grip.drag &&
    !machine.grip.selection.length &&
    !machine.grip.dimensionId
  )
}

/** An event of Connect, Merge points or Close gaps (`SKETCH_POINTS_FIELD`). */
const isPointsEvent = (event: PdfToolEvent): boolean =>
  event.type === 'typed' && event.input.field === SKETCH_POINTS_FIELD

function reduceWithSides(
  state: PdfSketchState,
  event: PdfToolEvent,
  context: PdfToolContext,
): PdfSketchStep {
  const before = state.machine.session
  if (!before) return reduceSketchEvent(state, event, context)
  sidesByChains.set(before.chains, state.sides ?? null)
  const step = reduceSketchEvent(state, event, context)
  const after = step.state.machine.session
  if (!after || after.chains === before.chains) return step
  let sides: PdfSketchSides | null | undefined = step.state.sides
  if (sidesByChains.has(after.chains)) sides = sidesByChains.get(after.chains)
  else if (
    state.tagsEdges &&
    (before.policy.tools as readonly string[]).includes(state.machine.tool) &&
    // Connect's and Close gaps' lines carry no tags; `J` closing the Line tool's chain is that
    // tool's drawing, which does.
    !(isPointsEvent(event) && !pdfSketchLineRuns(state))
  )
    // Segments a drawing tool drew take the chip's tags (as the Area tool's edges).
    sides = withDrawnSegmentTags(sides, before.chains, after.chains, state.edgeTags) ?? sides
  if (sides === step.state.sides) return step
  const { sides: _old, ...rest } = step.state
  return { ...step, state: sides ? { ...rest, sides } : rest }
}

/** The session's folds by its chains, as `sidesByChains`, so session Undo takes a fold back. */
const foldsByChains = new WeakMap<readonly SketchChain[], readonly PdfSketchFold[]>()
/** The session's arrows by its chains, the same way. */
const arrowsByChains = new WeakMap<
  readonly SketchChain[],
  Readonly<Record<string, PdfVaryingArrow>>
>()
/** What the session holds of the surface by its chains, the same way. */
const surfaceByChains = new WeakMap<readonly SketchChain[], PdfSketchSurface>()

/**
 * The Fold tool's snapped point for a sample: the drawing's lines and the session's. No angle snap: a
 * fold ends on the outline, and a ray would hold the cursor off it.
 */
function foldInference(state: PdfSketchState, sample: PdfPagePointer) {
  const pointer = sketchPointer(state, sample)
  const hold = state.foldTool?.hold
  return inferSketchPoint({
    input: pointer.input,
    mmPerPixel: pointer.mmPerPixel,
    start: state.foldTool?.from?.point ?? null,
    targets: pointer.targets,
    ...(hold ? { hold } : {}),
    acquired: pointer.acquired,
    settings: carriedSnapSettings('sketch', pointer as Parameters<typeof carriedSnapSettings>[1]),
    octilinear: false,
  })
}

/**
 * The Slope arrow tool's snapped point, as the Line tool's: from the tail, the angle snap holds the
 * head (Orthogonal, or Shift), and the lines snap along it.
 */
function arrowInference(state: PdfSketchState, sample: PdfPagePointer) {
  const pointer = sketchPointer(state, sample)
  const hold = state.arrowTool?.hold
  return inferSketchPoint({
    input: pointer.input,
    mmPerPixel: pointer.mmPerPixel,
    start: state.arrowTool?.from ?? null,
    targets: pointer.targets,
    ...(hold ? { hold } : {}),
    acquired: pointer.acquired,
    settings: carriedSnapSettings('sketch', pointer as Parameters<typeof carriedSnapSettings>[1]),
  })
}

/** Whether a release lies within a sloppy click of the point its own press placed. */
const releasedOnPress = (at: Point2, pressed: Point2, mmPerPixel: number): boolean =>
  Math.hypot(at.x - pressed.x, at.y - pressed.y) <= SKETCH_TOOL_CLICK_SLOP_PX * mmPerPixel

/** The Fold tool's step, or null for what the session does as usual (Enter's Finish, Undo). */
function foldToolStep(
  state: PdfSketchState,
  tool: PdfSketchFoldTool,
  event: PdfToolEvent,
  context: PdfToolContext,
): PdfSketchStep | null {
  const sampleOf = (pointer: Parameters<typeof pagePointer>[0]) =>
    pagePointer(pointer, context, state.pageId, null, snapRoleOfKind(state.kind))
  const withTool = (next: PdfSketchFoldTool, extra: Partial<PdfSketchState> = {}) => ({
    state: { ...state, ...extra, foldTool: next, error: '' },
  })
  const back = () => {
    const { drag: _press, ...rest } = tool
    return withTool({ ...rest, from: null })
  }
  switch (event.type) {
    case 'move':
    case 'drag': {
      if (event.type === 'move' && event.pointer.left)
        return withTool({ ...tool, live: null, inference: null }, { hover: null })
      const sample = sampleOf(event.pointer)
      if (!sample) return withTool({ ...tool, live: null, inference: null }, { hover: null })
      const inference = foldInference(state, sample)
      return withTool(
        { ...tool, live: inference.point, inference, hold: inference.hold },
        { hover: sample },
      )
    }
    case 'click': {
      const sample = sampleOf(event.pointer)
      if (!sample)
        return { state: { ...state, error: OFF_PAGES_MESSAGE }, error: OFF_PAGES_MESSAGE }
      const session = sessionOf(state)
      const { point } = foldInference(state, sample)
      const pick = foldPickOf(
        pdfSketchHitAt(session.chains, point, sample.mmPerPixel) ??
          pdfSketchHitAt(session.chains, sample.point, sample.mmPerPixel),
        session.chains,
      )
      const refused = (error: string) => ({
        state: { ...state, hover: sample, error },
        error,
      })
      if ('error' in pick) return refused(pick.error)
      if (!tool.from) return withTool({ ...tool, from: pick }, { hover: sample })
      const added = withSketchFold(session.chains, state.folds, tool.from, pick, newIdOf(context))
      if ('error' in added) return refused(added.error)
      foldsByChains.set(session.chains, state.folds ?? [])
      const applied = coreSessionApply(
        PLAIN_SKETCH_LAYER,
        session,
        added.chains,
        session.lastPickChainId,
      )
      if (applied.refusedStep) return { state: { ...state, hover: sample } }
      return withTool(
        { ...tool, from: null },
        { hover: sample, folds: added.folds, machine: { ...state.machine, session: applied } },
      )
    }
    case 'drag-start': {
      // A press with some travel, as the Line tool's: the press is one end, the release the other.
      if (tool.from) return withTool({ ...tool, drag: 'pressed' })
      const placed = foldToolStep(state, tool, { type: 'click', pointer: event.pointer }, context)
      const after = placed?.state.foldTool
      return placed && after?.from
        ? { ...placed, state: { ...placed.state, foldTool: { ...after, drag: 'placed' } } }
        : placed
    }
    case 'drag-end': {
      // Escape during the drag dropped it (or the press was refused): the release places nothing.
      if (!tool.drag) return { state }
      const { drag, ...rest } = tool
      const released = { ...state, foldTool: rest }
      const sample = sampleOf(event.pointer)
      if (
        drag === 'placed' &&
        tool.from &&
        (!sample || releasedOnPress(sample.point, tool.from.point, sample.mmPerPixel))
      )
        return { state: released }
      return foldToolStep(released, rest, { type: 'click', pointer: event.pointer }, context)
    }
    case 'double-click':
    case 'step-forward':
      return { state }
    case 'step-back':
      return tool.from ? back() : { state }
    case 'enter':
      return tool.from ? back() : null
    case 'escape': {
      if (tool.from) return back()
      const { foldTool: _gone, ...rest } = state
      return { state: { ...rest, error: '' } }
    }
    case 'typed':
      return tool.from && event.input.field === SKETCH_COMMAND_FIELD && event.input.value === 'undo'
        ? back()
        : null
    default:
      return null
  }
}

/** The session with `arrows`, as one step of its Undo; `extra` goes with them. */
function arrowsApplied(
  state: PdfSketchState,
  arrows: Readonly<Record<string, PdfVaryingArrow>>,
  extra: Partial<PdfSketchState> = {},
): PdfSketchStep {
  const session = sessionOf(state)
  foldsByChains.set(session.chains, state.folds ?? [])
  arrowsByChains.set(session.chains, state.arrows ?? {})
  const applied = coreSessionApply(
    PLAIN_SKETCH_LAYER,
    session,
    session.chains,
    session.lastPickChainId,
  )
  if (applied.refusedStep) return { state }
  return {
    state: {
      ...state,
      ...extra,
      arrows,
      machine: { ...state.machine, session: applied },
      error: '',
    },
  }
}

/** What the bar's arrow fields send (VF39): written to the session, saved by Finish. */
function arrowValuesStep(
  state: PdfSketchState,
  input: PdfSketchArrowInput,
  context: PdfToolContext,
): PdfSketchStep {
  const edit = state.arrowEdit
  const arrow = edit && state.arrows?.[edit.fieldId]
  if (!edit || !arrow || 'finish' in input) return { state }
  const { arrowEdit: _edit, ...closed } = state
  if ('pick' in input) {
    const { pick: _pick, ...rest } = edit
    return { state: { ...state, arrowEdit: input.pick ? { ...rest, pick: input.pick } : rest } }
  }
  if ('redraw' in input)
    return {
      state: {
        ...setMode(closed, 'modify', context).state,
        arrowTool: newArrowTool(edit.fieldId),
        error: '',
      },
    }
  if ('remove' in input) {
    const { [edit.fieldId]: _gone, ...others } = state.arrows ?? {}
    return arrowsApplied(closed, others)
  }
  const markup = context.document.records.markups.find((item) => item.id === state.markupId)
  const scale =
    markup && isMeasurementMarkup(markup) ? measurementScale(context.document, markup) : null
  const next = changedArrow(arrow, input, scale?.ratio ?? null)
  if ('refusal' in next) return { state: { ...state, error: next.refusal }, error: next.refusal }
  // A neighbour's click ends the pick; a typed value leaves it to the row, which still has the focus.
  const linked = 'value' in input && typeof input.value === 'object' && input.value !== null
  const { pick: _pick, ...rest } = edit
  return arrowsApplied(
    state,
    { ...state.arrows, [edit.fieldId]: next },
    linked ? { arrowEdit: rest } : {},
  )
}

/** How near a drawn arrow, and a point of the outline that takes the click first (CSS px). */
const ARROW_CLICK_PX = 6
const ARROW_CLICK_POINT_PX = 8

/** A click on a drawn arrow, with Modify at rest, shows its fields (VF39); null for anything else. */
function arrowClickStep(
  state: PdfSketchState,
  event: PdfToolEvent,
  context: PdfToolContext,
): PdfSketchStep | null {
  const { machine } = state
  if (event.type !== 'click' || machine.toolState || modifyToolState(machine)) return null
  if (dimensionToolState(machine) || !Object.keys(state.arrows ?? {}).length) return null
  if (pdfSketchMode(state) !== 'modify') return null
  const sample = pagePointer(event.pointer, context, state.pageId, null, snapRoleOfKind(state.kind))
  if (!sample) return null
  const { point, mmPerPixel } = sample
  const onPoint = machine.session?.chains.some((chain) =>
    chain.vertices.some(
      (vertex) =>
        Math.hypot(vertex.x - point.x, vertex.y - point.y) <= ARROW_CLICK_POINT_PX * mmPerPixel,
    ),
  )
  const fieldId = onPoint ? null : sketchArrowAt(state.arrows, point, ARROW_CLICK_PX * mmPerPixel)
  if (!fieldId) return null
  return {
    state: {
      ...state,
      arrowEdit: { fieldId, focus: (state.arrowEdit?.focus ?? 0) + 1 },
      hover: sample,
      error: '',
    },
  }
}

/** The Slope arrow tool's step, as `foldToolStep`; null for what the session does as usual. */
function arrowToolStep(
  state: PdfSketchState,
  tool: PdfSketchArrowTool,
  event: PdfToolEvent,
  context: PdfToolContext,
): PdfSketchStep | null {
  const sampleOf = (pointer: Parameters<typeof pagePointer>[0]) =>
    pagePointer(pointer, context, state.pageId, null, snapRoleOfKind(state.kind))
  const withTool = (next: PdfSketchArrowTool, extra: Partial<PdfSketchState> = {}) => ({
    state: { ...state, ...extra, arrowTool: next, error: '' },
  })
  const back = () => {
    const { drag: _press, ...rest } = tool
    return withTool({ ...rest, from: null })
  }
  switch (event.type) {
    case 'move':
    case 'drag': {
      if (event.type === 'move' && event.pointer.left)
        return withTool({ ...tool, live: null, inference: null }, { hover: null })
      const sample = sampleOf(event.pointer)
      if (!sample) return withTool({ ...tool, live: null, inference: null }, { hover: null })
      const inference = arrowInference(state, sample)
      return withTool(
        { ...tool, live: inference.point, inference, hold: inference.hold },
        { hover: sample },
      )
    }
    case 'click': {
      const sample = sampleOf(event.pointer)
      if (!sample)
        return { state: { ...state, error: OFF_PAGES_MESSAGE }, error: OFF_PAGES_MESSAGE }
      const { point } = arrowInference(state, sample)
      if (!tool.from) return withTool({ ...tool, from: point }, { hover: sample })
      const drawn = withSketchArrow(state.arrows, tool.fieldId, tool.from, point)
      if ('error' in drawn) {
        return { state: { ...state, hover: sample, error: drawn.error }, error: drawn.error }
      }
      const { arrowTool: _done, ...rest } = state
      return arrowsApplied({ ...rest, hover: sample }, drawn.arrows, {
        arrowEdit: { fieldId: tool.fieldId, focus: 1 },
      })
    }
    case 'drag-start': {
      // A press with some travel, as the Line tool's: the press is the tail, the release the head.
      if (tool.from) return withTool({ ...tool, drag: 'pressed' })
      const placed = arrowToolStep(state, tool, { type: 'click', pointer: event.pointer }, context)
      const after = placed?.state.arrowTool
      return placed && after?.from
        ? { ...placed, state: { ...placed.state, arrowTool: { ...after, drag: 'placed' } } }
        : placed
    }
    case 'drag-end': {
      // Escape during the drag dropped it: the release places nothing.
      if (!tool.drag) return { state }
      const { drag, ...rest } = tool
      const released = { ...state, arrowTool: rest }
      const sample = sampleOf(event.pointer)
      if (
        drag === 'placed' &&
        tool.from &&
        (!sample || releasedOnPress(sample.point, tool.from, sample.mmPerPixel))
      )
        return { state: released }
      return arrowToolStep(released, rest, { type: 'click', pointer: event.pointer }, context)
    }
    case 'double-click':
    case 'step-forward':
      return { state }
    case 'step-back':
      return tool.from ? back() : { state }
    case 'enter':
      return tool.from ? back() : null
    case 'escape': {
      if (tool.from) return back()
      const { arrowTool: _gone, ...rest } = state
      return { state: { ...rest, error: '' } }
    }
    case 'typed':
      if (event.input.field === SKETCH_ARROW_FIELD)
        return withTool({ ...newArrowTool(String(event.input.value)) })
      return tool.from && event.input.field === SKETCH_COMMAND_FIELD && event.input.value === 'undo'
        ? back()
        : null
    default:
      return null
  }
}

/** The field a Slope arrow is drawn on from the Draw field: the first without one, else the first. */
function arrowFieldOf(state: PdfSketchState): string | null {
  const ids = state.surface?.fieldIds ?? []
  // The arrow whose fields show is the one drawn again.
  if (state.arrowEdit && ids.includes(state.arrowEdit.fieldId)) return state.arrowEdit.fieldId
  return ids.find((id) => !state.arrows?.[id]) ?? ids[0] ?? null
}

/** Whether the session's Fold tool is on: an area that varies or has folds (VF4), not arrows only. */
export const pdfSketchFoldsLive = (state: PdfSketchState): boolean =>
  !!state.surface && !state.surface.arrowsOnly

/**
 * The Fold and Slope arrow tools and the session's folds and arrows around its other steps: the Draw
 * field starts and leaves a tool, and a step that returns to earlier chains (Undo, Redo) returns to
 * their folds and arrows.
 */
function reduceWithFolds(
  state: PdfSketchState,
  event: PdfToolEvent,
  context: PdfToolContext,
): PdfSketchStep {
  const before = state.machine.session
  if (!before || !state.surface) return reduceWithSides(state, event, context)
  let current = state
  if (event.type === 'typed') {
    const { field, value } = event.input
    if (field === SKETCH_ARROW_VALUES) {
      const input = readSketchArrowInput(value)
      return input ? arrowValuesStep(state, input, context) : { state }
    }
    if (field === SKETCH_EDGE_POINTS_FIELD) return edgePointsChanged(state, value, context)
    if (field === SKETCH_EDGE_VARIES_FIELD) return edgeVariesChanged(state, value, context)
    const { foldTool: _fold, arrowTool: _arrow, arrowEdit: _edit, ...plain } = state
    if (field === SKETCH_MODE_FIELD && value === SKETCH_FOLD_MODE && pdfSketchFoldsLive(state)) {
      const modify = setMode(plain, 'modify', context).state
      return { state: { ...modify, foldTool: newFoldTool(), error: '' } }
    }
    const arrowField =
      field === SKETCH_MODE_FIELD && value === SKETCH_ARROW_MODE ? arrowFieldOf(state) : null
    if (arrowField) {
      const modify = setMode(plain, 'modify', context).state
      return { state: { ...modify, arrowTool: newArrowTool(arrowField), error: '' } }
    }
    if (field === SKETCH_MODE_FIELD || field === SKETCH_MODIFY_FIELD) current = plain
  }
  if (current.foldTool) {
    const step = foldToolStep(current, current.foldTool, event, context)
    if (step) return step
  }
  if (current.arrowTool) {
    const step = arrowToolStep(current, current.arrowTool, event, context)
    if (step) return step
  }
  if (!current.foldTool && !current.arrowTool && !pdfSketchFollowing(current)) {
    if (event.type === 'escape' && current.arrowEdit) {
      const { arrowEdit: _closed, ...rest } = current
      return { state: { ...rest, error: '' } }
    }
    const step = arrowClickStep(current, event, context)
    if (step) return step
  }
  foldsByChains.set(before.chains, current.folds ?? [])
  arrowsByChains.set(before.chains, current.arrows ?? {})
  if (current.surface) surfaceByChains.set(before.chains, current.surface)
  const step = reduceWithSides(current, event, context)
  const after = step.state.machine.session
  if (!after || after.chains === before.chains) return step
  const folds = foldsByChains.get(after.chains)
  const arrows = arrowsByChains.get(after.chains)
  const surface = surfaceByChains.get(after.chains)
  return folds || arrows || surface
    ? {
        ...step,
        state: {
          ...step.state,
          ...(folds ? { folds } : {}),
          ...(arrows ? { arrows } : {}),
          ...(surface ? { surface } : {}),
        },
      }
    : step
}

/**
 * A click on a node or a move grip with the mouse: its move starts, and the next click places it. A
 * finger or pen, and Shift, only select.
 */
const startsFollow = (
  hit: SketchGripHit,
  pointer: { pointerType?: string },
  modifier: SketchSelectionModifier,
): boolean =>
  (hit.kind === 'vertex' || hit.kind === 'move') && modifier === 'replace' && !pointer.pointerType

/** An event while a clicked grip follows the pointer; null for what the session does as usual. */
function followStep(
  state: PdfSketchState,
  event: PdfToolEvent,
  sampleOf: (pointer: PdfToolPointer) => PdfPagePointer | null,
  context: PdfToolContext,
): PdfSketchStep | null {
  switch (event.type) {
    // A press that travels carries the grip on, and its release places it as a click does.
    case 'drag-start':
      return { state }
    case 'click':
    case 'drag-end': {
      // The second click of a double-click on the grip is no destination a pixel away: the
      // `double-click` that comes after it does what it does on a line.
      if (event.type === 'click' && (event.presses ?? 1) > 1)
        return { state: pdfSketchFollowCanceled(state) }
      const sample = sampleOf(event.pointer)
      if (!sample) return { state }
      return gripEvent(state, { type: 'place', pointer: sketchPointer(state, sample) }, context, {
        hover: sample,
      })
    }
    case 'enter':
      return gripEvent(state, { type: 'place' }, context)
    case 'escape':
      return { state: pdfSketchFollowCanceled(state) }
    default:
      return null
  }
}

function reduceSketchEvent(
  state: PdfSketchState,
  event: PdfToolEvent,
  context: PdfToolContext,
): PdfSketchStep {
  const machine = state.machine
  const sampleOf = (pointer: Parameters<typeof pagePointer>[0]) =>
    pagePointer(pointer, context, state.pageId, null, snapRoleOfKind(state.kind))
  if (pdfSketchFollowing(state)) {
    const step = followStep(state, event, sampleOf, context)
    if (step) return step
  }
  if (event.type === 'typed' && machine.grip.drag && isSketchMoveInput(event.input.field)) {
    const move = sketchMoveEventOf(machine.grip, event.input)
    return move ? gripEvent(state, move, context) : { state }
  }
  /** The selected lines' move grips take a press in Modify with no tool running. */
  const gripped = machine.toolState ? [] : machine.grip.selection
  /** A new measurement takes the page of its first point. */
  const onPage = (sample: PdfPagePointer): Partial<PdfSketchState> =>
    state.pageId ? { hover: sample } : { hover: sample, pageId: sample.page.pageId }
  switch (event.type) {
    case 'move':
    case 'drag': {
      // The pointer left the view: no hover (what a press takes) stays behind.
      if (event.type === 'move' && event.pointer.left)
        return state.hover ? { state: { ...state, hover: null } } : { state }
      const sample = sampleOf(event.pointer)
      if (!sample) return { state: { ...state, hover: null } }
      if (state.marquee && event.type === 'drag')
        return {
          state: { ...state, hover: sample, marquee: { ...state.marquee, to: sample.point } },
        }
      const pointer = sketchPointer(state, sample)
      if (machine.grip.drag)
        return gripEvent(state, { type: 'move', pointer }, context, { hover: sample })
      if (machine.toolState)
        return toolEvent(state, { type: 'move', pointer }, context, { hover: sample })
      return { state: { ...state, hover: sample } }
    }
    case 'drag-start': {
      const sample = sampleOf(event.pointer)
      if (!sample) return { state }
      const pointer = sketchPointer(state, sample)
      const hit = pdfSketchHitAt(sessionOf(state).chains, sample.point, sample.mmPerPixel, gripped)
      // From empty space in Modify or a modify tool's selection step: a window or crossing.
      const marquee = { hover: sample, marquee: { from: sample.point, to: sample.point } }
      if (machine.toolState)
        return machineSelecting(machine)
          ? { state: { ...state, ...(hit ? { hover: sample } : marquee) } }
          : toolEvent(state, { type: 'drag-start', pointer }, context, onPage(sample))
      if (!hit) return { state: { ...state, ...marquee } }
      // The machine drags it from `sketchDragStartPx` of the press on; released nearer, it is a click.
      const modifier = modifierOf(sample)
      const follow = startsFollow(hit, event.pointer, modifier)
      return gripEvent(
        state,
        {
          type: 'down',
          hit,
          pointer,
          modifier,
          dragPx: dragThresholdPx(
            event.pointer.pointerType,
            INTERACTION_DEFAULTS.sketchDragStartPx,
          ),
          ...(follow ? { follow } : {}),
        },
        context,
        { hover: sample },
      )
    }
    case 'drag-end': {
      const sample = sampleOf(event.pointer)
      if (state.marquee)
        return marqueeSelect(state, sample?.point ?? state.marquee.to, event, context)
      if (machine.grip.drag)
        return gripEvent(
          state,
          sample ? { type: 'up', pointer: sketchPointer(state, sample) } : { type: 'up' },
          context,
        )
      if (!sample) return { state }
      if (machine.toolState && !machineSelecting(machine))
        return toolEvent(
          state,
          { type: 'drag-end', pointer: sketchPointer(state, sample) },
          context,
          onPage(sample),
        )
      return reducePdfSketch(state, { type: 'click', pointer: event.pointer }, context)
    }
    case 'click': {
      const sample = sampleOf(event.pointer)
      if (!sample)
        return { state: { ...state, error: OFF_PAGES_MESSAGE }, error: OFF_PAGES_MESSAGE }
      const session = sessionOf(state)
      const hit = () => pdfSketchHitAt(session.chains, sample.point, sample.mmPerPixel, gripped)
      if (machine.toolState && machineSelecting(machine)) {
        const at = hit()
        if (!at) return { state: { ...state, hover: sample } }
        return gripEvent(
          state,
          {
            type: 'down',
            hit: at,
            pointer: sketchPointer(state, sample),
            modifier: modifierOf(sample),
          },
          context,
          { hover: sample },
        )
      }
      if (machine.toolState)
        return toolEvent(
          state,
          { type: 'click', pointer: sketchPointer(state, sample), detail: event.detail ?? 1 },
          context,
          onPage(sample),
        )
      // ⌘/Ctrl click on a point or a line.
      if (sample.mod) return sketchNodeClick(state, sample, context)
      const at = hit()
      if (at) {
        const modifier = modifierOf(sample)
        if (startsFollow(at, event.pointer, modifier)) {
          const pointer = sketchPointer(state, sample)
          const down = gripEvent(
            state,
            {
              type: 'down',
              hit: at,
              pointer,
              modifier,
              dragPx: dragThresholdPx(
                event.pointer.pointerType,
                INTERACTION_DEFAULTS.sketchDragStartPx,
              ),
              follow: true,
            },
            context,
            { hover: sample },
          )
          return gripEvent(down.state, { type: 'up', pointer }, context)
        }
        const picked =
          at.kind === 'vertex'
            ? { kind: 'vertex' as const, chainId: at.chainId, vertexId: at.vertexId }
            : { kind: 'segment' as const, chainId: at.chainId, startVertexId: at.startVertexId }
        return gripEvent(state, { type: 'select', selection: [picked], modifier }, context, {
          hover: sample,
        })
      }
      const dimension = pdfSketchDimensionAt(session, sample.point, sample.mmPerPixel)
      if (dimension)
        return {
          state: {
            ...state,
            hover: sample,
            machine: machineSelectDimension(machine, dimension, modifierOf(sample)),
            error: '',
          },
        }
      const cleared = gripEvent(state, { type: 'select', selection: [] }, context, {
        hover: sample,
      })
      return {
        ...cleared,
        state: { ...cleared.state, machine: machineSelectDimension(cleared.state.machine, null) },
      }
    }
    case 'step-back':
      // Backspace and Delete take the running Line's last point.
      return pdfSketchLineRuns(state) ? toolEvent(state, { type: 'step-back' }, context) : { state }
    case 'step-forward':
      return { state }
    case 'double-click':
      // While a drawing tool runs a double-click still ends its chain (SCM15).
      if (machine.toolState && !machineSelecting(machine))
        return toolEvent(state, { type: 'double-click' }, context)
      return loopSelect(state, context)
    case 'enter': {
      const tool = machine.toolState
      if (tool && Object.keys(heldTyped(machine)).length)
        return toolEvent(state, { type: 'enter' }, context)
      const closed = closeOutline(state, context)
      if (closed) return closed
      if (tool && (machineToolBusy(machine) || machineSelecting(machine)))
        return toolEvent(state, { type: 'enter' }, context)
      return finishPdfSketch(state)
    }
    case 'escape': {
      if (state.marquee) return { state: { ...state, marquee: null } }
      // A new item's session (Area, Perimeter, Linear, Polygon, Draw zone): Escape takes the
      // running Line's last point, as Backspace. A drag in progress and a held typed value still go
      // first, through the tool's own Escape.
      if (
        state.saveOnClose &&
        pdfSketchLineRuns(state) &&
        !machine.grip.drag &&
        !(machine.toolState as { drag?: unknown }).drag &&
        !Object.keys(heldTyped(machine)).length
      )
        return toolEvent(state, { type: 'step-back' }, context)
      const step = PLAIN_SKETCH_MACHINE.machineEscape(machine, machineContext(state, context))
      return withMachine(state, step)
    }
    case 'typed':
      return typed(state, event.input, context)
    // The bar's Discard points: the open outline goes, the tool stays.
    case 'drop-draft':
      return dropOpenOutline(state)
    case 'finish':
    case 'cancel':
      return { state, done: true }
  }
}

// ── Preview ──────────────────────────────────────────────────────────────────────────────────

/** The sketch plane of a PDF page: page mm as they are (the badges' anchors). */
const PAGE_PLANE: SketchPlane = Object.freeze({
  kind: 'plan',
  toWorld: (p: Point2, lift = 0) => [p.x, p.y, lift] as [number, number, number],
  fromWorld: (w: readonly number[]) => ({ x: w[0], y: w[1] }),
  normal: [0, 0, 1],
  origin: [0, 0, 0],
  axisX: [1, 0, 0],
  axisY: [0, 1, 0],
}) as unknown as SketchPlane

const DRAFT = { id: 'pdf-tool-draft', author: '', now: '' }
/**
 * What a press under the pointer takes now, as the preview shows it (`sketchHoverOf`): in Modify
 * with no tool running (the selected lines' move grips too) and in a modify tool's selection step;
 * none while a drawing tool is armed, a grip drags or a marquee is drawn, or off the page.
 */
export function pdfSketchHoverOf(
  state: Pick<PdfSketchState, 'hover' | 'machine' | 'marquee'>,
  chains: readonly SketchChain[],
  pageId: string,
): SketchHover | null {
  const hover = state.hover
  const machine = state.machine
  if (!hover || hover.page.pageId !== pageId || machine.grip.drag || state.marquee) return null
  if (!machineSelecting(machine)) return null
  const gripped = machine.toolState ? [] : machine.grip.selection
  return sketchHoverOf(
    pdfSketchHitAt(chains, hover.point, hover.mmPerPixel, gripped),
    !!machine.toolState,
  )
}

/** A segment's colour by its state (`PDF_SKETCH_LOOK`, the paper values of the scene's). */
export const pdfSketchSegmentColor = (selected: boolean, hovered: boolean): string =>
  sketchMarkColor(sketchMarkState(selected, hovered), PDF_SKETCH_MARK_COLORS)

const PDF_SKETCH_MARK_COLORS = Object.freeze({
  sketchEdit: PDF_SKETCH_LOOK.line,
  hover: PDF_SKETCH_LOOK.hover,
  selection: PDF_SKETCH_LOOK.selection,
  selectionHover: PDF_SKETCH_LOOK.selectionHover,
})

/** A vertex marker's role by its state. */
const pdfSketchNodeRole = (selected: boolean, hovered: boolean): PdfToolMarker['role'] =>
  selected ? (hovered ? 'selected-hovered' : 'selected') : hovered ? 'hovered' : 'edit'

/** Id of the preview's hovered segment. */
export const PDF_SKETCH_HOVER_DRAFT = 'pdf-tool-draft-hover'
/** Id prefix of the preview's offending segments (the live check, A3). */
export const PDF_SKETCH_INVALID_DRAFT = 'pdf-tool-draft-invalid'
/** Id prefix of the preview's dashed lines of a hovered Connect, Close gaps or Fix (SCM17, SLP18). */
export const PDF_SKETCH_POINTS_DRAFT = 'pdf-tool-draft-points'
/** Id prefix of a hovered Fix's removed lines (struck in red) and trimmed parts (dashed red). */
export const PDF_SKETCH_FIX_DRAFT = 'pdf-tool-draft-fix'
/** The rest of the sketch while a refused Finish's problems are highlighted (SLP1). */
export const PDF_SKETCH_DIMMED_OPACITY = 0.3
/** Id of the preview's measurement, drawn for its label only. */
export const PDF_SKETCH_MEASURE_DRAFT = 'pdf-tool-draft-measure'
/**
 * The offending segments' color: the scene's `warning`, which decision 19 keeps for invalid points
 * and segments while drawing (its light value; the preview is drawn on paper in both themes).
 */
export const PDF_SKETCH_ERROR_COLOR = PDF_SKETCH_LOOK.warning

/**
 * The session's pen: the builder's sketch magenta, solid, no fill, whatever the markup's own style;
 * the loops' light fill is drawn on its own (`PdfToolPreview.fills`).
 */
export const PDF_SKETCH_LINE_STYLE: Readonly<PdfMarkupStyle> = Object.freeze({
  strokeColor: PDF_SKETCH_LOOK.line,
  fillColor: null,
  opacity: 1,
  fillOpacity: 1,
  lineWidthMm: PDF_SKETCH_LOOK.lineWidthMm,
  linePattern: 'solid',
})

/** What a step would show of the measurement: the caller's markup on `geometry`, or null. */
export type PdfSketchMeasureOf = (geometry: PdfMarkupGeometry, pageId: string) => PdfMarkup | null

/** How the preview draws the working chains. */
export interface PdfSketchPreviewOptions {
  /**
   * A style over the session's pen for a chain (a clip's mask: dashed), or null. A `fillColor`
   * fills the chain's loop on its own at `PDF_SKETCH_LOOK.fillOpacity` and leaves it out of the
   * session's fill.
   */
  chainStyle?(chain: SketchChain): Partial<PdfMarkupStyle> | null
  /** Whether the valid sketch's loops are filled; default true (a clip's outline is not). */
  fill?: boolean
  /**
   * The width a working line stands for (a Linear band's pieces, a ring each), or null: drawn in
   * the session's light fill under the pen, for the running tool's line too.
   */
  bandOf?(line: readonly Point2[], pageId: string): readonly Point2[][] | null
}

export function pdfSketchPreview(
  state: PdfSketchState,
  context: PdfToolContext,
  measureOf: PdfSketchMeasureOf,
  options: PdfSketchPreviewOptions = {},
): PdfToolPreview | null {
  const session = state.machine.session
  const pageId = state.pageId ?? state.hover?.page.pageId ?? null
  if (!session || !pageId) return null
  const machine = state.machine
  // Every line in the session's pen, not the markup's: `look` overrides its colour (the selection,
  // offending segments) or its style (a clip's mask).
  const pen = PDF_SKETCH_LINE_STYLE
  const chains = machineShownPreview(machine) ?? session.chains
  const drafts: PdfMarkup[] = []
  const line = (
    points: Point2[],
    closed: boolean,
    width = 1,
    dashed = false,
    look: { id?: string; color?: string; style?: Partial<PdfMarkupStyle> | null } = {},
  ) => {
    if (points.length < 2) return
    const style: PdfMarkupStyle = {
      ...pen,
      lineWidthMm: pen.lineWidthMm * width,
      ...(dashed ? { linePattern: 'dashed' as const } : {}),
      ...(look.color ? { strokeColor: look.color } : {}),
      ...look.style,
      fillColor: null,
    }
    drafts.push(
      markupFromDraft(
        closed
          ? { kind: 'polygon', pageId, style, geometry: { points } }
          : { kind: 'polyline', pageId, style, geometry: { points } },
        look.id ? { ...DRAFT, id: look.id } : DRAFT,
      ),
    )
  }
  const segmentPoints = (segment: CurveSegment) =>
    previewPolyline(
      [
        {
          id: 'a',
          x: segment.start.x,
          y: segment.start.y,
          ...(segment.curve ? { curve: segment.curve } : {}),
        },
        { id: 'b', x: segment.end.x, y: segment.end.y },
      ],
      false,
    )
  // The measurement as Finish would save it, for its value and label only (Q3): without the
  // condition's pen and fill, which the session's own replace.
  const check = chains === session.chains ? pdfSketchCheck(state) : checkOf(state, chains)
  let measure: PdfMarkup | null = null
  if (check.valid && check.geometry) {
    measure = measureOf(check.geometry, pageId)
    if (measure) drafts.push(labelOnlyDraft(measure))
  }
  // The loops' light fill (S2), below the lines: the valid sketch's closed chains as one region
  // (as the builder fills only valid loops), and each chain with a fill of its own (a clip's mask).
  const fills: PdfToolFill[] = []
  const filled: Point2[][] = []
  const own = new Map<string, Point2[][]>()
  const chainStyles = new Map<string, Partial<PdfMarkupStyle> | null>()
  for (const chain of chains) {
    const chainStyle = options.chainStyle?.(chain) ?? null
    chainStyles.set(chain.id, chainStyle)
    if (!chain.closed || chain.vertices.length < 3) continue
    const ring = previewPolyline(chain.vertices, false)
    if (chainStyle?.fillColor)
      own.set(chainStyle.fillColor, [...(own.get(chainStyle.fillColor) ?? []), ring])
    else filled.push(ring)
  }
  if ((options.fill ?? true) && check.valid && filled.length)
    fills.push({ rings: filled, color: PDF_SKETCH_LOOK.fill, opacity: PDF_SKETCH_LOOK.fillOpacity })
  for (const [color, rings] of own)
    fills.push({ rings, color, opacity: PDF_SKETCH_LOOK.fillOpacity })
  // A fill each: the fill layer is even-odd, and a band's pieces may overlap at a sharp corner.
  const band = (points: readonly Point2[]) => {
    if (points.length < 2) return
    for (const ring of options.bandOf?.(points, pageId) ?? [])
      fills.push({
        rings: [[...ring]],
        color: PDF_SKETCH_LOOK.fill,
        opacity: PDF_SKETCH_LOOK.fillOpacity,
      })
  }
  // After a refused Finish (SLP1): the problems' segments highlighted, the rest drawn faded.
  const focus = chains === session.chains ? pdfSketchIssueFocus(state, check) : null
  const dimmed = focus ? { opacity: PDF_SKETCH_DIMMED_OPACITY } : null
  for (const chain of chains) {
    const points = previewPolyline(chain.vertices, false)
    const chainStyle = chainStyles.get(chain.id) ?? null
    line(points, chain.closed, 1, false, {
      style: dimmed ? { ...chainStyle, ...dimmed } : chainStyle,
    })
    band(chain.closed ? previewPolyline(chain.vertices, true) : points)
  }
  // The live check's offending segments, heavier in the error color (A3); only the problems' own
  // after a refused Finish (SLP1).
  ;(focus ?? check.offending).forEach((ref, index) => {
    const chain = chains.find((c) => c.id === ref.chainId)
    const segment = chain && chainSegments(chain).find((s) => s.startVertexId === ref.startVertexId)
    if (segment)
      line(segmentPoints(segment), false, 2, false, {
        id: `${PDF_SKETCH_INVALID_DRAFT}:${index}`,
        color: PDF_SKETCH_LOOK.warning,
      })
  })
  // What a press takes under the pointer (`src/editor/sketch/hover-look.ts`): in Modify and in a
  // modify tool's selection step, as the press reads it (`pdfSketchHitAt`).
  const hovered = pdfSketchHoverOf(state, chains, pageId)
  // The nodes: the builder's round pink handles; selected, hovered, and selected and hovered nodes
  // in the selection, hover and darker selection blues; loose ends in the warning colour. The
  // selection's segments in the selection colour at the builder's active width.
  const selectedVertices = new Set(
    machine.grip.selection.flatMap((item) =>
      item.kind === 'vertex' ? [`${item.chainId}\u0000${item.vertexId}`] : [],
    ),
  )
  const markers: PdfToolMarker[] = chains.flatMap((c) =>
    c.vertices.map((v) => ({
      at: { x: v.x, y: v.y },
      role: pdfSketchNodeRole(
        selectedVertices.has(`${c.id}\u0000${v.id}`),
        sketchHoversVertex(hovered, c.id, v.id),
      ),
    })),
  )
  for (const at of check.looseEnds) markers.push({ at: { x: at.x, y: at.y }, role: 'loose' })
  // A hovered Connect, Merge points or Close gaps (SCM16, SCM17): the new lines dashed in the pen's
  // magenta, the nodes where they land as hovered rings.
  const points = chains === session.chains ? pdfSketchPointsPreview(state, check) : null
  points?.lines.forEach((ends, index) =>
    line(ends, false, 1, true, { id: `${PDF_SKETCH_POINTS_DRAFT}:${index}` }),
  )
  for (const at of points?.rings ?? []) markers.push({ at, role: 'hovered' })
  // A hovered Fix (SLP18): new lines dashed in the pen's magenta, merges and joins as hovered rings,
  // removed lines struck in red, trimmed parts dashed red.
  const fix = chains === session.chains ? pdfSketchFixPreview(state) : null
  if (fix) {
    fix.lines.forEach(([a, b], index) =>
      line([plainPoint(a), plainPoint(b)], false, 1, true, {
        id: `${PDF_SKETCH_POINTS_DRAFT}:fix:${index}`,
      }),
    )
    fix.removed.forEach((removed, index) =>
      line(removed.map(plainPoint), false, 2, false, {
        id: `${PDF_SKETCH_FIX_DRAFT}:removed:${index}`,
        color: PDF_SKETCH_LOOK.warning,
      }),
    )
    fix.trimmed.forEach(([a, b], index) =>
      line([plainPoint(a), plainPoint(b)], false, 2, true, {
        id: `${PDF_SKETCH_FIX_DRAFT}:trimmed:${index}`,
        color: PDF_SKETCH_LOOK.warning,
      }),
    )
    for (const at of fix.rings) markers.push({ at: plainPoint(at), role: 'hovered' })
  }
  for (const item of machine.grip.selection) {
    if (item.kind === 'vertex') continue
    // The hovered one is drawn below, in the darker blue.
    if (sketchHoversSegment(hovered, item.chainId, item.startVertexId)) continue
    const chain = chains.find((c) => c.id === item.chainId)
    const segment =
      chain && chainSegments(chain).find((s) => s.startVertexId === item.startVertexId)
    if (segment)
      line(segmentPoints(segment), false, PDF_SKETCH_LOOK.activeWidth, false, {
        color: pdfSketchSegmentColor(true, false),
      })
  }
  // The move grips of the selected lines, faint on a hovered one, in Modify with no tool running.
  const moveGrips =
    !machine.toolState && !state.foldTool && !state.arrowTool && !state.marquee
      ? (mmPerPixel: number) => sketchMoveGripMarks(chains, machine.grip, hovered, mmPerPixel)
      : null
  // The hovered segment: in the hover blue, wider (the darker blue when selected), its length and
  // tags as the title, as an edge of a selected area on the canvas (ET9).
  let title: string | undefined
  const hover = state.hover
  if (hover && hovered?.kind === 'segment') {
    const chain = chains.find((c) => c.id === hovered.chainId)
    const segment =
      chain && chainSegments(chain).find((s) => s.startVertexId === hovered.startVertexId)
    if (segment) {
      const selected = machine.grip.selection.some(
        (item) =>
          item.kind === 'segment' &&
          item.chainId === hovered.chainId &&
          item.startVertexId === hovered.startVertexId,
      )
      line(segmentPoints(segment), false, PDF_SKETCH_LOOK.activeWidth, false, {
        id: PDF_SKETCH_HOVER_DRAFT,
        color: pdfSketchSegmentColor(selected, true),
      })
      if (state.tagsEdges && measure && hasTaggableEdges(measure.kind)) {
        const edge = edgeAt(
          measure as PdfEdgeTagMarkup,
          hover.point,
          SKETCH_HIT_PX * hover.mmPerPixel,
        )
        if (edge) title = edgeHoverTitle(context.document, measure as PdfEdgeTagMarkup, edge)
      }
    }
  }
  const guides: PdfToolPreview['guides'] = []
  let measurements: PdfToolMeasurement[] = []
  let toolBadges: ((mmPerPixel?: number) => PdfToolMeasurement[]) | null = null
  const tool = machine.toolState
  const modify = modifyToolState(machine)
  const dimensionTool = dimensionToolState(machine)
  if (tool && !modify && !dimensionTool) {
    // The running drawing tool: its rubber band (dashed when Draw offset moves the result).
    const offset = drawOffsetPreview(tool, machine.drawOffset)
    for (const dashed of offset?.dashed ?? []) line(dashed, false, 1, true)
    for (const solid of offset?.solid ?? []) {
      line(solid, false)
      band(solid)
    }
    if (!offset) {
      // ⌘/Ctrl held: the shape takes the other Mode, its rubber band dashed.
      const held = machineRegionHeld(machine)
      if (tool.tool === 'chain' && tool.vertices.length) {
        const drawn = previewPolyline(
          tool.live ? [...tool.vertices, { id: 'live', ...tool.live }] : tool.vertices,
          false,
        )
        line(drawn, false, 1, held)
        band(drawn)
      }
      if (tool.tool === 'rectangle' && tool.first && tool.live) {
        const { first, live } = tool
        const corners = [first, { x: live.x, y: first.y }, live, { x: first.x, y: live.y }]
        if (held) line([...corners, first], false, 1, true)
        else line(corners, true)
        band([...corners, first])
      }
      const curve = sketchCurvePreview(tool)
      if (curve?.curve) {
        line(curve.curve, false, 1, held)
        band(curve.curve)
      }
      for (const [a, b] of curve?.lines ?? []) line([a, b], false, 0.5, true)
    }
    if (tool.tool === 'pick') {
      const candidate = activePickCandidate(tool)
      if (candidate) {
        line([candidate.start, candidate.end], false, 2)
        band([candidate.start, candidate.end])
      }
      if (tool.chain) {
        const picked = previewPolyline(tool.chain.vertices, false)
        line(picked, false)
        band(picked)
      }
    }
  }
  if (tool && tool.tool !== SKETCH_DIMENSION_TOOL) {
    const marks = inferenceMarks(
      (tool as { inference?: SketchPointInference | null }).inference ?? null,
      (tool as { live?: Point2 | null }).live ?? null,
    )
    if (marks.cursor) markers.push(marks.cursor)
    guides.push(...marks.guides)
    toolBadges = (mmPerPixel) =>
      sketchMeasurements(tool, PAGE_PLANE, mmPerPixel).flatMap((m) =>
        m.kind === 'length' || m.kind === 'angle' || m.kind === 'factor'
          ? [
              {
                field: m.id,
                label: m.label,
                kind: m.kind,
                value: m.value,
                at: { x: m.anchor[0], y: m.anchor[1] },
                // Drawing tools keep the bare badge.
                ...(isSketchModifyTool(tool.tool)
                  ? {
                      lines: (m.lines ?? []).map((path) => path.map(([x, y]) => ({ x, y }))),
                      locked: !!m.locked,
                    }
                  : {}),
              },
            ]
          : [],
      )
    measurements = toolBadges()
  }
  // A line or node moved by its grip: its badges and axis chip, the way moved and what it snapped to.
  const move = tool ? null : sketchGripMoveView(machine.grip)
  const hud = move ? sketchMoveHud(move) : null
  if (hud) measurements.push(...hud.measurements)
  if (!tool && machine.grip.drag && machine.grip.inference) {
    const { inference } = machine.grip
    const marks = inferenceMarks(inference, inference.point)
    if (marks.cursor?.glyph) markers.push(marks.cursor)
    guides.push(...marks.guides)
  }
  const badgesAt = toolBadges
  const toolBadgeCount = measurements.length
  // Sketch dimensions: as length dimensions of the page (calibrated values), the tool's too.
  const dimensions: SketchDimension[] = [
    ...session.dimensions,
    ...(dimensionTool?.pending ? [dimensionTool.pending, ...dimensionTool.pendingMore] : []),
  ]
  const selected = new Set(machineSelectedDimensionIds(machine))
  const lengthSetup = beginMeasureSetup(context.document, 'measure-length', null)
  const angleSetup = beginMeasureSetup(context.document, 'measure-angle', null)
  const arcSetup = beginMeasureSetup(context.document, 'measure-arc-length', null)
  const draftId = (dimension: SketchDimension) => ({
    ...DRAFT,
    id: `pdf-tool-draft-dimension:${dimension.id}`,
  })
  for (const dimension of dimensions) {
    const measure = measureSketchDimension(dimension, chains)
    if (isSketchSpanMeasure(measure)) {
      const dim = sketchDimensionLine(measure, dimension.placementMm)
      const a = measure.from
      const b = {
        x: a.x + measure.direction.x * measure.valueMm,
        y: a.y + measure.direction.y * measure.valueMm,
      }
      const left = { x: -measure.direction.y, y: measure.direction.x }
      const offsetMm =
        dimension.placementMm *
        (measure.offsetDirection.x * left.x + measure.offsetDirection.y * left.y)
      drafts.push(
        markupFromDraft(measureDraft(lengthSetup, pageId, { a, b, offsetMm }), draftId(dimension)),
      )
      if (selected.has(dimension.id))
        line([dim.start, dim.end], false, PDF_SKETCH_LOOK.activeWidth, false, {
          color: PDF_SKETCH_LOOK.selection,
        })
      continue
    }
    // Angles and arc lengths as the page's angle and arc-length measurements (their values).
    if (measure.status === 'ok' && measure.kind === 'angular') {
      const r = angularRadius(dimension.placementMm)
      const at = (d: Point2) => ({ x: measure.center.x + d.x * r, y: measure.center.y + d.y * r })
      drafts.push(
        markupFromDraft(
          measureDraft(angleSetup, pageId, {
            vertex: measure.center,
            a: at(measure.fromDirection),
            b: at(measure.toDirection),
            radiusMm: r,
          }),
          draftId(dimension),
        ),
      )
    } else if (isSketchArcLengthMeasure(measure)) {
      const toDeg = (rad: number) => (rad * 180) / Math.PI
      const sweep = measure.circle ? measure.turn * 2 * Math.PI : measure.sweep
      drafts.push(
        markupFromDraft(
          measureDraft(arcSetup, pageId, {
            center: measure.center,
            radiusMm: measure.radiusMm,
            startDeg: ((toDeg(measure.startAngle) % 360) + 360) % 360,
            // A whole circle: just under a turn (the saved sweep is below 360°).
            sweepDeg: Math.max(-359.999, Math.min(359.999, toDeg(sweep))),
            offsetMm: dimension.placementMm,
          }),
          draftId(dimension),
        ),
      )
    }
    const drawn = dimensionPathOf(dimension, chains)
    if (drawn && selected.has(dimension.id))
      line(drawn, false, PDF_SKETCH_LOOK.activeWidth, false, { color: PDF_SKETCH_LOOK.selection })
    else if (drawn && isSketchRadiusMeasure(measure)) line(drawn, false, 0.5)
  }
  // The selected dimension's value badge: typing drives the geometry.
  const primary = machine.grip.dimensionId
  const dimension = primary ? session.dimensions.find((d) => d.id === primary) : undefined
  if (dimension && !tool) {
    const measure = measureSketchDimension(dimension, session.chains)
    const drawn = dimensionPathOf(dimension, session.chains)
    const at = drawn ? pathMiddle(drawn) : (state.hover?.point ?? { x: 0, y: 0 })
    if (isSketchSpanMeasure(measure))
      measurements.push({
        field: SKETCH_DIMENSION_VALUE_FIELD,
        label: 'Dimension',
        kind: 'length',
        value: measure.valueMm,
        at,
        // As the page's length dimension measures it: at its first point.
        scalePoint: measure.from,
      })
    else if (isSketchRadiusMeasure(measure))
      measurements.push({
        field: SKETCH_DIMENSION_VALUE_FIELD,
        label: measure.kind === 'diameter' ? 'Diameter' : 'Radius',
        kind: 'length',
        value: (measure.kind === 'diameter' ? 2 : 1) * measure.radiusMm,
        at,
      })
    else if (isSketchArcLengthMeasure(measure))
      measurements.push({
        field: SKETCH_DIMENSION_VALUE_FIELD,
        label: 'Arc length',
        kind: 'length',
        value: measure.valueMm,
        at,
      })
    else if (measure.status === 'ok' && measure.kind === 'angular')
      measurements.push({
        field: SKETCH_DIMENSION_ANGLE_FIELD,
        label: 'Angle',
        kind: 'angle',
        value: (measure.valueRad * 180) / Math.PI,
        at,
      })
  }
  // The area's folds (VF4), and the one being drawn with its snap (`fold-tool.ts`).
  for (const fold of sketchFoldLines(chains, state.folds)) line([fold.a, fold.b], false, 1, true)
  if (state.foldTool) {
    const { from, live, inference } = state.foldTool
    if (from && live) line([from.point, live], false, 1, true)
    const marks = inferenceMarks(inference, live)
    if (marks.cursor) markers.push(marks.cursor)
    guides.push(...marks.guides)
  }
  // The area's slope arrows, and the one being drawn with its snap (`arrow-tool.ts`).
  for (const arrow of Object.values(state.arrows ?? {}))
    for (const stroke of sketchArrowStrokes(arrow.tail, arrow.head)) line(stroke, false)
  if (state.arrowTool) {
    const { from, live, inference } = state.arrowTool
    if (from && live) for (const stroke of sketchArrowStrokes(from, live)) line(stroke, false)
    const marks = inferenceMarks(inference, live)
    if (marks.cursor) markers.push(marks.cursor)
    guides.push(...marks.guides)
  }
  return {
    pageId,
    drafts,
    markers,
    guides,
    measurements,
    // Compute marks when drawing: the rest of the badges hold at any zoom.
    ...(modify && badgesAt
      ? {
          measurementsAt: (mmPerPixel: number) => [
            ...badgesAt(mmPerPixel),
            ...measurements.slice(toolBadgeCount),
          ],
        }
      : {}),
    ...(moveGrips ? { moveGrips } : {}),
    ...(hud && move ? { moveAxis: hud.axis, travel: { from: move.from, to: move.to } } : {}),
    ...(fills.length ? { fills } : {}),
    minLinePx: PDF_SKETCH_LOOK.minLinePx,
    // The loose ends' large pulsing rings after a refused Finish (SLP2).
    ...(focus && check.looseEnds.length ? { warningRings: check.looseEnds.map(plainPoint) } : {}),
    ...(modify
      ? { modifyMarks: pdfSketchModifyMarks(modify, session.chains, context, pageId) }
      : {}),
    ...(title ? { title } : {}),
    ...(state.marquee
      ? {
          marquee: {
            ...state.marquee,
            pageId,
            crossing: marqueeCrossing(state, context, state.marquee.from, state.marquee.to),
          },
        }
      : {}),
  }
}

/**
 * The builder's modify overlay by role, and the hover as the builder's session takes it: along its
 * curve, in the selection color for Align's and Trim's candidates.
 */
function pdfSketchModifyMarks(
  modify: SketchModifyState,
  chains: readonly SketchChain[],
  context: PdfToolContext,
  pageId: string,
): PdfSketchModifyMarks {
  return {
    ...modifyOverlay(modify, chains),
    hover: modify.hover
      ? {
          ...modifyPickSegment(modify.hover),
          modify: modify.tool === 'align' || modify.tool === 'trim',
        }
      : null,
    pageSize: context.stack.byId.get(pageId)?.pageSize ?? { widthMm: 0, heightMm: 0 },
  }
}

/**
 * The measurement drawn for its label only (Q3): its own style off (no line, no fill), its value,
 * label and edge tags as they are.
 */
function labelOnlyDraft(measure: PdfMarkup): PdfMarkup {
  if (!isMeasurementMarkup(measure)) return { ...measure, id: PDF_SKETCH_MEASURE_DRAFT }
  const overrides = measure.overrides ?? {}
  return {
    ...measure,
    id: PDF_SKETCH_MEASURE_DRAFT,
    overrides: {
      ...overrides,
      style: { ...overrides.style, strokeColor: null, fillColor: null },
    },
  }
}

// ── Bar ──────────────────────────────────────────────────────────────────────────────────────

const DRAW_MODES: readonly PdfSketchMode[] = [
  'modify',
  'chain',
  'rectangle',
  'circle',
  'arc',
  'ellipse',
  'pick',
  SKETCH_DIMENSION_TOOL,
]

const MODE_LABELS: Readonly<Record<PdfSketchMode, string>> = {
  modify: 'Modify',
  ...SKETCH_TOOL_LABELS,
  [SKETCH_DIMENSION_TOOL]: 'Dimension',
}

const MODE_TOOLTIPS: Readonly<Partial<Record<PdfSketchMode, string>>> = {
  modify: 'Select, drag and delete points and lines',
  [SKETCH_DIMENSION_TOOL]: 'Dimension (DI): a typed value moves the sketch',
}

/** The chords that start each modify tool in the session (the Edit menu's, routed here). */
export const PDF_SKETCH_MODIFY_CHORDS: Readonly<
  Record<(typeof PDF_SKETCH_MODIFY_TOOLS)[number], string>
> = Object.freeze({
  move: 'MV',
  copy: 'CO',
  array: 'AR',
  rotate: 'RO',
  scale: 'RE',
  mirror: 'MM',
  'mirror-draw': 'DM',
  align: 'AL',
  trim: 'TR',
  split: 'SP',
  offset: 'OF',
})

/** Shorter button labels than the builder's tool names where those are long. */
const MODIFY_BUTTON_LABELS: Readonly<Partial<Record<SketchModifyToolKind, string>>> = {
  array: 'Array',
  mirror: 'Mirror',
  'mirror-draw': 'Mirror, draw axis',
}

/** The Draw field's value now. */
export function pdfSketchMode(state: PdfSketchState): PdfSketchMode {
  const tool = state.machine.tool
  return isSketchModifyTool(tool) ? 'modify' : (tool as PdfSketchMode)
}

/** The drawing tool `tool` was last set to (`PdfToolModeMemory`); Modify is not remembered. */
export const rememberedSketchMode = (
  context: Pick<PdfToolContext, 'toolModes'>,
  tool: string,
): PdfSketchMode | null => rememberedToolMode(context.toolModes, tool, PDF_SKETCH_TOOLS)

/** Keeps the drawing tool `event` chose in the Draw field, as it stands in `sketch` after it. */
export function rememberSketchMode(
  context: Pick<PdfToolContext, 'toolModes'>,
  tool: string,
  event: PdfToolEvent,
  sketch: PdfSketchState | null | undefined,
): void {
  if (event.type !== 'typed' || event.input.field !== SKETCH_MODE_FIELD || !sketch) return
  const mode = pdfSketchMode(sketch)
  if ((PDF_SKETCH_TOOLS as readonly string[]).includes(mode)) context.toolModes?.set(tool, mode)
}

/** The prompt of the session's current step. */
export function pdfSketchPrompt(state: PdfSketchState): string {
  const prompt = sketchPrompt(state)
  // What Finish will repair, while no tool step is under way.
  const session = state.machine.session
  if (!session?.chains.length || machineToolBusy(state.machine)) return prompt
  const repairs = pdfSketchCheck(state).repairs
  return repairs?.length
    ? `${prompt} Finish repairs the outline: ${repairs.join(' ')}`.trim()
    : prompt
}

function sketchPrompt(state: PdfSketchState): string {
  const machine = state.machine
  const session = machine.session
  if (!session) return ''
  if (pdfSketchFollowing(state)) return SKETCH_FOLLOW_PROMPT
  if (state.foldTool)
    return state.foldTool.from
      ? 'Click where the fold ends on the outline. Lines of the drawing snap.'
      : 'Click a point or edge of the outline where the fold starts. Lines of the drawing snap.'
  if (state.arrowTool) return state.arrowTool.from ? ARROW_PROMPTS.head : ARROW_PROMPTS.tail
  const modify = modifyToolState(machine)
  if (modify) return sketchModifyPrompt(modify)
  const dimension = dimensionToolState(machine)
  if (dimension) return sketchDimensionPrompt(dimension, session.chains)
  const tool = machine.toolState
  const loops = isSketchLoopKind(state.kind)
  if (!tool) {
    if (machine.grip.dimensionId)
      return 'Type a value to move the sketch; Delete removes the dimension.'
    const arrowNote =
      state.surface && !machine.grip.selection.length
        ? sketchArrowNote(
            state.arrows,
            (state.original as PdfMeasureAreaGeometry | null)?.varyingArrows,
            state.surface.points,
          )
        : null
    if (arrowNote) return arrowNote
    if (state.arrowEdit && state.arrows?.[state.arrowEdit.fieldId]) return ARROW_PROMPTS.fields
    if (state.tagsEdges)
      return machine.grip.selection.length
        ? 'Drag, or click a grip or point, to move; Delete removes; Edge tags tags the selected lines. Shift-click adds or removes, double-click takes the outline. Enter finishes the sketch.'
        : 'Click a point or line to select it, or drag it; double-click takes an outline. Enter finishes the sketch.'
    return machine.grip.selection.length
      ? 'Drag, or click a grip or point, to move; Delete removes. Shift-click adds or removes. Enter finishes the sketch.'
      : 'Click a point or line to select it, or drag it. Enter finishes the sketch.'
  }
  const curve = sketchCurvePrompt(tool)
  if (curve) return curve
  if (tool.tool === 'pick')
    return 'Click a line of the drawing to copy it. Enter finishes the sketch.'
  if (tool.tool === 'rectangle')
    return tool.first
      ? 'Click the opposite corner. Type a width or height.'
      : 'Click or drag from the first corner.'
  // A new item's session: Escape takes the last point too.
  const stepKeys = state.saveOnClose ? 'Backspace or Esc' : 'Backspace'
  return tool.tool === 'chain' && tool.vertices.length
    ? loops
      ? `Click the next corner. Enter or the first point closes the outline. ${stepKeys} removes the last point.`
      : `Click the next point. Enter ends the line. ${stepKeys} removes the last point.`
    : loops
      ? isPdfSketchShapeKind(state.kind)
        ? 'Draw the outline. Enter finishes the sketch.'
        : 'Draw outlines; an outline inside a filled one is a hole, one inside a hole is filled again. Enter finishes the sketch.'
      : 'Draw the line. Enter finishes the sketch.'
}

/**
 * The session's bar fields: Draw, Modify, Draw offset and the running tool's options. Always every
 * one of them, so a caller without a window (a test, the agent's tools) sees the whole session: the
 * bar on screen leaves Modify out while the ribbon's buttons show (`PdfToolBar`, ES2), and the
 * fields flagged `hiddenOnBar`.
 */
export function pdfSketchStatusFields(
  state: PdfSketchState,
  document: PdfDocument,
  paperUnits: PdfDisplayUnits = 'mm',
): PdfToolStatusField[] {
  const machine = state.machine
  const scale = pdfSketchLengthScale(document, state, paperUnits)
  const offset = machineDrawOffset(machine)
  // Draw offset applies while a drawing tool runs, as the builder's (`drawOffsetShown`); Dimension,
  // Fold and Slope arrow draw nothing it could offset.
  const drawing =
    !state.foldTool &&
    !state.arrowTool &&
    (PDF_SKETCH_TOOLS as readonly string[]).includes(machine.tool)
  const offsetReason = drawOffsetUnavailableReason(machine.tool)
  const reason = offsetReason ? { disabledReason: offsetReason } : {}
  const fields: PdfToolStatusField[] = [
    // Ahead of Draw, whose many tools would push it off a narrow bar.
    // Which field the arrow is for, where several vary.
    ...(state.arrowTool && (state.surface?.fieldIds?.length ?? 0) > 1
      ? [
          {
            kind: 'choice' as const,
            field: SKETCH_ARROW_FIELD,
            label: 'For',
            as: 'buttons' as const,
            value: state.arrowTool.fieldId,
            options: (state.surface?.fieldIds ?? []).map((id) => ({
              value: id,
              label: document.records.fields?.find((field) => field.id === id)?.name ?? id,
              tooltip: 'The field this slope arrow sets',
            })),
          },
        ]
      : []),
    {
      kind: 'choice',
      field: SKETCH_MODE_FIELD,
      label: 'Draw',
      as: 'buttons',
      value: state.arrowTool
        ? SKETCH_ARROW_MODE
        : state.foldTool
          ? SKETCH_FOLD_MODE
          : pdfSketchMode(state),
      // Each Draw tool's bar key, shown as the builder's sketch bar.
      options: [
        ...DRAW_MODES.map((mode) => ({
          value: mode as string,
          label: MODE_LABELS[mode],
          tooltip: MODE_TOOLTIPS[mode] ?? MODE_LABELS[mode],
          ...(mode === SKETCH_DIMENSION_TOOL ? {} : { barKey: sketchBarKeyLabel(mode) }),
        })),
        // A varying area's fold lines (VF4).
        ...(pdfSketchFoldsLive(state)
          ? [
              {
                value: SKETCH_FOLD_MODE as string,
                label: 'Fold',
                tooltip: 'Fold: a line inside the area where its varying surface bends',
              },
            ]
          : []),
        // A varying field's slope arrow.
        ...(state.surface?.fieldIds?.length
          ? [
              {
                value: SKETCH_ARROW_MODE as string,
                label: 'Slope arrow',
                tooltip:
                  'Slope arrow: a line across the area; its field is one plane along it, level across it',
              },
            ]
          : []),
      ],
    },
    ...pdfSketchRegionModeField(state),
    {
      // Icon-only buttons (A2): the tooltips name the tools and their chords.
      kind: 'choice',
      field: SKETCH_MODIFY_FIELD,
      label: 'Modify',
      as: 'buttons',
      iconOnly: true,
      // A clicked grip that follows the pointer is a Move.
      value: pdfSketchFollowing(state)
        ? 'move'
        : isSketchModifyTool(machine.tool)
          ? machine.tool
          : '',
      options: PDF_SKETCH_MODIFY_TOOLS.map((tool) => ({
        value: tool,
        label: MODIFY_BUTTON_LABELS[tool] ?? SKETCH_MODIFY_LABELS[tool],
        tooltip: `${SKETCH_MODIFY_LABELS[tool]} (${PDF_SKETCH_MODIFY_CHORDS[tool]})`,
        ...(PDF_SKETCH_MODIFY_ICON_IDS[tool] ? { icon: PDF_SKETCH_MODIFY_ICON_IDS[tool] } : {}),
      })),
    },
    {
      kind: 'switch',
      field: SKETCH_OFFSET_FIELD,
      label: 'Draw offset',
      aliases: ['off', 'draw offset'],
      tooltip: 'Draw offset: the result lies this far beside what you click (Space flips the side)',
      on: offset.on,
      ...reason,
      // Nothing to offset by yet: the distance takes the focus, as `DrawOffsetField`.
      ...(offset.distanceMm === 0 ? { focusOnTurnOn: DRAW_OFFSET_DISTANCE_NAME } : {}),
      ...(drawing ? {} : { hiddenOnBar: true as const }),
    },
    {
      kind: 'length',
      field: SKETCH_OFFSET_DISTANCE_FIELD,
      label: 'Distance',
      name: DRAW_OFFSET_DISTANCE_NAME,
      aliases: ['offset distance', 'off dist'],
      signed: true,
      ...reason,
      ...pdfLengthBarFormat(scale, offset.distanceMm),
      ...(drawing && offset.on ? {} : { hiddenOnBar: true as const }),
    },
  ]
  const modify = modifyToolState(machine)
  if (modify?.tool === 'offset')
    fields.push(
      {
        kind: 'choice',
        field: SKETCH_OFFSET_TOOL_MODE_FIELD,
        label: 'Offset by',
        as: 'buttons',
        value: modify.offset.mode,
        options: [
          {
            value: 'graphical',
            label: 'Graphical',
            tooltip: 'Two points set the distance and side',
            barMode: 'offset-graphical',
          },
          {
            value: 'numerical',
            label: 'Numerical',
            tooltip: 'Offset by the distance typed',
            barMode: 'offset-numerical',
          },
        ],
      },
      {
        kind: 'length',
        field: SKETCH_OFFSET_TOOL_DISTANCE_FIELD,
        label: 'Distance',
        name: 'Offset distance',
        ...pdfLengthBarFormat(scale, modify.offset.distanceMm),
        // No distance yet (SOF5): empty, and Numerical's cursor goes in.
        ...(modify.offset.distanceMm > 0
          ? {}
          : { blank: true as const, focusWhenBlank: true as const }),
        // Graphical: two points, or typing on the canvas's badge, set the distance (SOF4).
        ...(modify.offset.mode === 'numerical' ? {} : { hiddenOnBar: true as const }),
      },
      {
        kind: 'switch',
        field: SKETCH_OFFSET_TOOL_COPY_FIELD,
        label: 'Copy',
        tooltip: 'Keep the original and offset a copy; off: the picked lines move',
        on: modify.offset.copy,
        barMode: 'offset-copy',
      },
    )
  // Align's and Trim/Extend's Repeat, Trim/Extend's Single and (with Single) Multi: the builder's,
  // with its keys R, S and M (`BAR_SWITCH_KEYS`).
  if (modify?.tool === 'align' || modify?.tool === 'trim')
    fields.push({
      kind: 'switch',
      field: SKETCH_REPEAT_FIELD,
      label: 'Repeat',
      tooltip: REPEAT_TOOLTIP,
      on: modify.repeat,
      barSwitch: 'repeat',
    })
  if (modify?.tool === 'trim') {
    fields.push({
      kind: 'switch',
      field: SKETCH_TRIM_SINGLE_FIELD,
      label: 'Single',
      tooltip: TRIM_SINGLE_TOOLTIP,
      on: modify.single === true,
      barSwitch: 'single',
    })
    if (modify.single)
      fields.push({
        kind: 'switch',
        field: SKETCH_TRIM_MULTI_FIELD,
        label: 'Multi',
        tooltip: TRIM_MULTI_TOOLTIP,
        on: modify.multiple === true,
        barSwitch: 'multi',
      })
  }
  // Copy's From and Multiple: the builder's row (keys L, R and M) under the session's field names.
  if (modify?.tool === 'copy')
    fields.push(
      ...copyRow(modify.copy).fields.map(
        (field) =>
          (field.kind === 'group'
            ? field
            : {
                ...field,
                field: field.field === 'from' ? SKETCH_COPY_FROM_FIELD : SKETCH_COPY_MULTIPLE_FIELD,
              }) as PdfToolStatusField,
      ),
    )
  // Array's Count and Spacing or Fit: the builder's row (keys S and F) under the session's names.
  if (modify?.tool === 'array')
    fields.push(
      ...arrayRow({
        count: modify.array.count,
        mode: modify.array.fit ? 'fit' : 'spacing',
      }).fields.map(
        (field) =>
          (field.kind === 'group'
            ? field
            : {
                ...field,
                field: field.field === 'count' ? SKETCH_ARRAY_COUNT_FIELD : SKETCH_ARRAY_MODE_FIELD,
              }) as PdfToolStatusField,
      ),
    )
  const dimensionTool = dimensionToolState(machine)
  if (dimensionTool)
    fields.push({
      kind: 'choice',
      field: SKETCH_DIMENSION_KIND_FIELD,
      label: 'Dimension kind',
      as: 'buttons',
      value: dimensionTool.type,
      options: DIMENSION_TOOL_KINDS.map((kind) => ({
        value: kind,
        label: DIMENSION_TOOL_KIND_LABELS[kind],
        tooltip: `Dimension: ${DIMENSION_TOOL_KIND_LABELS[kind]}`,
      })),
    })
  // Mirror's Pick axis / Draw axis and Copy: the builder's (keys K, D and C).
  if (modify?.mirror)
    fields.push(
      mirrorAxisField(modify.mirror.machine.axis, SKETCH_MIRROR_AXIS_FIELD),
      mirrorCopyField(SKETCH_MIRROR_COPY_FIELD, modify.mirror.copy),
    )
  // Show issue *n* of *m* and Fix *n* issues ▾ beside a refused Finish (SLP3, SLP7), until the next
  // edit. Nothing before Finish (SLP5).
  fields.push(...pdfSketchIssueFields(state, pdfSketchCheck(state)))
  return fields
}

/**
 * The Mode field: Separate, Add or Subtract, held for the session (Separate first); while ⌘/Ctrl is
 * held over a closing drawing tool it shows the flipped mode the shape will take. None outside
 * sessions of closed outlines (a polylength, a polygon) and while a modify tool runs.
 */
function pdfSketchRegionModeField(state: PdfSketchState): PdfToolStatusField[] {
  const machine = state.machine
  if (!machineRegionModeOffered(machine) || modifyToolState(machine)) return []
  return [
    {
      kind: 'choice',
      field: SKETCH_REGION_MODE_FIELD,
      label: 'Mode',
      // A dropdown: Separate · Add · Subtract, as a gallery of the shape pictures (Tier 2).
      as: 'gallery',
      value: machineShapeMode(machine),
      options: SKETCH_REGION_MODES.map((mode) => ({
        value: mode,
        label: SKETCH_REGION_MODE_LABELS[mode],
        tooltip: SKETCH_REGION_MODE_TOOLTIPS[mode],
        picture: `sketch-mode/${mode}`,
      })),
    },
  ]
}

export const SKETCH_EDGE_TAGS_PICKED_NOTE =
  'The tags of the selected lines; Finish saves them, Cancel drops them.'
export const SKETCH_EDGE_TAGS_DRAWN_NOTE =
  'Every line drawn in the sketch takes these tags. Select lines to change theirs.'

/**
 * The Edge tags chip of a session that edits edge tags: the selected segments' tags (Mixed where
 * they differ), else the tags for segments drawn; none without a set on edges.
 */
export function pdfSketchEdgeTagsField(
  state: PdfSketchState,
  document: PdfDocument,
): PdfToolStatusField[] {
  if (!state.tagsEdges) return []
  const picked = pdfSketchSelectedSegments(state)
  if (!picked.length)
    return edgeTagsStatusField(
      document,
      SKETCH_EDGE_TAGS_FIELD,
      state.edgeTags,
      SKETCH_EDGE_TAGS_DRAWN_NOTE,
    )
  const chains = sessionOf(state).chains
  return edgeTagsStatusField(
    document,
    SKETCH_EDGE_TAGS_FIELD,
    picked.map((ref) => pdfSketchSegmentTags(state.sides, chains, ref)),
    SKETCH_EDGE_TAGS_PICKED_NOTE,
  )
}

/** Whether the canvas's digits go to a badge now (a running tool or move, a selected dimension). */
export const pdfSketchTypes = (state: PdfSketchState): boolean =>
  !!state.machine.toolState || !!state.machine.grip.dimensionId || pdfSketchFollowing(state)

/** Whether the session differs from what it opened on. */
export const pdfSketchDirty = (state: PdfSketchState): boolean =>
  !!state.machine.session && state.machine.session.past.length > 0

/**
 * Whether a drawing tool of the session holds points not yet part of it (a Line's vertices, the
 * first corner of a Rectangle, a curve's first point): `pdfSketchDirty` counts only what the
 * session took. The tool's `busy` is both, so a page change cannot come between two points, and a
 * step undone in the session, which a Redo brings back on this page's frame.
 */
export const pdfSketchBusy = (state: PdfSketchState): boolean => {
  if (pdfSketchDirty(state) || !!state.machine.session?.future.length) return true
  if (pdfSketchFollowing(state)) return true
  const tool = state.machine.toolState as {
    vertices?: readonly unknown[]
    first?: unknown
    center?: unknown
    start?: unknown
  } | null
  return !!tool && (!!tool.vertices?.length || !!tool.first || !!tool.center || !!tool.start)
}

/** Whether the Line tool has placed points to step back through. */
export const pdfSketchLineRuns = (state: PdfSketchState): boolean => {
  const tool = state.machine.toolState
  return tool?.tool === 'chain' && tool.vertices.length > 0
}

/** Whether the session has a step to undo and to redo (the toolbar's Undo and Redo while it runs). */
export const pdfSketchSteps = (state: PdfSketchState): { back: boolean; forward: boolean } => ({
  // Undo puts a following grip back.
  back: pdfSketchDirty(state) || pdfSketchFollowing(state),
  forward: !!state.machine.session && state.machine.session.future.length > 0,
})

export type { SketchModifyToolKind }
