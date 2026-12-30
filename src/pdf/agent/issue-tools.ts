/**
 * Issues and revision impact for the agent: `get_issue_impact` lists a project's issues and drawing
 * register, or one issue's What changed rows (Drawings, Takeoff, Estimate, Boards, Model) with
 * their actions and resolutions; `resolve_impact` records what was done with rows, by the agent,
 * closing the issue once every row is resolved (one undo step on the project, `undo { scope:
 * "project" }`).
 *
 * Carry forward copies the markup onto the new revision and Update moves a board clip to it, both
 * through the PDF app (`issue-runner.ts`: one undo step on that PDF or board; refused headless);
 * the other actions are resolutions: Keep, Redraw (to be drawn again), Accept (done in the
 * Estimator's Source changes, E5; the rows carry the $ effect of accepting), Compare, Reviewed.
 */
import { z } from 'zod'
import { agentOk, agentRefusal, dryRunField } from '../../agent/core/define'
import type { AnyAgentTool } from '../../agent/core/types'
import { AGENT_LIMITS } from '../../config/agent-policy'
import { APP_NAME, fullAppText, PDF_ONLY } from '../../config/app-edition'
import type { ProjectDocument } from '../../persistence/project-document'
import {
  currentRevision,
  IMPACT_ACTIONS,
  registerIndex,
  revisionLabel,
} from '../../persistence/project-register'
import type { LibraryStore } from '../../platform/platform'
import { drawingIndexStore } from '../drawing-index/cache'
import { type DocumentIndex, readDocumentIndex } from '../drawing-index/index-view'
import type { PdfDocument } from '../model/document'
import { aspectListFor, drawingTagsStore } from '../settings/drawing-tags'
import { estimateLinkSource } from '../../shell/estimate-link'
import { projectIssueRunner } from '../project/issue-runner'
import { issueNarrative, narrativeNoteText, NO_NARRATIVE } from '../project/issue-narrative'
import {
  IMPACT_SECTIONS,
  type ImpactBoard,
  type ImpactEstimate,
  type ImpactRow,
  issueImpactRows,
  issueOf,
  resolveImpactRows,
  withEstimateEffects,
} from '../project/issue-impact'
import { registerNamesSheetFiles } from '../drawing-index/register-callouts'
import { projectSheetDocument } from '../drawing-index/project-source'
import { sheetFileOfPage } from '../../persistence/sheet-file-ref'
import { drawingsFor } from './element-tools'
import { changeOut, readSetFor, type SetToolDeps, setIdField, setIdFor, setTool } from './set-tools'

const PDF_APP = PDF_ONLY ? APP_NAME : `${APP_NAME}’s PDF app`

export interface IssueToolDeps extends SetToolDeps {
  library: SetToolDeps['library'] &
    Partial<Pick<LibraryStore, 'readEstimatorDocument' | 'readBoard'>>
}

const refused = (value: unknown): value is { refusal: string } =>
  typeof value === 'object' && value !== null && 'refusal' in value

/** The rows of an issue, reading the project's PDFs, estimates and boards. */
async function rowsOf(
  deps: IssueToolDeps,
  project: ProjectDocument,
  issueId: string,
): Promise<ImpactRow[]> {
  const documents = new Map<string, PdfDocument>()
  const indexes: DocumentIndex[] = []
  const store = (deps.store ?? drawingIndexStore)()
  const estimates: ImpactEstimate[] = []
  const boards: ImpactBoard[] = []
  const names = new Map(
    (await deps.library.listLibrary().catch(() => [])).map((entry) => [entry.id, entry.name]),
  )
  // The register's sheet files: no members, read from their stored index as the drawing tools read
  // them (`drawingsFor`), for the Levels and grids rows.
  if (store && registerNamesSheetFiles(project.sheets ?? [])) {
    const drawings = await drawingsFor(deps, null, { setId: project.documentId })
    if (!('refusal' in drawings)) {
      indexes.push(...drawings.indexes)
      for (const document of drawings.documents) documents.set(document.documentId, document)
    }
    // The register's current sheets alone miss the revisions an issue replaced; each revision of a
    // sheet the issue revised is read from its own file's stored index too.
    const read = new Set(indexes.map((index) => index.documentId))
    for (const sheet of project.sheets ?? []) {
      if (!sheet.revisions.some((revision) => revision.issueId === issueId)) continue
      for (const revision of sheet.revisions) {
        const file = sheetFileOfPage(revision.documentId, revision.pageId)
        if (!file || read.has(revision.documentId)) continue
        read.add(revision.documentId)
        const document = projectSheetDocument({
          sha256: file.sha256,
          number: sheet.number.trim(),
          title: sheet.title?.trim() || null,
          sourceIndex: file.sourceIndex,
        })
        indexes.push(await readDocumentIndex(document, store))
      }
    }
  }
  for (const member of project.members) {
    const kind = member.kind ?? 'pdf'
    if (kind === 'pdf') {
      const target = await deps.reader.target(null, member.documentId).catch(() => null)
      if (target && !('refusal' in target)) {
        documents.set(member.documentId, target.document)
        // The Levels and grids rows read the drawing index.
        if (store) indexes.push(await readDocumentIndex(target.document, store))
      }
    } else if (kind === 'estimate' && deps.library.readEstimatorDocument) {
      const read = await deps.library
        .readEstimatorDocument('estimate', member.documentId)
        .catch(() => null)
      if (read && Array.isArray(read.lines))
        estimates.push({
          documentId: member.documentId,
          name: names.get(member.documentId) ?? member.fileName,
          lines: read.lines as ImpactEstimate['lines'],
        })
    } else if (kind === 'board' && deps.library.readBoard) {
      const read = await deps.library.readBoard(member.documentId).catch(() => null)
      if (read)
        boards.push({
          documentId: member.documentId,
          name: read.name,
          items: read.items as ImpactBoard['items'],
        })
    }
  }
  const rows = issueImpactRows({
    project,
    issueId,
    documentOf: (id) => documents.get(id) ?? null,
    estimates,
    boards,
    nameOf: (id) => names.get(id) ?? null,
    indexes,
    aspects: aspectListFor(drawingTagsStore().getSnapshot()),
  })
  if (!rows.some((row) => row.section === 'estimate')) return rows
  // The $ effect of accepting each estimate row's Source changes (the Estimator's link).
  const link = await estimateLinkSource()?.catch(() => null)
  return withEstimateEffects(
    rows,
    link?.lineEffects ? (estimateId, lineIds) => link.lineEffects!(estimateId, lineIds) : null,
  )
}

const rowOut = (row: ImpactRow) => ({
  rowId: row.id,
  section: row.section,
  title: row.title,
  detail: row.detail,
  ...(row.sheetId && { sheetId: row.sheetId }),
  actions: row.actions,
  ...('pair' in row && { older: row.pair.older, newer: row.pair.newer }),
  ...(row.section === 'takeoff' && { markupId: row.markupId, carriedCopyId: row.copyId }),
  ...(row.section === 'estimate' && {
    estimateId: row.estimateId,
    lineId: row.lineId,
    markupIds: row.markupIds,
    ...(row.effect && { effect: row.effect }),
  }),
  ...(row.section === 'boards' && { boardId: row.boardId, clipId: row.clipId }),
  ...(row.section === 'model' && { designId: row.designId, levelId: row.levelId }),
  ...(row.section === 'views' && {
    viewId: row.viewId,
    movedMm: row.movedMm === null ? null : Math.round(row.movedMm),
  }),
  resolution: row.resolution,
})

/**
 * The bulletin's narrative for `get_issue_impact`: its page, its lines with the sheets they name,
 * and the cross-check's notes; null when the issue has none.
 */
function narrativeOut(project: Pick<ProjectDocument, 'sheets' | 'issues'>, issueId: string) {
  const narrative = issueNarrative(project, issueId)
  if (narrative === NO_NARRATIVE) return null
  const register = registerIndex(project.sheets)
  const numberOf = (sheetId: string) => register.byId(sheetId)?.number ?? sheetId
  const stored = project.issues?.find((issue) => issue.id === issueId)?.narrative
  return {
    page: narrative.page,
    lines: (stored?.lines ?? []).map((line) => ({
      text: line.text,
      sheets: line.sheetIds.map((sheetId) => ({ sheetId, number: numberOf(sheetId) })),
    })),
    notes: [...narrative.notes].map(([sheetId, note]) => ({
      sheetId,
      number: numberOf(sheetId),
      note,
      text: narrativeNoteText(note, numberOf(sheetId)),
    })),
  }
}

const getIssueImpact = (deps: IssueToolDeps) =>
  setTool({
    name: 'get_issue_impact',
    title: 'Get issue impact',
    description:
      'Without issueId: a project’s issues (id, name, date, phase, closed, documents) in the project’s order, oldest first (each sheet’s revisions follow it; dates never order them), and its drawing register (each sheet’s number, title, current revision and earlier revisions across PDFs). With issueId: What changed in that issue, one row per thing to look at: drawings (sheets revised, Compare regions found), takeoff (measurements on a replaced revision under a Compare cloud, and whether a copy was carried to the new revision)' +
      fullAppText(
        ', estimate (lines bound to those markups, with effect: the line’s and the bid total’s change in money if their Source changes are accepted; Accept in the Estimator’s Source changes)',
      ) +
      ', boards (clips showing a changed region)' +
      fullAppText(', model (design levels linked to a changed sheet)') +
      ' and views (levels and grids: a plan view of a revised sheet whose level, aspect, gridlines or fit to the project grid changed, with movedMm, how far its fit moved). Each row has its actions and its resolution (what was done, by whom) or null. section and openOnly narrow the rows. narrative: a bulletin’s narrative found at intake (its page, its lines with the sheets they name, and notes: a named sheet reissued without change, a revised sheet the narrative does not name), or null.',
    effect: 'read',
    input: z.strictObject({
      setId: setIdField,
      issueId: z.string().min(1).optional(),
      section: z.enum(IMPACT_SECTIONS as [string, ...string[]]).optional(),
      openOnly: z.boolean().default(false).describe('Only rows not resolved yet'),
    }),
    async run(host, input) {
      const project = await readSetFor(deps, host, input.setId)
      if (refused(project)) return agentRefusal(project.refusal)
      if (!input.issueId) {
        const names = new Map(
          (await deps.library.listLibrary().catch(() => [])).map((entry) => [entry.id, entry.name]),
        )
        return agentOk({
          setId: project.documentId,
          name: project.name,
          issues: (project.issues ?? []).map((issue) => ({
            issueId: issue.id,
            name: issue.name,
            date: issue.date,
            phase: issue.phase ?? null,
            closed: !!issue.closed,
            documents: issue.documentIds.map((id) => ({
              documentId: id,
              name: names.get(id) ?? id,
            })),
          })),
          sheets: (project.sheets ?? []).map((sheet) => {
            const current = currentRevision(sheet)
            return {
              sheetId: sheet.id,
              number: sheet.number,
              title: sheet.title ?? null,
              current: { ...current, label: revisionLabel(sheet, sheet.revisions.length - 1) },
              earlier: sheet.revisions.slice(0, -1).map((revision, index) => ({
                ...revision,
                label: revisionLabel(sheet, index),
              })),
            }
          }),
        })
      }
      const issue = issueOf(project, input.issueId)
      if (!issue)
        return agentRefusal(
          `The project has no issue “${input.issueId}” (get_issue_impact lists them).`,
        )
      const rows = (await rowsOf(deps, project, issue.id)).filter(
        (row) =>
          (!input.section || row.section === input.section) && (!input.openOnly || !row.resolution),
      )
      return agentOk({
        setId: project.documentId,
        issueId: issue.id,
        name: issue.name,
        closed: !!issue.closed,
        rows: rows.map(rowOut),
        narrative: narrativeOut(project, issue.id),
      })
    },
  })

const resolveImpact = (deps: IssueToolDeps) =>
  setTool({
    name: 'resolve_impact',
    title: 'Resolve impact',
    description:
      'Records what was done with rows of What changed in an issue (get_issue_impact { issueId }), as the person’s buttons do: carried (Carry forward: the markup copied onto the new revision, one undo step on that PDF), kept, redraw (to be drawn again on the new revision), accepted (' +
      (PDF_ONLY
        ? 'drawings reviewed'
        : 'estimate lines accepted in Source changes; drawings and model reviewed') +
      '), updated (the board clip moved to the new revision by the board’s Update, one undo step on the board) or compared, reviewed. The action must be one the row offers. Carried and updated need ' +
      PDF_APP +
      ' open (open one of the project’s PDFs; opening the project shows its overview). A row resolved again takes the new action. Every row resolved closes the issue. Recorded as done by the agent. One undo step on the project (undo with scope project).',
    effect: 'edit',
    input: z.strictObject({
      setId: setIdField,
      issueId: z.string().min(1),
      resolutions: z
        .array(
          z.strictObject({
            rowId: z.string().min(1),
            action: z.enum(IMPACT_ACTIONS),
          }),
        )
        .min(1)
        .max(AGENT_LIMITS.maxReadIds),
      by: z.string().min(1).max(100).default('Agent').describe('Who, as shown in the view'),
      dryRun: dryRunField,
    }),
    async run(host, input) {
      const id = await setIdFor(deps, host, input.setId)
      if (typeof id !== 'string') return agentRefusal(id.refusal)
      const project = await readSetFor(deps, host, id)
      if (refused(project)) return agentRefusal(project.refusal)
      if (!issueOf(project, input.issueId))
        return agentRefusal(
          `The project has no issue “${input.issueId}” (get_issue_impact lists them).`,
        )
      const rows = await rowsOf(deps, project, input.issueId)
      const byId = new Map(rows.map((row) => [row.id, row]))
      for (const entry of input.resolutions) {
        const row = byId.get(entry.rowId)
        if (!row)
          return agentRefusal(`“${entry.rowId}” is not a row of the issue (get_issue_impact).`)
        if (!row.actions.includes(entry.action))
          return agentRefusal(
            `“${entry.rowId}” offers ${row.actions.join(', ')}, not ${entry.action}.`,
          )
      }
      // Carry forward and Update write the PDF or the board, through the PDF app.
      const writes = input.resolutions.filter(
        (entry) => entry.action === 'carried' || entry.action === 'updated',
      )
      const runner = projectIssueRunner()
      if (writes.length && !runner)
        return agentRefusal(
          `Carry forward and Update write a PDF or a board: open one of the project’s PDFs in ${PDF_APP} (open_document; opening the project shows its overview, not the PDF app), or record kept instead.`,
        )
      if (writes.length && runner && !input.dryRun)
        for (const entry of writes) {
          const row = byId.get(entry.rowId)!
          const refusal =
            row.section === 'takeoff'
              ? await runner.carry(row.pair, [row.markupId])
              : row.section === 'boards'
                ? await runner.updateClip(row.boardId, row.clipId, row.pair)
                : null
          if (refusal) return agentRefusal(`${row.title}: ${refusal}`)
        }
      const at = new Date().toISOString()
      let closed = false
      const outcome = await deps.editor.edit(
        id,
        'Resolve impact',
        (set) => {
          const next = resolveImpactRows(
            set,
            input.issueId,
            rows,
            input.resolutions.map((entry) => ({
              ...entry,
              by: input.by,
              at,
              agent: true as const,
            })),
          )
          closed = !!issueOf(next, input.issueId)?.closed
          return next
        },
        { dryRun: input.dryRun },
      )
      if (!outcome.ok) return agentRefusal(outcome.reason)
      return agentOk({
        setId: id,
        issueId: input.issueId,
        resolved: input.resolutions.length,
        closed,
        ...changeOut(outcome),
      })
    },
  })

/** The issue tools over `deps`. */
export function createIssueTools(deps: IssueToolDeps): AnyAgentTool[] {
  return [getIssueImpact(deps), resolveImpact(deps)] as AnyAgentTool[]
}
