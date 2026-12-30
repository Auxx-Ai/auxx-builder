/**
 * The project's register for the agent: `get_project`'s `sheets` summary (`registerSummary`: count,
 * hidden by the user, by discipline, issues with dates and sheet counts, the tool that lists them)
 * and `list_register`, which reads the register from the project document through `readSetFor`
 * (never the open tab), so it works headless and over the desktop MCP as in the app.
 *
 * Per sheet its id, number, title, discipline, current revision (rev, issue, sheet file `sf-…` or
 * member PDF and page), the count of earlier revisions and `hiddenByUser` (TF12: listed, flagged).
 * `asOfIssue` reads the set as an issue left it, as `list_sheets` does (each sheet at its revision
 * in force then, sheets first issued later left out; `readOnly: true`). Paged with `limit`,
 * `cursor`, `nextCursor` and `truncated`. `titleBlock: true` adds the drawing index's reading of
 * the title block (stored only: nothing is read from the file) and `mismatch` where the number or
 * title differ (TF11). Sheet files are a read-only reference (TF10): edits go through the project.
 */
import { z } from 'zod'
import { agentOk, agentRefusal } from '../../agent/core/define'
import { badCursorRefusal, cursorOffset, listPage, pagingInput } from '../../agent/core/paging'
import { compactInput, fieldsInput, shapeItems } from '../../agent/core/rows'
import type { AnyAgentTool } from '../../agent/core/types'
import { AGENT_LIMITS } from '../../config/agent-policy'
import type { ProjectDocument } from '../../persistence/project-document'
import {
  issueNamed,
  issueOrder,
  type ProjectSheet,
  type ProjectSheetRevision,
  revisionIndexAsOf,
} from '../../persistence/project-register'
import {
  parseDiscipline,
  SET_DISCIPLINE_LABELS,
  SET_DISCIPLINES,
} from '../../persistence/set-disciplines'
import { sheetFileOfPage } from '../../persistence/sheet-file-ref'
import { indexKey, indexKeyAt, readIndexEntry } from '../drawing-index/cache'
import type { SheetEntry } from '../drawing-index/passes'
import { sheetHiddenStore } from '../project/sheet-hidden'
import { readSetFor, type SetToolDeps, setIdField, setTool } from './set-tools'
import { phaseOfIssueText } from '../../guides/phase'
import { issueMismatchOf } from './issue-phase'

/** `list_register`'s page size without `limit`. */
export const REGISTER_DEFAULT_LIMIT = 200

/** The key of a sheet without a discipline in `byDiscipline`. */
const NO_DISCIPLINE = 'none'

/** What an edit of a register sheet goes through (TF10). */
const EDITS_THROUGH_PROJECT =
  'A sheet file (documentId sf-…) is a read-only reference: read its pages with the read tools; edit a sheet through the project (documentId the project’s id, page the sheet’s number), never the file.'

const hiddenOf = (projectId: string): ReadonlySet<string> => {
  try {
    return sheetHiddenStore().hidden(projectId)
  } catch {
    return new Set()
  }
}

/**
 * `get_project`'s `sheets` (TF8): the register's size, the sheets the user hid, the count per
 * discipline, each issue with its date and the sheets that came with it, and the tool listing
 * them. Present for every project, a project without a register included (count 0).
 */
export function registerSummary(
  project: Pick<ProjectDocument, 'documentId' | 'sheets' | 'issues'>,
) {
  const sheets = project.sheets ?? []
  const hidden = hiddenOf(project.documentId)
  const byDiscipline: Record<string, number> = {}
  const perIssue = new Map<string, number>()
  for (const sheet of sheets) {
    const key = sheet.discipline ?? NO_DISCIPLINE
    byDiscipline[key] = (byDiscipline[key] ?? 0) + 1
    for (const issueId of new Set(sheet.revisions.map((revision) => revision.issueId)))
      perIssue.set(issueId, (perIssue.get(issueId) ?? 0) + 1)
  }
  return {
    count: sheets.length,
    hiddenByUser: sheets.filter((sheet) => hidden.has(sheet.id)).length,
    byDiscipline,
    issues: (project.issues ?? []).map((issue) => ({
      id: issue.id,
      name: issue.name,
      date: issue.date,
      sheets: perIssue.get(issue.id) ?? 0,
    })),
    listWith: 'list_register',
  }
}

// ── The title block's reading (TF11) ─────────────────────────────────────────────────────────

/** Number or title as compared for `mismatch`: trimmed, spaces folded, any case. */
const comparable = (text: string | null | undefined) =>
  (text ?? '').trim().replace(/\s+/g, ' ').toLowerCase()

/**
 * The title block's reading of `revision`'s page from the drawing index (its stored `sheet`
 * entry), or null when the page is not indexed. A sheet file's page is keyed by its SHA-256; a
 * member PDF's by its own file (read through the reader, once per document).
 */
async function storedSheetRead(
  deps: SetToolDeps,
  revision: ProjectSheetRevision,
  documents: Map<string, Promise<Awaited<ReturnType<SetToolDeps['reader']['target']>> | null>>,
): Promise<SheetEntry['sheet'] | null> {
  const file = sheetFileOfPage(revision.documentId, revision.pageId)
  let key = file
    ? indexKeyAt(
        { documentId: revision.documentId, fileKey: file.sha256, sourceIndex: file.sourceIndex },
        'sheet',
      )
    : null
  if (!file) {
    let pending = documents.get(revision.documentId)
    if (!pending) {
      pending = deps.reader.target(null, revision.documentId).catch(() => null)
      documents.set(revision.documentId, pending)
    }
    const target = await pending
    if (!target || 'refusal' in target) return null
    key = indexKey(target.document, revision.pageId, 'sheet')
  }
  const entry = await readIndexEntry<SheetEntry>(key)
  return entry?.value.sheet ?? null
}

// ── list_register ────────────────────────────────────────────────────────────────────────────

const DISCIPLINE_LIST = SET_DISCIPLINES.map((d) => SET_DISCIPLINE_LABELS[d]).join(', ')

/** The fields of a register row `fields` may name (RY18). */
const REGISTER_FIELDS = [
  'sheetId',
  'number',
  'title',
  'discipline',
  'kind',
  'current',
  'earlierRevisions',
  'hiddenByUser',
  'titleBlock',
  'mismatch',
] as const

/**
 * A revision as a row gives it (RY18): its issue by id, the issue's name and date once in the
 * answer's `issues`; its own date only where it differs from its issue's.
 */
const revisionOut = (
  revision: ProjectSheetRevision,
  issues: ReadonlyMap<string, { date?: string | null }>,
) => ({
  rev: revision.revision ?? null,
  issueId: revision.issueId,
  ...(revision.date &&
    revision.date !== issues.get(revision.issueId)?.date && { date: revision.date }),
  documentId: revision.documentId,
  pageId: revision.pageId,
  ...(sheetFileOfPage(revision.documentId, revision.pageId) && { sheetFile: true }),
})

const listRegister = (deps: SetToolDeps) =>
  setTool({
    name: 'list_register',
    title: 'List register',
    description: `The project's drawing register, as issued (what get_project's sheets counts; members are library documents, the register is listed here): per sheet its sheetId, number, title, discipline, kind (spec for a spec section), current revision (rev as the title block or person names it, issueId, documentId and pageId of its page, its date only where it differs from its issue's; sheetFile: true when that is a project sheet file), earlierRevisions (how many before it) and hiddenByUser (the user hid it for their own view: still part of the project, listed). Reads the project document, so no Sheets tab need be open. asOfIssue (an issue's id or name, e.g. "100CD"): the set as that issue left it, each sheet at its revision in force then, sheets first issued later left out, readOnly: true. discipline (${DISCIPLINE_LIST}) lists only that discipline's sheets. Paged: limit (default ${REGISTER_DEFAULT_LIMIT}), cursor → total, truncated, nextCursor. titleBlock: true adds what the drawing index read in each sheet's title block (number, title, confidence, issue: its issue line, suggestedPhase: the phase that line names, issueMismatch: true where the register's issue names another phase; null when the page is not indexed yet: analyze_document indexes it) and mismatch: true where number or title differ from the register's. issues: the name and date of each issue the listed sheets name, once (not per sheet). fields (${REGISTER_FIELDS.join(', ')}) keeps only those of each sheet; compact: true gives sheets as { columns, rows }, much shorter for a long register. list_sheets reads title blocks of a document's pages; this tool lists what was issued. ${EDITS_THROUGH_PROJECT}`,
    effect: 'read',
    input: z.strictObject({
      setId: setIdField,
      asOfIssue: z
        .string()
        .min(1)
        .optional()
        .describe('A project issue (id or name): list the set as that issue left it, read-only.'),
      discipline: z
        .string()
        .min(1)
        .optional()
        .describe(
          `Only the sheets of this discipline: ${DISCIPLINE_LIST} (a name, or a sheet prefix such as S or FP)`,
        ),
      titleBlock: z
        .boolean()
        .default(false)
        .describe('Add the title block as the drawing index read it, and mismatch'),
      // RY18: as list_sheets (`../../agent/core/rows.ts`).
      fields: fieldsInput(REGISTER_FIELDS),
      compact: compactInput,
      // C2: the shared list contract (`../../agent/core/paging.ts`).
      ...pagingInput(REGISTER_DEFAULT_LIMIT, AGENT_LIMITS.maxListedRecords),
    }),
    async run(host, input) {
      const project = await readSetFor(deps, host, input.setId)
      if ('refusal' in project) return agentRefusal(project.refusal)
      const discipline = input.discipline ? parseDiscipline(input.discipline) : null
      if (input.discipline && !discipline)
        return agentRefusal(
          `“${input.discipline}” is not a discipline. Disciplines: ${DISCIPLINE_LIST}.`,
        )
      const issues = project.issues ?? []
      const issue = input.asOfIssue ? issueNamed(issues, input.asOfIssue) : undefined
      if (input.asOfIssue && !issue)
        return agentRefusal(
          issues.length
            ? `The project has no issue “${input.asOfIssue}” (its issues: ${issues.map((each) => each.name).join(', ')}).`
            : `The project has no issues, so no set as issued “${input.asOfIssue}”.`,
        )
      if (cursorOffset(input.cursor) === null)
        return agentRefusal(badCursorRefusal('list_register'))

      // Each sheet with the revision listed as its current one (as issued: in force then).
      const order = issueOrder(project)
      const rows: { sheet: ProjectSheet; index: number }[] = []
      for (const sheet of project.sheets ?? []) {
        if (discipline && sheet.discipline !== discipline) continue
        const index = issue ? revisionIndexAsOf(sheet, order, issue.id) : sheet.revisions.length - 1
        if (index >= 0) rows.push({ sheet, index })
      }
      const paged = listPage(rows, input, 'list_register')
      if (typeof paged === 'string') return agentRefusal(paged)
      const hidden = hiddenOf(project.documentId)
      const issueById = new Map(issues.map((each) => [each.id, each]))
      const documents = new Map()
      const sheets = []
      for (const { sheet, index } of paged.rows) {
        const revision = sheet.revisions[index]!
        const row = {
          sheetId: sheet.id,
          number: sheet.number,
          title: sheet.title ?? null,
          discipline: sheet.discipline ?? null,
          ...(sheet.kind && { kind: sheet.kind }),
          current: revisionOut(revision, issueById),
          earlierRevisions: index,
          hiddenByUser: hidden.has(sheet.id),
        }
        if (!input.titleBlock) {
          sheets.push(row)
          continue
        }
        const read = await storedSheetRead(deps, revision, documents).catch(() => null)
        const number = read?.sheetNumber?.text ?? null
        const title = read?.title?.text ?? null
        const mismatch =
          !!read &&
          ((number !== null && comparable(number) !== comparable(sheet.number)) ||
            (title !== null && !!sheet.title && comparable(title) !== comparable(sheet.title)))
        // RY14: the title block's issue line, the phase it names, and whether the register's
        // issue names another.
        const issueText = read?.issue?.text ?? null
        const suggestedPhase = phaseOfIssueText(issueText)
        const issueMismatch = issueMismatchOf(issueById.get(revision.issueId)?.name, issueText)
        sheets.push({
          ...row,
          titleBlock: read
            ? {
                number,
                title,
                confidence: read.confidence,
                issue: issueText,
                suggestedPhase,
                ...(issueMismatch && { issueMismatch: true }),
              }
            : null,
          ...(mismatch && { mismatch: true }),
        })
      }
      const named = new Set(paged.rows.map(({ sheet, index }) => sheet.revisions[index]!.issueId))
      return agentOk({
        setId: project.documentId,
        name: project.name,
        total: paged.page.total,
        issues: issues
          .filter((each) => named.has(each.id))
          .map((each) => ({ id: each.id, name: each.name, date: each.date ?? null })),
        ...shapeItems('sheets', sheets, {
          ...(input.fields && { fields: input.fields }),
          compact: input.compact,
        }),
        truncated: paged.page.truncated,
        ...(paged.page.nextCursor ? { nextCursor: paged.page.nextCursor } : {}),
        ...(issue && {
          asOfIssue: { id: issue.id, name: issue.name, date: issue.date },
          readOnly: true,
        }),
        edits: EDITS_THROUGH_PROJECT,
      })
    },
  })

/** The register tools over `deps`. */
export function createRegisterTools(deps: SetToolDeps): AnyAgentTool[] {
  return [listRegister(deps)] as AnyAgentTool[]
}
