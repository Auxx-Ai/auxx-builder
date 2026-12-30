/**
 * Beams from tags over the drawing index: the tags of beam schedules (the elements of
 * `./elements.ts` of kind `beam`, and grade beams) per page, each with its schedule width and depth
 * and the scale of the view it is in, placed on the page's linework by `../drawing/beam-edges.ts`.
 * Shared by Take off from schedules… (`./linear-takeoff-recipe.ts`) and `takeoff_beams`. Pure but
 * for the linework, which the caller reads.
 */
import type { PageLinework } from '../../integrations/pdf/linework'
import type { SetFinding } from '../../persistence/set-findings'
import type { UnitFamily } from '../../units/length'
import type { PdfDocument } from '../model/document'
import { scaleAt } from '../measure/scale'
import {
  type BeamPlacements,
  type BeamTag,
  beamLinesOf,
  type PlacedBeam,
  placeBeams,
} from '../drawing/beam-edges'
import { scaleOfText } from '../drawing/title-block'
import { foldMark } from '../drawing/schedule'
import { type DrawingElement, drawingElements } from './elements'
import type { DocumentIndex } from './index-view'

/** Whether an element is a beam whose tags place beams: a beam or a grade beam. */
export const isBeamElement = (element: DrawingElement): boolean =>
  element.elementKind === 'beam' ||
  (element.elementKind === 'other' && element.otherKind === 'grade beam')

/** Half the side of the box given to an occurrence saved without one, page mm. */
const POINT_TAG_MM = 1.5

/** The scale (real mm per paper mm) at `p` on page `pageId`: its smallest view's, else the sheet's. */
export function indexRatioAt(
  index: DocumentIndex,
  pageId: string,
  p: { x: number; y: number },
): number | null {
  const sheet = index.sheets?.find((item) => item.pageId === pageId)
  if (!sheet) return null
  let best: { area: number; ratio: number } | null = null
  for (const view of sheet.views ?? []) {
    const ratio = scaleOfText(view.scale ?? '')?.ratio
    const b = view.boxMm
    if (!ratio || p.x < b.minX || p.x > b.maxX || p.y < b.minY || p.y > b.maxY) continue
    const area = (b.maxX - b.minX) * (b.maxY - b.minY)
    if (!best || area < best.area) best = { area, ratio }
  }
  return best?.ratio ?? scaleOfText(sheet.scale ?? '')?.ratio ?? null
}

/** Whether `p` lies in a plan (or reflected ceiling plan) view of page `pageId`. */
export function inPlanView(index: DocumentIndex, pageId: string, p: { x: number; y: number }) {
  const views = index.sheets?.find((item) => item.pageId === pageId)?.views
  // Views not read: nothing is known, the tag counts.
  if (!views) return true
  return views.some(
    (view) =>
      (view.kind === 'plan' || view.kind === 'rcp') &&
      p.x >= view.boxMm.minX &&
      p.x <= view.boxMm.maxX &&
      p.y >= view.boxMm.minY &&
      p.y <= view.boxMm.maxY,
  )
}

/**
 * The beam tags of `index`'s pages from `elements`, by page id: every occurrence of a beam element
 * on the document inside a plan view (a beam number in a schedule, a note or a section is no beam
 * to take off), with the schedule row's width and depth and the scale where it stands: the user's
 * calibration there first (`calibrationRatio`: the one order of the scale resolver), else the
 * view's scale the index read, else `fallbackRatio`. `pageIds` and `marks` filter.
 */
export function beamTagsByPage(
  elements: readonly DrawingElement[],
  index: DocumentIndex,
  options: {
    pageIds?: readonly string[]
    marks?: readonly string[]
    /** The calibration at a point (C5: before the index's view scale). */
    calibrationRatio?: (pageId: string, p: { x: number; y: number }) => number | null
    fallbackRatio?: (pageId: string, p: { x: number; y: number }) => number | null
  } = {},
): Map<string, BeamTag[]> {
  const pages = options.pageIds ? new Set(options.pageIds) : null
  const marks = options.marks ? new Set(options.marks.map(foldMark)) : null
  const out = new Map<string, BeamTag[]>()
  for (const element of elements) {
    if (!isBeamElement(element)) continue
    if (marks && !marks.has(foldMark(element.mark))) continue
    const row = element.schedule?.row ?? null
    // A depth written as a word ("48\" x VARIES"): the beam's depth is needed, per beam.
    const depthVaries =
      row && row.depthMm == null ? (row.varies?.depth ?? row.varies?.height) : undefined
    // A bare number (a coupling beam reinforcement row "12", a crosstie row) is a keynote or a
    // detail number on the plans far more often than a beam tag.
    if (/^\d+$/.test(element.mark.trim())) continue
    const seen = new Set<string>()
    for (const occurrence of element.occurrences) {
      if (occurrence.documentId !== index.documentId) continue
      if (pages && !pages.has(occurrence.pageId)) continue
      const id =
        occurrence.tagId ?? `${occurrence.pageId}@${occurrence.atMm.x},${occurrence.atMm.y}`
      if (seen.has(id)) continue
      seen.add(id)
      const boxMm = occurrence.boxMm ?? {
        minX: occurrence.atMm.x - POINT_TAG_MM,
        minY: occurrence.atMm.y - POINT_TAG_MM,
        maxX: occurrence.atMm.x + POINT_TAG_MM,
        maxY: occurrence.atMm.y + POINT_TAG_MM,
      }
      const centre = { x: (boxMm.minX + boxMm.maxX) / 2, y: (boxMm.minY + boxMm.maxY) / 2 }
      if (!inPlanView(index, occurrence.pageId, centre)) continue
      const tag: BeamTag = {
        id,
        mark: element.mark,
        boxMm,
        ...(occurrence.angleDeg ? { angleDeg: occurrence.angleDeg } : {}),
        widthMm: row?.widthMm ?? null,
        depthMm: row?.depthMm ?? null,
        ...(depthVaries ? { depthVaries } : {}),
        ratio:
          options.calibrationRatio?.(occurrence.pageId, centre) ??
          indexRatioAt(index, occurrence.pageId, centre) ??
          options.fallbackRatio?.(occurrence.pageId, centre) ??
          null,
      }
      const list = out.get(occurrence.pageId)
      if (list) list.push(tag)
      else out.set(occurrence.pageId, [tag])
    }
  }
  return out
}

/** The beams of one page's tags on its linework (read with paths: dashes and fills). */
export function readPageBeams(linework: PageLinework, tags: readonly BeamTag[]): BeamPlacements {
  if (!tags.length) return { beams: [], unplaced: [], sameRun: [], overlaps: [] }
  // The whole page: an edge runs on to the column that ends it, wherever that is.
  const { lines, obstacles } = beamLinesOf(linework)
  return placeBeams(tags, lines, obstacles)
}

/** The unit family of the scale at `p` (the view's, else the sheet's), or null. */
export function indexFamilyAt(
  index: DocumentIndex,
  pageId: string,
  p: { x: number; y: number },
): UnitFamily | null {
  const sheet = index.sheets?.find((item) => item.pageId === pageId)
  for (const view of sheet?.views ?? []) {
    const b = view.boxMm
    if (p.x < b.minX || p.x > b.maxX || p.y < b.minY || p.y > b.maxY) continue
    const family = scaleOfText(view.scale ?? '')?.family
    if (family) return family
  }
  return scaleOfText(sheet?.scale ?? '')?.family ?? null
}

/** The beams of one page to take off, and what placing them read. */
export interface BeamPage {
  pageId: string
  beams: readonly PlacedBeam[]
  /** Real mm per paper mm where the beams are (for a page without a scale), or null. */
  ratio: number | null
  /** The unit family of the drawing's scale (imperial for 1/8" = 1'-0"). */
  family: UnitFamily | null
  /** The page's beam tags and the full placement (unplaced tags, same runs, overlaps). */
  tags: readonly BeamTag[]
  placed: BeamPlacements
}

/** A page's beam tags and the index they were read from, before any linework is read. */
export interface BeamTagPage {
  pageId: string
  tags: BeamTag[]
  index: DocumentIndex
}

/**
 * The pages holding beam tags of `own`: straight from the index, nothing read, so a dialog can show
 * the tag counts at once. `elements`: the set's, when the caller has them.
 */
export function beamTagPages(
  document: PdfDocument,
  own: readonly DocumentIndex[],
  elements: readonly DrawingElement[],
  options: { pageIds?: readonly string[]; marks?: readonly string[] } = {},
): BeamTagPage[] {
  const pages = new Map<string, BeamTagPage>()
  for (const index of own)
    for (const [pageId, tags] of beamTagsByPage(elements, index, {
      ...options,
      calibrationRatio: (pageId, p) => scaleAt(document, pageId, p)?.ratio ?? null,
    }))
      pages.set(pageId, { pageId, tags, index })
  return [...pages.values()]
}

/** One page's beams from its tags and its linework (read with paths). */
export function placeBeamPage(page: BeamTagPage, linework: PageLinework): BeamPage {
  const placed = readPageBeams(linework, page.tags)
  const first = placed.beams[0]
  return {
    pageId: page.pageId,
    beams: placed.beams,
    ratio: first ? indexRatioAt(page.index, page.pageId, first.from) : null,
    family: first ? indexFamilyAt(page.index, page.pageId, first.from) : null,
    tags: page.tags,
    placed,
  }
}

/**
 * The beams of `document`'s pages from the beam tags of the set's index (`indexes`, `findings`),
 * each page's linework read by `linework` (with paths); `pageIds` and `marks` filter. A refusal
 * when the document is not indexed or has no beam tags there. Used by `takeoff_beams`; Take off
 * from schedules… reads page by page through the two functions above. `own` are the indexes of the
 * document's pages (a project tab's sheet files, `viewIndexes`); absent: the index of `document`
 * itself.
 */
export async function readBeamPages(
  document: PdfDocument,
  indexes: readonly DocumentIndex[],
  findings: readonly SetFinding[],
  linework: (pageId: string) => Promise<PageLinework>,
  options: {
    pageIds?: readonly string[]
    marks?: readonly string[]
    own?: readonly DocumentIndex[]
  } = {},
): Promise<BeamPage[] | { refusal: string }> {
  const { own: given, ...filter } = options
  const own = (
    given ?? indexes.filter((item) => item.documentId === document.documentId).slice(0, 1)
  ).filter((item) => item.state !== 'none')
  if (!own.length)
    return { refusal: 'The PDF has no drawing index. Analyze it first (analyze_document).' }
  const tagPages = beamTagPages(document, own, drawingElements(indexes, findings), filter)
  if (!tagPages.length)
    return {
      refusal: `No beam tags were found${options.pageIds ? ' on those pages' : ''}${options.marks ? ' of those marks' : ''}: the index needs a beam schedule and its tags on plan views (query_elements { kind: "beam" }; analyze the PDF if it is not indexed).`,
    }
  const pages: BeamPage[] = []
  for (const page of tagPages) {
    let lines: PageLinework
    try {
      lines = await linework(page.pageId)
    } catch (error) {
      return {
        refusal: `The drawing could not be read: ${error instanceof Error ? error.message : String(error)}`,
      }
    }
    pages.push(placeBeamPage(page, lines))
  }
  return pages
}
