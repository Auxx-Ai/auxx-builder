/**
 * The model on the sheet: `compare_model_to_sheet` draws a design level's plan cut on the PDF page
 * of a sheet link of the set (through the link's transform) and compares it with what the sheet
 * shows, per kind: model records with no drawing element at that place, drawing elements with no
 * model record, pairs whose place, size or mark differ. The drawing's elements are the set's
 * element findings on the page (their marks and sizes) and, unless `shapes: false`, the filled
 * shapes of a column's or a wall's size (`get_page_geometry`'s fills); a finding on a shape takes
 * the shape's size. Regions an exclusion finding leaves out are left out. The plan cut comes from
 * the design side through `AgentDesignSource.planCut` (`src/agent/core/designs.ts`), since
 * `src/pdf` may not import the building model. `documentKind: 'any'`: the same call works with the
 * design open, and the design side's `render_view { overlay: { compare } }` reaches it through
 * `AgentSheetSource.compareModel`.
 */
import { z } from 'zod'
import { agentDesignSource, NO_DESIGN_SOURCE } from '../../agent/core/designs'
import type { AgentDesignPlanCut } from '../../agent/core/design-plan'
import { agentOk, agentRefusal } from '../../agent/core/define'
import { capList } from '../../agent/core/paging'
import type { AgentModelCompareRequest } from '../../agent/core/sheets'
import type { AgentHostBase, AnyAgentTool } from '../../agent/core/types'
import { AGENT_LIMITS } from '../../config/agent-policy'
import type { PdfBox } from '../../integrations/pdf'
import type { ProjectDocument } from '../../persistence/project-document'
import {
  designSheetLinks,
  type ElementKind,
  type SetDesignSheetLink,
  type SetFinding,
} from '../../persistence/set-findings'
import { MM_PER_POINT } from '../../units/paper'
import { pageGeometry } from '../drawing/geometry'
import { pointInPolygon } from '../../geometry/vec2'
import { viewEntryId } from '../drawing-index/passes'
import { findPdfPage, isSupersededPage } from '../model/page-versions'
import {
  COMPARE_KINDS,
  type CompareKind,
  compareModelToSheet,
  findingSize,
  inBox,
  linkScale,
  MODEL_COMPARE_DEFAULTS,
  MODEL_ON_SHEET_COLOR,
  modelOverlayShapes,
  type SheetElement,
  type SheetFilledShape,
  shapeElements,
} from '../project/model-compare'
import { type Point, registerPlaceOf } from '../project/sheet-links'
import type { PdfReadTarget } from './document-reader-core'
import { drawingPageInput, drawingSource, pageOf, viewsOf } from './drawing-source'
import { targetDocumentIdOf, targetPageKey, targetSourceIndexOf } from './target-index'
import { base64Of } from './read-tools'
import { openDocumentId, setIdField, setIdFor, type SetToolDeps, setTool } from './set-tools'

export { MODEL_ON_SHEET_COLOR } from '../project/model-compare'

/** Differences listed at most. */
const MAX_DIFFERENCES = 300

/** The drawing element kind a finding's element kind compares as. */
const FINDING_KINDS: Partial<Record<ElementKind, CompareKind>> = {
  column: 'column',
  door: 'door',
  window: 'window',
  'wall-type': 'wall',
}

const ptBox = (box: PdfBox): PdfBox => ({
  minX: box.minX / MM_PER_POINT,
  minY: box.minY / MM_PER_POINT,
  maxX: box.maxX / MM_PER_POINT,
  maxY: box.maxY / MM_PER_POINT,
})
const toPt = (p: { x: number; y: number }): Point => ({
  x: p.x / MM_PER_POINT,
  y: p.y / MM_PER_POINT,
})

/** The sheet link a call names, among the links of `set`, or the refusal. */
function linkFor(
  set: ProjectDocument,
  host: AgentHostBase | null,
  request: AgentModelCompareRequest,
  pageId: string | null,
  /** The documents the named PDF's pages are drawn from (a Sheets tab's sheet files). */
  documents: ReadonlySet<string> | null,
): SetDesignSheetLink | string {
  const links = designSheetLinks(set.sheetLinks)
  if (!links.length)
    return `The project “${set.name}” has no sheet links. Register a sheet first (register_sheet).`
  if (request.linkId) {
    const link = links.find((entry) => entry.id === request.linkId)
    return link ?? `The project has no sheet link “${request.linkId}” (get_sheet_links).`
  }
  const designId =
    request.designId ?? (host?.kind === 'design' ? (openDocumentId(host) ?? undefined) : undefined)
  const found = links.filter(
    (link) =>
      (!documents || documents.has(link.pdf.documentId)) &&
      (!pageId || link.pdf.pageId === pageId) &&
      (!designId || link.design.documentId === designId) &&
      (!request.level || link.design.levelId === request.level),
  )
  if (found.length === 1) return found[0]
  if (!found.length)
    return `No sheet link of the project matches (get_sheet_links lists them; register_sheet makes one).`
  return `${found.length} sheet links match: ${found.map((link) => link.id).join(', ')}. Name one with linkId.`
}

/** The set's element findings drawn on `pageId` of `documentId`, as sheet elements. */
function findingElements(
  findings: readonly SetFinding[],
  documentId: string,
  pageId: string,
): SheetElement[] {
  const out: SheetElement[] = []
  for (const finding of findings) {
    if (finding.kind !== 'element') continue
    const kind = FINDING_KINDS[finding.elementKind]
    if (!kind) continue
    const size = findingSize(finding.properties)
    for (const occurrence of finding.occurrences)
      if (occurrence.documentId === documentId && occurrence.pageId === pageId)
        out.push({
          kind,
          at: { x: occurrence.at.x, y: occurrence.at.y },
          ...(finding.mark ? { mark: finding.mark } : {}),
          ...size,
          from: 'finding',
          findingId: finding.id,
        })
  }
  return out
}

/** The exclusion regions of `findings` on the page, points. */
function exclusionRegions(
  findings: readonly SetFinding[],
  documentId: string,
  pageId: string,
): PdfBox[] {
  return findings.flatMap((finding) =>
    finding.kind === 'exclusion' &&
    finding.scope.region &&
    finding.scope.documentId === documentId &&
    finding.scope.pageId === pageId
      ? [
          {
            minX: finding.scope.region.x,
            minY: finding.scope.region.y,
            maxX: finding.scope.region.x + finding.scope.region.width,
            maxY: finding.scope.region.y + finding.scope.region.height,
          },
        ]
      : [],
  )
}

/** Findings on shapes: a finding inside a shape of its kind takes its size, and the shape goes. */
function mergeShapes(findings: SheetElement[], shapes: SheetElement[]): SheetElement[] {
  const used = new Set<SheetElement>()
  const merged = findings.map((finding) => {
    const shape = shapes.find(
      (candidate) =>
        !used.has(candidate) &&
        candidate.kind === finding.kind &&
        candidate.outline &&
        pointInPolygon(finding.at, candidate.outline),
    )
    if (!shape) return finding
    used.add(shape)
    return {
      ...finding,
      at: shape.at,
      ...(shape.line ? { line: shape.line } : {}),
      ...(finding.widthMm === undefined
        ? {
            ...(shape.widthMm !== undefined ? { widthMm: shape.widthMm } : {}),
            ...(shape.depthMm !== undefined ? { depthMm: shape.depthMm } : {}),
          }
        : {}),
      outline: shape.outline,
    }
  })
  return [...merged, ...shapes.filter((shape) => !used.has(shape))]
}

/** What a compare reads before comparing: the set, its link, the page, the plan cut and the drawing. */
interface CompareInputs {
  setId: string
  set: ProjectDocument
  link: SetDesignSheetLink
  target: PdfReadTarget
  page: { id: string; number: number; label: string }
  cut: AgentDesignPlanCut
  /** The link's view on the sheet, points; null: the whole page. */
  area: PdfBox | null
  areaMm: PdfBox | null
  drawing: SheetElement[]
  notes: string[]
}

async function compareInputs(
  deps: SetToolDeps,
  host: AgentHostBase | null,
  request: AgentModelCompareRequest,
): Promise<CompareInputs | { refusal: string }> {
  const designs = agentDesignSource(host)
  if (!designs) return { refusal: NO_DESIGN_SOURCE }
  // The PDF and page named, when any (by default the PDF on screen when a PDF is open).
  let named: PdfReadTarget | null = null
  let namedPage: string | null = null
  if (request.documentId !== undefined || (host?.kind === 'pdf' && !request.linkId)) {
    const target = await deps.reader.target(host, request.documentId)
    if ('refusal' in target) return target
    named = target
    if (request.pageId !== undefined) {
      const page = await pageOf(drawingSource(target), request.pageId)
      if (typeof page === 'string') return { refusal: page }
      namedPage = page.id
    }
  }
  const setId = await setIdFor(
    deps,
    host,
    request.setId,
    [named?.documentId, request.designId].filter((id): id is string => !!id),
  )
  if (typeof setId !== 'string') return { refusal: setId.refusal }
  let set: ProjectDocument
  try {
    set = await deps.editor.read(setId)
  } catch (error) {
    return { refusal: error instanceof Error ? error.message : String(error) }
  }
  // Links name a page's real document: a Sheets tab's pages are its sheet files'.
  const realOf = (target: PdfReadTarget, pageId: string) => targetDocumentIdOf(target, pageId)
  const namedDocuments = named
    ? new Set(
        namedPage
          ? [realOf(named, namedPage)]
          : named.document.pages.map((page) => realOf(named!, page.id)),
      )
    : null
  const link = linkFor(set, host, request, namedPage, namedDocuments)
  if (typeof link === 'string') return { refusal: link }
  const inNamed =
    !!named &&
    (named.documentId === link.pdf.documentId ||
      (named.document.pages.some((page) => page.id === link.pdf.pageId) &&
        realOf(named, link.pdf.pageId) === link.pdf.documentId))
  const target = inNamed ? named! : await deps.reader.target(host, link.pdf.documentId)
  if ('refusal' in target) return target
  const notes: string[] = []
  const document = target.document
  if (!findPdfPage(document, link.pdf.pageId) || isSupersededPage(document, link.pdf.pageId))
    return {
      refusal:
        'The linked page was superseded by a slip sheet or removed; register the sheet again (register_sheet).',
    }
  if ((targetPageKey(target, link.pdf.pageId)?.fileKey ?? document.source.assetId) !== link.assetId)
    notes.push('The PDF file was replaced since the link was made; register the sheet again.')
  // Linked on a register revision a newer one has since replaced.
  const placed = registerPlaceOf(link.pdf, set.sheets)
  if (placed?.revised)
    notes.push(
      `A newer revision of sheet ${placed.sheet} is current (${placed.current.documentId}); register the sheet again.`,
    )
  const source = drawingSource(target)
  const page = await pageOf(source, link.pdf.pageId)
  if (typeof page === 'string') return { refusal: page }
  const cut = await designs.planCut?.(host, {
    documentId: link.design.documentId,
    level: link.design.levelId,
  })
  if (!cut) return { refusal: NO_DESIGN_SOURCE }
  if ('refusal' in cut) return cut
  let areaMm: PdfBox | null = null
  if (link.pdf.viewId) {
    const sourceIndex = targetSourceIndexOf(target, page.id)
    const views = sourceIndex === undefined ? [] : (await viewsOf(source, page)).views
    const view = views.find(
      (entry) =>
        viewEntryId(sourceIndex!, entry) === link.pdf.viewId || entry.id === link.pdf.viewId,
    )
    if (view) areaMm = view.boxMm
    else notes.push("The link's view was not read on the page now; the whole page is compared.")
  }
  const area = areaMm ? ptBox(areaMm) : null
  const findings = set.findings ?? []
  const fromFindings = findingElements(findings, link.pdf.documentId, page.id)
  let fromShapes: SheetElement[] = []
  if (request.shapes !== false) {
    const linework = await source.linework(page.id, true).catch(() => null)
    if (!linework || linework.tooDense)
      notes.push('The page is too dense to read its filled shapes; only findings are compared.')
    else {
      const geometry = pageGeometry({
        linework,
        ...(areaMm ? { box: areaMm } : {}),
        group: 'fill',
        limit: 20_000,
      })
      const shapes: SheetFilledShape[] = geometry.fills.flatMap((group) =>
        group.shapes.map((shape) => ({
          points: shape.points.map(toPt),
          box: ptBox(shape.box),
          rectangle: shape.rectangle
            ? {
                widthPt: shape.rectangle.widthMm / MM_PER_POINT,
                lengthPt: shape.rectangle.lengthMm / MM_PER_POINT,
              }
            : null,
        })),
      )
      fromShapes = shapeElements(shapes, linkScale(link.transform))
    }
  }
  const excluded = exclusionRegions(findings, link.pdf.documentId, page.id)
  const drawing = mergeShapes(fromFindings, fromShapes).filter(
    (element) => !excluded.some((box) => inBox(element.at, box)),
  )
  return {
    setId,
    set,
    link,
    target,
    page: { id: page.id, number: page.number, label: page.label },
    cut,
    area,
    areaMm,
    drawing,
    notes,
  }
}

/** The compare's result (`compare_model_to_sheet` without its picture), or the refusal. */
export async function modelSheetComparison(
  deps: SetToolDeps,
  host: AgentHostBase | null,
  request: AgentModelCompareRequest,
): Promise<{ comparison: Record<string, unknown>; inputs: CompareInputs } | { refusal: string }> {
  const kinds = (request.kinds ?? COMPARE_KINDS).filter((kind): kind is CompareKind =>
    (COMPARE_KINDS as readonly string[]).includes(kind),
  )
  const inputs = await compareInputs(deps, host, request)
  if ('refusal' in inputs) return inputs
  const { link, cut, area, drawing, page } = inputs
  const result = compareModelToSheet(link, cut, drawing, {
    kinds,
    area,
    ...(request.toleranceMm !== undefined ? { toleranceMm: request.toleranceMm } : {}),
    ...(request.searchMm !== undefined ? { searchMm: request.searchMm } : {}),
    ...(request.sizeToleranceMm !== undefined ? { sizeToleranceMm: request.sizeToleranceMm } : {}),
  })
  const notes = [...inputs.notes, ...result.notes]
  if (cut.skipped?.length)
    notes.push(`${cut.skipped.length} model records could not be read and were left out.`)
  return {
    inputs,
    comparison: {
      setId: inputs.setId,
      linkId: link.id,
      pdf: {
        documentId: link.pdf.documentId,
        pageId: page.id,
        label: page.label,
        number: page.number,
      },
      design: {
        documentId: cut.documentId,
        name: cut.name,
        levelId: cut.levelId,
        level: cut.levelName,
      },
      ...(area
        ? {
            area: {
              minX: Math.round(area.minX * 10) / 10,
              minY: Math.round(area.minY * 10) / 10,
              maxX: Math.round(area.maxX * 10) / 10,
              maxY: Math.round(area.maxY * 10) / 10,
            },
          }
        : {}),
      tolerances: {
        toleranceMm: request.toleranceMm ?? MODEL_COMPARE_DEFAULTS.toleranceMm,
        searchMm: request.searchMm ?? MODEL_COMPARE_DEFAULTS.searchMm,
        sizeToleranceMm: request.sizeToleranceMm ?? MODEL_COMPARE_DEFAULTS.sizeToleranceMm,
      },
      counts: Object.fromEntries(kinds.map((kind) => [kind, result.counts[kind]])),
      differences: capList(result.differences, MAX_DIFFERENCES).rows,
      ...(result.differences.length > MAX_DIFFERENCES
        ? { differencesTotal: result.differences.length }
        : {}),
      ...(notes.length ? { notes } : {}),
    },
  }
}

/** The plan cut's shapes on the page, page mm, for a picture or the page overlay. */
export function overlayPathsMm(
  link: Pick<SetDesignSheetLink, 'transform'>,
  cut: AgentDesignPlanCut,
) {
  return modelOverlayShapes(link, cut).flatMap((shape) =>
    shape.rings.map((ring) => ({
      points: ring.map((p) => ({ x: p.x * MM_PER_POINT, y: p.y * MM_PER_POINT })),
      closed: shape.closed,
    })),
  )
}

const compareTool = (deps: SetToolDeps) =>
  setTool({
    name: 'compare_model_to_sheet',
    title: 'Compare model to sheet',
    description: `Compares a design level with the PDF sheet it is linked to (a sheet link of the project, register_sheet): the level's plan cut (columns, walls, slabs, doors and windows) is brought onto the page through the link and matched, per kind, with the drawing's elements: the project's element findings on the page (column, door, window, wall-type; their marks and "size" property) and, unless shapes is false, the page's filled shapes of a column's or a wall's size. Lists model records with no drawing element there (missing-on-sheet), drawing elements with no model record (missing-in-model), pairs farther apart than toleranceMm (moved, with the offset), and pairs whose size or mark differ ("column C3 drawn 356 × 610, modeled 406 × 610"). A kind the sheet shows none of is noted, not listed as missing. Regions an exclusion finding leaves out are skipped. Positions: model in design mm, drawing in PDF points (and mapped to design mm). The link: linkId, or the PDF page (documentId, pageId; default the PDF on screen) and the design (designId, level; default the open design), among the project's links. "picture": true also returns the page (the link's view) with the model drawn over it in a review color. Works with a PDF or a design open.`,
    effect: 'read',
    input: z.strictObject({
      setId: setIdField,
      linkId: z
        .string()
        .min(1)
        .optional()
        .describe('A sheet link of the project (get_sheet_links).'),
      documentId: z
        .string()
        .min(1)
        .optional()
        .describe('The linked PDF; default the PDF on screen.'),
      pageId: drawingPageInput.optional(),
      designId: z
        .string()
        .min(1)
        .optional()
        .describe('The linked design; default the open design.'),
      level: z.string().min(1).optional().describe("The linked level's id."),
      kinds: z.array(z.enum(COMPARE_KINDS)).min(1).optional().describe('Default every kind.'),
      toleranceMm: z
        .number()
        .positive()
        .optional()
        .describe(`Default ${MODEL_COMPARE_DEFAULTS.toleranceMm}.`),
      searchMm: z
        .number()
        .positive()
        .optional()
        .describe(
          `Default ${MODEL_COMPARE_DEFAULTS.searchMm}: pairs farther apart are not the same element.`,
        ),
      sizeToleranceMm: z
        .number()
        .positive()
        .optional()
        .describe(`Default ${MODEL_COMPARE_DEFAULTS.sizeToleranceMm}.`),
      shapes: z
        .boolean()
        .default(true)
        .describe("Read columns and walls from the page's filled shapes too."),
      picture: z.boolean().default(false),
      width: z
        .number()
        .int()
        .min(64)
        .max(AGENT_LIMITS.maxRenderWidthPx)
        .default(AGENT_LIMITS.defaultRenderWidthPx)
        .describe("The picture's width in pixels."),
    }),
    async run(host, input) {
      const { picture, width, ...request } = input
      const compared = await modelSheetComparison(deps, host, request)
      if ('refusal' in compared) return agentRefusal(compared.refusal)
      if (!picture) return agentOk(compared.comparison)
      const { target, page, link, cut, areaMm } = compared.inputs
      const pad = 10
      try {
        const drawn = await target.renderPage(page.id, {
          width,
          ...(areaMm
            ? {
                regionMm: {
                  minX: areaMm.minX - pad,
                  minY: areaMm.minY - pad,
                  maxX: areaMm.maxX + pad,
                  maxY: areaMm.maxY + pad,
                },
              }
            : {}),
          overlay: { color: MODEL_ON_SHEET_COLOR, paths: overlayPathsMm(link, cut) },
        })
        return agentOk({
          ...compared.comparison,
          mimeType: 'image/png',
          data: base64Of(drawn.png),
          width: drawn.width,
          height: drawn.height,
        })
      } catch (error) {
        return agentOk({
          ...compared.comparison,
          pictureRefused: error instanceof Error ? error.message : String(error),
        })
      }
    },
  })

/** The model-on-the-sheet tools over `deps`. */
export function createModelCompareTools(deps: SetToolDeps): AnyAgentTool[] {
  return [compareTool(deps)] as AnyAgentTool[]
}
