/**
 * Where a takeoff's checklist is saved and how it is written:
 *
 * - a PDF outside a Set holds its own state (`records.guides`), written by `setPdfGuidesMutation`
 *   (one step of the PDF's history);
 * - a PDF in a Set reads and writes the Set's (`ProjectDocument.guides`), one step of the Set's history
 *   (`SetEditor`). While the PDF still holds a state of its own from before it joined, the view
 *   merges it in (`mergeGuideStates`) and the first write moves it: the Set saves the merge and the
 *   PDF's own is cleared (a second step, in the PDF's history).
 *
 * The phase is the Set's (one checklist per project) or the PDF's own; the qualification variants
 * read the Set's member disciplines.
 */
import type {
  DrawingPhase,
  GuideCategorySet,
  GuideDocument,
  MergedGuide,
  TakeoffGuideState,
} from '../../guides'
import { compactTakeoffGuideState, guideCategorySets } from '../../guides'
import { pdfMembers, type ProjectDocument } from '../../persistence/project-document'
import type { HistoryMutation } from '../../shell/history/document-history'
import { addFieldChoiceMutation, addFieldMutation } from '../commands/field-list'
import { newPdfId, type PdfDocument } from '../model/document'
import type { PdfField } from '../model/field'
import { looseKey } from './allowance'
import {
  type ChecklistRow,
  checklistRows,
  checklistSummary,
  mergeGuideStates,
  syncChecklist,
  takeoffGuides,
} from './checklist'

/** A takeoff's checklist owner: the PDF itself, or the Set it is in. */
export interface ChecklistOwner {
  /** The PDF the checklist is read from (the open one). */
  pdf: PdfDocument
  /** The Set it is in; null outside a Set. */
  set: ProjectDocument | null
}

/** The saved state of `owner` as the checklist reads it (TG5: a PDF's leftover merged in). */
export function ownerGuideState(owner: ChecklistOwner): TakeoffGuideState | undefined {
  if (!owner.set) return owner.pdf.records.guides
  return mergeGuideStates(owner.set.guides, owner.pdf.records.guides)
}

/** Whether a write must also clear the PDF's own state (it is in a Set and still holds one). */
export const pdfStateToMove = (owner: ChecklistOwner): boolean =>
  !!owner.set && owner.pdf.records.guides !== undefined

/** The drawing phase of the takeoff: the Set's, else the PDF's own. */
export const ownerPhase = (owner: ChecklistOwner): DrawingPhase | undefined =>
  owner.set ? owner.set.phase : owner.pdf.phase

/** The disciplines of the Set's members (qualification variants); none outside a Set. */
export const ownerDisciplines = (owner: ChecklistOwner): string[] =>
  owner.set
    ? [
        ...new Set(
          owner.set.members.flatMap((member) => (member.discipline ? [member.discipline] : [])),
        ),
      ]
    : []

/** The PDF members of the takeoff whose takeoff an allowance reads (the PDF alone outside a Set). */
export const ownerPdfIds = (owner: ChecklistOwner): string[] =>
  owner.set
    ? [
        ...new Set([
          owner.pdf.documentId,
          ...pdfMembers(owner.set).map((member) => member.documentId),
        ]),
      ]
    : [owner.pdf.documentId]

/** The checklist of a takeoff as shown: built (not saved) from the guides, with its rows. */
export interface ChecklistView {
  guides: MergedGuide[]
  state: TakeoffGuideState
  rows: ChecklistRow[]
  summary: ReturnType<typeof checklistSummary>
  phase: DrawingPhase | undefined
  where: 'pdf' | 'set'
}

/** The checklist of `owner` with the library's company guides. */
export function checklistView(
  owner: ChecklistOwner,
  companyGuides: readonly GuideDocument[] = [],
  now: Date = new Date(),
): ChecklistView {
  const saved = ownerGuideState(owner)
  const guides = takeoffGuides({ company: companyGuides, state: saved })
  const phase = ownerPhase(owner)
  const state = syncChecklist(saved, guides, phase, now)
  return {
    guides,
    state,
    rows: checklistRows(state, guides, ownerDisciplines(owner)),
    summary: checklistSummary(state),
    phase,
    where: owner.set ? 'set' : 'pdf',
  }
}

/** Writes `state` as the PDF's own guide state (absent when empty): one PDF command. */
export function setPdfGuidesMutation(
  state: TakeoffGuideState | undefined,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const compact = compactTakeoffGuideState(state)
    if (compact) candidate.records.guides = compact
    else delete candidate.records.guides
  }
}

/** The library's company guides, when the library lends them (`readGuides`). */
export async function companyGuidesOf(library: unknown): Promise<GuideDocument[]> {
  const read = (library as { readGuides?: () => Promise<GuideDocument[]> } | null)?.readGuides
  if (typeof read !== 'function') return []
  try {
    return await read.call(library)
  } catch {
    return []
  }
}

/** The loose keys of the choices of choice field `field`. */
const valueKeysOf = (field: Pick<PdfField, 'choices'>) =>
  new Set((field.choices ?? []).map((choice) => looseKey(choice.name)))

/** The PDF's fields by loose name (the guides' category sets are choice fields, F1, M5). */
const fieldsByKey = (pdf: Pick<PdfDocument, 'records'>) =>
  new Map((pdf.records.fields ?? []).map((field) => [looseKey(field.name), field]))

/**
 * What the takeoff's guides declare (the assumptions that apply at `phase`) that the PDF's choice
 * fields lack (a category set is a choice field), names compared loosely (`EdgeType` = "Edge
 * type"): a field the PDF has not, whole (its values and Applies to); a choice field it has, with
 * only the declared choices it lacks (its Applies to and everything else are the PDF's). A field of
 * another kind by the name is left as it is.
 */
export function missingGuideCategorySets(
  pdf: Pick<PdfDocument, 'records'>,
  guides: readonly MergedGuide[],
  phase: DrawingPhase | undefined,
): GuideCategorySet[] {
  const have = fieldsByKey(pdf)
  const missing: GuideCategorySet[] = []
  for (const declared of guideCategorySets(guides, phase ? { phase } : {})) {
    const key = looseKey(declared.name)
    if (!key) continue
    const own = have.get(key)
    if (!own) {
      missing.push(declared)
      continue
    }
    if (own.kind !== 'choice') continue
    const values = valueKeysOf(own)
    const lacking = declared.values.filter((value) => {
      const valueKey = looseKey(value)
      if (!valueKey || values.has(valueKey)) return false
      values.add(valueKey)
      return true
    })
    if (lacking.length) missing.push({ name: own.name, values: lacking })
  }
  return missing
}

/**
 * Adds `sets` to the PDF's fields (through H's field list commands): a set the PDF lacks (loosely)
 * as a new choice field at the end of the list with its declared values as choices and its Applies
 * to (edges: several values in tags mode, F11, as edge tags were); a choice field it has gets the
 * declared choices it lacks (loosely), after its own, and nothing else changes. A field of another
 * kind by the name is left alone.
 */
export function addGuideCategorySetsMutation(
  sets: readonly GuideCategorySet[],
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    for (const declared of sets) {
      const key = looseKey(declared.name)
      if (!key) continue
      const own = fieldsByKey(candidate).get(key)
      if (own && own.kind !== 'choice') continue
      const values = own ? valueKeysOf(own) : new Set<string>()
      const lacking: string[] = []
      for (const value of declared.values) {
        const valueKey = looseKey(value)
        if (!valueKey || values.has(valueKey)) continue
        values.add(valueKey)
        lacking.push(value.trim())
      }
      if (own) {
        for (const name of lacking) addFieldChoiceMutation(own.id, name)(candidate, base)
        continue
      }
      const edges = !!declared.appliesTo && declared.appliesTo !== 'objects'
      addFieldMutation({
        name: declared.name.trim(),
        kind: 'choice',
        choices: lacking.map((name) => ({ id: newPdfId(), name })),
        ...(edges ? { appliesTo: declared.appliesTo, several: 'tags' as const } : {}),
      })(candidate, base)
    }
  }
}

/**
 * A checklist write of a PDF outside a Set (one step): the state, and the guides' category sets the
 * PDF lacks added to its fields, so the guide applies to the takeoff whole.
 */
export function writePdfChecklistMutation(
  state: TakeoffGuideState | undefined,
  categorySets: readonly GuideCategorySet[],
): HistoryMutation<PdfDocument> {
  const guides = setPdfGuidesMutation(state)
  const sets = addGuideCategorySetsMutation(categorySets)
  return (candidate, base) => {
    guides(candidate, base)
    sets(candidate, base)
  }
}
