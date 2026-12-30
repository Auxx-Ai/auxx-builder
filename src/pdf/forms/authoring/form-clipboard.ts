/**
 * The form field clipboard of Edit form (`FA-e`): ⌘/Ctrl C and X copy the selected boxes with their
 * fields' properties; ⌘/Ctrl V pastes them at the cursor (or in place) with the session's **Names**
 * choice. Kept in memory for the app session, apart from the markups' clipboard; the system
 * clipboard is not written.
 */
import type { PdfFormFields } from '../../../integrations/pdf'
import type { Point2 } from '../../../geometry/vec2'
import type { HistoryMutation } from '../../../shell/history/document-history'
import {
  addFormWidgetMutation,
  createFormFieldMutation,
  type FormAuthoringContext,
} from '../../commands/form-authoring'
import { newPdfId, type PdfDocument } from '../../model/document'
import type { PdfFormBox, PdfFormFieldRecord, PdfFormWidgetRecord } from '../../model/owned-form'
import { adoptFileForm } from '../adopt'
import type { PdfDocumentForm } from '../document-form'
import {
  adoptedFormIds,
  copiedFormName,
  copiedOnValue,
  type FormCopyNames,
  formEditMutation,
} from './widget-edit'

/** One copied box with its field (the field's other boxes left out). */
export interface FormClipboardEntry {
  field: PdfFormFieldRecord
  widget: PdfFormWidgetRecord
}

export interface FormClipboard {
  pageId: string
  entries: FormClipboardEntry[]
}

let clipboard: FormClipboard | null = null
const listeners = new Set<() => void>()

const write = (next: FormClipboard | null): void => {
  clipboard = next
  for (const listener of [...listeners]) listener()
}

export const formClipboard = (): FormClipboard | null => clipboard
export const formClipboardHasFields = (): boolean => !!clipboard?.entries.length
/** Calls `listener` after each write of the clipboard (`useSyncExternalStore`); returns the unsubscribe. */
export function subscribeFormClipboard(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
/** Tests. */
export function setFormClipboard(next: FormClipboard | null): void {
  write(next)
}

/**
 * The selected boxes `ids` of `form` (on `document`) as clipboard entries; a file's form is read
 * through a dry adoption so its fields' properties come along.
 */
export function formClipboardOf(
  document: PdfDocument,
  form: PdfDocumentForm,
  ids: readonly string[],
  fileFields: PdfFormFields | null,
): FormClipboard | null {
  const owned = form.owned
    ? (document.records.form ?? null)
    : adoptFileForm(document, fileFields, newPdfId).form
  if (!owned) return null
  const resolver = adoptedFormIds(form, owned)
  const entries: FormClipboardEntry[] = []
  for (const id of ids) {
    const resolved = resolver.widget(id)
    for (const field of owned.fields)
      for (const widget of field.widgets)
        if (widget.id === resolved)
          entries.push({
            field: { ...structuredClone(field), widgets: [] },
            widget: structuredClone(widget),
          })
  }
  if (!entries.length) return null
  return { pageId: entries[0].widget.pageId, entries }
}

/** Copies the selection into the clipboard; false when nothing was copied. */
export function copyFormWidgets(
  document: PdfDocument,
  form: PdfDocumentForm,
  ids: readonly string[],
  fileFields: PdfFormFields | null,
): boolean {
  const next = formClipboardOf(document, form, ids, fileFields)
  if (next) write(next)
  return !!next
}

const boundsOf = (boxes: readonly PdfFormBox[]): PdfFormBox => ({
  minX: Math.min(...boxes.map((b) => b.minX)),
  minY: Math.min(...boxes.map((b) => b.minY)),
  maxX: Math.max(...boxes.map((b) => b.maxX)),
  maxY: Math.max(...boxes.map((b) => b.maxY)),
})

/**
 * Pastes `content` on `pageId`, its boxes' center on `at` (absent: in place), naming by `names`
 * (FA22): Numbered gives new fields `name_1` …; Same name adds the boxes to the field of that name
 * when it is of the same kind (else a new field of that name, numbered if taken). A radio button
 * joins its group when the group is there, with its on value numbered.
 */
export function pasteFormWidgetsMutation(
  form: PdfDocumentForm,
  content: FormClipboard,
  pageId: string,
  at: Point2 | null,
  names: FormCopyNames,
  context: FormAuthoringContext = {},
): { mutation: HistoryMutation<PdfDocument>; widgetIds: string[] } {
  const newId = context.newId ?? newPdfId
  const box = boundsOf(content.entries.map((entry) => entry.widget.box))
  const dx = at ? at.x - (box.minX + box.maxX) / 2 : 0
  const dy = at ? at.y - (box.minY + box.maxY) / 2 : 0
  const widgetIds = content.entries.map(() => newId())
  const mutation = formEditMutation(form, context, (step) => {
    const fresh = new Map<string, PdfFormFieldRecord>()
    content.entries.forEach((entry, k) => {
      const { fileRef: _fileRef, locked: _locked, ...rest } = structuredClone(entry.widget)
      const widget: PdfFormWidgetRecord = {
        ...rest,
        id: widgetIds[k],
        pageId,
        box: {
          minX: rest.box.minX + dx,
          minY: rest.box.minY + dy,
          maxX: rest.box.maxX + dx,
          maxY: rest.box.maxY + dy,
        },
      }
      const fields = step.form().fields
      const same = fields.find((f) => f.name === entry.field.name && f.kind === entry.field.kind)
      if (same && (entry.field.kind === 'radio' || names === 'same')) {
        if (entry.field.kind === 'radio')
          widget.onValue = copiedOnValue(
            widget.onValue ?? 'Choice',
            same.widgets.map((w) => w.onValue ?? ''),
          )
        step.run(addFormWidgetMutation(same.id, widget))
        return
      }
      let target = fresh.get(entry.field.id)
      if (!target) {
        const taken = [...fields.map((f) => f.name), ...[...fresh.values()].map((f) => f.name)]
        const clash = taken.includes(entry.field.name)
        const name =
          names === 'same' && !clash ? entry.field.name : copiedFormName(entry.field.name, taken)
        const { fileRef: _ref, ...field } = structuredClone(entry.field)
        target = { ...field, id: newId(), name, widgets: [] }
        fresh.set(entry.field.id, target)
      }
      target.widgets.push(widget)
    })
    for (const field of fresh.values()) step.run(createFormFieldMutation(field))
  })
  return { mutation, widgetIds }
}
