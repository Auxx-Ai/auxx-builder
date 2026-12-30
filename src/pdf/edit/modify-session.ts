/**
 * One running modify tool on markups (PDF-2 brief, P2-j): Move, Copy, Array, Rotate, Scale or
 * Mirror (Array and Mirror), the line tools Trim/Extend, Split, Offset and Align, and Split's Knife
 * mode (`./knife`), as the shared machines' state with one API for the host (the page view's tool
 * overlay and P2-m's action bar). Pure: the host passes snapped page points (Mirror's picked axis:
 * an edge; a line tool's pick: the line under the cursor) and keys, runs the commit's mutation as
 * one undo step and keeps the returned state.
 */
import type { LinePointer, PairOptions } from '../../editor/actions/line-contracts'
import {
  offsetInitial,
  offsetKey,
  offsetPoint,
  offsetPreview,
  offsetPrompt,
  offsetWants,
  type OffsetToolState,
} from '../../editor/actions/tools/offset'
import {
  DEFAULT_OFFSET_OPTIONS,
  type OffsetOptions,
} from '../../editor/actions/tools/offset-options'
import {
  pairInitial,
  pairKey,
  pairPoint,
  pairPreview,
  pairPrompt,
  pairRestart,
  pairWants,
  type PairState,
} from '../../editor/actions/tools/pair'
import {
  splitCutPreview,
  splitInitial,
  splitKey,
  splitPoint,
  splitPrompt,
  splitWants,
  type SplitToolState,
} from '../../editor/actions/tools/split'
import { type Transform2D, translation } from '../../editor/actions/transform'
import { type ArrayOptions, DEFAULT_ARRAY_OPTIONS } from '../../editor/actions/tools/array'
import type { CopyOptions } from '../../editor/actions/tools/copy-options'
import { hasMoveTyped, type MoveTyped } from '../../editor/actions/tools/move-destination'
import {
  type MirrorAxis,
  type MirrorState,
  mirrorBegin,
  mirrorKey,
  mirrorPoint,
  mirrorPreview,
  mirrorPrompt,
  mirrorSetAxis,
  mirrorWants,
} from '../../editor/actions/tools/mirror'
import {
  type MoveMachineState,
  moveBegin,
  moveKey,
  NO_MOVE_TYPED,
  movePoint,
  movePreview,
  movePrompt,
  moveWants,
} from '../../editor/actions/tools/move-machine'
import {
  type RotateMachineState,
  rotateBegin,
  rotateKey,
  rotatePoint,
  rotatePreview,
  rotatePrompt,
  rotateShownDirection,
  rotateTurn,
  rotateWants,
} from '../../editor/actions/tools/rotate-machine'
import {
  type ScaleMachineState,
  scaleBegin,
  scaleFactorEnd,
  scaleKey,
  scalePoint,
  scalePreview,
  scalePrompt,
  scaleWants,
} from '../../editor/actions/tools/scale-machine'
import type { TransformMarkInput } from '../../editor/transform-marks'
import type { Point2 } from '../../geometry/vec2'
import { chordPointsOfChain } from '../measure/sketch/chains'
import { guideLineNormal } from '../model/guide-line'
import { selectedGuideLines } from '../guide-lines/picking'
import { scaleAt } from '../measure/scale'
import { knifeRefusal } from './area-cut'
import { PDF_FILLET_DEFAULT_MM, PDF_FILLET_TEXTS, type PdfFilletMode } from './fillet'
import {
  knifeBegin,
  knifeFrom,
  knifeKey,
  knifePage,
  knifePointer,
  knifePrompt,
  type PdfKnifeSession,
} from './knife'
import { type PdfLinePick, samePdfLinePick, selectedMarkupLinePick } from './line-pick'
import { pdfStitchedFilletEdit } from './line-stitch-fillet'
import { MARKUP_LINE_TARGET, MARKUP_SPLIT_TARGET } from './line-target'
import {
  MARKUP_MODIFY_TARGET,
  MARKUP_MOVE_TARGET,
  type MarkupMembers,
  type MarkupModifyCommit,
  type MarkupModifyContext,
  type MarkupModifyPreview,
  PDF_MARKUP_MODIFY_POLICY,
  PDF_MARKUP_MODIFY_TEXTS,
  type PdfMarkupModifySessionTool,
  type PdfMarkupModifyTool,
} from './modify-target'
import { changedMarkupOutlines } from './modify-result'
import { drawMarkupBatch, type MarkupBatchDrawer } from '../markups/render/markup-batch-drawing'

const NO_COPY = Object.freeze({ copy: false })

export type MarkupModifySession =
  | { tool: 'move' | 'copy' | 'array'; machine: MoveMachineState<MarkupMembers> }
  | { tool: 'rotate'; machine: RotateMachineState<MarkupMembers> }
  | { tool: 'scale'; machine: ScaleMachineState<MarkupMembers> }
  /** `copy`: Mirror's Copy switch (on keeps the originals). */
  | { tool: 'mirror'; machine: MirrorState<MarkupMembers>; copy: boolean }
  /** Trim/Extend with the builder's Repeat, Single and Multi switches. */
  | { tool: 'trim'; machine: PairState<PdfLinePick>; options: PdfTrimOptions }
  /** Align with the builder's Repeat switch. */
  | { tool: 'align'; machine: PairState<PdfLinePick>; repeat: boolean }
  | { tool: 'split'; machine: SplitToolState<PdfLinePick> }
  /** Split in Knife mode: a drawn cut through areas, zones and shapes. */
  | PdfKnifeSession
  /**
   * Offset: its options with the distance in page mm (`options.distanceMm`), and `typedReal`, a
   * distance typed in the page's measurement units (real mm) where the pick has a scale: each
   * placement then uses it at the pick's scale. Null: `options.distanceMm` on paper.
   */
  | {
      tool: 'offset'
      machine: OffsetToolState<PdfLinePick>
      options: OffsetOptions
      typedReal: number | null
    }
  /**
   * Fillet/Chamfer: its mode, the radius or distance in page mm (`sizeMm`) or typed in the page's
   * measurement units (`typedReal`, real mm, used at each pick's scale), and the hovered segment.
   * One pick per corner; runs until Escape.
   */
  | {
      tool: 'fillet'
      mode: PdfFilletMode
      sizeMm: number
      typedReal: number | null
      hover: PdfLinePick | null
    }

/**
 * Trim/Extend's switches (the builder's): Repeat (stay in the tool for the next pair), Single (a
 * boundary, then one line; off: to Corner, both picks keep their part) and Multi (with Single: a
 * boundary, then lines until Escape).
 */
export interface PdfTrimOptions {
  repeat: boolean
  single: boolean
  multiple: boolean
}

/** Split's modes: Split at a point or cut a piece out, or Knife (draw a cut). */
export const PDF_SPLIT_MODES = ['split', 'knife'] as const
export type PdfSplitMode = (typeof PDF_SPLIT_MODES)[number]

/** The mode of a running Split (null for another tool). */
export const markupSplitMode = (session: MarkupModifySession): PdfSplitMode | null =>
  session.tool === 'knife' ? 'knife' : session.tool === 'split' ? 'split' : null

/** The line tools' sessions. */
export type MarkupLineSession = Extract<
  MarkupModifySession,
  { tool: 'trim' | 'align' | 'split' | 'knife' | 'offset' | 'fillet' }
>

export const isMarkupLineSession = (session: MarkupModifySession): session is MarkupLineSession =>
  session.tool === 'trim' ||
  session.tool === 'align' ||
  session.tool === 'split' ||
  session.tool === 'knife' ||
  session.tool === 'offset' ||
  session.tool === 'fillet'

/** A new Trim/Extend's switches: Repeat as the policy, to Corner. */
export const PDF_TRIM_DEFAULTS: PdfTrimOptions = Object.freeze({
  repeat: PDF_MARKUP_MODIFY_POLICY.repeatDefault.trim,
  single: false,
  multiple: false,
})

/** The pair machine's options of Trim's or Align's switches (Multi only with Single). */
const pairOptions = (
  session: Extract<MarkupModifySession, { tool: 'trim' | 'align' }>,
): { repeat: boolean } & PairOptions =>
  session.tool === 'align'
    ? { repeat: session.repeat }
    : {
        repeat: session.options.repeat,
        ...(session.options.single ? { single: true, multiple: session.options.multiple } : {}),
      }

/** A new Offset's distance on paper (a typed distance replaces it), mm. */
export const PDF_OFFSET_DEFAULT_MM = 10

export interface MarkupModifyStep {
  session: MarkupModifySession
  /** The edit to run as one undo step (then select `commit.selectIds`). */
  commit?: MarkupModifyCommit
  /** The tool ended (after a commit, or Escape out of it). */
  done?: boolean
  /** A refusal or a note to show in the action bar. */
  error?: string
}

/** What the overlay draws: the markups as the edit would leave them, and the step's points. */
export interface MarkupModifyView {
  /** The pick the overlay draws a rubber band from (base point or origin); null before it. */
  anchor: Point2 | null
  /**
   * Line tools: the lines to draw as picked (Trim/Extend's kept part or boundary, Align's
   * reference, Split's point and the piece a cut would remove); empty otherwise.
   */
  lines: readonly (readonly Point2[])[]
  /** Mirror: the axis the preview reflects across (the picked edge, or the drawn line). */
  axis: readonly [Point2, Point2] | null
  /**
   * The tool's marks, from the machine: Rotate's and Scale's, and the solid line of Move, Copy,
   * Array and a drawn Mirror axis from its first point on (its `to` is null until there is a
   * second); null otherwise. Rotate's and Scale's pointer is null here: the overlay adds its cursor
   * (`transformMarkInputAt`) and computes the marks when it draws, so a zoom can't leave them
   * stale.
   */
  marks: TransformMarkInput | null
  /**
   * The fixed reference of Align and Single Trim, whose line is drawn dashed past its ends; null
   * otherwise, for a curved reference, and for Trim to Corner's first pick.
   */
  reference: readonly [Point2, Point2] | null
  /**
   * Moved or copied markups; empty while there is nothing to show, and always for Trim/Extend and
   * Align, which draw `result` instead.
   */
  markups: MarkupModifyPreview
  /**
   * Trim/Extend and Align (ARX): what the hovered second pick's dry run changes, as page-mm
   * polylines drawn dashed (`changedMarkupOutlines`): Trim's changed segments, a moved markup's
   * whole outline. Empty for other tools, before a hover and on a refusal.
   */
  result: readonly (readonly Point2[])[]
  /** The reason the next click would be refused (empty: none). */
  error: string
  /**
   * The edit the preview shows, for the members' own snap points to follow it; null while there is
   * none.
   */
  transform: Transform2D | null
  /**
   * The Knife: each resulting piece's loops (chord points, closed), one tint index per piece; empty
   * otherwise.
   */
  outlines: readonly { points: readonly Point2[]; tint: number }[]
  /** The Knife: where a markup the cut would leave refuses (an open end, a crossing). */
  refusals: readonly Point2[]
}

/** Copy's options: from the last copy placed, several placements until Escape (as the design). */
export const MARKUP_COPY_OPTIONS: CopyOptions = Object.freeze({
  from: PDF_MARKUP_MODIFY_POLICY.copy.fromDefault,
  multiple: PDF_MARKUP_MODIFY_POLICY.copy.multipleDefault,
})

/** The values a tool starts with that the host remembers between runs. */
export interface MarkupModifyRemembered {
  /** Array's count and Spacing or Fit (default `DEFAULT_ARRAY_OPTIONS`). */
  array?: ArrayOptions
  /** Mirror's Copy switch (default on, `PDF_MARKUP_MODIFY_POLICY.mirror.copyDefault`). */
  mirrorCopy?: boolean
  /** Trim/Extend's switches (default `PDF_TRIM_DEFAULTS`). */
  trim?: PdfTrimOptions
  /** Align's Repeat switch (default off, the policy's). */
  alignRepeat?: boolean
  /** Copy's From and Multiple (default `MARKUP_COPY_OPTIONS`). */
  copy?: CopyOptions
  /** Split's mode chosen in its bar (`split.mode`, default Split); `KN` starts Knife regardless. */
  splitMode?: PdfSplitMode
  /** Offset's options (default Numerical, `PDF_OFFSET_DEFAULT_MM`, Copy) and typed real distance. */
  offset?: { options: OffsetOptions; typedReal: number | null }
  /** Fillet/Chamfer's mode and size (default Fillet, `PDF_FILLET_DEFAULT_MM` on paper). */
  fillet?: { mode: PdfFilletMode; sizeMm: number; typedReal: number | null }
  /** The mode each hosted tool was last set to, by tool (`pdfToolModes`). */
  toolModes?: Readonly<Record<string, string>>
}

/**
 * Trim/Extend or Align started with one markup selected that names one straight segment: that
 * segment is the first pick, at its midpoint, as in the builder. The tool's own rule decides
 * (`accepts`, its refusal not shown); any other selection, or a refused pick, starts with no pick.
 * The selection stays.
 */
function preselectPair<S extends Extract<MarkupModifySession, { tool: 'trim' | 'align' }>>(
  context: MarkupModifyContext,
  session: S,
): S {
  const pick = selectedMarkupLinePick(context.document, context.ids, context.hiddenLayerIds)
  if (!pick) return session
  const refusal = MARKUP_LINE_TARGET.accepts(
    context,
    session.tool,
    null,
    pick,
    pairOptions(session),
  )
  return refusal === null ? { ...session, machine: { ...session.machine, first: pick } } : session
}

/** Starts `tool` on the context's selection (an empty selection starts in the selection step). */
export function beginMarkupModify(
  tool: PdfMarkupModifyTool,
  context: MarkupModifyContext,
  remembered: MarkupModifyRemembered = {},
): MarkupModifyStep {
  const hasSelection = context.ids.length > 0
  const input = { context, options: NO_COPY }
  // The line tools pick lines on a page: no selection step.
  if (tool === 'trim')
    return {
      session: preselectPair(context, {
        tool,
        machine: pairInitial('trim'),
        options: remembered.trim ?? PDF_TRIM_DEFAULTS,
      }),
    }
  if (tool === 'align')
    return {
      session: preselectPair(context, {
        tool,
        machine: pairInitial('align'),
        repeat: remembered.alignRepeat ?? PDF_MARKUP_MODIFY_POLICY.repeatDefault.align,
      }),
    }
  if (tool === 'knife' || (tool === 'split' && remembered.splitMode === 'knife'))
    return { session: knifeBegin(context) }
  if (tool === 'split') return { session: { tool, machine: splitInitial() } }
  if (tool === 'fillet')
    return {
      session: {
        tool,
        mode: remembered.fillet?.mode ?? 'fillet',
        sizeMm: remembered.fillet?.sizeMm ?? PDF_FILLET_DEFAULT_MM,
        typedReal: remembered.fillet?.typedReal ?? null,
        hover: null,
      },
    }
  if (tool === 'offset')
    return {
      session: {
        tool,
        machine: offsetInitial(),
        options: remembered.offset?.options ?? {
          ...DEFAULT_OFFSET_OPTIONS,
          distanceMm: PDF_OFFSET_DEFAULT_MM,
        },
        typedReal: remembered.offset?.typedReal ?? null,
      },
    }
  if (tool === 'move' || tool === 'copy' || tool === 'array') {
    const step = moveBegin(
      moveTargetOf(context),
      tool,
      input,
      hasSelection,
      remembered.array ?? DEFAULT_ARRAY_OPTIONS,
      remembered.copy ?? MARKUP_COPY_OPTIONS,
    )
    return { session: { tool, machine: step.state }, ...said(step.error) }
  }
  if (tool === 'mirror' || tool === 'mirror-draw') {
    const copy = remembered.mirrorCopy ?? PDF_MARKUP_MODIFY_POLICY.mirror.copyDefault
    const step = mirrorBegin(
      modifyTargetOf(context),
      tool === 'mirror' ? 'pick' : 'draw',
      { context, options: { copy } },
      hasSelection,
    )
    return { session: { tool: 'mirror', machine: step.state, copy }, ...said(step.error) }
  }
  if (tool === 'rotate') {
    const step = rotateBegin(modifyTargetOf(context), input, hasSelection)
    return { session: { tool, machine: step.state }, ...said(step.error) }
  }
  const step = scaleBegin(modifyTargetOf(context), input, hasSelection)
  return { session: { tool, machine: step.state }, ...said(step.error) }
}

const said = (error: string | undefined) => (error ? { error } : {})

/** The Move, Copy and Array target of `context`: its own (form field boxes, FA21), else markups. */
const moveTargetOf = (context: MarkupModifyContext) => context.targets?.move ?? MARKUP_MOVE_TARGET
/** The Rotate, Scale and Mirror target of `context`, as `moveTargetOf`. */
const modifyTargetOf = (context: MarkupModifyContext) =>
  context.targets?.modify ?? MARKUP_MODIFY_TARGET

function wrap(
  session: MarkupModifySession,
  step: {
    state: unknown
    commit?: MarkupModifyCommit
    done?: boolean
    error?: string
  },
): MarkupModifyStep {
  let next = { ...session, machine: step.state } as MarkupModifySession
  // Copy from the last copy: the copies just placed are the next placement's members.
  if (
    step.commit &&
    next.tool === 'copy' &&
    !step.done &&
    next.machine.copy.from === 'last' &&
    next.machine.members
  )
    next = {
      ...next,
      machine: {
        ...next.machine,
        members: { pageId: next.machine.members.pageId, ids: step.commit.selectIds },
      },
    }
  return {
    session: next,
    ...(step.commit ? { commit: step.commit } : {}),
    ...(step.done ? { done: true } : {}),
    ...said(step.error),
  }
}

/**
 * A pointer sample of the host: a line tool's carries the line under the cursor (`pick`), the
 * Knife's the page under the cursor (`pageId`, before its first point holds one).
 */
export type MarkupModifyPointer = LinePointer<PdfLinePick> & { pageId?: string }

/**
 * A pointer sample (move or click), a page point already snapped by the host; a line tool's
 * pointer carries the line under the cursor (`pick`).
 */
export function markupModifyPointer(
  session: MarkupModifySession,
  pointer: MarkupModifyPointer,
  context: MarkupModifyContext,
): MarkupModifyStep {
  const input = { context, options: NO_COPY }
  switch (session.tool) {
    case 'knife':
      return knifePointer(session, pointer, context)
    case 'trim':
    case 'align':
      return lineStep(
        session,
        pairPoint(MARKUP_LINE_TARGET, session.machine, pointer, {
          context,
          options: pairOptions(session),
        }),
      )
    case 'split':
      return lineStep(session, splitPoint(MARKUP_SPLIT_TARGET, session.machine, pointer, context))
    case 'fillet':
      return filletPointer(session, pointer, context)
    case 'offset':
      return offsetStep(
        session,
        offsetPoint(
          MARKUP_LINE_TARGET,
          session.machine,
          pointer,
          // A click takes the pick under it: its scale reads a distance typed in real units.
          offsetInput(session, context, session.machine.phase === 'hover' ? pointer.pick : null),
        ),
      )
    case 'move':
    case 'copy':
    case 'array':
      return wrap(
        session,
        movePoint(
          moveTargetOf(context),
          session.machine,
          guideLineAxisPointer(session.machine, pointer, context),
          input,
        ),
      )
    case 'rotate':
      return wrap(session, rotatePoint(modifyTargetOf(context), session.machine, pointer, input))
    case 'scale':
      return wrap(session, scalePoint(modifyTargetOf(context), session.machine, pointer, input))
    case 'mirror':
      return wrap(
        session,
        mirrorPoint(
          modifyTargetOf(context),
          session.machine,
          pointer,
          mirrorInput(session, context),
        ),
      )
  }
}

/**
 * The normal Move, Copy and Array of guide lines go along (`SGL-1` follow-up): when the members
 * are guide lines only, all of one orientation, their unit normal (page mm); else null.
 */
export function guideLineMoveNormal(
  members: { ids: readonly string[]; guideLineIds?: readonly string[] } | null,
  context: Pick<MarkupModifyContext, 'document'>,
): Point2 | null {
  if (!members || members.ids.length || !members.guideLineIds?.length) return null
  const lines = selectedGuideLines(context.document, members.guideLineIds)
  if (!lines.length) return null
  const direction = lines[0].direction
  if (typeof direction !== 'string' || lines.some((line) => line.direction !== direction))
    return null
  return guideLineNormal(direction)
}

/**
 * A destination sample of Move, Copy or Array of guide lines held to the lines' normal through
 * the base point: the distance shown and typed is the lines' own (a horizontal line moves up or
 * down), the cursor's side gives its sign. Other samples pass unchanged.
 */
function guideLineAxisPointer<
  M extends { ids: readonly string[]; guideLineIds?: readonly string[] },
>(
  machine: { phase: string; base: Point2 | null; members: M | null },
  pointer: MarkupModifyPointer,
  context: MarkupModifyContext,
): MarkupModifyPointer {
  if (machine.phase !== 'destination' || !machine.base) return pointer
  const normal = guideLineMoveNormal(machine.members, context)
  if (!normal) return pointer
  const base = machine.base
  const onAxis = (point: Point2): Point2 => {
    const t = (point.x - base.x) * normal.x + (point.y - base.y) * normal.y
    return { x: base.x + normal.x * t, y: base.y + normal.y * t }
  }
  const { edge: _edge, ...rest } = pointer
  return {
    ...rest,
    point: onAxis(pointer.point),
    ...(pointer.directed ? { directed: onAxis(pointer.directed) } : {}),
  }
}

/** Enter on a held value before the first pointer sample since the base point: the value stays. */
export const MOVE_NEEDS_POINTER_MESSAGE = 'Move the pointer to give a direction'

/** Enter or Escape; null for keys the tool does not take. */
export function markupModifyKey(
  session: MarkupModifySession,
  key: 'enter' | 'escape',
  context: MarkupModifyContext,
): MarkupModifyStep | null {
  const input = { context, options: NO_COPY }
  switch (session.tool) {
    case 'trim':
    case 'align': {
      const step = pairKey(MARKUP_LINE_TARGET, session.machine, key)
      return step ? lineStep(session, step) : null
    }
    case 'split': {
      const step = splitKey(MARKUP_SPLIT_TARGET, session.machine, key, context)
      return step ? lineStep(session, step) : null
    }
    case 'knife':
      return knifeKey(session, key, context)
    case 'fillet':
      return key === 'escape' ? { session, done: true } : null
    case 'offset': {
      const step = offsetKey(
        MARKUP_LINE_TARGET,
        session.machine,
        key,
        offsetInput(session, context),
      )
      return step ? offsetStep(session, step) : null
    }
    case 'move':
    case 'copy':
    case 'array': {
      // The shared machine has no direction before a pointer sample, and places nothing: say so.
      const { machine } = session
      if (key === 'enter' && machine.base && !machine.pointer && hasMoveTyped(machine.typed))
        return { session, error: MOVE_NEEDS_POINTER_MESSAGE }
      const step = moveKey(moveTargetOf(context), session.machine, key, input)
      return step ? wrap(session, step) : null
    }
    case 'mirror': {
      const step = mirrorKey(
        modifyTargetOf(context),
        session.machine,
        key,
        mirrorInput(session, context),
      )
      return step ? wrap(session, step) : null
    }
    case 'rotate': {
      const step = rotateKey(modifyTargetOf(context), session.machine, key, input)
      return step ? wrap(session, step) : null
    }
    case 'scale': {
      const step = scaleKey(modifyTargetOf(context), session.machine, key, input)
      return step ? wrap(session, step) : null
    }
  }
}

/**
 * Holds a typed value (the action bar's badge): Move/Copy/Array distance and angle, Rotate degrees,
 * Scale factor.
 */
export function markupModifyTyped(
  session: MarkupModifySession,
  value: { move?: MoveTyped; degrees?: number | null; factor?: number | null },
): MarkupModifySession {
  switch (session.tool) {
    case 'mirror':
    case 'trim':
    case 'align':
    case 'split':
    case 'knife':
    case 'offset':
    case 'fillet':
      return session
    case 'move':
    case 'copy':
    case 'array':
      return value.move
        ? { ...session, machine: { ...session.machine, typed: value.move } }
        : session
    case 'rotate':
      return value.degrees !== undefined
        ? { ...session, machine: { ...session.machine, typedDegrees: value.degrees } }
        : session
    case 'scale':
      return value.factor !== undefined
        ? { ...session, machine: { ...session.machine, typedFactor: value.factor } }
        : session
  }
}

/** Array's count and Spacing or Fit (the action bar's row); other tools are unchanged. */
export const markupModifyArray = (
  session: MarkupModifySession,
  array: ArrayOptions,
): MarkupModifySession =>
  session.tool === 'array' ? { ...session, machine: { ...session.machine, array } } : session

/** Mirror's Copy switch; other tools are unchanged. */
export const markupModifyMirrorCopy = (
  session: MarkupModifySession,
  copy: boolean,
): MarkupModifySession => (session.tool === 'mirror' ? { ...session, copy } : session)

/** Mirror's axis mode (Pick or Draw): a drawn axis's first point is dropped (`mirrorSetAxis`). */
export const markupModifyMirrorAxis = (
  session: MarkupModifySession,
  axis: MirrorAxis,
): MarkupModifySession =>
  session.tool === 'mirror'
    ? { ...session, machine: mirrorSetAxis(session.machine, axis) }
    : session

/** Copy's From and Multiple, for the running Copy; other tools are unchanged. */
export const markupModifyCopy = (
  session: MarkupModifySession,
  copy: CopyOptions,
): MarkupModifySession =>
  session.tool === 'copy' ? { ...session, machine: { ...session.machine, copy } } : session

/**
 * Trim/Extend's Repeat, Single and Multi, or Align's Repeat (`repeat` only). A new Single or Multi
 * drops the running Trim's first pick; Repeat keeps it. Other tools are unchanged.
 */
export function markupModifyLineSwitches(
  session: MarkupModifySession,
  change: Partial<PdfTrimOptions>,
): MarkupModifySession {
  if (session.tool === 'align')
    return change.repeat === undefined ? session : { ...session, repeat: change.repeat }
  if (session.tool !== 'trim') return session
  const options = { ...session.options, ...change }
  const restart =
    options.single !== session.options.single || options.multiple !== session.options.multiple
  return {
    ...session,
    options,
    machine: restart ? pairRestart(session.machine) : session.machine,
  }
}

/**
 * Offset's options from the bar: Numerical or Graphical, Copy, and a distance typed in page mm
 * (`distanceMm`) or in the page's measurement units (`real`, real mm). Other tools are unchanged.
 */
export function markupModifyOffset(
  session: MarkupModifySession,
  change: { mode?: OffsetOptions['mode']; copy?: boolean; distanceMm?: number; real?: number },
): MarkupModifySession {
  if (session.tool !== 'offset') return session
  const options = { ...session.options }
  let typedReal = session.typedReal
  if (change.mode) options.mode = change.mode
  if (change.copy !== undefined) options.copy = change.copy
  if (change.distanceMm !== undefined) {
    options.distanceMm = change.distanceMm
    options.typed = true
    typedReal = null
  }
  if (change.real !== undefined) {
    typedReal = change.real
    options.typed = true
  }
  return { ...session, options, typedReal }
}

/**
 * Fillet/Chamfer's mode and size from the bar: `sizeMm` on paper, or `real` in the page's
 * measurement units (real mm). Other tools are unchanged.
 */
export function markupModifyFillet(
  session: MarkupModifySession,
  change: { mode?: PdfFilletMode; sizeMm?: number; real?: number },
): MarkupModifySession {
  if (session.tool !== 'fillet') return session
  const next = { ...session }
  if (change.mode) next.mode = change.mode
  if (change.sizeMm !== undefined) {
    next.sizeMm = change.sizeMm
    next.typedReal = null
  }
  if (change.real !== undefined) next.typedReal = change.real
  return next
}

/** Fillet/Chamfer's size in page mm at `pick` (a size typed in real units at the pick's scale). */
function filletSizeMm(
  session: Extract<MarkupModifySession, { tool: 'fillet' }>,
  context: MarkupModifyContext,
  pick: PdfLinePick,
): number {
  if (session.typedReal === null) return session.sizeMm
  return session.typedReal / (pickRatio(context, pick) ?? 1)
}

/**
 * The size Fillet/Chamfer shows: in the page's measurement units where the hovered pick (or, with
 * none, `fallback`) has a scale, else on paper; with the scale it was read at.
 */
export function markupFilletSize(
  session: Extract<MarkupModifySession, { tool: 'fillet' }>,
  context: MarkupModifyContext,
  fallback: { pageId: string; point: Point2 } | null = null,
): { mm: number; scale: ReturnType<typeof scaleAt> } {
  const at = session.hover ?? fallback
  const scale = at ? scaleAt(context.document, at.pageId, at.point) : null
  if (!scale) return { mm: session.sizeMm, scale: null }
  return { mm: session.typedReal ?? session.sizeMm * scale.ratio, scale }
}

/** A Fillet/Chamfer pointer: a move follows the segment under the cursor, a click rounds its corner. */
function filletPointer(
  session: Extract<MarkupModifySession, { tool: 'fillet' }>,
  pointer: LinePointer<PdfLinePick>,
  context: MarkupModifyContext,
): MarkupModifyStep {
  const pick = pointer.pick ?? null
  if (pointer.phase !== 'click')
    return samePdfLinePick(pick, session.hover)
      ? { session }
      : { session: { ...session, hover: pick } }
  if (!pick) return { session, error: PDF_FILLET_TEXTS.pick }
  const edit = pdfStitchedFilletEdit(
    context,
    pick,
    session.mode,
    filletSizeMm(session, context, pick),
  )
  if ('error' in edit) return { session: { ...session, hover: pick }, error: edit.error }
  return { session: { ...session, hover: null }, commit: edit }
}

/** The pick Offset places from now (Graphical's picked line, else the hovered one). */
const offsetPick = (session: Extract<MarkupModifySession, { tool: 'offset' }>) =>
  session.machine.phase === 'point' ? session.machine.pick : session.machine.hover

/** Real mm per page mm at the pick (null: no scale there). */
function pickRatio(context: MarkupModifyContext, pick: PdfLinePick | null): number | null {
  if (!pick) return null
  return scaleAt(context.document, pick.pageId, pick.point)?.ratio ?? null
}

/** Offset's input: a distance typed in real units becomes page mm at the pick's scale. */
function offsetInput(
  session: Extract<MarkupModifySession, { tool: 'offset' }>,
  context: MarkupModifyContext,
  pick: PdfLinePick | null = null,
) {
  if (session.typedReal === null) return { context, options: session.options }
  const ratio = pickRatio(context, pick ?? offsetPick(session)) ?? 1
  return { context, options: { ...session.options, distanceMm: session.typedReal / ratio } }
}

/**
 * The distance Offset shows: in the page's measurement units (real mm) where `pick` (or, with
 * none, `fallback`) has a scale, else on paper; with the scale it was read at.
 */
export function markupOffsetDistance(
  session: Extract<MarkupModifySession, { tool: 'offset' }>,
  context: MarkupModifyContext,
  fallback: { pageId: string; point: Point2 } | null = null,
): { mm: number; scale: ReturnType<typeof scaleAt> } {
  const pick = offsetPick(session)
  const at = pick ?? fallback
  const scale = at ? scaleAt(context.document, at.pageId, at.point) : null
  if (!scale) return { mm: session.options.distanceMm, scale: null }
  return { mm: session.typedReal ?? session.options.distanceMm * scale.ratio, scale }
}

/** A line tool's step: the machine's next state, its commit and message. */
function lineStep(
  session: Extract<MarkupModifySession, { tool: 'trim' | 'align' | 'split' }>,
  step: { state: unknown; commit?: MarkupModifyCommit; done?: boolean; error?: string },
): MarkupModifyStep {
  return {
    session: { ...session, machine: step.state } as MarkupModifySession,
    ...(step.commit ? { commit: step.commit } : {}),
    ...(step.done ? { done: true } : {}),
    ...said(step.error),
  }
}

/**
 * Offset's step: after a placement the distance it used is the set one, as in the builder
 * (Graphical's on paper); a distance typed in real units stays for Numerical placements.
 */
function offsetStep(
  session: Extract<MarkupModifySession, { tool: 'offset' }>,
  step: {
    state: OffsetToolState<PdfLinePick>
    commit?: MarkupModifyCommit
    options?: OffsetOptions
    done?: boolean
    error?: string
  },
): MarkupModifyStep {
  const keepReal = session.typedReal !== null && session.options.mode === 'numerical'
  const next: MarkupModifySession = {
    ...session,
    machine: step.state,
    ...(step.options
      ? keepReal
        ? { options: { ...session.options, typed: false } }
        : { options: step.options, typedReal: null }
      : {}),
  }
  return {
    session: next,
    ...(step.commit ? { commit: step.commit } : {}),
    ...(step.done ? { done: true } : {}),
    ...said(step.error),
  }
}

const mirrorInput = (
  session: Extract<MarkupModifySession, { tool: 'mirror' }>,
  context: MarkupModifyContext,
) => ({ context, options: { copy: session.copy } })

/** What the canvas shows for the session now. */
export function markupModifyView(
  session: MarkupModifySession,
  context: MarkupModifyContext,
  /** The drawer whose outlines Trim's and Align's `result` follows (the page's `MarkupLayer`'s). */
  draw: MarkupBatchDrawer = drawMarkupBatch,
): MarkupModifyView {
  const input = { context, options: NO_COPY }
  const view = (
    anchor: Point2 | null,
    preview: { result: MarkupModifyPreview | null; error?: string } | null,
    transform: Transform2D | null,
    axis: readonly [Point2, Point2] | null = null,
    lines: readonly (readonly Point2[])[] = [],
    marks: Partial<Pick<MarkupModifyView, 'marks' | 'reference'>> = {},
  ): MarkupModifyView => ({
    anchor,
    axis,
    lines,
    marks: null,
    reference: null,
    ...marks,
    markups: preview?.result ?? [],
    result: [],
    error: preview?.error ?? '',
    transform: preview?.result ? transform : null,
    outlines: [],
    refusals: [],
  })
  const segment = (pick: PdfLinePick | null) => (pick ? [[pick.start, pick.end]] : [])
  switch (session.tool) {
    case 'knife':
      return knifeView(session)
    case 'trim':
    case 'align': {
      // The dry run for the hovered second pick: the markups the click would leave, or its refusal.
      const result = pairPreview(MARKUP_LINE_TARGET, session.machine, {
        context,
        options: pairOptions(session),
      })
      // Drawn as its changed outlines, dashed, not as markups (ARX): `markups` stays empty.
      const preview =
        result === null
          ? null
          : Array.isArray(result)
            ? { result: [] }
            : { result: null, error: result.error }
      const { first } = session.machine
      const fixed = session.tool === 'align' || session.options.single
      return {
        ...view(null, preview, null, null, segment(first), {
          reference:
            fixed && first && !(first.kind === 'markup' && first.curve)
              ? [first.start, first.end]
              : null,
        }),
        result: Array.isArray(result)
          ? changedMarkupOutlines(context.document.records.markups, result, draw)
          : [],
      }
    }
    case 'split': {
      const stretch = splitCutPreview(MARKUP_SPLIT_TARGET, session.machine, context)
      return view(null, null, null, null, [
        ...segment(session.machine.first),
        ...(stretch && stretch.length > 1 ? [stretch] : []),
      ])
    }
    case 'fillet':
      return view(null, null, null, null, segment(session.hover))
    case 'offset': {
      const preview = offsetPreview(
        MARKUP_LINE_TARGET,
        session.machine,
        offsetInput(session, context),
      )
      const picked = session.machine.phase === 'point' ? segment(session.machine.pick) : []
      return view(null, preview, null, null, picked)
    }
    case 'move':
    case 'copy':
    case 'array': {
      const { base, pointer } = session.machine
      // Move hides its originals from the base point on (TG3): until the pointer moves, the preview
      // holds them where they are, so the markup doesn't vanish under a still cursor.
      const shown =
        session.tool === 'move' && base && !pointer
          ? {
              ...session.machine,
              pointer: { phase: 'move' as const, point: base },
              typed: NO_MOVE_TYPED,
            }
          : session.machine
      const preview = movePreview(moveTargetOf(context), shown, input)
      return view(
        base,
        preview,
        // An Array's own points follow the first copy.
        base && preview
          ? translation(
              session.tool === 'array' && preview.result?.length
                ? firstArrayStep(session.machine, preview.point)
                : { x: preview.point.x - base.x, y: preview.point.y - base.y },
            )
          : null,
        null,
        [],
        base
          ? { marks: { tool: 'line', from: base, to: pointer ? (preview?.point ?? null) : null } }
          : {},
      )
    }
    case 'mirror': {
      const preview = mirrorPreview(
        modifyTargetOf(context),
        session.machine,
        mirrorInput(session, context),
      )
      const { first } = session.machine
      return view(first, preview, preview?.transform ?? null, preview?.axis ?? null, [], {
        // A drawn axis is the shared line from its first point; a picked one stays the overlay's.
        ...(first ? { marks: { tool: 'line', from: first, to: preview?.axis[1] ?? null } } : {}),
      })
    }
    case 'rotate': {
      const { machine } = session
      const preview = rotatePreview(modifyTargetOf(context), machine, input)
      return view(machine.origin, preview, preview?.transform ?? null, null, [], {
        marks: {
          tool: 'rotate',
          origin: machine.origin,
          reference: machine.reference,
          direction: rotateShownDirection(machine),
          pointer: null,
          angleRadians: rotateTurn(machine) ?? 0,
        },
      })
    }
    case 'scale': {
      const { machine } = session
      const preview = scalePreview(modifyTargetOf(context), machine, input)
      return view(machine.origin, preview, preview?.transform ?? null, null, [], {
        marks: {
          tool: 'scale',
          origin: machine.origin,
          reference: machine.reference,
          factorEnd: scaleFactorEnd(machine),
          pointer: null,
        },
      })
    }
  }
}

/** The Knife's view: the cut drawn so far with the live point, each piece tinted, the refusals. */
function knifeView(session: PdfKnifeSession): MarkupModifyView {
  const preview = session.preview
  const placed = session.chain.vertices.map((vertex) => ({ x: vertex.x, y: vertex.y }))
  const cut = preview?.cut ?? placed
  const outlines: { points: Point2[]; tint: number }[] = []
  const refusals: Point2[] = []
  let tint = 0
  for (const item of preview?.result.items ?? []) {
    if (!item.ok) {
      refusals.push(...item.points)
      continue
    }
    for (const piece of item.pieces) {
      for (const loop of piece.loops) outlines.push({ points: chordPointsOfChain(loop), tint })
      tint++
    }
  }
  return {
    anchor: null,
    axis: null,
    lines: cut.length > 1 ? [cut] : [],
    marks: null,
    reference: null,
    markups: [],
    result: [],
    error: preview ? knifeRefusal(preview.result) : '',
    transform: null,
    outlines,
    refusals,
  }
}

/** The displacement of an Array's first copy towards `point` (spacing: all of it; fit: one step). */
function firstArrayStep(machine: MoveMachineState<MarkupMembers>, point: Point2): Point2 {
  const delta = { x: point.x - machine.base!.x, y: point.y - machine.base!.y }
  if (machine.array.mode === 'spacing') return delta
  const steps = Math.max(1, machine.array.count - 1)
  return { x: delta.x / steps, y: delta.y / steps }
}

/** The action bar's prompt for the current step. */
export function markupModifyPrompt(session: MarkupModifySession): string {
  switch (session.tool) {
    case 'trim': {
      const options = pairOptions(session)
      if (options.single && options.multiple && session.machine.first)
        return PDF_MARKUP_MODIFY_TEXTS.trim.prompts.elementMultiple
      return pairPrompt(MARKUP_LINE_TARGET, session.machine, options)
    }
    case 'align':
      return pairPrompt(MARKUP_LINE_TARGET, session.machine)
    case 'split':
      return splitPrompt(MARKUP_SPLIT_TARGET, session.machine)
    case 'knife':
      return knifePrompt(session)
    case 'offset':
      return offsetPrompt(MARKUP_LINE_TARGET, session.machine, session.options)
    case 'fillet':
      return PDF_MARKUP_MODIFY_TEXTS.fillet.prompts[session.mode]
    case 'move':
    case 'copy':
    case 'array':
      return movePrompt(MARKUP_MOVE_TARGET, session.machine)
    case 'mirror':
      return mirrorPrompt(MARKUP_MODIFY_TARGET, session.machine)
    case 'rotate':
      return rotatePrompt(MARKUP_MODIFY_TARGET, session.machine)
    case 'scale':
      return scalePrompt(MARKUP_MODIFY_TARGET, session.machine)
  }
}

/** The tool's title ("Move", "Rotate"…). */
export const markupModifyTitle = (tool: PdfMarkupModifySessionTool): string =>
  PDF_MARKUP_MODIFY_TEXTS[tool].title

/** What the host should snap the next pointer as (a point, or a ray from the origin). */
export function markupModifyWants(session: MarkupModifySession) {
  switch (session.tool) {
    case 'trim':
    case 'align':
      return pairWants(session.machine)
    case 'split':
      return splitWants(session.machine)
    case 'knife':
      return { kind: 'point', from: knifeFrom(session) } as const
    case 'offset':
      return offsetWants(session.machine)
    case 'fillet':
      return { kind: 'line', step: 'first' } as const
    case 'move':
    case 'copy':
    case 'array':
      return moveWants(session.machine)
    case 'mirror':
      return mirrorWants(session.machine)
    case 'rotate':
      return rotateWants(session.machine)
    case 'scale':
      return scaleWants(session.machine)
  }
}

/**
 * The page the session's members are on (null while selecting); a line tool's: the page of its
 * first pick (null before it: the page under the cursor).
 */
export function markupModifyPage(session: MarkupModifySession): string | null {
  switch (session.tool) {
    case 'trim':
    case 'align':
    case 'split':
      return session.machine.first?.pageId ?? null
    case 'knife':
      return session.pageId
    case 'offset':
      return session.machine.phase === 'point' ? (session.machine.pick?.pageId ?? null) : null
    case 'fillet':
      return null
    default:
      return session.machine.members?.pageId ?? null
  }
}

/** The page a line tool or the Knife draws on now: its own, else the one under the cursor. */
export const markupModifyDrawPage = (session: MarkupModifySession): string | null =>
  session.tool === 'knife' ? knifePage(session) : markupModifyPage(session)

const NO_IDS: readonly string[] = Object.freeze([])

/**
 * The markups a running Move leaves out of the page's drawing, as its originals turn to a dashed
 * ghost: its members from the base point on. Copy and Array keep their originals; Escape back to
 * the base step, Cancel and the commit bring them back.
 */
export const markupMoveOriginalIds = (session: MarkupModifySession | null): readonly string[] =>
  session?.tool === 'move' && session.machine.phase === 'destination' && session.machine.base
    ? (session.machine.members?.ids ?? NO_IDS)
    : NO_IDS

/**
 * What no layer of a pane draws: the markups a session draws itself (Edit sketch, Crop) and a
 * running Move's originals.
 */
export const paneNoDrawMarkupIds = (
  sessionIds: readonly string[] | undefined,
  session: MarkupModifySession | null,
): readonly string[] => [...(sessionIds ?? NO_IDS), ...markupMoveOriginalIds(session)]

/** The members' ids (empty while selecting, and for the line tools). */
export const markupModifyMemberIds = (session: MarkupModifySession): readonly string[] =>
  isMarkupLineSession(session) ? [] : (session.machine.members?.ids ?? [])
