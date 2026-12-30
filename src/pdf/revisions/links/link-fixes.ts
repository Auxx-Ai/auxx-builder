/**
 * The fixes of the Revision links dialog: pure edits of the register, a batch that applies them
 * atomically (`applyRevisionLinkFixes`), and the runner that commits a batch as one undo step
 * (`commitRevisionLinkFixes`). UI-free.
 *
 * - **Link** (`linkRevisionToSheet`): a revision leaves its sheet and goes into another's chain at
 *   its issue's place. Its alignment goes (the neighbour work finds a new one). A sheet left with
 *   none is removed: its number and aliases become the target's aliases, its narrative lines and
 *   its sheet collections (SC2) name the target. Compare results of the revision go; What changed is re-read for both sheets.
 * - **New sheet** (`splitRevisionToNewSheet`): the revision leaves and is the first revision of a new
 *   sheet with the same number and title, right after the old one in the register. Two current
 *   sheets may then share a number (RL8).
 * - **Rename** (`renameSheet`): number and title; the old number is kept as an alias (RL9). Every
 *   reference is by id. A number another sheet has is refused; in a batch that is checked at the
 *   end, so two sheets can swap numbers.
 * - **Align by frame, Align by grids** (`alignByFrame`, `alignByGrids`): a `confirmed` alignment from
 *   the title-block fit or two named crossings, without Compare's check.
 * - **Markups follow or stay** (`setRevisionMarkups`). Follow is what a usable alignment does already.
 *   **Stay** writes the revision's alignment as `failed`, keeping its transform (none: the identity):
 *   the chain then stops there (`revisionChain`, `stays`, reason `failed`), the markups keep their
 *   revision and are flagged, Align… can confirm it later, and the neighbour work leaves it, as it
 *   is from the revision before. No saved field is needed. A later edit giving the revision another
 *   revision before (Move of an issue) aligns it anew, as any alignment.
 *
 * **Records move with their page.** A sheet's records are stored with the sheet, so a revision that
 * changes sheet takes those on its page along (`records`, for `commitRegisterStep`): otherwise they
 * would be left over on the old sheet (or lost with it). That, and Undo in the tiles, is why the
 * runner commits through the store's register step as Move and Delete of an issue do, not through
 * `editProject`, which changes the project document alone. The step's `onRegisterStep` queues the
 * neighbour work (`registerStepChanges`, `queueNeighbourWork`, `use-project-tabs.ts`) on commit,
 * Undo and Redo, which recomputes Compare and re-reads What changed.
 */
import { REVISION_ALIGNMENT } from '../../../config/revision-alignment-policy'
import type { ProjectDocument } from '../../../persistence/project-document'
import { reviseProjectDocument } from '../../../persistence/project-document'
import {
  PROJECT_REGISTER_LIMITS,
  type ProjectSheet,
  projectRegisterErrors,
  type RevisionAlignment,
  sheetOfPage,
} from '../../../persistence/project-register'
import { DEFAULT_PAGE_ALIGNMENT, fitSimilarity } from '../../compare/alignment'
import type { PdfAlignmentPointPair, PdfSimilarityTransform } from '../../model/page-alignment'
import { rereadIssueRows } from '../../project/issue-impact'
import { withValidAlignments } from '../../project/issue-edit'
import { insertionIndex } from '../../project/issue-place'
import {
  type NeighbourChange,
  neighbourChanges,
  registerOrder,
  type RevisionRef,
} from '../../project/neighbour-changes'
import { editRegisterSheet } from '../../project/register'
import type { ProjectSheetStore, RegisterStepResult } from '../../store/project-store'
import type { ProjectSheetContent } from '../../store/project-types'
import {
  crossingKey,
  type RevisionPageGeometry,
  sharedGridCrossings,
  titleBlockCandidate,
} from '../align'
import { withRevisionAlignment } from '../chain'

/** The refusals of the fixes. */
export const REVISION_LINK_REFUSALS = Object.freeze({
  noRevision: 'This revision is no longer in the register.',
  noSheet: 'This sheet is no longer in the register.',
  sameSheet: 'This revision is a revision of that sheet already.',
  otherKind: 'A spec section and a drawing sheet cannot share revisions.',
  onlyRevision: 'This revision is its sheet’s only one: it is a sheet of its own already.',
  idTaken: 'The new sheet’s id is taken.',
  noNumber: 'Give the sheet a number.',
  longText: `A sheet number or title is at most ${PROJECT_REGISTER_LIMITS.text} characters.`,
  numberTaken: (number: string) =>
    `Another sheet is numbered ${number}: rename it too, or give this one another number.`,
  first: 'The first revision of a sheet has no revision before it to align with.',
  otherOlder: 'The revision before this one is no longer the one the alignment was fitted to.',
  noFrame: 'Neither a title block nor a drawing frame could be matched between these revisions.',
  noCrossing: (grids: readonly [string, string]) =>
    `Both revisions need to show the crossing ${grids.join('/')}.`,
  failedAlignment: 'This revision is not aligned: align it by frame or by grids first.',
})

/** The undo step's name. */
export const REVISION_LINKS_STEP_LABEL = 'Revision links'

const newSheetId = () => `sheet-${crypto.randomUUID()}`
const numberKey = (number: string) => number.trim().toLowerCase()

const found = (project: ProjectDocument, revision: RevisionRef) =>
  sheetOfPage(project.sheets, revision.documentId, revision.pageId)

/** `aliases` with `added`, its own number and repeats left out, the newest kept past the limit. */
function withAliases(sheet: ProjectSheet, added: readonly string[]): void {
  const own = numberKey(sheet.number)
  const seen = new Set([own])
  const kept: string[] = []
  // Newest last, so a number read again moves to the end.
  for (const alias of [...added].reverse().concat([...(sheet.aliases ?? [])].reverse())) {
    const key = numberKey(alias)
    if (seen.has(key)) continue
    seen.add(key)
    kept.unshift(alias.trim())
  }
  const limited = kept.slice(-PROJECT_REGISTER_LIMITS.aliases)
  if (limited.length) sheet.aliases = limited
  else delete sheet.aliases
}

/** Takes `revision` out of `draft`'s sheet of it, its alignment and Compare results gone. */
function takeOut(draft: ProjectDocument, revision: RevisionRef) {
  const sheet = draft.sheets!.find((each) =>
    each.revisions.some(
      (entry) => entry.documentId === revision.documentId && entry.pageId === revision.pageId,
    ),
  )!
  const at = sheet.revisions.findIndex(
    (entry) => entry.documentId === revision.documentId && entry.pageId === revision.pageId,
  )
  const [taken] = sheet.revisions.splice(at, 1)
  const { alignment: _dropped, ...moved } = taken!
  sheet.revisions = withValidAlignments(sheet).revisions
  for (const issue of draft.issues ?? []) {
    if (!issue.compare) continue
    const kept = issue.compare.filter(
      (each) => each.newer.pageId !== revision.pageId && each.older.pageId !== revision.pageId,
    )
    if (kept.length) issue.compare = kept
    else delete issue.compare
  }
  return { sheet, moved }
}

/**
 * `project` with `revision` moved into sheet `toSheetId`'s chain at its issue's place (see the file
 * comment), or a refusal. The same project when it is not moved.
 */
export function linkRevisionToSheet(
  project: ProjectDocument,
  revision: RevisionRef,
  toSheetId: string,
): ProjectDocument | string {
  const held = found(project, revision)
  if (!held) return REVISION_LINK_REFUSALS.noRevision
  const target = project.sheets?.find((sheet) => sheet.id === toSheetId)
  if (!target) return REVISION_LINK_REFUSALS.noSheet
  if (held.sheet.id === toSheetId) return REVISION_LINK_REFUSALS.sameSheet
  if ((held.sheet.kind ?? null) !== (target.kind ?? null)) return REVISION_LINK_REFUSALS.otherKind
  const sourceId = held.sheet.id
  const { issueId } = held.sheet.revisions[held.index]!
  const next = reviseProjectDocument(project, (draft) => {
    const { sheet: source, moved } = takeOut(draft, revision)
    const into = draft.sheets!.find((sheet) => sheet.id === toSheetId)!
    const at = insertionIndex(into, draft.issues ?? [], { kind: 'after', issueId })
    into.revisions.splice(at, 0, moved)
    if (source.revisions.length) return
    withAliases(into, [...(source.aliases ?? []), source.number])
    draft.sheets = draft.sheets!.filter((sheet) => sheet.id !== sourceId)
    for (const issue of draft.issues ?? [])
      if (issue.narrative)
        for (const line of issue.narrative.lines)
          line.sheetIds = [
            ...new Set(line.sheetIds.map((id) => (id === sourceId ? toSheetId : id))),
          ]
    for (const collection of draft.sheetCollections ?? [])
      if (collection.sheetIds.includes(sourceId))
        collection.sheetIds = [
          ...new Set(collection.sheetIds.map((id) => (id === sourceId ? toSheetId : id))),
        ]
  })
  return rereadIssueRows(rereadIssueRows(next, issueId, sourceId), issueId, toSheetId)
}

/**
 * `project` with `revision` the first revision of a new sheet `sheetId` of the same number and title
 * (see the file comment), or a refusal.
 */
export function splitRevisionToNewSheet(
  project: ProjectDocument,
  revision: RevisionRef,
  sheetId: string = newSheetId(),
): ProjectDocument | string {
  const held = found(project, revision)
  if (!held) return REVISION_LINK_REFUSALS.noRevision
  if (held.sheet.revisions.length < 2) return REVISION_LINK_REFUSALS.onlyRevision
  if (project.sheets?.some((sheet) => sheet.id === sheetId)) return REVISION_LINK_REFUSALS.idTaken
  const sourceId = held.sheet.id
  const { issueId } = held.sheet.revisions[held.index]!
  const next = reviseProjectDocument(project, (draft) => {
    const { sheet: source, moved } = takeOut(draft, revision)
    const added: ProjectSheet = {
      id: sheetId,
      number: source.number,
      ...(source.title !== undefined && { title: source.title }),
      ...(source.discipline && { discipline: source.discipline }),
      ...(source.kind && { kind: source.kind }),
      revisions: [moved],
      ...(source.edited && { edited: true as const }),
    }
    draft.sheets!.splice(draft.sheets!.indexOf(source) + 1, 0, added)
  })
  return rereadIssueRows(next, issueId, sourceId)
}

/** What Rename changes: absent, kept; a null title, none. */
export interface SheetRename {
  number?: string
  title?: string | null
}

/**
 * `project` with sheet `sheetId` renamed, the old number an alias (RL9), or a refusal. A number
 * another sheet has is refused unless `allowTaken` (a batch checks it at its end).
 */
export function renameSheet(
  project: ProjectDocument,
  sheetId: string,
  change: SheetRename,
  options: { allowTaken?: boolean } = {},
): ProjectDocument | string {
  const sheet = project.sheets?.find((each) => each.id === sheetId)
  if (!sheet) return REVISION_LINK_REFUSALS.noSheet
  const number = change.number?.trim()
  if (number !== undefined && !number) return REVISION_LINK_REFUSALS.noNumber
  const limit = PROJECT_REGISTER_LIMITS.text
  if ((number?.length ?? 0) > limit || (change.title?.trim().length ?? 0) > limit)
    return REVISION_LINK_REFUSALS.longText
  if (number && !options.allowTaken) {
    const taken = project.sheets!.some(
      (each) => each.id !== sheetId && numberKey(each.number) === numberKey(number),
    )
    if (taken) return REVISION_LINK_REFUSALS.numberTaken(number)
  }
  const next = editRegisterSheet(project, sheetId, change)
  if (next === project || !number || numberKey(number) === numberKey(sheet.number)) return next
  return reviseProjectDocument(next, (draft) => {
    withAliases(draft.sheets!.find((each) => each.id === sheetId)!, [sheet.number])
  })
}

const plainTransform = (transform: PdfSimilarityTransform): PdfSimilarityTransform => ({
  scale: transform.scale,
  rotationDeg: transform.rotationDeg,
  translateMm: { x: transform.translateMm.x, y: transform.translateMm.y },
})

/** The record of a fit a person chose: `confirmed`, without Compare's check. */
function confirmedRecord(
  fit: {
    method: RevisionAlignment['method']
    transform: PdfSimilarityTransform
    residualMm: number
    points: readonly PdfAlignmentPointPair[]
  },
  by: string,
): Omit<RevisionAlignment, 'fromRevision'> {
  const who = by.trim().slice(0, PROJECT_REGISTER_LIMITS.text)
  return {
    transform: plainTransform(fit.transform),
    method: fit.method,
    residualMm: fit.residualMm,
    confidence: 'confirmed',
    ...(who ? { confirmedBy: who } : {}),
    ...(fit.points.length >= 2
      ? {
          points: fit.points.slice(0, REVISION_ALIGNMENT.keptPoints).map((pair) => ({
            older: { x: pair.older.x, y: pair.older.y },
            newer: { x: pair.newer.x, y: pair.newer.y },
          })),
        }
      : {}),
  }
}

/** Where an alignment fix writes: the sheet, and the check that it fitted the revision before. */
function alignmentPlace(
  project: ProjectDocument,
  revision: RevisionRef,
  olderPageId: string,
): { sheetId: string } | string {
  const held = found(project, revision)
  if (!held) return REVISION_LINK_REFUSALS.noRevision
  if (!held.index) return REVISION_LINK_REFUSALS.first
  if (held.sheet.revisions[held.index - 1]!.pageId !== olderPageId)
    return REVISION_LINK_REFUSALS.otherOlder
  return { sheetId: held.sheet.id }
}

/** The two revisions an alignment fix fits, as read by the caller. */
export interface RevisionAlignInput {
  revision: RevisionRef
  /** The page of the revision before it that `older` was read from. */
  olderPageId: string
  older: RevisionPageGeometry
  newer: RevisionPageGeometry
  /** The person's author name (`confirmedBy`). */
  by: string
}

/** `project` with the title-block fit as `revision`'s confirmed alignment, or a refusal. */
export function alignByFrame(
  project: ProjectDocument,
  input: RevisionAlignInput,
): ProjectDocument | string {
  const place = alignmentPlace(project, input.revision, input.olderPageId)
  if (typeof place === 'string') return place
  const candidate = titleBlockCandidate(input.older, input.newer)
  if (!candidate) return REVISION_LINK_REFUSALS.noFrame
  return withRevisionAlignment(
    project,
    place.sheetId,
    input.revision.pageId,
    confirmedRecord(candidate, input.by),
  )
}

/**
 * `project` with two named grid crossings fitted as a similarity as `revision`'s confirmed alignment
 * (`crossings` by their gridline names, in any order; `sharedGridCrossings` suggests them), or a
 * refusal.
 */
export function alignByGrids(
  project: ProjectDocument,
  input: RevisionAlignInput & {
    crossings: readonly [readonly [string, string], readonly [string, string]]
  },
): ProjectDocument | string {
  const place = alignmentPlace(project, input.revision, input.olderPageId)
  if (typeof place === 'string') return place
  const shared = new Map(
    sharedGridCrossings(input.older, input.newer).map((each) => [crossingKey(each.grids), each]),
  )
  const pairs: PdfAlignmentPointPair[] = []
  for (const grids of input.crossings) {
    const crossing = shared.get(crossingKey(grids))
    if (!crossing) return REVISION_LINK_REFUSALS.noCrossing(grids)
    pairs.push({ older: crossing.older, newer: crossing.newer })
  }
  const fit = fitSimilarity(pairs)
  if (!fit.ok) return fit.error
  return withRevisionAlignment(
    project,
    place.sheetId,
    input.revision.pageId,
    confirmedRecord(
      {
        method: 'grid',
        transform: fit.transform,
        residualMm: fit.residualMm,
        points: pairs,
      },
      input.by,
    ),
  )
}

/** What the markups drawn before `revision` do (see the file comment). */
export type RevisionMarkupsChoice = 'follow' | 'stay'

/** `project` with the markups before `revision` following or staying, or a refusal. */
export function setRevisionMarkups(
  project: ProjectDocument,
  revision: RevisionRef,
  choice: RevisionMarkupsChoice,
): ProjectDocument | string {
  const held = found(project, revision)
  if (!held) return REVISION_LINK_REFUSALS.noRevision
  if (!held.index) return project
  const before = held.sheet.revisions[held.index - 1]!
  const entry = held.sheet.revisions[held.index]!
  const alignment =
    entry.alignment?.fromRevision === before.pageId ? (entry.alignment ?? null) : null
  if (choice === 'follow') {
    // No alignment yet: the neighbour work aligns it, and the markups follow if it passes.
    return alignment?.confidence === 'failed' ? REVISION_LINK_REFUSALS.failedAlignment : project
  }
  if (alignment?.confidence === 'failed') return project
  const {
    confirmedBy: _by,
    fromRevision: _from,
    ...kept
  } = alignment ?? {
    transform: plainTransform(DEFAULT_PAGE_ALIGNMENT),
    method: 'identity' as const,
    residualMm: 0,
    confirmedBy: undefined,
    fromRevision: undefined,
  }
  return withRevisionAlignment(project, held.sheet.id, revision.pageId, {
    ...kept,
    confidence: 'failed',
  })
}

/** One fix of the dialog. */
export type RevisionLinkFix =
  | { kind: 'link'; revision: RevisionRef; toSheetId: string }
  /** `newSheetId`: so later fixes of the batch can name the new sheet (absent: made up). */
  | { kind: 'new-sheet'; revision: RevisionRef; newSheetId?: string }
  | ({ kind: 'rename'; sheetId: string } & SheetRename)
  | ({ kind: 'align-frame' } & RevisionAlignInput)
  | ({
      kind: 'align-grids'
      crossings: readonly [readonly [string, string], readonly [string, string]]
    } & RevisionAlignInput)
  | { kind: 'markups'; revision: RevisionRef; choice: RevisionMarkupsChoice }

/** The order a batch runs in, whatever the dialog's: links first, then what reads them. */
const FIX_ORDER: Readonly<Record<RevisionLinkFix['kind'], number>> = {
  link: 0,
  'new-sheet': 0,
  rename: 1,
  'align-frame': 2,
  'align-grids': 2,
  markups: 3,
}

/** A revision whose page changes sheet in a batch: its records go along. */
export interface RevisionRecordMove {
  pageId: string
  fromSheetId: string
  toSheetId: string
}

/** A batch worked out. */
export interface AppliedRevisionLinkFixes {
  ok: true
  project: ProjectDocument
  /** For the neighbour work (D4): the revisions whose revision before changed. */
  neighbours: NeighbourChange[]
  recordMoves: RevisionRecordMove[]
  /** The sheets losing or gaining records. */
  sheetIds: string[]
  /** A sheet's records after the batch, for `RegisterStep.records`; null: unchanged. */
  records(
    sheetId: string,
    content: ProjectSheetContent,
    read: (sheetId: string) => ProjectSheetContent | undefined,
  ): ProjectSheetContent | null
}

/** A batch refused: nothing changes. */
export interface RefusedRevisionLinkFixes {
  ok: false
  reason: string
  /** The fix refused (its index in the list given); absent: the batch as a whole. */
  fix?: number
}

/** The pages each sheet holds, for what a batch moved. */
const pageOwners = (project: ProjectDocument) => {
  const owners = new Map<string, string>()
  for (const sheet of project.sheets ?? [])
    for (const revision of sheet.revisions) owners.set(revision.pageId, sheet.id)
  return owners
}

/** `RegisterStep.records` for `moves` (see the file comment). */
function recordsAfter(moves: readonly RevisionRecordMove[]): AppliedRevisionLinkFixes['records'] {
  return (sheetId, content, read) => {
    const leaving = new Set(
      moves.filter((move) => move.fromSheetId === sheetId).map((move) => move.pageId),
    )
    const incoming = moves.filter((move) => move.toSheetId === sheetId)
    if (!leaving.size && !incoming.length) return null
    const stays = (record: { pageId: string }) => !leaving.has(record.pageId)
    const markups = content.markups.filter(stays)
    const groups = content.groups.filter(stays)
    const calibrations = content.calibrations.filter(stays)
    for (const move of incoming) {
      const source = read(move.fromSheetId)
      if (!source) continue
      const on = (record: { pageId: string }) => record.pageId === move.pageId
      markups.push(...source.markups.filter(on))
      groups.push(...source.groups.filter(on))
      calibrations.push(...source.calibrations.filter(on))
    }
    return { setupRevision: content.setupRevision, markups, groups, calibrations }
  }
}

/**
 * `project` with every fix applied (links first, then renames, alignments and markups, each group in
 * the order given), or a refusal with nothing changed: a fix that cannot be done, a renamed sheet
 * whose number another sheet has at the end (RL8's two sheets of one number stay allowed until a
 * rename says otherwise), or a register that would not validate.
 */
export function applyRevisionLinkFixes(
  project: ProjectDocument,
  fixes: readonly RevisionLinkFix[],
): AppliedRevisionLinkFixes | RefusedRevisionLinkFixes {
  const order = fixes
    .map((fix, index) => ({ fix, index }))
    .sort((a, b) => FIX_ORDER[a.fix.kind] - FIX_ORDER[b.fix.kind] || a.index - b.index)
  let next = project
  const renamed = new Set<string>()
  for (const { fix, index } of order) {
    const result = applyFix(next, fix)
    if (typeof result === 'string') return { ok: false, reason: result, fix: index }
    if (fix.kind === 'rename' && fix.number !== undefined) renamed.add(fix.sheetId)
    next = result
  }
  for (const sheetId of renamed) {
    const sheet = next.sheets?.find((each) => each.id === sheetId)
    if (!sheet) continue
    const taken = next.sheets!.some(
      (each) => each.id !== sheetId && numberKey(each.number) === numberKey(sheet.number),
    )
    if (taken) return { ok: false, reason: REVISION_LINK_REFUSALS.numberTaken(sheet.number) }
  }
  if (next !== project) {
    const errors = projectRegisterErrors(next.sheets, next.issues)
    if (errors.length) return { ok: false, reason: errors[0]! }
  }
  const was = pageOwners(project)
  const recordMoves: RevisionRecordMove[] = []
  for (const [pageId, toSheetId] of pageOwners(next)) {
    const fromSheetId = was.get(pageId)
    if (fromSheetId && fromSheetId !== toSheetId)
      recordMoves.push({ pageId, fromSheetId, toSheetId })
  }
  return {
    ok: true,
    project: next,
    neighbours:
      next === project ? [] : neighbourChanges(registerOrder(project.sheets), next.sheets ?? []),
    recordMoves,
    sheetIds: [...new Set(recordMoves.flatMap((move) => [move.fromSheetId, move.toSheetId]))],
    records: recordsAfter(recordMoves),
  }
}

function applyFix(project: ProjectDocument, fix: RevisionLinkFix): ProjectDocument | string {
  switch (fix.kind) {
    case 'link':
      return linkRevisionToSheet(project, fix.revision, fix.toSheetId)
    case 'new-sheet':
      return splitRevisionToNewSheet(project, fix.revision, fix.newSheetId)
    case 'rename':
      return renameSheet(project, fix.sheetId, fix, { allowTaken: true })
    case 'align-frame':
      return alignByFrame(project, fix)
    case 'align-grids':
      return alignByGrids(project, fix)
    case 'markups':
      return setRevisionMarkups(project, fix.revision, fix.choice)
  }
}

/**
 * The batch as one undo step of the project's sheets store (see the file comment): the register and
 * the records that move with their pages, or a refusal with nothing changed. `project` is the open
 * project; the register edited is the store's (unsaved steps included).
 */
export function commitRevisionLinkFixes(
  store: Pick<ProjectSheetStore, 'registerState' | 'commitRegisterStep'>,
  project: ProjectDocument,
  fixes: readonly RevisionLinkFix[],
  options: { alwaysStep?: boolean } = {},
): Promise<RegisterStepResult> {
  const base = store.registerState()
  const start = {
    ...project,
    sheets: base.sheets.length ? [...base.sheets] : undefined,
    issues: base.issues.length ? [...base.issues] : undefined,
    sheetCollections: base.sheetCollections?.length ? [...base.sheetCollections] : undefined,
  } as ProjectDocument
  const applied = applyRevisionLinkFixes(start, fixes)
  if (!applied.ok) return Promise.resolve({ status: 'refused', message: applied.reason })
  if (applied.project === start && !options.alwaysStep)
    return Promise.resolve({ status: 'no-change' })
  return store.commitRegisterStep({
    label: REVISION_LINKS_STEP_LABEL,
    ...(options.alwaysStep ? { alwaysStep: true } : {}),
    register: {
      sheets: applied.project.sheets ?? [],
      issues: applied.project.issues ?? [],
      sheetCollections: applied.project.sheetCollections ?? [],
    },
    base,
    ...(applied.sheetIds.length
      ? { sheets: applied.sheetIds, records: applied.records, movesRecords: true }
      : {}),
  })
}
