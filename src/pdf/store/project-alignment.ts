/**
 * Markups follow the sheet: the project store's read-time mapping of a sheet's records drawn on an
 * earlier revision onto its current revision, through the composed revision alignments of the
 * register (`revisionChain`), and back on write.
 *
 * - **Read** (`mapSheetRecords`, from `buildProjectView`): every record on an earlier revision whose
 *   chain maps is shown on the current revision in its coordinates (`map-records.ts`), so it is
 *   drawn, hit-tested, listed and exported there. Stored records are not touched: a corrected
 *   alignment moves every markup at the next view, without migrating data.
 * - **Write** (`restoreStoredRecords`, from `applyView`): a shown record that did not change is
 *   written back as stored (on its own revision); one that changed is written as shown, in the
 *   current revision's coordinates (rewritten on its first edit). A group and its members are
 *   rewritten together, so a group never lies on another page than its markups.
 * - **Stays:** a record whose chain stops (an alignment `failed` or not made yet, `pending`) stays
 *   on its revision (the view's earlier page version), flagged. A calibration that would collide on
 *   the current page (a second page scale, a region name or outline taken) stays too. An earlier
 *   page scale of the same ratio as the current page's own stays unflagged: it is the one intake
 *   carried over onto the new revision (`src/pdf/intake/carry-scales.ts`).
 * - **Left over**: a record on a page that is not a page of its sheet in the register (a revision a
 *   register step removed, or a revision the stored register does not hold yet: the sheets are
 *   saved before the register) is kept on its stored page id, untouched, flagged `stays` with
 *   reason `left-over`; the view holds that page as the sheet's earliest page version
 *   (`buildProjectView`), so the sheet stays readable, and a later register naming the page again
 *   (Undo) picks the record up as before.
 * - **Flags** (`revisionFlagsOf(view)`): records that stay (`stays`), records shown through an
 *   alignment that is only `auto-poor` (`poor`), and markups over an area Compare found changed in
 *   the current revision (`changed`, from the issue's saved Compare results): each shown markup as
 *   shown on the current revision against the regions' `newerMm`, each that stays on the revision
 *   Compare replaced against their `olderMm`, by the markup's geometry (`markupsOnChangedAreas`,
 *   SR3), not its bounding box.
 */
import type {
  IssueCompareBox,
  IssueCompareRegion,
  ProjectSheet,
} from '../../persistence/project-register'
import type { PdfCalibration } from '../model/calibration'
import type { PdfDocument } from '../model/document'
import type { PdfMarkupGroup } from '../model/group'
import type { PdfMarkup } from '../model/markup'
import { polygonsOverlap } from '../model/polygon'
import type { PdfSimilarityTransform } from '../model/page-alignment'
import { revisionChain, revisionChainKey } from '../revisions/chain'
import { mappedCalibration, mappedGroup, mappedMarkup } from '../revisions/map-records'
import { markupsOnChangedAreas } from '../takeoff/markup-in-area'
import { type SettledSheetRecords, stripSheetMarkup } from './project-content'
import type { ProjectRegister } from './project-pages'
import type { ProjectSheetContent } from './project-types'

/** Why a record is flagged after a new revision (see the file comment). */
export type RevisionFlag =
  /**
   * Left on its earlier revision: the alignment of revision `at` (a page id) failed, is not made
   * yet (`pending`), or the mapped calibration would collide on the current page (`conflict`); or
   * left over (`left-over`) on page `at`, which is not a page of the sheet in the register; or
   * moved onto page `at` unchanged by a Delete of an issue whose alignment was `failed` or missing
   * (`unaligned`, IO18; this session only, not saved: `ProjectViewInput.unaligned`).
   */
  | {
      kind: 'stays'
      sheetId: string
      reason: 'failed' | 'pending' | 'conflict' | 'left-over' | 'unaligned'
      at: string
    }
  /** Shown on the current revision through an alignment only `auto-poor`. */
  | { kind: 'poor'; sheetId: string }
  /**
   * A markup drawn on an earlier revision over an area Compare found changed; `boxMm` in the
   * coordinates of the page it is shown on (the region's `newerMm`, or `olderMm` for one that stays).
   */
  | { kind: 'changed'; sheetId: string; issueId: string; boxMm: IssueCompareBox }

/** One record shown moved: the stored original and what the view shows. */
export interface MovedRecord<T> {
  original: T
  shown: T
}

/** What a sheet's mapping moved, by record id. */
export interface MovedRecords {
  markups: ReadonlyMap<string, MovedRecord<PdfMarkup>>
  groups: ReadonlyMap<string, MovedRecord<PdfMarkupGroup>>
  calibrations: ReadonlyMap<string, MovedRecord<PdfCalibration>>
}

export interface MappedSheetRecords {
  records: SettledSheetRecords
  moved: MovedRecords
  /** Flags by record id (markups, groups, calibrations). */
  flags: ReadonlyMap<string, readonly RevisionFlag[]>
}

/** The saved Compare regions of the sheet's current revision against the revision it replaced. */
function changedAreas(
  register: ProjectRegister,
  sheet: ProjectSheet,
): { issueId: string; olderPageId: string; regions: IssueCompareRegion[] }[] {
  const current = sheet.revisions[sheet.revisions.length - 1]
  const out: { issueId: string; olderPageId: string; regions: IssueCompareRegion[] }[] = []
  for (const issue of register.project.issues ?? [])
    for (const result of issue.compare ?? [])
      if (
        result.sheetId === sheet.id &&
        result.newer.documentId === current.documentId &&
        result.newer.pageId === current.pageId &&
        result.regions.length
      )
        out.push({ issueId: issue.id, olderPageId: result.older.pageId, regions: result.regions })
  return out
}

/** Two ratios equal up to float noise (a carried page scale is a copy). */
const sameRatio = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a))

const memo = new WeakMap<
  SettledSheetRecords,
  { key: string; areas: unknown; result: MappedSheetRecords }
>()

const EMPTY_MOVED: MovedRecords = { markups: new Map(), groups: new Map(), calibrations: new Map() }

/**
 * `records` (settled, of sheet `sheetId`) as the view shows them (see the file comment), memoized
 * per records object and the sheet's alignments.
 */
export function mapSheetRecords(
  register: ProjectRegister,
  sheetId: string,
  records: SettledSheetRecords,
): MappedSheetRecords {
  const sheet = register.sheet(sheetId)
  const unchanged = { records, moved: EMPTY_MOVED, flags: new Map() }
  if (!sheet || !sheet.revisions.length) return unchanged
  const current = sheet.revisions[sheet.revisions.length - 1].pageId
  // Pages that are not the sheet's in the register: their records are left over.
  const leftOver = leftOverPageIds(register, sheetId, records)
  if (sheet.revisions.length < 2 && !leftOver.size) return unchanged
  const onEarlier = (pageId: string) => pageId !== current && !leftOver.has(pageId)
  if (
    !leftOver.size &&
    !records.markups.some((m) => onEarlier(m.pageId)) &&
    !records.groups.some((g) => onEarlier(g.pageId)) &&
    !records.calibrations.some((c) => onEarlier(c.pageId))
  )
    return unchanged
  const areas = changedAreas(register, sheet)
  const key = `${revisionChainKey(sheet)}#${[...leftOver].join(',')}`
  const kept = memo.get(records)
  if (kept && kept.key === key && JSON.stringify(kept.areas) === JSON.stringify(areas))
    return kept.result

  const chains = new Map<string, ReturnType<typeof revisionChain>>()
  const chainOf = (pageId: string) => {
    let chain = chains.get(pageId)
    if (!chain) chains.set(pageId, (chain = revisionChain(sheet, pageId)))
    return chain
  }
  const flags = new Map<string, RevisionFlag[]>()
  const flag = (id: string, value: RevisionFlag) => {
    const list = flags.get(id)
    if (list) list.push(value)
    else flags.set(id, [value])
  }
  /** The transform of a record's page, or null (flagged when it stays). */
  const transformOf = (id: string, pageId: string): PdfSimilarityTransform | null => {
    const chain = chainOf(pageId)
    if (chain.kind === 'stays') {
      flag(id, { kind: 'stays', sheetId, reason: chain.reason, at: chain.at })
      return null
    }
    if (chain.kind !== 'mapped') return null
    if (chain.confidence === 'auto-poor') flag(id, { kind: 'poor', sheetId })
    return chain.transform
  }
  for (const list of [records.markups, records.groups, records.calibrations])
    for (const record of list)
      if (leftOver.has(record.pageId))
        flag(record.id, { kind: 'stays', sheetId, reason: 'left-over', at: record.pageId })

  const movedMarkups = new Map<string, MovedRecord<PdfMarkup>>()
  const markups = records.markups.map((markup) => {
    if (!onEarlier(markup.pageId)) return markup
    const transform = transformOf(markup.id, markup.pageId)
    if (!transform) return markup
    const shown = mappedMarkup(markup, transform, current)
    movedMarkups.set(markup.id, { original: markup, shown })
    return shown
  })
  const movedGroups = new Map<string, MovedRecord<PdfMarkupGroup>>()
  const groups = records.groups.map((group) => {
    if (!onEarlier(group.pageId)) return group
    const transform = transformOf(group.id, group.pageId)
    if (!transform) return group
    const shown = mappedGroup(group, transform, current)
    movedGroups.set(group.id, { original: group, shown })
    return shown
  })

  // Calibrations: the current page's own first, then the earlier ones newest revision first.
  const scales = new Set<string>()
  const regions: { name: string; outline: PdfCalibration['region'] }[] = []
  const takes = (calibration: PdfCalibration) => {
    if (!calibration.region) return !scales.has(calibration.pageId)
    const name = calibration.region.name.trim().toLowerCase()
    return !regions.some(
      (other) =>
        other.name === name ||
        (other.outline && polygonsOverlap(other.outline.outline, calibration.region!.outline)),
    )
  }
  const hold = (calibration: PdfCalibration) => {
    if (!calibration.region) scales.add(calibration.pageId)
    else
      regions.push({
        name: calibration.region.name.trim().toLowerCase(),
        outline: calibration.region,
      })
  }
  for (const calibration of records.calibrations)
    if (!onEarlier(calibration.pageId) && !leftOver.has(calibration.pageId)) hold(calibration)
  const rank = (pageId: string) => sheet.revisions.findIndex((r) => r.pageId === pageId)
  const earlier = records.calibrations
    .map((calibration, index) => ({ calibration, index }))
    .filter(({ calibration }) => onEarlier(calibration.pageId))
    .sort((a, b) => rank(b.calibration.pageId) - rank(a.calibration.pageId) || a.index - b.index)
  const movedCalibrations = new Map<string, MovedRecord<PdfCalibration>>()
  const shownCalibration = new Map<number, PdfCalibration>()
  // The current page's own page scale: an earlier one of the same ratio is the one intake carried
  // over from it, so it stays on its revision unflagged.
  const ownScale = records.calibrations.find((each) => each.pageId === current && !each.region)
  for (const { calibration, index } of earlier) {
    if (!calibration.region && ownScale && sameRatio(ownScale.ratio, calibration.ratio)) continue
    const transform = transformOf(calibration.id, calibration.pageId)
    if (!transform) continue
    const shown = mappedCalibration(calibration, transform, current)
    if (!takes(shown)) {
      flags.delete(calibration.id)
      flag(calibration.id, { kind: 'stays', sheetId, reason: 'conflict', at: current })
      continue
    }
    hold(shown)
    movedCalibrations.set(calibration.id, { original: calibration, shown })
    shownCalibration.set(index, shown)
  }
  const calibrations = records.calibrations.map(
    (calibration, index) => shownCalibration.get(index) ?? calibration,
  )

  // Markups drawn on an earlier revision, over an area the current revision changed: as shown
  // (moved) against the newer boxes, those that stay on the replaced revision against the older.
  if (areas.length) {
    const shownMoved = [...movedMarkups.values()].map((entry) => entry.shown)
    const flaggedChanged = new Set<string>()
    for (const area of areas) {
      const staying = markups.filter(
        (markup) =>
          markup.pageId === area.olderPageId &&
          !movedMarkups.has(markup.id) &&
          !flaggedChanged.has(markup.id),
      )
      const hits = [
        ...markupsOnChangedAreas(
          shownMoved.filter((markup) => !flaggedChanged.has(markup.id)),
          area.regions,
          'newer',
        ).map((hit) => ({ ...hit, boxMm: hit.region.newerMm })),
        ...markupsOnChangedAreas(staying, area.regions, 'older').map((hit) => ({
          ...hit,
          boxMm: hit.region.olderMm,
        })),
      ]
      for (const hit of hits) {
        flaggedChanged.add(hit.markupId)
        flag(hit.markupId, {
          kind: 'changed',
          sheetId,
          issueId: area.issueId,
          boxMm: hit.boxMm,
        })
      }
    }
  }

  const result: MappedSheetRecords = {
    records: { markups, groups, calibrations },
    moved: { markups: movedMarkups, groups: movedGroups, calibrations: movedCalibrations },
    flags,
  }
  memo.set(records, { key, areas, result })
  return result
}

/**
 * The pages `records` (of sheet `sheetId`) lie on that are not pages of the sheet in `register`
 * (left over, see the file comment), in the order the records name them.
 */
export function leftOverPageIds(
  register: ProjectRegister,
  sheetId: string,
  records: Readonly<Record<'markups' | 'groups' | 'calibrations', readonly { pageId: string }[]>>,
): ReadonlySet<string> {
  const out = new Set<string>()
  if (!register.sheet(sheetId)) return out
  for (const list of [records.markups, records.groups, records.calibrations])
    for (const record of list)
      if (!out.has(record.pageId) && register.page(record.pageId)?.sheet.id !== sheetId)
        out.add(record.pageId)
  return out
}

// ── Back on write ────────────────────────────────────────────────────────────────────────────

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const withoutTime = (markup: PdfMarkup) => ({ ...markup, modifiedAt: '' })

/** The top group of `groupId` among `groups` (itself without a parent; stops on a cycle). */
function rootOf(groups: ReadonlyMap<string, PdfMarkupGroup>, groupId: string): string {
  let id = groupId
  const seen = new Set<string>()
  for (;;) {
    const parent = groups.get(id)?.parentGroupId
    if (!parent || seen.has(parent) || !groups.has(parent)) return id
    seen.add(id)
    id = parent
  }
}

/**
 * The records to store for a sheet edited in a view (`next`, stripped as stored), with each record
 * the view showed moved and did not change put back as stored (`previous`), and each that did
 * change kept as shown (see the file comment). Records that were not moved are kept as stored when
 * `sameStored` says only their modification time differs, as before.
 */
export function restoreStoredRecords(
  previous: ProjectSheetContent | undefined,
  next: ProjectSheetContent,
  moved: MovedRecords | undefined,
  sameStored: (stored: PdfMarkup, now: PdfMarkup) => boolean,
): ProjectSheetContent {
  const stored = new Map(previous?.markups.map((markup) => [markup.id, markup]))
  const storedGroups = new Map(previous?.groups.map((group) => [group.id, group]))
  const storedCalibrations = new Map(previous?.calibrations.map((each) => [each.id, each]))
  const movedMarkups = moved?.markups ?? new Map()
  const movedGroups = moved?.groups ?? new Map()
  const movedCalibrations = moved?.calibrations ?? new Map()

  // First pass: what is back as stored.
  const markupBack = new Set<string>()
  for (const markup of next.markups) {
    const was = movedMarkups.get(markup.id)
    if (
      was &&
      stored.has(markup.id) &&
      same(withoutTime(stripSheetMarkup(was.shown)), withoutTime(markup))
    )
      markupBack.add(markup.id)
  }
  const groupBack = new Set<string>()
  for (const group of next.groups) {
    const was = movedGroups.get(group.id)
    if (was && storedGroups.has(group.id) && same(was.shown, group)) groupBack.add(group.id)
  }
  // A group and its markups go together: one rewritten rewrites the whole group tree.
  const groupsById = new Map(next.groups.map((group) => [group.id, group]))
  const rewrittenRoots = new Set<string>()
  for (const markup of next.markups)
    if (movedMarkups.has(markup.id) && !markupBack.has(markup.id) && markup.groupId)
      rewrittenRoots.add(rootOf(groupsById, markup.groupId))
  for (const group of next.groups)
    if (movedGroups.has(group.id) && !groupBack.has(group.id))
      rewrittenRoots.add(rootOf(groupsById, group.id))
  // Members kept back whose group is rewritten (or the reverse) are rewritten too.
  for (const markup of next.markups)
    if (markup.groupId && rewrittenRoots.has(rootOf(groupsById, markup.groupId)))
      markupBack.delete(markup.id)
  for (const group of next.groups)
    if (rewrittenRoots.has(rootOf(groupsById, group.id))) groupBack.delete(group.id)

  return {
    ...next,
    markups: next.markups.map((markup) => {
      if (markupBack.has(markup.id)) return stored.get(markup.id)!
      if (movedMarkups.has(markup.id)) return markup
      const old = stored.get(markup.id)
      return old && sameStored(old, markup) ? old : markup
    }),
    groups: next.groups.map((group) =>
      groupBack.has(group.id) ? storedGroups.get(group.id)! : group,
    ),
    calibrations: next.calibrations.map((calibration) => {
      const was = movedCalibrations.get(calibration.id)
      return was && storedCalibrations.has(calibration.id) && same(was.shown, calibration)
        ? storedCalibrations.get(calibration.id)!
        : calibration
    }),
  }
}

// ── Flags on a view ──────────────────────────────────────────────────────────────────────────

const viewFlags = new WeakMap<PdfDocument, ReadonlyMap<string, readonly RevisionFlag[]>>()

/** Records the flags of a view (`buildProjectView`). */
export function setRevisionFlags(
  view: PdfDocument,
  flags: ReadonlyMap<string, readonly RevisionFlag[]>,
): void {
  if (flags.size) viewFlags.set(view, flags)
}

const NO_FLAGS: ReadonlyMap<string, readonly RevisionFlag[]> = new Map()

/**
 * The revision flags of a project view's records, by record id (markups, groups, calibrations):
 * what the UI shows on a markup that stayed on an earlier revision, follows through a poor
 * alignment, or lies over a changed area. Empty for any other document.
 */
export const revisionFlagsOf = (view: PdfDocument): ReadonlyMap<string, readonly RevisionFlag[]> =>
  viewFlags.get(view) ?? NO_FLAGS
