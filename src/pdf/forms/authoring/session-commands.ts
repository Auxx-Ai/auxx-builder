/**
 * Changes made from outside the Edit form session's tool (the Inspector, the selection bar, the
 * app's Edit commands) that run inside it (`FA-e`): the app queues a command and sends its token
 * under `FORM_COMMAND_FIELD`, so it runs with the session's adoption context, in its history
 * session (one undo step at Finish) and with the selection following an adoption. `onResult` hears
 * the refusal (null: done) synchronously.
 */
import type { HistoryMutation } from '../../../shell/history/document-history'
import {
  type FormAuthoringContext,
  type FormFieldPatch,
  type FormWidgetPatch,
  groupFormRadiosMutation,
  renameFormFieldMutation,
  ungroupFormRadiosMutation,
  updateFormFieldsMutation,
} from '../../commands/form-authoring'
import type { PdfDocument } from '../../model/document'
import type { PdfFormFieldKind } from '../../model/owned-form'
import type { PdfDocumentForm } from '../document-form'
import { formEditMutation, patchFormWidgetsMutation } from './widget-edit'

/** What a queued command gives: the command and the boxes to select after it, or a refusal. */
export type FormSessionCommandResult =
  | { mutation: HistoryMutation<PdfDocument>; select?: readonly string[] }
  | { error: string }

export interface FormSessionCommand {
  build(form: PdfDocumentForm, authoring: FormAuthoringContext): FormSessionCommandResult
  /** The refusal, or null once the command ran. */
  onResult?(refusal: string | null): void
}

const pending = new Map<string, FormSessionCommand>()
let sequence = 0

/** Queues `command`; the token goes to the session under `FORM_COMMAND_FIELD`. */
export function queueFormCommand(command: FormSessionCommand): string {
  const token = `form-command-${++sequence}`
  pending.set(token, command)
  return token
}

/** The queued command of `token`, removed from the queue; null when none. */
export function takeFormCommand(token: unknown): FormSessionCommand | null {
  if (typeof token !== 'string') return null
  const command = pending.get(token) ?? null
  pending.delete(token)
  return command
}

// ---------------------------------------------------------------------------------------------
// Builders

/** The fields of the boxes `widgetIds` (each once, in order). */
export function fieldIdsOf(form: PdfDocumentForm, widgetIds: readonly string[]): string[] {
  const out: string[] = []
  for (const id of widgetIds) {
    const field = form.widgetById(id)?.field
    if (field && !out.includes(field.id)) out.push(field.id)
  }
  return out
}

/** A field patch for the fields of the boxes `widgetIds` (the Inspector, the bar). */
export const fieldPatchCommand =
  (widgetIds: readonly string[], patch: FormFieldPatch | ((fieldId: string) => FormFieldPatch)) =>
  (form: PdfDocumentForm, authoring: FormAuthoringContext): FormSessionCommandResult => {
    const fieldIds = fieldIdsOf(form, widgetIds)
    if (!fieldIds.length) return { error: 'Select form fields first.' }
    if (typeof patch !== 'function')
      return { mutation: updateFormFieldsMutation(fieldIds, patch, authoring) }
    return {
      mutation: formEditMutation(form, authoring, (step) => {
        for (const id of fieldIds) {
          const resolved = step.ids.field(id)
          if (resolved) step.run(updateFormFieldsMutation([resolved], patch(id)))
        }
      }),
    }
  }

/** A patch of the boxes `widgetIds` (style, rotation, on value, lock). */
export const widgetPatchCommand =
  (
    widgetIds: readonly string[],
    patch: FormWidgetPatch | ((widgetId: string) => FormWidgetPatch),
  ) =>
  (form: PdfDocumentForm, authoring: FormAuthoringContext): FormSessionCommandResult => {
    const ids = widgetIds.filter((id) => form.widgetById(id))
    if (!ids.length) return { error: 'Select form fields first.' }
    return {
      mutation: patchFormWidgetsMutation(
        form,
        ids.map((id) => ({ id, patch: typeof patch === 'function' ? patch(id) : patch })),
        authoring,
      ),
    }
  }

/** What renaming the field of `widgetId` to `name` does (FA20). */
export type FormRenameKind =
  | { kind: 'unchanged' }
  | { kind: 'rename' }
  /** Another field has the name: the box joins it. */
  | { kind: 'join'; otherKind: PdfFormFieldKind }
  /** Another field of another kind has it: confirm, then convert and join. */
  | { kind: 'convert'; fromKind: PdfFormFieldKind; otherKind: PdfFormFieldKind }

export function formRenameKind(
  form: PdfDocumentForm,
  widgetId: string,
  name: string,
): FormRenameKind {
  const entry = form.widgetById(widgetId)
  const wanted = name.trim()
  if (!entry || !wanted || wanted === entry.field.name) return { kind: 'unchanged' }
  const other = form.byName.get(wanted)
  if (!other || other.id === entry.field.id) return { kind: 'rename' }
  if (other.kind === entry.field.kind) return { kind: 'join', otherKind: other.kind }
  return { kind: 'convert', fromKind: entry.field.kind, otherKind: other.kind }
}

/**
 * Renames the field of `widgetId` to `name`; a name another field has joins it, and with
 * `convert` (after the confirmation, FA20) the field first takes that field's kind.
 */
export const renameCommand =
  (widgetId: string, name: string, convert = false) =>
  (form: PdfDocumentForm, authoring: FormAuthoringContext): FormSessionCommandResult => {
    const what = formRenameKind(form, widgetId, name)
    const entry = form.widgetById(widgetId)
    if (!entry || what.kind === 'unchanged') return { error: '' }
    if (what.kind === 'convert' && !convert)
      return { error: `"${name.trim()}" is a field of another kind.` }
    const join = what.kind !== 'rename'
    if (what.kind !== 'convert')
      return {
        mutation: renameFormFieldMutation(entry.field.id, name.trim(), { join }, authoring),
        select: [widgetId],
      }
    return {
      mutation: formEditMutation(form, authoring, (step) => {
        const id = step.ids.field(entry.field.id)
        if (!id) return
        step.run(updateFormFieldsMutation([id], { kind: what.otherKind }))
        step.run(renameFormFieldMutation(id, name.trim(), { join: true }))
      }),
      select: [widgetId],
    }
  }

/** Group (FA32): the selected checkboxes and radio buttons into one new radio group. */
export const groupCommand =
  (widgetIds: readonly string[], force = false) =>
  (_form: PdfDocumentForm, authoring: FormAuthoringContext): FormSessionCommandResult => ({
    mutation: groupFormRadiosMutation(widgetIds, { force }, authoring),
    select: widgetIds,
  })

/** Ungroup (FA32): each selected radio button its own group. */
export const ungroupCommand =
  (widgetIds: readonly string[]) =>
  (_form: PdfDocumentForm, authoring: FormAuthoringContext): FormSessionCommandResult => ({
    mutation: ungroupFormRadiosMutation(widgetIds, authoring),
    select: widgetIds,
  })
