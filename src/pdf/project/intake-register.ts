/**
 * The register filled from intake: a pure edit of a `ProjectDocument`.
 *
 * Each sheet file intake wrote becomes a revision of a register sheet, named by ids derived from
 * its SHA-256 (`src/persistence/sheet-file-ref.ts`: `documentId` `sf-<sha256>`, `pageId`
 * `sf-<sha256>-p0`), never a library document; `sha256` is the file and `source` the received
 * volume and its pages. Numbers come from the sheet pass run over the received volume (drawings) or
 * the footer (spec sections), read by the caller.
 *
 * - **Matching** reuses the issue review's rule (`planIssue`, `register.ts`): a file whose number
 *   is a register sheet's (trimmed, case-insensitive) and not taken by an earlier file of the
 *   volume is that sheet's new revision (a bulletin replacing sheets), and a number it went by
 *   before (`aliases`, revision links RL9) finds it too; the others are new sheets. A file without
 *   a number, or whose number an earlier file of the volume took, is a new sheet named after the
 *   volume.
 * - **The same file again** (its SHA-256 is a revision's of the register, a volume dropped twice)
 *   adds nothing: `unchanged`, wherever the drop is placed.
 * - **The volume** joins the project as a `source` member (hidden, SH4/SH5: kept read-only, opened
 *   in the PDF app, not shown in the project workspace), unless it is a member already.
 * - **The issue** (issue order): every new revision names it, and the project's `issues` records it
 *   with the volume as its PDF. A name the project has already (another file of the drop, a later
 *   drop; trimmed, any case), or the id of an issue it has (another volume of a drop without a
 *   name), is that issue: the volume joins its PDFs. Without a name it is a new issue named by
 *   `defaultIssueName` ("Issue N"). The pairs (replaced revision → new revision) are returned for
 *   PS-9's alignment and Compare. Alignment and markups following are PS-9's.
 * - **The narrative** (optional `narrative`): what the caller found in the volume
 *   (`src/pdf/intake/narrative.ts`) is merged into the issue's in the same edit.
 * - **The place** (issue order; `place`, the drop dialog's "Issue after"): a new issue is spliced
 *   into the project's `issues` at its place, and each new revision of a sheet goes where its issue
 *   ranks in the sheet's revisions (`insertionIndex`). Absent, or after the latest issue: the end,
 *   as before issue order. An issue the project has already keeps its place, whatever `place` says
 *   (IO15): the revision goes after that issue's. A revision placed last is `revised` and becomes
 *   current; one placed before the current revision is **`history`** (IO13): the current revision
 *   stays current, the sheet's title is kept, and it is not a pair (nothing is superseded). Titles
 *   are taken from the file only for a new current revision.
 * - **Neighbour changes** (`neighbours`, `neighbour-changes.ts`): the revisions whose revision
 *   before changed, per revised sheet, for re-alignment and Compare.
 */
import type { DrawingPhase } from '../../guides/phase'
import { reviseProjectDocument, type ProjectDocument } from '../../persistence/project-document'
import {
  createRegisterIndex,
  currentRevision,
  defaultIssueName,
  type ProjectIssue,
  type ProjectIssueNarrative,
  type ProjectSheet,
  type ProjectSheetKind,
  type ProjectSheetRevision,
} from '../../persistence/project-register'
import { type SetDiscipline, sheetNumberDiscipline } from '../../persistence/set-disciplines'
import { sheetFileDocumentId, sheetFilePageId } from '../../persistence/sheet-file-ref'
import { mergeNarrative } from '../intake/narrative'
import { insertionIndex, type IssuePlace, placeRank } from './issue-place'
import {
  type NeighbourChange,
  neighbourChanges,
  type RevisionRef,
  revisionOrder,
} from './neighbour-changes'
import { type IssuePair, planIssue } from './register'

/** One sheet file of a received volume, in volume order. */
export interface IntakeSheetFile {
  /** The file's SHA-256 (lowercase hex): stored before the register names it. */
  sha256: string
  /** A drawing sheet (one page) or a spec section (its pages). */
  kind: 'drawing' | 'spec'
  /** The sheet number or section number ("092900"); null when none was read. */
  number: string | null
  title?: string | null
  /** Absent: from the number's designator (`sheetNumberDiscipline`); never for spec sections. */
  discipline?: SetDiscipline | null
  /** The volume's pages (from 0) in the file, in order. */
  sourceIndexes: readonly number[]
}

/** What became of one file. */
export interface IntakeSheetResult {
  sha256: string
  sheetId: string
  /**
   * `added`: a new sheet; `revised`: a new current revision of a sheet; `history`: a new revision
   * placed before the sheet's current one (IO13); `unchanged`: the file is in the register already.
   */
  action: 'added' | 'revised' | 'history' | 'unchanged'
  documentId: string
  pageId: string
}

export interface ApplyIntakeInput {
  /** The received volume, as the library holds it (kept as the project's `source` member). */
  volume: { documentId: string; fileName: string }
  files: readonly IntakeSheetFile[]
  /**
   * The issue the volume came with (IO4): `name` blank or absent, a new issue named
   * `defaultIssueName`, unless the project holds one of the same `id` (another volume of the drop).
   */
  issue: { id: string; name?: string; date: string; phase?: DrawingPhase }
  /**
   * Where a new issue goes in the project's history ("Issue after", D2); absent: after the latest
   * (the end, as before issue order). Ignored for an issue the project has (IO15).
   */
  place?: IssuePlace
  newId?: () => string
  /**
   * The issue's narrative found in the volume (`readNarrative`), given the register with the
   * volume's sheets in it and the results; merged into the issue's (`mergeNarrative`) in the same
   * edit.
   */
  narrative?(
    sheets: readonly ProjectSheet[],
    results: readonly IntakeSheetResult[],
  ): ProjectIssueNarrative | null
}

const newSheetId = () => `sheet-${crypto.randomUUID()}`
const volumeName = (fileName: string) => fileName.replace(/\.pdf$/i, '').trim() || 'Volume'

/** The register sheet of a file without a number of its own: the volume and the page. */
const fallbackNumber = (file: IntakeSheetFile, volume: string) =>
  `${volume} p. ${file.sourceIndexes[0]! + 1}`

/**
 * The project with intake's sheet files in its register (see the file comment). `results` are in
 * file order; `pairs` the replaced current revisions and the new ones (`revised` only);
 * `neighbours` the revised and history sheets' neighbour changes.
 */
export function applyIntake(
  project: ProjectDocument,
  input: ApplyIntakeInput,
): {
  project: ProjectDocument
  results: IntakeSheetResult[]
  pairs: IssuePair[]
  /** The issue the new revisions name (an issue of the project when any was added). */
  /** `created`: a new issue of this intake, not one the project had. */
  issue: { id: string; name: string; created: boolean }
  neighbours: NeighbourChange[]
} {
  const newId = input.newId ?? newSheetId
  const volume = volumeName(input.volume.fileName)
  // An issue named as one the project has (another file of the same drop, a later drop), or of an
  // id it has (another volume of a drop without a name), is that issue: its id, name and date, the
  // volume added to its PDFs. Otherwise a new issue, named "Issue N" when not named (IO4).
  const given = input.issue.name?.trim() ?? ''
  const named = given.toLowerCase()
  const existing = named
    ? project.issues?.find((issue) => issue.name.trim().toLowerCase() === named)
    : project.issues?.find((issue) => issue.id === input.issue.id)
  const issueIn = existing
    ? {
        ...input.issue,
        id: existing.id,
        name: existing.name,
        date: existing.date,
      }
    : { ...input.issue, name: given || defaultIssueName(project) }
  // The project's issues in order with this one at its place (D2): a new issue spliced in after
  // the place's (the end without one), an existing one where it is (IO15). Revisions are inserted
  // after the ones of their issue and before the next issue's.
  const projectIssues = project.issues ?? []
  const issueAt = existing
    ? projectIssues.indexOf(existing)
    : input.place
      ? placeRank(input.place, projectIssues) + 1
      : projectIssues.length
  const order = existing
    ? projectIssues
    : [...projectIssues.slice(0, issueAt), { id: issueIn.id }, ...projectIssues.slice(issueAt)]
  const ownPlace: IssuePlace = { kind: 'after', issueId: issueIn.id }
  const rows = planIssue(project, [
    {
      fileId: input.volume.documentId,
      fileName: input.volume.fileName,
      pages: input.files.map((file) => ({ label: file.number })),
    },
  ])
  const results: IntakeSheetResult[] = []
  const pairs: IssuePair[] = []
  // The revised sheets' orders before (for the neighbour changes).
  const before = new Map<string, RevisionRef[]>()
  let changed = false
  const next = reviseProjectDocument(project, (draft) => {
    const sheets: ProjectSheet[] = draft.sheets ?? []
    const register = createRegisterIndex(sheets)
    // A number the register holds already (twice in one volume, the spec book's table of contents
    // repeated per volume): "S-103 (Bulletin 3)", then "S-103 (Bulletin 3 2)", …
    const freeNumber = (read: string) => {
      if (!register.byNumber(read)) return read
      const label = (given && issueIn.name.trim()) || volume
      let number = `${read} (${label})`
      for (let n = 2; register.byNumber(number); n++) number = `${read} (${label} ${n})`
      return number
    }
    input.files.forEach((file, index) => {
      const row = rows[index]!
      const documentId = sheetFileDocumentId(file.sha256)
      const pageId = sheetFilePageId(file.sha256, 0)
      const held = register.ofPage(documentId, pageId)
      if (held) {
        // The same file named already (a volume dropped twice): nothing new.
        results.push({
          sha256: file.sha256,
          sheetId: held.sheet.id,
          action: 'unchanged',
          documentId,
          pageId,
        })
        return
      }
      const revision: ProjectSheetRevision = {
        documentId,
        pageId,
        sha256: file.sha256,
        source: {
          documentId: input.volume.documentId,
          sourceIndexes: [...file.sourceIndexes],
        },
        issueId: issueIn.id,
        date: issueIn.date,
      }
      const title = file.title?.trim() || undefined
      const sheet = row.action.kind === 'revise' ? register.byId(row.action.sheetId) : undefined
      if (sheet) {
        if (!before.has(sheet.id)) before.set(sheet.id, revisionOrder(sheet))
        const index = insertionIndex(sheet, order, ownPlace)
        const current = index === sheet.revisions.length
        if (current) {
          const older = currentRevision(sheet)
          pairs.push({
            sheetId: sheet.id,
            older: { documentId: older.documentId, pageId: older.pageId },
            newer: { documentId, pageId },
          })
          // The title only from a new current revision (IO13).
          if (title && !sheet.edited) sheet.title = title
        }
        register.insertRevision(sheet, revision, index)
        results.push({
          sha256: file.sha256,
          sheetId: sheet.id,
          action: current ? 'revised' : 'history',
          documentId,
          pageId,
        })
      } else {
        const read = file.number?.trim()
        const number = !read ? fallbackNumber(file, volume) : freeNumber(read)
        const kind: ProjectSheetKind | undefined = file.kind === 'spec' ? 'spec' : undefined
        const discipline =
          file.kind === 'spec'
            ? undefined
            : (file.discipline ?? (read ? sheetNumberDiscipline(read) : null) ?? undefined)
        const added: ProjectSheet = {
          id: newId(),
          number,
          ...(title && { title }),
          ...(discipline && { discipline }),
          ...(kind && { kind }),
          revisions: [revision],
        }
        register.addSheet(added)
        results.push({
          sha256: file.sha256,
          sheetId: added.id,
          action: 'added',
          documentId,
          pageId,
        })
      }
      changed = true
    })
    if (sheets.length) draft.sheets = sheets
    if (!draft.members.some((member) => member.documentId === input.volume.documentId)) {
      draft.members.push({
        documentId: input.volume.documentId,
        fileName: input.volume.fileName,
        role: 'source',
      })
      changed = true
    }
    if (results.some((result) => result.action !== 'unchanged')) {
      const issues = draft.issues ?? []
      const kept = issues.find((issue) => issue.id === issueIn.id)
      if (kept) {
        if (!kept.documentIds.includes(input.volume.documentId))
          kept.documentIds = [...kept.documentIds, input.volume.documentId]
        draft.issues = issues
      } else {
        const issue: ProjectIssue = {
          id: issueIn.id,
          name: issueIn.name.trim(),
          date: issueIn.date.trim(),
          ...(issueIn.phase && { phase: issueIn.phase }),
          documentIds: [input.volume.documentId],
        }
        // At its place (D2); the end without one, as before issue order.
        draft.issues = [...issues.slice(0, issueAt), issue, ...issues.slice(issueAt)]
      }
    }
    // The narrative: on the issue, a later volume's lines after the held ones.
    const issue = input.narrative && draft.issues?.find((each) => each.id === issueIn.id)
    if (issue) {
      const found = input.narrative!(sheets, results)
      const merged = found && mergeNarrative(issue.narrative, found)
      if (merged && merged !== issue.narrative) {
        issue.narrative = merged
        changed = true
      }
    }
  })
  return {
    project: changed ? next : project,
    results,
    pairs,
    issue: { id: issueIn.id, name: issueIn.name, created: !existing },
    neighbours: changed ? neighbourChanges(before, next.sheets ?? []) : [],
  }
}
