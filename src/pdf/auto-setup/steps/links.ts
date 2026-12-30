/**
 * Auto-setup's links step: Batch Link's review of the drawing index's callouts for the PDF in front
 * (AS8: its scope fixed to that PDF, its targets across the set), made with the remembered link
 * style. No matching of its own: the rows are `batchLinkReview`'s and Apply writes them with
 * `batchLinkMutation`.
 *
 * - A New row is an **add**; a callout naming several sheets is a **choose** row (a candidate per
 *   target, picked as in Batch Link with `batchLinkChoose`).
 * - A link an earlier run made (Batch Link's `generated` tag, the mark links already carry) that the
 *   index now reads otherwise is an **update** (Update, or Remove when its callout is gone).
 * - Keep and locked rows have nothing to write and are left out (AS9: links already there stay);
 *   links drawn by hand are never touched (Batch Link leaves a callout under one alone).
 *
 * Review… opens the Batch Link dialog.
 *
 * **Across the set** (AS8): a member whose views are not all indexed gets a background run of the
 * sheet and views passes (`setIndexRuns`; only a drawing set, as on open), and while it goes a
 * detail callout to it waits for its view (`viewsComing`) rather than linking the page. The front
 * PDF's callouts are resolved against the members' sheet numbers when read: pages without raw
 * callouts after its own run get a callouts run.
 *
 * **In project mode**: when the PDF's register names sheet files, its callouts name register sheets
 * at their current revisions (`setCalloutKeys` from the register), and a link to a sheet file is a
 * `document` action naming that revision. The members are then not all opened: only those the
 * callouts name (a revision that is a member's page, its views and file name read as before); a
 * sheet file's views come with the front's reading (`targetViews`).
 *
 * **On a project's sheets tab**: the PDF in front is the tab's view, whose stand-in source no index
 * entry is keyed by, so the view's sheets are read through their own files
 * (`sheetsCalloutReading`), only the sheets whose records the view holds (a sheet not loaded has
 * links the view cannot see, so it gets no rows). The same rows are what the links made by
 * themselves after intake write (`src/pdf/project/auto-links.ts`): `linksStepReview`, `linkRowKind`
 * and `linksMutation` are shared.
 */
import { type ProjectDocument, pdfMembers } from '../../../persistence/project-document'
import { projectOf } from '../../../shell/document-set-rule'
import { sheetsCalloutReading } from '../../project/sheets-callout-reading'
import { projectViewMeta } from '../../store/project-view'
import {
  type BatchLinkRow,
  type BatchLinkTarget,
  batchLinkChoose,
  batchLinkMutation,
  batchLinkReview,
  batchLinkRowCheckable,
  batchLinkTargetCheckedByDefault,
  batchLinkTargets,
} from '../../batch-link/review'
import {
  type CalloutReading,
  calloutReading,
  setCalloutKeys,
} from '../../drawing-index/callout-reading'
import { newPdfId, type PdfDocument } from '../../model/document'
import { pdfAuthorStore } from '../../settings/author'
import { hasRegisterKeys } from '../../drawing-index/register-callouts'
import { markupDefaultLinkLook, markupDefaultStyle } from '../../settings/markup-defaults'
import { type AutoSetupIndexRuns, type AutoSetupRowDraft, defineAutoSetupStep } from '../step'

/** What the step reads beyond the index: the set's other PDFs and every reading by document id. */
export interface LinksStepData {
  /** The set's other PDF members that could be read, in member order. */
  members: readonly PdfDocument[]
  /** The file name links to each member name (S5), by document id. */
  fileNames: ReadonlyMap<string, string>
  /** The callouts, sheet numbers and views of the PDF in front and of each member. */
  readings: ReadonlyMap<string, CalloutReading>
}

const targetText = (target: BatchLinkTarget, documentId: string): string =>
  target.documentId === documentId ? target.label : `${target.label} (${target.documentName})`

/**
 * The background runs the step asks for (see the file comment), and `readings` with each member's
 * `viewsComing` while its run goes.
 */
export function setIndexRuns(
  document: PdfDocument,
  members: readonly PdfDocument[],
  readings: Map<string, CalloutReading>,
  index: AutoSetupIndexRuns,
): void {
  for (const member of members) {
    const id = member.documentId
    const reading = readings.get(id)
    if (!reading || id === document.documentId) continue
    if (reading.views.size < member.pages.length)
      index.request(id, ['sheet', 'views'], `views:${id}`)
    if (index.state(id) === 'running') readings.set(id, { ...reading, viewsComing: true })
  }
  // The front PDF's own run (on open) goes first: asked for before, it would take the open's place.
  const front = readings.get(document.documentId)
  const state = index.state(document.documentId)
  if (front && state && state !== 'running' && front.callouts.size < document.pages.length)
    index.request(document.documentId, ['callouts'], `callouts:${document.documentId}`)
}

/** The Batch Link rows of `document` against the targets of the set, Keep and locked rows out. */
export function linksStepReview(document: PdfDocument, data: LinksStepData): BatchLinkRow[] {
  const sheetNumbers = new Map(
    [...data.readings].map(([id, reading]) => [id, reading.sheetNumbers] as const),
  )
  const targets = batchLinkTargets(
    [document, ...data.members.filter((m) => m.documentId !== document.documentId)],
    data.fileNames,
    sheetNumbers,
  ).filter(batchLinkTargetCheckedByDefault)
  return batchLinkReview([document], targets, data.readings).filter(
    (row) => row.state !== 'keep' && !row.locked,
  )
}

/**
 * What a Batch Link row is to Auto-setup: an **update** (a link an earlier run made that the index
 * now reads otherwise, or whose callout is gone), a **choose** (a callout naming several sheets) or
 * an **add**.
 */
export function linkRowKind(row: BatchLinkRow): 'add' | 'update' | 'choose' {
  if (row.state === 'remove' || row.state === 'update') return 'update'
  return !row.target && row.choices?.length ? 'choose' : 'add'
}

/**
 * The checkable `rows` written as one undo step with the remembered link style
 * (`markupDefaultLinkLook`, `markupDefaultStyle('link')`), tagged with `runId` (absent: a new run
 * id; the links after intake give one id to all their pieces).
 */
export function linksMutation(rows: readonly BatchLinkRow[], runId: string = newPdfId()) {
  return batchLinkMutation(
    rows.filter(batchLinkRowCheckable),
    runId,
    { author: pdfAuthorStore().current() },
    { look: { ...markupDefaultLinkLook(), style: markupDefaultStyle('link') } },
  )
}

/**
 * The PDF members of `set` the callouts name (`named`; null: every one) besides `frontId`, each
 * read (`calloutReading` for its sheet numbers and views) into `readings`, and the file name links
 * to each member name into `fileNames`.
 */
export async function readNamedMembers(
  set: ProjectDocument,
  frontId: string,
  named: ReadonlySet<string> | null,
  open: (documentId: string) => Promise<PdfDocument | null>,
  readings: Map<string, CalloutReading>,
  fileNames: Map<string, string>,
): Promise<PdfDocument[]> {
  const members: PdfDocument[] = []
  for (const member of pdfMembers(set)) {
    if (member.fileName) fileNames.set(member.documentId, member.fileName)
    if (member.documentId === frontId) continue
    if (named && !named.has(member.documentId)) continue
    const other = await open(member.documentId).catch(() => null)
    if (!other) continue
    members.push(other)
    // Its sheet numbers and views (a callout's region on it, LK8); its own callouts unused.
    readings.set(other.documentId, await calloutReading(other, []))
  }
  return members
}

/** The documents a reading's callouts name (register keys), by id. */
export const namedDocuments = (reading: CalloutReading): Set<string> =>
  new Set(
    [...reading.callouts.values()].flatMap((list) =>
      list.flatMap((callout) => callout.targets.map((target) => target.documentId ?? '')),
    ),
  )

/** One Batch Link row as an Auto-setup row. */
function rowOf(row: BatchLinkRow, documentId: string): AutoSetupRowDraft<BatchLinkRow> {
  const base = { key: row.id, pageId: row.pageId, payload: row }
  const kind = linkRowKind(row)
  if (row.state === 'remove')
    return {
      ...base,
      kind: 'update',
      current: row.target ? `${row.text} → ${targetText(row.target, documentId)}` : row.text,
      suggestion: 'Remove the link',
      note: 'The callout is no longer read',
    }
  if (kind === 'choose' && row.choices)
    return {
      ...base,
      kind: 'choose',
      current: null,
      suggestion: row.text,
      note: `${row.choices.length} sheets named`,
      choices: row.choices.map((target) => ({
        id: target.key,
        text: targetText(target, documentId),
      })),
    }
  const suggestion = row.target ? `${row.text} → ${targetText(row.target, documentId)}` : row.text
  return {
    ...base,
    kind: kind === 'choose' ? 'add' : kind,
    current: row.state === 'update' ? row.text : null,
    suggestion,
  }
}

export const linksStep = defineAutoSetupStep<LinksStepData, BatchLinkRow>({
  kind: 'links',
  name: 'Links',
  summary: (count) => (count === 1 ? '1 link' : `${count} links`),
  async load({ document, environment }) {
    const deps =
      environment.library && environment.document
        ? {
            library: environment.library,
            document: environment.document,
            ...(environment.register ? { register: environment.register } : {}),
          }
        : null
    const readings = new Map<string, CalloutReading>()
    const fileNames = new Map<string, string>()
    // A project's sheets tab: its sheets read through their own files; its project is its store's.
    const store = environment.sheets?.(document.documentId) ?? null
    const tabProject = store?.projectId() ?? null
    if (tabProject && deps) {
      const [register, set] = await Promise.all([
        deps.register?.(document.documentId).catch(() => null) ?? null,
        deps.library.readProject(tabProject).catch(() => null),
      ])
      const sheets = register?.sheets ?? set?.sheets ?? []
      const held = projectViewMeta(document)?.sheets
      // Each sheet file through the tab's store (`indexDocumentOf`), when lent.
      const { reading } = await sheetsCalloutReading(sheets, held ? new Set(held.keys()) : null, {
        document: deps.document,
        ...(store ? { store } : {}),
      })
      readings.set(document.documentId, reading)
      // Member PDFs are no project target on the tab: only the sheet files link.
      return { members: [], fileNames, readings }
    }
    const keys = deps ? await setCalloutKeys(document.documentId, deps) : []
    const front = await calloutReading(document, keys)
    readings.set(document.documentId, front)
    // With the register's keys only the members the callouts name are read.
    const named = hasRegisterKeys(keys) ? namedDocuments(front) : null
    let members: PdfDocument[] = []
    if (deps) {
      const containing = (await deps.library.projectsContaining(document.documentId)).filter(
        (entry) => !entry.trashed,
      )
      const chosen = projectOf(document.documentId, containing)
      if (chosen) {
        const set = await deps.library.readProject(chosen.id)
        members = await readNamedMembers(
          set,
          document.documentId,
          named,
          deps.document,
          readings,
          fileNames,
        )
      }
    }
    if (environment.index) setIndexRuns(document, members, readings, environment.index)
    return { members, fileNames, readings }
  },
  rows({ document, data }) {
    if (!data) return []
    return linksStepReview(document, data).map((row) => rowOf(row, document.documentId))
  },
  mutation(rows) {
    return linksMutation(
      rows.map((row) => (row.choice ? batchLinkChoose(row.payload, row.choice) : row.payload)),
    )
  },
  review: 'batch-link',
})
