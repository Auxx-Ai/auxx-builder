/**
 * Field boxes as the target of the PDF's modify machines in Edit form (`FA-e`): Move, Copy, Array,
 * Rotate, Scale and Mirror run the markups' machines (`src/pdf/edit/modify-session.ts`) with these
 * targets in the context (`MarkupModifyContext. targets`), `ids` naming the selected boxes. Same
 * policy as markups; the texts say "form fields".
 *
 * - Members: boxes of one page; locked boxes refuse everything but Copy (as locked markups).
 * - Rotate turns by quarter turns only (`FORM_TURN_MESSAGE` otherwise, in the status bar).
 * - Copy, Array and Mirror with Copy name the copies by the session's **Names** choice (FA22).
 * - Previews are the boxes as rectangles in the selection blue.
 */
import type { ModifyToolTexts } from '../../../editor/actions/modify-policy-types'
import type {
  ModifyApplied,
  ModifyMembers,
  ModifyToolId,
} from '../../../editor/actions/modify-contracts'
import { type Transform2D, translation } from '../../../editor/actions/transform'
import type { FormAuthoringContext } from '../../commands/form-authoring'
import type {
  MarkupMembers,
  MarkupModifyCommit,
  MarkupModifyContext,
  MarkupModifyPreview,
  MarkupModifyTarget,
  MarkupMoveTarget,
} from '../../edit/modify-target'
import { PDF_MARKUP_MODIFY_POLICY, PDF_MARKUP_MODIFY_TEXTS } from '../../edit/modify-target'
import { clonePdfDocument, type PdfDocument } from '../../model/document'
import type { HistoryMutation } from '../../../shell/history/document-history'
import { type PdfDocumentForm, documentForm } from '../document-form'
import type { PdfFormFieldIndex } from '../field-cache'
import { formOutlineMarkup } from './outline-draft'
import {
  copyFormWidgetsMutation,
  FORM_NOTHING_SELECTED_MESSAGE,
  FORM_WIDGETS_ONE_PAGE_MESSAGE,
  type FormCopyNames,
  transformedWidgetPatch,
  transformFormWidgetsMutation,
} from './widget-edit'

/** What the targets read besides the context: the file's fields, the Names choice, ids. */
export interface FormWidgetModifyPort {
  fileFields(): PdfFormFieldIndex | null
  names(): FormCopyNames
  newId?: () => string
}

export const FORM_WIDGET_LOCKED_REFUSAL = 'A locked form field cannot be changed. Unlock it first.'
const NOT_OFFERED = 'This tool is not available for form fields.'

/** A text of the markup tools in the words of form fields. */
const forFields = (text: string): string =>
  text.replace(/\bmarkups\b/g, 'form fields').replace(/\bmarkup\b/g, 'form field')

const mapTexts = (texts: ModifyToolTexts): ModifyToolTexts => ({
  ...texts,
  prompts: Object.fromEntries(
    Object.entries(texts.prompts).map(([key, value]) => [key, forFields(value as string)]),
  ) as ModifyToolTexts['prompts'],
  refusals: Object.fromEntries(
    Object.entries(texts.refusals).map(([key, value]) => [key, forFields(value as string)]),
  ) as ModifyToolTexts['refusals'],
})

/** The modify tools' prompts and refusals for form fields. */
export const FORM_WIDGET_MODIFY_TEXTS: Readonly<Record<string, ModifyToolTexts>> = Object.freeze(
  Object.fromEntries(
    Object.entries(PDF_MARKUP_MODIFY_TEXTS).map(([tool, texts]) => [tool, mapTexts(texts)]),
  ),
)

const EMPTY_TEXTS: ModifyToolTexts = Object.freeze({ title: '', prompts: {}, refusals: {} })

const errorMessage = (error: unknown): string | null =>
  error instanceof Error && error.message ? error.message : null

/** Runs `mutation` on a copy of `document`, throwing its refusal as the commit would. */
function dryRun(document: PdfDocument, mutation: HistoryMutation<PdfDocument>): void {
  mutation(clonePdfDocument(document), document)
}

/** The form fields' modify targets over `port` (one pair per Edit form session). */
export function formWidgetModifyTargets(port: FormWidgetModifyPort): {
  move: MarkupMoveTarget
  modify: MarkupModifyTarget
} {
  const formOf = (context: MarkupModifyContext): PdfDocumentForm =>
    documentForm(context.document, port.fileFields())
  const authoring = (): FormAuthoringContext => ({
    fileFields: port.fileFields()?.form ?? null,
    ...(port.newId ? { newId: port.newId } : {}),
  })

  function members(context: MarkupModifyContext, copies: boolean): ModifyMembers<MarkupMembers> {
    const form = formOf(context)
    const entries = context.ids.flatMap((id) => {
      const entry = form.widgetById(id)
      return entry ? [entry] : []
    })
    if (!entries.length) return { refusal: FORM_NOTHING_SELECTED_MESSAGE }
    const pageId = entries[0].widget.pageId
    if (entries.some((entry) => entry.widget.pageId !== pageId))
      return { refusal: FORM_WIDGETS_ONE_PAGE_MESSAGE }
    if (!copies && entries.some((entry) => entry.widget.locked))
      return { refusal: FORM_WIDGET_LOCKED_REFUSAL }
    return { members: { pageId, ids: entries.map((entry) => entry.widget.id) }, note: '' }
  }

  function apply(
    context: MarkupModifyContext,
    m: MarkupMembers,
    transforms: readonly Transform2D[],
    copy: boolean,
  ): ModifyApplied<MarkupModifyCommit> {
    const form = formOf(context)
    if (copy) {
      const copies = copyFormWidgetsMutation(form, m.ids, transforms, port.names(), authoring())
      dryRun(context.document, copies.mutation)
      return { commit: { mutation: copies.mutation, selectIds: copies.widgetIds }, note: '' }
    }
    const mutation = transformFormWidgetsMutation(form, m.ids, transforms[0], authoring())
    dryRun(context.document, mutation)
    return { commit: { mutation, selectIds: [...m.ids] }, note: '' }
  }

  function preview(
    context: MarkupModifyContext,
    m: MarkupMembers,
    transforms: readonly Transform2D[],
  ): MarkupModifyPreview | { error: string } {
    const form = formOf(context)
    const out: MarkupModifyPreview = []
    try {
      transforms.forEach((transform, k) => {
        for (const id of m.ids) {
          const entry = form.widgetById(id)
          if (!entry) continue
          const { box } = transformedWidgetPatch(entry.widget, transform)
          out.push(formOutlineMarkup(entry.widget.pageId, box, false, `${id}:form${k}`))
        }
      })
    } catch (error) {
      return { error: errorMessage(error) ?? NOT_OFFERED }
    }
    return out
  }

  const base = {
    mode: 'design' as const,
    policy: PDF_MARKUP_MODIFY_POLICY,
    texts: (tool: ModifyToolId): ModifyToolTexts => FORM_WIDGET_MODIFY_TEXTS[tool] ?? EMPTY_TEXTS,
    refusalOf: errorMessage,
    available: (context: MarkupModifyContext) => {
      const result = members(context, false)
      return 'refusal' in result
        ? { allowed: false as const, reason: result.refusal }
        : { allowed: true as const }
    },
  }

  const move: MarkupMoveTarget = {
    ...base,
    members: (context, tool) => members(context, tool === 'copy' || tool === 'array'),
    selected(context) {
      const form = formOf(context)
      const ids = context.ids.filter((id) => form.widgetById(id))
      return { pageId: ids.length ? form.widgetById(ids[0])!.widget.pageId : '', ids }
    },
    apply(context, m, edit) {
      if (edit.tool === 'array') return apply(context, m, edit.displacements.map(translation), true)
      return apply(context, m, [translation(edit.delta)], edit.tool === 'copy')
    },
    preview(context, m, edit) {
      if (edit.tool === 'array') return preview(context, m, edit.displacements.map(translation))
      return preview(context, m, [translation(edit.delta)])
    },
  }

  const modify: MarkupModifyTarget = {
    ...base,
    members(context, tool) {
      if (tool !== 'rotate' && tool !== 'scale' && tool !== 'mirror')
        return { refusal: NOT_OFFERED }
      return members(context, false)
    },
    apply: (context, m, transform, options) => apply(context, m, [transform], options.copy),
    preview: (context, m, transform) => preview(context, m, [transform]),
  }

  return { move, modify }
}
