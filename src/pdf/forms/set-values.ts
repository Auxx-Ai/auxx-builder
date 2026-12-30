/**
 * Set-wide form values (`FA-j`): a member's field with Value from: Set shows and writes the value
 * of its name in the Set (`ProjectDocument.formValues`, set schema 4). Typing into such a field in
 * any member is one step of the Set's own undo history (`SetEditor`, as the Set's other edits),
 * never a step of the member document. A member opened outside its Set shows its own value
 * (`links.ts`).
 */
import type { ProjectDocument } from '../../persistence/project-document'
import { reviseProjectDocument } from '../../persistence/project-document'
import { type PdfFormValue, sameFormValue, UNSAVEABLE_FIELD_NAME } from '../model/form'
import type { SetEditOutcome, SetEditor } from '../project/set-editor'
import type { FormLinkSet } from './links'

/**
 * The set with `value` as its form value of `name` (null removes it); the same set when nothing
 * changes, or the refusal.
 */
export function setFormValueEdit(
  set: ProjectDocument,
  name: string,
  value: PdfFormValue | null,
): ProjectDocument | string {
  if (!name.trim() || name === UNSAVEABLE_FIELD_NAME)
    return `A field named “${name}” cannot hold a project-wide value.`
  const current =
    set.formValues && Object.hasOwn(set.formValues, name) ? set.formValues[name] : null
  if (current === null && value === null) return set
  if (current !== null && value !== null && sameFormValue(current, value)) return set
  return reviseProjectDocument(set, (draft) => {
    const values = { ...draft.formValues }
    if (value === null) delete values[name]
    else values[name] = structuredClone(value)
    draft.formValues = values
  })
}

/** Writes the Set's value of field `name` as one step of the Set's undo history. */
export function writeSetFormValue(
  editor: Pick<SetEditor, 'edit'>,
  setId: string,
  name: string,
  value: PdfFormValue | null,
  options: { dryRun?: boolean } = {},
): Promise<SetEditOutcome> {
  return editor.edit(setId, `Fill ${name}`, (set) => setFormValueEdit(set, name, value), options)
}

/**
 * The Set a document is shown in, as its links read it, and the project name: the active set when
 * the document is one of its members; null outside.
 */
export function formLinkSetFor(
  set: Pick<ProjectDocument, 'name' | 'members' | 'formValues'> | null | undefined,
  documentId: string,
): { set: FormLinkSet; project: string } | null {
  if (!set?.members.some((member) => member.documentId === documentId)) return null
  return { set: set.formValues ? { formValues: set.formValues } : {}, project: set.name }
}
