/**
 * What the Drawing index panel and the page overlay show of one PDF: the derived store's current
 * entries of a document read back as sheets with their views, tables, text tags and callouts, with
 * the document's page ids and numbers put back. Only what is stored is read: nothing here reads a
 * page, so a document not yet indexed reads as such and the panel offers to analyze it.
 *
 * An entry counts when it is of the pass's current version and still fits its document: the sheet
 * entries the same pages in the same order (`sheetContext`), the views and tables their sheet's
 * reading (`viewsBasis`, `tablesBasis`), as the readers check them (`../agent/drawing-source.ts`).
 * The callouts are the raw candidates resolved when read (`resolveCallouts`) against the document's
 * sheet numbers and page labels and its set's sheets as last read.
 *
 * From `DI-3` also the passes run on request (shapes with the tags they carry, spot elevations), on
 * the pages where they are current, and the document's count markup points (a point with no shape
 * under it is a check); from `DI-13` the region callouts and openings.
 *
 * Read at the cost of what changed (`DocumentIndexReader`): the metas listed in one step, the
 * values written since the last read in one step, the rest from a cache per file.
 *
 * From `LG-1` a sheet's discipline is on the one list (`SET_DISCIPLINES`, `setDisciplineOf`; the
 * UDS designator's name stays as `designator` for the schedule checks), and each view carries its
 * plan type, the coverage its own page tells (its title, a key plan beside it, a match line across
 * it) and its grids reading (names, families, crossings and the grid range, "1–7 / A–F"); the
 * document carries each page's levels readings. The set-wide tags over these (aspect, the coverage
 * against the level's other views, classifications kept against the register) are `./view-tags.ts`.
 */
import type { PdfBox } from '../../integrations/pdf'
import type { DrawingTable } from '../drawing/table'
import type {
  DrawingIndexEntryMeta,
  DrawingIndexStore,
} from '../../persistence/drawing-index-store'
import type { PageRef } from '../../persistence/page-ref'
import type { SetDiscipline } from '../../persistence/set-disciplines'
import type { GridsReading, LevelsReading } from '../agent/drawing-tools'
import { midpoint, type Point2 } from '../../geometry/vec2'
import { boxContains } from '../drawing/frame'
import { compareGridNames } from '../drawing/grids'
import { gridCrossings, type TagStack } from '../drawing/marks'
import type { SheetIndex } from '../drawing/title-block'
import type { PdfDocument } from '../model/document'
import type { SheetStore } from '../store/types'
import {
  type CalloutsEntry,
  documentCalloutTargets,
  knownSetCalloutSource,
  resolveCallouts,
  type SetCalloutKeys,
  type UnresolvedReference,
  unresolvedReferences,
} from './callout-resolver'
import {
  ALL_PASSES,
  type AreaEntry,
  coverageOfTitle,
  disciplineOf,
  documentSheetContext,
  INDEX_PASSES,
  type IndexPass,
  PASS_VERSIONS,
  type PlanType,
  planTypeOf,
  sameArea,
  setDisciplineOf,
  type ShapesEntry,
  type SheetEntry,
  type SpotsEntry,
  sheetEntryId,
  sheetIndexOf,
  tablesBasis,
  type TablesEntry,
  type TagsEntry,
  viewEntryId,
  viewKindOf,
  type ViewKind,
  viewLevelOf,
  viewsBasis,
  type ViewsEntry,
} from './passes'
import type {
  IndexedMatchLine,
  IndexedOpening,
  IndexedRegionCallout,
  IndexedStep,
  RegionsEntry,
} from './regions-pass'

/** How sure a reading is: the readers' word, or a finding's 0 to 1. */
export type IndexConfidence = 'high' | 'medium' | 'low' | 'none'

/** A view's grids as the grids pass read them, page mm. */
export interface IndexedViewGrids {
  /** The gridlines' names, in the families' order. */
  names: string[]
  /** Parallel families in label order, each with its direction (degrees in [0, 180)). */
  families: { angleDeg: number; names: string[] }[]
  /** Where gridlines of two directions meet within their drawn lengths. */
  crossings: { grids: [string, string]; point: Point2 }[]
  /** "1–7 / A–F": each family's first and last name, numbers first; null without gridlines. */
  range: string | null
  /** The box of the gridlines as drawn, their bubbles in it; absent: not known. */
  extentMm?: PdfBox | null
}

/**
 * What a view's own page says of its coverage (LG5): `partial` from its title ("AREA A", "PART
 * PLAN", "ENLARGED"), a key plan beside it on the sheet or a match line across it, `overall` from
 * its title ("OVERALL"), with the reason in words.
 */
export interface IndexedViewCoverage {
  coverage: 'overall' | 'partial'
  reason: string
  /** Only a match line says so: the set's grid ranges decide first (`./view-tags.ts`). */
  weak?: true
}

export interface IndexedView {
  /** The derived entry's id (`view:…`), which findings name. */
  entryId: string
  /** The reader's id on the page (`v1`). */
  id: string
  number: string | null
  title: string | null
  kind: ViewKind
  /** A plan's type (floor, framing, foundation, RCP, finish, roof, enlarged, key). */
  planType?: PlanType | null
  level: string | null
  scale: string | null
  boxMm: PdfBox
  confidence: IndexConfidence
  /** What the page says of a plan's coverage; null: nothing. */
  coverage?: IndexedViewCoverage | null
  /** The view's grids reading; null or absent: not read (or no reading of its box). */
  grids?: IndexedViewGrids | null
}

/** A level read on a page (a section's or elevation's tag, a level table's row), page mm. */
export interface IndexedLevelReading {
  name: string
  elevationMm: number
  source: 'tag' | 'table'
  boxMm: PdfBox
  confidence: 'high' | 'medium' | 'low'
  /** The name and elevation as the page writes them ("LEVEL 9 91' - 0""); absent in older readings. */
  text?: string
}

/** A page's levels readings: of the whole page, else of its views together. */
export interface IndexedPageLevels {
  pageId: string
  levels: IndexedLevelReading[]
  /** Names read with different elevations. */
  conflicts: { name: string; elevationsMm: number[] }[]
}

export interface IndexedSheet {
  entryId: string
  pageId: string
  /** From 1, in the document's page order. */
  pageNumber: number
  sourceIndex: number
  sheetNumber: string | null
  title: string | null
  /** The sheet number's discipline on the one list (`setDisciplineOf`), or null. */
  discipline: SetDiscipline | null
  /** The UDS designator's discipline (`disciplineOf`: general, interiors, …); absent: none. */
  designator?: string | null
  scale: string | null
  confidence: IndexConfidence
  titleBlockMm: PdfBox | null
  /** The title block's issue line (RY14), as written; absent where none was read. */
  issue?: string | null
  /** Null while the page's views are not indexed. */
  views: IndexedView[] | null
}

export interface IndexedTable {
  entryId: string
  pageId: string
  pageNumber: number
  title: string | null
  boxMm: PdfBox
  rows: string[][]
  /** Actual source text-cell bounds, retained for precise inspection navigation. */
  cells?: DrawingTable['cells']
  ruled: boolean
  confidence: IndexConfidence
}

export interface IndexedMark {
  entryId: string
  pageId: string
  text: string
  boxMm: PdfBox
  /** A weak tag (a short word with a digit): matched against schedules only. */
  weak?: boolean
  /** A tag's reading direction, degrees counterclockwise, when not 0. */
  angleDeg?: number
  /** RY7: a footing tag's stack (column type over it, top of footing elevation under it). */
  stack?: TagStack
}

/** A filled shape of a page (the shapes pass), page mm. */
export interface IndexedPageShape {
  entryId: string
  pageId: string
  fill: string
  boxMm: PdfBox
  widthMm: number
  lengthMm: number
  rotationDeg: number
}

/** A tag's symbol and shape (the shapes pass). */
export interface IndexedTagLink {
  symbol: string
  shapeId: string | null
  distanceMm: number | null
  ambiguous: boolean
}

/** A spot elevation of a page (the spots pass), page mm. */
export interface IndexedPageSpot {
  entryId: string
  pageId: string
  text: string
  valueMm: number
  boxMm: PdfBox
  target: { x: number; y: number }
  confidence: 'high' | 'medium' | 'low'
}

/** A region callout of a page (the regions pass), page mm. */
export type IndexedPageRegion = IndexedRegionCallout & { pageId: string }
/** An X'd opening of a page (the regions pass), page mm. */
export type IndexedPageOpening = IndexedOpening & { pageId: string }
/** A match line of a page (the regions pass), page mm. */
export type IndexedPageMatchLine = IndexedMatchLine & { pageId: string }
/** A slab step of a page (the regions pass), page mm. */
export type IndexedPageStep = IndexedStep & { pageId: string }

/** The points of a count markup on a page, page mm. */
export interface IndexedCountMarkup {
  markupId: string
  pageId: string
  subject: string
  points: { x: number; y: number }[]
}

export type DocumentIndexState = 'none' | 'partial' | 'current'

export interface DocumentIndex {
  documentId: string
  name: string
  pageCount: number
  /** Pages with every cheap pass current and complete. */
  indexedPages: number
  state: DocumentIndexState
  /** Null until every page has a current sheet entry (the sheet pass runs first). */
  sheets: IndexedSheet[] | null
  tables: IndexedTable[]
  tags: IndexedMark[]
  callouts: (IndexedMark & { sheet: string })[]
  /** Pages whose shapes pass is current: checks on shapes speak of these only. */
  shapePages: string[]
  shapes: IndexedPageShape[]
  /** By tag entry id. */
  tagLinks: Record<string, IndexedTagLink>
  /** Shapes like the tagged ones no tag claims, by entry id. */
  unclaimed: string[]
  spots: IndexedPageSpot[]
  /**
   * Pages whose spots pass is current (RY11: a structural plan without one reads no slab
   * elevation for its level); absent in indexes made by hand (tests).
   */
  spotPages?: string[]
  /**
   * Pages whose grids pass is current and complete, and pages whose tables pass is current (the
   * rooms pass waits for both on the pages it reads); absent in indexes made by hand (tests).
   */
  gridPages?: string[]
  tablePages?: string[]
  /** Pages whose regions pass is current; absent in indexes made by hand (tests). */
  regionPages?: string[]
  regions?: IndexedPageRegion[]
  openings?: IndexedPageOpening[]
  matchLines?: IndexedPageMatchLine[]
  steps?: IndexedPageStep[]
  /**
   * Per page of `regionPages`: the edge rules its entry was read with (`basis`, empty: none) and
   * its segments per edge class.
   */
  regionEdges?: Record<string, { basis: string; classes?: Record<string, number> }>
  counts: IndexedCountMarkup[]
  /**
   * References naming no sheet of the document or its set's known keys (RY20, `unresolvedReferences`):
   * `get_index_issues` checks them against the project's sheets. Absent in indexes made by hand.
   */
  references?: (UnresolvedReference & { pageId: string })[]
  /** Each page's levels readings where its levels pass is current. */
  levels?: IndexedPageLevels[]
}

/** The document's count markups and their points. */
export const countMarkupsOf = (document: PdfDocument): IndexedCountMarkup[] =>
  (document.records?.markups ?? []).flatMap((markup) =>
    markup.kind === 'measure-count' && markup.geometry.points.length
      ? [
          {
            markupId: markup.id,
            pageId: markup.pageId,
            subject: markup.subject,
            points: markup.geometry.points.map((p) => ({ x: p.x, y: p.y })),
          },
        ]
      : [],
  )

/** A document with nothing indexed (no store, no file hash, nothing stored). */
export const emptyDocumentIndex = (document: PdfDocument): DocumentIndex => ({
  documentId: document.documentId,
  name: document.name,
  pageCount: document.pages.length,
  indexedPages: 0,
  state: 'none',
  sheets: null,
  tables: [],
  tags: [],
  callouts: [],
  shapePages: [],
  shapes: [],
  tagLinks: {},
  unclaimed: [],
  spots: [],
  spotPages: [],
  references: [],
  gridPages: [],
  tablePages: [],
  regionPages: [],
  regions: [],
  openings: [],
  matchLines: [],
  steps: [],
  counts: countMarkupsOf(document),
  levels: [],
})

/** The stored index of `document` (see the file comment); `versions` default the current. */
export async function readDocumentIndex(
  document: PdfDocument,
  store: DrawingIndexStore | null,
  versions: Readonly<Record<IndexPass, number>> = PASS_VERSIONS,
): Promise<DocumentIndex> {
  if (!store) return emptyDocumentIndex(document)
  return new DocumentIndexReader(store, versions).read(document)
}

/**
 * `readDocumentIndex` through a sheet store: the stored index of the real documents of `refs`
 * (absent: all), one per document (a project's sheet files, never its view).
 */
export const readStoreIndex = (
  sheets: Pick<SheetStore, 'indexOf'>,
  store: DrawingIndexStore | null,
  refs?: readonly PageRef[],
): Promise<DocumentIndex[]> => sheets.indexOf(refs, { store })

type Meta = DrawingIndexEntryMeta

const abortError = () => Object.assign(new Error('The read was canceled.'), { name: 'AbortError' })

/**
 * Reads documents' stored indexes again and again (the panel while a run goes) at the cost of
 * what changed: the entries' metas of the file are listed in one step, the values of the entries
 * written since the last read (by write time) are read in one step, the rest come from its cache,
 * per file. A document whose entries and pages did not change reads as the same object, so what is
 * computed from it is not computed again.
 */
export class DocumentIndexReader {
  /** By file, then `sourceIndex|pass`: the value read at its write time. */
  private readonly values = new Map<string, Map<string, { writtenAt: number; value: unknown }>>()
  /** By document: what the last read was made of, and its result. */
  private readonly last = new Map<
    string,
    {
      document: PdfDocument
      signature: string
      setKeys: SetCalloutKeys
      index: DocumentIndex
    }
  >()
  constructor(
    private readonly store: DrawingIndexStore,
    private readonly versions: Readonly<Record<IndexPass, number>> = PASS_VERSIONS,
  ) {}

  /** Entries' values read so far (tests): how many came from the store in all. */
  fetched = 0

  /** The stored index of `document`, as `readDocumentIndex`; rejects with an `AbortError`. */
  async read(document: PdfDocument, signal?: AbortSignal): Promise<DocumentIndex> {
    const assetId = document.source?.assetId
    if (!assetId || !document.pages.length) return emptyDocumentIndex(document)
    let metas: Meta[]
    try {
      metas = await this.store.entries(assetId)
    } catch {
      return emptyDocumentIndex(document)
    }
    if (signal?.aborted) throw abortError()
    const { versions } = this
    const pages = new Set(document.pages.map((page) => page.sourceIndex))
    const current = new Map<string, Meta>()
    for (const meta of metas)
      if (
        pages.has(meta.sourceIndex) &&
        (ALL_PASSES as readonly string[]).includes(meta.pass) &&
        meta.passVersion === versions[meta.pass as IndexPass]
      )
        current.set(`${meta.sourceIndex}|${meta.pass}`, meta)
    const signature = [...current.entries()]
      .map(([key, meta]) => `${key}|${meta.writtenAt}|${meta.complete}`)
      .sort()
      .join(',')
    const last = this.last.get(document.documentId)
    // The set's sheets the callouts resolve against, as last read.
    const setKeys = knownSetCalloutSource(document.documentId)
    if (
      last &&
      last.document === document &&
      last.signature === signature &&
      last.setKeys === setKeys
    )
      return last.index

    // The values written since they were read: one step.
    let cache = this.values.get(assetId)
    if (!cache) {
      cache = new Map()
      this.values.set(assetId, cache)
    }
    const wanted: Meta[] = []
    for (const [key, meta] of current)
      if (cache.get(key)?.writtenAt !== meta.writtenAt) wanted.push(meta)
    if (wanted.length) {
      let read: unknown[]
      try {
        read = await this.store.values(
          wanted.map((meta) => ({
            assetId,
            sourceIndex: meta.sourceIndex,
            pass: meta.pass,
            passVersion: meta.passVersion,
          })),
          wanted,
        )
      } catch {
        read = wanted.map(() => undefined)
      }
      this.fetched += wanted.length
      if (signal?.aborted) throw abortError()
      wanted.forEach((meta, i) => {
        const key = `${meta.sourceIndex}|${meta.pass}`
        if (read[i] === undefined) cache.delete(key)
        else cache.set(key, { writtenAt: meta.writtenAt, value: read[i] })
      })
    }
    // Entries gone from the store go from the cache (of this document's pages).
    for (const key of cache.keys()) {
      const sourceIndex = Number(key.slice(0, key.indexOf('|')))
      if (pages.has(sourceIndex) && !current.has(key)) cache.delete(key)
    }
    const index = assembleDocumentIndex(
      document,
      assetId,
      current,
      setKeys,
      (sourceIndex, pass) => {
        const held = cache.get(`${sourceIndex}|${pass}`)
        return held && held.writtenAt === current.get(`${sourceIndex}|${pass}`)?.writtenAt
          ? held.value
          : null
      },
    )
    this.last.set(document.documentId, { document, signature, setKeys, index })
    return index
  }

  /**
   * The stored indexes of the real documents of `refs` through a sheet store (as `readStoreIndex`),
   * read by this reader so its cache per file holds across reads.
   */
  readStore(
    sheets: Pick<SheetStore, 'indexOf'>,
    refs?: readonly PageRef[],
    signal?: AbortSignal,
  ): Promise<DocumentIndex[]> {
    return sheets.indexOf(refs, { reader: this, ...(signal ? { signal } : {}) })
  }

  /** Forgets a document's last read (it is read whole again next time). */
  forget(documentId: string): void {
    this.last.delete(documentId)
  }
}

/** The index of `document` from its current entries' metas and values (see the file comment). */
function assembleDocumentIndex(
  document: PdfDocument,
  assetId: string,
  current: ReadonlyMap<string, Meta>,
  setKeys: SetCalloutKeys,
  valueOf: (sourceIndex: number, pass: IndexPass) => unknown,
): DocumentIndex {
  const empty = emptyDocumentIndex(document)
  const has = (sourceIndex: number, pass: IndexPass) => current.has(`${sourceIndex}|${pass}`)
  const get = <V>(sourceIndex: number, pass: IndexPass): V | null =>
    has(sourceIndex, pass) ? ((valueOf(sourceIndex, pass) as V | undefined) ?? null) : null
  const indexedPages = document.pages.filter((page) =>
    INDEX_PASSES.every((pass) => current.get(`${page.sourceIndex}|${pass}`)?.complete === true),
  ).length
  const anyEntry = document.pages.some((page) =>
    INDEX_PASSES.some((pass) => has(page.sourceIndex, pass)),
  )
  const out: DocumentIndex = {
    ...empty,
    indexedPages,
    state: indexedPages === document.pages.length ? 'current' : anyEntry ? 'partial' : 'none',
  }

  // The sheets: every page's entry of the same pages in the same order, or none at all.
  const context = documentSheetContext(
    document,
    assetId,
    document.pages.map((page) => get<SheetEntry>(page.sourceIndex, 'sheet')),
  )
  const entries: SheetEntry[] = []
  for (const page of document.pages) {
    const entry = get<SheetEntry>(page.sourceIndex, 'sheet')
    if (!entry || entry.context !== context) return out
    entries.push(entry)
  }
  const pages = document.pages.map((page, i) => ({ id: page.id, number: i + 1 }))
  const index: SheetIndex = sheetIndexOf(pages, entries)
  // The callouts: each page's raw candidates resolved against the document's sheet numbers and page
  // labels and its set's sheets as last read.
  const targets = documentCalloutTargets(
    index,
    document.pages.map((page) => page.label),
    setKeys,
  )
  const sheets: IndexedSheet[] = []
  for (const [i, sheet] of index.sheets.entries()) {
    const page = document.pages[i]
    const { sourceIndex } = page
    const viewsEntry = get<ViewsEntry>(sourceIndex, 'views')
    const gridReadings = areaReadings(get<AreaEntry<GridsReading>>(sourceIndex, 'grids'), true)
    const views =
      viewsEntry && viewsEntry.basis === viewsBasis(sheet)
        ? viewsEntry.views.map((view): IndexedView => {
            const kind = viewKindOf(view.title)
            const grids = gridReadings.find((each) => sameArea(each.area, view.boxMm))?.value
            return {
              entryId: viewEntryId(sourceIndex, view),
              id: view.id,
              number: view.number,
              title: view.title,
              kind,
              planType: planTypeOf(view.title, kind),
              level: viewLevelOf(view.title),
              scale: view.scale?.text ?? null,
              boxMm: view.boxMm,
              confidence: view.confidence,
              coverage: null,
              grids: grids ? viewGridsOf(grids) : null,
            }
          })
        : null
    const levels = get<AreaEntry<LevelsReading>>(sourceIndex, 'levels')
    if (levels) out.levels!.push(pageLevelsOf(page.id, areaReadings(levels, false)))
    sheets.push({
      entryId: sheetEntryId(sourceIndex),
      pageId: page.id,
      pageNumber: i + 1,
      sourceIndex,
      sheetNumber: sheet.sheetNumber?.text ?? null,
      title: sheet.title?.text ?? null,
      discipline: setDisciplineOf(sheet.sheetNumber?.text),
      designator: disciplineOf(sheet.sheetNumber?.text),
      scale: sheet.scale?.text ?? null,
      confidence: sheet.confidence,
      titleBlockMm: sheet.titleBlockMm,
      ...(sheet.issue ? { issue: sheet.issue.text } : {}),
      views,
    })
    if (current.get(`${sourceIndex}|grids`)?.complete) out.gridPages!.push(page.id)
    const tables = get<TablesEntry>(sourceIndex, 'tables')
    if (tables && tables.basis === tablesBasis(sheet)) out.tablePages!.push(page.id)
    if (tables && tables.basis === tablesBasis(sheet))
      tables.tables.forEach((table, t) => {
        const entryId = tables.ids[t]
        if (!entryId) return
        out.tables.push({
          entryId,
          pageId: page.id,
          pageNumber: i + 1,
          title: table.title,
          boxMm: table.boxMm,
          rows: table.rows,
          cells: table.cells,
          ruled: table.ruled,
          confidence: table.confidence,
        })
      })
    const tags = get<TagsEntry>(sourceIndex, 'tags')
    for (const tag of tags?.tags ?? [])
      out.tags.push({
        entryId: tag.id,
        pageId: page.id,
        text: tag.text,
        boxMm: tag.boxMm,
        ...(tag.weak ? { weak: true } : {}),
        ...(tag.angleDeg ? { angleDeg: tag.angleDeg } : {}),
        ...(tag.stack ? { stack: tag.stack } : {}),
      })
    const shapes = get<ShapesEntry>(sourceIndex, 'shapes')
    if (shapes) {
      out.shapePages.push(page.id)
      for (const shape of shapes.shapes ?? [])
        out.shapes.push({
          entryId: shape.id,
          pageId: page.id,
          fill: shape.fill,
          boxMm: shape.boxMm,
          widthMm: shape.widthMm,
          lengthMm: shape.lengthMm,
          rotationDeg: shape.rotationDeg,
        })
      for (const link of shapes.tags ?? [])
        out.tagLinks[link.tagId] = {
          symbol: link.symbol,
          shapeId: link.shapeId,
          distanceMm: link.distanceMm,
          ambiguous: !!link.ambiguous,
        }
      out.unclaimed.push(...(shapes.unclaimed ?? []))
    }
    const spots = get<SpotsEntry>(sourceIndex, 'spots')
    if (spots) (out.spotPages ??= []).push(page.id)
    for (const spot of spots?.spots ?? [])
      out.spots.push({
        entryId: spot.id,
        pageId: page.id,
        text: spot.text,
        valueMm: spot.valueMm,
        boxMm: spot.boxMm,
        target: spot.target,
        confidence: spot.confidence,
      })
    const regions = get<RegionsEntry>(sourceIndex, 'regions')
    if (regions) {
      out.regionPages!.push(page.id)
      out.regionEdges ??= {}
      out.regionEdges[page.id] = {
        basis: regions.basis ?? '',
        ...(regions.edgeClasses ? { classes: regions.edgeClasses } : {}),
      }
      for (const region of regions.callouts ?? []) out.regions!.push({ ...region, pageId: page.id })
      for (const opening of regions.openings ?? [])
        out.openings!.push({ ...opening, pageId: page.id })
      for (const line of regions.matchLines ?? [])
        out.matchLines!.push({ ...line, pageId: page.id })
      for (const step of regions.steps ?? []) (out.steps ??= []).push({ ...step, pageId: page.id })
    }
    if (views)
      pageCoverages(
        views,
        (regions?.matchLines ?? []).filter((line) => line.sheet),
      )
    const callouts = get<CalloutsEntry>(sourceIndex, 'callouts')
    if (callouts && Array.isArray(callouts.lines))
      for (const reference of unresolvedReferences(callouts, targets, sheet.titleBlockMm))
        (out.references ??= []).push({ ...reference, pageId: page.id })
    if (callouts && Array.isArray(callouts.lines))
      for (const callout of resolveCallouts(callouts, targets, sheet.titleBlockMm))
        out.callouts.push({
          entryId: callout.id,
          pageId: page.id,
          text: callout.text,
          sheet: callout.sheet,
          boxMm: callout.boxMm,
        })
  }
  out.sheets = sheets
  return out
}

// ── Grids, levels and coverage of views ─────────────────────────────────────────────

/** An area reading's area: the box it was read in (null: the whole page). */
interface AreaReading<R> {
  area: PdfBox | null
  value: R
}

/**
 * The readings of an area entry by the area each was read in (`areaVariant`'s `[area, scale,
 * options]`); for grids only those read without options (an origin asked for by a tool).
 */
function areaReadings<R>(entry: AreaEntry<R> | null, withoutOptions: boolean): AreaReading<R>[] {
  const out: AreaReading<R>[] = []
  for (const [variant, value] of Object.entries(entry?.variants ?? {})) {
    let parsed: unknown
    try {
      parsed = JSON.parse(variant)
    } catch {
      continue
    }
    if (!Array.isArray(parsed) || !value || typeof value !== 'object') continue
    if (withoutOptions && parsed[2] != null) continue
    out.push({ area: (parsed[0] as PdfBox | null) ?? null, value })
  }
  return out
}

/** A family's names first to last ("1–7"), one name alone. */
const familyRange = (names: readonly string[]) =>
  names.length > 1 ? `${names[0]}–${names[names.length - 1]}` : (names[0] ?? '')

/** A view's grids from its reading (see `IndexedViewGrids`). */
function viewGridsOf(reading: GridsReading): IndexedViewGrids | null {
  const result = reading.grids
  if (!result?.grids?.length) return null
  const families = (result.families ?? [])
    .filter((family) => family.names.length)
    .map((family) => ({
      angleDeg: Number(((family.angleRad * 180) / Math.PI).toFixed(2)),
      names: [...family.names],
    }))
  // Numbers first ("1–7 / A–F"), as a grid is named.
  const ordered = [...families].sort(
    (a, b) => Number(!/^\d/.test(a.names[0])) - Number(!/^\d/.test(b.names[0])),
  )
  const inFamilies = new Set(families.flatMap((family) => family.names))
  const loose = [...new Set(result.grids.map((grid) => grid.name))]
    .filter((name) => !inFamilies.has(name))
    .sort(compareGridNames)
  const names = [...ordered.flatMap((family) => family.names), ...loose]
  const range = ordered.length
    ? ordered.map((family) => familyRange(family.names)).join(' / ')
    : familyRange(loose)
  return {
    names,
    families: ordered,
    crossings: gridCrossings(result.grids).map((crossing) => ({
      grids: crossing.grids,
      point: { x: crossing.point.x, y: crossing.point.y },
    })),
    range: range || null,
    extentMm: gridExtentOf(result.grids),
  }
}

/** The box of gridlines as drawn, their bubbles in it, or null without any. */
function gridExtentOf(grids: NonNullable<GridsReading['grids']>['grids']): PdfBox | null {
  let box: PdfBox | null = null
  const add = (x: number, y: number, r: number) => {
    box = {
      minX: Math.min(box?.minX ?? Infinity, x - r),
      minY: Math.min(box?.minY ?? Infinity, y - r),
      maxX: Math.max(box?.maxX ?? -Infinity, x + r),
      maxY: Math.max(box?.maxY ?? -Infinity, y + r),
    }
  }
  for (const grid of grids) {
    add(grid.start.x, grid.start.y, 0)
    add(grid.end.x, grid.end.y, 0)
    for (const centre of grid.bubbleCentres) add(centre.x, centre.y, grid.bubbleRadiusMm)
  }
  return box
}

/** A page's levels: its whole page's reading, else its views' readings together. */
function pageLevelsOf(
  pageId: string,
  readings: readonly AreaReading<LevelsReading>[],
): IndexedPageLevels {
  const whole = readings.find((reading) => reading.area === null)
  const chosen = whole ? [whole] : readings
  const levels: IndexedLevelReading[] = []
  const conflicts: IndexedPageLevels['conflicts'] = []
  const seen = new Set<string>()
  for (const { value } of chosen) {
    for (const level of value.result?.levels ?? []) {
      const key = `${level.name}|${level.elevationMm}|${level.box.minX}|${level.box.minY}`
      if (seen.has(key)) continue
      seen.add(key)
      levels.push({
        name: level.name,
        elevationMm: level.elevationMm,
        source: level.source,
        boxMm: level.box,
        confidence: level.confidence,
        text: level.nameText ? `${level.nameText} ${level.elevationText}` : level.elevationText,
      })
    }
    for (const conflict of value.result?.conflicts ?? [])
      if (!conflicts.some((have) => have.name === conflict.name))
        conflicts.push({ name: conflict.name, elevationsMm: [...conflict.elevationsMm] })
  }
  return { pageId, levels, conflicts }
}

/** Whether segment a–b crosses or lies in `box`. */
function lineInBox(a: Point2, b: Point2, box: PdfBox): boolean {
  return boxContains(box, a) || boxContains(box, b) || boxContains(box, midpoint(a, b))
}

/**
 * The coverage each plan view of a page says of itself (`IndexedViewCoverage`), set on the views:
 * its title first; else a key plan beside it on the sheet; else a match line naming another sheet
 * across it (weak: an overall plan may draw them too, so the set's grid ranges decide first in
 * `./view-tags.ts`).
 */
function pageCoverages(
  views: IndexedView[],
  matchLines: readonly { a: Point2; b: Point2; sheet: string | null }[],
): void {
  const keyPlan = views.some((view) => view.planType === 'key')
  for (const view of views) {
    if (view.kind !== 'plan' || view.planType === 'key') continue
    const said = coverageOfTitle(view.title)
    if (said) {
      view.coverage = { coverage: said.coverage, reason: `title: ${said.words}` }
      continue
    }
    if (keyPlan) {
      view.coverage = { coverage: 'partial', reason: 'a key plan on the sheet' }
      continue
    }
    const line = matchLines.find((each) => lineInBox(each.a, each.b, view.boxMm))
    if (line)
      view.coverage = { coverage: 'partial', reason: `a match line to ${line.sheet}`, weak: true }
  }
}
