/**
 * Sign-off: the port over the project's history. Each call is one step of the project's `SetEditor`
 * history, so undo is the one every project record write has, and a person's refusal comes before
 * anything is read.
 *
 * **Roles (WB11).** Admins and Editors edit rows; Reviewers set statuses and sign off, and do not
 * change numbers; Viewers read. So two parts:
 *
 * - `author`: Takeoff by and Plans dated, which say what the work was. Admins and Editors.
 * - `review`: Reviewed by and an issue. Admins, Editors and Reviewers.
 *
 * Nothing here touches `takeoffRows`, `takeoff` or a member: only `takeoffSignOff`.
 */
import { reviseProjectDocument, type ProjectDocument } from '../persistence/project-document'
import type { SetEditor } from '../persistence/set-editor'
import { teamMemberByName } from '../project-records/team'
import {
  lastTakeoffIssue,
  type ProjectTakeoffSignOff,
  type TakeoffIssueSheet,
  type TakeoffSheetPatch,
  withSheetPatches,
  withTakeoffIssue,
} from '../project-records/takeoff-sign-off'
import type { TakeoffRead } from './contract/reader'
import type { TakeoffRefusal, TakeoffUndoTarget } from './contract/write-port'
import { issueSheetOf, takeoffChanges, type TakeoffChanges } from './sign-off-changes'
import type { WorkbookRead } from './workbook-read'

/** Which part of a sign-off a person acts on. */
export type SignOffPart = 'author' | 'review'

export const SIGN_OFF_LABEL = 'Sign off takeoff'
export const ISSUE_LABEL = 'Issue takeoff'

/** The part `patch` needs, the higher when it holds both. */
export const signOffPartOf = (patch: TakeoffSheetPatch): SignOffPart =>
  patch.takeoffBy !== undefined || patch.plansDated !== undefined ? 'author' : 'review'

/** What the panel shows. */
export interface TakeoffSignOffRead {
  /** What an export's title reads. */
  project: { name: string; number?: string }
  signOff: ProjectTakeoffSignOff | undefined
  /** The project's team, for the name pickers. */
  team: readonly string[]
  /** Why this person cannot act on each part; null: can. */
  refusals: Readonly<Record<SignOffPart, TakeoffRefusal | null>>
}

/** A write's outcome: its step, or none when nothing differed. */
export type TakeoffSignOffOutcome =
  | { ok: true; undo: TakeoffUndoTarget | null }
  | { ok: false; refusal: TakeoffRefusal }

/** Who writes: `viaAgent` marks a signature the agent wrote in a person's name. */
export interface TakeoffSignOffOptions {
  viaAgent?: boolean
}

export interface TakeoffSignOffPort {
  read(projectId: string): Promise<TakeoffSignOffRead>
  /** Sets or clears fields of some sheets, one step. */
  setSheets(
    projectId: string,
    patches: readonly TakeoffSheetPatch[],
    options?: TakeoffSignOffOptions,
  ): Promise<TakeoffSignOffOutcome>
  /** Issues the takeoff as it reads now, one step. Refused on a read that is not whole. */
  issue(
    projectId: string,
    issue: { by: string; note?: string },
    options?: TakeoffSignOffOptions,
  ): Promise<TakeoffSignOffOutcome>
  /** What differs from the last issue; null with no issue yet. */
  changes(projectId: string): Promise<TakeoffRead<TakeoffChanges | null>>
}

export interface TakeoffSignOffDeps {
  editor: Pick<SetEditor, 'read' | 'edit'>
  /** Why this person cannot act on `part` of `projectId`; null: can. */
  refusal(projectId: string, part: SignOffPart): TakeoffRefusal | null
  /** The workbook with no bid: what an issue holds. */
  readWorkbook(projectId: string): Promise<TakeoffRead<WorkbookRead>>
  /** A step landed: the reader's listeners ask again. */
  changed(): void
  now?(): Date
  newId?(): string
}

const target = (projectId: string, label: string): TakeoffUndoTarget => ({
  kind: 'project',
  projectId,
  label,
  lifetime: 'until-reload',
})

const conflict = (message: string): TakeoffRefusal => ({ code: 'conflict', message })

/** `read`'s sheets as an issue holds them, with `signOff`'s names. */
const issueSheets = (read: WorkbookRead, signOff: ProjectTakeoffSignOff | undefined) =>
  read.sheets.map((sheet) =>
    issueSheetOf(
      sheet,
      signOff?.sheets?.find((entry) => entry.elementId === sheet.element.id),
    ),
  )

/** The port over `deps`. */
export function createTakeoffSignOff(deps: TakeoffSignOffDeps): TakeoffSignOffPort {
  const now = deps.now ?? (() => new Date())
  const newId = deps.newId ?? (() => globalThis.crypto.randomUUID())
  const save = async (
    projectId: string,
    label: string,
    change: (set: ProjectDocument) => ProjectTakeoffSignOff | undefined,
  ): Promise<TakeoffSignOffOutcome> => {
    const outcome = await deps.editor.edit(projectId, label, (set) => {
      const next = change(set)
      if (next === set.takeoffSignOff) return set
      return reviseProjectDocument(set, (draft) => {
        if (next) draft.takeoffSignOff = next
        else delete draft.takeoffSignOff
      })
    })
    if (!outcome.ok) return { ok: false, refusal: conflict(outcome.reason) }
    if (outcome.changed) deps.changed()
    return { ok: true, undo: outcome.changed ? target(projectId, label) : null }
  }
  return {
    async read(projectId) {
      const project = await deps.editor.read(projectId)
      return {
        project: {
          name: project.name,
          ...(project.info?.number ? { number: project.info.number } : {}),
        },
        signOff: project.takeoffSignOff,
        team: (project.team ?? []).map((member) => member.name),
        refusals: {
          author: deps.refusal(projectId, 'author'),
          review: deps.refusal(projectId, 'review'),
        },
      }
    },
    async setSheets(projectId, patches, options = {}) {
      const parts = new Set(patches.map(signOffPartOf))
      for (const part of ['author', 'review'] as const) {
        const refusal = parts.has(part) ? deps.refusal(projectId, part) : null
        if (refusal) return { ok: false, refusal }
      }
      const at = now().toISOString()
      return save(projectId, SIGN_OFF_LABEL, (set) =>
        withSheetPatches(set.takeoffSignOff, patches, {
          at,
          ...(options.viaAgent ? { viaAgent: true } : {}),
          teamMemberId: (name) => teamMemberByName(set.team ?? [], name)?.id,
        }),
      )
    },
    async issue(projectId, issue, options = {}) {
      const refusal = deps.refusal(projectId, 'review')
      if (refusal) return { ok: false, refusal }
      const by = issue.by.trim()
      if (!by) return { ok: false, refusal: { code: 'invalid', message: 'Say who issues it.' } }
      const read = await deps.readWorkbook(projectId)
      if ('refusal' in read)
        return { ok: false, refusal: { code: 'unavailable', message: read.refusal } }
      if (!read.coverage.complete)
        return {
          ok: false,
          refusal: {
            code: 'unavailable',
            message:
              `The takeoff cannot be issued from a partial read. ${read.coverage.message ?? ''}`.trim(),
          },
        }
      const at = now().toISOString()
      return save(projectId, ISSUE_LABEL, (set) => {
        const sheets: TakeoffIssueSheet[] = issueSheets(read, set.takeoffSignOff)
        return withTakeoffIssue(
          set.takeoffSignOff,
          { id: newId(), by, ...(issue.note ? { note: issue.note } : {}), sheets },
          { at, ...(options.viaAgent ? { viaAgent: true } : {}) },
        )
      })
    },
    async changes(projectId) {
      const project = await deps.editor.read(projectId)
      const issue = lastTakeoffIssue(project.takeoffSignOff)
      if (!issue) return null
      const read = await deps.readWorkbook(projectId)
      if ('refusal' in read) return read
      if (!read.coverage.complete)
        return {
          refusal:
            `Changes cannot be read from a partial read. ${read.coverage.message ?? ''}`.trim(),
        }
      return takeoffChanges(issue, issueSheets(read, project.takeoffSignOff))
    },
  }
}
