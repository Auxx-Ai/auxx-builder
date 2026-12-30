/**
 * The PDF app's checklist: the checklist of the open PDF's takeoff (its Set's, else its own) for
 * the Checklist section and the item Inspector, with the live allowance of each assumption and the
 * writes.
 *
 * - **Which Set:** the one owner rule of the agent's writes (`documentOwner`, C6 and R8; no UI
 *   state, so the section and `get_takeoff_checklist` always name the same checklist): the project
 *   whose Sheets tab this is, else the PDF's home project, else the one project holding it. A PDF
 *   several projects hold with no home shows no checklist and refuses writes (`ownerProblem`), as
 *   the agent refuses without `setId`.
 * - **Writes:** a PDF outside a Set: one command of the PDF (⌘Z undoes it). In a Set: one step of
 *   the Set's history (`SetEditor`, the agent's `undo { scope: "project" }`), then, the first time, the PDF's
 *   own state is cleared (TG5).
 * - **Allowances:** evaluated live on the open PDF and the Set's other PDFs as stored; resolving as
 *   Assumed saves the result; a result that no longer matches the takeoff shows as changed.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { GuideCategorySet, GuideDocument, TakeoffGuideState } from '../../guides'
import type { LibraryStore } from '../../platform/platform'
import {
  pdfMembers,
  reviseProjectDocument,
  type ProjectDocument,
} from '../../persistence/project-document'
import { documentOwner } from '../../shell/document-owner-rule'
import type { PdfRunCommand } from '../inspector/run-command'
import type { PdfDocument } from '../model/document'
import { storedPdfDocuments } from '../project/stored-documents'
import { sharedSetEditor } from '../project/set-editor'
import { allowanceResult, type AllowanceEvaluation, evaluateAllowance, looseKey } from './allowance'
import { isTakeoffKind } from '../model/takeoff'
import {
  type ChecklistResolution,
  type ChecklistRow,
  lowerGuide,
  resolveChecklistItem,
  setProjectAllowance,
  takeoffGuides,
} from './checklist'
import {
  addGuideCategorySetsMutation,
  type ChecklistOwner,
  type ChecklistView,
  checklistView,
  companyGuidesOf,
  missingGuideCategorySets,
  ownerGuideState,
  ownerPhase,
  pdfStateToMove,
  writePdfChecklistMutation,
} from './owner'
import { writeProjectChecklist } from './project-scope'
import { type ChecklistRefStore, markupRefsOf, refOnView } from './markup-refs'
import type { ChecklistMarkupRef } from '../../guides/project-state'
import type { SheetStore } from '../store/types'
import { allowancesPartialText, storeAllowanceTakeoff } from '../app/whole-set-reads'

const sameList = <T>(a: readonly T[], b: readonly T[]) =>
  a.length === b.length && a.every((item, index) => item === b[index])

/**
 * The Set whose checklist the PDF `documentId` reads (`documentOwner`, C6 and R8): `projectId`, the
 * project whose own view the document is (a project's Sheets tab, `SheetStore.projectId`), else its
 * home project, else the one project holding it; null outside a Set, or the refusal the agent would
 * give (several projects, a library that cannot say).
 */
export async function checklistOwnerOf(
  library: Pick<LibraryStore, 'projectsContaining'>,
  documentId: string,
  projectId: string | null = null,
): Promise<string | null | { refusal: string }> {
  const owner = await documentOwner(library, documentId, { own: projectId, what: 'This PDF' })
  return 'refusal' in owner ? { refusal: owner.refusal } : owner.setId
}

/** `checklistOwnerOf` without its refusal: the Set, or null when none or no one Set. */
export async function checklistSetIdOf(
  library: Pick<LibraryStore, 'projectsContaining'>,
  documentId: string,
  projectId: string | null = null,
): Promise<string | null> {
  const owner = await checklistOwnerOf(library, documentId, projectId)
  return typeof owner === 'string' ? owner : null
}

/**
 * What the checklist of PDF `documentId` reads from the library: the company guides, its Set, and
 * the Set's other PDF members as saved. The guides and the Set are asked together, then the other
 * members at once, each kept by its revision (`stored-documents.ts`), so switching between members
 * of one Set reads only a member saved since. A member that cannot be read adds nothing. A
 * project's own view (`projectId`) reads no members.
 */
export async function readChecklistSources(
  library: LibraryStore,
  documentId: string,
  projectId: string | null = null,
): Promise<{
  guides: GuideDocument[]
  set: ProjectDocument | null
  others: PdfDocument[]
  /** Why no checklist is shown (the owner rule's refusal), else null. */
  problem: string | null
}> {
  const [guides, owner] = await Promise.all([
    companyGuidesOf(library),
    checklistOwnerOf(library, documentId, projectId),
  ])
  if (owner !== null && typeof owner !== 'string')
    return { guides, set: null, others: [], problem: owner.refusal }
  const setId = owner
  const set = setId
    ? await sharedSetEditor(library)
        .read(setId)
        .catch(() => null)
    : null
  // A project's own view (its Sheets tab) reads every sheet through its store; the project's member
  // PDFs are no part of its takeoff.
  const ids = (set && !projectId ? pdfMembers(set) : [])
    .map((member) => member.documentId)
    .filter((id) => id !== documentId)
  const found = await storedPdfDocuments(library, ids)
  return { guides, set, others: ids.flatMap((id) => found.get(id) ?? []), problem: null }
}

/**
 * An Assumed allowance as a takeoff row of its condition in the open PDF (the Summary): live, in
 * the first PDF of the takeoff that has the condition (Set member order), as the estimate reads it
 * (`conditionAllowances`).
 */
export interface ChecklistAllowanceRow {
  conditionId: string
  itemId: string
  title: string
  quantity: number
  unit?: string
}

export interface PdfChecklistModel {
  view: ChecklistView
  /** The open PDF's allowance rows, by condition (the Summary panel). */
  allowanceRows: readonly ChecklistAllowanceRow[]
  /** "Partial: N sheets not indexed yet" while the allowances read some sheets only (L13); else null. */
  allowancesPartial: string | null
  owner: ChecklistOwner
  /** Links to markups of the view, each naming its markup's own document (`markupRefsOf`). */
  markupRefs(markupIds: readonly string[]): ChecklistMarkupRef[]
  /** Whether a link names a markup the view shows (`refOnView`). */
  onView(ref: ChecklistMarkupRef): boolean
  /** The Set's name, or null outside a Set. */
  setName: string | null
  /**
   * Why the PDF has no checklist here (R8): the owner rule's refusal, as the agent gives it (a PDF
   * several projects hold with no home); writes refuse with it. Null when there is a checklist.
   */
  ownerProblem: string | null
  selectedId: string | null
  select(id: string | null): void
  /** The live allowance of an assumption row (null without a formula). */
  evaluate(row: ChecklistRow, inputs?: Record<string, number>): AllowanceEvaluation | null
  /** Resolves an item (one step); answers the refusal or null. */
  resolve(change: Omit<ChecklistResolution, 'resolvedBy' | 'now'>): Promise<string | null>
  /** Saves the live allowance of an Assumed item again. */
  reevaluate(row: ChecklistRow): Promise<string | null>
  /**
   * What the guides that apply declare and the open PDF's category sets lack: sets, or values of
   * sets it has. Added on every checklist write, or at once by `addCategorySets`.
   */
  missingCategorySets: readonly GuideCategorySet[]
  /** Adds `missingCategorySets` to the open PDF (one command); answers the refusal or null. */
  addCategorySets(): string | null
  /** The project's allowance condition or formula (`null`: the guide's). */
  setAllowance(
    row: ChecklistRow,
    patch: { condition?: string | null; formula?: string | null },
  ): Promise<string | null>
}

/**
 * The checklist of `document`'s takeoff; null without a document or a library. `store` is the
 * view's sheet store: its project (a project's Sheets tab reads and writes the project's checklist)
 * and the real document of each markup's page (the links).
 */
export function usePdfChecklist({
  document,
  store,
  projectId: ownProjectId,
  library,
  run,
}: {
  document: PdfDocument | null
  store?: (ChecklistRefStore & Pick<SheetStore, 'projectId' | 'query' | 'viewOf'>) | null
  /** The view's project, known before its store opens (default `store.projectId()`). */
  projectId?: string | null
  library: LibraryStore | undefined
  run: PdfRunCommand
}): PdfChecklistModel | null {
  const [set, setSet] = useState<ProjectDocument | null>(null)
  const [ownerProblem, setOwnerProblem] = useState<string | null>(null)
  const [company, setCompany] = useState<GuideDocument[]>([])
  const [members, setMembers] = useState<PdfDocument[]>([])
  const [selectedId, select] = useState<string | null>(null)
  const [generation, setGeneration] = useState(0)
  const reload = useCallback(() => setGeneration((n) => n + 1), [])
  useEffect(() => library?.subscribe(reload), [library, reload])
  const documentId = document?.documentId ?? null
  const projectId = ownProjectId ?? store?.projectId() ?? null

  // `generation` re-reads on library changes.
  useEffect(() => {
    if (!library || !documentId) return
    let current = true
    void (async () => {
      const {
        guides,
        set: read,
        others,
        problem,
      } = await readChecklistSources(library, documentId, projectId)
      if (!current) return
      setCompany(guides)
      setSet(read)
      setOwnerProblem(problem)
      setMembers((previous) => (sameList(previous, others) ? previous : others))
    })()
    return () => {
      current = false
    }
  }, [library, documentId, projectId, generation])

  const owner = useMemo<ChecklistOwner | null>(
    () => (document ? { pdf: document, set } : null),
    [document, set],
  )
  const view = useMemo(() => (owner ? checklistView(owner, company) : null), [owner, company])
  const documents = useMemo(() => (document ? [document, ...members] : []), [document, members])
  // The open view's allowances read its store's query (every sheet of a project's tab).
  const takeoffs = useMemo(
    () => documents.map((candidate) => storeAllowanceTakeoff(candidate, store)),
    [documents, store],
  )
  const allowancesPartial = useMemo(() => allowancesPartialText(takeoffs), [takeoffs])
  const allowanceRows = useMemo<ChecklistAllowanceRow[]>(() => {
    if (!view || !document) return []
    // The PDFs of the takeoff in Set member order (the open one alone outside a Set).
    const byId = new Map(documents.map((candidate) => [candidate.documentId, candidate]))
    const ordered = set
      ? pdfMembers(set).flatMap((member) => byId.get(member.documentId) ?? [])
      : [document]
    if (!ordered.includes(document)) ordered.unshift(document)
    const rows: ChecklistAllowanceRow[] = []
    for (const row of view.rows) {
      const name = row.entry?.allowance?.condition
      if (row.item.status !== 'assumed' || !name || !row.entry) continue
      const key = looseKey(name)
      const conditionOf = (candidate: PdfDocument) =>
        candidate.records.measurementTypes.find(
          (type) => isTakeoffKind(type.kind) && looseKey(type.name) === key,
        )
      const home = ordered.find((candidate) => conditionOf(candidate))
      if (home !== document) continue
      const evaluation = evaluateAllowance(row.entry, row.item, takeoffs)
      if (evaluation.quantity === undefined) continue
      rows.push({
        conditionId: conditionOf(document)!.id,
        itemId: row.item.id,
        title: row.title,
        quantity: evaluation.quantity,
        ...(evaluation.unit ? { unit: evaluation.unit } : {}),
      })
    }
    return rows
  }, [view, document, documents, takeoffs, set])

  const write = useCallback(
    async (next: TakeoffGuideState, label: string): Promise<string | null> => {
      if (!owner) return 'Open a PDF first.'
      // R8: never the PDF's own checklist when the owner rule names no one project.
      if (ownerProblem) return ownerProblem
      // The guides' category sets join the takeoff's zone sets when the checklist is written.
      const guides = takeoffGuides({ company, state: next })
      const categorySets = missingGuideCategorySets(owner.pdf, guides, ownerPhase(owner))
      if (!owner.set || !library) return run(writePdfChecklistMutation(next, categorySets))
      const outcome = await sharedSetEditor(library).edit(owner.set.documentId, label, (stored) =>
        reviseProjectDocument(stored, (draft) => {
          // H15: Assumed and Excluded items are the project's scope items, kept in step.
          writeProjectChecklist(draft, next, company, ownerGuideState(owner))
        }),
      )
      if (!outcome.ok) return outcome.reason
      if (outcome.changed) setSet(outcome.set)
      // The PDF's own state moved to the Set (TG5) and the category sets: a second step, in the
      // PDF's history.
      if (pdfStateToMove(owner) || categorySets.length)
        run(writePdfChecklistMutation(undefined, categorySets))
      return null
    },
    [owner, ownerProblem, library, run, company],
  )

  if (!owner || !view) return null
  const phase = ownerPhase(owner)
  const missingCategorySets = missingGuideCategorySets(owner.pdf, view.guides, phase)
  const evaluate = (row: ChecklistRow, inputs?: Record<string, number>) =>
    row.entry?.allowance
      ? evaluateAllowance(row.entry, inputs ? { inputs } : row.item, takeoffs)
      : null
  const resolve = async (change: Omit<ChecklistResolution, 'resolvedBy' | 'now'>) => {
    const saved = ownerGuideState(owner)
    const row = view.rows.find((candidate) => candidate.item.id === change.itemId)
    let allowance = change.allowance
    if (change.status === 'assumed' && row?.entry?.allowance && allowance === undefined) {
      const inputs = { ...row.item.inputs }
      for (const [name, value] of Object.entries(change.inputs ?? {}))
        if (value === null) delete inputs[name]
        else inputs[name] = value
      allowance = allowanceResult(evaluateAllowance(row.entry, { inputs }, takeoffs)) ?? null
    }
    const next = resolveChecklistItem(saved, view.guides, phase, {
      ...change,
      ...(allowance !== undefined ? { allowance } : {}),
      resolvedBy: { person: true },
    })
    if (typeof next === 'string') return next
    return write(next, `Checklist: ${row?.title ?? change.itemId}`)
  }
  return {
    view,
    allowanceRows,
    allowancesPartial,
    owner,
    markupRefs: (markupIds) => markupRefsOf(owner.pdf, store, markupIds),
    onView: (ref) => refOnView(owner.pdf, store, ref),
    setName: owner.set?.name ?? null,
    ownerProblem,
    selectedId,
    select,
    evaluate,
    resolve,
    reevaluate: (row) => resolve({ itemId: row.item.id, status: row.item.status }),
    missingCategorySets,
    addCategorySets: () =>
      missingCategorySets.length ? run(addGuideCategorySetsMutation(missingCategorySets)) : null,
    async setAllowance(row, patch) {
      const lower = lowerGuide(row.item.discipline, company, ownerGuideState(owner))
      if (!lower) return 'The guide of this item is not available.'
      const next = setProjectAllowance(ownerGuideState(owner), lower, row.item.entryId, patch)
      if (typeof next === 'string') return next
      return write(next, `Checklist: ${row.title} allowance`)
    },
  }
}
