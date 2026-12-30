/**
 * One project history across sheets: a `DocumentHistoryKind` whose document is `{ setup, sheets }`,
 * so a step may span sheets (one undo step for an edit that reaches several sheets, which one
 * history per PDF cannot give).
 *
 * - **`sheets` holds the sheets edited this session only.** A sheet that is not there reads as it was
 *   loaded (the store's originals): an unloaded or unedited sheet is not a deleted sheet. A step's
 *   `before` lacking a sheet its `after` holds is the sheet's first edit; undoing it reads the sheet
 *   as loaded again.
 * - **`clone` is shallow**: the setup and every sheet's records are shared, frozen objects; a step
 *   replaces the sheets it touches (`document-history.ts` deep-clones a PDF document).
 * - **`validate` skips frozen sheets it already checked** under the same setup (a `WeakMap` of
 *   setup → checked sheet records), so a step validates the sheets it touched, and every edited
 *   sheet once after a setup change.
 * - **Undo and Redo diff only the touched sheets** (`rebaseProjectStep`, through `setRebase`): the
 *   sheets whose records the step's two sides hold as different objects, and the setup when it
 *   differs. Whatever else changed since (another step's sheets, live edits later) stays.
 * - **Session guide lines**: `sessionGuides`, the Sheets' guide lines and ruler settings, frozen
 *   and replaced whole by a step; Undo and Redo take the step's side as the setup.
 * - **The register**: the project document's `sheets` and `issues`, shared and frozen like the
 *   setup, so a register step (Move, Edit, Delete of an issue) and the records it changes are one
 *   step. Undo and Redo diff it as the setup. It holds the project's sheet collections too (SC18),
 *   so editing one is a step like these, and a revision link's merge passes a sheet's memberships
 *   on in the same step.
 */
import {
  DocumentHistory,
  type DocumentHistoryKind,
  type HistoryDocument,
} from '../../shell/history/document-history'
import { newPdfId } from '../model/document'
import { PDF_COMMAND_POLICY_REVISION } from '../commands/history'
import type {
  ProjectIssue,
  ProjectSheet,
  ProjectSheetCollection,
} from '../../persistence/project-register'
import type { ProjectSessionGuides } from './project-session-guides'
import type { ProjectSheetContent, ProjectSheetSetup } from './project-types'

/** The project document's register as the history holds it: shared, frozen. */
export interface ProjectRegisterState {
  readonly sheets: readonly ProjectSheet[]
  readonly issues: readonly ProjectIssue[]
  /**
   * The project's sheet collections (SC18); absent: none. In a `RegisterStep`, absent keeps the ones
   * the register holds (a step of sheets or issues knows nothing of them) and an empty list clears
   * them.
   */
  readonly sheetCollections?: readonly ProjectSheetCollection[]
  /**
   * Makes a step of a register that came out the same (`RegisterStep.alwaysStep`): the history skips
   * a document that writes the same. Never saved: the project document holds `sheets` and `issues`.
   */
  readonly stepStamp?: string
}

/** A register without sheets or issues. */
export const EMPTY_REGISTER: ProjectRegisterState = Object.freeze({
  sheets: Object.freeze([]) as readonly ProjectSheet[],
  issues: Object.freeze([]) as readonly ProjectIssue[],
})

/** The project history's document. */
export interface ProjectHistoryDocument extends HistoryDocument {
  readonly revisionId: string
  readonly parentRevisionId: string | null
  /** The project (its identity: no step changes it). */
  readonly projectId: string
  /** The project's setup revision (raised by every eager cascade). */
  readonly setupRevision: number
  readonly setup: ProjectSheetSetup
  /**
   * The project document's register (`sheets`, `issues`): what the store's pages and views read.
   * A register step changes it with the records it moves; the store saves it to the project
   * document (compare-and-swap on its revision).
   */
  readonly register: ProjectRegisterState
  /** The records of the sheets edited this session, stored shape (subject and style stripped). */
  readonly sheets: Readonly<Record<string, ProjectSheetContent>>
  /**
   * Sheets a cascade job wrote straight to storage without loading them into this history (decision
   * 5): each one's state as a chain of compact patches (`ExternalSheetState`). Undo and Redo move a
   * sheet between states; the store then patches the stored records in a background job. Absent:
   * none.
   */
  readonly external?: Readonly<Record<string, ExternalSheetState>>
  /**
   * The Sheets' guide lines and ruler settings: session only, never saved, indexed or sent live
   * (`PROJECT_LIVE_SPEC` ignores it). Absent: none.
   */
  readonly sessionGuides?: ProjectSessionGuides
}

/** One change of a sheet's records by id (markups and groups), at their places in the lists. */
export interface SheetPatchSide {
  markups: readonly { id: string; index: number; record: unknown | null }[]
  groups: readonly { id: string; index: number; record: unknown | null }[]
}

/** A cascade's change of one sheet: the records it changed, before and after. */
export interface SheetPatch {
  before: SheetPatchSide
  after: SheetPatchSide
}

/** A sheet's state after `patch` on top of `base` (null: as it was stored before any). */
export interface ExternalSheetState {
  readonly patch: SheetPatch
  readonly base: ExternalSheetState | null
}

/**
 * The patches that take a sheet from state `from` to `to` (each with the side to write), or null
 * when neither is an ancestor of the other.
 */
export function externalTransition(
  from: ExternalSheetState | null | undefined,
  to: ExternalSheetState | null | undefined,
): { patch: SheetPatch; side: 'before' | 'after' }[] | null {
  const chain = (state: ExternalSheetState | null | undefined) => {
    const out: ExternalSheetState[] = []
    for (let at = state ?? null; at; at = at.base) out.push(at)
    return out
  }
  const fromChain = chain(from)
  const toChain = chain(to)
  const back = fromChain.indexOf(to as ExternalSheetState)
  if (!to || back >= 0)
    return fromChain
      .slice(0, to ? back : undefined)
      .map((state) => ({ patch: state.patch, side: 'before' as const }))
  const forward = toChain.indexOf(from as ExternalSheetState)
  if (!from || forward >= 0)
    return toChain
      .slice(0, from ? forward : undefined)
      .reverse()
      .map((state) => ({ patch: state.patch, side: 'after' as const }))
  return null
}

/** How the kind checks a setup and one sheet's records under it (the store's validators). */
export interface ProjectHistoryValidators {
  setupErrors(setup: ProjectSheetSetup): string[]
  /** A sheet's records under the setup and the register (its pages). */
  sheetErrors(
    setup: ProjectSheetSetup,
    sheetId: string,
    content: ProjectSheetContent,
    register: ProjectRegisterState,
  ): string[]
  /** The register's own errors (absent: not checked). */
  registerErrors?(register: ProjectRegisterState): string[]
}

/** The sheets whose records `from` and `to` hold as different objects (absent counts). */
export function touchedSheets(from: ProjectHistoryDocument, to: ProjectHistoryDocument): string[] {
  const ids = new Set([...Object.keys(from.sheets), ...Object.keys(to.sheets)])
  return [...ids].filter((id) => from.sheets[id] !== to.sheets[id])
}

/** Whether a step's two sides hold different registers (a register step). */
export const registerChanged = (from: ProjectHistoryDocument, to: ProjectHistoryDocument) =>
  from.register !== to.register

/**
 * The register sheets a register step touched: those its two sides hold as different objects
 * (added, removed, revisions or fields changed), in the order of `to` then the removed ones.
 */
export function touchedRegisterSheets(from: ProjectRegisterState, to: ProjectRegisterState) {
  if (from === to || from.sheets === to.sheets) return []
  const before = new Map(from.sheets.map((sheet) => [sheet.id, sheet]))
  const out: string[] = []
  for (const sheet of to.sheets) {
    if (before.get(sheet.id) !== sheet) out.push(sheet.id)
    before.delete(sheet.id)
  }
  return [...out, ...before.keys()]
}

/**
 * `current` with the change from `from` to `to` (one step, either way) applied to the sheets the
 * step touched and to the setup and the register when they changed; everything else as `current`
 * has it.
 */
export function rebaseProjectStep(
  current: ProjectHistoryDocument,
  from: ProjectHistoryDocument,
  to: ProjectHistoryDocument,
): ProjectHistoryDocument {
  const touched = touchedSheets(from, to)
  const setupChanged = from.setup !== to.setup || from.setupRevision !== to.setupRevision
  const register = registerChanged(from, to)
  const externalIds = [
    ...new Set([...Object.keys(from.external ?? {}), ...Object.keys(to.external ?? {})]),
  ].filter((id) => from.external?.[id] !== to.external?.[id])
  const guides = from.sessionGuides !== to.sessionGuides
  if (!touched.length && !setupChanged && !register && !externalIds.length && !guides)
    return current
  let external = current.external
  if (externalIds.length) {
    const next: Record<string, ExternalSheetState> = { ...current.external }
    for (const id of externalIds) {
      const state = to.external?.[id]
      if (state) next[id] = state
      else delete next[id]
    }
    external = next
  }
  const sheets: Record<string, ProjectSheetContent> = { ...current.sheets }
  for (const id of touched) {
    const next = to.sheets[id]
    if (next) sheets[id] = next
    else delete sheets[id]
  }
  return {
    ...current,
    sheets,
    ...(external ? { external } : {}),
    ...(setupChanged ? { setup: to.setup, setupRevision: to.setupRevision } : {}),
    ...(register ? { register: to.register } : {}),
    ...(guides ? { sessionGuides: to.sessionGuides } : {}),
  }
}

/** The project history's kind over `validators` (see the file comment). */
export function projectHistoryKind(
  validators: ProjectHistoryValidators,
): DocumentHistoryKind<ProjectHistoryDocument, object> {
  // Setup → register → the frozen sheets checked under both.
  const checked = new WeakMap<
    ProjectSheetSetup,
    WeakMap<ProjectRegisterState, WeakSet<ProjectSheetContent>>
  >()
  const registers = new WeakSet<ProjectRegisterState>()
  return {
    clone: (document) => ({ ...document, sheets: { ...document.sheets } }),
    validate(document) {
      const errors = validators.setupErrors(document.setup)
      if (errors.length) return errors
      const { register } = document
      if (!registers.has(register)) {
        const registerErrors = validators.registerErrors?.(register) ?? []
        if (registerErrors.length) return registerErrors
        if (Object.isFrozen(register)) registers.add(register)
      }
      let bySetup = checked.get(document.setup)
      if (!bySetup) checked.set(document.setup, (bySetup = new WeakMap()))
      let done = bySetup.get(register)
      if (!done) bySetup.set(register, (done = new WeakSet()))
      for (const [sheetId, content] of Object.entries(document.sheets)) {
        if (done.has(content)) continue
        const sheetErrors = validators.sheetErrors(document.setup, sheetId, content, register)
        if (sheetErrors.length) return sheetErrors
        // Only a frozen sheet is never changed again (a candidate's new ones freeze on commit).
        if (Object.isFrozen(content)) done.add(content)
      }
      return []
    },
    newId: newPdfId,
    documentId: (document) => document.projectId,
    identityError: 'Commands cannot change the project’s or revision’s identity.',
    defaultContext: { policyRevision: PDF_COMMAND_POLICY_REVISION, ruleRevision: 'none' },
    reconcile: () => {},
    release: () => {},
    refusalIds: () => undefined,
  }
}

/** The project's one history (the store's). Undo and Redo apply only the touched sheets. */
export class ProjectHistory extends DocumentHistory<ProjectHistoryDocument> {
  constructor(document: ProjectHistoryDocument, validators: ProjectHistoryValidators) {
    super(document, projectHistoryKind(validators), { adopt: true })
    this.setRebase(rebaseProjectStep)
  }
}
