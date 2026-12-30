/**
 * Working with Detect and Table fill proposals (`FA-i`): dropping them one by one or by marquee,
 * switching a Table fill column between text and checkbox, and turning the kept ones into field
 * records. Pure; the strip and overlay (`form-proposals.tsx`) and `acceptFormProposalsMutation` use
 * them.
 */
import { newPdfId } from '../model/document'
import {
  FORM_FIELD_NAME_STEMS,
  type PdfFormBox,
  type PdfFormFieldRecord,
  uniqueFormFieldName,
} from '../model/owned-form'
import { newFormField } from '../commands/form-authoring'
import { type FormFieldProposal, inFormReadingOrder, tableCellWidgetBox } from './detect'

/** The proposals without `ids`. */
export const dropFormProposals = (
  proposals: readonly FormFieldProposal[],
  ids: Iterable<string>,
): FormFieldProposal[] => {
  const drop = new Set(ids)
  return proposals.filter((proposal) => !drop.has(proposal.id))
}

/** The proposals with `ids`, in the order of `proposals`. */
export const pickFormProposals = (
  proposals: readonly FormFieldProposal[],
  ids: Iterable<string>,
): FormFieldProposal[] => {
  const keep = new Set(ids)
  return proposals.filter((proposal) => keep.has(proposal.id))
}

/**
 * The ids of the proposals on `pageId` a marquee (page mm) takes: wholly inside (`window`, a
 * left-to-right drag) or touching it (`crossing`, right to left), as markups are selected.
 */
export function formProposalsInMarquee(
  proposals: readonly FormFieldProposal[],
  pageId: string,
  rect: PdfFormBox,
  mode: 'window' | 'crossing' = 'window',
): string[] {
  return proposals
    .filter((proposal) => {
      if (proposal.pageId !== pageId) return false
      const box = proposal.box
      return mode === 'window'
        ? box.minX >= rect.minX &&
            box.maxX <= rect.maxX &&
            box.minY >= rect.minY &&
            box.maxY <= rect.maxY
        : box.maxX >= rect.minX &&
            box.minX <= rect.maxX &&
            box.maxY >= rect.minY &&
            box.minY <= rect.maxY
    })
    .map((proposal) => proposal.id)
}

/** Table fill (FA31): the proposals of `column` as `kind`, their boxes made from their cells. */
export function setTableColumnKind(
  proposals: readonly FormFieldProposal[],
  column: number,
  kind: 'text' | 'checkbox',
): FormFieldProposal[] {
  return proposals.map((proposal) =>
    proposal.table?.column === column && proposal.kind !== kind
      ? { ...proposal, kind, box: tableCellWidgetBox(proposal.table.cell, kind) }
      : proposal,
  )
}

/** "1 field", "12 fields". */
export const formFieldsCount = (count: number): string =>
  count === 1 ? '1 field' : `${count} fields`

/** The strip's count while reviewing: `left` proposals of the `found` ones. */
export const formProposalsStatus = (left: number, found: number): string =>
  left ? `${formFieldsCount(left)} proposed` : found ? 'Nothing left to review' : 'No fields found'

/** The history and toast text of an Accept. */
export const acceptedFormProposalsLabel = (count: number): string => `Add ${formFieldsCount(count)}`

/**
 * The field records of `proposals` (one per proposal; radio buttons of one group as one field
 * with a widget each), in reading order per page, named again against `taken` (the document may
 * have gained fields since Detect ran): a proposed name that is taken now gets `_2`, `_3`.
 */
export function formFieldsFromProposals(
  proposals: readonly FormFieldProposal[],
  taken: Iterable<string>,
  newId: () => string = newPdfId,
  pageOrder: readonly string[] = [],
): PdfFormFieldRecord[] {
  const pageRank = new Map(pageOrder.map((id, i) => [id, i]))
  const byPage = new Map<string, FormFieldProposal[]>()
  for (const proposal of proposals) {
    const list = byPage.get(proposal.pageId)
    if (list) list.push(proposal)
    else byPage.set(proposal.pageId, [proposal])
  }
  const ordered = [...byPage.entries()]
    .sort(([a], [b]) => (pageRank.get(a) ?? pageRank.size) - (pageRank.get(b) ?? pageRank.size))
    .flatMap(([, list]) => inFormReadingOrder(list, (proposal) => proposal.box))
  const names = [...taken]
  const fields: PdfFormFieldRecord[] = []
  const groups = new Map<string, PdfFormFieldRecord>()
  for (const proposal of ordered) {
    const group = proposal.group ? groups.get(proposal.group) : undefined
    if (group) {
      const [widget] = newFormField(
        { kind: 'radio', pageId: proposal.pageId, box: proposal.box, onValue: proposal.onValue },
        [],
        newId,
      ).widgets
      const values = new Set(group.widgets.map((w) => w.onValue))
      let value = widget.onValue ?? 'Choice'
      for (let n = 2; values.has(value); n++) value = `${widget.onValue ?? 'Choice'}${n}`
      widget.onValue = value
      group.widgets.push(widget)
      continue
    }
    const name = uniqueFormFieldName(
      proposal.name.trim() || FORM_FIELD_NAME_STEMS[proposal.kind],
      names,
    )
    names.push(name)
    const field = newFormField(
      {
        kind: proposal.kind,
        pageId: proposal.pageId,
        box: proposal.box,
        name,
        ...(proposal.onValue ? { onValue: proposal.onValue } : {}),
      },
      [],
      newId,
    )
    if (proposal.tooltip) field.tooltip = proposal.tooltip
    if (proposal.multiline && field.text) field.text.multiline = true
    if (proposal.group) groups.set(proposal.group, field)
    fields.push(field)
  }
  return fields
}
