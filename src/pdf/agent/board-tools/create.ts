/**
 * Detail board tools: `create_board`.
 */
import { z } from 'zod'
import { agentOk, agentRefusal, defineAgentTool, dryRunField } from '../../../agent/core/define'
import { inAgentCallScope } from '../../../agent/core/registry'
import type { AgentHostBase } from '../../../agent/core/types'
import { type BoardDocument } from '../../../board/document'
import { BOARD_TYPES, type BoardSettings, type BoardType } from '../../../board/model'
import { addSetMembers, setMemberFor } from '../../../persistence/set-members'
import {
  boardSettingsOfProject,
  freeBoardName,
  NEW_BOARD_NAME,
} from '../../../persistence/new-board'
import { createBoardFromRecipe } from '../../board/new-board'
import { type NewBoardRequest, recipesOfRequest } from '../../board/board-recipe-request'
import { BOARD_RECIPES, boardSubjectLabel } from '../../board/board-recipes'
import { readBoardElements } from '../../board/board-elements'
import { clipPlanZones } from '../../board/clip-plan'
import { drawingIndexStore } from '../../drawing-index/cache'
import type { PdfDocument } from '../../model/document'
import type { SheetStore } from '../../store/types'
import { isFieldRefRefusal, pdfFieldOf } from '../field-refs'
import { ptPoint } from '../define'
import { drawingPageInput, drawingSource, pageOf } from '../drawing-source'
import { targetDocumentIdOf } from '../target-index'
import { type Answer, BOARD_AGENT, type BoardToolDeps, pdfOf, registerReadOf, tabsOf } from './io'
import { ptBox, regionOfInput } from './schemas'

// ── create_board ─────────────────────────────────────────────────────────────────────────────

/** A zone of `document` named by id or name (case-folded). */
const zoneNamed = (document: PdfDocument, name: string) => {
  const folded = name.trim().toLowerCase()
  const zones = clipPlanZones(document)
  return (
    zones.find((zone) => zone.zoneId === name) ??
    zones.find((zone) => zone.name.trim().toLowerCase() === folded)
  )
}

export const createBoard = (deps: BoardToolDeps) =>
  defineAgentTool({
    name: 'create_board',
    title: 'Create board',
    description:
      "Makes new detail boards in the library, as New › Detail board's dialog does, with the type's starting clips, and opens the first as a tab behind the active one when the PDF app is shown. type free (default): an empty board named name. floor: documentId and pageId (a plan sheet): the whole page without its title block; level names it (default the level the sheet's views or title give). pour: documentId and zone (a zone's id or name): the plan clipped to the zone grown by marginMm (default 10); or fieldId (a choice field's id or name): one board per zone giving that field a value. element: documentId and elements (marks such as C-12, or drawing-index element keys): one board per element, a plan window around its first occurrence and its schedule row with the header (the elements of the PDF's set; list_sheets withViews or the drawing index lists them); or pageId and region (box or polygon, PDF points): one board of that region. Boards are named after their subject (the next free name when taken; name overrides it for one board). setId also adds them to that project (one undo step on the project, undo with scope project). Returns each boardId.",
    documentKind: 'any',
    requiresDocument: false,
    effect: 'edit',
    editsOpenDocument: false,
    // C1, AT2: `page` is the old name of `pageId`, for one release; takeoff-fields.md:
    // `categorySetId` (and its older `zoneSet`) are the old names of `fieldId`.
    aliases: { page: 'pageId', categorySetId: 'fieldId', zoneSet: 'fieldId' },
    input: z
      .strictObject({
        name: z.string().trim().min(1).max(200).optional().describe("The board's name"),
        type: z
          .enum(BOARD_TYPES as [BoardType, ...BoardType[]])
          .optional()
          .describe('floor, pour, element or free (default)'),
        documentId: z
          .string()
          .min(1)
          .optional()
          .describe('The PDF a floor, pour or element board starts from'),
        pageId: drawingPageInput.optional(),
        level: z.string().trim().max(200).optional().describe("A floor board's level name"),
        zone: z.string().min(1).optional().describe("A pour board's zone: its id or name"),
        fieldId: z
          .string()
          .min(1)
          .optional()
          .describe(
            'New boards from a choice field: one pour board per zone giving it (id or name)',
          ),
        marginMm: z
          .number()
          .finite()
          .min(0)
          .max(1_000)
          .optional()
          .describe('Margin around a zone, page mm (default 10)'),
        elements: z
          .array(z.string().min(1).max(200))
          .min(1)
          .max(BOARD_AGENT.maxPerCall)
          .optional()
          .describe('New boards from elements: marks or element keys, one element board each'),
        region: z
          .strictObject({
            box: ptBox.optional(),
            polygon: z.array(ptPoint).min(3).max(10_000).optional(),
          })
          .optional()
          .describe("An element board's region on page, PDF points"),
        setId: z.string().min(1).optional().describe('A project to add the boards to'),
        dryRun: dryRunField,
      })
      .refine(
        (input) => !input.region || !!input.region.box !== !!input.region.polygon,
        'A region is a box or a polygon.',
      ),
    async run(host: AgentHostBase | null, input): Answer {
      // BA11: boards made for a project start with its board defaults.
      let settings: BoardSettings | undefined
      if (input.setId) {
        const set = await deps.library.readProject(input.setId).catch(() => null)
        if (!set)
          return agentRefusal(`There is no set "${input.setId}" (list_documents { kind: "set" }).`)
        settings = boardSettingsOfProject(set)
      }
      const type = input.type ?? 'free'
      // The request, as the New board dialog makes it.
      let request: NewBoardRequest
      let document: PdfDocument | null = null
      // The clips and subject name each page by its real document (a Sheets tab's sheet file).
      let documentOf: ((pageId: string) => string) | undefined
      // A Sheets tab's pages are indexed in their own sheet files (its store's `indexOf`).
      let sheets: SheetStore | null = null
      if (type === 'free') request = { type: 'free', name: input.name ?? '' }
      else {
        if (!input.documentId)
          return agentRefusal(`A ${type} board starts from a PDF: give documentId.`)
        const entry = (await deps.library.listLibrary()).find(
          (item) => item.id === input.documentId,
        )
        if (entry && entry.kind !== 'pdf')
          return agentRefusal(`"${entry.name}" is a ${entry.kind}; boards start from PDFs.`)
        if (entry && !inAgentCallScope(entry.cloud?.documentId, entry.id, host))
          return agentRefusal('This PDF is outside the documents this connection reaches.')
        const target = await deps.reader.target(null, input.documentId)
        if ('refusal' in target) return agentRefusal(target.refusal)
        document = target.document
        documentOf = (pageId) => targetDocumentIdOf(target, pageId)
        sheets = target.store ?? null
        const pageId = async () => {
          if (input.pageId === undefined) return { refusal: `A ${type} board needs pageId.` }
          const page = await pageOf(drawingSource(target), input.pageId)
          return typeof page === 'string' ? { refusal: page } : page.id
        }
        if (type === 'floor') {
          const page = await pageId()
          if (typeof page !== 'string') return agentRefusal(page.refusal)
          request = {
            type: 'floor',
            documentId: input.documentId,
            pageId: page,
            level: input.level ?? '',
          }
        } else if (type === 'pour') {
          const marginMm = input.marginMm ?? BOARD_RECIPES.pourMarginMm
          if (input.fieldId) {
            const field = pdfFieldOf(document, input.fieldId)
            if (isFieldRefRefusal(field)) return agentRefusal(field.refusal)
            if (field.kind !== 'choice')
              return agentRefusal(
                `${field.name} is a ${field.kind} field; zones split by a choice field.`,
              )
            request = {
              type: 'pour-set',
              documentId: input.documentId,
              // takeoff-fields.md F12: the recipe reads `zoneSetId` as the field's id.
              zoneSetId: field.id,
              marginMm,
            }
          } else if (input.zone) {
            const zone = zoneNamed(document, input.zone)
            if (!zone) return agentRefusal(`There is no zone "${input.zone}" in this PDF.`)
            request = { type: 'pour', documentId: input.documentId, zoneId: zone.zoneId, marginMm }
          } else
            return agentRefusal(
              'A pour board needs zone, or fieldId for one board per zone giving a choice field.',
            )
        } else if (input.region) {
          const page = await pageId()
          if (typeof page !== 'string') return agentRefusal(page.refusal)
          request = {
            type: 'region',
            documentId: input.documentId,
            pageId: page,
            region: regionOfInput(input.region),
            ...(input.name && { name: input.name }),
          }
        } else if (input.elements) {
          request = { type: 'element', documentId: input.documentId, keys: input.elements }
        } else return agentRefusal('An element board needs elements (marks), or pageId and region.')
      }
      const read = await recipesOfRequest(request, {
        readDocument: async (id) => (id === input.documentId && document) || pdfOf(deps, id),
        store: (deps.indexStore ?? drawingIndexStore)(),
        ...(documentOf && { documentOf }),
        sheets,
        readRegister: registerReadOf(deps),
        elements: (id) =>
          readBoardElements(
            {
              library: deps.library,
              readDocument: async (other) =>
                (other === input.documentId && document) || pdfOf(deps, other),
              store: (deps.indexStore ?? drawingIndexStore)(),
              sheets: id === input.documentId ? sheets : null,
            },
            id,
          ),
      })
      if (typeof read === 'string') return agentRefusal(read)
      const recipes =
        input.name && read.recipes.length === 1
          ? [{ ...read.recipes[0], name: input.name }]
          : read.recipes
      const entries = await deps.library.listLibrary()
      const planned = recipes.map((recipe) => ({
        name: freeBoardName(entries, recipe.name.trim() || NEW_BOARD_NAME),
        recipe,
      }))
      if (input.dryRun)
        return agentOk({
          dryRun: true,
          wouldCreate: planned.map(({ name, recipe }) => ({
            name,
            type: recipe.type,
            subject: boardSubjectLabel(recipe.subject),
            clips: recipe.items.length,
          })),
          ...(read.skipped.length && { skipped: read.skipped }),
          ...(input.setId && { setId: input.setId }),
        })
      const made: BoardDocument[] = []
      for (const recipe of recipes) {
        try {
          made.push(
            await createBoardFromRecipe(
              deps.library,
              recipe,
              entries,
              settings,
              registerReadOf(deps),
            ),
          )
        } catch (error) {
          if (!made.length)
            return agentRefusal(error instanceof Error ? error.message : 'The board was not saved.')
          break
        }
      }
      let addedToSet: boolean | string = false
      if (input.setId) {
        const members = made.map((board) =>
          setMemberFor({ documentId: board.documentId, name: board.name }, null, 'board'),
        )
        const outcome = await deps.editor.edit(input.setId, 'Add to project', (set) =>
          addSetMembers(set, members),
        )
        addedToSet = outcome.ok ? true : outcome.reason
      }
      const tabs = tabsOf(deps)
      tabs?.openBoardBehind?.(made[0].documentId)
      const first = made[0]
      return agentOk({
        boardId: first.documentId,
        name: first.name,
        type: first.type,
        boards: made.map((board) => ({
          boardId: board.documentId,
          name: board.name,
          type: board.type,
          subject: boardSubjectLabel(board.subject),
          clips: board.items.filter((item) => item.kind === 'clip').length,
        })),
        ...(read.skipped.length && { skipped: read.skipped }),
        ...(input.setId &&
          (addedToSet === true
            ? { setId: input.setId, addedToSet: true }
            : { setId: input.setId, addedToSet: false, note: addedToSet })),
        opened: !!tabs?.openBoardBehind,
      })
    },
  })
