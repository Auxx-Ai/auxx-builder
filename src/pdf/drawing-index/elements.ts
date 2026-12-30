/**
 * Elements and checks of the drawing index (elements): what the drawings describe, put together
 * from the stored index of a set's PDFs (`./index-view.ts`) and the set's findings. Pure: no
 * storage.
 *
 * - **Schedules:** the tables whose kind is a schedule: the user's or agent's classification
 *   (`kind`, `keyColumn`), else the kind guessed from the title and headers
 *   (`../drawing/schedule.ts`) when it is no generic table. Rejected tables are left out.
 * - **Elements:** one per schedule row's mark (door 101A of the door schedule), with its
 *   occurrences: the tags on the set's pages whose text is the mark (case, spaces and dashes aside,
 *   dots kept; weak tags count, so door numbers are found), outside the schedule itself, each with
 *   the shape it tags when the shapes pass ran. Only tags that can be the schedule's: on sheets of
 *   its discipline (`disciplinesMeet`), not in an elevation, section, detail, schedule or legend
 *   view, and a weak tag only with a symbol drawn around it where the shapes pass read the page (a
 *   door number in its hexagon, not the room number in a room tag). An element finding of the same
 *   kind and mark is that element confirmed (Q4): its own occurrences come first. Element findings
 *   with no schedule row are elements too.
 * - **Checks** (listed in Issues and by `get_index_issues`): schedule rows with no tag on any
 *   indexed page; tags with no schedule row (a mark of a schedule's family, C15 beside a schedule
 *   of C1 to C12, on sheets of its discipline; once per tag for every schedule of the family);
 *   shapes like the tagged ones with no tag (the untagged C3); tag counts that differ from a
 *   schedule's quantity, an element counted once across views of different scales (`countedTags`: a
 *   plan and its key plan or enlarged plan); count markup points with no shape under them where the
 *   markup's other points sit on shapes.
 *
 * Exclusions leave out what lies in their scope (a document, a page, a view, a region; one over
 * the whole set names no place and leaves out nothing), rejected
 * entries (a correction with a null value) are left out of everything, and an exclusion over a
 * check's place is how the user dismisses it.
 */
import type { PdfBox } from '../../integrations/pdf'
import {
  type ElementFinding,
  type ElementKind,
  type ExclusionFinding,
  type FindingBox,
  isAgentFinding,
  type SetFinding,
} from '../../persistence/set-findings'
import {
  documentUnitOf,
  foldMark,
  headersKey,
  headersOf,
  keyColumnOf,
  readSchedule,
  type ScheduleKind,
  type ScheduleReading,
  type ScheduleRow,
  scheduleMarks,
} from '../drawing/schedule'
import { drawingListIssues, drawingListRows } from '../drawing/drawing-list'
import { SCHEDULE_KIND_DEFS, type ScheduleRole } from '../drawing/schedule-kinds'
import { foldSheetNumber } from '../drawing/title-block'
import type { TagStack } from '../drawing/marks'
import type {
  DocumentIndex,
  IndexedMark,
  IndexedPageShape,
  IndexedSheet,
  IndexedTable,
  IndexedTagLink,
  IndexedView,
} from './index-view'
import { regionChecks } from './region-review'
import { COUNT_ON_SHAPE_MM, countPointsOffShape } from '../measure/count-on-shape'
import { disciplinesMeet, pageEntryKey, type ViewKind } from './passes'

const PT_PER_MM = 72 / 25.4

/**
 * The element kind a schedule kind lists, from the kind registry (`../drawing/schedule-kinds.ts`;
 * reference and meta kinds list none): `other` kinds name theirs (`OTHER_KIND_OF_SCHEDULE`).
 */
export const ELEMENT_KIND_OF_SCHEDULE: Readonly<Partial<Record<ScheduleKind, ElementKind>>> =
  Object.fromEntries(
    Object.values(SCHEDULE_KIND_DEFS).flatMap((def) =>
      def.element ? [[def.kind, def.element.kind satisfies ElementKind]] : [],
    ),
  )
export const OTHER_KIND_OF_SCHEDULE: Readonly<Partial<Record<ScheduleKind, string>>> =
  Object.fromEntries(
    Object.values(SCHEDULE_KIND_DEFS).flatMap((def) =>
      def.element?.otherKind ? [[def.kind, def.element.otherKind]] : [],
    ),
  )

// ── Places, rejections, exclusions ───────────────────────────────────────────────────────────

const centre = (box: PdfBox) => ({ x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 })
const holds = (box: PdfBox, p: { x: number; y: number }, slack = 0) =>
  p.x >= box.minX - slack &&
  p.x <= box.maxX + slack &&
  p.y >= box.minY - slack &&
  p.y <= box.maxY + slack
const mmBox = (box: FindingBox): PdfBox => ({
  minX: box.x / PT_PER_MM,
  minY: box.y / PT_PER_MM,
  maxX: (box.x + box.width) / PT_PER_MM,
  maxY: (box.y + box.height) / PT_PER_MM,
})

/** The entries rejected by a finding (a correction with a null value), as `documentId|entryId`. */
function rejectedEntries(findings: readonly SetFinding[]): Set<string> {
  const out = new Set<string>()
  for (const finding of findings)
    if (finding.kind === 'correction' && finding.field === 'entry' && finding.value === null)
      out.add(`${finding.entry.documentId}|${finding.entry.entryId}`)
  return out
}

/** Whether a place falls in an exclusion's scope. */
function excludedBy(
  exclusion: ExclusionFinding,
  place: { documentId: string; pageId: string | null; atMm: { x: number; y: number } | null },
  views: ReadonlyMap<string, IndexedView>,
): boolean {
  const scope = exclusion.scope
  // A whole-set exclusion names no place: it is a note on the set, never a blanket.
  if (!scope.documentId) return false
  if (scope.documentId !== place.documentId) return false
  if (!scope.pageId) return true
  if (scope.pageId !== place.pageId) return false
  if (scope.viewId) {
    const view = views.get(`${place.documentId}|${scope.viewId}`)
    if (view && place.atMm && !holds(view.boxMm, place.atMm)) return false
  }
  if (scope.region && place.atMm && !holds(mmBox(scope.region), place.atMm)) return false
  return true
}

/** An exclusion with its place in the findings (the first recorded is the one named). */
interface Ranked {
  exclusion: ExclusionFinding
  order: number
}

/** The set's rejections and exclusions over its indexes: what is left out. */
export class IndexScope {
  private readonly rejected: Set<string>
  /**
   * The exclusions by document: those over the whole document, and those of each page, each in
   * the order recorded (a place is only ever in the scope of its document's).
   */
  private readonly exclusions = new Map<
    string,
    { whole: Ranked[]; byPage: Map<string, Ranked[]> }
  >()
  private readonly views = new Map<string, IndexedView>()

  constructor(indexes: readonly DocumentIndex[], findings: readonly SetFinding[]) {
    this.rejected = rejectedEntries(findings)
    findings.forEach((finding, order) => {
      // A whole-set exclusion names no place: it is a note on the set, never a blanket.
      if (finding.kind !== 'exclusion' || !finding.scope.documentId) return
      let byDocument = this.exclusions.get(finding.scope.documentId)
      if (!byDocument) {
        byDocument = { whole: [], byPage: new Map() }
        this.exclusions.set(finding.scope.documentId, byDocument)
      }
      const ranked = { exclusion: finding, order }
      if (!finding.scope.pageId) byDocument.whole.push(ranked)
      else {
        const list = byDocument.byPage.get(finding.scope.pageId)
        if (list) list.push(ranked)
        else byDocument.byPage.set(finding.scope.pageId, [ranked])
      }
    })
    for (const index of indexes)
      for (const sheet of index.sheets ?? [])
        for (const view of sheet.views ?? [])
          this.views.set(`${index.documentId}|${view.entryId}`, view)
  }

  isRejected(documentId: string, entryId: string): boolean {
    return this.rejected.has(`${documentId}|${entryId}`)
  }

  /** The exclusion whose scope holds the place, or null. */
  exclusionAt(place: {
    documentId: string
    pageId: string | null
    atMm: { x: number; y: number } | null
  }): ExclusionFinding | null {
    const byDocument = this.exclusions.get(place.documentId)
    if (!byDocument) return null
    // The first recorded of the document's that holds the place, as a scan of every finding finds.
    const whole = byDocument.whole[0]
    const onPage = place.pageId
      ? byDocument.byPage
          .get(place.pageId)
          ?.find((ranked) => excludedBy(ranked.exclusion, place, this.views))
      : undefined
    const first = whole && (!onPage || whole.order < onPage.order) ? whole : onPage
    return first?.exclusion ?? null
  }

  leftOut(documentId: string, entryId: string, pageId: string, atMm: { x: number; y: number }) {
    return this.isRejected(documentId, entryId) || !!this.exclusionAt({ documentId, pageId, atMm })
  }
}

// ── Computed once per reading ────────────────────────────────────────────────────────────────

/**
 * The schedules, elements and checks last computed for one list of indexes and findings: the panel
 * and the page overlay ask for the same ones, and a list read again unchanged is the same list
 * (`DocumentIndexReader`), so they are computed once. Only calls that leave the optional arguments
 * to their defaults (or pass what was computed here) are served.
 */
interface Computed {
  findings: readonly SetFinding[]
  schedules?: IndexSchedule[]
  elements?: DrawingElement[]
  checks?: IndexCheck[]
}
const computed = new WeakMap<readonly DocumentIndex[], Computed>()
function computedFor(indexes: readonly DocumentIndex[], findings: readonly SetFinding[]) {
  let found = computed.get(indexes)
  if (!found || found.findings !== findings) {
    found = { findings }
    computed.set(indexes, found)
  }
  return found
}

// ── Schedules ────────────────────────────────────────────────────────────────────────────────

export interface IndexSchedule {
  documentId: string
  documentName: string
  table: IndexedTable
  /** Where the kind comes from: the drawing's guess, or a finding. */
  kindSource: 'read' | 'finding'
  reading: ScheduleReading
  /** The element kind its rows are; null for reference and meta kinds (finish, drawing list). */
  elementKind: ElementKind | null
  /** The discipline of its sheet (`disciplineOf`, its designator's), or null. */
  discipline: string | null
  /** The name of an `other` element kind (slab, pile). */
  otherKind?: string
  /** Its kind's role in the registry. */
  role: ScheduleRole
  /**
   * The table this one continues: an untitled table (or one titled "CONT.") whose headers are those
   * of a schedule of the same document, read as that schedule's kind.
   */
  continues?: string
}

/** The element kind, its name and role of a schedule kind. */
const scheduleKindOf = (kind: ScheduleKind) => {
  const otherKind = OTHER_KIND_OF_SCHEDULE[kind]
  return {
    elementKind: ELEMENT_KIND_OF_SCHEDULE[kind] ?? null,
    ...(otherKind ? { otherKind } : {}),
    role: SCHEDULE_KIND_DEFS[kind].role,
  }
}

/** A table's title saying it continues another ("DOOR SCHEDULE (CONT.)"). */
const CONTINUED_TITLE = /\bCONT(\.|'D|INUED)?(?=$|[\s)])/i

/** The tables' `kind` and `keyColumn` classifications (the last recorded wins), by entry. */
function classifications(
  findings: readonly SetFinding[],
): Map<string, { kind?: string; keyColumn?: string }> {
  const out = new Map<string, { kind?: string; keyColumn?: string }>()
  for (const finding of findings)
    if (
      finding.kind === 'classification' &&
      (finding.field === 'kind' || finding.field === 'keyColumn')
    ) {
      const key = `${finding.entry.documentId}|${finding.entry.entryId}`
      const known = out.get(key) ?? {}
      known[finding.field] = finding.value
      out.set(key, known)
    }
  return out
}

/** The schedules of the set's indexed PDFs (see the file comment). */
export function indexSchedules(
  indexes: readonly DocumentIndex[],
  findings: readonly SetFinding[],
): IndexSchedule[] {
  const memo = computedFor(indexes, findings)
  memo.schedules ??= readSchedules(indexes, findings)
  return memo.schedules
}

function readSchedules(
  indexes: readonly DocumentIndex[],
  findings: readonly SetFinding[],
): IndexSchedule[] {
  const rejected = rejectedEntries(findings)
  const classified = classifications(findings)
  const out: IndexSchedule[] = []
  for (const index of indexes) {
    const sheets = sheetsByPage(index)
    // The document's unit default, derived from its tables (never saved).
    const unit = documentUnitOf(index.tables)
    // The schedules by their headers, and the untitled tables that may continue one.
    const byHeaders = new Map<string, IndexSchedule>()
    const untitled: { table: IndexedTable; key: string; keyColumn: string | null }[] = []
    for (const table of index.tables) {
      if (rejected.has(`${index.documentId}|${table.entryId}`)) continue
      const known = classified.get(`${index.documentId}|${table.entryId}`)
      const kind = known?.kind || null
      const keyColumn = known?.keyColumn || null
      const reading = readSchedule(table.title, table.rows, {
        ...(kind ? { kind } : {}),
        ...(keyColumn ? { keyColumn } : {}),
        unit,
      })
      const key = headersKey(reading.headers)
      if (!kind && (reading.kind === 'generic' || reading.confidence === 'low')) {
        if (key && (!table.title || CONTINUED_TITLE.test(table.title)))
          untitled.push({ table, key, keyColumn })
        continue
      }
      if (reading.kind === 'generic') continue
      const schedule: IndexSchedule = {
        documentId: index.documentId,
        documentName: index.name,
        table,
        kindSource: kind ? 'finding' : 'read',
        reading,
        discipline: designatorOf(sheets.get(table.pageId)),
        ...scheduleKindOf(reading.kind),
      }
      out.push(schedule)
      if (key && !byHeaders.has(key)) byHeaders.set(key, schedule)
    }
    // A continued schedule: the kind and key column of the schedule whose headers it repeats.
    for (const { table, key, keyColumn } of untitled) {
      const first = byHeaders.get(key)
      if (!first) continue
      const reading = readSchedule(table.title, table.rows, {
        kind: first.reading.kind,
        keyColumn: keyColumn ?? first.reading.keyColumn ?? undefined,
        unit,
      })
      out.push({
        ...first,
        table,
        kindSource: 'read',
        reading: { ...reading, confidence: 'medium' },
        discipline: designatorOf(sheets.get(table.pageId)),
        continues: first.table.entryId,
      })
    }
  }
  return out
}

/** The sheets of an index by page id. */
function sheetsByPage(index: DocumentIndex): Map<string, IndexedSheet> {
  return new Map((index.sheets ?? []).map((sheet) => [sheet.pageId, sheet]))
}

// ── Elements ─────────────────────────────────────────────────────────────────────────────────

export interface DrawingOccurrence {
  documentId: string
  pageId: string
  /** Page mm. */
  atMm: { x: number; y: number }
  /** The tag (`tag:…`) and its text, when found from a tag. */
  tagId?: string
  text?: string
  boxMm?: PdfBox
  /** The shape it tags (shapes pass) and the tag's symbol. */
  shape?: IndexedPageShape
  symbol?: string
  /** A markup counting it (from an element finding). */
  markupId?: string
  /** The scale of the view (else the sheet) the tag is in, as written: counted once per scale. */
  scale?: string
  /** The tag's reading direction, degrees counterclockwise, when not 0: a turned beam tag. */
  angleDeg?: number
  /**
   * RY7: the tag read as a stack of boxes: the column type over it and the top of footing
   * elevation under it (`C-A` / `F8` / `199'-6"`).
   */
  stack?: TagStack
  /** Read from the drawing (a candidate), or saved in the element finding. */
  from: 'tag' | 'finding'
}

export interface DrawingElement {
  /** `kind|MARK` folded: unique. */
  key: string
  elementKind: ElementKind
  otherKind?: string
  mark: string
  /** The schedule row it comes from, when one lists it. */
  schedule: {
    documentId: string
    tableEntryId: string
    pageId: string
    title: string | null
    row: ScheduleRow | null
    /** A column schedule's segments of this mark. */
    segments?: NonNullable<ScheduleReading['columns']>
    /** The schedule's kind (its measures and checks come from the kind registry). */
    kind?: ScheduleKind
  } | null
  occurrences: DrawingOccurrence[]
  /** The schedule's quantity for the row, when it has one. */
  quantity?: number
  /** The element finding (Q4: the agent's until the user confirms), or null: a candidate. */
  finding: ElementFinding | null
  status: 'candidate' | 'agent' | 'confirmed'
}

interface TagHit {
  documentId: string
  tag: IndexedMark
  link: IndexedTagLink | undefined
  shape: IndexedPageShape | undefined
  /** Its sheet's discipline. */
  discipline: string | null
  /** The kind and scale of the smallest view holding it (null when none, or views unread). */
  viewKind: ViewKind | null
  scale: string | null
  /** A weak tag with no symbol where the shapes pass read its page (a room number). */
  bare: boolean
}

/** `items` by their page id, in order. */
function byPage<T extends { pageId: string }>(items: readonly T[]): Map<string, T[]> {
  const out = new Map<string, T[]>()
  for (const item of items) {
    const list = out.get(item.pageId)
    if (list) list.push(item)
    else out.set(item.pageId, [item])
  }
  return out
}

/** The smallest of `views` holding `p`. */
export function viewAt(
  views: readonly IndexedView[] | null | undefined,
  p: { x: number; y: number },
) {
  let best: IndexedView | null = null
  let bestArea = Infinity
  for (const view of views ?? []) {
    if (!holds(view.boxMm, p)) continue
    const area = (view.boxMm.maxX - view.boxMm.minX) * (view.boxMm.maxY - view.boxMm.minY)
    if (area < bestArea) {
      best = view
      bestArea = area
    }
  }
  return best
}

/** Views whose tags are no occurrences: the element is drawn again there, not placed. */
const NOT_PLACED: ReadonlySet<ViewKind> = new Set([
  'elevation',
  'section',
  'detail',
  'schedule',
  'legend',
])

/**
 * A view's kind for placing tags. A view that is the sheet itself (named by the sheet's title)
 * says only what the sheet holds besides its plans: a "COLUMN SCHEDULE AND DETAILS" sheet carries
 * the key plan its tags are on, so such a view leaves out tags only when it names no plan and is
 * an elevation, section or detail sheet.
 */
function placedKind(view: IndexedView, sheet: IndexedSheet): ViewKind {
  const wholeSheet = !!view.title && view.title === sheet.title
  if (!wholeSheet) return view.kind
  if (view.kind === 'schedule' || view.kind === 'legend') return 'other'
  return /\bPLANS?\b/i.test(view.title ?? '') ? 'plan' : view.kind
}

/**
 * Whether a tag can be an element of a schedule of `discipline` (see the file comment): on a sheet
 * of its discipline, in no elevation, section, detail, schedule or legend view, and a weak tag
 * only with a symbol where that is known.
 */
/**
 * The discipline a sheet's schedules and tags are matched by: its UDS designator's (general,
 * interiors, …: `IndexedSheet.designator`), else its discipline on the one list.
 */
const designatorOf = (sheet: IndexedSheet | undefined): string | null =>
  sheet?.designator ?? sheet?.discipline ?? null

const placedTag = (hit: TagHit, discipline: string | null) =>
  !hit.bare &&
  !(hit.viewKind && NOT_PLACED.has(hit.viewKind)) &&
  disciplinesMeet(discipline, hit.discipline)

/**
 * Whether a table holds a schedule's own marks (RY7): one of `schedules`, or a table with a key
 * column (`keyColumnOf`: a MARK, TAG or SYM. header, or a column of marks). Another table (tag
 * boxes stacked over an elevation read as a one-column table) leaves its tags on the plan.
 */
function scheduleTables(index: DocumentIndex, schedules: readonly IndexSchedule[]): IndexedTable[] {
  const listed = new Set(
    schedules
      .filter((schedule) => schedule.documentId === index.documentId)
      .map((schedule) => schedule.table.entryId),
  )
  return index.tables.filter((table) => {
    if (listed.has(table.entryId)) return true
    const { headers, headerRows } = headersOf(table.rows)
    return keyColumnOf(headers, table.rows.slice(headerRows)) >= 0
  })
}

/** The tags of the indexes by folded text, without rejected, excluded and schedule-held ones. */
function tagsByMark(
  indexes: readonly DocumentIndex[],
  scope: IndexScope,
  schedules: readonly IndexSchedule[],
): Map<string, TagHit[]> {
  const byMark = new Map<string, TagHit[]>()
  for (const index of indexes) {
    const shapes = new Map(index.shapes.map((shape) => [shape.entryId, shape]))
    const tables = byPage(scheduleTables(index, schedules))
    const sheets = sheetsByPage(index)
    const shapePages = new Set(index.shapePages)
    for (const tag of index.tags) {
      const at = centre(tag.boxMm)
      if (scope.leftOut(index.documentId, tag.entryId, tag.pageId, at)) continue
      // A mark inside a schedule is the schedule's own text.
      if (tables.get(tag.pageId)?.some((table) => holds(table.boxMm, at))) continue
      const link = index.tagLinks[tag.entryId]
      const shape = link?.shapeId ? shapes.get(link.shapeId) : undefined
      const sheet = sheets.get(tag.pageId)
      const view = viewAt(sheet?.views, at)
      const viewKind = view ? placedKind(view, sheet!) : null
      const key = foldMark(tag.text)
      const list = byMark.get(key)
      const hit: TagHit = {
        documentId: index.documentId,
        tag,
        link,
        shape,
        discipline: designatorOf(sheet),
        viewKind,
        scale: view?.scale ?? sheet?.scale ?? null,
        bare: !!tag.weak && shapePages.has(tag.pageId) && (!link || link.symbol === 'none'),
      }
      if (list) list.push(hit)
      else byMark.set(key, [hit])
    }
  }
  return byMark
}

const occurrenceOfTag = (hit: TagHit): DrawingOccurrence => ({
  documentId: hit.documentId,
  pageId: hit.tag.pageId,
  atMm: hit.shape ? centre(hit.shape.boxMm) : centre(hit.tag.boxMm),
  tagId: hit.tag.entryId,
  text: hit.tag.text,
  boxMm: hit.tag.boxMm,
  ...(hit.shape ? { shape: hit.shape } : {}),
  ...(hit.link && hit.link.symbol !== 'none' ? { symbol: hit.link.symbol } : {}),
  ...(hit.scale ? { scale: hit.scale } : {}),
  ...(hit.tag.angleDeg ? { angleDeg: hit.tag.angleDeg } : {}),
  ...(hit.tag.stack ? { stack: hit.tag.stack } : {}),
  from: 'tag',
})

/**
 * The tags an element counts: its tag occurrences once across views of different scales (a plan
 * and its key plan, or its enlarged plan, show the same elements), as the most of any one scale.
 * Views of the same scale add up (a plan split over several sheets).
 */
export function countedTags(element: Pick<DrawingElement, 'occurrences'>): number {
  const byScale = new Map<string, number>()
  for (const occurrence of element.occurrences)
    if (occurrence.from === 'tag') {
      const scale = occurrence.scale ?? ''
      byScale.set(scale, (byScale.get(scale) ?? 0) + 1)
    }
  return Math.max(0, ...byScale.values())
}

const elementKey = (kind: string, mark: string) => `${kind}|${foldMark(mark)}`

/** The elements of the set (see the file comment), by kind then mark. */
export function drawingElements(
  indexes: readonly DocumentIndex[],
  findings: readonly SetFinding[],
  schedules: readonly IndexSchedule[] = indexSchedules(indexes, findings),
): DrawingElement[] {
  const memo = computedFor(indexes, findings)
  if (schedules !== memo.schedules) return elementsOf(indexes, findings, schedules)
  memo.elements ??= elementsOf(indexes, findings, schedules)
  return memo.elements
}

function elementsOf(
  indexes: readonly DocumentIndex[],
  findings: readonly SetFinding[],
  schedules: readonly IndexSchedule[],
): DrawingElement[] {
  const scope = new IndexScope(indexes, findings)
  const tags = tagsByMark(indexes, scope, schedules)
  const elements = new Map<string, DrawingElement>()
  for (const schedule of schedules) {
    if (!schedule.elementKind) continue
    const { reading } = schedule
    // The first row of each mark, and a column schedule's segments by mark.
    const rows = new Map<string, ScheduleRow>()
    for (const item of reading.rows) if (!rows.has(item.mark)) rows.set(item.mark, item)
    const segments = new Map<string, NonNullable<ScheduleReading['columns']>>()
    for (const entry of reading.columns ?? []) {
      const list = segments.get(entry.mark)
      if (list) list.push(entry)
      else segments.set(entry.mark, [entry])
    }
    for (const mark of scheduleMarks(reading)) {
      const kindKey =
        schedule.elementKind === 'other'
          ? `other:${schedule.otherKind ?? ''}`
          : schedule.elementKind
      const key = elementKey(kindKey, mark)
      if (elements.has(key)) continue
      const row = rows.get(mark) ?? null
      const hits = (tags.get(foldMark(mark)) ?? []).filter((hit) =>
        placedTag(hit, schedule.discipline),
      )
      elements.set(key, {
        key,
        elementKind: schedule.elementKind,
        ...(schedule.otherKind ? { otherKind: schedule.otherKind } : {}),
        mark,
        schedule: {
          documentId: schedule.documentId,
          tableEntryId: schedule.table.entryId,
          pageId: schedule.table.pageId,
          title: schedule.table.title,
          row,
          ...(reading.columns ? { segments: segments.get(mark) ?? [] } : {}),
          kind: reading.kind,
        },
        occurrences: hits.map(occurrenceOfTag),
        ...(row?.quantity !== undefined ? { quantity: row.quantity } : {}),
        finding: null,
        status: 'candidate',
      })
    }
  }
  for (const finding of findings) {
    if (finding.kind !== 'element') continue
    const kindName =
      finding.elementKind === 'other' ? `other:${finding.otherKind ?? ''}` : finding.elementKind
    const key = elementKey(kindName, finding.mark)
    const saved: DrawingOccurrence[] = finding.occurrences.map((occurrence) => ({
      documentId: occurrence.documentId,
      pageId: occurrence.pageId,
      atMm: { x: occurrence.at.x / PT_PER_MM, y: occurrence.at.y / PT_PER_MM },
      ...(occurrence.tagId ? { tagId: occurrence.tagId } : {}),
      ...(occurrence.markupId ? { markupId: occurrence.markupId } : {}),
      from: 'finding' as const,
    }))
    const known = elements.get(key)
    const status = isAgentFinding(finding) ? 'agent' : 'confirmed'
    if (known && !known.finding) {
      // By page and tag (R9: a tag's entry id repeats on twin sheet files).
      const savedTags = new Set(
        saved.flatMap((item) => (item.tagId ? [pageEntryKey(item.pageId, item.tagId)] : [])),
      )
      known.occurrences = [
        ...saved,
        ...known.occurrences.filter(
          (item) => !item.tagId || !savedTags.has(pageEntryKey(item.pageId, item.tagId)),
        ),
      ]
      known.finding = finding
      known.status = status
      continue
    }
    if (known) continue
    elements.set(key, {
      key,
      elementKind: finding.elementKind,
      ...(finding.otherKind ? { otherKind: finding.otherKind } : {}),
      mark: finding.mark,
      schedule: null,
      occurrences: saved,
      finding,
      status,
    })
  }
  return [...elements.values()].sort(
    (a, b) =>
      a.elementKind.localeCompare(b.elementKind) ||
      a.mark.localeCompare(b.mark, undefined, { numeric: true }),
  )
}

// ── Checks ───────────────────────────────────────────────────────────────────────────────────

export const INDEX_CHECK_KINDS = [
  'untagged-row',
  'unscheduled-tag',
  'untagged-shape',
  'count-differs',
  'count-off-shape',
  'drawing-list',
  // A region callout that closes no region.
  'callout-without-region',
  // Levels and grids across the set (`./level-checks.ts`).
  'grid-spacing',
  'grid-missing',
  'level-elevation',
  'view-without-level',
  'level-missing-discipline',
  'column-stack',
  // RY20: a reference naming a sheet (or a series) the project does not have (`./reference-checks.ts`).
  'unresolved-reference',
] as const
export type IndexCheckKind = (typeof INDEX_CHECK_KINDS)[number]

export interface IndexCheck {
  /** Stable for the same drawing reading: its kind and what it is about. */
  id: string
  kind: IndexCheckKind
  text: string
  documentId: string
  pageId: string | null
  atMm: { x: number; y: number } | null
  boxMm: PdfBox | null
  elementKind?: ElementKind
  mark?: string
  /** The derived entries it names (a table, a tag, a shape). */
  entryIds: string[]
  markupId?: string
}

/** A count markup point this close to a shape's box counts as on it, paper mm (`countPointsOffShape`). */
export { COUNT_ON_SHAPE_MM }

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
const kindName = (kind: ElementKind) => capital(kind.replace('-', ' '))
/** An element's kind as the checks name it: an `other` kind by its name ("Pile P3"). */
const elementName = (element: Pick<DrawingElement, 'elementKind' | 'otherKind'>) =>
  element.elementKind === 'other' && element.otherKind
    ? capital(element.otherKind)
    : kindName(element.elementKind)
/** Whether an element's schedule rows are elements tagged on the plans (registry roles). */
const tagged = (element: DrawingElement) => {
  const def = SCHEDULE_KIND_DEFS[element.schedule?.kind ?? 'generic']
  return !element.schedule?.kind || (def.role === 'element' && def.tagged !== false)
}

/** The marks' family: their letters before the digits ("C" of C1 to C12), when most share one. */
function markFamily(marks: readonly string[]): string | null {
  const prefixes = marks.map((mark) => /^([A-Z]+)-?\d/.exec(foldMark(mark))?.[1] ?? '')
  const counts = new Map<string, number>()
  for (const prefix of prefixes) if (prefix) counts.set(prefix, (counts.get(prefix) ?? 0) + 1)
  const [best] = [...counts].sort((a, b) => b[1] - a[1])
  return best && best[1] >= 0.6 * marks.length ? best[0] : null
}

/** The checks of the set (see the file comment). */
export function indexChecks(
  indexes: readonly DocumentIndex[],
  findings: readonly SetFinding[],
  schedules: readonly IndexSchedule[] = indexSchedules(indexes, findings),
  elements: readonly DrawingElement[] = drawingElements(indexes, findings, schedules),
): IndexCheck[] {
  const memo = computedFor(indexes, findings)
  if (schedules !== memo.schedules || elements !== memo.elements)
    return checksOf(indexes, findings, schedules, elements)
  memo.checks ??= checksOf(indexes, findings, schedules, elements)
  return memo.checks
}

function checksOf(
  indexes: readonly DocumentIndex[],
  findings: readonly SetFinding[],
  schedules: readonly IndexSchedule[],
  elements: readonly DrawingElement[],
): IndexCheck[] {
  const scope = new IndexScope(indexes, findings)
  const checks: IndexCheck[] = []
  const add = (check: IndexCheck) => {
    if (scope.exclusionAt(check)) return
    checks.push(check)
  }
  const indexedPages = indexes.reduce((n, index) => n + (index.sheets?.length ?? 0), 0)
  const tags = tagsByMark(indexes, scope, schedules)

  // The tables by document and entry, the first of each.
  const tables = new Map<string, IndexedTable>()
  const firstIndex = new Set<string>()
  for (const index of indexes) {
    if (firstIndex.has(index.documentId)) continue
    firstIndex.add(index.documentId)
    for (const table of index.tables) {
      const key = `${index.documentId}|${table.entryId}`
      if (!tables.has(key)) tables.set(key, table)
    }
  }

  // Schedule rows with no tag on any indexed page (only when other pages are indexed).
  for (const element of elements) {
    const schedule = element.schedule
    // Recorded as an element (checked, or ignored): someone looked at it. Types and bar marks are
    // not tagged once per element.
    if (!schedule || element.finding || element.occurrences.length || indexedPages < 2) continue
    if (!tagged(element)) continue
    const table = tables.get(`${schedule.documentId}|${schedule.tableEntryId}`)
    add({
      id: `untagged-row:${schedule.documentId}:${schedule.tableEntryId}:${foldMark(element.mark)}`,
      kind: 'untagged-row',
      text: `${elementName(element)} ${element.mark} of ${schedule.title ?? 'the schedule'} has no tag on any indexed sheet`,
      documentId: schedule.documentId,
      pageId: schedule.pageId,
      atMm: table ? centre(table.boxMm) : null,
      boxMm: table?.boxMm ?? null,
      elementKind: element.elementKind,
      mark: element.mark,
      entryIds: [schedule.tableEntryId],
    })
  }

  // Tags of a schedule's family with no row in it, on sheets of its discipline: each tag once,
  // named against the first schedule of its family and discipline.
  const known = new Set(elements.map((element) => foldMark(element.mark)))
  // The unknown tags of each family, in the tags' order, found once for every schedule of it.
  const unknownOf = new Map<string, TagHit[]>()
  const unscheduled = new Set<string>()
  for (const schedule of schedules) {
    if (!schedule.elementKind) continue
    const marks = scheduleMarks(schedule.reading)
    const family = markFamily(marks)
    if (!family || marks.length < 2) continue
    let ofFamily = unknownOf.get(family)
    if (!ofFamily) {
      const pattern = new RegExp(`^${family}-?\\d`)
      ofFamily = [...tags]
        .filter(([mark]) => !known.has(mark) && pattern.test(mark))
        .flatMap(([, hits]) => hits.filter((hit) => !hit.tag.weak))
      unknownOf.set(family, ofFamily)
    }
    for (const hit of ofFamily) {
      if (!placedTag(hit, schedule.discipline)) continue
      const id = `unscheduled-tag:${hit.documentId}:${hit.tag.entryId}`
      if (unscheduled.has(id)) continue
      unscheduled.add(id)
      add({
        id,
        kind: 'unscheduled-tag',
        text: `Tag ${hit.tag.text} is in no row of ${schedule.table.title ?? 'the schedule'}`,
        documentId: hit.documentId,
        pageId: hit.tag.pageId,
        atMm: centre(hit.tag.boxMm),
        boxMm: hit.tag.boxMm,
        elementKind: schedule.elementKind,
        mark: hit.tag.text,
        entryIds: [hit.tag.entryId],
      })
    }
  }

  // Shapes like the tagged ones with no tag: the kind of the elements whose tags claim that fill.
  for (const index of indexes) {
    if (!index.unclaimed.length) continue
    const shapes = new Map(index.shapes.map((shape) => [shape.entryId, shape]))
    const fillKinds = new Map<string, ElementKind>()
    for (const element of elements)
      for (const occurrence of element.occurrences)
        if (occurrence.documentId === index.documentId && occurrence.shape)
          fillKinds.set(`${occurrence.pageId}|${occurrence.shape.fill}`, element.elementKind)
    for (const id of index.unclaimed) {
      const shape = shapes.get(id)
      if (!shape) continue
      const at = centre(shape.boxMm)
      if (scope.leftOut(index.documentId, id, shape.pageId, at)) continue
      const kind = fillKinds.get(`${shape.pageId}|${shape.fill}`)
      add({
        id: `untagged-shape:${index.documentId}:${id}`,
        kind: 'untagged-shape',
        text: kind
          ? `${kindName(kind)}-like shape with no tag`
          : 'Shape like the tagged ones with no tag',
        documentId: index.documentId,
        pageId: shape.pageId,
        atMm: at,
        boxMm: shape.boxMm,
        ...(kind ? { elementKind: kind } : {}),
        entryIds: [id],
      })
    }
  }

  // Tag counts that differ from the schedule's quantity.
  for (const element of elements) {
    if (element.quantity === undefined || !element.schedule || !tagged(element)) continue
    const count = countedTags(element)
    if (!count || count === element.quantity) continue
    add({
      id: `count-differs:${element.schedule.documentId}:${element.schedule.tableEntryId}:${foldMark(element.mark)}`,
      kind: 'count-differs',
      text: `${elementName(element)} ${element.mark}: ${count} tagged, the schedule says ${element.quantity}`,
      documentId: element.schedule.documentId,
      pageId: element.schedule.pageId,
      atMm: null,
      boxMm: null,
      elementKind: element.elementKind,
      mark: element.mark,
      entryIds: [element.schedule.tableEntryId],
    })
  }

  // Count points with no shape under them, where the markup's other points sit on shapes.
  for (const index of indexes) {
    const pages = new Set(index.shapePages)
    const shapesByPage = index.counts.length ? byPage(index.shapes) : null
    for (const count of index.counts) {
      if (!pages.has(count.pageId)) continue
      const shapes = shapesByPage?.get(count.pageId) ?? []
      const onShape = (p: { x: number; y: number }) =>
        shapes.some((shape) => holds(shape.boxMm, p, COUNT_ON_SHAPE_MM))
      for (const i of countPointsOffShape(count.points, onShape)) {
        const point = count.points[i]
        add({
          id: `count-off-shape:${index.documentId}:${count.markupId}:${i}`,
          kind: 'count-off-shape',
          text: `Point ${i + 1} of count “${count.subject}” has no shape under it`,
          documentId: index.documentId,
          pageId: count.pageId,
          atMm: point,
          boxMm: null,
          entryIds: [],
          markupId: count.markupId,
        })
      }
    }
  }
  // The drawing list against the sheets found (meta kinds).
  for (const check of drawingListChecks(indexes, schedules)) add(check)
  // Region callouts without a region.
  for (const check of regionChecks(indexes, findings)) add(check)
  return checks
}

/**
 * The drawing lists of the set against its sheet index (`../drawing/drawing-list.ts`): a listed
 * sheet no PDF of the set has (at the list), a sheet of a listed series the list leaves out and a
 * title that differs (at the sheet's title block).
 */
function drawingListChecks(
  indexes: readonly DocumentIndex[],
  schedules: readonly IndexSchedule[],
): IndexCheck[] {
  const lists = schedules.filter((schedule) => schedule.reading.kind === 'drawing-list')
  if (!lists.length) return []
  const sheets = indexes.flatMap((index) =>
    (index.sheets ?? []).flatMap((sheet) =>
      sheet.sheetNumber
        ? [
            {
              documentId: index.documentId,
              pageId: sheet.pageId,
              number: sheet.sheetNumber,
              title: sheet.title,
              box: sheet.titleBlockMm,
            },
          ]
        : [],
    ),
  )
  const rows = lists.flatMap((schedule) =>
    drawingListRows(schedule.reading).map((row) => ({ ...row, schedule })),
  )
  const checks: IndexCheck[] = []
  for (const issue of drawingListIssues(rows, sheets)) {
    if (issue.kind === 'missing') {
      const { schedule } = rows.find((row) => row === issue.row) ?? rows[0]
      checks.push({
        id: `drawing-list:${schedule.documentId}:${schedule.table.entryId}:${foldSheetNumber(issue.row.number)}`,
        kind: 'drawing-list',
        text: `Sheet ${issue.row.number} of ${schedule.table.title ?? 'the drawing list'} is in no PDF of the project`,
        documentId: schedule.documentId,
        pageId: schedule.table.pageId,
        atMm: centre(schedule.table.boxMm),
        boxMm: schedule.table.boxMm,
        mark: issue.row.number,
        entryIds: [schedule.table.entryId],
      })
      continue
    }
    const sheet = sheets.find(
      (item) => item.pageId === issue.sheet.pageId && item.documentId === issue.sheet.documentId,
    )
    const text =
      issue.kind === 'unlisted'
        ? `Sheet ${issue.sheet.number} is not in the drawing list`
        : `Sheet ${issue.sheet.number} is “${issue.sheet.title}”; the drawing list says “${issue.row.title}”`
    checks.push({
      id: `drawing-list:${issue.sheet.documentId}:${issue.sheet.pageId}:${issue.kind}`,
      kind: 'drawing-list',
      text,
      documentId: issue.sheet.documentId,
      pageId: issue.sheet.pageId,
      atMm: sheet?.box ? centre(sheet.box) : null,
      boxMm: sheet?.box ?? null,
      mark: issue.sheet.number,
      entryIds: [],
    })
  }
  return checks
}
