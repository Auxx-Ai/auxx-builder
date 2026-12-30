/**
 * A project's findings across sheet revisions (Revisions; `SR-B`). The panel reads entries for the
 * register's current revisions; a finding recorded on an entry of an earlier revision of a sheet is
 * **followed** to the same entry on the current one when the revisions' alignments map it
 * (`ProjectSheetRevision.alignment`, chained from its revision to the current):
 *
 * - the sheet's own entry (`sheet:…`) is the current page's;
 * - a view by its detail number on the sheet (folded, `foldViewNumber`; numbered views need no
 *   alignment), an unnumbered one by its box mapped, within `SHEET_VIEW_MATCH_PT`;
 * - tags and callouts by their text near the mapped place, a table by its title near it (and a
 *   schedule row of an element by the row's text), within `FOLLOW.distancePt`;
 * - shapes and spot elevations by the nearest entry of the kind within `REATTACH_DISTANCE_PT`.
 *
 * Following is read-time, as `PS-11` references follow a sheet: nothing saved changes. A finding is
 * followed only when every place it names on an earlier revision maps; otherwise it is listed as
 * **detached** (`detached`), with the entries near its mapped place (or its old place where the
 * revisions are not aligned) as the candidates Re-attach writes (`retargetedFinding`: its document,
 * page, entry and box move to the current revision), as a re-run's detached findings are today.
 */
import {
  type FindingBox,
  findingRefs,
  foldViewNumber,
  REATTACH_DISTANCE_PT,
  type SetFinding,
  SHEET_VIEW_MATCH_PT,
  entryKindOf,
} from '../../persistence/set-findings'
import {
  currentRevision,
  type ProjectSheet,
  type RevisionAlignmentTransform,
  registerIndex,
} from '../../persistence/project-register'
import type { PdfBox } from '../../integrations/pdf'
import type { DocumentIndex } from './index-view'

export const FOLLOW = Object.freeze({
  /** A tag, callout or table is the one of the same text within this of the mapped place, pt. */
  distancePt: 36,
  /** A table's box moves more than a tag's between issues, pt. */
  tableDistancePt: 72,
})

const PT_PER_MM = 72 / 25.4

/** Where a reference of a finding goes on the current revision. */
export interface FindingMove {
  documentId: string
  pageId: string
  entryId: string
  /** The entry's box, pt (as findings keep boxes); absent: none known. */
  box?: FindingBox
  /** A schedule row's index on the new table (`row.table`). */
  rowIndex?: number
}

export interface FollowedFindings {
  /** The findings, those on earlier revisions moved to the current one where they map. */
  findings: SetFinding[]
  /** Ids of findings moved. */
  followed: ReadonlySet<string>
  /**
   * Findings naming an earlier revision that do not map: the paths that do not (`missing`) and the
   * moves Re-attach would write (by path; those near the old place on the current revision).
   */
  detached: ReadonlyMap<string, { missing: string[]; moves: Record<string, FindingMove> }>
}

export interface FollowContext {
  /** The project's register. */
  sheets: readonly ProjectSheet[] | undefined
  /** The stored index of a document (earlier and current revisions), or null when not read. */
  indexOf(documentId: string): DocumentIndex | null
}

/** The documents a follow reads: of every revision the findings name, and their current ones. */
export function followedDocuments(
  findings: readonly SetFinding[],
  sheets: readonly ProjectSheet[] | undefined,
): string[] {
  const ids = new Set<string>()
  if (!sheets?.length) return []
  const register = registerIndex(sheets)
  for (const finding of findings)
    for (const { ref } of findingRefs(finding)) {
      const page = register.ofPage(ref.documentId, ref.pageId)
      if (!page || page.current) continue
      ids.add(ref.documentId)
      ids.add(currentRevision(page.sheet).documentId)
    }
  return [...ids]
}

/** `findings` followed to the current revisions (see the file comment). */
export function followProjectFindings(
  findings: readonly SetFinding[],
  context: FollowContext,
): FollowedFindings {
  const out: SetFinding[] = []
  const followed = new Set<string>()
  const detached = new Map<string, { missing: string[]; moves: Record<string, FindingMove> }>()
  const sheets = context.sheets
  if (!sheets?.length) return { findings: [...findings], followed, detached }
  const register = registerIndex(sheets)
  for (const finding of findings) {
    const moves: Record<string, FindingMove> = {}
    const near: Record<string, FindingMove> = {}
    const missing: string[] = []
    let unknown = false
    for (const { path, ref } of findingRefs(finding)) {
      const page = register.ofPage(ref.documentId, ref.pageId)
      if (!page || page.current) continue
      const current = currentRevision(page.sheet)
      const chain = alignmentChain(page.sheet, page.index)
      const from = context.indexOf(ref.documentId)
      const to = context.indexOf(current.documentId)
      const target = { documentId: current.documentId, pageId: current.pageId }
      // The current revision not indexed for the entry's kind yet: nothing can be said.
      if (!to || !pageKnown(to, target.pageId, entryKindOf(ref.entryId))) {
        unknown = true
        continue
      }
      const rowIndex =
        path === 'row.table' && finding.kind === 'element' ? finding.row?.index : undefined
      const move = followRef(ref, from, to, target, chain, rowIndex)
      if (move) {
        moves[path] = move
        continue
      }
      missing.push(path)
      // Re-attach as today: one entry of the kind near the old place (mapped where aligned).
      const candidate = nearestOfKind(ref, to, target, chain ?? [])
      if (candidate) near[path] = candidate
    }
    if (unknown) out.push(finding)
    else if (missing.length) {
      detached.set(finding.id, { missing, moves: { ...moves, ...near } })
      out.push(finding)
    } else if (Object.keys(moves).length) {
      followed.add(finding.id)
      out.push(retargetedFinding(finding, moves))
    } else out.push(finding)
  }
  return { findings: out, followed, detached }
}

/**
 * The transforms from revision `index` of `sheet` to its current one, in order; null when one is
 * missing, failed or not of the revision before it.
 */
export function alignmentChain(
  sheet: ProjectSheet,
  index: number,
): RevisionAlignmentTransform[] | null {
  const chain: RevisionAlignmentTransform[] = []
  for (let i = index + 1; i < sheet.revisions.length; i++) {
    const alignment = sheet.revisions[i]!.alignment
    if (
      !alignment ||
      alignment.confidence === 'failed' ||
      alignment.fromRevision !== sheet.revisions[i - 1]!.pageId
    )
      return null
    chain.push(alignment.transform)
  }
  return chain
}

/** A point (page mm) through a similarity. */
export function mapPoint(
  transform: RevisionAlignmentTransform,
  point: { x: number; y: number },
): { x: number; y: number } {
  const angle = (transform.rotationDeg * Math.PI) / 180
  const cos = Math.cos(angle) * transform.scale
  const sin = Math.sin(angle) * transform.scale
  return {
    x: point.x * cos - point.y * sin + transform.translateMm.x,
    y: point.x * sin + point.y * cos + transform.translateMm.y,
  }
}

/** A box (pt) through a chain of similarities (page mm): the box of its mapped corners. */
export function mapBoxPt(
  chain: readonly RevisionAlignmentTransform[],
  box: FindingBox,
): FindingBox {
  if (!chain.length) return { ...box }
  let corners = [
    { x: box.x, y: box.y },
    { x: box.x + box.width, y: box.y },
    { x: box.x, y: box.y + box.height },
    { x: box.x + box.width, y: box.y + box.height },
  ].map((p) => ({ x: p.x / PT_PER_MM, y: p.y / PT_PER_MM }))
  for (const transform of chain) corners = corners.map((p) => mapPoint(transform, p))
  const xs = corners.map((p) => p.x * PT_PER_MM)
  const ys = corners.map((p) => p.y * PT_PER_MM)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }
}

const ptBox = (box: PdfBox | null | undefined): FindingBox | undefined =>
  box
    ? {
        x: box.minX * PT_PER_MM,
        y: box.minY * PT_PER_MM,
        width: (box.maxX - box.minX) * PT_PER_MM,
        height: (box.maxY - box.minY) * PT_PER_MM,
      }
    : undefined

const centre = (box: FindingBox) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 })
const distance = (a: FindingBox, b: FindingBox) => {
  const p = centre(a)
  const q = centre(b)
  return Math.hypot(p.x - q.x, p.y - q.y)
}

/** Whether page `pageId` of `index` has its entries of `kind` read (indexed for it). */
function pageKnown(index: DocumentIndex, pageId: string, kind: string): boolean {
  const sheet = index.sheets?.find((each) => each.pageId === pageId)
  if (!sheet || sheet.confidence === 'none') return false
  if (kind === 'view') return sheet.views !== null
  if (kind === 'table') return !!index.tablePages?.includes(pageId)
  if (kind === 'shape') return index.shapePages.includes(pageId)
  return true
}

/** An entry of a page of an index, as following reads it. */
interface PageEntry {
  entryId: string
  box?: FindingBox
  /** A tag's or callout's text, a table's title, a view's folded number. */
  text?: string | null
  rows?: string[][]
}

/** The entries of `kind` on page `pageId` of `index`. */
function pageEntries(index: DocumentIndex, pageId: string, kind: string): PageEntry[] {
  switch (kind) {
    case 'sheet':
      return (index.sheets ?? [])
        .filter((sheet) => sheet.pageId === pageId && sheet.confidence !== 'none')
        .map((sheet) => ({ entryId: sheet.entryId, box: ptBox(sheet.titleBlockMm) }))
    case 'view':
      return (index.sheets ?? [])
        .filter((sheet) => sheet.pageId === pageId)
        .flatMap((sheet) => sheet.views ?? [])
        .map((view) => ({
          entryId: view.entryId,
          box: ptBox(view.boxMm),
          text: view.number ? foldViewNumber(view.number) : null,
        }))
    case 'tag':
      return index.tags
        .filter((tag) => tag.pageId === pageId)
        .map((tag) => ({ entryId: tag.entryId, box: ptBox(tag.boxMm), text: tag.text }))
    case 'callout':
      return index.callouts
        .filter((callout) => callout.pageId === pageId)
        .map((callout) => ({
          entryId: callout.entryId,
          box: ptBox(callout.boxMm),
          text: callout.text,
        }))
    case 'table':
      return index.tables
        .filter((table) => table.pageId === pageId)
        .map((table) => ({
          entryId: table.entryId,
          box: ptBox(table.boxMm),
          text: table.title,
          rows: table.rows,
        }))
    case 'shape':
      return index.shapes
        .filter((shape) => shape.pageId === pageId)
        .map((shape) => ({ entryId: shape.entryId, box: ptBox(shape.boxMm) }))
    case 'spot':
      return index.spots
        .filter((spot) => spot.pageId === pageId)
        .map((spot) => ({ entryId: spot.entryId, box: ptBox(spot.boxMm) }))
    default:
      return []
  }
}

const rowText = (row: readonly string[] | undefined) =>
  (row ?? []).map((cell) => cell.trim().replace(/\s+/g, ' ').toUpperCase()).join('|')

/** The one entry nearest `at` within `limit` among `entries` (null: none, or a tie). */
function nearest(entries: readonly PageEntry[], at: FindingBox, limit: number): PageEntry | null {
  let best: PageEntry | null = null
  let bestDistance = Number.POSITIVE_INFINITY
  let tie = false
  for (const entry of entries) {
    if (!entry.box) continue
    const d = distance(entry.box, at)
    if (d > limit) continue
    if (d < bestDistance - 1e-6) {
      best = entry
      bestDistance = d
      tie = false
    } else if (Math.abs(d - bestDistance) <= 1e-6) tie = true
  }
  return tie ? null : best
}

const moveTo = (
  target: { documentId: string; pageId: string },
  entry: PageEntry,
  rowIndex?: number,
): FindingMove => ({
  ...target,
  entryId: entry.entryId,
  ...(entry.box ? { box: { ...entry.box } } : {}),
  ...(rowIndex !== undefined ? { rowIndex } : {}),
})

/** Where `ref` (on an earlier revision) goes on the current one, or null (see the file comment). */
function followRef(
  ref: { documentId: string; pageId: string; entryId: string; box?: FindingBox },
  from: DocumentIndex | null,
  to: DocumentIndex,
  target: { documentId: string; pageId: string },
  chain: readonly RevisionAlignmentTransform[] | null,
  rowIndex: number | undefined,
): FindingMove | null {
  const kind = entryKindOf(ref.entryId)
  const candidates = pageEntries(to, target.pageId, kind)
  if (!candidates.length) return null
  const old = from
    ? pageEntries(from, ref.pageId, kind).find((entry) => entry.entryId === ref.entryId)
    : undefined
  const oldBox = old?.box ?? ref.box
  const mapped = chain && oldBox ? mapBoxPt(chain, oldBox) : null
  switch (kind) {
    case 'sheet':
      return candidates.length === 1 ? moveTo(target, candidates[0]!) : null
    case 'view': {
      if (old?.text) {
        const same = candidates.filter((entry) => entry.text === old.text)
        return same.length === 1 ? moveTo(target, same[0]!) : null
      }
      if (!mapped) return null
      const found = nearest(
        candidates.filter((entry) => !entry.text),
        mapped,
        SHEET_VIEW_MATCH_PT,
      )
      return found && moveTo(target, found)
    }
    case 'tag':
    case 'callout':
    case 'table': {
      if (!mapped || !old) return null
      const same = candidates.filter((entry) => (entry.text ?? '') === (old.text ?? ''))
      const found = nearest(
        same,
        mapped,
        kind === 'table' ? FOLLOW.tableDistancePt : FOLLOW.distancePt,
      )
      if (!found) return null
      if (kind !== 'table' || rowIndex === undefined) return moveTo(target, found)
      // A schedule row by its text on the new table.
      const text = rowText(old.rows?.[rowIndex])
      const rows = (found.rows ?? []).flatMap((row, i) => (rowText(row) === text ? [i] : []))
      return text && rows.length === 1 ? moveTo(target, found, rows[0]) : null
    }
    case 'shape':
    case 'spot': {
      if (!mapped) return null
      const found = nearest(candidates, mapped, REATTACH_DISTANCE_PT)
      return found && moveTo(target, found)
    }
    default:
      return null
  }
}

/** The one entry of `ref`'s kind near its place on the current revision (Re-attach's candidate). */
function nearestOfKind(
  ref: { pageId: string; entryId: string; box?: FindingBox },
  to: DocumentIndex,
  target: { documentId: string; pageId: string },
  chain: readonly RevisionAlignmentTransform[],
): FindingMove | null {
  if (!ref.box) return null
  const kind = entryKindOf(ref.entryId)
  const found = nearest(
    pageEntries(to, target.pageId, kind),
    mapBoxPt(chain, ref.box),
    REATTACH_DISTANCE_PT,
  )
  return found && moveTo(target, found)
}

/**
 * `finding` with the references at `moves`' paths moved (document, page, entry, box; a schedule
 * row's index; an occurrence's point to its tag's centre; a note's view and region). A copy.
 */
export function retargetedFinding(
  finding: SetFinding,
  moves: Readonly<Record<string, FindingMove>>,
): SetFinding {
  const next = structuredClone(finding)
  for (const [path, move] of Object.entries(moves)) {
    const box = move.box ? { ...move.box } : undefined
    const entry =
      path === 'entry' && 'entry' in next
        ? next.entry
        : path === 'attachTo' && next.kind === 'correction'
          ? next.attachTo
          : path === 'row.table' && next.kind === 'element'
            ? next.row?.table
            : undefined
    if (entry) {
      entry.documentId = move.documentId
      entry.pageId = move.pageId
      entry.entryId = move.entryId
      if (box) entry.box = box
      else delete entry.box
      if (
        path === 'row.table' &&
        next.kind === 'element' &&
        next.row &&
        move.rowIndex !== undefined
      )
        next.row.index = move.rowIndex
      continue
    }
    if (path === 'scope.viewId' && (next.kind === 'note' || next.kind === 'exclusion')) {
      next.scope.documentId = move.documentId
      next.scope.pageId = move.pageId
      next.scope.viewId = move.entryId
      continue
    }
    const match = /^occurrences\.(\d+)\.(tagId|shapeId)$/.exec(path)
    const occurrence = match && next.kind === 'element' ? next.occurrences[Number(match[1])] : null
    if (match && occurrence) {
      occurrence.documentId = move.documentId
      occurrence.pageId = move.pageId
      occurrence[match[2] as 'tagId' | 'shapeId'] = move.entryId
      if (box && (match[2] === 'tagId' || !occurrence.tagId)) occurrence.at = centre(box)
    }
  }
  return next
}
