/**
 * The takeoff's sign-off and export for the agent, through the one registry, over the workbook's
 * own ports: `get_takeoff_sign_off`, `sign_takeoff`, `issue_takeoff` and `export_takeoff`. A sheet
 * is the workbook's tab, which comes from the book's template, so what reads rows needs the app's
 * ports; only the saved sign-off reads without them. Each write is one step of the project's
 * history (`undo { scope: "project" }`) and is marked as the agent's, since an agent signs in a
 * person's name only when told to.
 */
import { z } from 'zod'
import { agentOk, agentRefusal, dryRunField } from '../../agent/core/define'
import { takeoffSignOffRefusal } from '../../agent/core/project-access'
import type { AnyAgentTool } from '../../agent/core/types'
import { fullAppText } from '../../config/app-edition'
import type { FileHost } from '../../platform/platform'
import { isPlansDate, lastTakeoffIssue } from '../../project-records/takeoff-sign-off'
import { takeoffPorts } from '../../takeoff/contract/ports'
import { signOffPartOf } from '../../takeoff/sign-off'
import type { TakeoffWorkbookPorts } from '../../takeoff/workbook-ports'
import { setIdField, setIdFor, type SetToolDeps, setTool } from './set-tools'

const NO_PORTS =
  'The workbook is read in the app: open the project there. A runner reads only the saved sign-off (get_takeoff_sign_off).'

const lentPorts = async (): Promise<TakeoffWorkbookPorts | null> => {
  const ports = await takeoffPorts()
  // By shape: `workbook-ports` stays in its own chunk, loaded on first use.
  return 'signOff' in ports ? (ports as TakeoffWorkbookPorts) : null
}

const getSignOff = (deps: SetToolDeps) =>
  setTool({
    name: 'get_takeoff_sign_off',
    title: 'Get the takeoff’s sign-off',
    description:
      'Each sheet of the workbook’s Takeoff by, Reviewed by and Plans dated, the takeoff’s issues, and with changes: true what changed since the last issue: rows added, removed and changed, and each sheet total that moved. Changes read the workbook, so they need the app.',
    effect: 'read',
    input: z.strictObject({
      setId: setIdField,
      changes: z.boolean().default(false).describe('Also what changed since the last issue.'),
    }),
    async run(host, input) {
      const id = await setIdFor(deps, host, input.setId)
      if (typeof id !== 'string') return agentRefusal(id.refusal)
      const project = await deps.editor.read(id)
      const signOff = project.takeoffSignOff
      const issues = (signOff?.issues ?? []).map(
        ({ id: issueId, number, at, by, note, sheets }) => ({
          issueId,
          number,
          at,
          by,
          ...(note ? { note } : {}),
          sheets: sheets.map(
            ({ elementId, label, rowCount, takeoffBy, reviewedBy, plansDated }) => ({
              elementId,
              label,
              rowCount,
              ...(takeoffBy ? { takeoffBy } : {}),
              ...(reviewedBy ? { reviewedBy } : {}),
              ...(plansDated ? { plansDated } : {}),
            }),
          ),
        }),
      )
      const out = { setId: id, sheets: signOff?.sheets ?? [], issues }
      if (!input.changes) return agentOk(out)
      if (!lastTakeoffIssue(signOff)) return agentOk({ ...out, changes: null })
      const ports = await lentPorts()
      if (!ports) return agentRefusal(NO_PORTS)
      const changes = await ports.signOff.changes(id)
      if (changes && 'refusal' in changes) return agentRefusal(changes.refusal)
      return agentOk({ ...out, changes })
    },
  })

const signTakeoff = (deps: SetToolDeps) =>
  setTool({
    name: 'sign_takeoff',
    title: 'Sign off takeoff sheets',
    description:
      'Sets Takeoff by, Reviewed by or Plans dated on sheets of the workbook (elementId from get_project_takeoff_sheet). A name is the person’s, as they told you; the signature is marked as written by the agent. null clears. Takeoff by and Plans dated are for Admins and Editors; a Reviewer sets Reviewed by; a Viewer sets nothing (WB11). It changes no number. One step of the project’s history (undo { scope: "project" }).',
    effect: 'edit',
    input: z.strictObject({
      setId: setIdField,
      sheets: z
        .array(
          z
            .strictObject({
              elementId: z.string().min(1),
              takeoffBy: z.string().trim().min(1).max(120).nullable().optional(),
              reviewedBy: z.string().trim().min(1).max(120).nullable().optional(),
              plansDated: z.string().nullable().optional().describe('The plans’ date, YYYY-MM-DD.'),
            })
            .refine(
              (sheet) =>
                sheet.takeoffBy !== undefined ||
                sheet.reviewedBy !== undefined ||
                sheet.plansDated !== undefined,
              { message: 'Name what to set.' },
            ),
        )
        .min(1)
        .max(200),
      dryRun: dryRunField,
    }),
    async run(host, input) {
      const id = await setIdFor(deps, host, input.setId)
      if (typeof id !== 'string') return agentRefusal(id.refusal)
      const bad = input.sheets.find(
        ({ plansDated }) => typeof plansDated === 'string' && !isPlansDate(plansDated),
      )
      if (bad) return agentRefusal(`"${bad.plansDated}" is not a date such as 2026-10-30.`)
      const ports = await lentPorts()
      if (!ports) return agentRefusal(NO_PORTS)
      const summary = await ports.reader.summary(id)
      if ('refusal' in summary) return agentRefusal(summary.refusal)
      const patches = []
      for (const sheet of input.sheets) {
        const element = summary.elements.find((entry) => entry.id === sheet.elementId)
        if (!element) return agentRefusal(`The workbook has no sheet "${sheet.elementId}".`)
        patches.push({ ...sheet, label: element.label })
      }
      for (const part of new Set(patches.map(signOffPartOf))) {
        const refusal = await takeoffSignOffRefusal(id, part)
        if (refusal) return agentRefusal(refusal)
      }
      if (input.dryRun) return agentOk({ setId: id, dryRun: true, sheets: patches.length })
      const outcome = await ports.signOff.setSheets(id, patches, { viaAgent: true })
      if (!outcome.ok) return agentRefusal(outcome.refusal.message)
      return agentOk({ setId: id, changed: !!outcome.undo, undoScope: 'project' })
    },
  })

const issueTakeoff = (deps: SetToolDeps) =>
  setTool({
    name: 'issue_takeoff',
    title: 'Issue the takeoff',
    description:
      'Issues the takeoff as the workbook reads now: a numbered issue, with each sheet’s signatures, totals and rows, that get_takeoff_sign_off { changes: true } compares with later. For Admins, Editors and Reviewers (WB11). Refused while part of the project cannot be read. It changes no number. One step of the project’s history (undo { scope: "project" }).',
    effect: 'edit',
    input: z.strictObject({
      setId: setIdField,
      by: z.string().trim().min(1).max(120).describe('Who issues it, as they told you.'),
      note: z.string().trim().min(1).max(200).optional().describe('Such as "100% CD set".'),
      dryRun: dryRunField,
    }),
    async run(host, input) {
      const id = await setIdFor(deps, host, input.setId)
      if (typeof id !== 'string') return agentRefusal(id.refusal)
      const refusal = await takeoffSignOffRefusal(id, 'review')
      if (refusal) return agentRefusal(refusal)
      const ports = await lentPorts()
      if (!ports) return agentRefusal(NO_PORTS)
      if (input.dryRun) return agentOk({ setId: id, dryRun: true })
      const outcome = await ports.signOff.issue(
        id,
        { by: input.by, ...(input.note ? { note: input.note } : {}) },
        { viaAgent: true },
      )
      if (!outcome.ok) return agentRefusal(outcome.refusal.message)
      const issue = lastTakeoffIssue((await ports.signOff.read(id)).signOff)
      return agentOk({ setId: id, number: issue?.number ?? null, undoScope: 'project' })
    },
  })

/**
 * The export's writers, lent by the app: they read the grid's Excel book, so the headless runner,
 * which has no ports to read a workbook through, never loads them (`pnpm boundaries`).
 */
export type TakeoffExportLoader = () => Promise<typeof import('../../takeoff/export-file')>

const exportTakeoff = (
  deps: SetToolDeps,
  files?: Pick<FileHost, 'saveFile'>,
  loadExport?: TakeoffExportLoader,
) =>
  setTool({
    name: 'export_takeoff',
    title: 'Export the takeoff',
    description:
      'Exports the workbook as the workbook’s own Excel and PDF buttons do: the sign-off, the changes since the last issue, one sheet per tab with every row' +
      fullAppText(', priced or not') +
      ', and each condition’s Measures, Inputs and Formulas, a condition’s quantities with no assembly among them.' +
      fullAppText(
        ' bidId adds that bid’s columns and money by element. It holds the takeoff, not the estimate: the estimate’s views, By phase code among them, are the estimate’s Export.',
      ) +
      ' Nothing saved changes.',
    effect: 'edit',
    input: z.strictObject({
      setId: setIdField,
      format: z.enum(['xlsx', 'pdf']).default('xlsx'),
      bidId: z.string().min(1).optional().describe('A bid of the project.'),
      dryRun: dryRunField,
    }),
    async run(host, input) {
      const id = await setIdFor(deps, host, input.setId)
      if (typeof id !== 'string') return agentRefusal(id.refusal)
      const ports = await lentPorts()
      if (!ports) return agentRefusal(NO_PORTS)
      if (!loadExport) return agentRefusal(NO_PORTS)
      const { readTakeoffExport, takeoffExportFile } = await loadExport()
      const read = await readTakeoffExport({
        reader: ports.reader,
        signOff: ports.signOff,
        projectId: id,
        ...(input.bidId ? { bidId: input.bidId } : {}),
      })
      if ('refusal' in read) return agentRefusal(read.refusal)
      const sheets = read.book.sheets.map(({ name, rows }) => ({ name, rows: rows.length }))
      if (input.dryRun) return agentOk({ setId: id, dryRun: true, sheets })
      if (!files) return agentRefusal('Exports cannot be saved here.')
      const file = await takeoffExportFile(read.book, read.name, input.format)
      if (!(await files.saveFile(file.bytes, file.fileName, file.mime)))
        return agentRefusal('The export was not saved.')
      return agentOk({
        setId: id,
        fileName: file.fileName,
        byteLength: file.bytes.byteLength,
        sheets,
      })
    },
  })

/** The takeoff's sign-off and export tools. */
export function createTakeoffSignOffTools(
  deps: SetToolDeps,
  files?: Pick<FileHost, 'saveFile'>,
  loadExport?: TakeoffExportLoader,
): AnyAgentTool[] {
  return [
    getSignOff(deps),
    signTakeoff(deps),
    issueTakeoff(deps),
    exportTakeoff(deps, files, loadExport),
  ] as AnyAgentTool[]
}
