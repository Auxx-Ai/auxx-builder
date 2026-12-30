/**
 * Sheets registered to the model: `register_sheet` ties a view of a PDF page to a level of a design
 * of the same set, fitting a transform (sheet points to design mm) on the grid crossings read on
 * both sides, and saves it as a set record (`sheetLinks`, one undo step on the set);
 * `get_sheet_links` lists the links with what is derived from them now: the page's label, "revised"
 * when a slip sheet superseded the page or the PDF's file changed, the design's underlays drawn
 * from the page, and the design records read from a page since revised ("Drawing revised"). The
 * design side is read through `AgentDesignSource` (`src/agent/core/designs.ts`), since `src/pdf`
 * may not import the building model. `documentKind: 'any'`, registered app-wide with the set tools.
 */
import { z } from 'zod'
import { agentDesignSource, NO_DESIGN_SOURCE } from '../../agent/core/designs'
import { agentOk, agentRefusal, dryRunField } from '../../agent/core/define'
import { capList, cappedList } from '../../agent/core/paging'
import type { AgentHostBase, AnyAgentTool } from '../../agent/core/types'
import { fullAppText, PDF_ONLY } from '../../config/app-edition'
import {
  reviseProjectDocument,
  type ProjectDocument,
  projectMemberKind,
} from '../../persistence/project-document'
import {
  type SetDesignSheetLink,
  type SetSheetLink,
  type SetSheetToSheetLink,
  sheetToSheetLinks,
} from '../../persistence/set-findings'
import {
  judgeSheetFit,
  LINKED_SHEETS,
  type LinkableView,
  type SheetLinkCandidate,
  sheetLinkCandidates,
  sheetLinkOf,
} from '../drawing-index/linked-sheets'
import { viewEntryId } from '../drawing-index/passes'
import {
  judgeFitsLink,
  linkFitFromViews,
  readViewFits,
  type ViewFitIndex,
} from '../drawing-index/view-fits'
import { aspectListFor, drawingTagsStore } from '../settings/drawing-tags'
import { currentPageIdOf, findPdfPage, isSupersededPage } from '../model/page-versions'
import {
  applySheetTransform,
  fitSheetToSheet,
  fitSheetTransform,
  registerPlaceOf,
  type SheetCrossing,
  samePair,
  sameSheetLink,
  type SheetLinkPair,
  withSheetLink,
} from '../project/sheet-links'
import type { PdfReadTarget } from './document-reader-core'
import { drawingPageInput, drawingSource, pageOf, viewNamed, viewsOf } from './drawing-source'
import { targetPageKey, targetSourceIndexOf } from './target-index'
import {
  changeOut,
  openDocumentId,
  setIdField,
  setIdFor,
  type SetToolDeps,
  setTool,
} from './set-tools'
import { drawingsFor } from './element-tools'
import { allSheetGridCrossings } from './sheet-source'
import { newId } from './ids'

/** A link's fit worse than this (mm, root mean square) is reported as poor. */
export const SHEET_LINK_POOR_RESIDUAL_MM = 150

const round = (value: number, digits = 1) => Number(value.toFixed(digits))

const refusalOf = (value: unknown): string | null =>
  value && typeof value === 'object' && 'refusal' in value
    ? String((value as { refusal: unknown }).refusal)
    : null

/** The design member a call names: given, else the open design, else the set's one design. */
function designFor(
  set: ProjectDocument,
  host: AgentHostBase | null,
  designId: string | undefined,
): string | { refusal: string } {
  const designs = set.members.filter((member) => projectMemberKind(member) === 'design')
  const id = designId ?? (host?.kind === 'design' ? openDocumentId(host) : null)
  if (id) {
    if (!designs.some((member) => member.documentId === id))
      return {
        refusal: `The design “${id}” is not in the project “${set.name}”. Add it with add_to_project first.`,
      }
    return id
  }
  if (designs.length === 1) return designs[0].documentId
  return {
    refusal: designs.length
      ? `The project “${set.name}” holds ${designs.length} designs; name one with designId.`
      : `The project “${set.name}” holds no design. Add one with add_to_project.`,
  }
}

/**
 * The page's real document and the file it is drawn from: a project's sheet file and its SHA-256 on
 * its Sheets tab, a single PDF and its source asset otherwise. What a link saves, so it matches the
 * page again from any tab (never the tab id or the view's stand-in).
 */
function pagePlaceOf(
  target: PdfReadTarget,
  pageId: string,
): { documentId: string; assetId: string } {
  const key = targetPageKey(target, pageId)
  return key
    ? { documentId: key.documentId, assetId: key.fileKey }
    : { documentId: target.documentId, assetId: target.document.source.assetId }
}

/** Whether `documentId` is a PDF of `set`: a PDF member, or a sheet file of its register (SR18). */
const sheetOfProject = (set: ProjectDocument, documentId: string): boolean =>
  set.members.some(
    (member) => member.documentId === documentId && projectMemberKind(member) === 'pdf',
  ) ||
  (set.sheets ?? []).some((sheet) =>
    sheet.revisions.some((revision) => revision.documentId === documentId),
  )

const linkOut = (link: SetSheetLink) =>
  link.kind === 'sheet'
    ? {
        id: link.id,
        kind: 'sheet' as const,
        pdf: link.pdf,
        to: link.to,
        ...(link.level ? { level: link.level } : {}),
        transform: link.transform.map((value) => Number(value.toPrecision(10))),
        ...(link.residualPt !== undefined && { residualPt: round(link.residualPt, 2) }),
        confirmed: !!link.confirmed,
      }
    : {
        id: link.id,
        kind: 'design' as const,
        pdf: link.pdf,
        design: link.design,
        transform: link.transform.map((value) => Number(value.toPrecision(10))),
        ...(link.residualMm !== undefined && { residualMm: round(link.residualMm) }),
        confirmed: !!link.confirmed,
      }

// ── register_sheet ─────────────────────────────────────────────────────────────────────────

const registerSheet = (deps: SetToolDeps) =>
  setTool({
    name: 'register_sheet',
    title: 'Register sheet',
    description:
      'Registers a sheet to the model: ties a view on a PDF page of the project to a level of a design of the project, with the transform from sheet points (PDF points, lower left) to design millimeters fitted on the grid crossings read on both sides (the sheet\'s grid bubbles and lines as read_grids reads them, the level\'s gridlines by name). "crossings" limits the fit to those pairs (["1","A"]); default every crossing named on both. Returns the link with its residual and each crossing\'s miss in mm; a residual over 150 mm is reported as poor. "confirm": true marks the link checked (an agent may confirm); registering the same view and level again replaces its link and clears the check unless confirm is given. "remove" (a link id) removes a link. Saved in the project (sheetLinks); neither document changes. One undo step on the project (undo with scope project).',
    effect: 'edit',
    input: z.strictObject({
      setId: setIdField,
      documentId: z
        .string()
        .min(1)
        .optional()
        .describe('The PDF of the project; absent: the PDF on screen.'),
      pageId: drawingPageInput.optional(),
      view: z
        .string()
        .min(1)
        .optional()
        .describe(
          'A drawing on the page (list_views: id, detail number or title); default the page.',
        ),
      designId: z
        .string()
        .min(1)
        .optional()
        .describe(
          "The design of the project; default the open design, else the project's one design.",
        ),
      level: z.string().min(1).optional().describe('The design level (id or name).'),
      crossings: z
        .array(z.tuple([z.string().min(1), z.string().min(1)]))
        .min(2)
        .optional(),
      confirm: z.boolean().optional(),
      remove: z.string().min(1).optional().describe('A link id to remove instead.'),
      dryRun: dryRunField,
    }),
    async run(host, input) {
      if (input.remove) {
        const id = await setIdFor(deps, host, input.setId)
        if (typeof id !== 'string') return agentRefusal(id.refusal)
        const outcome = await deps.editor.edit(
          id,
          'Remove sheet link',
          (set) => {
            const links = set.sheetLinks ?? []
            if (!links.some((link) => link.id === input.remove))
              return `The project has no sheet link “${input.remove}” (get_sheet_links).`
            return reviseProjectDocument(set, (draft) => {
              const rest = links.filter((link) => link.id !== input.remove)
              if (rest.length) draft.sheetLinks = rest
              else delete draft.sheetLinks
            })
          },
          { dryRun: input.dryRun },
        )
        if (!outcome.ok) return agentRefusal(outcome.reason)
        return agentOk({ setId: id, removed: input.remove, ...changeOut(outcome) })
      }
      const level = input.level
      if (level === undefined) return agentRefusal('Give the design level (level).')
      const designs = agentDesignSource(host)
      if (!designs) return agentRefusal(NO_DESIGN_SOURCE)
      const target = await deps.reader.target(host, input.documentId)
      if ('refusal' in target) return agentRefusal(target.refusal)
      const source = drawingSource(target)
      const page = await pageOf(source, input.pageId)
      if (typeof page === 'string') return agentRefusal(page)
      const setId = await setIdFor(deps, host, input.setId, [
        target.documentId,
        ...(input.designId ? [input.designId] : []),
      ])
      if (typeof setId !== 'string') return agentRefusal(setId.refusal)
      let set: ProjectDocument
      try {
        set = await deps.editor.read(setId)
      } catch (error) {
        return agentRefusal(error instanceof Error ? error.message : String(error))
      }
      // The page's real document and file: a project's sheet file, not the view.
      const real = pagePlaceOf(target, page.id)
      if (!sheetOfProject(set, real.documentId))
        return agentRefusal(
          `“${target.document.source.fileName}” is not a PDF of the project “${set.name}”. Add it with add_to_project first.`,
        )
      const designId = designFor(set, host, input.designId)
      if (typeof designId !== 'string') return agentRefusal(designId.refusal)
      let viewId: string | undefined
      let view: string | undefined
      if (input.view !== undefined) {
        const found = viewNamed((await viewsOf(source, page)).views, input.view)
        if (typeof found === 'string') return agentRefusal(found)
        const sourceIndex = targetSourceIndexOf(target, page.id)
        viewId = sourceIndex === undefined ? found.id : viewEntryId(sourceIndex, found)
        view = found.id
      }
      const model = await designs.levelGrids(host, { documentId: designId, level })
      if ('refusal' in model) return agentRefusal(model.refusal)
      const sheet = await allSheetGridCrossings(target as PdfReadTarget, page.id, view)
      if ('refusal' in sheet) return agentRefusal(sheet.refusal)
      const pairs: SheetLinkPair[] = []
      for (const crossing of model.crossings) {
        if (input.crossings && !input.crossings.some((asked) => samePair(asked, crossing.at)))
          continue
        const read = sheet.crossings.find((hit) => samePair(hit.at, crossing.at))
        if (read) pairs.push({ at: crossing.at, sheet: read.point, design: crossing.point })
      }
      const missing = (input.crossings ?? []).filter(
        (asked) => !pairs.some((pair) => pair.at && samePair(pair.at, asked)),
      )
      if (missing.length)
        return agentRefusal(
          `Not found on both sides: ${missing.map((pair) => pair.join('/')).join(', ')}. Sheet grids read: ${sheet.names.join(', ') || 'none'}${sheet.repeated.length ? ` (read more than once, left out: ${sheet.repeated.join(', ')}; give a view)` : ''}; ${model.levelName} has ${model.crossings.length} crossings.`,
        )
      const fit = fitSheetTransform(pairs)
      if (!fit || pairs.length < 2)
        return agentRefusal(
          `Fewer than two grid crossings are named on both the sheet and ${model.levelName} (sheet grids read: ${sheet.names.join(', ') || 'none'}${sheet.repeated.length ? `; read more than once: ${sheet.repeated.join(', ')}, give a view` : ''}). Create the gridlines in the design first, or give a view.`,
        )
      const link: SetDesignSheetLink = {
        id: `link-${newId()}`,
        pdf: {
          documentId: real.documentId,
          pageId: page.id,
          ...(viewId ? { viewId } : {}),
        },
        design: { documentId: designId, levelId: model.levelId },
        assetId: real.assetId,
        transform: fit.transform,
        residualMm: fit.residualMm,
        ...(input.confirm ? { confirmed: true as const } : {}),
      }
      const previous = sameSheetLink(set.sheetLinks ?? [], link)
      const outcome = await deps.editor.edit(
        setId,
        previous ? 'Register sheet again' : 'Register sheet',
        (current) =>
          reviseProjectDocument(current, (draft) => {
            draft.sheetLinks = withSheetLink(current.sheetLinks ?? [], link)
          }),
        { dryRun: input.dryRun },
      )
      if (!outcome.ok) return agentRefusal(outcome.reason)
      const saved = sameSheetLink(outcome.set.sheetLinks ?? [], link) ?? link
      return agentOk({
        setId,
        link: linkOut(saved),
        ...(previous && { replaced: previous.id }),
        page: { pageId: page.id, number: page.number, label: page.label },
        level: { levelId: model.levelId, name: model.levelName },
        crossings: pairs.map((pair, index) => ({
          at: pair.at,
          sheet: { x: round(pair.sheet.x, 2), y: round(pair.sheet.y, 2) },
          missMm: round(fit.missesMm[index]),
        })),
        scaleMmPerPoint: Number(fit.scale.toPrecision(6)),
        rotationDeg: round(fit.rotationDeg, 3),
        ...(fit.residualMm > SHEET_LINK_POOR_RESIDUAL_MM && {
          poor: `The grids fit to ${round(fit.residualMm)} mm; check the crossings (a misread bubble, another drawing on the sheet: give a view).`,
        }),
        ...changeOut(outcome),
      })
    },
  })

// ── get_sheet_links ────────────────────────────────────────────────────────────────────────

const getSheetLinks = (deps: SetToolDeps) =>
  setTool({
    name: 'get_sheet_links',
    title: 'Get sheet links',
    description: PDF_ONLY
      ? 'The sheet-to-sheet links of the project (link_sheets), each with both pages and their labels, its transform, residual, whether it is checked and "revised" when either page changed. "point" maps a sheet point through a link: { linkId, x, y } gives its point on the other sheet in PDF points.'
      : 'The sheet links of the project (register_sheet): each with its PDF page (label, number), view and design level, its transform (sheet points to design mm) and residual, whether it is checked, "revised" when a slip sheet superseded the page (with the sheet\'s current page) or the PDF\'s file changed, and the design\'s underlays drawn from that page on that level. In a project with a drawing register, a page that is a revision of a register sheet gives its sheetId and sheet number, and "revised" also when a newer revision of the sheet is current (with currentDocumentId and currentPageId). Also "drawingRevised": the records of the project\'s designs read from a page that a slip sheet or a newer register revision has since superseded (their drawingSource), for review. "point" maps a sheet point through a link: { linkId, x, y } gives its design point in mm, or for a sheet-to-sheet link (kind "sheet", link_sheets) its point on the other sheet in PDF points. Sheet-to-sheet links list both pages with their labels and "revised" when either changed.',
    effect: 'read',
    input: z.strictObject({
      setId: setIdField,
      documentId: z.string().min(1).optional().describe('Only the links of this PDF.'),
      designId: z
        .string()
        .min(1)
        .optional()
        .describe(PDF_ONLY ? 'Not used by this app.' : 'Only the links of this design.'),
      point: z.strictObject({ linkId: z.string().min(1), x: z.number(), y: z.number() }).optional(),
    }),
    async run(host, input) {
      const named = [input.documentId, input.designId].filter((id): id is string => !!id)
      const setId = await setIdFor(deps, host, input.setId, named)
      if (typeof setId !== 'string') return agentRefusal(setId.refusal)
      let set: ProjectDocument
      try {
        set = await deps.editor.read(setId)
      } catch (error) {
        return agentRefusal(error instanceof Error ? error.message : String(error))
      }
      const links = (set.sheetLinks ?? []).filter(
        (link) =>
          (!input.documentId ||
            link.pdf.documentId === input.documentId ||
            (link.kind === 'sheet' && link.to.documentId === input.documentId)) &&
          (!input.designId ||
            (link.kind === undefined && link.design.documentId === input.designId)),
      )
      if (input.point) {
        const link = (set.sheetLinks ?? []).find((entry) => entry.id === input.point!.linkId)
        if (!link) return agentRefusal(`The project has no sheet link “${input.point.linkId}”.`)
        const at = applySheetTransform(link.transform, input.point)
        if (link.kind === 'sheet')
          return agentOk({ setId, linkId: link.id, to: { x: round(at.x, 2), y: round(at.y, 2) } })
        return agentOk({ setId, linkId: link.id, design: { x: round(at.x), y: round(at.y) } })
      }
      const pdfs = new Map<string, Promise<PdfReadTarget | null>>()
      const pdf = (id: string) => {
        let found = pdfs.get(id)
        if (!found) {
          found = deps.reader
            .target(host, id)
            .then((target) => ('refusal' in target ? null : target))
            .catch(() => null)
          pdfs.set(id, found)
        }
        return found
      }
      const source = agentDesignSource(host)
      const designIds = set.members
        .filter((member) => projectMemberKind(member) === 'design')
        .map((member) => member.documentId)
        .filter((id) => !input.designId || id === input.designId)
      const summaries = new Map(
        await Promise.all(
          designIds.map(
            async (id) =>
              [id, source ? await source.design(host, id).catch(() => null) : null] as const,
          ),
        ),
      )
      const out: Record<string, unknown>[] = []
      // A page that is a register revision names its sheet; a newer revision revises it.
      const registerOut = (place: { documentId: string; pageId: string }, again: string) => {
        const placed = registerPlaceOf(place, set.sheets)
        if (!placed) return {}
        return {
          sheetId: placed.sheetId,
          sheet: placed.sheet,
          ...(placed.revised && {
            revised: `A newer revision of sheet ${placed.sheet} is current. ${again}`,
            currentDocumentId: placed.current.documentId,
            currentPageId: placed.current.pageId,
          }),
        }
      }
      const pageOut = async (place: SetSheetToSheetLink['pdf'], assetId: string) => {
        const document = (await pdf(place.documentId))?.document
        const page = document ? findPdfPage(document, place.pageId) : undefined
        const superseded = !!document && (!page || isSupersededPage(document, place.pageId))
        return {
          ...place,
          label: page?.label ?? null,
          ...(!document && { pdfFound: false }),
          ...(superseded && {
            revised: 'A slip sheet superseded the page. Link the sheets again.',
          }),
          ...(document &&
            document.source.assetId !== assetId && {
              revised: 'The PDF file was replaced since the link was made. Link the sheets again.',
            }),
          ...registerOut(place, 'Link the sheets again.'),
        }
      }
      for (const link of links) {
        if (link.kind === 'sheet') {
          out.push({
            ...linkOut(link),
            pdf: await pageOut(link.pdf, link.assetId),
            to: await pageOut(link.to, link.toAssetId),
          })
          continue
        }
        const target = await pdf(link.pdf.documentId)
        const summary = summaries.get(link.design.documentId)
        const design =
          summary && !refusalOf(summary)
            ? (summary as Exclude<typeof summary, { refusal: string }>)
            : null
        const document = target?.document
        const page = document ? findPdfPage(document, link.pdf.pageId) : undefined
        const currentId = document ? currentPageIdOf(document, link.pdf.pageId) : null
        const current = currentId
          ? document?.pages.find((entry) => entry.id === currentId)
          : undefined
        const superseded = !!document && (!page || isSupersededPage(document, link.pdf.pageId))
        const fileChanged = !!document && document.source.assetId !== link.assetId
        const filePage = page ? page.sourceIndex + 1 : undefined
        out.push({
          ...linkOut(link),
          page: page
            ? { label: page.label, number: current ? document!.pages.indexOf(current) + 1 : null }
            : null,
          ...(design && {
            designName: design.name,
            levelName:
              design.levels.find((level) => level.id === link.design.levelId)?.name ?? null,
            underlays: design.underlays
              .filter(
                (underlay) =>
                  underlay.levelId === link.design.levelId &&
                  underlay.fileName === document?.source.fileName &&
                  underlay.page === filePage,
              )
              .map((underlay) => ({ id: underlay.id, name: underlay.name })),
          }),
          ...(!target && { pdfFound: false }),
          ...((superseded || fileChanged) && {
            revised: superseded
              ? current
                ? `A slip sheet superseded the page; the sheet is now page ${document!.pages.indexOf(current) + 1} (${current.label}). Register it again.`
                : 'The page is no longer in the PDF.'
              : 'The PDF file was replaced since the link was made. Register it again.',
            ...(current && current.id !== link.pdf.pageId && { currentPageId: current.id }),
          }),
          ...registerOut(link.pdf, 'Register it again.'),
        })
      }
      // Records read from a page since superseded.
      const drawingRevised: Record<string, unknown>[] = []
      for (const [designId, summary] of summaries) {
        if (!summary || refusalOf(summary)) continue
        const design = summary as Exclude<typeof summary, { refusal: string }>
        for (const record of design.sourced) {
          const placed = registerPlaceOf(record.source, set.sheets)
          if (placed?.revised) {
            drawingRevised.push({
              designId,
              id: record.id,
              kind: record.kind,
              name: record.name,
              page: placed.sheet,
              sheetId: placed.sheetId,
              currentDocumentId: placed.current.documentId,
              currentPageId: placed.current.pageId,
              currentPage: placed.sheet,
              ...(record.source.elementId && { elementId: record.source.elementId }),
            })
            continue
          }
          const document = (await pdf(record.source.documentId))?.document
          if (!document) continue
          const page = findPdfPage(document, record.source.pageId)
          if (page && !isSupersededPage(document, record.source.pageId)) continue
          const currentId = currentPageIdOf(document, record.source.pageId)
          const current = currentId
            ? document.pages.find((entry) => entry.id === currentId)
            : undefined
          drawingRevised.push({
            designId,
            id: record.id,
            kind: record.kind,
            name: record.name,
            page: page?.label ?? record.source.pageId,
            ...(current ? { currentPageId: current.id, currentPage: current.label } : {}),
            ...(record.source.elementId && { elementId: record.source.elementId }),
          })
        }
      }
      return agentOk({
        setId,
        name: set.name,
        links: out,
        ...(!source && { designs: NO_DESIGN_SOURCE }),
        ...cappedList('drawingRevised', drawingRevised, 500),
      })
    },
  })

// ── link_sheets ─────────────────────────────────────────────────────────────────────

/** Proposals fitted per call at most (each reads two pages' grids). */
export const MAX_SHEET_LINK_PROPOSALS = 40

const pagePlace = z
  .strictObject({
    documentId: z
      .string()
      .min(1)
      .optional()
      .describe('A PDF of the project; absent: the PDF on screen.'),
    page: drawingPageInput,
    view: z
      .string()
      .min(1)
      .optional()
      .describe(
        'A drawing on the page (list_views: id, detail number or title); default the page.',
      ),
  })
  .describe('A sheet: its PDF, page (number, id or sheet number) and view.')

const fitOut = (fit: NonNullable<ReturnType<typeof fitSheetToSheet>>) => ({
  crossings: fit.pairs.map((pair, index) => ({
    at: pair.at,
    missPt: round(fit.missesPt[index], 2),
  })),
  residualPt: round(fit.residualPt, 2),
  scale: Number(fit.scale.toPrecision(6)),
  rotationDeg: round(fit.rotationDeg, 3),
})

const linkSheets = (deps: SetToolDeps) =>
  setTool({
    name: 'link_sheets',
    title: 'Link sheets',
    description: `Links a sheet to another sheet (IL-84): a view on one page (from: the finer sheet, a half of a floor at 1/8") drawn again on another (to: the overall plan at 1/16"), with the similarity from one sheet's points to the other's fitted on the grid crossings both sheets read${fullAppText(' (as register_sheet fits a sheet to a design)')}, residual in points. Saved in the project's sheetLinks (kind "sheet"); neither PDF changes. Linked, the drawing index shows the halves' tags and callouts on the overall sheet (overlay), query_elements { sheet } lists the occurrences of linked sheets mapped onto the sheet asked for (counted once), and measurements stay on the sheet they are drawn on: a linked sheet shows them projected, never counts them (Take off beams skips beams measured on a linked sheet). "propose": true lists the views the index proposes to link (plan views of one level, discipline and aspect on two pages: a partial view to the overall view covering it, or at two scales where coverage is unknown), each with its fit and whether it stands (at least ${LINKED_SHEETS.minCrossings} shared crossings, residual at most ${LINKED_SHEETS.maxResidualPt} pt, the fitted scale within ${LINKED_SHEETS.scaleTolerance * 100}% of the views' scales; alignment "fits" where both views are fitted to the project grid (get_view_fit), the transform then composed from their two fits and judged on their quality and scales); with "save": true the standing proposals are saved (unchecked unless confirm). With from and to: links those two sheets ("crossings" limits the fit). "ids" with "confirm": true marks saved links checked; "remove" (a link id) removes one. One undo step on the project (undo with scope project).`,
    effect: 'edit',
    input: z.strictObject({
      setId: setIdField,
      propose: z.boolean().optional(),
      save: z.boolean().optional(),
      from: pagePlace.optional(),
      to: pagePlace.optional(),
      crossings: z
        .array(z.tuple([z.string().min(1), z.string().min(1)]))
        .min(2)
        .optional(),
      ids: z
        .array(z.string().min(1))
        .min(1)
        .optional()
        .describe('Saved sheet links (get_sheet_links).'),
      confirm: z.boolean().optional(),
      remove: z.string().min(1).optional().describe('A link id to remove instead.'),
      dryRun: dryRunField,
    }),
    async run(host, input) {
      // Remove, or confirm saved links.
      if (input.remove || (input.ids && !input.from)) {
        const id = await setIdFor(deps, host, input.setId)
        if (typeof id !== 'string') return agentRefusal(id.refusal)
        const ids = input.remove ? [input.remove] : (input.ids ?? [])
        if (!input.remove && !input.confirm)
          return agentRefusal('Give confirm: true to check the links named by ids, or remove.')
        const outcome = await deps.editor.edit(
          id,
          input.remove ? 'Remove sheet link' : 'Confirm sheet links',
          (set) => {
            const links = set.sheetLinks ?? []
            const unknown = ids.filter((linkId) => !links.some((link) => link.id === linkId))
            if (unknown.length)
              return `The project has no sheet link ${unknown.map((x) => `“${x}”`).join(', ')} (get_sheet_links).`
            return reviseProjectDocument(set, (draft) => {
              draft.sheetLinks = input.remove
                ? links.filter((link) => link.id !== input.remove)
                : links.map((link) =>
                    ids.includes(link.id) ? { ...link, confirmed: true as const } : link,
                  )
            })
          },
          { dryRun: input.dryRun },
        )
        if (!outcome.ok) return agentRefusal(outcome.reason)
        return agentOk({
          setId: id,
          ...(input.remove ? { removed: input.remove } : { confirmed: ids }),
          ...changeOut(outcome),
        })
      }

      // Grid crossings per sheet and view, read once per call.
      const targets = new Map<string, Promise<PdfReadTarget | { refusal: string }>>()
      const targetOf = (documentId: string | undefined) => {
        const key = documentId ?? ''
        let found = targets.get(key)
        if (!found) {
          found = deps.reader.target(host, documentId) as Promise<
            PdfReadTarget | { refusal: string }
          >
          targets.set(key, found)
        }
        return found
      }
      const crossingsRead = new Map<
        string,
        Promise<{ crossings: SheetCrossing[] } | { refusal: string }>
      >()
      const crossingsOf = (target: PdfReadTarget, pageId: string, view: string | undefined) => {
        const key = `${target.documentId}|${pageId}|${view ?? ''}`
        let found = crossingsRead.get(key)
        if (!found) {
          found = allSheetGridCrossings(target, pageId, view).then((read) =>
            'refusal' in read ? read : { crossings: read.crossings },
          )
          crossingsRead.set(key, found)
        }
        return found
      }

      if (input.propose) {
        const drawings = await drawingsFor(deps, host, { setId: input.setId })
        if ('refusal' in drawings) return agentRefusal(drawings.refusal)
        const set = drawings.set
        if (!set)
          return agentRefusal(
            'The PDF is in no project: sheet links are saved in a project (add_to_project).',
          )
        const candidates = sheetLinkCandidates(
          drawings.indexes,
          drawings.findings,
          sheetToSheetLinks(set.sheetLinks),
          {
            register: set.sheets,
            members: set.members,
            aspects: aspectListFor(drawingTagsStore().getSnapshot()),
            levelShifts: set.levelShifts,
          },
        )
        const proposals: Record<string, unknown>[] = []
        const standing: SetSheetToSheetLink[] = []
        const sheetOut = (view: LinkableView) => ({
          documentId: view.documentId,
          pageId: view.pageId,
          sheet: view.sheetNumber,
          view: view.readerViewId,
          title: view.title,
          scale: Number(view.ratio.toPrecision(6)),
        })
        // Each view's fit to the project grid aligns the pair; fitted on its own crossings only
        // where a view is unaligned.
        const fits = readViewFits(drawings.indexes, {
          findings: drawings.findings,
          grid: set.grid,
          register: set.sheets,
        })
        for (const candidate of capList(candidates, MAX_SHEET_LINK_PROPOSALS).rows) {
          const fit = await fitCandidate(candidate, fits)
          if ('refusal' in fit) {
            proposals.push({
              level: candidate.level,
              from: sheetOut(candidate.from),
              to: sheetOut(candidate.to),
              stands: false,
              reason: fit.refusal,
            })
            continue
          }
          const judged = fit.views
            ? judgeFitsLink(candidate, fit.views.from, fit.views.to, fit.fit)
            : judgeSheetFit(candidate, fit.fit)
          proposals.push({
            level: candidate.level,
            from: sheetOut(candidate.from),
            to: sheetOut(candidate.to),
            alignment: fit.views ? 'fits' : 'crossings',
            stands: judged.ok,
            ...(!judged.ok && { reason: judged.reason }),
            ...(fit.fit && fitOut(fit.fit)),
          })
          if (judged.ok && fit.fit)
            standing.push(
              sheetLinkOf(
                candidate,
                fit.fit,
                { from: fit.assets.from, to: fit.assets.to },
                {
                  id: `link-${newId()}`,
                  ...(input.confirm ? { confirmed: true } : {}),
                },
              ),
            )
        }
        const head = {
          setId: set.documentId,
          proposals,
          ...(candidates.length > MAX_SHEET_LINK_PROPOSALS && {
            more: `${candidates.length - MAX_SHEET_LINK_PROPOSALS} more candidates; link the ones fitted first, then propose again.`,
          }),
          ...(drawings.notIndexed.length && { notIndexed: drawings.notIndexed }),
        }
        if (!input.save || !standing.length) return agentOk({ ...head, saved: false })
        const outcome = await deps.editor.edit(
          set.documentId,
          standing.length === 1 ? 'Link sheets' : `Link ${standing.length} sheets`,
          (current) =>
            reviseProjectDocument(current, (draft) => {
              let links = current.sheetLinks ?? []
              for (const link of standing) links = withSheetLink(links, link)
              draft.sheetLinks = links
            }),
          { dryRun: input.dryRun },
        )
        if (!outcome.ok) return agentRefusal(outcome.reason)
        return agentOk({
          ...head,
          linkIds: standing.map(
            (link) => sameSheetLink(outcome.set.sheetLinks ?? [], link)?.id ?? link.id,
          ),
          ...changeOut(outcome),
        })
      }

      async function fitCandidate(candidate: SheetLinkCandidate, fits: ViewFitIndex) {
        const from = await targetOf(candidate.from.documentId)
        if ('refusal' in from) return from
        const to = await targetOf(candidate.to.documentId)
        if ('refusal' in to) return to
        const assets = { from: from.document.source.assetId, to: to.document.source.assetId }
        const fromFit = fits.fit(candidate.from.documentId, candidate.from.viewId)
        const toFit = fits.fit(candidate.to.documentId, candidate.to.viewId)
        const derived = fromFit && toFit ? linkFitFromViews(fromFit, toFit) : null
        if (derived && fromFit && toFit)
          return { fit: derived, assets, views: { from: fromFit, to: toFit } }
        const a = await crossingsOf(from, candidate.from.pageId, candidate.from.readerViewId)
        if ('refusal' in a) return a
        const b = await crossingsOf(to, candidate.to.pageId, candidate.to.readerViewId)
        if ('refusal' in b) return b
        return { fit: fitSheetToSheet(a.crossings, b.crossings), assets, views: null }
      }

      // Two sheets named.
      if (!input.from || !input.to)
        return agentRefusal(
          'Give from and to (each { documentId?, page, view? }), or propose: true.',
        )
      const ends = []
      for (const place of [input.from, input.to]) {
        const target = await targetOf(place.documentId)
        if ('refusal' in target) return agentRefusal(target.refusal)
        const source = drawingSource(target)
        const page = await pageOf(source, place.page)
        if (typeof page === 'string') return agentRefusal(page)
        let viewId: string | undefined
        let view: string | undefined
        let ratio: number | null = null
        if (place.view !== undefined) {
          const found = viewNamed((await viewsOf(source, page)).views, place.view)
          if (typeof found === 'string') return agentRefusal(found)
          const sourceIndex = targetSourceIndexOf(target, page.id)
          viewId = sourceIndex === undefined ? found.id : viewEntryId(sourceIndex, found)
          view = found.id
          ratio = found.scale?.ratio ?? null
        }
        ends.push({ target, page, viewId, view, ratio, real: pagePlaceOf(target, page.id) })
      }
      const [from, to] = ends
      if (from.real.documentId === to.real.documentId && from.page.id === to.page.id)
        return agentRefusal('from and to are the same page; link two sheets.')
      const setId = await setIdFor(deps, host, input.setId, [
        from.real.documentId,
        to.real.documentId,
      ])
      if (typeof setId !== 'string') return agentRefusal(setId.refusal)
      let set: ProjectDocument
      try {
        set = await deps.editor.read(setId)
      } catch (error) {
        return agentRefusal(error instanceof Error ? error.message : String(error))
      }
      for (const end of ends)
        if (!sheetOfProject(set, end.real.documentId))
          return agentRefusal(
            `“${end.target.document.source.fileName}” is not a PDF of the project “${set.name}”. Add it with add_to_project first.`,
          )
      const a = await crossingsOf(from.target, from.page.id, from.view)
      if ('refusal' in a) return agentRefusal(a.refusal)
      const b = await crossingsOf(to.target, to.page.id, to.view)
      if ('refusal' in b) return agentRefusal(b.refusal)
      const only = (list: SheetCrossing[]) =>
        input.crossings
          ? list.filter((item) => input.crossings!.some((asked) => samePair(asked, item.at)))
          : list
      const fit = fitSheetToSheet(only(a.crossings), only(b.crossings))
      if (!fit)
        return agentRefusal(
          'Fewer than two grid crossings are named on both sheets. Give a view on each (list_views), so each sheet reads its gridlines once.',
        )
      const link: SetSheetToSheetLink = {
        id: `link-${newId()}`,
        kind: 'sheet',
        pdf: {
          documentId: from.real.documentId,
          pageId: from.page.id,
          ...(from.viewId ? { viewId: from.viewId } : {}),
        },
        to: {
          documentId: to.real.documentId,
          pageId: to.page.id,
          ...(to.viewId ? { viewId: to.viewId } : {}),
        },
        assetId: from.real.assetId,
        toAssetId: to.real.assetId,
        transform: fit.transform,
        residualPt: fit.residualPt,
        ...(input.confirm ? { confirmed: true as const } : {}),
      }
      const previous = sameSheetLink(set.sheetLinks ?? [], link)
      const outcome = await deps.editor.edit(
        setId,
        previous ? 'Link sheets again' : 'Link sheets',
        (current) =>
          reviseProjectDocument(current, (draft) => {
            draft.sheetLinks = withSheetLink(current.sheetLinks ?? [], link)
          }),
        { dryRun: input.dryRun },
      )
      if (!outcome.ok) return agentRefusal(outcome.reason)
      const saved = sameSheetLink(outcome.set.sheetLinks ?? [], link) ?? link
      const expected = from.ratio && to.ratio ? from.ratio / to.ratio : null
      return agentOk({
        setId,
        link: linkOut(saved),
        ...(previous && { replaced: previous.id }),
        ...fitOut(fit),
        ...(fit.residualPt > LINKED_SHEETS.maxResidualPt && {
          poor: `The grids fit to ${round(fit.residualPt, 1)} pt; check the crossings (a misread bubble, another drawing on the sheet: give a view).`,
        }),
        ...(expected &&
          Math.abs(fit.scale - expected) > expected * LINKED_SHEETS.scaleTolerance && {
            scaleDiffers: `The grids fit at ${fit.scale.toFixed(3)} where the views' scales give ${expected.toFixed(3)}.`,
          }),
        ...changeOut(outcome),
      })
    },
  })

/** The sheet link tools over `deps`. */
export function createSheetLinkTools(deps: SetToolDeps): AnyAgentTool[] {
  return [registerSheet(deps), getSheetLinks(deps), linkSheets(deps)] as AnyAgentTool[]
}
