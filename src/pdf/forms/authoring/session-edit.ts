/**
 * Field boxes as selectable items in the Edit form session (`FA-e`): the part of the session's
 * reducer that edits the boxes already placed.
 *
 * - **Select:** a click selects a box (Shift adds or removes; a double-click opens its name badge);
 *   a drag from a selected box moves the selection, from one of the single selected box's grips
 *   resizes it, from empty page draws a marquee (left to right: boxes inside; right to left: boxes
 *   touched). Select All (`FORM_SELECT_ALL_FIELD`) takes the page's boxes only; Tab
 *   (`FORM_CYCLE_FIELD`) steps through them in Tab order; the arrows nudge (`FORM_NUDGE_FIELD`).
 * - **Modify tools** (`FORM_MODIFY_FIELD`): Move, Copy, Array, Rotate, Scale and Mirror run the
 *   markups' machines (`edit/modify-session.ts`) on the boxes (`widget-modify.ts`), with the page's
 *   snapping; Rotate only by quarter turns. Align (`AL`) and Match properties (`MP`) are the
 *   session's own: Align picks a horizontal or vertical line (a box edge, a line of the drawing or
 *   a page edge) and then box edges to move onto it; Match properties applies a box's style to
 *   each box clicked.
 * - **Clipboard** (`FORM_CLIPBOARD_FIELD`): copy, cut, paste at the cursor or in place
 *   (`form-clipboard.ts`); Copy, Array and Paste name copies by the **Names** choice (FA22).
 * - **Commands from outside** (`FORM_COMMAND_FIELD`): the Inspector's and the bar's changes, run in
 *   the session (`session-commands.ts`).
 *
 * Every change is one command of the session's history (one undo step at Finish).
 */
import type { ArrayMode } from '../../../editor/actions/tools/array'
import { type Transform2D, translation } from '../../../editor/actions/transform'
import { initialRectangleTool, rectangleToolReducer } from '../../../editor/sketch/rectangle-tool'
import type { SketchPointInference } from '../../../editor/sketch/sketch-inference'
import { type Point2, pointSegmentDistance } from '../../../geometry/vec2'
import type { HistoryMutation } from '../../../shell/history/document-history'
import {
  deleteFormWidgetsMutation,
  type FormAuthoringContext,
  groupFormRadiosMutation,
  ungroupFormRadiosMutation,
  updateFormFieldsMutation,
  updateFormWidgetsMutation,
} from '../../commands/form-authoring'
import {
  beginMarkupModify,
  type MarkupModifyRemembered,
  type MarkupModifySession,
  markupModifyArray,
  markupModifyKey,
  markupModifyMirrorCopy,
  markupModifyPage,
  markupModifyPointer,
  markupModifyPrompt,
  type MarkupModifyStep,
  markupModifyTitle,
  markupModifyView,
  markupModifyWants,
} from '../../edit/modify-session'
import type { MarkupModifyContext, PdfMarkupModifyTool } from '../../edit/modify-target'
import type { PdfDocument } from '../../model/document'
import type { PdfFormBox } from '../../model/owned-form'
import {
  type PdfPagePointer,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolPreview,
  type PdfToolStatusField,
  pagePointer,
} from '../../tools/common'
import { inferenceMarks, sketchPointerOf } from '../../tools/shapes/sketch-bridge'
import type { PdfDocumentForm } from '../document-form'
import type { PdfFormFieldIndex } from '../field-cache'
import { copyFormWidgets, formClipboard, pasteFormWidgetsMutation } from './form-clipboard'
import { DATE_TOOL_FORMAT, NUMBER_TOOL_FORMAT } from './form-tools'
import { formOutlineMarkup } from './outline-draft'
import { renameCommand, takeFormCommand, type FormSessionCommand } from './session-commands'
import {
  FORM_COPY_NAMES,
  type FormCopyNames,
  formEditMutation,
  patchFormWidgetsMutation,
  transformFormWidgetsMutation,
} from './widget-edit'
import { formWidgetModifyTargets } from './widget-modify'

// ── Typed input ──────────────────────────────────────────────────────────────────────────────

/** Starts a modify tool on the selected boxes: a `FormModifyTool`; `cancel` ends the running one. */
export const FORM_MODIFY_FIELD = 'form.modify'
/** The Names choice of Copy, Array and Paste (FA22): `numbered` or `same`. */
export const FORM_NAMES_FIELD = 'form.names'
export const FORM_ARRAY_COUNT_FIELD = 'form.arrayCount'
export const FORM_ARRAY_MODE_FIELD = 'form.arrayMode'
export const FORM_MIRROR_COPY_FIELD = 'form.mirrorCopy'
/** Select All: the page id whose boxes are selected. */
export const FORM_SELECT_ALL_FIELD = 'form.selectAll'
/** Tab and Shift+Tab: `formCycleValue(step, pageId)`. */
export const FORM_CYCLE_FIELD = 'form.cycle'
/** An arrow's nudge: `formNudgeValue(delta)` (page mm). */
export const FORM_NUDGE_FIELD = 'form.nudge'
/** `copy`, `cut`, or `formPasteValue(pageId, at)`. */
export const FORM_CLIPBOARD_FIELD = 'form.clipboard'
/** A queued command's token (`queueFormCommand`). */
export const FORM_COMMAND_FIELD = 'form.command'
/** The selection bar's Kind (`text`, `date`, `number`, `checkbox`, `radio`). */
export const FORM_KIND_FIELD = 'form.kind'
/** The selection bar's Name (the first selected box's field). */
export const FORM_BAR_NAME_FIELD = 'form.barName'
export const FORM_BAR_FONT_SIZE_FIELD = 'form.barFontSize'
export const FORM_BAR_REQUIRED_FIELD = 'form.barRequired'
/** The selection bar's Group and Ungroup (`group`, `ungroup`). */
export const FORM_GROUPING_FIELD = 'form.grouping'

export const formCycleValue = (step: 1 | -1, pageId: string): string =>
  JSON.stringify({ step, pageId })
export const formNudgeValue = (delta: Point2): string => JSON.stringify(delta)
export const formPasteValue = (pageId: string, at: Point2 | null): string =>
  JSON.stringify({ paste: pageId, at })

/** The modify tools the session offers (FA21): the markups' machines, Align and Match properties. */
export const FORM_MODIFY_TOOLS = [
  'move',
  'copy',
  'array',
  'rotate',
  'scale',
  'mirror',
  'mirror-draw',
  'align',
  'match',
] as const
export type FormModifyTool = (typeof FORM_MODIFY_TOOLS)[number]
export const isFormModifyTool = (value: unknown): value is FormModifyTool =>
  (FORM_MODIFY_TOOLS as readonly unknown[]).includes(value)

export const FORM_ALIGN_LINE_MESSAGE = 'Pick a horizontal or vertical line.'
export const FORM_ALIGN_EDGE_MESSAGE = 'Pick an edge of a form field parallel to the reference.'
export const FORM_MATCH_PICK_MESSAGE = 'Click a form field to take its style from.'

/** The grips of a single selected box: corners and edge midpoints. */
export type FormGrip = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'
export const FORM_GRIPS: readonly FormGrip[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']
/** Pick distance of a grip, screen px. */
export const FORM_GRIP_PICK_PX = 6
/** The smallest box a resize leaves, mm. */
const MIN_BOX_MM = 1

// ── State ────────────────────────────────────────────────────────────────────────────────────

/** A drag of Select: moving the selection, resizing one box, or a marquee. */
export type FormPress =
  | { kind: 'move'; pageId: string; from: Point2; to: Point2; ids: string[] }
  | { kind: 'resize'; pageId: string; id: string; grip: FormGrip; box: PdfFormBox; to: Point2 }
  | { kind: 'marquee'; pageId: string; from: Point2; to: Point2; add: boolean }

/** Align's picked reference: a horizontal (`y`) or vertical (`x`) line. */
export interface FormAlignReference {
  pageId: string
  axis: 'x' | 'y'
  value: number
  start: Point2
  end: Point2
}

/** The part of `EditFormState` this module keeps (FA21, FA22). */
export interface FormEditState {
  /** A Move, Copy, Array, Rotate, Scale or Mirror on the boxes (the markups' machines). */
  modify: MarkupModifySession | null
  /** Array's count and mode, Mirror's Copy, for the next run. */
  modifyRemembered: MarkupModifyRemembered
  /** Align: picking the reference (`reference` null) or the edges to move. */
  align: { reference: FormAlignReference | null } | null
  /** Match properties: the box whose style is applied (null: pick it first). */
  match: { sourceId: string | null } | null
  /** The Names choice of Copy, Array and Paste (FA22). */
  names: FormCopyNames
  press: FormPress | null
  /** The last cursor over a page (paste at the cursor; modify previews). */
  pointer: { pageId: string; point: Point2; inference: SketchPointInference | null } | null
}

export const beginFormEdit = (): FormEditState => ({
  modify: null,
  modifyRemembered: {},
  align: null,
  match: null,
  names: 'numbered',
  press: null,
  pointer: null,
})

/** What this module reads of the session's state. */
export interface FormEditHost extends FormEditState {
  tool: unknown
  selection: string[]
  badge: { widgetId: string } | null
  error: string
}

/** What this module needs of the session: its form and command context. */
export interface FormEditEnv {
  form: PdfDocumentForm
  document: PdfDocument
  authoring: FormAuthoringContext
  fileFields: PdfFormFieldIndex | null
}

/** A step: the state, the commands to run, the state on a refusal, the result callback. */
export interface FormEditStep<S> {
  state: S
  error?: string
  mutations?: HistoryMutation<PdfDocument>[]
  refused?: S
  report?: (refusal: string | null) => void
}

// ── Geometry helpers ─────────────────────────────────────────────────────────────────────────

const normalized = (a: Point2, b: Point2): PdfFormBox => ({
  minX: Math.min(a.x, b.x),
  minY: Math.min(a.y, b.y),
  maxX: Math.max(a.x, b.x),
  maxY: Math.max(a.y, b.y),
})

/** The point of `grip` on `box` (page mm, y up: `n` is the top edge). */
export function formGripPoint(box: PdfFormBox, grip: FormGrip): Point2 {
  const cx = (box.minX + box.maxX) / 2
  const cy = (box.minY + box.maxY) / 2
  const x = grip.includes('w') ? box.minX : grip.includes('e') ? box.maxX : cx
  const y = grip.includes('n') ? box.maxY : grip.includes('s') ? box.minY : cy
  return { x, y }
}

/** The box `grip` dragged to `point` leaves (at least `MIN_BOX_MM` each way). */
export function resizedFormBox(box: PdfFormBox, grip: FormGrip, point: Point2): PdfFormBox {
  const next = { ...box }
  if (grip.includes('w')) next.minX = Math.min(point.x, box.maxX - MIN_BOX_MM)
  if (grip.includes('e')) next.maxX = Math.max(point.x, box.minX + MIN_BOX_MM)
  if (grip.includes('n')) next.maxY = Math.max(point.y, box.minY + MIN_BOX_MM)
  if (grip.includes('s')) next.minY = Math.min(point.y, box.maxY - MIN_BOX_MM)
  return next
}

/** The grip of the single selected box under `point`, or null. */
export function formGripAt(
  form: PdfDocumentForm,
  selection: readonly string[],
  pageId: string,
  point: Point2,
  toleranceMm: number,
): { id: string; grip: FormGrip; box: PdfFormBox } | null {
  if (selection.length !== 1) return null
  const entry = form.widgetById(selection[0])
  if (!entry || entry.widget.pageId !== pageId || entry.widget.locked) return null
  for (const grip of FORM_GRIPS) {
    const at = formGripPoint(entry.widget.box, grip)
    if (Math.abs(at.x - point.x) <= toleranceMm && Math.abs(at.y - point.y) <= toleranceMm)
      return { id: entry.widget.id, grip, box: entry.widget.box }
  }
  return null
}

function boxHit(box: PdfFormBox, point: Point2, tol: number): boolean {
  return (
    point.x >= box.minX - tol &&
    point.x <= box.maxX + tol &&
    point.y >= box.minY - tol &&
    point.y <= box.maxY + tol
  )
}

/** The topmost box under `point` of `pageId` (last in Tab order first), or null. */
export function formWidgetAt(
  form: PdfDocumentForm,
  pageId: string,
  point: Point2,
  toleranceMm = 0,
): string | null {
  const widgets = form.pageWidgets(pageId)
  for (let i = widgets.length - 1; i >= 0; i--) {
    const { widget } = widgets[i]
    if (!widget.hidden && boxHit(widget.box, point, toleranceMm)) return widget.id
  }
  return null
}

/** The boxes a marquee selects: inside it (left to right) or touched by it (right to left). */
export function formMarqueeSelection(
  form: PdfDocumentForm,
  pageId: string,
  from: Point2,
  to: Point2,
): string[] {
  const area = normalized(from, to)
  const crossing = to.x < from.x
  return form
    .pageWidgets(pageId)
    .filter(({ widget }) => {
      if (widget.hidden) return false
      const b = widget.box
      return crossing
        ? b.maxX >= area.minX && b.minX <= area.maxX && b.maxY >= area.minY && b.minY <= area.maxY
        : b.minX >= area.minX && b.maxX <= area.maxX && b.minY >= area.minY && b.maxY <= area.maxY
    })
    .map(({ widget }) => widget.id)
}

/** The snapped point of a sample with the page's snapping (the sketch engine's point snap). */
function snapped(
  sample: PdfPagePointer,
  context: PdfToolContext,
): { point: Point2; inference: SketchPointInference | null } {
  let n = 0
  const step = rectangleToolReducer(
    initialRectangleTool(),
    { type: 'move', pointer: sketchPointerOf(sample) },
    { newId: context.newId ?? (() => `form-snap-${++n}`) },
  )
  return { point: step.state.live ?? sample.point, inference: step.state.inference }
}

/** A straight line near `point` for Align and Mirror: a box edge, a drawing line or a page edge. */
export function formLineNear(
  form: PdfDocumentForm,
  context: Pick<PdfToolContext, 'document' | 'snapContent'>,
  pageId: string,
  point: Point2,
  toleranceMm: number,
): { start: Point2; end: Point2; widgetId?: string } | null {
  const candidates: { start: Point2; end: Point2; widgetId?: string }[] = []
  for (const { widget } of form.pageWidgets(pageId)) {
    if (widget.hidden) continue
    const b = widget.box
    const c = [
      { x: b.minX, y: b.minY },
      { x: b.maxX, y: b.minY },
      { x: b.maxX, y: b.maxY },
      { x: b.minX, y: b.maxY },
    ]
    for (let i = 0; i < 4; i++)
      candidates.push({ start: c[i], end: c[(i + 1) % 4], widgetId: widget.id })
  }
  const page = context.document.pages.find((p) => p.id === pageId)
  if (page) {
    const c = [
      { x: 0, y: 0 },
      { x: page.widthMm, y: 0 },
      { x: page.widthMm, y: page.heightMm },
      { x: 0, y: page.heightMm },
    ]
    for (let i = 0; i < 4; i++) candidates.push({ start: c[i], end: c[(i + 1) % 4] })
  }
  const lines = context.snapContent?.linework?.(pageId)
  if (lines?.status === 'ready') {
    const { index } = lines
    const coords = index.linework.coords
    for (const i of index.segmentsInBox({
      minX: point.x - toleranceMm,
      minY: point.y - toleranceMm,
      maxX: point.x + toleranceMm,
      maxY: point.y + toleranceMm,
    })) {
      if (!index.visible[i]) continue
      const k = i * 4
      candidates.push({
        start: { x: coords[k], y: coords[k + 1] },
        end: { x: coords[k + 2], y: coords[k + 3] },
      })
    }
  }
  let best: { start: Point2; end: Point2; widgetId?: string } | null = null
  let bestDistance = toleranceMm
  for (const line of candidates) {
    const d = pointSegmentDistance(point, line.start, line.end)
    if (d <= bestDistance) {
      best = line
      bestDistance = d
    }
  }
  return best
}

/** A line as Align's reference when it is horizontal or vertical (within 0.5°). */
export function formAlignReference(
  pageId: string,
  line: { start: Point2; end: Point2 },
): FormAlignReference | null {
  const dx = line.end.x - line.start.x
  const dy = line.end.y - line.start.y
  const len = Math.hypot(dx, dy)
  if (!len) return null
  const slope = Math.abs(Math.asin(Math.min(1, Math.abs(dy) / len)))
  const tol = (0.5 * Math.PI) / 180
  if (slope <= tol) return { pageId, axis: 'y', value: (line.start.y + line.end.y) / 2, ...line }
  if (Math.PI / 2 - slope <= tol)
    return { pageId, axis: 'x', value: (line.start.x + line.end.x) / 2, ...line }
  return null
}

/**
 * The translation that puts the edge of the box nearest `point` and parallel to `reference` onto
 * the reference line (FA21, Align).
 */
export function formAlignDelta(
  box: PdfFormBox,
  reference: FormAlignReference,
  point: Point2,
): Point2 {
  if (reference.axis === 'x') {
    const edge = Math.abs(point.x - box.minX) <= Math.abs(point.x - box.maxX) ? box.minX : box.maxX
    return { x: reference.value - edge, y: 0 }
  }
  const edge = Math.abs(point.y - box.minY) <= Math.abs(point.y - box.maxY) ? box.minY : box.maxY
  return { x: 0, y: reference.value - edge }
}

// ── The reducer part ─────────────────────────────────────────────────────────────────────────

const modifyContext = (
  env: FormEditEnv,
  state: FormEditHost,
  context: PdfToolContext,
): MarkupModifyContext => ({
  document: env.document,
  ids: state.selection,
  targets: formWidgetModifyTargets({
    fileFields: () => env.fileFields,
    names: () => state.names,
    ...(context.newId ? { newId: context.newId } : {}),
  }),
})

/** Applies a modify machine's step: its commit runs, its result is selected. */
function modifyStep<S extends FormEditHost>(state: S, step: MarkupModifyStep): FormEditStep<S> {
  const error = step.error ?? ''
  const remembered = rememberedOf(state.modifyRemembered, step.session)
  const next: S = {
    ...state,
    modify: step.done ? null : step.session,
    modifyRemembered: remembered,
    error,
  }
  if (!step.commit) return { state: next, ...(error ? { error } : {}) }
  return {
    state: { ...next, selection: [...step.commit.selectIds] },
    mutations: [step.commit.mutation],
    refused: { ...state, error: '' },
  }
}

function rememberedOf(
  remembered: MarkupModifyRemembered,
  session: MarkupModifySession,
): MarkupModifyRemembered {
  if (session.tool === 'array') return { ...remembered, array: session.machine.array }
  if (session.tool === 'mirror') return { ...remembered, mirrorCopy: session.copy }
  return remembered
}

/** The edges near the cursor of a Mirror's picked axis, as the markups' overlay gives them. */
function modifyPointer(
  session: MarkupModifySession,
  sample: PdfPagePointer,
  phase: 'move' | 'click',
  context: PdfToolContext,
  env: FormEditEnv,
) {
  const wants = markupModifyWants(session)
  if (wants.kind === 'edge') {
    const line = formLineNear(
      env.form,
      context,
      sample.page.pageId,
      sample.point,
      sample.mmPerPixel * FORM_GRIP_PICK_PX,
    )
    return line
      ? { phase, point: sample.point, edge: { start: line.start, end: line.end } }
      : { phase, point: sample.point }
  }
  return { phase, point: snapped(sample, context).point }
}

function startModify<S extends FormEditHost>(
  state: S,
  tool: FormModifyTool,
  context: PdfToolContext,
  env: FormEditEnv,
): FormEditStep<S> {
  const cleared: S = {
    ...state,
    modify: null,
    align: null,
    match: null,
    press: null,
    badge: null,
    error: '',
  }
  if (tool === 'align') return { state: { ...cleared, align: { reference: null } } }
  if (tool === 'match') {
    const sourceId = state.selection.length === 1 ? state.selection[0] : null
    return { state: { ...cleared, match: { sourceId } } }
  }
  const step = beginMarkupModify(
    tool as PdfMarkupModifyTool,
    modifyContext(env, state, context),
    state.modifyRemembered,
  )
  return modifyStep(cleared, step)
}

/** A command queued from outside the tool (`FORM_COMMAND_FIELD`). */
function queued<S extends FormEditHost>(
  state: S,
  command: FormSessionCommand,
  env: FormEditEnv,
): FormEditStep<S> {
  const built = command.build(env.form, env.authoring)
  if ('error' in built) {
    command.onResult?.(built.error || null)
    return built.error ? { state: { ...state, error: built.error }, error: built.error } : { state }
  }
  return {
    state: { ...state, error: '', ...(built.select ? { selection: [...built.select] } : {}) },
    mutations: [built.mutation],
    refused: state,
    ...(command.onResult ? { report: command.onResult } : {}),
  }
}

function parse<T>(value: unknown): T | null {
  if (typeof value !== 'string') return null
  try {
    return JSON.parse(value) as T
  } catch {
    return null
  }
}

/** The selection bar's Kind value of a box's field. */
export function formBarKind(form: PdfDocumentForm, widgetId: string): string | null {
  const field = form.widgetById(widgetId)?.field
  if (!field) return null
  if (field.kind === 'text') {
    if (field.format?.kind === 'date') return 'date'
    if (field.format?.kind === 'number') return 'number'
    return 'text'
  }
  return field.kind
}

/** A field patch for the bar's Kind (text ↔ date ↔ number are formats; checkbox ↔ radio). */
function kindPatch(kind: string) {
  switch (kind) {
    case 'text':
      return { kind: 'text' as const, format: undefined }
    case 'date':
      return { kind: 'text' as const, format: structuredClone(DATE_TOOL_FORMAT) }
    case 'number':
      return { kind: 'text' as const, format: structuredClone(NUMBER_TOOL_FORMAT) }
    case 'checkbox':
    case 'radio':
      return { kind }
    default:
      return null
  }
}

/**
 * The session's step for the boxes already placed, or null when `event` is not this module's (the
 * placing reducer takes it).
 */
export function reduceFormEdit<S extends FormEditHost>(
  state: S,
  event: PdfToolEvent,
  context: PdfToolContext,
  env: FormEditEnv,
): FormEditStep<S> | null {
  const form = env.form
  const selection = state.selection.filter((id) => form.widgetById(id))

  // ── A modify tool on the boxes ──
  if (state.modify) {
    const session = state.modify
    const mctx = modifyContext(env, { ...state, selection }, context)
    switch (event.type) {
      case 'move':
      case 'click': {
        const wants = markupModifyWants(session)
        const sample = pagePointer(event.pointer, context, markupModifyPage(session))
        if (!sample) return { state }
        const pointer = {
          pageId: sample.page.pageId,
          ...snapped(sample, context),
        }
        if (wants.kind === 'none') {
          // Selecting: a click picks boxes, Enter confirms.
          if (event.type === 'move') return { state: { ...state, pointer } }
          return { state: { ...state, pointer, selection: clickSelection(state, sample, form) } }
        }
        const step = markupModifyPointer(
          session,
          modifyPointer(session, sample, event.type, context, env),
          mctx,
        )
        return modifyStep({ ...state, pointer }, step)
      }
      case 'enter':
      case 'escape': {
        const step = markupModifyKey(session, event.type, mctx)
        if (step) return modifyStep(state, step)
        return event.type === 'escape'
          ? { state: { ...state, modify: null, error: '' } }
          : { state }
      }
      case 'cancel':
      case 'finish':
        return null
      case 'typed': {
        const { field, value } = event.input
        if (field === FORM_MODIFY_FIELD) {
          if (value === 'cancel') return { state: { ...state, modify: null, error: '' } }
          return isFormModifyTool(value) ? startModify(state, value, context, env) : { state }
        }
        if (field === FORM_NAMES_FIELD)
          return (FORM_COPY_NAMES as readonly unknown[]).includes(value)
            ? { state: { ...state, names: value as FormCopyNames } }
            : { state }
        if (field === FORM_ARRAY_COUNT_FIELD || field === FORM_ARRAY_MODE_FIELD) {
          if (session.tool !== 'array') return { state }
          const array = { ...session.machine.array }
          if (field === FORM_ARRAY_COUNT_FIELD) {
            const count = Math.round(Number(value))
            if (!(count >= 2)) return { state }
            array.count = count
          } else if (value === 'spacing' || value === 'fit') array.mode = value as ArrayMode
          return {
            state: {
              ...state,
              modify: markupModifyArray(session, array),
              modifyRemembered: { ...state.modifyRemembered, array },
            },
          }
        }
        if (field === FORM_MIRROR_COPY_FIELD) {
          const copy = value === true
          return {
            state: {
              ...state,
              modify: markupModifyMirrorCopy(session, copy),
              modifyRemembered: { ...state.modifyRemembered, mirrorCopy: copy },
            },
          }
        }
        if (field === FORM_COMMAND_FIELD) {
          const command = takeFormCommand(value)
          return command ? queued(state, command, env) : { state }
        }
        return { state }
      }
      default:
        return { state }
    }
  }

  // ── Align: a reference, then the edges to move onto it ──
  if (state.align) {
    const align = state.align
    if (event.type === 'click') {
      const sample = pagePointer(event.pointer, context, align.reference?.pageId ?? null)
      if (!sample) return { state }
      const tol = sample.mmPerPixel * FORM_GRIP_PICK_PX
      if (!align.reference) {
        const line = formLineNear(form, context, sample.page.pageId, sample.point, tol)
        const reference = line ? formAlignReference(sample.page.pageId, line) : null
        if (!reference)
          return {
            state: { ...state, error: FORM_ALIGN_LINE_MESSAGE },
            error: FORM_ALIGN_LINE_MESSAGE,
          }
        return { state: { ...state, align: { reference }, error: '' } }
      }
      const hit = formWidgetAt(form, sample.page.pageId, sample.point, tol)
      const entry = hit ? form.widgetById(hit) : undefined
      if (!entry)
        return {
          state: { ...state, error: FORM_ALIGN_EDGE_MESSAGE },
          error: FORM_ALIGN_EDGE_MESSAGE,
        }
      const delta = formAlignDelta(entry.widget.box, align.reference, sample.point)
      if (!delta.x && !delta.y) return { state: { ...state, error: '' } }
      // A selected box moves the selection with it; another box moves alone.
      const ids = selection.includes(entry.widget.id) ? selection : [entry.widget.id]
      return {
        state: { ...state, selection: ids, error: '' },
        mutations: [transformFormWidgetsMutation(form, ids, translation(delta), env.authoring)],
        refused: state,
      }
    }
    if (event.type === 'move') {
      const sample = pagePointer(event.pointer, context, null)
      return sample
        ? {
            state: {
              ...state,
              pointer: { pageId: sample.page.pageId, point: sample.point, inference: null },
            },
          }
        : { state }
    }
    if (event.type === 'escape')
      return {
        state: { ...state, align: align.reference ? { reference: null } : null, error: '' },
      }
    if (event.type === 'enter') return { state: { ...state, align: null, error: '' } }
    if (event.type === 'typed' && event.input.field === FORM_MODIFY_FIELD) {
      if (event.input.value === 'cancel') return { state: { ...state, align: null, error: '' } }
      return isFormModifyTool(event.input.value)
        ? startModify(state, event.input.value, context, env)
        : { state }
    }
    if (event.type === 'drag-start' || event.type === 'drag' || event.type === 'drag-end')
      return { state }
  }

  // ── Match properties: the source, then each box clicked ──
  if (state.match) {
    const match = state.match
    if (event.type === 'click') {
      const sample = pagePointer(event.pointer, context, null)
      if (!sample) return { state }
      const hit = formWidgetAt(form, sample.page.pageId, sample.point, sample.mmPerPixel * 3)
      if (!hit) return { state }
      if (!match.sourceId)
        return { state: { ...state, match: { sourceId: hit }, selection: [hit] } }
      if (hit === match.sourceId) return { state }
      const sourceId = match.sourceId
      return {
        state: { ...state, selection: [hit], error: '' },
        mutations: [
          formEditMutation(form, env.authoring, (step) => {
            const source = step.ids.widget(sourceId)
            const target = step.ids.widget(hit)
            const records = step.form().fields.flatMap((f) => f.widgets)
            const style = records.find((w) => w.id === source)?.style
            if (style && target)
              step.run(updateFormWidgetsMutation([{ id: target, patch: { style: { ...style } } }]))
          }),
        ],
        refused: state,
      }
    }
    if (event.type === 'escape' || event.type === 'enter')
      return { state: { ...state, match: null, error: '' } }
    if (event.type === 'typed' && event.input.field === FORM_MODIFY_FIELD) {
      if (event.input.value === 'cancel') return { state: { ...state, match: null } }
      return isFormModifyTool(event.input.value)
        ? startModify(state, event.input.value, context, env)
        : { state }
    }
    if (event.type === 'drag-start' || event.type === 'drag' || event.type === 'drag-end')
      return { state }
  }

  // ── Select's drags (only while no field tool is armed) ──
  if (!state.tool) {
    if (event.type === 'drag-start') {
      const sample = pagePointer(event.pointer, context, null)
      if (!sample) return { state }
      const tol = sample.mmPerPixel * FORM_GRIP_PICK_PX
      const pageId = sample.page.pageId
      const grip = formGripAt(form, selection, pageId, sample.point, tol)
      if (grip)
        return {
          state: {
            ...state,
            badge: null,
            press: { kind: 'resize', pageId, ...grip, to: formGripPoint(grip.box, grip.grip) },
          },
        }
      const hit = formWidgetAt(form, pageId, sample.point, sample.mmPerPixel * 3)
      if (hit) {
        const ids = selection.includes(hit)
          ? selection.filter((id) => form.widgetById(id)?.widget.pageId === pageId)
          : event.pointer.shift
            ? [...selection, hit]
            : [hit]
        return {
          state: {
            ...state,
            selection: ids,
            badge: null,
            press: { kind: 'move', pageId, from: sample.point, to: sample.point, ids },
          },
        }
      }
      return {
        state: {
          ...state,
          badge: null,
          press: {
            kind: 'marquee',
            pageId,
            from: sample.point,
            to: sample.point,
            add: !!event.pointer.shift,
          },
        },
      }
    }
    if (event.type === 'drag' && state.press) {
      const press = state.press
      const sample = pagePointer(event.pointer, context, press.pageId)
      if (!sample) return { state }
      if (press.kind === 'marquee')
        return { state: { ...state, press: { ...press, to: sample.point } } }
      const snap = snapped(sample, context)
      return {
        state: {
          ...state,
          press: { ...press, to: snap.point },
          pointer: { pageId: press.pageId, ...snap },
        },
      }
    }
    if (event.type === 'drag-end' && state.press) {
      const press = state.press
      const sample = pagePointer(event.pointer, context, press.pageId)
      const done: S = { ...state, press: null }
      if (!sample) return { state: done }
      const to = press.kind === 'marquee' ? sample.point : snapped(sample, context).point
      if (press.kind === 'marquee') {
        const picked = formMarqueeSelection(form, press.pageId, press.from, to)
        const next = press.add ? [...new Set([...selection, ...picked])] : picked
        return { state: { ...done, selection: next } }
      }
      if (press.kind === 'move') {
        const delta = { x: to.x - press.from.x, y: to.y - press.from.y }
        if (!delta.x && !delta.y) return { state: done }
        return {
          state: done,
          mutations: [
            transformFormWidgetsMutation(form, press.ids, translation(delta), env.authoring),
          ],
          refused: done,
        }
      }
      const box = resizedFormBox(press.box, press.grip, to)
      return {
        state: done,
        mutations: [
          patchFormWidgetsMutation(form, [{ id: press.id, patch: { box } }], env.authoring),
        ],
        refused: done,
      }
    }
    // The double-click's clicks selected the box under it: its name badge opens.
    if (event.type === 'double-click')
      return selection.length === 1
        ? { state: { ...state, badge: { widgetId: selection[0] } } }
        : { state }
    if (event.type === 'move') {
      const sample = pagePointer(event.pointer, context, null)
      return sample
        ? {
            state: {
              ...state,
              pointer: { pageId: sample.page.pageId, point: sample.point, inference: null },
            },
          }
        : null
    }
  }

  if (event.type !== 'typed') return null
  const { field, value } = event.input
  switch (field) {
    case FORM_MODIFY_FIELD:
      if (value === 'cancel') return { state }
      return isFormModifyTool(value) ? startModify(state, value, context, env) : { state }
    case FORM_NAMES_FIELD:
      return (FORM_COPY_NAMES as readonly unknown[]).includes(value)
        ? { state: { ...state, names: value as FormCopyNames } }
        : { state }
    case FORM_SELECT_ALL_FIELD: {
      if (typeof value !== 'string') return { state }
      const ids = form
        .pageWidgets(value)
        .filter(({ widget }) => !widget.hidden)
        .map(({ widget }) => widget.id)
      return { state: { ...state, selection: ids, badge: null } }
    }
    case FORM_CYCLE_FIELD: {
      const cycle = parse<{ step: number; pageId: string }>(value)
      if (!cycle) return { state }
      const current = selection.length ? form.widgetById(selection[selection.length - 1]) : null
      const pageId = current?.widget.pageId ?? cycle.pageId
      const list = form.pageWidgets(pageId).filter(({ widget }) => !widget.hidden)
      if (!list.length) return { state }
      const index = current ? list.findIndex(({ widget }) => widget.id === current.widget.id) : -1
      const next =
        index < 0
          ? cycle.step > 0
            ? 0
            : list.length - 1
          : (index + cycle.step + list.length) % list.length
      return { state: { ...state, selection: [list[next].widget.id], badge: null } }
    }
    case FORM_NUDGE_FIELD: {
      const delta = parse<Point2>(value)
      if (!delta || !selection.length || !Number.isFinite(delta.x) || !Number.isFinite(delta.y))
        return { state }
      return {
        state: { ...state, selection, error: '' },
        mutations: [
          transformFormWidgetsMutation(form, selection, translation(delta), env.authoring),
        ],
        refused: state,
      }
    }
    case FORM_CLIPBOARD_FIELD: {
      if (value === 'copy' || value === 'cut') {
        if (!selection.length) return { state }
        copyFormWidgets(env.document, form, selection, env.fileFields?.form ?? null)
        if (value === 'copy') return { state }
        return {
          state: { ...state, selection: [], badge: null },
          mutations: [deleteFormWidgetsMutation(selection, env.authoring)],
          refused: state,
        }
      }
      const paste = parse<{ paste: string; at: Point2 | null }>(value)
      const content = formClipboard()
      if (!paste || !content) return { state }
      const pageId = env.document.pages.some((p) => p.id === paste.paste)
        ? paste.paste
        : content.pageId
      const pasted = pasteFormWidgetsMutation(
        form,
        content,
        pageId,
        paste.at,
        state.names,
        env.authoring,
      )
      return {
        state: { ...state, selection: pasted.widgetIds, badge: null, error: '' },
        mutations: [pasted.mutation],
        refused: state,
      }
    }
    case FORM_COMMAND_FIELD: {
      const command = takeFormCommand(value)
      return command ? queued(state, command, env) : { state }
    }
    case FORM_KIND_FIELD: {
      const patch = typeof value === 'string' ? kindPatch(value) : null
      const fieldIds = fieldIdsOfSelection(form, selection)
      if (!patch || !fieldIds.length) return { state }
      return {
        state,
        mutations: [updateFormFieldsMutation(fieldIds, patch, env.authoring)],
        refused: state,
      }
    }
    case FORM_GROUPING_FIELD: {
      if (!selection.length || (value !== 'group' && value !== 'ungroup')) return { state }
      return {
        state: { ...state, selection, error: '' },
        mutations: [
          value === 'group'
            ? groupFormRadiosMutation(selection, {}, env.authoring)
            : ungroupFormRadiosMutation(selection, env.authoring),
        ],
        refused: state,
      }
    }
    case FORM_BAR_NAME_FIELD: {
      // The app confirms a name of another kind first (FA20) and queues `renameCommand`.
      if (typeof value !== 'string' || selection.length < 1) return { state }
      const command = renameCommand(selection[0], value)(form, env.authoring)
      if ('error' in command)
        return command.error
          ? { state: { ...state, error: command.error }, error: command.error }
          : { state }
      return { state: { ...state, error: '' }, mutations: [command.mutation], refused: state }
    }
    case FORM_BAR_REQUIRED_FIELD: {
      const fieldIds = fieldIdsOfSelection(form, selection)
      if (!fieldIds.length) return { state }
      return {
        state,
        mutations: [
          updateFormFieldsMutation(
            fieldIds,
            { required: value === true ? true : undefined },
            env.authoring,
          ),
        ],
        refused: state,
      }
    }
    case FORM_BAR_FONT_SIZE_FIELD: {
      const size = value === 'auto' ? 'auto' : Number(value)
      if (!selection.length || (size !== 'auto' && !(size > 0))) return { state }
      return {
        state,
        mutations: [
          patchFormWidgetsMutation(
            form,
            selection.map((id) => ({ id, patch: { style: { fontSize: size } } })),
            env.authoring,
          ),
        ],
        refused: state,
      }
    }
    default:
      return null
  }
}

function fieldIdsOfSelection(form: PdfDocumentForm, selection: readonly string[]): string[] {
  const out: string[] = []
  for (const id of selection) {
    const field = form.widgetById(id)?.field
    if (field && !out.includes(field.id)) out.push(field.id)
  }
  return out
}

function clickSelection(
  state: FormEditHost,
  sample: PdfPagePointer,
  form: PdfDocumentForm,
): string[] {
  const hit = formWidgetAt(form, sample.page.pageId, sample.point, sample.mmPerPixel * 3)
  const selection = state.selection
  if (!hit) return sample.shift ? selection : []
  if (!sample.shift) return [hit]
  return selection.includes(hit) ? selection.filter((id) => id !== hit) : [...selection, hit]
}

// ── Preview and bar ──────────────────────────────────────────────────────────────────────────

/** What the canvas shows for this module's state, or null (the placing preview then). */
export function formEditPreview(
  state: FormEditHost,
  context: PdfToolContext,
  env: FormEditEnv,
): PdfToolPreview | null {
  const form = env.form
  if (state.modify) {
    const view = markupModifyView(state.modify, modifyContext(env, state, context))
    const pageId =
      markupModifyPage(state.modify) ??
      (state.selection[0] ? form.widgetById(state.selection[0])?.widget.pageId : null) ??
      state.pointer?.pageId
    if (!pageId) return null
    const marks =
      state.pointer?.pageId === pageId
        ? inferenceMarks(state.pointer.inference, state.pointer.point)
        : null
    return {
      pageId,
      drafts: [...view.markups],
      markers: [
        ...(view.anchor ? [{ at: view.anchor, role: 'vertex' as const }] : []),
        ...(marks?.cursor ? [marks.cursor] : []),
      ],
      guides: [
        ...(view.axis ? [{ start: view.axis[0], end: view.axis[1] }] : []),
        ...(view.anchor && state.pointer?.pageId === pageId
          ? [{ start: view.anchor, end: state.pointer.point }]
          : []),
        ...(marks?.guides ?? []),
      ],
      measurements: [],
    }
  }
  if (state.align?.reference) {
    const ref = state.align.reference
    return {
      pageId: ref.pageId,
      drafts: [],
      markers: [],
      guides: [{ start: ref.start, end: ref.end }],
      measurements: [],
    }
  }
  const press = state.press
  if (!press) return null
  if (press.kind === 'marquee')
    return {
      pageId: press.pageId,
      drafts: [
        formOutlineMarkup(
          press.pageId,
          normalized(press.from, press.to),
          press.to.x < press.from.x,
        ),
      ],
      markers: [],
      guides: [],
      measurements: [],
    }
  const marks =
    state.pointer?.pageId === press.pageId
      ? inferenceMarks(state.pointer.inference, state.pointer.point)
      : null
  if (press.kind === 'resize')
    return {
      pageId: press.pageId,
      drafts: [formOutlineMarkup(press.pageId, resizedFormBox(press.box, press.grip, press.to))],
      markers: marks?.cursor ? [marks.cursor] : [],
      guides: marks?.guides ?? [],
      measurements: [],
    }
  const delta: Transform2D = translation({
    x: press.to.x - press.from.x,
    y: press.to.y - press.from.y,
  })
  return {
    pageId: press.pageId,
    drafts: press.ids.flatMap((id) => {
      const entry = form.widgetById(id)
      if (!entry) return []
      const b = entry.widget.box
      return [
        formOutlineMarkup(press.pageId, {
          minX: b.minX + delta.tx,
          minY: b.minY + delta.ty,
          maxX: b.maxX + delta.tx,
          maxY: b.maxY + delta.ty,
        }),
      ]
    }),
    markers: marks?.cursor ? [marks.cursor] : [],
    guides: [{ start: press.from, end: press.to }, ...(marks?.guides ?? [])],
    measurements: [],
  }
}

/** A text of the markups' modify tools in the words of form fields. */
const forFields = (text: string): string =>
  text.replace(/\bmarkups\b/g, 'form fields').replace(/\bmarkup\b/g, 'form field')

/** The title and prompt of a running modify tool, Align or Match properties; null for none. */
export function formEditPrompt(state: FormEditHost): { title: string; prompt: string } | null {
  if (state.modify)
    return {
      title: markupModifyTitle(state.modify.tool),
      prompt: forFields(markupModifyPrompt(state.modify)),
    }
  if (state.align)
    return {
      title: 'Align',
      prompt: state.align.reference
        ? 'Pick the edge of a form field to move onto the reference. Escape picks a new reference.'
        : 'Pick the reference: a form field edge, a line of the drawing or a page edge.',
    }
  if (state.match)
    return {
      title: 'Match properties',
      prompt: state.match.sourceId
        ? 'Click form fields to give them the style. Escape ends.'
        : FORM_MATCH_PICK_MESSAGE,
    }
  return null
}

const NAMES_OPTIONS = [
  { value: 'numbered', label: 'Numbered', tooltip: 'Copies get numbered names (qty_1, qty_2 …)' },
  { value: 'same', label: 'Same name', tooltip: 'Copies share the field’s name and value' },
]

const namesField = (names: FormCopyNames): PdfToolStatusField => ({
  kind: 'choice',
  field: FORM_NAMES_FIELD,
  label: 'Names',
  as: 'select',
  value: names,
  options: NAMES_OPTIONS,
})

/** The bar of a running modify tool: Names (Copy, Array, Mirror), Array's count and mode, Copy. */
export function formModifyBarFields(state: FormEditHost): PdfToolStatusField[] {
  const session = state.modify
  if (!session) return []
  const fields: PdfToolStatusField[] = []
  if (session.tool === 'copy' || session.tool === 'array' || session.tool === 'mirror')
    fields.push(namesField(state.names))
  if (session.tool === 'array')
    fields.push(
      {
        kind: 'count',
        field: FORM_ARRAY_COUNT_FIELD,
        label: 'Count',
        name: 'Array count',
        title: 'Items in the row, the original included',
        value: session.machine.array.count,
        min: 2,
        max: 100,
      },
      {
        kind: 'choice',
        field: FORM_ARRAY_MODE_FIELD,
        label: 'Array mode',
        as: 'buttons',
        value: session.machine.array.mode,
        options: [
          { value: 'spacing', label: 'Spacing', tooltip: 'The second point is the spacing' },
          { value: 'fit', label: 'Fit', tooltip: 'The second point is the last item' },
        ],
      },
    )
  if (session.tool === 'mirror')
    fields.push({
      kind: 'switch',
      field: FORM_MIRROR_COPY_FIELD,
      label: 'Copy',
      tooltip: 'Keep the originals',
      on: session.copy,
    })
  return fields
}

const KIND_TEXTISH = [
  { value: 'text', label: 'Text', tooltip: 'A text field' },
  { value: 'date', label: 'Date', tooltip: 'A text field with a date format' },
  { value: 'number', label: 'Number', tooltip: 'A text field with a number format' },
]
const KIND_MARKS = [
  { value: 'checkbox', label: 'Checkbox', tooltip: 'A checkbox' },
  { value: 'radio', label: 'Radio button', tooltip: 'A radio button' },
]
const FONT_SIZES = ['auto', '6', '8', '9', '10', '11', '12', '14', '16', '18', '20', '24'] as const

/** The modify commands of the selection bar (FA21), as buttons. */
const MODIFY_BUTTONS = [
  { value: 'move', label: 'Move', tooltip: 'Move (MV)' },
  { value: 'copy', label: 'Copy', tooltip: 'Copy (CO)' },
  { value: 'array', label: 'Array', tooltip: 'Linear Array (AR)' },
  { value: 'rotate', label: 'Rotate', tooltip: 'Rotate by 90° steps (RO)' },
  { value: 'mirror', label: 'Mirror', tooltip: 'Mirror, pick axis (MM)' },
  { value: 'align', label: 'Align', tooltip: 'Align (AL)' },
  { value: 'scale', label: 'Scale', tooltip: 'Scale (RE)' },
  { value: 'match', label: 'Match', tooltip: 'Match properties (MP)' },
]

/**
 * The selection bar for selected boxes (plan, "Selection bar and Inspector"): Kind, Name, Font
 * size, Required, Group and Ungroup for radio buttons, Names, and the modify commands.
 */
export function formSelectionBarFields(
  state: FormEditHost,
  form: PdfDocumentForm,
): PdfToolStatusField[] {
  const entries = state.selection.flatMap((id) => {
    const entry = form.widgetById(id)
    return entry ? [entry] : []
  })
  if (!entries.length) return []
  const fields: PdfToolStatusField[] = []
  const kinds = new Set(entries.map((entry) => formBarKind(form, entry.widget.id)))
  const textish = [...kinds].every((k) => k === 'text' || k === 'date' || k === 'number')
  const marks = [...kinds].every((k) => k === 'checkbox' || k === 'radio')
  if (textish || marks)
    fields.push({
      kind: 'choice',
      field: FORM_KIND_FIELD,
      label: 'Kind',
      as: 'select',
      value: kinds.size === 1 ? ([...kinds][0] ?? '') : '',
      options: textish ? KIND_TEXTISH : KIND_MARKS,
      ...(kinds.size > 1 ? { mixed: true } : {}),
    })
  const names = new Set(entries.map((entry) => entry.field.name))
  fields.push({
    kind: 'name',
    field: FORM_BAR_NAME_FIELD,
    label: 'Name',
    value: names.size === 1 ? entries[0].field.name : '',
    placeholder: names.size === 1 ? '' : 'Mixed',
    short: true,
    ...(names.size > 1 ? { disabled: true } : {}),
  })
  const sizes = new Set(entries.map((entry) => entry.widget.record?.style.fontSize ?? 'auto'))
  const signature = entries.some((entry) => entry.field.kind === 'signature')
  if (!marks && !signature)
    fields.push({
      kind: 'choice',
      field: FORM_BAR_FONT_SIZE_FIELD,
      label: 'Size',
      as: 'select',
      value: sizes.size === 1 ? String([...sizes][0]) : '',
      options: FONT_SIZES.map((size) => ({
        value: size,
        label: size === 'auto' ? 'Auto' : `${size} pt`,
        tooltip: size === 'auto' ? 'Fit the box' : `${size} pt`,
      })),
      ...(sizes.size > 1 ? { mixed: true } : {}),
    })
  if (!entries.every((entry) => entry.field.kind === 'button'))
    fields.push({
      kind: 'toggle',
      field: FORM_BAR_REQUIRED_FIELD,
      label: 'Required',
      tooltip: 'Required',
      on: entries.every((entry) => entry.field.required),
    })
  if (marks) {
    const options = [{ value: 'group', label: 'Group', tooltip: 'Make these one radio group' }]
    if (entries.some((entry) => entry.field.kind === 'radio'))
      options.push({ value: 'ungroup', label: 'Ungroup', tooltip: 'Each its own radio group' })
    fields.push({
      kind: 'choice',
      field: FORM_GROUPING_FIELD,
      label: 'Radio group',
      as: 'buttons',
      value: '',
      options,
    })
  }
  fields.push(namesField(state.names), {
    kind: 'choice',
    field: FORM_MODIFY_FIELD,
    label: 'Modify',
    as: 'buttons',
    value: '',
    options: MODIFY_BUTTONS,
  })
  return fields
}
