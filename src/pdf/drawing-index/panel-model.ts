/**
 * The Drawing index panel's model: what each tab lists, read from the documents' stored index
 * (`./index-view.ts`) and the set's findings (`src/persistence/set-findings.ts`), and the panel's
 * edits as pure changes of the findings. Pure: no storage, no React.
 *
 * Every row says where its value comes from (`source`: the drawing, OCR, the agent, the user) and
 * how sure it is; a value the agent wrote reads "Agent" until the user confirms it (Q4), and the
 * user can confirm a whole tab at once. The panel's edits are findings, never changes of the
 * derived index: setting a table's kind or key column, a sheet's discipline or a view's level is a
 * classification (written by the user, so confirmed); rejecting an entry is a correction with a
 * null value ("not what it seems", left out of checks); confirming marks agent findings checked.
 *
 * From `DI-3` the Tables tab shows the kind and key column guessed from the table's title and
 * headers as the drawing's reading; the Elements tab lists the elements put together from the
 * schedules and tags (`./elements.ts`), candidates the user records with one click beside the
 * element findings; and the Issues tab lists the checks beside the detached findings. Ignoring a
 * check is a finding too: an exclusion over its place, or for a schedule row without a tag the
 * element recorded as it stands.
 *
 * From `LG-1` the Sheets tab's rows carry the view tags (`./view-tags.ts`: discipline on the one
 * list, level, aspect, coverage, grid range), with filters over them (`filterSheetRows`), and a
 * classification of a sheet or view is written against the register sheet as well as the entry
 * (`classifyEntry`'s target), so a new revision of the sheet inherits it.
 */
import {
  addFindings,
  type ClassificationField,
  type ClassificationFinding,
  type ClassifiedEntry,
  type CorrectionFinding,
  confirmFindings,
  deleteFindings,
  type ElementFinding,
  editFindings,
  type FindingAttachment,
  type FindingBox,
  type FindingEntryRef,
  type FindingInput,
  type FindingScope,
  type FindingSource,
  isAgentFinding,
  type FitFinding,
  type NoteFinding,
  type SetFinding,
} from '../../persistence/set-findings'
import type { PdfBox } from '../../integrations/pdf'
import { SET_DISCIPLINE_LABELS, isSetDiscipline } from '../../persistence/set-disciplines'
import type { SetSheetToSheetLink } from '../../persistence/set-findings'
import { aspectName, BUILT_IN_ASPECTS } from './aspects'
import type { PlanType } from './passes'
import {
  readViewTags,
  sheetTargetOf,
  TagFindings,
  type TagValue,
  type ViewTagContext,
  viewTarget,
} from './view-tags'
import { type LinkedMeasurement, linkedMeasurements, linkedOverlayItems } from './linked-sheets'
import { guessScheduleKind, headersOf, keyColumnOf, SCHEDULE_KINDS } from '../drawing/schedule'
import { isScheduleKind, SCHEDULE_KIND_DEFS } from '../drawing/schedule-kinds'
import { type DrawingElement, drawingElements, type IndexCheck, indexChecks } from './elements'
import type {
  DocumentIndex,
  IndexConfidence,
  IndexedSheet,
  IndexedTable,
  IndexedView,
} from './index-view'

export const DRAWING_INDEX_TABS = [
  'sheets',
  'levels',
  'links',
  'tables',
  'elements',
  'notes',
  'issues',
] as const
export type DrawingIndexTab = (typeof DRAWING_INDEX_TABS)[number]
export const DRAWING_INDEX_TAB_NAMES: Readonly<Record<DrawingIndexTab, string>> = {
  sheets: 'Sheets',
  // The project level list: levels with their views, Confirm all.
  levels: 'Levels',
  // The sheet-to-sheet links: a tab of their own, so each tab shows one table.
  links: 'Links',
  tables: 'Tables',
  elements: 'Elements',
  notes: 'Notes',
  issues: 'Issues',
}

/** Table kinds (the plan's list, "What the index holds": tables; `../drawing/schedule.ts`). */
export const TABLE_KINDS = SCHEDULE_KINDS
export type TableKind = (typeof TABLE_KINDS)[number]

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** "Door schedule", "Generic table" (the kind registry's names); an unknown kind as written. */
export const tableKindName = (kind: string): string =>
  isScheduleKind(kind) ? SCHEDULE_KIND_DEFS[kind].name : kind

/** "Fire protection" (`SET_DISCIPLINE_LABELS`); a classification of another text as written. */
export const disciplineName = (discipline: string): string =>
  isSetDiscipline(discipline) ? SET_DISCIPLINE_LABELS[discipline] : capital(discipline)

/** A plan type's name. */
export const PLAN_TYPE_NAMES: Readonly<Record<PlanType, string>> = {
  floor: 'Floor plan',
  framing: 'Framing plan',
  foundation: 'Foundation plan',
  rcp: 'Ceiling plan',
  finish: 'Finish plan',
  roof: 'Roof plan',
  enlarged: 'Enlarged plan',
  key: 'Key plan',
}

/** A view's kind in words: its plan type's name ("Framing plan"), else its kind's ("Section"). */
export const viewKindName = (view: Pick<IndexedView, 'kind' | 'planType'>): string =>
  view.planType ? PLAN_TYPE_NAMES[view.planType] : capital(view.kind)

/** A coverage's name. */
export const COVERAGE_NAMES: Readonly<Record<string, string>> = {
  overall: 'Overall',
  partial: 'Partial',
}

/** Header texts that name a schedule's key column, in order of preference. */
const KEY_HEADERS = /^(mark|tag|no\.?|number|type|id)$/i

// ── Provenance ───────────────────────────────────────────────────────────────────────────────

/** How a row's value is known. */
export type RowStatus = 'read' | 'agent' | 'confirmed' | 'rejected'

export const STATUS_NAMES: Readonly<Record<RowStatus, string>> = {
  read: 'Read',
  agent: 'Agent',
  confirmed: 'Confirmed',
  rejected: 'Rejected',
}

export const SOURCE_NAMES: Readonly<Record<FindingSource, string>> = {
  vector: 'Drawing',
  ocr: 'OCR',
  agent: 'Agent',
  user: 'User',
  model: 'Model',
}

/** A reader's confidence ("High") or a finding's ("85 %"). */
export function confidenceText(confidence: IndexConfidence | number): string {
  if (typeof confidence === 'number') return `${Math.round(confidence * 100)} %`
  return confidence === 'none' ? '–' : capital(confidence)
}

/** A finding's status: "Agent" until the user confirms it (Q4). */
export const findingStatus = (finding: SetFinding): RowStatus =>
  isAgentFinding(finding) ? 'agent' : 'confirmed'

// ── Entries and their findings ───────────────────────────────────────────────────────────────

const PT_PER_MM = 72 / 25.4

/** A box in page mm as a finding's box in PDF points. */
export const pointsBox = (box: PdfBox): FindingBox => ({
  x: box.minX * PT_PER_MM,
  y: box.minY * PT_PER_MM,
  width: (box.maxX - box.minX) * PT_PER_MM,
  height: (box.maxY - box.minY) * PT_PER_MM,
})

/** A point in PDF points as page mm. */
export const pointMm = (point: { x: number; y: number }) => ({
  x: point.x / PT_PER_MM,
  y: point.y / PT_PER_MM,
})

/** The reference a finding on an entry saves: its document, page, id and box in points. */
export const entryRef = (
  documentId: string,
  entry: { pageId: string; entryId: string; boxMm?: PdfBox | null },
): FindingEntryRef => ({
  documentId,
  pageId: entry.pageId,
  entryId: entry.entryId,
  ...(entry.boxMm ? { box: pointsBox(entry.boxMm) } : {}),
})

const sameEntry = (ref: FindingEntryRef, documentId: string, entryId: string) =>
  ref.documentId === documentId && ref.entryId === entryId

/** The classification of `field` on an entry (the last one recorded wins), or null. */
export function classificationOf(
  findings: readonly SetFinding[],
  documentId: string,
  entryId: string,
  field: ClassificationField,
): ClassificationFinding | null {
  let found: ClassificationFinding | null = null
  for (const finding of findings)
    if (
      finding.kind === 'classification' &&
      finding.field === field &&
      sameEntry(finding.entry, documentId, entryId)
    )
      found = finding
  return found
}

/** The rejection of an entry (a correction with a null value of the whole entry), or null. */
export function rejectionOf(
  findings: readonly SetFinding[],
  documentId: string,
  entryId: string,
): CorrectionFinding | null {
  return (
    findings.find(
      (finding): finding is CorrectionFinding =>
        finding.kind === 'correction' &&
        finding.field === 'entry' &&
        finding.value === null &&
        sameEntry(finding.entry, documentId, entryId),
    ) ?? null
  )
}

/** The findings that speak of an entry (classifications, corrections). */
export const findingsOnEntry = (
  findings: readonly SetFinding[],
  documentId: string,
  entryId: string,
): SetFinding[] =>
  findings.filter(
    (finding) =>
      (finding.kind === 'classification' || finding.kind === 'correction') &&
      sameEntry(finding.entry, documentId, entryId),
  )

/**
 * The findings on each entry (classifications, corrections), in order, by `documentId|entryId`:
 * built once for a list of rows, so each row's findings, rejection and classifications are looked
 * up rather than scanned for (the same answers as `findingsOnEntry`, `rejectionOf`,
 * `classificationOf`).
 */
class EntryFindings {
  private readonly byEntry = new Map<string, SetFinding[]>()
  constructor(findings: readonly SetFinding[]) {
    // A view's saved fit is one of its findings too: Agent until confirmed.
    for (const finding of findings)
      if (
        finding.kind === 'classification' ||
        finding.kind === 'correction' ||
        finding.kind === 'fit'
      ) {
        const key = `${finding.entry.documentId}|${finding.entry.entryId}`
        const list = this.byEntry.get(key)
        if (list) list.push(finding)
        else this.byEntry.set(key, [finding])
      }
  }
  on(documentId: string, entryId: string): SetFinding[] {
    return [...(this.byEntry.get(`${documentId}|${entryId}`) ?? [])]
  }
  rejection(documentId: string, entryId: string): CorrectionFinding | null {
    return rejectionOf(this.byEntry.get(`${documentId}|${entryId}`) ?? [], documentId, entryId)
  }
  classification(
    documentId: string,
    entryId: string,
    field: ClassificationField,
  ): ClassificationFinding | null {
    return classificationOf(
      this.byEntry.get(`${documentId}|${entryId}`) ?? [],
      documentId,
      entryId,
      field,
    )
  }
}

/** A value with where it comes from: the drawing's reading, or a finding over it (`TagValue`). */
export type KnownValue = TagValue

const known = (read: string | null, finding: ClassificationFinding | null): KnownValue => ({
  value: finding?.value ?? read,
  finding,
  read,
})

/** The status of an entry: rejected, else that of its findings (agent before confirmed), else read. */
function entryStatus(
  onEntry: readonly SetFinding[],
  rejected: CorrectionFinding | null,
): RowStatus {
  if (rejected) return 'rejected'
  if (onEntry.some(isAgentFinding)) return 'agent'
  return onEntry.length ? 'confirmed' : 'read'
}

/** The source shown for an entry: the newest finding's on it, else the drawing's. */
const entrySource = (onEntry: readonly SetFinding[]): FindingSource =>
  onEntry.at(-1)?.source ?? 'vector'

// ── Rows ─────────────────────────────────────────────────────────────────────────────────────

interface RowBase {
  /** Unique in its tab. */
  key: string
  documentId: string
  documentName: string
  pageId: string | null
  /** Where a click goes: a point on the page, page mm (null: the page). */
  atMm: { x: number; y: number } | null
  status: RowStatus
  source: FindingSource
  confidence: IndexConfidence | number
  /** Agent findings a Confirm on the row confirms. */
  agentFindingIds: string[]
}

export interface ViewRow extends RowBase {
  entryId: string
  view: IndexedView
  /** Its sheet's discipline (as classified), `LG-1`. */
  discipline: string | null
  level: KnownValue
  /** Plans only (null on other views). */
  aspect: KnownValue
  /** The title words that read the aspect, or null. */
  aspectWord: string | null
  coverage: KnownValue
  coverageReason: string | null
  gridRange: string | null
  /** What a classification of the view is written against (its entry, its register sheet). */
  target: ClassifiedEntry
}

export interface SheetRow extends RowBase {
  entryId: string
  sheet: IndexedSheet
  discipline: KnownValue
  views: ViewRow[]
  /** What a classification of the sheet is written against (its entry, its register sheet). */
  target: ClassifiedEntry
}

export interface TableRow extends RowBase {
  entryId: string
  table: IndexedTable
  sheetNumber: string | null
  kind: KnownValue
  keyColumn: KnownValue
  /** The header row's texts, the choices of the key column. */
  headers: string[]
  /** The table's rows under its header. */
  body: string[][]
}

export interface ElementRow extends RowBase {
  element: DrawingElement
  /** The element finding; null: a candidate read from a schedule and its tags. */
  finding: ElementFinding | null
  kindName: string
  mark: string
  occurrences: number
  sheets: string[]
  /** The schedule the row comes from, or null. */
  scheduleName: string | null
}

export interface NoteRow extends RowBase {
  finding: NoteFinding
  scope: string
}

export interface IssueRow extends RowBase {
  /** A detached finding, or null for a check. */
  finding: SetFinding | null
  /** A check of the index, or null for a detached finding. */
  check: IndexCheck | null
  text: string
  /** What is wrong, in words. */
  problem: string
  /** The paths a re-attach would set (`FindingAttachment.reattach`). */
  reattach: Record<string, string>
  /** The new boxes a re-attach writes in (`FindingAttachment.boxes`). */
  boxes: Record<string, FindingBox>
}

const centre = (box: PdfBox) => ({ x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 })

/** An orphaned finding's problem, by its reason. */
const ORPHANED_PROBLEMS: Readonly<Record<'member' | 'page', string>> = {
  member: 'Its document is no longer in the project: Locate file… or delete the finding',
  page: 'Its page is no longer in the document: edit or delete the finding',
}

const sheetName = (sheet: IndexedSheet | undefined, pageNumber: number) =>
  sheet?.sheetNumber ?? `Page ${pageNumber}`

/**
 * The Sheets tab: every sheet of every indexed document, with its views and their tags
 * (`./view-tags.ts`, read with the project's register, members and aspect list in `context`).
 */
export function sheetRows(
  indexes: readonly DocumentIndex[],
  findings: readonly SetFinding[],
  context: Omit<ViewTagContext, 'findings'> = {},
): SheetRow[] {
  const rows: SheetRow[] = []
  const onEntries = new EntryFindings(findings)
  const tags = readViewTags(indexes, { ...context, findings })
  for (const index of indexes)
    for (const sheet of index.sheets ?? []) {
      const onSheet = onEntries.on(index.documentId, sheet.entryId)
      const rejected = onEntries.rejection(index.documentId, sheet.entryId)
      const sheetTags = tags.sheet(index.documentId, sheet.entryId)
      const sheetKey = sheetTags?.sheetKey ?? null
      const views = (sheet.views ?? []).map((view): ViewRow => {
        const onView = onEntries.on(index.documentId, view.entryId)
        const viewRejected = onEntries.rejection(index.documentId, view.entryId)
        const viewTags = tags.view(index.documentId, view.entryId)
        const none = known(null, null)
        return {
          key: `${index.documentId}|${view.entryId}`,
          documentId: index.documentId,
          documentName: index.name,
          pageId: sheet.pageId,
          atMm: centre(view.boxMm),
          entryId: view.entryId,
          view,
          discipline: viewTags?.discipline ?? null,
          level: viewTags?.level ?? known(view.level, null),
          aspect: viewTags?.aspect ?? none,
          aspectWord: viewTags?.aspectWord ?? null,
          coverage: viewTags?.coverage ?? none,
          coverageReason: viewTags?.coverageReason ?? null,
          gridRange: viewTags?.gridRange ?? null,
          target: viewTarget(index.documentId, view, sheetKey),
          status: entryStatus(onView, viewRejected),
          source: entrySource(onView),
          confidence: view.confidence,
          agentFindingIds: onView.filter(isAgentFinding).map((finding) => finding.id),
        }
      })
      rows.push({
        key: `${index.documentId}|${sheet.entryId}`,
        documentId: index.documentId,
        documentName: index.name,
        pageId: sheet.pageId,
        atMm: null,
        entryId: sheet.entryId,
        sheet,
        discipline: sheetTags?.discipline ?? known(sheet.discipline, null),
        views,
        target: sheetTargetOf(index.documentId, sheet, sheetKey),
        status: entryStatus(onSheet, rejected),
        source: entrySource(onSheet),
        confidence: sheet.confidence,
        agentFindingIds: onSheet.filter(isAgentFinding).map((finding) => finding.id),
      })
    }
  return rows
}

/** The key column a schedule's headers suggest: MARK, TAG, NO., TYPE, else the first. */
export function guessKeyColumn(headers: readonly string[]): string | null {
  const named = headers.find((header) => KEY_HEADERS.test(header.trim()))
  return named ?? headers.find((header) => header.trim()) ?? null
}

/** The Tables tab: every table of every indexed document. */
export function tableRows(
  indexes: readonly DocumentIndex[],
  findings: readonly SetFinding[],
): TableRow[] {
  const rows: TableRow[] = []
  const onEntries = new EntryFindings(findings)
  for (const index of indexes) {
    const sheets = new Map((index.sheets ?? []).map((sheet) => [sheet.pageId, sheet]))
    for (const table of index.tables) {
      const onTable = onEntries.on(index.documentId, table.entryId)
      const rejected = onEntries.rejection(index.documentId, table.entryId)
      const [header = [], ...body] = table.rows
      const headers = header.map((cell) => cell.trim())
      // The drawing's reading: the kind its title or headers name, the key column found.
      const guess = guessScheduleKind(table.title, table.rows)
      const readKind = guess.confidence === 'low' ? null : guess.kind
      const schedule = headersOf(table.rows)
      const keyIndex = keyColumnOf(schedule.headers, table.rows.slice(schedule.headerRows))
      const readKey = readKind && keyIndex >= 0 ? headers[keyIndex] || null : null
      rows.push({
        key: `${index.documentId}|${table.entryId}`,
        documentId: index.documentId,
        documentName: index.name,
        pageId: table.pageId,
        atMm: centre(table.boxMm),
        entryId: table.entryId,
        table,
        sheetNumber: sheetName(sheets.get(table.pageId), table.pageNumber),
        kind: known(readKind, onEntries.classification(index.documentId, table.entryId, 'kind')),
        keyColumn: known(
          readKey,
          onEntries.classification(index.documentId, table.entryId, 'keyColumn'),
        ),
        headers,
        body,
        status: entryStatus(onTable, rejected),
        source: entrySource(onTable),
        confidence: table.confidence,
        agentFindingIds: onTable.filter(isAgentFinding).map((finding) => finding.id),
      })
    }
  }
  return rows
}

const documentNameOf = (indexes: readonly DocumentIndex[], documentId: string) =>
  indexes.find((index) => index.documentId === documentId)?.name ?? 'A PDF not open'

const sheetOfPage = (indexes: readonly DocumentIndex[], documentId: string, pageId: string) => {
  const index = indexes.find((item) => item.documentId === documentId)
  const sheet = index?.sheets?.find((item) => item.pageId === pageId)
  return sheet?.sheetNumber ?? null
}

/** `sheetOfPage` over every page of `indexes`, looked up rather than scanned for. */
function sheetsOfPages(indexes: readonly DocumentIndex[]) {
  const sheets = new Map<string, string | null>()
  const seen = new Set<string>()
  for (const index of indexes) {
    // The first index of a document answers, as `sheetOfPage` finds it.
    if (seen.has(index.documentId)) continue
    seen.add(index.documentId)
    for (const sheet of index.sheets ?? []) {
      const key = `${index.documentId}|${sheet.pageId}`
      if (!sheets.has(key)) sheets.set(key, sheet.sheetNumber ?? null)
    }
  }
  return (documentId: string, pageId: string) => sheets.get(`${documentId}|${pageId}`) ?? null
}

const findingBase = (
  finding: SetFinding,
  indexes: readonly DocumentIndex[],
  place: { documentId: string; pageId: string | null; atMm: { x: number; y: number } | null },
) => ({
  key: finding.id,
  documentId: place.documentId,
  documentName: documentNameOf(indexes, place.documentId),
  pageId: place.pageId,
  atMm: place.atMm,
  status: findingStatus(finding),
  source: finding.source,
  confidence: finding.confidence,
  agentFindingIds: isAgentFinding(finding) ? [finding.id] : [],
})

/** "Door", "Bollard" (an `other` element's own name). */
export const elementKindName = (finding: ElementFinding): string =>
  finding.elementKind === 'other'
    ? (finding.otherKind ?? 'Other')
    : capital(finding.elementKind.replace('-', ' '))

/** "Door", "Bollard" (an `other` element's own name), for a drawing element. */
const drawingKindName = (element: DrawingElement): string =>
  element.elementKind === 'other'
    ? (element.otherKind ?? 'Other')
    : capital(element.elementKind.replace('-', ' '))

/**
 * The Elements tab: the elements of the schedules and tags (`./elements.ts`), candidates read from
 * the drawing beside the element findings, by kind then mark.
 */
export function elementRows(
  indexes: readonly DocumentIndex[],
  findings: readonly SetFinding[],
  elements: readonly DrawingElement[] = drawingElements(indexes, findings),
): ElementRow[] {
  const sheetOf = sheetsOfPages(indexes)
  return elements.map((element): ElementRow => {
    const first = element.occurrences[0]
    const finding = element.finding
    const documentId =
      first?.documentId ?? element.schedule?.documentId ?? finding?.evidence?.[0]?.documentId ?? ''
    const sheets = [
      ...new Set(
        element.occurrences.map(
          (occurrence) => sheetOf(occurrence.documentId, occurrence.pageId) ?? 'Unindexed page',
        ),
      ),
    ]
    const place = {
      documentId,
      pageId: first?.pageId ?? element.schedule?.pageId ?? null,
      atMm: first ? first.atMm : null,
    }
    const base = finding
      ? findingBase(finding, indexes, place)
      : {
          key: `candidate|${element.key}`,
          documentId: place.documentId,
          documentName: documentNameOf(indexes, place.documentId),
          pageId: place.pageId,
          atMm: place.atMm,
          status: 'read' as const,
          source: 'vector' as const,
          confidence: 'medium' as const,
          agentFindingIds: [],
        }
    const scheduleSheet = element.schedule
      ? sheetOf(element.schedule.documentId, element.schedule.pageId)
      : null
    return {
      ...base,
      element,
      finding,
      kindName: drawingKindName(element),
      mark: element.mark,
      occurrences: element.occurrences.length,
      sheets,
      scheduleName: element.schedule
        ? [element.schedule.title ?? 'Schedule', scheduleSheet].filter(Boolean).join(' · ')
        : null,
    }
  })
}

/** Where a note applies, in words: "Whole set", a document, a sheet, a view on it. */
export function scopeText(scope: FindingScope, indexes: readonly DocumentIndex[]): string {
  if (!scope.documentId) return 'Whole project'
  const name = documentNameOf(indexes, scope.documentId)
  if (!scope.pageId) return name
  const sheet = sheetOfPage(indexes, scope.documentId, scope.pageId) ?? 'a page'
  const view = scope.viewId
    ? indexes
        .find((index) => index.documentId === scope.documentId)
        // The view on the scope's page (R9: entry ids repeat across sheet files).
        ?.sheets?.find((item) => item.pageId === scope.pageId)
        ?.views?.find((item) => item.entryId === scope.viewId)
    : undefined
  const viewName = view ? `, ${view.number ? `${view.number} ` : ''}${view.title ?? 'view'}` : ''
  return `${name} · ${sheet}${viewName}${scope.region ? ', region' : ''}`
}

/** The Notes tab: the note findings in the order recorded. */
export function noteRows(
  indexes: readonly DocumentIndex[],
  findings: readonly SetFinding[],
): NoteRow[] {
  return findings
    .filter((finding): finding is NoteFinding => finding.kind === 'note')
    .map((finding) => ({
      ...findingBase(finding, indexes, {
        documentId: finding.scope.documentId ?? '',
        pageId: finding.scope.pageId ?? null,
        atMm: finding.scope.region
          ? pointMm({
              x: finding.scope.region.x + finding.scope.region.width / 2,
              y: finding.scope.region.y + finding.scope.region.height / 2,
            })
          : null,
      }),
      finding,
      scope: scopeText(finding.scope, indexes),
    }))
}

/** A finding in a few words, for the Issues tab. */
export function findingText(finding: SetFinding): string {
  switch (finding.kind) {
    case 'classification':
      return `${capital(finding.field === 'keyColumn' ? 'key column' : finding.field)}: ${finding.field === 'kind' ? tableKindName(finding.value) : finding.field === 'discipline' ? disciplineName(finding.value) : finding.field === 'coverage' ? (COVERAGE_NAMES[finding.value] ?? finding.value) : finding.field === 'aspect' ? aspectName(finding.value) : finding.value}`
    case 'correction':
      return finding.value === null
        ? 'Rejected entry'
        : `Correction of ${finding.field}: ${finding.value}`
    case 'element':
      return `${elementKindName(finding)} ${finding.mark}`.trim()
    case 'exclusion':
      return `Left out: ${finding.reason}`
    case 'note':
      return finding.text
    case 'fit':
      return `Fit to the project grid: ${FIT_METHOD_NAMES[finding.method]}`
  }
}

/** How a saved fit was made, in words. */
const FIT_METHOD_NAMES: Readonly<Record<FitFinding['method'], string>> = {
  grid: 'on grid crossings',
  crossing: 'one crossing and the scale',
  points: 'points picked by hand',
}

/** A check's problem in words. */
const CHECK_PROBLEMS: Readonly<Record<IndexCheck['kind'], string>> = {
  'untagged-row': 'A schedule row with no tag on the indexed sheets',
  'unscheduled-tag': 'A tag in no row of its schedule',
  'untagged-shape': 'A shape like the tagged ones with no tag',
  'count-differs': 'The tags differ from the schedule’s quantity',
  'count-off-shape': 'A count point with no shape under it',
  'drawing-list': 'The drawing list and the sheets found differ',
  'callout-without-region': 'A slab callout that closes no region',
  'grid-spacing': 'A grid spacing differs between disciplines or levels',
  'grid-missing': 'A gridline some disciplines lack',
  'level-elevation': 'An elevation difference between disciplines unlike the other levels’',
  'view-without-level': 'A plan view at no level',
  'level-missing-discipline': 'A level without a plan of a discipline the set has',
  'column-stack': 'A column with no column above or below it',
  'unresolved-reference': 'A reference to a sheet the project does not have',
}

/** A check's id as an overlay item. */
export const checkItemId = (check: IndexCheck) => `check:${check.id}`

/**
 * The Issues tab: the checks of the index (`./elements.ts`), then the findings whose entry is gone
 * from the index after a re-run (detached, shown for review and never dropped), each with the
 * re-attach the index offers.
 */
export function issueRows(
  indexes: readonly DocumentIndex[],
  findings: readonly SetFinding[],
  attachments: ReadonlyMap<string, FindingAttachment>,
  checks: readonly IndexCheck[] = [],
): IssueRow[] {
  const rows: IssueRow[] = checks.map((check) => ({
    // As the overlay names it (`documentId|entry`), so a click on the page selects it.
    key: `${check.documentId}|${checkItemId(check)}`,
    documentId: check.documentId,
    documentName: documentNameOf(indexes, check.documentId),
    pageId: check.pageId,
    atMm: check.atMm,
    status: 'read',
    source: 'vector',
    confidence: 'medium',
    agentFindingIds: [],
    finding: null,
    check,
    text: check.text,
    problem: CHECK_PROBLEMS[check.kind],
    reattach: {},
    boxes: {},
  }))
  for (const finding of findings) {
    const attachment = attachments.get(finding.id)
    if (attachment?.status !== 'detached' && attachment?.status !== 'orphaned') continue
    const ref =
      'entry' in finding
        ? finding.entry
        : finding.kind === 'element'
          ? (finding.row?.table ?? null)
          : null
    const occurrence = finding.kind === 'element' ? finding.occurrences[0] : undefined
    const detached = attachment.status === 'detached' ? attachment : null
    const reattachable = !!detached && Object.keys(detached.reattach).length > 0
    rows.push({
      ...findingBase(finding, indexes, {
        documentId: ref?.documentId ?? occurrence?.documentId ?? '',
        pageId: ref?.pageId ?? occurrence?.pageId ?? null,
        atMm: ref?.box
          ? pointMm({ x: ref.box.x + ref.box.width / 2, y: ref.box.y + ref.box.height / 2 })
          : occurrence
            ? pointMm(occurrence.at)
            : null,
      }),
      finding,
      check: null,
      text: findingText(finding),
      problem:
        attachment.status === 'orphaned'
          ? ORPHANED_PROBLEMS[attachment.reason]
          : reattachable
            ? 'Its drawing entry moved: re-attach to the one found near it'
            : 'Its drawing entry is gone after the index was read again',
      reattach: detached?.reattach ?? {},
      boxes: detached?.boxes ?? {},
    })
  }
  return rows
}

// ── Linked sheets ────────────────────────────────────────────────────────────────────

/** A sheet-to-sheet link of the set, as the Sheets tab lists it. */
export interface LinkedSheetRow {
  /** `link:<id>`. */
  key: string
  link: SetSheetToSheetLink
  /** The finer sheet and the one it is drawn on: sheet number (else page), and view title. */
  from: string
  to: string
  level: string | null
  residualPt: number | null
  /** Checked by someone (confirmed), else proposed and not checked yet. */
  confirmed: boolean
  /** The overall sheet: where a click goes. */
  documentId: string
  pageId: string
}

/** The set's sheet-to-sheet links, by level then sheet. */
export function linkedSheetRows(
  indexes: readonly DocumentIndex[],
  links: readonly SetSheetToSheetLink[],
): LinkedSheetRow[] {
  const nameOf = (place: SetSheetToSheetLink['pdf']) => {
    const index = indexes.find((item) => item.documentId === place.documentId)
    const sheet = index?.sheets?.find((item) => item.pageId === place.pageId)
    const view = place.viewId ? sheet?.views?.find((item) => item.entryId === place.viewId) : null
    const sheetName = sheet?.sheetNumber ?? (sheet ? `Page ${sheet.pageNumber}` : place.pageId)
    return view?.title ? `${sheetName} · ${view.title}` : sheetName
  }
  return links
    .map((link) => ({
      key: `link:${link.id}`,
      link,
      from: nameOf(link.pdf),
      to: nameOf(link.to),
      level: link.level ?? null,
      residualPt: link.residualPt ?? null,
      confirmed: !!link.confirmed,
      documentId: link.to.documentId,
      pageId: link.to.pageId,
    }))
    .sort(
      (a, b) =>
        (a.level ?? '').localeCompare(b.level ?? '', undefined, { numeric: true }) ||
        a.from.localeCompare(b.from, undefined, { numeric: true }),
    )
}

// ── The page overlay ─────────────────────────────────────────────────────────────────────────

export type OverlayItemKind =
  | 'title-block'
  | 'view'
  | 'table'
  | 'tag'
  | 'callout'
  | 'occurrence'
  | 'issue'
  /** A tag, callout or measurement of a linked sheet, drawn here through the link. */
  | 'linked'
  /** A slab region proposal or an X'd opening under review, drawn filled. */
  | 'region'
  | 'opening'
  /** A match line (region detection R2), drawn solid in its tint with its sheet. */
  | 'match-line'
  /** Where a picked face leaks, or an edge being drawn starts (R7). */
  | 'leak'
  /** An edge drawn for a picked face (R7). */
  | 'pick-edge'
  /** The Edges overlay: one class's lines, chords or extensions; never picked. */
  | 'edges'
  /** A room or other area under review in Detect rooms and walls, drawn filled. */
  | 'room'
  /** A wall or door line under review in Detect rooms and walls, drawn in its tint. */
  | 'room-line'

/** One thing the overlay draws on a page: a box, or a point (an element's occurrence). */
export interface OverlayItem {
  /** The row it selects: an entry id, or a finding id for an occurrence. */
  id: string
  kind: OverlayItemKind
  tab: DrawingIndexTab
  label: string
  boxMm: PdfBox | null
  atMm: { x: number; y: number } | null
  rejected: boolean
  /** A linked sheet's measurement: its points here, page mm (drawn dashed, never counted). */
  pathMm?: { x: number; y: number }[]
  /** A region or opening under review: its outline, filled in `tint` (`#rrggbb`). */
  outlineMm?: { x: number; y: number }[]
  tint?: string
  /** The Edges overlay (`edges`): separate straight lines in `tint`, page mm. */
  linesMm?: { a: { x: number; y: number }; b: { x: number; y: number } }[]
  /** How `linesMm` are drawn: solid (absent), dashed (chords) or dotted (extensions). */
  linePattern?: 'dashed' | 'dotted'
}

/**
 * What the overlay draws on each page of `index` (D3: tags, shapes, view boundaries, element
 * occurrences): by page id. Rejected entries are drawn too, dashed by the layer.
 */
export function overlayItems(
  index: DocumentIndex,
  findings: readonly SetFinding[],
  /** Every PDF of the set: its checks on this one are drawn too. */
  indexes?: readonly DocumentIndex[],
  /**
   * The set's sheet-to-sheet links: the halves' tags and callouts are drawn on the overall sheet,
   * and the measurements of linked sheets (`measurements`) on each other, projected.
   */
  linked?: {
    links: readonly SetSheetToSheetLink[]
    measurements?: readonly LinkedMeasurement[]
  },
): Map<string, OverlayItem[]> {
  const byPage = new Map<string, OverlayItem[]>()
  const add = (pageId: string, item: OverlayItem) => {
    const list = byPage.get(pageId)
    if (list) list.push(item)
    else byPage.set(pageId, [item])
  }
  const rejections = new Set<string>()
  for (const finding of findings)
    if (
      finding.kind === 'correction' &&
      finding.field === 'entry' &&
      finding.value === null &&
      finding.entry.documentId === index.documentId
    )
      rejections.add(finding.entry.entryId)
  const rejected = (entryId: string) => rejections.has(entryId)
  for (const sheet of index.sheets ?? []) {
    if (sheet.titleBlockMm)
      add(sheet.pageId, {
        id: sheet.entryId,
        kind: 'title-block',
        tab: 'sheets',
        label: sheet.sheetNumber ?? 'Title block',
        boxMm: sheet.titleBlockMm,
        atMm: null,
        rejected: rejected(sheet.entryId),
      })
    for (const view of sheet.views ?? [])
      add(sheet.pageId, {
        id: view.entryId,
        kind: 'view',
        tab: 'sheets',
        label: [view.number, view.title].filter(Boolean).join(' ') || 'View',
        boxMm: view.boxMm,
        atMm: null,
        rejected: rejected(view.entryId),
      })
  }
  for (const table of index.tables)
    add(table.pageId, {
      id: table.entryId,
      kind: 'table',
      tab: 'tables',
      label: table.title ?? 'Table',
      boxMm: table.boxMm,
      atMm: null,
      rejected: rejected(table.entryId),
    })
  for (const tag of index.tags) {
    // Weak tags (numbers) are matched against schedules only, never drawn.
    if (tag.weak) continue
    add(tag.pageId, {
      id: tag.entryId,
      kind: 'tag',
      tab: 'elements',
      label: tag.text,
      boxMm: tag.boxMm,
      atMm: null,
      rejected: rejected(tag.entryId),
    })
  }
  for (const callout of index.callouts)
    add(callout.pageId, {
      id: callout.entryId,
      kind: 'callout',
      tab: 'sheets',
      label: callout.text,
      boxMm: callout.boxMm,
      atMm: null,
      rejected: rejected(callout.entryId),
    })
  for (const finding of findings) {
    if (finding.kind !== 'element') continue
    for (const occurrence of finding.occurrences)
      if (occurrence.documentId === index.documentId)
        add(occurrence.pageId, {
          id: finding.id,
          kind: 'occurrence',
          tab: 'elements',
          label: `${elementKindName(finding)} ${finding.mark}`.trim(),
          boxMm: null,
          atMm: pointMm(occurrence.at),
          rejected: false,
        })
  }
  if (linked?.links.length) {
    for (const item of linkedOverlayItems(indexes ?? [index], linked.links))
      if (item.onDocumentId === index.documentId)
        add(item.onPageId, {
          id: item.id,
          kind: 'linked',
          tab: item.kind === 'tag' ? 'elements' : 'sheets',
          label: item.label,
          boxMm: item.boxMm,
          atMm: null,
          rejected: false,
        })
    if (linked.measurements?.length)
      for (const sheet of index.sheets ?? []) {
        const { shown } = linkedMeasurements(
          linked.measurements,
          linked.links,
          index.documentId,
          sheet.pageId,
        )
        for (const { measurement, linkId, pointsMm } of shown)
          add(sheet.pageId, {
            id: `linked:${linkId}:${measurement.markupId}`,
            kind: 'linked',
            tab: 'sheets',
            label: 'Measured on a linked sheet',
            boxMm: null,
            atMm: null,
            rejected: true,
            pathMm: pointsMm,
          })
      }
  }
  if (indexes)
    for (const check of setChecks(indexes, findings)) {
      if (check.documentId !== index.documentId || !check.pageId) continue
      if (!check.boxMm && !check.atMm) continue
      add(check.pageId, {
        id: checkItemId(check),
        kind: 'issue',
        tab: 'issues',
        label: check.text,
        boxMm: check.boxMm,
        atMm: check.boxMm ? null : check.atMm,
        rejected: false,
      })
    }
  return byPage
}

/** The set's checks: computed once per indexes and findings (`indexChecks` keeps them). */
const setChecks = (indexes: readonly DocumentIndex[], findings: readonly SetFinding[]) =>
  indexChecks(indexes, findings)

/** Within this distance (page mm) of a point item, a click picks it. */
export const OVERLAY_POINT_PICK_MM = 4

/**
 * The item a click at `at` (page mm) picks: a point within `pickMm`, else the smallest box holding
 * the point (a tag inside a view picks the tag).
 */
export function pickOverlayItem(
  items: readonly OverlayItem[],
  at: { x: number; y: number },
  pickMm = OVERLAY_POINT_PICK_MM,
): OverlayItem | null {
  let best: OverlayItem | null = null
  let bestArea = Number.POSITIVE_INFINITY
  for (const item of items) {
    if (item.atMm) {
      if (Math.hypot(item.atMm.x - at.x, item.atMm.y - at.y) <= pickMm) return item
      continue
    }
    const box = item.boxMm
    if (!box || at.x < box.minX || at.x > box.maxX || at.y < box.minY || at.y > box.maxY) continue
    const area = (box.maxX - box.minX) * (box.maxY - box.minY)
    if (area < bestArea) {
      best = item
      bestArea = area
    }
  }
  return best
}

// ── Edits of the findings (pure) ─────────────────────────────────────────────────────────────

/** The next findings, or the refusal. */
export type FindingsChange = { findings: SetFinding[] } | { refusal: string }

/** One change over several items (several selected rows, one undo step); the first refusal ends it. */
export function eachChange<T>(
  findings: readonly SetFinding[],
  items: readonly T[],
  change: (findings: readonly SetFinding[], item: T) => FindingsChange,
): FindingsChange {
  let next: FindingsChange = { findings: [...findings] }
  for (const item of items) {
    next = change(next.findings, item)
    if ('refusal' in next) return next
  }
  return next
}

const firstErrors = (errors: readonly string[]) => errors.slice(0, 3).join(' ')

/** What the user writes is theirs, sure and checked (Q4). */
const BY_USER = { source: 'user', confidence: 1, confirmed: true } as const

/**
 * Sets `field` of an entry to `value` as the user's classification: the entry's classification of
 * that field is replaced (one per entry and field), or one is recorded. `value` null removes it,
 * back to the drawing's reading.
 *
 * With `target` (a sheet or view row's, `SheetRow.target`), every classification of the field that
 * applies to it, on this entry or kept against its register sheet from another revision, gives way
 * to the new one, which is kept against the register sheet too.
 */
export function classifyEntry(
  findings: readonly SetFinding[],
  ref: FindingEntryRef,
  field: ClassificationField,
  value: string | null,
  newId?: () => string,
  target?: ClassifiedEntry,
  /** A view's level list (`ClassificationFinding.levels`), with a target. */
  levels?: readonly string[],
): FindingsChange {
  if (target) return classifyTarget(findings, ref, target, field, value, newId, levels)
  const existing = classificationOf(findings, ref.documentId, ref.entryId, field)
  if (value === null || !value.trim()) {
    if (!existing) return { findings: [...findings] }
    return { findings: deleteFindings(findings, [existing.id]).findings }
  }
  if (existing) {
    if (existing.value === value && existing.source === 'user' && existing.confirmed)
      return { findings: [...findings] }
    const result = editFindings(findings, [{ id: existing.id, value, ...BY_USER }])
    return result.errors.length ? { refusal: firstErrors(result.errors) } : result
  }
  const result = addFindings(
    findings,
    [{ kind: 'classification', entry: ref, field, value, ...BY_USER }],
    newId,
  )
  return result.errors.length ? { refusal: firstErrors(result.errors) } : result
}

/** `classifyEntry` with a target (see there). */
function classifyTarget(
  findings: readonly SetFinding[],
  ref: FindingEntryRef,
  target: ClassifiedEntry,
  field: ClassificationField,
  value: string | null,
  newId?: () => string,
  levels?: readonly string[],
): FindingsChange {
  const existing = new TagFindings(findings).all(target, field)
  const ids = existing.map((finding) => finding.id)
  if (value === null || !value.trim())
    return { findings: ids.length ? deleteFindings(findings, ids).findings : [...findings] }
  const sheet = target.sheet ?? undefined
  const only = existing.length === 1 ? existing[0] : null
  if (
    only &&
    only.value === value &&
    only.source === 'user' &&
    only.confirmed &&
    only.entry.documentId === ref.documentId &&
    only.entry.entryId === ref.entryId &&
    JSON.stringify(only.sheet ?? null) === JSON.stringify(sheet ?? null) &&
    JSON.stringify(only.levels ?? null) === JSON.stringify(levels ?? null)
  )
    return { findings: [...findings] }
  const rest = ids.length ? deleteFindings(findings, ids).findings : findings
  const result = addFindings(
    rest,
    [
      {
        kind: 'classification',
        entry: ref,
        field,
        value,
        ...(levels && { levels: [...levels] }),
        ...(sheet && { sheet }),
        ...BY_USER,
      },
    ],
    newId,
  )
  return result.errors.length ? { refusal: firstErrors(result.errors) } : result
}

// ── Filters of the Sheets tab ───────────────────────────────────────────────────────

/** The tags the Sheets tab filters by, in the order of its chips. */
export const SHEET_FILTERS = ['discipline', 'level', 'kind', 'aspect', 'coverage'] as const
export type SheetFilter = (typeof SHEET_FILTERS)[number]
export const SHEET_FILTER_NAMES: Readonly<Record<SheetFilter, string>> = {
  discipline: 'Discipline',
  level: 'Level',
  kind: 'Kind',
  aspect: 'Aspect',
  coverage: 'Coverage',
}

/** The value chosen for each filter (absent: any). */
export type SheetFilters = Partial<Record<SheetFilter, string>>

/** A view row's value for a filter (the kind by its name: "Framing plan"). */
export function viewFilterValue(view: ViewRow, filter: SheetFilter): string | null {
  switch (filter) {
    case 'discipline':
      return view.discipline
    case 'level':
      return view.level.value
    case 'kind':
      return viewKindName(view.view)
    case 'aspect':
      return view.aspect.value
    case 'coverage':
      return view.coverage.value
  }
}

/** A filter value in words ("Rebar top mat", "Fire protection"). */
export function filterValueName(
  filter: SheetFilter,
  value: string,
  aspects: Parameters<typeof aspectName>[1] = BUILT_IN_ASPECTS,
): string {
  if (filter === 'discipline') return disciplineName(value)
  if (filter === 'aspect') return aspectName(value, aspects)
  if (filter === 'coverage') return COVERAGE_NAMES[value] ?? value
  return value
}

/**
 * The rows the Sheets tab's filters keep: with a discipline only, the sheets of it; with a view's
 * tag (level, kind, aspect, coverage), the sheets with a view matching every filter, each with
 * those views alone.
 */
export function filterSheetRows(rows: readonly SheetRow[], filters: SheetFilters): SheetRow[] {
  const active = SHEET_FILTERS.filter((filter) => filters[filter] !== undefined)
  if (!active.length) return [...rows]
  const onViews = active.some((filter) => filter !== 'discipline')
  const out: SheetRow[] = []
  for (const row of rows) {
    if (filters.discipline !== undefined && row.discipline.value !== filters.discipline) continue
    if (!onViews) {
      out.push(row)
      continue
    }
    const views = row.views.filter((view) =>
      active.every((filter) => viewFilterValue(view, filter) === filters[filter]),
    )
    if (views.length) out.push({ ...row, views })
  }
  return out
}

/** Each filter's values among `rows` (their views'), in order of first appearance. */
export function sheetFilterChoices(rows: readonly SheetRow[]): Record<SheetFilter, string[]> {
  const out = Object.fromEntries(
    SHEET_FILTERS.map((filter) => [filter, new Set<string>()]),
  ) as Record<SheetFilter, Set<string>>
  for (const row of rows) {
    if (row.discipline.value) out.discipline.add(row.discipline.value)
    for (const view of row.views)
      for (const filter of SHEET_FILTERS) {
        const value = viewFilterValue(view, filter)
        if (value) out[filter].add(value)
      }
  }
  return Object.fromEntries(SHEET_FILTERS.map((filter) => [filter, [...out[filter]]])) as Record<
    SheetFilter,
    string[]
  >
}

/**
 * "Use as schedule" (the plan's Tables tab): the table classified as a schedule of `kind` with its
 * key column (the one already set, else the guess from its headers), both confirmed.
 */
export function useAsSchedule(
  findings: readonly SetFinding[],
  ref: FindingEntryRef,
  kind: string,
  headers: readonly string[],
  newId?: () => string,
): FindingsChange {
  const first = classifyEntry(findings, ref, 'kind', kind, newId)
  if ('refusal' in first) return first
  const setKey = classificationOf(first.findings, ref.documentId, ref.entryId, 'keyColumn')
  const key = setKey?.value ?? guessKeyColumn(headers)
  if (!key) return first
  return classifyEntry(first.findings, ref, 'keyColumn', key, newId)
}

/** Rejects an entry ("not what it seems"): a correction with a null value, the user's. */
export function rejectEntry(
  findings: readonly SetFinding[],
  ref: FindingEntryRef,
  newId?: () => string,
): FindingsChange {
  if (rejectionOf(findings, ref.documentId, ref.entryId)) return { findings: [...findings] }
  const input: FindingInput = {
    kind: 'correction',
    entry: ref,
    field: 'entry',
    value: null,
    ...BY_USER,
  }
  const result = addFindings(findings, [input], newId)
  return result.errors.length ? { refusal: firstErrors(result.errors) } : result
}

/** Takes an entry's rejection back. */
export function restoreEntry(
  findings: readonly SetFinding[],
  documentId: string,
  entryId: string,
): FindingsChange {
  const rejection = rejectionOf(findings, documentId, entryId)
  return { findings: rejection ? deleteFindings(findings, [rejection.id]).findings : [...findings] }
}

/** Confirms agent findings (Q4: one, or a whole list at once). */
export const confirmAll = (
  findings: readonly SetFinding[],
  ids: Iterable<string>,
): FindingsChange => ({
  findings: confirmFindings(findings, ids),
})

/** Removes findings (rejecting what the agent concluded). */
export const removeFindings = (
  findings: readonly SetFinding[],
  ids: Iterable<string>,
): FindingsChange => ({ findings: deleteFindings(findings, ids).findings })

/** A note's text corrected by the user (the note becomes the user's, confirmed). */
export function editNote(
  findings: readonly SetFinding[],
  id: string,
  text: string,
): FindingsChange {
  if (!text.trim()) return { refusal: 'A note needs text; delete it instead.' }
  const result = editFindings(findings, [{ id, text, ...BY_USER }])
  return result.errors.length ? { refusal: firstErrors(result.errors) } : result
}

/** A new note of the user's with `scope`. */
export function addNote(
  findings: readonly SetFinding[],
  scope: FindingScope,
  text: string,
  newId?: () => string,
): FindingsChange {
  if (!text.trim()) return { refusal: 'A note needs text.' }
  const result = addFindings(
    findings,
    [{ kind: 'note', text: text.trim(), scope, ...BY_USER }],
    newId,
  )
  return result.errors.length ? { refusal: firstErrors(result.errors) } : result
}

/**
 * Records a candidate element as the user's: its kind, mark, schedule row and the occurrences read
 * (each tag and the shape it tags), confirmed.
 */
export function recordElement(
  findings: readonly SetFinding[],
  element: DrawingElement,
  indexes: readonly DocumentIndex[],
  newId?: () => string,
): FindingsChange {
  if (element.finding) return { findings: [...findings] }
  const table = element.schedule
    ? indexes
        .find((index) => index.documentId === element.schedule!.documentId)
        ?.tables.find((item) => item.entryId === element.schedule!.tableEntryId)
    : undefined
  const input: FindingInput = {
    kind: 'element',
    elementKind: element.elementKind,
    ...(element.otherKind ? { otherKind: element.otherKind } : {}),
    mark: element.mark,
    ...(element.schedule && element.schedule.row && table
      ? {
          row: {
            table: entryRef(element.schedule.documentId, {
              pageId: table.pageId,
              entryId: table.entryId,
              boxMm: table.boxMm,
            }),
            index: element.schedule.row.index,
          },
        }
      : {}),
    occurrences: element.occurrences.slice(0, 2000).map((occurrence) => ({
      documentId: occurrence.documentId,
      pageId: occurrence.pageId,
      at: {
        x: Math.round(occurrence.atMm.x * PT_PER_MM * 100) / 100,
        y: Math.round(occurrence.atMm.y * PT_PER_MM * 100) / 100,
      },
      ...(occurrence.tagId ? { tagId: occurrence.tagId } : {}),
      ...(occurrence.shape ? { shapeId: occurrence.shape.entryId } : {}),
      ...(occurrence.markupId ? { markupId: occurrence.markupId } : {}),
    })),
    ...BY_USER,
  }
  const result = addFindings(findings, [input], newId)
  return result.errors.length ? { refusal: firstErrors(result.errors) } : result
}

/** Around a check's point or box, the region an exclusion takes when the check is ignored, mm. */
const IGNORE_MARGIN_MM = 1

/**
 * Ignores a check: a schedule row without a tag is recorded as the element it is (so it no longer
 * asks for a tag); any other check gets an exclusion over its place, with `reason`.
 */
export function ignoreCheck(
  findings: readonly SetFinding[],
  check: IndexCheck,
  context: { indexes: readonly DocumentIndex[]; elements: readonly DrawingElement[] },
  reason: string,
  newId?: () => string,
): FindingsChange {
  if (check.kind === 'untagged-row' && check.mark) {
    const element = context.elements.find(
      (item) => item.elementKind === check.elementKind && item.mark === check.mark,
    )
    if (element) return recordElement(findings, element, context.indexes, newId)
  }
  if (!check.pageId || !(check.boxMm || check.atMm))
    return { refusal: 'This issue names no place on a page to leave out.' }
  const area = check.boxMm ?? {
    minX: check.atMm!.x,
    minY: check.atMm!.y,
    maxX: check.atMm!.x,
    maxY: check.atMm!.y,
  }
  const region = pointsBox({
    minX: area.minX - IGNORE_MARGIN_MM,
    minY: area.minY - IGNORE_MARGIN_MM,
    maxX: area.maxX + IGNORE_MARGIN_MM,
    maxY: area.maxY + IGNORE_MARGIN_MM,
  })
  const result = addFindings(
    findings,
    [
      {
        kind: 'exclusion',
        reason: reason.trim() || `Ignored: ${check.text}`,
        scope: { documentId: check.documentId, pageId: check.pageId, region },
        ...BY_USER,
      },
    ],
    newId,
  )
  return result.errors.length ? { refusal: firstErrors(result.errors) } : result
}
