/**
 * `model_takeoff`: the linked design level's columns, slabs and walls placed on the open PDF's
 * linked page as takeoff markups (`./model-takeoff-plan.ts`), one undo step of the PDF. The link
 * comes from the set (`register_sheet`); the design is read through `AgentModelTakeoffSource`
 * (`src/agent/core/model-takeoff.ts`), since `src/pdf` may not import the building model.
 * Registered app-wide with the set tools (it reads the set through their deps), for the open PDF
 * only (`documentKind: 'pdf'`, its `documentId` must be the PDF on screen).
 */
import { z } from 'zod'
import { agentRefusal, dryRunField } from '../../agent/core/define'
import { NO_CHANGE, pdfEditResult } from './edit-envelope'
import { agentModelTakeoffSource, NO_MODEL_TAKEOFF_SOURCE } from '../../agent/core/model-takeoff'
import { cappedList } from '../../agent/core/paging'
import type { AnyAgentTool } from '../../agent/core/types'
import type { ProjectDocument } from '../../persistence/project-document'
import { designSheetLinks, type SetDesignSheetLink } from '../../persistence/set-findings'
import { isSupersededPage } from '../model/page-versions'
import { registerPlaceOf } from '../project/sheet-links'
import { definePdfTool, withEndedTool } from './define'
import type { PdfAgentHost } from './host'
import { MODEL_TAKEOFF_KINDS, MODEL_TAKEOFF_NAMES, planModelTakeoff } from './model-takeoff-plan'
import { setIdField, setIdFor, type SetToolDeps } from './set-tools'

/** The updated, gone, duplicate, locked, off-page and no-height items listed at most (C2). */
const MAX_REPORTED = 200
/** The markup ids an answer lists at most (C2: `markupIdsTotal` past it). */
const MAX_MARKUP_IDS = 500

/** The link a call names: given, else the one of the page on screen, else the PDF's one link. */
function linkFor(
  set: ProjectDocument,
  host: PdfAgentHost,
  linkId: string | undefined,
): SetDesignSheetLink | string {
  const documentId = host.document().documentId
  const links = designSheetLinks(set.sheetLinks).filter(
    (link) => link.pdf.documentId === documentId,
  )
  const list = () =>
    links.map((link) => `${link.id} (page ${link.pdf.pageId}, level ${link.design.levelId})`)
  if (linkId) {
    const link = designSheetLinks(set.sheetLinks).find((entry) => entry.id === linkId)
    if (!link) return `The project has no sheet link “${linkId}” (get_sheet_links).`
    if (link.pdf.documentId !== documentId)
      return `The sheet link “${linkId}” is on another PDF (${link.pdf.documentId}); open that PDF first.`
    return link
  }
  if (!links.length)
    return `The PDF has no sheet link in the project “${set.name}”. Register a sheet first (register_sheet).`
  const active = host.activePageId()
  const onPage = links.filter((link) => link.pdf.pageId === active)
  if (onPage.length === 1) return onPage[0]
  if (links.length === 1) return links[0]
  return `Name the sheet link with linkId; the PDF has ${links.length}: ${list().join(', ')}.`
}

const createModelTakeoff = (deps: SetToolDeps) =>
  definePdfTool({
    name: 'model_takeoff',
    title: 'Model takeoff',
    description: `Takes off the model on a sheet: the columns, slabs (drawn floors) and walls of the design level a sheet link ties to a page of the open PDF (register_sheet) become takeoff markups on that page, placed through the link's transform, so conditions, zones, rules and the Summary apply to them. Columns: one-point counts of a sized-count condition per column type (Round or Rectangular, its size, turned as the column), each with the column's real height (the condition takes the most common height, another height is the markup's own Height). Slabs: Area markups of an area condition per floor type, Thickness its thickness (Volume), Height the clear height under the slab. Walls: Linear markups along the center line, a band condition per wall type with the wall's height. Each markup names its record in the Markups List column "${MODEL_TAKEOFF_NAMES.recordColumn}"; run it again after the model changed and changed markups are updated, those whose record is gone flagged "${MODEL_TAKEOFF_NAMES.gone}" in "${MODEL_TAKEOFF_NAMES.checkColumn}" (never deleted). Conditions go in the folder "${MODEL_TAKEOFF_NAMES.folder}", markups on the layer "${MODEL_TAKEOFF_NAMES.layer}"; a page with no scale gets the link's. "linkId": default the link of the page on screen, else the PDF's one link. "kinds": default all. One undo step of the PDF.`,
    effect: 'edit',
    input: z.strictObject({
      setId: setIdField,
      linkId: z
        .string()
        .min(1)
        .optional()
        .describe('A sheet link of the project (get_sheet_links).'),
      kinds: z.array(z.enum(MODEL_TAKEOFF_KINDS)).min(1).optional(),
      dryRun: dryRunField,
    }),
    async run(host, input) {
      const source = agentModelTakeoffSource(host)
      if (!source) return agentRefusal(NO_MODEL_TAKEOFF_SOURCE)
      const document = host.document()
      const setId = await setIdFor(deps, host, input.setId)
      if (typeof setId !== 'string') return agentRefusal(setId.refusal)
      let set: ProjectDocument
      try {
        set = await deps.editor.read(setId)
      } catch (error) {
        return agentRefusal(error instanceof Error ? error.message : String(error))
      }
      const link = linkFor(set, host, input.linkId)
      if (typeof link === 'string') return agentRefusal(link)
      if (isSupersededPage(document, link.pdf.pageId))
        return agentRefusal(
          'A slip sheet superseded the linked page. Register the current sheet again (register_sheet), then take off.',
        )
      if (registerPlaceOf(link.pdf, set.sheets)?.revised)
        return agentRefusal(
          'A newer revision of the linked sheet is current. Register the current sheet again (register_sheet), then take off.',
        )
      const model = await source.takeoff(host, {
        documentId: link.design.documentId,
        level: link.design.levelId,
      })
      if ('refusal' in model) return agentRefusal(model.refusal)
      // Planned on the document as it is now: nothing awaits between the plan and the edit.
      const plan = planModelTakeoff(host.document(), link, model, {
        kinds: input.kinds ?? MODEL_TAKEOFF_KINDS,
        author: host.author(),
        now: new Date().toISOString(),
      })
      if (typeof plan === 'string') return agentRefusal(plan)
      const page = host.document().pages.find((entry) => entry.id === link.pdf.pageId)
      const head = {
        setId,
        linkId: link.id,
        design: { documentId: model.documentId, name: model.name },
        level: { levelId: model.levelId, name: model.levelName },
        page: { pageId: link.pdf.pageId, label: page?.label ?? null },
        model: {
          columns: model.columns.length,
          slabs: model.slabs.length,
          walls: model.walls.length,
        },
      }
      const { report } = plan
      const out = {
        conditions: report.conditions,
        createdCount: report.created.length,
        ...cappedList('updatedMarkups', report.updated, MAX_REPORTED),
        unchanged: report.unchanged,
        ...(report.gone.length && cappedList('gone', report.gone, MAX_REPORTED)),
        ...(report.duplicates.length && cappedList('duplicates', report.duplicates, MAX_REPORTED)),
        ...(report.locked.length && cappedList('locked', report.locked, MAX_REPORTED)),
        ...(report.offPage.length && cappedList('offPage', report.offPage, MAX_REPORTED)),
        ...(report.noHeight.length && cappedList('noHeight', report.noHeight, MAX_REPORTED)),
        ...(report.calibrated && { calibrated: report.calibrated }),
        ...(report.notes.length && { notes: report.notes }),
        ...cappedList('markupIds', plan.markupIds, MAX_MARKUP_IDS),
      }
      if (!plan.mutate) return pdfEditResult(host, NO_CHANGE, { ...head, ...out }, input.dryRun)
      const outcome = host.edit(
        `Model takeoff (${model.levelName})`,
        plan.mutate,
        input.dryRun ? { dryRun: true } : {},
      )
      // C7: the edit envelope, as commitPlan's.
      return pdfEditResult(
        host,
        outcome,
        withEndedTool(
          { ...head, ...out },
          outcome.ok ? outcome.endedTool : undefined,
          input.dryRun,
        ),
        input.dryRun,
      )
    },
  })

/** The model takeoff tool over the set tools' `deps`. */
export function createModelTakeoffTools(deps: SetToolDeps): AnyAgentTool[] {
  return [createModelTakeoff(deps)] as AnyAgentTool[]
}
