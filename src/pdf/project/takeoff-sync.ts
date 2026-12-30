/**
 * The project's takeoff setup kept in step with the open member PDFs. The PDF app makes one
 * `ProjectTakeoffSync` over its PDF session and its project session (`usePdfAppSet`) and calls
 * `sync()` whenever either changes. For every open PDF whose home is the shown project:
 *
 * 1. an edit since the PDF was last resolved against the project's current revision writes the
 *    project items it changed to the project (`splitTakeoffSetup`; saved through the project
 *    session, the PDF's own undo step being the edit's only one);
 * 2. the project's items are put into the PDF (`resolveTakeoffSetup`) as a change without an undo
 *    step (`PdfSession.applyExternal`), so another member's edit shows at once.
 *
 * A project without a takeoff setup changes nothing. What the Conditions panel shows (which items
 * are the project's, overrides, items left out) is published per PDF (`projectTakeoffInfo`), and
 * the panel's commands (Bring into project, Own style in this PDF) come back through the sync.
 */
import { useSyncExternalStore } from 'react'
import type { TemplateClashChoice } from '../template/apply'
import type { PdfDocument } from '../model/document'
import type { PdfSession } from '../session/pdf-session'
import type { ProjectDocument } from '../../persistence/project-document'
import type { SetStepFollow, SetStepOptions } from '../../persistence/set-editor'
import type { PdfSetSession } from './session'
import {
  adoptResolvedSetup,
  applyBringToPdf,
  applySharedSectionsPatch,
  sharedSectionsPatch,
  bringIntoProject,
  projectTakeoffErrors,
  resolveTakeoffSetup,
  settleTakeoffSetup,
  setStyleOverride,
  splitTakeoffSetup,
  withProjectTakeoff,
  withTakeoffRowsRehomed,
  type ProjectTakeoffSetup,
} from './takeoff-setup'

/** What the Conditions panel reads of a member PDF. */
export interface ProjectTakeoffInfo {
  projectId: string
  projectName: string
  /** The ids of the project's items in this PDF. */
  included: ReadonlySet<string>
  /** Project conditions with this PDF's own style. */
  overridden: ReadonlySet<string>
  /** Project items left out (the PDF has its own of that name). */
  skipped: readonly string[]
  /** The project as last read (for Bring into project's clash list). */
  project: ProjectDocument
}

interface Resolved {
  document: PdfDocument
  revision: string
  included: ReadonlySet<string>
}

// ── The published info (one PDF app per page) ───────────────────────────────────────────────

const BRING_LABEL = 'Bring into project'

const infos = new Map<string, ProjectTakeoffInfo>()
const listeners = new Set<() => void>()
let active: ProjectTakeoffSync | null = null

/** The info of PDF `documentId`, or null (not a home member of the shown project). */
export const projectTakeoffInfo = (documentId: string): ProjectTakeoffInfo | null =>
  infos.get(documentId) ?? null
export function subscribeProjectTakeoff(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
function publish(documentId: string, info: ProjectTakeoffInfo | null): void {
  const before = infos.get(documentId)
  if (!info && !before) return
  if (
    info &&
    before &&
    before.project === info.project &&
    sameSet(before.included, info.included) &&
    sameSet(before.overridden, info.overridden) &&
    before.skipped.join('\n') === info.skipped.join('\n')
  )
    return
  if (info) infos.set(documentId, info)
  else infos.delete(documentId)
  for (const listener of listeners) listener()
}
const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
  a.size === b.size && [...a].every((id) => b.has(id))

/** `projectTakeoffInfo` in React, re-rendered when it changes. */
export function useProjectTakeoffInfo(documentId: string): ProjectTakeoffInfo | null {
  const read = () => projectTakeoffInfo(documentId)
  return useSyncExternalStore(subscribeProjectTakeoff, read, read)
}

/** The app's sync, for the panel's commands; null outside the PDF app. */
export const activeProjectTakeoffSync = (): ProjectTakeoffSync | null => active

export class ProjectTakeoffSync {
  private readonly resolved = new Map<string, Resolved>()
  private running = false
  private again = false
  /** PDFs whose setup could not be put in (an invalid result), told once. */
  private readonly refusedFor = new Set<string>()
  /**
   * `WB-Z-open`: PDFs with a Bring into project the session can still take back, and which way it
   * stands. One Bring moves three histories' worth (the PDF, the project, its estimates), so an undo
   * or redo of either step takes the other with it: one step for a person, and a bid never reads
   * half of it.
   */
  private readonly brought = new Map<string, 'done' | 'undone'>()

  constructor(
    private readonly pdf: () => PdfSession | null,
    private readonly projects: PdfSetSession,
    private readonly refused: (message: string) => void,
    /**
     * A project edit as one step of the project's history (the Set panel's ⋯ Undo, the Projects
     * dialog's ⌘Z; `SetEditor`): Own style and Bring into project. Absent: saved without a step.
     */
    private readonly step?: (
      label: string,
      change: (project: ProjectDocument) => ProjectDocument,
      options?: Pick<SetStepOptions, 'follow' | 'guard'>,
    ) => Promise<string | null>,
    /**
     * The project's next undo or redo, when it is `label` (the PDF's step taking it along); what
     * refused it, or null.
     */
    private readonly undoStep?: (label: string, redo: boolean) => Promise<string | null>,
  ) {}

  private stepEdit(
    label: string,
    change: (project: ProjectDocument) => ProjectDocument,
    options?: Pick<SetStepOptions, 'follow' | 'guard'>,
  ) {
    return this.step ? this.step(label, change, options) : this.projects.edit(change)
  }

  /** Makes this the app's sync (the panel's commands come here); returns the detach. */
  attach(): () => void {
    active = this
    return () => {
      if (active !== this) return
      active = null
      this.resolved.clear()
      for (const id of [...infos.keys()]) publish(id, null)
    }
  }

  /** The project shown, when `documentId` is one of its home members. */
  private homeProject(documentId: string): ProjectDocument | null {
    const state = this.projects.getState()
    const project = state.set
    if (!project || state.conflict) return null
    const member = project.members.find((entry) => entry.documentId === documentId)
    return member && member.role !== 'reference' && (member.kind ?? 'pdf') === 'pdf'
      ? project
      : null
  }

  /** Brings every open member PDF and the project in step (re-entrant calls run once more). */
  sync(): void {
    if (this.running) {
      this.again = true
      return
    }
    this.running = true
    try {
      do {
        this.again = false
        this.followBring()
        this.syncOnce()
      } while (this.again)
    } finally {
      this.running = false
    }
  }

  /** A Bring undone or redone in the PDF (Edit › Undo): the project's step goes the same way. */
  private followBring(): void {
    const session = this.pdf()
    if (!session) return
    for (const [id, state] of this.brought) {
      const history = session.get(id)?.history
      const redo = state === 'undone'
      if ((redo ? history?.undoLabel : history?.redoLabel) !== BRING_LABEL) continue
      this.brought.set(id, redo ? 'done' : 'undone')
      void this.followProject(id, redo)
    }
  }

  /**
   * The project's step goes the way the PDF's went. Refused (a bid open in a tab, which cannot
   * follow), the PDF's goes back and says why, so nothing is left half way.
   */
  private async followProject(documentId: string, redo: boolean): Promise<void> {
    const refusal = await this.undoStep?.(BRING_LABEL, redo)
    if (!refusal) return
    this.brought.set(documentId, redo ? 'undone' : 'done')
    if (redo) this.pdf()?.undo(documentId)
    else this.pdf()?.redo(documentId)
    this.refused(refusal)
  }

  private syncOnce(): void {
    const session = this.pdf()
    const open = new Set(session?.openIds ?? [])
    for (const id of [...this.resolved.keys()])
      if (!open.has(id) || !this.homeProject(id)) this.resolved.delete(id)
    for (const id of infos.keys()) if (!open.has(id) || !this.homeProject(id)) publish(id, null)
    if (!session) return
    for (const id of open) {
      let project = this.homeProject(id)
      const document = session.get(id)?.document
      if (!project || !document) continue
      const last = this.resolved.get(id)
      if (last && last.document === document && last.revision === project.revisionId) continue
      // 1. The PDF's edits of project items, to the project.
      if (last && last.revision === project.revisionId && last.document !== document) {
        const takeoff = splitTakeoffSetup(document, project, last.included)
        if (takeoff) {
          const errors = projectTakeoffErrors(takeoff as ProjectTakeoffSetup)
          if (errors.length) this.refused(`The project’s conditions were not changed: ${errors[0]}`)
          else {
            const next = withProjectTakeoff(project, takeoff)
            void this.projects.edit(() => next)
            project = this.homeProject(id) ?? project
          }
        }
      }
      // 2. The project's items, into the PDF.
      const resolved = resolveTakeoffSetup(document, project)
      const shared = sharedSectionsPatch(document, project)
      if (resolved.records !== document.records || shared) {
        const errors = session.applyExternal(
          id,
          (candidate) => {
            adoptResolvedSetup(candidate, resolved.records, document)
            if (shared) applySharedSectionsPatch(candidate, shared)
          },
          settleTakeoffSetup,
        )
        if (errors && !this.refusedFor.has(id)) {
          this.refusedFor.add(id)
          this.refused(
            `The project’s conditions could not be shown in ${document.name}: ${errors[0]}`,
          )
        }
      }
      const now = session.get(id)?.document ?? document
      this.resolved.set(id, {
        document: now,
        revision: project.revisionId,
        included: resolved.included,
      })
      publish(id, {
        projectId: project.documentId,
        projectName: project.name,
        included: resolved.included,
        overridden: resolved.overridden,
        skipped: resolved.skipped,
        project,
      })
    }
  }

  /**
   * Bring into project for PDF `documentId` with the clash choices: the PDF's ids moved onto the
   * project's (one undo step in the PDF), then the project saved with the brought items. Resolves
   * to the refusal, or null.
   */
  async bringIntoProject(
    documentId: string,
    choices: ReadonlyMap<string, TemplateClashChoice>,
  ): Promise<string | null> {
    const session = this.pdf()
    const project = this.homeProject(documentId)
    const document = session?.get(documentId)?.document
    if (!session || !project || !document) return 'Open the PDF in its project first.'
    const result = bringIntoProject(document, project, choices)
    const errors = projectTakeoffErrors(result.takeoff as ProjectTakeoffSetup)
    if (errors.length) return errors[0]
    const moved = !!(result.idMap.size || result.renames.size)
    if (moved) {
      const ran = session.run(documentId, (candidate) => applyBringToPdf(candidate, result), {
        label: BRING_LABEL,
      })
      if (ran.status === 'rejected') return ran.errors[0] ?? 'The PDF could not be changed.'
      this.brought.set(documentId, 'done')
    }
    const follow: SetStepFollow = async (redo) => {
      // The project's own Undo: the PDF's step goes with it (WE18: no estimate follows a PDF).
      const file = this.pdf()?.get(documentId)
      if (moved && (redo ? file?.history?.redoLabel : file?.history?.undoLabel) === BRING_LABEL) {
        this.brought.set(documentId, redo ? 'done' : 'undone')
        if (redo) this.pdf()?.redo(documentId)
        else this.pdf()?.undo(documentId)
      }
      this.resolved.delete(documentId)
      this.sync()
    }
    const refusal = await this.stepEdit(
      BRING_LABEL,
      (current) =>
        withTakeoffRowsRehomed(
          withProjectTakeoff(current, result.takeoff),
          documentId,
          result.idMap,
        ),
      { follow },
    )
    this.resolved.delete(documentId)
    this.sync()
    return refusal
  }

  /** Own style in this PDF for project condition `typeId` on or off. */
  setOwnStyle(documentId: string, typeId: string, on: boolean): Promise<string | null> {
    const project = this.homeProject(documentId)
    const type = this.pdf()
      ?.get(documentId)
      ?.document.records.measurementTypes.find((entry) => entry.id === typeId)
    if (!project || !type) return Promise.resolve('Open the PDF in its project first.')
    return this.stepEdit(
      on ? `Own style of ${type.name}` : `Project style of ${type.name}`,
      (current) => setStyleOverride(current, documentId, type, on),
    )
  }
}
