/**
 * The `regions` pass of the drawing index (`DI-13` design): on request, like `shapes` and `spots`.
 * A page's region callouts (slab, mat and infill thickness callouts with their leaders, arrows and
 * region candidates) and its X'd openings (any outline, void, infill or unknown, with a suggested
 * hole kind), read by `readRegions` (`../drawing/regions.ts`) with the page's views, scales and
 * gridlines as the index stored them. Ids are hashes of the text and box (callouts) or the outline
 * (openings), so a finding (a rejection) keeps pointing at the same entry on the next run.
 *
 * An accepted proposal becomes an Area markup naming the entry in the Markups List column "Region
 * callout" (`./region-takeoff.ts`); a rejection is an `exclusion` finding over the callout. Nothing
 * here is saved in a document.
 */
import type { Point2 } from '../../geometry/vec2'
import type { PdfBox, PdfTextRun } from '../../integrations/pdf'
import type { PageLinework } from '../../integrations/pdf/linework'
import type { GridsReading } from '../agent/drawing-tools'
import { type CalloutRole, REGION_SEARCH, type SlabTypeTag } from '../drawing/region-callouts'
import { foldMark, readSchedule } from '../drawing/schedule'
import {
  type EdgeKind,
  type OpeningKind,
  readRegions,
  type RegionStatus,
  type StepThickness,
  type SuggestedHoleKind,
} from '../drawing/regions'
import type { PdfDocument } from '../model/document'
import { indexKey, readIndexEntry } from './cache'
import { type AreaEntry, entryId, type PageScales, ratioAt } from './passes'
import { type RegionEdgeInput, regionEdgesBasis } from './region-edges'

/** A point at 0.01 mm (entries stay small and ids stable). */
const at = (p: Point2): Point2 => ({
  x: Math.round(p.x * 100) / 100,
  y: Math.round(p.y * 100) / 100,
})
const ring = (points: readonly Point2[]) => points.map(at)
const tenth = (value: number) => Math.round(value * 10) / 10
const round3 = (value: number) => Math.round(value * 1000) / 1000

export interface IndexedRegionCandidate {
  /** Page mm, counterclockwise. */
  outline: Point2[]
  status: RegionStatus
  closedBy: EdgeKind[]
  chords: { a: Point2; b: Point2 }[]
  /** Lines carried on to the next edge before chords (absent: none). */
  extensions?: { a: Point2; b: Point2 }[]
  /** Where an open region leaked out of its window. */
  gaps: Point2[]
  /** The match lines on its boundary: it continues on their sheets (absent: none). */
  continues?: { sheet: string | null }[]
}

/** A region callout of a page (`regions` pass), page mm. */
export interface IndexedRegionCallout {
  id: string
  text: string
  role: CalloutRole
  thicknessMm: number | null
  boxMm: PdfBox
  dot: Point2 | null
  leader: Point2[]
  arrows: { a: Point2; b: Point2; heads: (Point2 | null)[] }[]
  /** No leader: the face holding the text (R8). */
  inFace?: true
  /**
   * No callout of its own; its thickness passed across a step from the face of the callout `text`
   * names (its text is that callout's). Medium confidence at most.
   */
  fromStep?: StepThickness
  candidates: IndexedRegionCandidate[]
  /** 0 to 1: high ≥ 0.8 (pre-checked in the review), medium ≥ 0.5, else low. */
  confidence: number
  /**
   * RY9: a slab type tag (ST1, MAT 1) and the slab schedule row giving its thickness; without
   * `schedule` none on its page gave one (`resolveTypeTags` looks in the project's schedules).
   */
  typeTag?: { tag: string; schedule?: SlabTypeTag }
}

/** An X'd opening of a page (`regions` pass), page mm. */
export interface IndexedOpening {
  id: string
  outline: Point2[]
  diagonals: { a: Point2; b: Point2 }[]
  kind: OpeningKind
  text?: string
  /** HF16: suggests an Opening for "OPEN", "SHAFT" or a large void (HF16); null suggests nothing. */
  holeKind: SuggestedHoleKind
  confidence: number
}

/** A match line of a page (`regions` pass): where the plan continues on another sheet, page mm. */
export interface IndexedMatchLine {
  a: Point2
  b: Point2
  sheet: string | null
  text: string | null
  confidence: number
}

/** A slab step of a page (`regions` pass): a line with hatch on its low side, page mm. */
export interface IndexedStep {
  a: Point2
  b: Point2
  /** Where the step is marked on it. */
  at: Point2
  /** Unit normal of the boundary toward the low face. */
  lowSide: Point2
  depthMm: number | null
  depthText?: string
}

export interface RegionsEntry {
  callouts: IndexedRegionCallout[]
  openings: IndexedOpening[]
  matchLines?: IndexedMatchLine[]
  /** Slab steps (absent: none). */
  steps?: IndexedStep[]
  /**
   * The Set's edge rules the entry was read with (`regionEdgesBasis`); absent: none. An entry whose
   * basis differs from the rules now is read again.
   */
  basis?: string
  /** Segments per edge class (the Edges overlay's classes; absent: read before it). */
  edgeClasses?: Record<string, number>
  tooDense?: true
}

const boxText = (box: PdfBox) => [box.minX, box.minY, box.maxX, box.maxY].map(tenth).join(',')

export const regionEntryId = (sourceIndex: number, text: string, box: PdfBox) =>
  entryId('region', sourceIndex, `${boxText(box)}|${text}`)

export const openingEntryId = (sourceIndex: number, outline: readonly Point2[]) =>
  entryId('opening', sourceIndex, outline.map((p) => `${tenth(p.x)},${tenth(p.y)}`).join(';'))

/** The gridlines of a page as the grids pass stored them (every area it read). */
export function gridLinesOf(
  entry: AreaEntry<GridsReading> | null | undefined,
): { a: Point2; b: Point2 }[] {
  const out: { a: Point2; b: Point2 }[] = []
  for (const reading of Object.values(entry?.variants ?? {}))
    for (const grid of reading?.grids?.grids ?? []) out.push({ a: grid.start, b: grid.end })
  return out
}

/**
 * The gridlines of page `pageId` from the derived store (`gridLinesOf`), for readers outside the
 * index's own passes (Fill area's face map); none when the grids pass has not read the page.
 */
export async function storedGridLinesOf(
  document: PdfDocument,
  pageId: string,
): Promise<{ a: Point2; b: Point2 }[]> {
  const entry = await readIndexEntry<AreaEntry<GridsReading>>(indexKey(document, pageId, 'grids'))
  return gridLinesOf(entry?.value)
}

/** A table as the slab type tags read it: its title, rows and box (page mm). */
export interface ScheduleTable {
  title: string | null
  rows: readonly (readonly string[])[]
  boxMm: PdfBox
  pageId?: string
}

/**
 * The slab schedules' keys among `tables` (RY9): each row of a table read as a slab schedule
 * (`readSchedule`, kind `slab`) with a mark and a thickness (its THICKNESS column, else its
 * depth), by the mark folded (`foldMark`); the first table's row wins.
 */
export function slabTypeTags(
  tables: readonly ScheduleTable[],
  sheetOf?: (pageId: string) => string | null,
): Map<string, SlabTypeTag> {
  const out = new Map<string, SlabTypeTag>()
  for (const table of tables) {
    const reading = readSchedule(table.title, table.rows)
    if (reading.kind !== 'slab') continue
    for (const row of reading.rows) {
      const thicknessMm = row.thicknessMm ?? row.depthMm
      if (!row.mark || !thicknessMm) continue
      const key = foldMark(row.mark)
      if (out.has(key)) continue
      out.set(key, {
        tag: row.mark,
        thicknessMm: Math.round(thicknessMm * 10) / 10,
        title: table.title,
        row: row.index,
        ...(table.pageId ? { pageId: table.pageId } : {}),
        ...(table.pageId && sheetOf ? { sheet: sheetOf(table.pageId) } : {}),
      })
    }
  }
  return out
}

/**
 * The type tags of `regions` a page's own schedules did not resolve (RY9), resolved from the
 * project's slab schedules (`projectTables`: same sheet first, then the rest in order): the
 * thickness and the row, at the type tag's medium confidence. Others are returned as they are
 * (no thickness: no proposal).
 */
export function resolveTypeTags<T extends IndexedRegionCallout & { pageId: string }>(
  regions: readonly T[],
  projectTables: readonly (ScheduleTable & { pageId: string })[],
  sheetOf?: (pageId: string) => string | null,
): T[] {
  if (!regions.some((region) => region.typeTag && !region.typeTag.schedule)) return [...regions]
  const project = slabTypeTags(projectTables, sheetOf)
  const byPage = new Map<string, Map<string, SlabTypeTag>>()
  const onPage = (pageId: string) => {
    let tags = byPage.get(pageId)
    if (!tags)
      byPage.set(
        pageId,
        (tags = slabTypeTags(
          projectTables.filter((table) => table.pageId === pageId),
          sheetOf,
        )),
      )
    return tags
  }
  return regions.map((region) => {
    if (!region.typeTag || region.typeTag.schedule) return region
    const key = foldMark(region.typeTag.tag)
    const found = onPage(region.pageId).get(key) ?? project.get(key)
    if (!found) return region
    return {
      ...region,
      thicknessMm: found.thicknessMm,
      confidence: Math.min(region.confidence, REGION_SEARCH.typeTagCertainty),
      typeTag: { tag: region.typeTag.tag, schedule: found },
    }
  })
}

/** The `regions` entry of a page (see the file comment). */
export function regionsEntryOf(
  linework: PageLinework,
  runs: readonly PdfTextRun[],
  sourceIndex: number,
  titleBlockMm: PdfBox | null,
  options: {
    views?: readonly { boxMm: PdfBox }[]
    scales?: PageScales
    gridLines?: readonly { a: Point2; b: Point2 }[]
    /** The Set's edge rules for the page (ignores, annotation layers, layer names). */
    edges?: RegionEdgeInput
    /**
     * The page's tables (the tables pass's): their text is no callout (RY10), and its slab
     * schedules' keys are type tags (RY9).
     */
    tables?: readonly ScheduleTable[]
  } = {},
): RegionsEntry {
  const basis = options.edges ? regionEdgesBasis(options.edges) : ''
  if (linework.tooDense)
    return { callouts: [], openings: [], tooDense: true, ...(basis ? { basis } : {}) }
  const edges = options.edges
  const read = readRegions({
    runs,
    linework,
    titleBlockMm,
    views: options.views ?? [],
    gridLines: options.gridLines ?? [],
    ...(options.scales ? { ratioAt: (p: Point2) => ratioAt(options.scales, p) } : {}),
    ...(edges?.ignore ? { ignore: edges.ignore } : {}),
    ...(edges?.annotationLayers ? { annotationLayers: edges.annotationLayers } : {}),
    ...(edges?.layerNames ? { layerNames: edges.layerNames } : {}),
    ...(options.tables?.length
      ? {
          excludeBoxes: options.tables.map((table) => table.boxMm),
          typeTags: slabTypeTags(options.tables),
        }
      : {}),
  })
  const seen = new Set<string>()
  return {
    ...(basis ? { basis } : {}),
    ...(read.edgeClasses ? { edgeClasses: { ...read.edgeClasses } } : {}),
    callouts: read.callouts.map((callout) => ({
      // A face given its thickness across a step is its own entry, apart from its callout's.
      id: regionEntryId(
        sourceIndex,
        callout.fromStep ? `${callout.text}|step` : callout.text,
        callout.boxMm,
      ),
      text: callout.text,
      role: callout.role,
      thicknessMm: callout.thicknessMm,
      boxMm: callout.boxMm,
      dot: callout.dot ? at(callout.dot) : null,
      leader: ring(callout.leader),
      ...(callout.inFace ? { inFace: true as const } : {}),
      ...(callout.fromStep ? { fromStep: callout.fromStep } : {}),
      arrows: callout.arrows.map((arrow) => ({
        a: at(arrow.a),
        b: at(arrow.b),
        heads: arrow.heads.map((head) => (head ? at(head.at) : null)),
      })),
      candidates: callout.candidates.map((candidate) => ({
        outline: ring(candidate.outline),
        status: candidate.status,
        closedBy: candidate.closedBy,
        chords: candidate.chords.map((chord) => ({ a: at(chord.a), b: at(chord.b) })),
        ...(candidate.extensions.length
          ? {
              extensions: candidate.extensions.map((line) => ({ a: at(line.a), b: at(line.b) })),
            }
          : {}),
        gaps: ring(candidate.gaps),
        ...(candidate.continues.length ? { continues: candidate.continues } : {}),
      })),
      confidence: callout.confidence,
      ...(callout.typeTag ? { typeTag: callout.typeTag } : {}),
    })),
    ...(read.steps.length
      ? {
          steps: read.steps.map((step) => ({
            a: at(step.a),
            b: at(step.b),
            at: at(step.at),
            lowSide: { x: round3(step.lowSide.x), y: round3(step.lowSide.y) },
            depthMm: step.depthMm,
            ...(step.depthText ? { depthText: step.depthText } : {}),
          })),
        }
      : {}),
    matchLines: read.matchLines.map((line) => ({
      a: at(line.a),
      b: at(line.b),
      sheet: line.sheet,
      text: line.text,
      confidence: line.confidence,
    })),
    openings: read.openings.flatMap((opening) => {
      const outline = ring(opening.outline)
      const id = openingEntryId(sourceIndex, outline)
      if (seen.has(id)) return []
      seen.add(id)
      return [
        {
          id,
          outline,
          diagonals: opening.diagonals.map((line) => ({ a: at(line.a), b: at(line.b) })),
          kind: opening.kind,
          ...(opening.text ? { text: opening.text } : {}),
          holeKind: opening.holeKind,
          confidence: opening.confidence,
        },
      ]
    }),
  }
}
