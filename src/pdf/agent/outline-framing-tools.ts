/**
 * The slab edge and the framing of a plan for the agent (improvement log IL-83):
 *
 * - `read_slab_outline`: the slab edge as one closed loop that follows poché faces, slanted ones
 *   too (`../drawing/slab-outline.ts`), with a confidence per loop, the enclosures outside it left
 *   out and listed, and no diagonal across an opening. When the edge does not close (or the loop is
 *   weak), the same level's outline is offered from a similar sheet: one linked to this page
 *   (`link_sheets`: its transform registers the two), or a page named in `similar`, registered on
 *   the grid crossings both name.
 * - `read_framing`: each beam as an axis with its width, mark and depth (the beam schedule's) and
 *   the columns or walls at its ends or along it, on top of DI-12's beams from tags
 *   (`../drawing-index/beams.ts`, `../drawing/beam-edges.ts`); the tags it could not place are
 *   listed with why.
 *
 * - `take_off_slab_outline` (`./proposals.ts`): `read_slab_outline` keeps its loops (main, the
 *   other candidates, the similar sheet's) as a proposal of the PDF at its revision and answers its
 *   `proposalId`; this edit writes the chosen loops (default main) as Area markups of a condition
 *   of the open PDF, one undo step, without the outline transcribed again.
 *
 * The read tools are `documentKind: 'any'`; all are registered with the set tools
 * (`./read-entry.ts`). Positions in PDF points, sizes in real mm at the view's scale.
 */
import { z } from 'zod'
import { agentOk, agentRefusal } from '../../agent/core/define'
import { cappedList } from '../../agent/core/paging'
import type { AnyAgentTool } from '../../agent/core/types'
import type { Point2 } from '../../geometry/vec2'
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import { type SetSheetToSheetLink, sheetToSheetLinks } from '../../persistence/set-findings'
import { beamLinesOf, placeBeams } from '../drawing/beam-edges'
import { supportsOfBeam } from '../drawing/framing'
import {
  readSlabOutline,
  type SlabLeftOut,
  type SlabLoop,
  tableFrameMm,
} from '../drawing/slab-outline'
import type { PageLinework } from '../../integrations/pdf/linework'
import { beamTagsByPage, indexRatioAt } from '../drawing-index/beams'
import { drawingElements } from '../drawing-index/elements'
import { drawingIndexService } from '../drawing-index/service-lending'
import { scaleAt } from '../measure/scale'
import { fitSheetToSheet, mapBox, sheetToSheetMap } from '../project/sheet-links'
import { definePdfEditTool, mmToPt, pointToPt, round } from './define'
import { addConditionMutation } from '../commands/takeoff'
import { addMarkupsMutation } from '../commands/markups'
import { roomTargetOf } from '../drawing-index/room-takeoff'
import { conditionRefOrNew } from './condition-refs'
import { ringArea } from '../drawing/region-raster'
import { newPdfId, type PdfDocument } from '../model/document'
import { createMeasurementMarkup } from '../model/factory'
import type { PdfMarkup } from '../model/markup'
import { regionIssues } from '../model/region'
import {
  acceptIdsField,
  appliedOut,
  entryOut,
  keepProposal,
  markApplied,
  type Proposal,
  type ProposalEntry,
  proposalFields,
  proposalOut,
  selectEntries,
  takeProposal,
} from './proposals'
import type { PdfReadTarget } from './document-reader-core'
import { prepareArea } from './drawing-tools'
import {
  boxInput,
  type BoxInput,
  boxOut,
  resolveViewRef,
  scaleInput,
  type ViewRef,
  viewRef,
} from './area-input'
import { ELEMENT_INDEX_PASSES, needsIndexOf } from './index-needs'
import { reviewed } from './review'
import { scaleNote, scaleReport } from './scale-resolver'
import {
  type DrawingPageInfo,
  type DrawingSource,
  drawingPageInput,
  drawingSource,
  pageOf,
  sheetOf,
  tablesOf,
  viewsOf,
} from './drawing-source'
import { drawingsFor, needsIndexOut } from './element-tools'
import { targetDocumentIdOf } from './target-index'
import { indexOfPage } from '../drawing-index/view-index'
import { allSheetGridCrossings } from './sheet-source'
import { setIdField, setTool, type SetToolDeps } from './set-tools'

const MM_PER_PT = 25.4 / 72
/** The parts a slab reading left out that `read_slab_outline` lists at most (`leftOutTotal` past it). */
const MAX_LEFT_OUT = 100
const ptBox = (b: PdfBox) => boxOut(b, 1)
const boxArea = (b: PdfBox) => (b.maxX - b.minX) * (b.maxY - b.minY)
const holds = (b: PdfBox, p: Point2) =>
  p.x >= b.minX && p.x <= b.maxX && p.y >= b.minY && p.y <= b.maxY

/** Only this part of the page (C5: either box shape, PDF points). */
const region = boxInput

/**
 * The largest titled view of the page (inside the sheet border, outside the title block), else the
 * largest view (the whole drawing area on a sheet of one view), or undefined.
 */
export async function largestView(source: DrawingSource, page: DrawingPageInfo) {
  const { views } = await viewsOf(source, page)
  // RY13: a titled view is the drawing; the whole sheet only when no view has a title.
  const titled = views.filter((view) => view.source === 'title')
  const among = titled.length ? titled : views
  if (!among.length) return undefined
  return among.reduce((best, view) => (boxArea(view.boxMm) > boxArea(best.boxMm) ? view : best))
}

// ── read_slab_outline ────────────────────────────────────────────────────────────────────────

/** A loop as the tool gives it: points in PDF points, sizes at the scale. */
function loopOut(
  loop: SlabLoop,
  ratio: number | null,
  map?: (p: Point2) => Point2,
  ambiguous = false,
) {
  const points = map ? loop.outline.map(map) : loop.outline
  return {
    outline: points.map(pointToPt),
    corners: points.length,
    area: ratio ? Math.round(loop.areaMm2 * ratio * ratio) : null,
    areaM2: ratio ? round((loop.areaMm2 * ratio * ratio) / 1e6, 2) : null,
    areaPt2: round(loop.areaMm2 / MM_PER_PT ** 2, 1),
    ...(map ? {} : { box: ptBox(loop.box) }),
    // C3: the level, the score it maps from, and why it is less than high.
    ...reviewed(loop.level, loopReasons(loop, ambiguous)),
    score: loop.confidence,
    closed: loop.closed,
    support: loop.support,
    pocheShare: loop.pocheShare,
    extentShare: loop.extentShare,
    ...(loop.bridgedGapMm
      ? {
          bridgedGap: ratio ? Math.round(2 * loop.bridgedGapMm * ratio) : null,
          bridgedGapPt: round(mmToPt(2 * loop.bridgedGapMm), 1),
        }
      : {}),
    edges:
      loop.lineWidthMm === null
        ? 'poché'
        : `poché and lines of ${round(loop.lineWidthMm / MM_PER_PT, 2)} pt and heavier`,
  }
}

/** A left-out part as listed: its entry id and area, its outline only when asked (RY12, RY18). */
const leftOutOut = (part: SlabLeftOut, i: number, ratio: number | null, outline: boolean) => ({
  id: leftOutId(i),
  kind: part.kind,
  ...(outline ? { outline: part.outline.map(pointToPt) } : {}),
  area: ratio ? Math.round(part.areaMm2 * ratio * ratio) : null,
  areaPt2: round(part.areaMm2 / MM_PER_PT ** 2, 1),
})
/** The entry id of the `i`-th part left out (0-based). */
const leftOutId = (i: number) => `left-out-${i + 1}`
/** What `read_slab_outline { include }` can add to its answer. */
const SLAB_INCLUDE = ['leftOutOutlines'] as const

/** Where a similar sheet's outline comes from: its page and the map onto this page (page mm). */
interface SimilarSource {
  via: 'sheet-link' | 'grids'
  target: PdfReadTarget
  page: DrawingPageInfo
  /** Page mm of the other page → page mm of this one, and back. */
  toHere: (p: Point2) => Point2
  toThere: (p: Point2) => Point2
  linkId?: string
  level?: string
  residualPt?: number
}

const viaPoints =
  (map: (p: Point2) => Point2) =>
  (p: Point2): Point2 => {
    const q = map({ x: mmToPt(p.x), y: mmToPt(p.y) })
    return { x: q.x * MM_PER_PT, y: q.y * MM_PER_PT }
  }

/** The sheet links of the set touching this page, as sources of the other end. */
async function linkedSources(
  deps: SetToolDeps,
  links: readonly SetSheetToSheetLink[],
  documentId: string,
  pageId: string,
): Promise<SimilarSource[]> {
  const out: SimilarSource[] = []
  for (const link of links) {
    const here = link.pdf.documentId === documentId && link.pdf.pageId === pageId ? 'pdf' : null
    const there = link.to.documentId === documentId && link.to.pageId === pageId ? 'to' : null
    const side = here ?? there
    if (!side) continue
    const other = side === 'pdf' ? link.to : link.pdf
    const otherSide = side === 'pdf' ? 'to' : 'pdf'
    const toHere = sheetToSheetMap(link, otherSide)
    const toThere = sheetToSheetMap(link, side)
    if (!toHere || !toThere) continue
    const target = await deps.reader.target(null, other.documentId)
    if ('refusal' in target) continue
    const page = await pageOf(drawingSource(target), other.pageId)
    if (typeof page === 'string') continue
    out.push({
      via: 'sheet-link',
      target,
      page,
      toHere: viaPoints(toHere),
      toThere: viaPoints(toThere),
      linkId: link.id,
      ...(link.level ? { level: link.level } : {}),
      ...(link.residualPt !== undefined ? { residualPt: link.residualPt } : {}),
    })
    if (out.length >= 3) break
  }
  return out
}

const readSlabOutlineTool = (deps: SetToolDeps) =>
  setTool({
    name: 'read_slab_outline',
    title: 'Read slab outline',
    description:
      'The slab edge of a plan as one closed loop (IL-83), for an Area or a floor: it follows poché faces, slanted ones too (never their bounding box), is closed by the strongest edges that close (poché alone, then the heaviest solid lines; thin dimension lines, leaders and tag boxes do not take part; dashed and dash-dot lines, hatch and X diagonals never), takes the main interior with the walls around it and fills its holes (columns, cores, shafts), and leaves out enclosures outside it (a walled box beyond the perimeter, a wedge beyond a slanted wall): "leftOut" lists them with an id (left-out-1…), kind and area (their outlines with include: ["leftOutOutlines"]), so a part that does belong (a balcony) can be taken off by its id. An X\'d opening at the edge is a notch, never closed across by its diagonal. Gaps (a door in a wall) are bridged up to about 1.2 m, and then the loop is not "closed". Each loop has a confidence high, medium or low (from its score: support, the share of its length on drawn edges; pocheShare; its size against the drawing; high ≥ 0.8, medium ≥ 0.5) with reasons; "main" is the loop of highest confidence (the larger one on a tie), "candidates" the other loops the edges give; "ambiguous": true when main is under medium confidence (review it and the candidates before taking it off). When the edge does not close or the loop is weak, "fromSimilarSheet" offers the same level\'s outline from a sheet linked to this page (link_sheets; setId or the project holding the PDF) or from the page in "similar" (registered on the grid crossings both name), mapped onto this page. Without view or region the largest view of the page is read (the drawing area, without the sheet border and title block). Positions in PDF points; areas in real mm² (and m²) at the scale; "scale" says the scale used (the user\'s calibration first), its source, the others found and whether they agree. The answer\'s "proposalId" and "entries" name the loops (main, candidate-1…, similar; each with a confidence high, medium or low, reasons and alternatives; "needsReview" counts the low ones): take_off_slab_outline { proposalId } writes main as an Area ("accept" picks others, a left-out-n too) without the outline again, while its page is unchanged.',
    effect: 'read',
    input: z.strictObject({
      documentId: z.string().min(1).optional().describe('A PDF (default the one on screen).'),
      setId: setIdField,
      pageId: drawingPageInput.optional(),
      view: viewRef.optional(),
      region: region.optional(),
      scale: scaleInput.optional(),
      include: z
        .array(z.enum(SLAB_INCLUDE))
        .max(SLAB_INCLUDE.length)
        .optional()
        .describe(
          'More in the answer: "leftOutOutlines" gives each left-out part its outline (default: its id, kind and area only).',
        ),
      similar: z
        .strictObject({ page: drawingPageInput, view: viewRef.optional() })
        .optional()
        .describe(
          'A sheet of the same PDF showing the same level (an overall plan, the other half, a revision): its outline is offered when this one does not close.',
        ),
    }),
    async run(host, input) {
      const target = await deps.reader.target(host, input.documentId)
      if ('refusal' in target) return agentRefusal(target.refusal)
      const source = drawingSource(target)
      const page = await pageOf(source, input.pageId)
      if (typeof page === 'string') return agentRefusal(page)
      const view = input.view ?? (input.region ? undefined : (await largestView(source, page))?.id)
      const read = await readOutlineAt(source, page, {
        ...(view !== undefined ? { view } : {}),
        ...(input.region ? { region: input.region } : {}),
        ...(input.scale !== undefined ? { scale: input.scale } : {}),
      })
      if (typeof read === 'string') return agentRefusal(read)
      const { result, ratio, area, scale } = read
      const weak = !result.main || !result.closed || result.main.confidence < 0.5
      let similar: Record<string, unknown> | null = null
      let similarLoop: SlabLoop | null = null
      const tried: string[] = []
      if (weak) {
        const sources: SimilarSource[] = []
        if (input.similar) {
          const other = await pageOf(source, input.similar.page)
          if (typeof other === 'string') return agentRefusal(other)
          const otherView = await resolveViewRef(source, other, input.similar.view)
          if (typeof otherView === 'string') return agentRefusal(otherView)
          const viewHere = view !== undefined && typeof view !== 'object' ? String(view) : undefined
          const [there, here] = await Promise.all([
            allSheetGridCrossings(target as PdfReadTarget, other.id, otherView?.id ?? undefined),
            allSheetGridCrossings(target as PdfReadTarget, page.id, viewHere),
          ])
          if ('refusal' in there || 'refusal' in here)
            tried.push(
              `The grids of ${other.label} and this page could not be read to register them.`,
            )
          else {
            const fit = fitSheetToSheet(there.crossings, here.crossings)
            const back = fitSheetToSheet(here.crossings, there.crossings)
            if (!fit || !back)
              tried.push(
                `${other.label} and this page share fewer than two named grid crossings: they cannot be registered.`,
              )
            else
              sources.push({
                via: 'grids',
                target,
                page: other,
                toHere: viaPoints((p) => applyTransform(fit.transform, p)),
                toThere: viaPoints((p) => applyTransform(back.transform, p)),
                residualPt: round(fit.residualPt, 2),
              })
          }
        } else {
          const drawings = await drawingsFor(deps, host, {
            documentId: target.documentId,
            ...(input.setId ? { setId: input.setId } : {}),
          })
          const links = 'refusal' in drawings ? [] : sheetToSheetLinks(drawings.set?.sheetLinks)
          // Links name the page's real document (a Sheets tab's sheet file).
          sources.push(
            ...(await linkedSources(deps, links, targetDocumentIdOf(target, page.id), page.id)),
          )
          if (!sources.length)
            tried.push(
              'No sheet is linked to this page (link_sheets { propose: true } finds them), and no "similar" page was given.',
            )
        }
        let best: {
          source: SimilarSource
          loop: SlabLoop
          ratio: number | null
        } | null = null
        for (const candidate of sources) {
          const otherSource = candidate.target === target ? source : drawingSource(candidate.target)
          // The area here mapped there: the smallest view holding its centre, else the box grown.
          const here = area ?? {
            minX: 0,
            minY: 0,
            maxX: page.widthMm,
            maxY: page.heightMm,
          }
          const mapped = mapBox(here, candidate.toThere)
          const centre = {
            x: (mapped.minX + mapped.maxX) / 2,
            y: (mapped.minY + mapped.maxY) / 2,
          }
          const { views } = await viewsOf(otherSource, candidate.page)
          const holding = views
            .filter((v) => holds(v.boxMm, centre))
            .sort((a, b) => boxArea(a.boxMm) - boxArea(b.boxMm))[0]
          const grown = {
            minX: mapped.minX - 0.25 * (mapped.maxX - mapped.minX),
            minY: mapped.minY - 0.25 * (mapped.maxY - mapped.minY),
            maxX: mapped.maxX + 0.25 * (mapped.maxX - mapped.minX),
            maxY: mapped.maxY + 0.25 * (mapped.maxY - mapped.minY),
          }
          const there = await readOutlineAt(
            otherSource,
            candidate.page,
            holding
              ? { view: holding.id }
              : {
                  region: {
                    min: { x: mmToPt(grown.minX), y: mmToPt(grown.minY) },
                    max: { x: mmToPt(grown.maxX), y: mmToPt(grown.maxY) },
                  },
                },
          )
          if (typeof there === 'string') {
            tried.push(`${candidate.page.label}: ${there}`)
            continue
          }
          const loop = there.result.main
          if (!loop) {
            tried.push(`${candidate.page.label}: the slab edge does not close there either.`)
            continue
          }
          if (!best || loop.confidence > best.loop.confidence)
            best = { source: candidate, loop, ratio: there.ratio }
        }
        if (best) {
          const { source: from, loop } = best
          // The loop's area on this page: mapped through the registration.
          const mappedPoints = loop.outline.map(from.toHere)
          let sum = 0
          for (let i = 0; i < mappedPoints.length; i++) {
            const a = mappedPoints[i]
            const b = mappedPoints[(i + 1) % mappedPoints.length]
            sum += a.x * b.y - b.x * a.y
          }
          const hereArea = Math.abs(sum) / 2
          similarLoop = { ...loop, outline: mappedPoints, areaMm2: hereArea }
          // Without a scale here, that sheet's through the registration (here mm per there mm).
          const o = from.toHere({ x: 0, y: 0 })
          const e = from.toHere({ x: 1, y: 0 })
          const k = Math.hypot(e.x - o.x, e.y - o.y)
          const hereRatio = ratio ?? (best.ratio && k > 1e-9 ? best.ratio / k : null)
          similar = {
            via: from.via,
            documentId: from.target.documentId,
            pageId: from.page.id,
            sheet: from.page.label,
            ...(from.linkId ? { linkId: from.linkId } : {}),
            ...(from.level ? { levelName: from.level } : {}),
            ...(from.residualPt !== undefined ? { residualPt: from.residualPt } : {}),
            ...loopOut({ ...loop, areaMm2: hereArea }, hereRatio, from.toHere),
            ...(ratio === null && hereRatio !== null
              ? {
                  scaleNote: `This page has no scale: ${round(hereRatio, 1)} from that sheet's through the registration.`,
                }
              : {}),
            note: 'The outline read on that sheet, mapped onto this page: check it against this drawing before taking it off.',
          }
        }
      }
      // W6: the loops as one proposal; main is the one taken off by default.
      const entries = slabEntries(result, similar ? similarLoop : null)
      const proposal = entries.length
        ? keepProposal<SlabProposalSettings, SlabEntryData>({
            kind: 'slab-outline',
            documentId: target.documentId,
            revisionId: target.document.revisionId,
            key: JSON.stringify([
              page.id,
              view ?? null,
              input.region ?? null,
              input.scale ?? null,
              input.similar ?? null,
            ]),
            settings: { pageId: page.id, sheet: page.label },
            entries,
            // Carried forward over edits off its page (and the similar page it read).
            scope: {
              document: target.document,
              pageIds: [
                page.id,
                ...(similar?.documentId === target.documentId ? [similar.pageId as string] : []),
              ],
            },
          })
        : null
      return agentOk<Record<string, unknown>>({
        documentId: target.documentId,
        ...(proposal
          ? {
              ...proposalOut(proposal as Proposal, 'take_off_slab_outline'),
              // The left-out parts' entries are named by their ids in "leftOut" (RY18: not twice).
              entries: proposal.entries
                .filter((entry) => !entry.id.startsWith('left-out-'))
                .map(entryOut),
            }
          : {}),
        pageId: page.id,
        sheet: page.label,
        ...(view !== undefined ? { view } : {}),
        scale: scaleReport(scale),
        ...(area ? { area: ptBox(area) } : {}),
        ...(result.extent ? { extent: ptBox(result.extent) } : {}),
        closed: result.closed,
        ...(result.ambiguous ? { ambiguous: true } : {}),
        main: result.main ? loopOut(result.main, ratio, undefined, !!result.ambiguous) : null,
        ...(result.candidates.length > 1
          ? {
              candidates: result.candidates.slice(1).map((loop) => loopOut(loop, ratio)),
            }
          : {}),
        // C2: the left-out parts were cut at 20 silently.
        ...cappedList('leftOut', result.leftOut, MAX_LEFT_OUT, (part, i) =>
          leftOutOut(part, i, ratio, !!input.include?.includes('leftOutOutlines')),
        ),
        ...(similar ? { fromSimilarSheet: similar } : {}),
        ...(result.notes.length || tried.length || scaleNote(scale)
          ? {
              notes: [
                ...result.notes,
                ...tried,
                ...[scaleNote(scale)].filter((n): n is string => !!n),
              ],
            }
          : {}),
      })
    },
  })

/** What `read_slab_outline` keeps with its proposal. */
interface SlabProposalSettings {
  pageId: string
  sheet: string
}
/** A loop entry's outline on the page read, page mm. */
interface SlabEntryData {
  outline: Point2[]
}

/** Why a loop is less than certain (C3). */
function loopReasons(loop: SlabLoop, ambiguous: boolean): string[] {
  const reasons: string[] = []
  if (!loop.closed) reasons.push('not-closed')
  if (loop.bridgedGapMm) reasons.push('bridged-gap')
  if (ambiguous) reasons.push('ambiguous')
  return reasons
}

/**
 * The loops of a read as proposal entries: `main` (selected), `candidate-<n>` (the other loops the
 * edges give), `similar` (the similar sheet's, mapped here; selected when there is no main) and
 * `left-out-<n>` (RY12: each part the main loop left out, as listed in `leftOut`; never selected,
 * confidence medium so they do not count as needing review, no alternatives listed).
 */
function slabEntries(
  result: ReturnType<typeof readSlabOutline>,
  similar: SlabLoop | null,
): ProposalEntry<SlabEntryData>[] {
  const ids = [
    ...(result.main ? ['main'] : []),
    ...result.candidates.slice(1).map((_, i) => `candidate-${i + 1}`),
    ...(similar ? ['similar'] : []),
  ]
  const entry = (
    id: string,
    loop: SlabLoop,
    reasons: string[],
    selected: boolean,
  ): ProposalEntry<SlabEntryData> => ({
    id,
    confidence: loop.level,
    reasons,
    alternatives: ids.filter((other) => other !== id),
    ...(selected ? {} : { selected: false }),
    data: { outline: loop.outline },
  })
  return [
    ...(result.main
      ? [entry('main', result.main, loopReasons(result.main, !!result.ambiguous), true)]
      : []),
    ...result.candidates
      .slice(1)
      .map((loop, i) => entry(`candidate-${i + 1}`, loop, loopReasons(loop, false), false)),
    ...(similar
      ? [
          entry(
            'similar',
            similar,
            ['from-similar-sheet', ...loopReasons(similar, false)],
            !result.main,
          ),
        ]
      : []),
    ...result.leftOut.map(
      (part, i): ProposalEntry<SlabEntryData> => ({
        id: leftOutId(i),
        confidence: 'medium',
        reasons: ['left-out', part.kind],
        alternatives: [],
        selected: false,
        data: { outline: part.outline },
      }),
    ),
  ]
}

/** The name of the condition `take_off_slab_outline` makes when none is named. */
const SLAB_CONDITION = 'Slab outline'

const GRID = 0.01
const snapped = (p: Point2) => ({
  x: Math.round(p.x / GRID) * GRID,
  y: Math.round(p.y / GRID) * GRID,
})
/** A loop counterclockwise, snapped, as one Area's loops; or null when it is no valid region. */
function areaLoops(outline: readonly Point2[]) {
  const ring = outline.map(snapped)
  if (ringArea(ring) < 0) ring.reverse()
  return ring.length >= 3 && !regionIssues([ring]).length ? [ring] : null
}
/** Whether two rings are the same within 0.05 mm, as written (one start, one direction). */
const sameRing = (a: readonly Point2[], b: readonly Point2[]) =>
  a.length === b.length && a.every((p, i) => Math.hypot(p.x - b[i].x, p.y - b[i].y) <= 0.05)

const takeOffSlabOutline = () =>
  definePdfEditTool({
    name: 'take_off_slab_outline',
    title: 'Take off slab outline',
    description: `Writes loops read_slab_outline proposed as Area markups of the open PDF, one undo step, without the outline transcribed again: "proposalId" (read_slab_outline's answer) and "accept" (entry ids: main, candidate-1…, similar, or left-out-1… as read_slab_outline's "leftOut" names them; default main, else similar), "exclude" to leave one out. "condition": an Area condition's id or name, else a new one of that name (default "${SLAB_CONDITION}"). An entry written before (by a take-off of the same proposal, or the same outline on that condition already) is listed under "alreadyApplied" and not added again; low-confidence loops applied are listed under "lowConfidence". The proposal holds while its page is unchanged (markups, scale, drawing): after an edit there, read the outline again. "dryRun" reports without changing anything.`,
    input: z.strictObject({
      proposalId: proposalFields.proposalId.unwrap(),
      accept: acceptIdsField,
      exclude: proposalFields.exclude,
      condition: z
        .union([z.string().min(1), z.literal(true)])
        .optional()
        .describe(`An Area condition's id or name, or true (default "${SLAB_CONDITION}")`),
    }),
    plan(host, input) {
      const document = host.document()
      const proposal = takeProposal<SlabProposalSettings, SlabEntryData>(
        input.proposalId,
        'slab-outline',
        document,
      )
      if (typeof proposal === 'string') return proposal
      const { pageId } = proposal.settings
      if (!document.pages.some((page) => page.id === pageId))
        return `The page of ${proposal.proposalId} is not in the open PDF any more: run read_slab_outline again.`
      const asked =
        input.condition === undefined || input.condition === true ? SLAB_CONDITION : input.condition
      // C1: an existing Area condition by id, prefix, name or path; else a new one's name.
      const named = conditionRefOrNew(document, asked, { kind: 'measure-area' })
      if ('refusal' in named) return named.refusal
      const target = roomTargetOf(document, 'footprint', named.value)
      if (typeof target === 'string') return target
      const conditionId = 'conditionId' in target ? target.conditionId : newPdfId()
      /** The same outline on that condition and page already: its markup id. */
      const existing = (outline: readonly Point2[]) => {
        const loops = areaLoops(outline)
        if (!loops || !('conditionId' in target)) return null
        return (
          document.records.markups.find(
            (markup) =>
              markup.kind === 'measure-area' &&
              markup.pageId === pageId &&
              (markup as { typeId?: string }).typeId === conditionId &&
              sameRing(
                (markup as { geometry?: { loops?: Point2[][] } }).geometry?.loops?.[0] ?? [],
                loops[0],
              ),
          )?.id ?? null
        )
      }
      const chosen = selectEntries(
        proposal,
        { accept: input.accept, exclude: input.exclude },
        (entry) => proposal.applied.has(entry.id) || !!existing(entry.data!.outline),
      )
      if (typeof chosen === 'string') return chosen
      const notes: string[] = []
      const drafts: { entry: string; id: string; loops: Point2[][] }[] = []
      for (const entry of chosen.apply) {
        const loops = areaLoops(entry.data!.outline)
        if (!loops) notes.push(`${entry.id} is no valid outline (it crosses itself): left out.`)
        else drafts.push({ entry: entry.id, id: newPdfId(), loops })
      }
      if (drafts.length && !document.records.calibrations.some((c) => c.pageId === pageId))
        notes.push(
          `The page ${proposal.settings.sheet} has no scale of its own: the Area measures at the document's (set_page_scales sets one; a PDF tool: on a project it needs the Sheets tab of the project).`,
        )
      const report = () => ({
        pageId,
        ...appliedOut(proposal as Proposal, {
          ...chosen,
          apply: chosen.apply.filter((entry) => drafts.some((draft) => draft.entry === entry.id)),
        }),
        condition: {
          id: conditionId,
          name:
            'newName' in target
              ? target.newName
              : document.records.measurementTypes.find((type) => type.id === conditionId)?.name,
          created: 'newName' in target && drafts.length > 0,
        },
        // C7: the envelope's created are ids per kind; these are the outline's markups.
        createdMarkups: drafts.map((draft) => ({
          entry: draft.entry,
          markupId: draft.id,
        })),
        ...(notes.length ? { notes } : {}),
      })
      const now = new Date().toISOString()
      return {
        label: `Take off slab outline (${drafts.length})`,
        mutate: (candidate: PdfDocument, base: PdfDocument) => {
          if (!drafts.length) return
          if ('newName' in target)
            addConditionMutation(
              { kind: 'measure-area', name: target.newName, folderId: null },
              { newId: () => conditionId, onAdded: () => {} },
            )(candidate, base)
          addMarkupsMutation(
            drafts.map(
              (draft) =>
                createMeasurementMarkup(
                  candidate,
                  {
                    kind: 'measure-area',
                    pageId,
                    geometry: { loops: draft.loops } as never,
                    author: host.author(),
                    at: now,
                    typeId: conditionId,
                  },
                  () => draft.id,
                ) as PdfMarkup,
            ),
            { now },
          )(candidate, base)
        },
        result: (written: PdfDocument, context?: { dryRun?: boolean }) => {
          if (!context?.dryRun)
            markApplied(
              proposal as Proposal,
              [...drafts.map((draft) => draft.entry), ...chosen.alreadyApplied],
              written,
            )
          return report()
        },
      }
    },
  })

/** A similarity (a, b, c, d, e, f) applied to a point. */
const applyTransform = (t: readonly number[], p: Point2): Point2 => ({
  x: t[0] * p.x + t[2] * p.y + t[4],
  y: t[1] * p.x + t[3] * p.y + t[5],
})

/**
 * The boxes a slab reading leaves out (RY13): the page's tables (schedules, notes) and its title
 * block, page mm. A box holding most of the area read is kept in (a table found over the plan
 * itself must not empty it). Nothing read fails the outline: without them it reads as before.
 */
async function excludedBoxes(
  source: DrawingSource,
  page: DrawingPageInfo,
  linework: PageLinework,
  area: PdfBox | null,
): Promise<PdfBox[]> {
  const [sheet, tables] = await Promise.all([
    sheetOf(source, page).catch(() => null),
    tablesOf(source, page).catch(() => null),
  ])
  const boxes = [
    // A table's box is its text's: grown to its rules.
    ...(tables?.tables.map((table) => tableFrameMm(linework, table.boxMm)) ?? []),
    ...(sheet?.titleBlockMm ? [sheet.titleBlockMm] : []),
  ]
  const whole = area ?? { minX: 0, minY: 0, maxX: page.widthMm, maxY: page.heightMm }
  const overlap = (b: PdfBox) =>
    Math.max(0, Math.min(b.maxX, whole.maxX) - Math.max(b.minX, whole.minX)) *
    Math.max(0, Math.min(b.maxY, whole.maxY) - Math.max(b.minY, whole.minY))
  return boxes.filter((b) => overlap(b) > 0 && overlap(b) < 0.5 * boxArea(whole))
}

/** The slab outline of an area of a page, with the scale and the area read (page mm). */
async function readOutlineAt(
  source: DrawingSource,
  page: DrawingPageInfo,
  input: {
    view?: ViewRef
    region?: BoxInput
    scale?: number | string
  },
) {
  const prepared = await prepareArea(source, { ...input, pageId: page.id }, 'paths')
  if (typeof prepared === 'string') return prepared
  const linework = prepared.page.linework
  if (!linework || linework.tooDense) return 'The page is too dense to read its drawing.'
  const ratio = prepared.scale?.ratio ?? null
  const excludeMm = await excludedBoxes(source, page, linework, prepared.area ?? null)
  const result = readSlabOutline({
    linework,
    runs: prepared.page.text.runs,
    ...(prepared.area ? { box: prepared.area } : {}),
    ratio,
    ...(excludeMm.length ? { excludeMm } : {}),
  })
  return { result, ratio, area: prepared.area, scale: prepared.scale }
}

// ── read_framing ─────────────────────────────────────────────────────────────────────────────

/** Column tags nearer than this to a column's centre name it, paper mm. */
const COLUMN_MARK_MM = 12

const readFramingTool = (deps: SetToolDeps) =>
  setTool({
    name: 'read_framing',
    title: 'Read framing',
    description:
      'The framing of a plan (IL-70): each beam as an axis (from, to in PDF points) with its mark, width (the beam schedule\'s, else as drawn), depth (the beam schedule\'s when known; "depthVaries" the schedule\'s text when it is a word such as VARIES), length, angle and whether it is drawn dashed (under the slab), and the columns or walls (filled shapes, small closed rectangles) at its start, its end or along it, with their size and the column mark tagged beside them when the drawing index has one. Beams come from their tags as takeoff_beams places them (DI-12): the pair of parallel lines at the schedule width nearest each tag, dashed or solid, at any angle, split at the columns crossing it; tags of one mark on one run are one beam. "unplaced" lists the tags it could not place and why (no-edges, in-column, too-short); "overlaps" two marks on one run. Needs the PDF indexed with a beam schedule: a page not indexed answers needsIndex (nothing is started; analyze_document, then read again). "view" keeps the beams whose tags lie in it; "marks" filters. Reads only: takeoff_beams makes markups (a PDF tool: on a project it needs the Sheets tab of the project).',
    effect: 'read',
    input: z.strictObject({
      documentId: z.string().min(1).optional().describe('A PDF (default the one on screen).'),
      setId: setIdField,
      pageId: drawingPageInput.optional(),
      view: viewRef.optional(),
      marks: z.array(z.string().min(1).max(50)).min(1).max(500).optional(),
    }),
    async run(host, input) {
      const target = await deps.reader.target(host, input.documentId)
      if ('refusal' in target) return agentRefusal(target.refusal)
      const source = drawingSource(target)
      const page = await pageOf(source, input.pageId)
      if (typeof page === 'string') return agentRefusal(page)
      const drawings = await drawingsFor(deps, host, {
        documentId: target.documentId,
        ...(input.setId ? { setId: input.setId } : {}),
      })
      if ('refusal' in drawings) return agentRefusal(drawings.refusal)
      // The page's index in its real document (a Sheets tab's sheet file).
      const documentId = targetDocumentIdOf(target, page.id)
      const index = indexOfPage(drawings.indexes, target.store, target.documentId, page.id)
      // C4: no index yet answers needsIndex for the page (the passes the beam tags need), and
      // starts nothing.
      if (!index || index.state === 'none') {
        const needsIndex = needsIndexOf(drawingIndexService(), [
          { documentId, pageIds: [page.id], passes: ELEMENT_INDEX_PASSES },
        ])
        return agentOk<Record<string, unknown>>({
          documentId: target.documentId,
          pageId: page.id,
          sheet: page.label,
          tags: 0,
          beams: [],
          unplaced: [],
          ...(needsIndex ? { needsIndex } : {}),
          notes: [
            `${page.label} is not indexed, so no beam tags are known: ${needsIndex?.next ?? 'analyze_document, then read again.'}`,
          ],
        })
      }
      let viewBox: PdfBox | null = null
      if (input.view !== undefined) {
        const found = await resolveViewRef(source, page, input.view)
        if (typeof found === 'string') return agentRefusal(found)
        viewBox = found?.boxMm ?? null
      }
      const elements = drawingElements(drawings.indexes, drawings.findings)
      const document = target.document
      const tags = (
        beamTagsByPage(elements, index, {
          pageIds: [page.id],
          ...(input.marks ? { marks: input.marks } : {}),
          // C5: the user's calibration before the view's scale the index read.
          calibrationRatio: (pageId, p) => scaleAt(document, pageId, p)?.ratio ?? null,
        }).get(page.id) ?? []
      ).filter(
        (tag) =>
          !viewBox ||
          holds(viewBox, {
            x: (tag.boxMm.minX + tag.boxMm.maxX) / 2,
            y: (tag.boxMm.minY + tag.boxMm.maxY) / 2,
          }),
      )
      if (!tags.length)
        return agentRefusal(
          `No beam tags were found on ${page.label}${viewBox ? ' in that view' : ''}${input.marks ? ' of those marks' : ''}: the index needs a beam schedule and its tags on plan views (query_elements { kind: "beam" }).`,
        )
      let linework: Awaited<ReturnType<typeof source.linework>>
      try {
        linework = await source.linework(page.id, true)
      } catch (error) {
        return agentRefusal(
          `The drawing could not be read: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
      const { lines, obstacles } = beamLinesOf(linework)
      const placed = placeBeams(tags, lines, obstacles)
      // Column marks on this page: the column elements' tags.
      const columnTags = elements
        .filter((element) => element.elementKind === 'column')
        .flatMap((element) =>
          element.occurrences
            .filter((o) => o.documentId === documentId && o.pageId === page.id)
            .map((o) => ({ mark: element.mark, at: o.atMm })),
        )
      const markNear = (p: Point2) => {
        let best: { mark: string; d: number } | null = null
        for (const tag of columnTags) {
          const d = Math.hypot(tag.at.x - p.x, tag.at.y - p.y)
          if (d <= COLUMN_MARK_MM && (!best || d < best.d)) best = { mark: tag.mark, d }
        }
        return best?.mark ?? null
      }
      const tagAt = new Map(tags.map((tag) => [tag.id, tag]))
      const beams = placed.beams.map((beam) => {
        const ratio =
          scaleAt(document, page.id, beam.from)?.ratio ??
          indexRatioAt(index, page.id, beam.from) ??
          tagAt.get(beam.tagIds[0])?.ratio ??
          null
        const len = (paperMm: number) => (ratio ? Math.round(paperMm * ratio) : null)
        const supports = supportsOfBeam(beam, obstacles, ratio).map((support) => ({
          at: support.at,
          kind: support.kind,
          centre: pointToPt(support.centre),
          size: ratio
            ? `${Math.round(support.acrossMm * ratio)} x ${Math.round(support.alongMm * ratio)} mm`
            : `${round(mmToPt(support.acrossMm), 1)} x ${round(mmToPt(support.alongMm), 1)} pt`,
          ...(support.kind === 'column' && markNear(support.centre)
            ? { mark: markNear(support.centre) }
            : {}),
        }))
        const endOf = (at: 'start' | 'end') =>
          supports.find((s) => s.at === at)?.kind ?? (beam.cut[at] ? 'column' : 'free')
        return {
          mark: beam.mark,
          tags: beam.tagIds.length,
          from: pointToPt(beam.from),
          to: pointToPt(beam.to),
          angleDeg: round(beam.angleDeg, 1),
          length: beam.lengthMm === null ? null : Math.round(beam.lengthMm),
          width: beam.widthMm === null ? null : Math.round(beam.widthMm),
          widthFrom: beam.widthFrom,
          widthPt: round(mmToPt(beam.widthPaperMm), 2),
          drawnWidth: len(beam.widthPaperMm),
          depth: beam.depthMm === null ? null : Math.round(beam.depthMm),
          ...(beam.depthMm !== null ? { depthFrom: 'schedule' } : {}),
          ...(beam.depthVaries ? { depthVaries: beam.depthVaries } : {}),
          dashed: beam.dashed,
          ends: { start: endOf('start'), end: endOf('end') },
          supports,
        }
      })
      return agentOk<Record<string, unknown>>({
        documentId: target.documentId,
        pageId: page.id,
        sheet: index.sheets?.find((sheet) => sheet.pageId === page.id)?.sheetNumber ?? page.label,
        tags: tags.length,
        beams,
        unplaced: placed.unplaced.map((item) => {
          const tag = tagAt.get(item.tagId)
          return {
            mark: item.mark,
            tagId: item.tagId,
            reason: item.reason,
            ...(tag
              ? {
                  at: pointToPt({
                    x: (tag.boxMm.minX + tag.boxMm.maxX) / 2,
                    y: (tag.boxMm.minY + tag.boxMm.maxY) / 2,
                  }),
                }
              : {}),
            ...(item.widthPaperMm !== null ? { widthPt: round(mmToPt(item.widthPaperMm), 2) } : {}),
          }
        }),
        ...(placed.sameRun.length ? { sameRun: placed.sameRun } : {}),
        ...(placed.overlaps.length ? { overlaps: placed.overlaps } : {}),
        ...(drawings.notIndexed.length ? { notIndexed: drawings.notIndexed } : {}),
        ...needsIndexOut(drawings),
      })
    },
  })

/**
 * `read_slab_outline` and `read_framing` over the set tools' `deps`, and `take_off_slab_outline`,
 * which writes the outline's proposal (W6).
 */
export function createOutlineFramingTools(deps: SetToolDeps): AnyAgentTool[] {
  return [readSlabOutlineTool(deps), readFramingTool(deps), takeOffSlabOutline()] as AnyAgentTool[]
}
