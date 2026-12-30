/**
 * Field boxes (widgets) as items the modify tools act on (`FA-e`): their boxes moved, turned in
 * quarter turns, scaled and mirrored, copied with numbered or shared names, each change one command
 * of the PDF funnel built from the authoring commands (`commands/form-authoring.ts`).
 *
 * - **Adoption (FA17):** while the form is the file's, the first command adopts it. A command made
 *   of several authoring commands adopts first (`formEditMutation`) and finds the records of the
 *   file's fields and boxes by name and by their order on the page (`adoptedFormIds`), since only
 *   the first command could resolve the ids `documentForm` gave them.
 * - **Rotation:** PDF widgets turn by `/R` 0, 90, 180 or 270 only; any other angle is refused with
 *   `FORM_TURN_MESSAGE`. A turned box's content follows (`rotation` adds the quarter turns).
 * - **Mirror** places the box where its mirror image lies; the box's content is never mirrored
 *   (PDF has no mirrored widget). An axis that is not horizontal or vertical keeps the box's size
 *   about its mirrored center.
 * - **Copies (FA22):** **Numbered** names each copied field `name_1`, `name_2` … (counting on from
 *   a name that ends in `_n`); **Same name** adds the copies to the field (one shared value). A
 *   copied radio button stays in its group with its on value numbered the same way.
 */
import {
  applyPoint,
  isMirror,
  rotationOf,
  scaleOf,
  type Transform2D,
} from '../../../editor/actions/transform'
import type { Point2 } from '../../../geometry/vec2'
import type { HistoryMutation } from '../../../shell/history/document-history'
import {
  adoptFormMutation,
  addFormWidgetMutation,
  createFormFieldMutation,
  type FormAuthoringContext,
  type FormWidgetPatch,
  FORM_WIDGET_LOCKED_MESSAGE,
  updateFormWidgetsMutation,
} from '../../commands/form-authoring'
import { refuse } from '../../commands/markups'
import { newPdfId, type PdfDocument } from '../../model/document'
import {
  formFieldNameClash,
  type PdfFormBox,
  type PdfFormFieldRecord,
  type PdfFormWidgetRecord,
  type PdfFormWidgetRotation,
  type PdfOwnedForm,
} from '../../model/owned-form'
import type { PdfDocumentForm } from '../document-form'

/** How copies are named (FA22): numbered fields, or more boxes of the same field. */
export type FormCopyNames = 'numbered' | 'same'
export const FORM_COPY_NAMES: readonly FormCopyNames[] = ['numbered', 'same']

export const FORM_TURN_MESSAGE = 'Form fields turn in steps of 90° only.'
export const FORM_WIDGETS_ONE_PAGE_MESSAGE = 'Select form fields on one page.'
export const FORM_NOTHING_SELECTED_MESSAGE = 'Select form fields first.'

const EPS = 1e-9

/**
 * The name of a copy of `base` (FA22): `base_1`, `base_2` … the first free; a name that already
 * ends in `_n` counts on from `n + 1`. Free means no clash with `taken` (`formFieldNameClash`).
 */
export function copiedFormName(base: string, taken: Iterable<string>): string {
  const names = [...taken]
  const numbered = /^(.*)_(\d+)$/.exec(base)
  const stem = numbered ? numbered[1] : base
  let n = numbered ? Number(numbered[2]) + 1 : 1
  while (formFieldNameClash(`${stem}_${n}`, names)) n++
  return `${stem}_${n}`
}

/** An on value for a copied radio button among the group's `taken` values (FA22). */
export function copiedOnValue(base: string, taken: Iterable<string>): string {
  const values = new Set(taken)
  const numbered = /^(.*)_(\d+)$/.exec(base)
  const stem = numbered ? numbered[1] : base
  let n = numbered ? Number(numbered[2]) + 1 : 1
  while (values.has(`${stem}_${n}`)) n++
  return `${stem}_${n}`
}

const corners = (box: PdfFormBox): Point2[] => [
  { x: box.minX, y: box.minY },
  { x: box.maxX, y: box.minY },
  { x: box.maxX, y: box.maxY },
  { x: box.minX, y: box.maxY },
]

const boundsOf = (points: readonly Point2[]): PdfFormBox => ({
  minX: Math.min(...points.map((p) => p.x)),
  minY: Math.min(...points.map((p) => p.y)),
  maxX: Math.max(...points.map((p) => p.x)),
  maxY: Math.max(...points.map((p) => p.y)),
})

/** The linear part maps the axes onto the axes (quarter turns, axis mirrors, scales). */
const keepsAxes = (t: Transform2D): boolean =>
  (Math.abs(t.b) < EPS && Math.abs(t.c) < EPS) || (Math.abs(t.a) < EPS && Math.abs(t.d) < EPS)

/** The quarter turns (0 to 3, counter-clockwise) of a rigid turn; null for another angle. */
export function formQuarterTurns(t: Transform2D): number | null {
  if (isMirror(t)) return 0
  const quarter = rotationOf(t) / (Math.PI / 2)
  const turns = Math.round(quarter)
  if (Math.abs(quarter - turns) > 1e-6) return null
  return ((turns % 4) + 4) % 4
}

/** The box `transform` makes of `box` (see the file's notes for mirrors). */
export function transformedFormBox(box: PdfFormBox, t: Transform2D): PdfFormBox {
  if (keepsAxes(t)) return boundsOf(corners(box).map((p) => applyPoint(t, p)))
  const center = applyPoint(t, { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 })
  const k = scaleOf(t) ?? 1
  const hw = ((box.maxX - box.minX) / 2) * k
  const hh = ((box.maxY - box.minY) / 2) * k
  return { minX: center.x - hw, minY: center.y - hh, maxX: center.x + hw, maxY: center.y + hh }
}

/** The patch that moves a box by `transform` (box and turn); throws `FORM_TURN_MESSAGE`. */
export function transformedWidgetPatch(
  widget: Pick<PdfFormWidgetRecord, 'box' | 'rotation'>,
  t: Transform2D,
): { box: PdfFormBox; rotation: PdfFormWidgetRotation } {
  const turns = formQuarterTurns(t)
  if (turns === null) refuse(FORM_TURN_MESSAGE)
  return {
    box: transformedFormBox(widget.box, t),
    rotation: ((widget.rotation + turns * 90) % 360) as PdfFormWidgetRotation,
  }
}

// ---------------------------------------------------------------------------------------------
// Adoption inside a compound command

/** Ids of the records an adopted form gave the fields and boxes of `before`. */
export interface FormIdResolver {
  field(id: string): string | undefined
  widget(id: string): string | undefined
}

/**
 * The records of `after` (an owned form) for the ids of `before` (the form as it was, owned or the
 * file's): the same id when `after` has it, else the field of the same name and the box at the
 * same place in that field's boxes on the page (adoption leaves hidden boxes out), else a box of
 * the page with the same rectangle (a field renamed in the same step).
 */
export function adoptedFormIds(before: PdfDocumentForm, after: PdfOwnedForm): FormIdResolver {
  const fields = new Map(after.fields.map((field) => [field.id, field]))
  const widgets = new Map<string, PdfFormWidgetRecord>()
  for (const field of after.fields)
    for (const widget of field.widgets) widgets.set(widget.id, widget)
  const byName = new Map(after.fields.map((field) => [field.name, field]))
  return {
    field(id) {
      if (fields.has(id)) return id
      const old = before.fieldById(id)
      return old ? byName.get(old.name)?.id : undefined
    },
    widget(id) {
      if (widgets.has(id)) return id
      const entry = before.widgetById(id)
      if (!entry) return undefined
      const { field, widget } = entry
      const field2 = byName.get(field.name)
      if (field2) {
        const shown = field.widgets.filter((w) => !w.hidden && w.pageId === widget.pageId)
        const index = shown.findIndex((w) => w.id === widget.id)
        const onPage = field2.widgets.filter((w) => w.pageId === widget.pageId)
        if (index >= 0 && onPage[index]) return onPage[index].id
      }
      const same = (a: PdfFormBox, b: PdfFormBox) =>
        Math.abs(a.minX - b.minX) < 1e-6 &&
        Math.abs(a.minY - b.minY) < 1e-6 &&
        Math.abs(a.maxX - b.maxX) < 1e-6 &&
        Math.abs(a.maxY - b.maxY) < 1e-6
      for (const candidate of widgets.values())
        if (candidate.pageId === widget.pageId && same(candidate.box, widget.box))
          return candidate.id
      return undefined
    },
  }
}

/** The selection `ids` (of `before`) as the ids of `after`; ids neither has are dropped. */
export function remapFormSelection(
  before: PdfDocumentForm,
  after: PdfDocumentForm,
  ids: readonly string[],
): string[] {
  const owned = after.owned ? after.fields.flatMap((f) => (f.record ? [f.record] : [])) : null
  if (!owned || before.owned) return ids.filter((id) => after.widgetById(id))
  const resolver = adoptedFormIds(before, { fields: owned, tabOrder: {} })
  const out: string[] = []
  for (const id of ids) {
    const next = resolver.widget(id)
    if (next && !out.includes(next)) out.push(next)
  }
  return out
}

/** One step of a compound command: the candidate, its owned form and the id resolver. */
export interface FormEditStep {
  candidate: PdfDocument
  base: PdfDocument
  /** The candidate's owned form now (read again after each `run`). */
  form(): PdfOwnedForm
  ids: FormIdResolver
  /** Runs an authoring command on the candidate. */
  run(mutation: HistoryMutation<PdfDocument>): void
}

/**
 * A command made of several authoring commands on the form `before`: adopts the file's form first
 * (FA17), then `build` runs its commands with the ids resolved.
 */
export function formEditMutation(
  before: PdfDocumentForm,
  context: FormAuthoringContext,
  build: (step: FormEditStep) => void,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    adoptFormMutation(context)(candidate, base)
    const owned = () => candidate.records.form as PdfOwnedForm
    const ids = adoptedFormIds(before, owned())
    build({
      candidate,
      base,
      form: owned,
      ids,
      run: (mutation) => mutation(candidate, base),
    })
  }
}

/** The boxes' records in the candidate, by resolved id; refuses ids that are gone. */
function located(
  step: FormEditStep,
  ids: readonly string[],
): { field: PdfFormFieldRecord; widget: PdfFormWidgetRecord }[] {
  const out: { field: PdfFormFieldRecord; widget: PdfFormWidgetRecord }[] = []
  for (const id of ids) {
    const resolved = step.ids.widget(id)
    let found: { field: PdfFormFieldRecord; widget: PdfFormWidgetRecord } | null = null
    for (const field of step.form().fields)
      for (const widget of field.widgets) if (widget.id === resolved) found = { field, widget }
    if (!found) refuse('This form field box is no longer in the document.')
    out.push(found)
  }
  return out
}

// ---------------------------------------------------------------------------------------------
// Commands

/** Moves, turns, scales or mirrors the boxes `ids` of `before` in place, one step. */
export function transformFormWidgetsMutation(
  before: PdfDocumentForm,
  ids: readonly string[],
  transform: Transform2D,
  context: FormAuthoringContext = {},
): HistoryMutation<PdfDocument> {
  return formEditMutation(before, context, (step) => {
    const updates = located(step, ids).map(({ widget }) => {
      if (widget.locked) refuse(FORM_WIDGET_LOCKED_MESSAGE)
      return { id: widget.id, patch: transformedWidgetPatch(widget, transform) as FormWidgetPatch }
    })
    step.run(updateFormWidgetsMutation(updates))
  })
}

/** Patches of the boxes `ids` of `before` (a resize, a style), one step. */
export function patchFormWidgetsMutation(
  before: PdfDocumentForm,
  updates: readonly { id: string; patch: FormWidgetPatch }[],
  context: FormAuthoringContext = {},
): HistoryMutation<PdfDocument> {
  return formEditMutation(before, context, (step) => {
    step.run(
      updateFormWidgetsMutation(
        updates.map(({ id, patch }) => ({ id: step.ids.widget(id) ?? id, patch })),
      ),
    )
  })
}

/** What a copy command adds: the command, and the new boxes' ids (to select). */
export interface FormCopies {
  mutation: HistoryMutation<PdfDocument>
  widgetIds: string[]
}

/** A field record copied without its boxes or file reference, named `name`. */
function copiedField(field: PdfFormFieldRecord, name: string, id: string): PdfFormFieldRecord {
  const { widgets: _widgets, fileRef: _fileRef, ...rest } = structuredClone(field)
  return { ...rest, id, name, widgets: [] }
}

/** A box copied under `id`, unlocked, without its file reference, moved by `transform`. */
function copiedWidget(
  widget: PdfFormWidgetRecord,
  id: string,
  transform: Transform2D,
): PdfFormWidgetRecord {
  const { fileRef: _fileRef, locked: _locked, ...rest } = structuredClone(widget)
  return { ...rest, id, ...transformedWidgetPatch(widget, transform) }
}

/**
 * Copies of the boxes `ids` of `before`, one set per transform (Copy, Mirror with Copy: one;
 * Array: one per displacement), named by `names` (FA22). Boxes of one field copied together make
 * one new field per set. The copies' ids come first from `newId`, so they can be selected.
 */
export function copyFormWidgetsMutation(
  before: PdfDocumentForm,
  ids: readonly string[],
  transforms: readonly Transform2D[],
  names: FormCopyNames,
  context: FormAuthoringContext = {},
): FormCopies {
  const newId = context.newId ?? newPdfId
  const widgetIds = transforms.flatMap(() => ids.map(() => newId()))
  const mutation = formEditMutation(before, context, (step) => {
    const sources = located(step, ids)
    let k = 0
    for (const transform of transforms) {
      const fresh = new Map<string, PdfFormFieldRecord>()
      for (const { field, widget } of sources) {
        const copy = copiedWidget(widget, widgetIds[k++], transform)
        if (field.kind === 'radio') {
          const current = step.form().fields.find((f) => f.id === field.id) ?? field
          copy.onValue = copiedOnValue(
            widget.onValue ?? 'Choice',
            current.widgets.map((w) => w.onValue ?? ''),
          )
          step.run(addFormWidgetMutation(field.id, copy))
        } else if (names === 'same') step.run(addFormWidgetMutation(field.id, copy))
        else {
          let target = fresh.get(field.id)
          if (!target) {
            const taken = [
              ...step.form().fields.map((f) => f.name),
              ...[...fresh.values()].map((f) => f.name),
            ]
            target = copiedField(field, copiedFormName(field.name, taken), newId())
            fresh.set(field.id, target)
          }
          target.widgets.push(copy)
        }
      }
      for (const field of fresh.values()) step.run(createFormFieldMutation(field))
    }
  })
  return { mutation, widgetIds }
}
