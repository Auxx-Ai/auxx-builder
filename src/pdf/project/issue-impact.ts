/**
 * Revision impact: the rows of **What changed in <issue>**, derived from the project's register
 * (`issuePairs`), the issue's saved Compare results (`issue.compare`) and the documents that depend
 * on the replaced revisions. Pure: the caller reads the documents.
 *
 * - **Drawings:** each sheet the issue revised, with its count of Compare regions.
 * - **Takeoff:** measurements (markups with a condition) on a replaced revision whose geometry a
 *   Compare region on that page touches (`markupsOnChangedAreas` on the regions' `olderMm`, SR3: a
 *   long run whose bounding box crosses a region elsewhere is not flagged); Carry forward (only without a copy on the new revision,
 *   `findCarriedCopy`), Redraw (opens the new revision with the copy selected) or Keep.
 * - **Estimate:** estimate lines with a pass bound to one of those markups, or to the condition of
 *   one on that page (E5: accepted in the Estimator's Source changes, where the $ effect shows).
 * - **Boards:** clips of a replaced revision whose region a Compare region overlaps (the board's
 *   Update, Keep or Compare).
 * - **Model:** design levels linked to a changed sheet (`sheetLinks`), flagged for review.
 * - **Levels and grids**: each plan view of a revised sheet whose level, aspect, gridlines or fit
 *   to the project grid changed (`viewRevisionChanges`): "S-104 Rev 3 · LEVEL 4 FRAMING PLAN: grids
 *   C.5 added, fit moved 40 mm". Read from the drawing indexes the caller gives (`indexes`).
 *
 * **Sheet-file issues** ("Bulletin review" 2): a bulletin taken in as sheet files is a **summary to
 * read**, not a checklist. Drawings lists the revised and new sheets (and a reissued one the
 * narrative names), each with what the issue did (`issueSheetStatuses`), the narrative's lines and
 * cross-check note (`issueNarrative`) and the **takeoff hint**: the conditions with markups on a
 * changed area, read from the project's records (`projectRecords`, the project store's query: sheet
 * files hold no records, SH6), the newer revision's markups against `newerMm` and the older one's
 * against `olderMm`. Sheets reissued without change are their own section (`reissued`, shown
 * collapsed, SR12). No row has an action and the issue never waits to be closed; there are no
 * Takeoff or Estimate rows (SR10; Carry forward and Redraw do not apply, markups follow by
 * themselves). Levels and grids, Boards and Model rows stay, without actions. Member-PDF issues
 * keep every section and action below.
 *
 * Nothing is applied here: a row is resolved by recording what was done and by whom
 * (`resolveImpactRows`), and the issue closes when every row is resolved (P9). Row ids are stable
 * strings (`drawing:<sheetId>`, `takeoff:<documentId>:<markupId>`, `estimate:<estimateId>:<lineId>`,
 * `board:<boardId>:<clipId>`, `model:<linkId>`, `view:<sheetId>:<viewId>`), so resolutions survive a
 * reload.
 */
import { reviseProjectDocument, type ProjectDocument } from '../../persistence/project-document'
import type {
  ImpactAction,
  IssueCompareBox,
  IssueCompareResult,
  IssueImpactResolution,
  ProjectIssue,
} from '../../persistence/project-register'
import { revisionLabel } from '../../persistence/project-register'
import { designSheetLinks } from '../../persistence/set-findings'
import type { PdfBox } from '../../integrations/pdf'
import { filteredIssueCompare, isSheetFileCompare } from '../compare/issue-compare'
import type { AspectDef } from '../drawing-index/aspects'
import type { DocumentIndex } from '../drawing-index/index-view'
import { readViewFits, viewRevisionChanges } from '../drawing-index/view-fits'
import { readViewTags } from '../drawing-index/view-tags'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { isSheetFileDocumentId } from '../../persistence/sheet-file-ref'
import { markupsOnChangedAreas } from '../takeoff/markup-in-area'
import { issueNarrative, narrativeNoteText } from './issue-narrative'
import { type IssueSheetStatus, issueSheetStatuses } from './issue-sheet-status'
import { findCarriedCopy } from './carry-forward'
import { type IssuePair, issuePairs } from './register'

export type ImpactSection =
  | 'drawings'
  | 'reissued'
  | 'views'
  | 'takeoff'
  | 'estimate'
  | 'boards'
  | 'model'
export const IMPACT_SECTIONS: readonly ImpactSection[] = [
  'drawings',
  'reissued',
  'views',
  'takeoff',
  'estimate',
  'boards',
  'model',
]
export const IMPACT_SECTION_LABELS: Readonly<Record<ImpactSection, string>> = {
  drawings: 'Drawings',
  reissued: 'Reissued without change',
  views: 'Levels and grids',
  takeoff: 'Takeoff',
  estimate: 'Estimate',
  boards: 'Boards',
  model: 'Model',
}
export const IMPACT_ACTION_LABELS: Readonly<Record<ImpactAction, string>> = {
  carried: 'Carry forward',
  redraw: 'Redraw',
  kept: 'Keep',
  accepted: 'Accept',
  updated: 'Update',
  compared: 'Compare',
  reviewed: 'Reviewed',
}

interface RowBase {
  id: string
  section: ImpactSection
  /** What the row is. */
  title: string
  detail: string
  /** The sheet of the register the row is about, when it is about one. */
  sheetId: string | null
  /** The actions offered, in order. */
  actions: readonly ImpactAction[]
  resolution: IssueImpactResolution | null
}

/** The takeoff hint of a sheet-file row: the conditions on changed areas and their markups. */
export interface ImpactTakeoffHint {
  /** "Gyp board Type A, Ceilings ACT on changed areas". */
  text: string
  conditions: readonly string[]
  markupIds: readonly string[]
}

export type ImpactRow =
  | (RowBase & {
      section: 'drawings'
      /**
       * The sheet's revision pair; for a new sheet of a sheet-file issue (no earlier revision)
       * `older` is the new revision itself.
       */
      pair: IssuePair
      regions: number
      compared: boolean
      /** Sheet-file issues: what the issue did to the sheet. */
      status?: IssueSheetStatus
      /** Sheet-file issues: the narrative's lines naming the sheet. */
      narrative?: readonly string[]
      /** Sheet-file issues: the narrative's cross-check note, or null. */
      note?: string | null
      /** Sheet-file issues: the takeoff hint, or null (none, or no project records read). */
      hint?: ImpactTakeoffHint | null
    })
  | (RowBase & { section: 'reissued'; pair: IssuePair })
  | (RowBase & {
      section: 'views'
      pair: IssuePair
      /** The view on the new revision (`view:…`). */
      viewId: string
      /** How far its fit moved, real mm; null where either revision is unaligned. */
      movedMm: number | null
    })
  | (RowBase & {
      section: 'takeoff'
      pair: IssuePair
      markupId: string
      /** The markup's copy on the new revision, or null (not carried). */
      copyId: string | null
    })
  | (RowBase & {
      section: 'estimate'
      estimateId: string
      lineId: string
      markupIds: string[]
      /**
       * The $ effect of accepting the line's pending Source changes (E5), when the Estimator's
       * link computed it (`withEstimateEffects`); absent: not computed or nothing pending.
       */
      effect?: { line: number; total: number; currency: string; changes: number }
    })
  | (RowBase & { section: 'boards'; boardId: string; clipId: string; pair: IssuePair })
  | (RowBase & { section: 'model'; designId: string; levelId: string; pair: IssuePair })

/** An estimate as the impact reads it: its lines and their passes' sources (`Pass.source`). */
export interface ImpactEstimate {
  documentId: string
  name: string
  lines: readonly {
    id: string
    description?: string
    passes: readonly {
      id: string
      source: {
        kind: string
        documentId?: string
        markupId?: string
        conditionId?: string
        narrow?: { pages?: readonly string[] }
      }
    }[]
  }[]
}

/** A board as the impact reads it: its clips' sources (`BoardClip.source`). */
export interface ImpactBoard {
  documentId: string
  name: string
  items: readonly {
    kind: string
    id: string
    name?: string
    source?: {
      documentId: string
      pageId: string
      region:
        | { kind: 'box'; box: { x: number; y: number; width: number; height: number } }
        | { kind: 'polygon'; points: readonly { x: number; y: number }[] }
    }
  }[]
}

/**
 * The project's records as a sheet-file issue reads them (the project store's query; SH6: sheet
 * files hold no records): the takeoff hint of its rows.
 */
export interface ImpactProjectRecords {
  /** The takeoff markups stored on page `pageId` of a sheet file (any revision). */
  markupsOn(pageId: string): readonly PdfMarkup[]
  /** A condition's name, by its id; null: unknown. */
  conditionName(typeId: string): string | null
}

export interface ImpactInputs {
  project: ProjectDocument
  issueId: string
  /** A PDF of the project (open or read from the library), or null. */
  documentOf(documentId: string): PdfDocument | null
  /** The project's records for a sheet-file issue's takeoff hint; absent or null: no hint. */
  projectRecords?: ImpactProjectRecords | null
  estimates?: readonly ImpactEstimate[]
  boards?: readonly ImpactBoard[]
  /** A design's name (Model rows), by id. */
  nameOf?(documentId: string): string | null
  /** The drawing indexes of the project's PDFs (Levels and grids rows); absent: none. */
  indexes?: readonly DocumentIndex[]
  /** The aspect list in force, for the aspects' names. */
  aspects?: readonly AspectDef[]
}

const overlaps = (a: IssueCompareBox, b: IssueCompareBox) =>
  a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY

const regionBox = (region: NonNullable<ImpactBoard['items'][number]['source']>['region']) =>
  region.kind === 'box'
    ? {
        minX: region.box.x,
        minY: region.box.y,
        maxX: region.box.x + region.box.width,
        maxY: region.box.y + region.box.height,
      }
    : {
        minX: Math.min(...region.points.map((p) => p.x)),
        minY: Math.min(...region.points.map((p) => p.y)),
        maxX: Math.max(...region.points.map((p) => p.x)),
        maxY: Math.max(...region.points.map((p) => p.y)),
      }

const pageKey = (ref: { documentId: string; pageId: string }) => `${ref.documentId}|${ref.pageId}`

/** The issue of `issueId`, or undefined. */
export const issueOf = (project: ProjectDocument, issueId: string): ProjectIssue | undefined =>
  project.issues?.find((issue) => issue.id === issueId)

/** The Compare result of a pair in the issue, or undefined (not compared). */
const compareOf = (issue: ProjectIssue, pair: IssuePair): IssueCompareResult | undefined =>
  issue.compare?.find(
    (result) =>
      pageKey(result.older) === pageKey(pair.older) &&
      pageKey(result.newer) === pageKey(pair.newer),
  )

/**
 * Whether issue `issueId` came as sheet files (`PS-7` intake): every revision it brought is a sheet
 * file (see the file comment). An issue that brought no revision is not.
 */
export function isSheetFileIssue(
  project: Pick<ProjectDocument, 'sheets'>,
  issueId: string,
): boolean {
  let any = false
  for (const sheet of project.sheets ?? [])
    for (const revision of sheet.revisions) {
      if (revision.issueId !== issueId) continue
      if (!isSheetFileDocumentId(revision.documentId)) return false
      any = true
    }
  return any
}

const changesText = (n: number) => `${n} ${n === 1 ? 'change' : 'changes'}`

/** A sheet-file row's detail: what the issue did ("4 changes", "New sheet"). */
function sheetFileDetail(status: IssueSheetStatus, regions: number): string {
  switch (status) {
    case 'new':
      return 'New sheet'
    case 'comparing':
      return 'Comparing with its earlier revision'
    case 'reissued':
      return 'Named in the narrative'
    case 'revised':
      return regions ? changesText(regions) : 'Changed'
  }
}

/** The takeoff hint of a sheet's pair (see the file comment), or null. */
function takeoffHint(
  records: ImpactProjectRecords,
  pair: IssuePair,
  regions: readonly IssueCompareResult['regions'][number][],
): ImpactTakeoffHint | null {
  if (!regions.length) return null
  const measurements = (pageId: string) =>
    records
      .markupsOn(pageId)
      .filter(
        (markup): markup is PdfMarkup & { typeId: string } =>
          'typeId' in markup && typeof markup.typeId === 'string' && !!markup.typeId,
      )
  const newer = measurements(pair.newer.pageId)
  const older = pair.older.pageId === pair.newer.pageId ? [] : measurements(pair.older.pageId)
  const hit = new Set([
    ...markupsOnChangedAreas(newer, regions, 'newer').map((entry) => entry.markupId),
    ...markupsOnChangedAreas(older, regions, 'older').map((entry) => entry.markupId),
  ])
  const conditions: string[] = []
  const markupIds: string[] = []
  for (const markup of [...newer, ...older]) {
    if (!hit.has(markup.id) || markupIds.includes(markup.id)) continue
    markupIds.push(markup.id)
    const name = records.conditionName(markup.typeId)
    if (name && !conditions.includes(name)) conditions.push(name)
  }
  return conditions.length
    ? { text: `${conditions.join(', ')} on changed areas`, conditions, markupIds }
    : null
}

/** Every row of What changed in the issue, by section order. */
export function issueImpactRows(inputs: ImpactInputs): ImpactRow[] {
  const { project } = inputs
  const issue = issueOf(project, inputs.issueId)
  if (!issue) return []
  const resolved = new Map((issue.resolutions ?? []).map((entry) => [entry.rowId, entry]))
  const sheets = new Map((project.sheets ?? []).map((sheet) => [sheet.id, sheet]))
  const rows: ImpactRow[] = []
  const flagged: { pair: IssuePair; markupId: string; typeId: string | null }[] = []
  const changedPairs: { pair: IssuePair; boxes: IssueCompareBox[] }[] = []
  const pairs = issuePairs(project, issue.id)
  // A sheet-file issue is a summary to read (see the file comment).
  const sheetFile = isSheetFileIssue(project, issue.id)
  const statuses = sheetFile ? issueSheetStatuses(project, issue.id) : null
  const narrative = sheetFile ? issueNarrative(project, issue.id) : null
  const noteOf = (sheetId: string) => {
    const note = narrative?.notes.get(sheetId)
    return note ? narrativeNoteText(note, sheets.get(sheetId)?.number ?? sheetId) : null
  }
  /** A sheet-file issue's Drawings row of `sheetId`. */
  const sheetFileRow = (
    sheetId: string,
    pair: IssuePair,
    status: IssueSheetStatus,
    result: IssueCompareResult | undefined,
  ): ImpactRow => {
    const sheet = sheets.get(sheetId)
    const regions = result?.regions ?? []
    return {
      id: `drawing:${sheetId}`,
      section: 'drawings',
      title: sheet ? [sheet.number, sheet.title].filter(Boolean).join(' ') : sheetId,
      detail: sheetFileDetail(status, regions.length),
      sheetId,
      actions: [],
      resolution: null,
      pair,
      regions: regions.length,
      compared: !!result,
      status,
      narrative: narrative?.lines.get(sheetId) ?? [],
      note: noteOf(sheetId),
      hint: inputs.projectRecords ? takeoffHint(inputs.projectRecords, pair, regions) : null,
    }
  }
  if (sheetFile && statuses)
    for (const sheet of project.sheets ?? []) {
      if (statuses.get(sheet.id) !== 'new') continue
      const first = sheet.revisions[0]
      const ref = { documentId: first.documentId, pageId: first.pageId }
      rows.push(
        sheetFileRow(sheet.id, { sheetId: sheet.id, older: ref, newer: ref }, 'new', undefined),
      )
    }

  // The views' tags and fits across the project, for the Levels and grids rows.
  const indexes = inputs.indexes ?? []
  const context = { findings: project.findings, register: project.sheets }
  const fits = indexes.length ? readViewFits(indexes, { ...context, grid: project.grid }) : null
  const tags = indexes.length
    ? readViewTags(indexes, {
        ...context,
        members: project.members,
        aspects: inputs.aspects,
        levelShifts: project.levelShifts,
      })
    : null
  for (const pair of pairs) {
    const sheet = sheets.get(pair.sheetId)
    const result = compareOf(issue, pair)
    const regions = result?.regions ?? []
    const boxes = regions.map((region) => region.olderMm)
    const name = sheet ? [sheet.number, sheet.title].filter(Boolean).join(' ') : pair.sheetId
    const id = `drawing:${pair.sheetId}`
    const status = statuses?.get(pair.sheetId)
    if (status === 'reissued' && !narrative?.named.has(pair.sheetId))
      rows.push({
        id: `reissued:${pair.sheetId}`,
        section: 'reissued',
        title: name,
        detail: 'No change found outside the title block',
        sheetId: pair.sheetId,
        actions: [],
        resolution: null,
        pair,
      })
    else if (sheetFile && status) rows.push(sheetFileRow(pair.sheetId, pair, status, result))
    else
      rows.push({
        id,
        section: 'drawings',
        title: name,
        detail: result
          ? `${boxes.length} ${boxes.length === 1 ? 'change' : 'changes'} found by Compare`
          : 'Not compared',
        sheetId: pair.sheetId,
        actions: ['reviewed'],
        resolution: resolved.get(id) ?? null,
        pair,
        regions: boxes.length,
        compared: !!result,
      })
    if (fits && sheet) {
      const at = sheet.revisions.findIndex(
        (revision) =>
          revision.documentId === pair.newer.documentId && revision.pageId === pair.newer.pageId,
      )
      const label = `${sheet.number} ${revisionLabel(sheet, at)}`
      for (const change of viewRevisionChanges(
        indexes,
        fits,
        tags,
        pair.older,
        pair.newer,
        inputs.aspects,
      )) {
        const viewId = change.newer.viewId
        const rowId = `view:${pair.sheetId}:${viewId}`
        rows.push({
          id: rowId,
          section: 'views',
          title: [label, change.newer.title].filter(Boolean).join(' · '),
          detail: change.text,
          sheetId: pair.sheetId,
          actions: sheetFile ? [] : ['reviewed'],
          resolution: sheetFile ? null : (resolved.get(rowId) ?? null),
          pair,
          viewId,
          movedMm: change.movedMm,
        })
      }
    }
    if (!boxes.length) continue
    changedPairs.push({ pair, boxes })
    // Sheet-file issues: no Takeoff rows (SR10; the hint is on the Drawings row).
    if (sheetFile) continue
    const older = inputs.documentOf(pair.older.documentId)
    const newer = inputs.documentOf(pair.newer.documentId)
    const measurements = (older?.records.markups ?? []).filter(
      (markup) => markup.pageId === pair.older.pageId && 'typeId' in markup,
    )
    const hit = new Set(
      markupsOnChangedAreas(measurements, regions, 'older').map((entry) => entry.markupId),
    )
    for (const markup of measurements) {
      if (!hit.has(markup.id) || !('typeId' in markup)) continue
      const typeId = typeof markup.typeId === 'string' ? markup.typeId : null
      const type = typeId
        ? older?.records.measurementTypes?.find((entry) => entry.id === typeId)
        : undefined
      const copy = newer ? findCarriedCopy(newer, pair.newer.pageId, markup) : null
      const rowId = `takeoff:${pair.older.documentId}:${markup.id}`
      flagged.push({ pair, markupId: markup.id, typeId })
      rows.push({
        id: rowId,
        section: 'takeoff',
        title: [type?.name, markup.subject].filter(Boolean).join(' · ') || markup.kind,
        detail: `${name}: under a Compare cloud${copy ? ', carried to the new revision' : ''}`,
        sheetId: pair.sheetId,
        actions: copy ? ['redraw', 'kept'] : ['carried', 'redraw', 'kept'],
        resolution: resolved.get(rowId) ?? null,
        pair,
        markupId: markup.id,
        copyId: copy?.id ?? null,
      })
    }
  }

  for (const estimate of sheetFile ? [] : (inputs.estimates ?? []))
    for (const line of estimate.lines) {
      const markupIds = new Set<string>()
      for (const pass of line.passes) {
        const source = pass.source
        for (const entry of flagged) {
          if (source.documentId !== entry.pair.older.documentId) continue
          // A work-item pass reads its row's markup as a markup pass does.
          if (
            (source.kind === 'markup' || source.kind === 'workItem') &&
            source.markupId === entry.markupId
          )
            markupIds.add(entry.markupId)
          else if (
            source.kind === 'condition' &&
            entry.typeId &&
            source.conditionId === entry.typeId &&
            (!source.narrow?.pages || source.narrow.pages.includes(entry.pair.older.pageId))
          )
            markupIds.add(entry.markupId)
        }
      }
      if (!markupIds.size) continue
      const id = `estimate:${estimate.documentId}:${line.id}`
      rows.push({
        id,
        section: 'estimate',
        title: line.description || 'Line',
        detail: `${estimate.name}: bound to ${markupIds.size} changed ${markupIds.size === 1 ? 'markup' : 'markups'}; Accept in Source changes`,
        sheetId: null,
        actions: ['accepted', 'kept'],
        resolution: resolved.get(id) ?? null,
        estimateId: estimate.documentId,
        lineId: line.id,
        markupIds: [...markupIds],
      })
    }

  const changedByOlder = new Map(changedPairs.map((entry) => [pageKey(entry.pair.older), entry]))
  for (const board of inputs.boards ?? [])
    for (const item of board.items) {
      if (item.kind !== 'clip' || !item.source) continue
      const changed = changedByOlder.get(pageKey(item.source))
      if (!changed) continue
      const box = regionBox(item.source.region)
      if (!changed.boxes.some((region) => overlaps(region, box))) continue
      const id = `board:${board.documentId}:${item.id}`
      const sheet = sheets.get(changed.pair.sheetId)
      rows.push({
        id,
        section: 'boards',
        title: item.name || sheet?.number || 'Clip',
        detail: `${board.name}: the clip shows a changed region`,
        sheetId: changed.pair.sheetId,
        actions: sheetFile ? [] : ['updated', 'compared', 'kept'],
        resolution: sheetFile ? null : (resolved.get(id) ?? null),
        boardId: board.documentId,
        clipId: item.id,
        pair: changed.pair,
      })
    }

  const changedPages = new Map<string, IssuePair>()
  for (const { pair } of changedPairs) {
    changedPages.set(pageKey(pair.older), pair)
    changedPages.set(pageKey(pair.newer), pair)
  }
  for (const link of designSheetLinks(project.sheetLinks)) {
    const pair = changedPages.get(pageKey(link.pdf))
    if (!pair) continue
    const id = `model:${link.id}`
    const sheet = sheets.get(pair.sheetId)
    rows.push({
      id,
      section: 'model',
      title: inputs.nameOf?.(link.design.documentId) ?? link.design.documentId,
      detail: `A level linked to ${sheet?.number ?? 'a changed sheet'}${sheetFile ? '' : ': review the model'}`,
      sheetId: pair.sheetId,
      actions: sheetFile ? [] : ['reviewed', 'kept'],
      resolution: sheetFile ? null : (resolved.get(id) ?? null),
      designId: link.design.documentId,
      levelId: link.design.levelId,
      pair,
    })
  }
  return rows
}

/** The rows of `rows` not resolved yet. */
export const openImpactRows = (rows: readonly ImpactRow[]): ImpactRow[] =>
  rows.filter((row) => !row.resolution)

/**
 * The project with `resolutions` recorded on the issue (a row resolved again takes the new one),
 * and the issue closed when every row of `rows` (the issue's rows before the change) is resolved;
 * the same object when the issue is unknown or nothing changes.
 */
export function resolveImpactRows(
  project: ProjectDocument,
  issueId: string,
  rows: readonly ImpactRow[],
  resolutions: readonly IssueImpactResolution[],
): ProjectDocument {
  const issue = issueOf(project, issueId)
  if (!issue || !resolutions.length) return project
  return reviseProjectDocument(project, (draft) => {
    const target = draft.issues!.find((entry) => entry.id === issueId)!
    const byRow = new Map((target.resolutions ?? []).map((entry) => [entry.rowId, entry]))
    for (const resolution of resolutions) byRow.set(resolution.rowId, { ...resolution })
    target.resolutions = [...byRow.values()]
    if (rows.length && rows.every((row) => byRow.has(row.id))) target.closed = true
    else delete target.closed
  })
}

/**
 * The project with issue `issueId`'s resolutions of sheet `sheetId` re-read after the revision
 * before the issue's revision of the sheet changed (issue order, the alignment queue's neighbour
 * work): a resolution of a row of the sheet that still exists stays (the same sheet in the same
 * issue: `drawing:<sheetId>`, `reissued:<sheetId>`, and `view:<sheetId>:…` while the sheet has a
 * row), the others of the sheet go; the issue is reopened when a row of the sheet can be resolved
 * and is not. Rows read from other documents (takeoff, estimate, boards) are not read here: their
 * resolutions stay, and the issue is closed again at the next resolution (`resolveImpactRows`). The
 * same object when nothing changes.
 */
export function rereadIssueRows(
  project: ProjectDocument,
  issueId: string,
  sheetId: string,
): ProjectDocument {
  const issue = issueOf(project, issueId)
  if (!issue) return project
  const rows = issueImpactRows({
    project,
    issueId,
    documentOf: () => null,
  }).filter((row) => row.sheetId === sheetId)
  const ids = new Set(rows.map((row) => row.id))
  const sheetRow = rows.some((row) => row.section === 'drawings' || row.section === 'reissued')
  const view = `view:${sheetId}:`
  const ofSheet = (rowId: string) =>
    rowId === `drawing:${sheetId}` || rowId === `reissued:${sheetId}` || rowId.startsWith(view)
  const held = issue.resolutions ?? []
  const kept = held.filter(
    (entry) =>
      !ofSheet(entry.rowId) || ids.has(entry.rowId) || (sheetRow && entry.rowId.startsWith(view)),
  )
  const resolved = new Set(kept.map((entry) => entry.rowId))
  const reopen = !!issue.closed && rows.some((row) => row.actions.length && !resolved.has(row.id))
  if (kept.length === held.length && !reopen) return project
  return reviseProjectDocument(project, (draft) => {
    const target = draft.issues!.find((entry) => entry.id === issueId)!
    if (kept.length) target.resolutions = structuredClone(kept)
    else delete target.resolutions
    if (reopen) delete target.closed
  })
}

/**
 * The project with the issue's Compare results of `results` (a pair compared again replaced). A
 * pair of sheet files is stored as intake stores it (`filteredIssueCompare`, SR11 to SR13): the
 * regions inside the new revision's title block (`titleBlockOf`, null or absent: unknown, every
 * region kept) dropped, and `reissued` when none is left. Member PDF pairs are stored as given.
 */
export function saveIssueCompare(
  project: ProjectDocument,
  issueId: string,
  given: readonly IssueCompareResult[],
  titleBlockOf?: (result: IssueCompareResult) => PdfBox | null | undefined,
): ProjectDocument {
  if (!issueOf(project, issueId) || !given.length) return project
  const results = given.map((result) =>
    isSheetFileCompare(result) ? filteredIssueCompare(result, titleBlockOf?.(result)) : result,
  )
  return reviseProjectDocument(project, (draft) => {
    const target = draft.issues!.find((entry) => entry.id === issueId)!
    const key = (result: IssueCompareResult) => `${pageKey(result.older)}>${pageKey(result.newer)}`
    const covered = new Set(results.map(key))
    target.compare = [
      ...(target.compare ?? []).filter((result) => !covered.has(key(result))),
      ...structuredClone([...results]),
    ]
  })
}

/** What the Estimator's link answers for a line (`EstimateLineEffect`, structural). */
export interface ImpactLineEffect {
  lineId: string
  line: number
  total: number
  currency: string
  changes: number
}

/**
 * `rows` with the $ effect of each estimate row's pending Source changes, asked of `effects` once
 * per estimate (the Estimator's link, `src/shell/estimate-link.ts`); rows unchanged on failure.
 */
export async function withEstimateEffects(
  rows: readonly ImpactRow[],
  effects: ((estimateId: string, lineIds: readonly string[]) => Promise<ImpactLineEffect[]>) | null,
): Promise<ImpactRow[]> {
  if (!effects) return [...rows]
  const byEstimate = new Map<string, string[]>()
  for (const row of rows)
    if (row.section === 'estimate')
      byEstimate.set(row.estimateId, [...(byEstimate.get(row.estimateId) ?? []), row.lineId])
  const found = new Map<string, ImpactLineEffect>()
  for (const [estimateId, lineIds] of byEstimate)
    for (const effect of await effects(estimateId, lineIds).catch(() => []))
      found.set(`${estimateId}:${effect.lineId}`, effect)
  return rows.map((row) => {
    if (row.section !== 'estimate') return row
    const effect = found.get(`${row.estimateId}:${row.lineId}`)
    return effect
      ? {
          ...row,
          effect: {
            line: effect.line,
            total: effect.total,
            currency: effect.currency,
            changes: effect.changes,
          },
        }
      : row
  })
}

/** "+$1,250.00" in `currency`. */
export function effectText(amount: number, currency: string): string {
  const text = Math.abs(amount).toLocaleString('en-US', {
    style: 'currency',
    currency: /^[A-Z]{3}$/.test(currency) ? currency : 'USD',
  })
  return `${amount < 0 ? '−' : '+'}${text}`
}
