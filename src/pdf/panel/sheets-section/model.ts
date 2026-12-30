/**
 * The Sheets section's model (first the rail's Sheets grid's: the sheet is the identity): the
 * project register's sheets as rows, filtered, sorted and grouped, and the one filter the section
 * and the project tab's scroll share. Pure.
 *
 * - **A row** (`SheetCard`) is a sheet at its current revision: number, title, revision label,
 *   issue, and its sheet file (`sha256`). An expanded sheet is followed by rows of its earlier
 *   revisions, newest first (the current revision stays on top).
 * - **Filters:** disciplines (the register's `discipline`, else the number's prefix), Drawings or
 *   Specs (`kind: 'spec'`), issues (of the current revision), revision state (revised or not), a
 *   search over number and title (every word must match), and what a request asked for that the
 *   header has no control of (`sheetIds`, `revisions`: a link, the Drawing register). An issue's
 *   **changed** sheets are carried as the sheets the issue changed when it was picked (`changed`,
 *   kept current by the section: `marks.ts`), so the filter stays pure and serializable. A **sheet
 *   collection** (`collection`) is carried the same way, kept current by the section; unlike
 *   `sheetIds`, an empty one shows nothing, and Hide applies first (SC12), even over "<issue> ·
 *   changed".
 * - **Order and groups:** drawings by discipline in `SET_DISCIPLINES` order, then sheets without a
 *   discipline, then spec sections; inside a group by sheet number, numbers compared naturally
 *   ("A-2" before "A-10").
 * - **One filter (SR17):** the section's filter becomes the project scroll's
 *   (`sectionScrollFilter`): the scroll's own fields where they say the same, else the sheets the
 *   section shows as `sheetIds`; a filter set from elsewhere (`openProjectSheets`) is shown in the
 *   header as far as it can say it (`sectionFilterOf`).
 * - **The set as issued**: with Show as issued on, the issue picked is the set's (`asOfIssueId`),
 *   not a filter: each sheet's row is its revision in force at that issue (`current` on the card
 *   means the sheet's row in this set; its earlier revisions are those before it), sheets first
 *   issued later are left out, and "came with" (`issueIds`) does not apply; Changes only still
 *   narrows to the sheets that issue changed (`changed`). The picker lists every issue then
 *   (`allIssues`).
 * - **Hidden sheets**: the user's own layer under the filter (`SheetsHiddenView`), never a field of
 *   the filter, of `sectionScrollFilter` or of a route (HS8: Clear does not unhide). Off, the rows,
 *   groups and facets leave them out (a discipline every sheet of which is hidden has no chip and
 *   no group); Show hidden sheets lists them in place, faded (HS7); the "n hidden" chip's body
 *   lists only them; "<issue> · changed" lists the issue's hidden changed sheets, faded (HS4). The
 *   project scroll leaves them out by the tab (`withHiddenSheets`, `project-sheet-tab.ts`).
 */
import { naturalCollator } from '../../../units/collation'
import {
  currentRevision,
  issueOrder,
  type ProjectIssue,
  type ProjectSheet,
  revisionIndexAsOf,
  revisionLabel,
} from '../../../persistence/project-register'
import type { ProjectSheetsFilter, ProjectSheetsKind } from '../../../shell/project-sheets-route'
import type { ExpandNode } from '../../../ui/lib/expand/levels'
import {
  SET_DISCIPLINE_LABELS,
  SET_DISCIPLINES,
  type SetDiscipline,
  sheetNumberDiscipline,
} from '../../../persistence/set-disciplines'

export type SheetsGridKind = 'all' | 'drawings' | 'specs'
export type SheetsGridRevisionState = 'all' | 'revised' | 'original'

/** A group of the grid: a discipline, drawings without one, or the spec sections. */
export type SheetsGridGroupKey = SetDiscipline | 'none' | 'specs'

export interface SheetsGridFilter {
  /** Shown disciplines (`none`: drawings without one); empty: every discipline. */
  disciplines: readonly (SetDiscipline | 'none')[]
  kind: SheetsGridKind
  /** Sheets whose current revision came with one of these issues; empty: any. */
  issueIds: readonly string[]
  revision: SheetsGridRevisionState
  /** Words that must all be in the sheet's number or title (case-insensitive). */
  query: string
  /** Only these register sheets (a request's `sheetIds`); absent: no such limit. */
  sheetIds?: readonly string[]
  /** Sheets whose current revision is named one of these (a request's `revisions`). */
  revisions?: readonly string[]
  /**
   * "<issue> · changed": only the sheets issue `issueId` brought new, revised or still comparing,
   * or reissued while its narrative names them (`issueChangedSheetIds`). Takes the place of
   * `issueIds` (any of the sheet's revisions may be the issue's, not only the current).
   */
  changed?: { issueId: string; sheetIds: readonly string[] }
  /**
   * The sheet collection on (SC13), one at a time and the tab's (SC14): its sheets as of now, kept
   * current by the section (`keptCollectionFilter`). A request's or route's filter never carries it
   * (`sectionFilterOf`).
   */
  collection?: { id: string; sheetIds: readonly string[] }
  /**
   * Show as issued (IS1): the set as issue `asOfIssueId` left it (read-only); `issueIds` is empty
   * then (IS5), `changed` may narrow it to that issue's changed sheets.
   */
  asOfIssueId?: string
}

export const EMPTY_SHEETS_GRID_FILTER: SheetsGridFilter = {
  disciplines: [],
  kind: 'all',
  issueIds: [],
  revision: 'all',
  query: '',
}

/** One card: a sheet at one of its revisions. */
export interface SheetCard {
  /** Unique in the grid: the sheet id, plus `#n` for an earlier revision. */
  key: string
  sheetId: string
  number: string
  title: string
  group: SheetsGridGroupKey
  spec: boolean
  /** The revision's place, 0 oldest. */
  revisionIndex: number
  /** "Rev 3", "#2"; null for a sheet with one unnamed revision. */
  revisionLabel: string | null
  current: boolean
  revisionCount: number
  issueId: string | null
  issueName: string | null
  /** The revision's sheet file (its picture); null: a page of a member PDF (no picture here). */
  sha256: string | null
  documentId: string
  pageId: string
  /** The user hid the sheet (HS1): listed only by Show hidden sheets or a changed filter, faded. */
  hidden: boolean
}

export interface SheetsGridGroup {
  key: SheetsGridGroupKey
  label: string
  /** Sheets in the group (cards of earlier revisions not counted). */
  count: number
  cards: SheetCard[]
}

/**
 * The Sheets section's two levels as the expand keys read them: the discipline groups (by their
 * key) and under them the sheets with earlier revisions (by their sheet id). A group holds the
 * cards of a closed one too, so ⌘] reaches them.
 */
export function sheetsExpandNodes(
  groups: readonly SheetsGridGroup[],
  collapsed: ReadonlySet<SheetsGridGroupKey>,
  expanded: ReadonlySet<string>,
): ExpandNode[] {
  return groups.flatMap((group) => [
    {
      id: group.key,
      parentId: null,
      hasChildren: group.cards.length > 0,
      open: !collapsed.has(group.key),
    },
    ...group.cards.flatMap((card) =>
      card.current && card.revisionCount > 1
        ? [
            {
              id: card.sheetId,
              parentId: group.key,
              hasChildren: true,
              open: expanded.has(card.sheetId),
            },
          ]
        : [],
    ),
  ])
}

/** Short codes for the discipline chips (the UDS designators), "A", "S", "FP". */
export const DISCIPLINE_CODES: Readonly<Record<SetDiscipline, string>> = {
  architectural: 'A',
  structural: 'S',
  civil: 'C',
  mechanical: 'M',
  electrical: 'E',
  plumbing: 'P',
  'fire-protection': 'FP',
  landscape: 'L',
  general: 'G',
  'life-safety': 'LS',
  'hazardous-materials': 'H',
  survey: 'V',
  geotechnical: 'B',
  interiors: 'I',
  equipment: 'Q',
  'fire-alarm': 'FA',
  process: 'D',
  'distributed-energy': 'W',
  telecommunications: 'T',
  resource: 'R',
  contractor: 'Z',
  operations: 'O',
  other: 'X',
}

const GROUP_ORDER: readonly SheetsGridGroupKey[] = [...SET_DISCIPLINES, 'none', 'specs']

export const groupLabel = (key: SheetsGridGroupKey): string =>
  key === 'specs' ? 'Specifications' : key === 'none' ? 'No discipline' : SET_DISCIPLINE_LABELS[key]

/** The group of `sheet`: specs, its discipline, the discipline its number names, or none. */
export function groupOf(sheet: ProjectSheet): SheetsGridGroupKey {
  if (sheet.kind === 'spec') return 'specs'
  return sheet.discipline ?? sheetNumberDiscipline(sheet.number) ?? 'none'
}

/** Sheet numbers compared naturally ("A-2" < "A-10"), case-insensitive; then by id. */
export const compareSheets = (a: ProjectSheet, b: ProjectSheet): number =>
  naturalCollator.compare(a.number.trim(), b.number.trim()) ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

const wordsOf = (query: string) =>
  query
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word.length > 0)

/** Whether `sheet` passes `filter`. */
export function sheetMatches(sheet: ProjectSheet, filter: SheetsGridFilter): boolean {
  const spec = sheet.kind === 'spec'
  if (filter.kind === 'drawings' && spec) return false
  if (filter.kind === 'specs' && !spec) return false
  if (filter.disciplines.length && !spec) {
    const group = groupOf(sheet) as SetDiscipline | 'none'
    if (!filter.disciplines.includes(group)) return false
  }
  // A discipline filter alone leaves the spec sections out (they have none), unless asked for.
  if (filter.disciplines.length && spec && filter.kind !== 'specs') return false
  if (filter.changed && !filter.changed.sheetIds.includes(sheet.id)) return false
  // No check of its length, unlike `sheetIds`: an empty collection shows nothing.
  if (filter.collection && !filter.collection.sheetIds.includes(sheet.id)) return false
  if (filter.issueIds.length) {
    const issueId = currentRevision(sheet).issueId
    if (!issueId || !filter.issueIds.includes(issueId)) return false
  }
  if (filter.sheetIds?.length && !filter.sheetIds.includes(sheet.id)) return false
  if (filter.revisions?.length) {
    const name = currentRevision(sheet).revision?.trim().toLowerCase()
    if (!name || !filter.revisions.some((entry) => entry.trim().toLowerCase() === name))
      return false
  }
  if (filter.revision === 'revised' && sheet.revisions.length < 2) return false
  if (filter.revision === 'original' && sheet.revisions.length > 1) return false
  const words = wordsOf(filter.query)
  if (words.length) {
    const text = `${sheet.number} ${sheet.title ?? ''}`.toLowerCase()
    if (!words.every((word) => text.includes(word))) return false
  }
  return true
}

function cardOf(
  sheet: ProjectSheet,
  index: number,
  group: SheetsGridGroupKey,
  issues: ReadonlyMap<string, ProjectIssue>,
  hidden: boolean,
  /** The sheet's revision in the set shown (its current one, or as issued: IS2). */
  top: number = sheet.revisions.length - 1,
): SheetCard {
  const revision = sheet.revisions[index]
  const current = index === top
  const named = sheet.revisions.length > 1 || !!revision.revision
  return {
    key: current ? sheet.id : `${sheet.id}#${index}`,
    sheetId: sheet.id,
    number: sheet.number,
    title: sheet.title ?? '',
    group,
    spec: sheet.kind === 'spec',
    revisionIndex: index,
    revisionLabel: named ? revisionLabel(sheet, index) : null,
    current,
    revisionCount: top + 1,
    issueId: revision.issueId ?? null,
    issueName: (revision.issueId && issues.get(revision.issueId)?.name) || null,
    sha256: revision.sha256 ?? null,
    documentId: revision.documentId,
    pageId: revision.pageId,
    hidden,
  }
}

// ── Hidden sheets ────────────────────────────────────────────────

/**
 * How the section treats the user's hidden sheets: left out (`off`, the default each time the tab
 * opens, HS6), listed in place and faded (`shown`, Show hidden sheets, HS7), or listed alone
 * (`only`, the "n hidden" chip's body).
 */
export type HiddenSheetsShow = 'off' | 'shown' | 'only'

/** The user's hidden sheets and how the section shows them (never part of a filter, HS8). */
export interface SheetsHiddenView {
  hidden: ReadonlySet<string>
  show: HiddenSheetsShow
}

export const NO_HIDDEN_VIEW: SheetsHiddenView = Object.freeze({
  hidden: new Set<string>(),
  show: 'off',
})

/**
 * Whether the section lists sheet `sheetId` under `view` (before the filter): a shown sheet unless
 * only hidden ones are asked for; a hidden one with Show hidden sheets, or when "<issue> ·
 * changed" names it (HS4: the issue's changed sheets, the hidden ones faded).
 */
export function listsSheet(
  sheetId: string,
  view: SheetsHiddenView,
  filter?: Pick<SheetsGridFilter, 'changed'>,
): boolean {
  const hidden = view.hidden.has(sheetId)
  if (view.show === 'only') return hidden
  if (!hidden || view.show === 'shown') return true
  return !!filter?.changed?.sheetIds.includes(sheetId)
}

/** The register's sheets the user hid (those with a revision), as the footer counts them. */
export const hiddenSheetCount = (
  sheets: readonly ProjectSheet[],
  hidden: ReadonlySet<string>,
): number =>
  hidden.size
    ? sheets.reduce(
        (sum, sheet) => sum + (sheet.revisions.length && hidden.has(sheet.id) ? 1 : 0),
        0,
      )
    : 0

/**
 * The sheet to read when the one being read (`sheetId`) is hidden (move on): the next sheet in
 * `order` (the section's, which is the scroll's) not hidden, else the one before; null when no
 * other sheet is shown.
 */
export function nextShownSheet(
  order: readonly string[],
  sheetId: string,
  hidden: ReadonlySet<string>,
): string | null {
  const at = order.indexOf(sheetId)
  if (at < 0) return order.find((id) => !hidden.has(id)) ?? null
  for (let i = at + 1; i < order.length; i++) if (!hidden.has(order[i]!)) return order[i]!
  for (let i = at - 1; i >= 0; i--) if (!hidden.has(order[i]!)) return order[i]!
  return null
}

/**
 * The grid's groups for `sheets` under `filter`: each group's sheets in number order, an expanded
 * sheet (`expanded`) followed by its earlier revisions newest first. Empty groups are left out.
 * The user's hidden sheets as `hidden` says (`listsSheet`; default: none hidden).
 */
export function sheetsGridGroups(
  sheets: readonly ProjectSheet[],
  issues: readonly ProjectIssue[],
  filter: SheetsGridFilter,
  expanded: ReadonlySet<string> = new Set(),
  hidden: SheetsHiddenView = NO_HIDDEN_VIEW,
): SheetsGridGroup[] {
  const issueMap = new Map(issues.map((issue) => [issue.id, issue]))
  const byGroup = new Map<SheetsGridGroupKey, ProjectSheet[]>()
  // The set as issued (IS2): each sheet's revision in force then; sheets issued later left out.
  const asOf = filter.asOfIssueId && issueMap.has(filter.asOfIssueId) ? filter.asOfIssueId : null
  const order = asOf ? issueOrder({ issues }) : null
  const tops = new Map<string, number>()
  for (const sheet of sheets) {
    // Hide applies first under a collection (SC12): "<issue> · changed" does not bring one back.
    const listing = filter.collection ? undefined : filter
    if (!sheet.revisions.length || !listsSheet(sheet.id, hidden, listing)) continue
    if (asOf && order) {
      const top = revisionIndexAsOf(sheet, order, asOf)
      if (top < 0) continue
      tops.set(sheet.id, top)
    }
    if (!sheetMatches(sheet, filter)) continue
    const key = groupOf(sheet)
    const list = byGroup.get(key)
    if (list) list.push(sheet)
    else byGroup.set(key, [sheet])
  }
  const groups: SheetsGridGroup[] = []
  for (const key of GROUP_ORDER) {
    const list = byGroup.get(key)
    if (!list) continue
    list.sort(compareSheets)
    const cards: SheetCard[] = []
    for (const sheet of list) {
      const last = tops.get(sheet.id) ?? sheet.revisions.length - 1
      const isHidden = hidden.hidden.has(sheet.id)
      cards.push(cardOf(sheet, last, key, issueMap, isHidden, last))
      if (expanded.has(sheet.id))
        for (let index = last - 1; index >= 0; index--)
          cards.push(cardOf(sheet, index, key, issueMap, isHidden, last))
    }
    groups.push({ key, label: groupLabel(key), count: list.length, cards })
  }
  return groups
}

/** What the filter bar offers: the disciplines, issues and kinds present, with their counts. */
export interface SheetsGridFacets {
  disciplines: { key: SetDiscipline | 'none'; label: string; code: string; count: number }[]
  issues: { id: string; name: string; count: number }[]
  /** Every issue of the project, newest first (Show as issued picks any of them, IS1). */
  allIssues: { id: string; name: string; date: string }[]
  drawings: number
  specs: number
  revised: number
  /** The sheets listed before the filter: without the hidden ones unless they are shown. */
  total: number
  /** The register's sheets the user hid (the footer's "· 9 hidden"), however they are shown. */
  hidden: number
}

/** The facets of the sheets `hidden` lists (`listsSheet`, no filter; default: every sheet). */
export function sheetsGridFacets(
  sheets: readonly ProjectSheet[],
  issues: readonly ProjectIssue[],
  hidden: SheetsHiddenView = NO_HIDDEN_VIEW,
): SheetsGridFacets {
  const disciplines = new Map<SetDiscipline | 'none', number>()
  const byIssue = new Map<string, number>()
  let specs = 0
  let revised = 0
  let total = 0
  // Issues of sheets the user hid stay in the picker (HS4: "Bulletin 3 · changed 1 · 1 hidden"),
  // counting their shown sheets only (maybe none).
  const hiddenIssues = new Set<string>()
  for (const sheet of sheets) {
    if (!sheet.revisions.length) continue
    if (!listsSheet(sheet.id, hidden)) {
      const issueId = currentRevision(sheet).issueId
      if (issueId && hidden.hidden.has(sheet.id)) hiddenIssues.add(issueId)
      continue
    }
    total++
    if (sheet.revisions.length > 1) revised++
    const issueId = currentRevision(sheet).issueId
    if (issueId) byIssue.set(issueId, (byIssue.get(issueId) ?? 0) + 1)
    const group = groupOf(sheet)
    if (group === 'specs') specs++
    else disciplines.set(group, (disciplines.get(group) ?? 0) + 1)
  }
  return {
    disciplines: GROUP_ORDER.flatMap((key) => {
      if (key === 'specs') return []
      const count = disciplines.get(key)
      return count
        ? [
            {
              key,
              label: groupLabel(key),
              code: key === 'none' ? '–' : DISCIPLINE_CODES[key],
              count,
            },
          ]
        : []
    }),
    // Newest first: the project's issue order reversed (issue order, IO16: the history's order;
    // dates never order).
    issues: issues
      .filter((issue) => byIssue.has(issue.id) || hiddenIssues.has(issue.id))
      .map((issue) => ({ id: issue.id, name: issue.name, count: byIssue.get(issue.id) ?? 0 }))
      .reverse(),
    allIssues: issues
      .map((issue) => ({ id: issue.id, name: issue.name, date: issue.date }))
      .reverse(),
    drawings: total - specs,
    specs,
    revised,
    total,
    hidden: hiddenSheetCount(sheets, hidden.hidden),
  }
}

/** Whether `filter` narrows anything. */
export const isFiltered = (filter: SheetsGridFilter): boolean =>
  filter.disciplines.length > 0 ||
  filter.kind !== 'all' ||
  filter.issueIds.length > 0 ||
  filter.revision !== 'all' ||
  wordsOf(filter.query).length > 0 ||
  !!filter.sheetIds?.length ||
  !!filter.revisions?.length ||
  !!filter.changed ||
  !!filter.collection ||
  !!filter.asOfIssueId

/**
 * The project scroll's filter (`openProjectSheets`, `src/shell/project-sheets-route.ts`) for what
 * the grid shows: its disciplines, issues and kind, which the scroll filters by itself. A search,
 * a revision state and "No discipline" are not fields of their own: the grid adds the sheets it
 * shows as `sheetIds` when the filter is not exact (`scrollFilterIsExact`, `sectionScrollFilter`).
 * Order: by discipline, as the grid.
 */
export function scrollFilterOf(filter: SheetsGridFilter): ProjectSheetsFilter {
  const disciplines = filter.disciplines.includes('none')
    ? []
    : filter.disciplines.filter((key): key is SetDiscipline => key !== 'none')
  // A discipline filter leaves spec sections out (they have none), here as in the scroll.
  const kinds: ProjectSheetsKind[] | null =
    filter.kind === 'drawings' ? ['drawing'] : filter.kind === 'specs' ? ['spec'] : null
  return {
    ...(disciplines.length && { disciplines }),
    ...(filter.issueIds.length && { issueIds: [...filter.issueIds] }),
    ...(filter.asOfIssueId && { asOfIssueId: filter.asOfIssueId }),
    ...(kinds && { kinds }),
    order: 'discipline',
  }
}

/** Whether the scroll's filter shows exactly what the grid does (else it shows more). */
export const scrollFilterIsExact = (filter: SheetsGridFilter): boolean =>
  filter.revision === 'all' &&
  !wordsOf(filter.query).length &&
  !filter.disciplines.includes('none') &&
  !filter.changed &&
  !filter.collection

/** The sheets the grid shows, once each, in its order (earlier revisions' cards folded in). */
export function shownSheetIds(groups: readonly SheetsGridGroup[]): string[] {
  const seen = new Set<string>()
  for (const group of groups) for (const card of group.cards) seen.add(card.sheetId)
  return [...seen]
}

/**
 * "Open all M-" for one group: the scroll filtered to that discipline (with the grid's issues), or
 * to the spec sections; drawings without a discipline open every drawing.
 */
export function groupScrollFilter(
  group: SheetsGridGroup,
  filter: SheetsGridFilter,
): ProjectSheetsFilter {
  const issues = {
    ...(filter.issueIds.length ? { issueIds: [...filter.issueIds] } : {}),
    ...(filter.asOfIssueId ? { asOfIssueId: filter.asOfIssueId } : {}),
  }
  if (group.key === 'specs') return { ...issues, kinds: ['spec'], order: 'register' }
  if (group.key === 'none') return { ...issues, kinds: ['drawing'], order: 'discipline' }
  return { ...issues, disciplines: [group.key], kinds: ['drawing'], order: 'discipline' }
}

// ── The Sheets section (SR15 to SR17) ───────────────────────────────────────────────────────────

/** A request's own limits (`sheetIds`, `revisions`) are set: the header shows them as one chip. */
export const hasRequestLimits = (filter: SheetsGridFilter): boolean =>
  !!filter.sheetIds?.length || !!filter.revisions?.length

/** `filter` without a request's own limits (the chip's ×). */
export function withoutRequestLimits(filter: SheetsGridFilter): SheetsGridFilter {
  const { sheetIds: _ids, revisions: _revisions, ...rest } = filter
  return rest
}

/** A sheet id no register holds: a `sheetIds` limit that shows nothing (an empty one is none). */
export const NO_SHEET_ID = '\u0000none'

/**
 * The project scroll's filter for what the section shows (one filter, SR17): the scroll's own
 * fields where they say the same, else the shown sheets as `sheetIds` (a search, a revision state,
 * "No discipline", or a discipline only a sheet's number names: the scroll reads only the
 * register's `discipline`). Ordered by discipline, as the section groups.
 */
export function sectionScrollFilter(
  filter: SheetsGridFilter,
  sheets: readonly ProjectSheet[],
): ProjectSheetsFilter {
  if (!isFiltered(filter)) return { order: 'discipline' }
  const limits = {
    ...(filter.sheetIds?.length ? { sheetIds: [...filter.sheetIds] } : {}),
    ...(filter.revisions?.length ? { revisions: [...filter.revisions] } : {}),
  }
  const disciplinesExact =
    !filter.disciplines.length ||
    sheets.every(
      (sheet) =>
        sheet.kind === 'spec' ||
        !sheet.revisions.length ||
        groupOf(sheet) === (sheet.discipline ?? 'none'),
    )
  if (scrollFilterIsExact(filter) && disciplinesExact)
    return { ...scrollFilterOf(filter), ...limits }
  const shown = sheets.filter((sheet) => sheet.revisions.length && sheetMatches(sheet, filter))
  const { disciplines: _disciplines, ...rest } = scrollFilterOf(filter)
  return {
    ...rest,
    ...limits,
    sheetIds: shown.length ? shown.map((sheet) => sheet.id) : [NO_SHEET_ID],
  }
}

const DISCIPLINE_KEYS = new Set<string>(SET_DISCIPLINES)

/**
 * The section's filter for a scroll filter set from elsewhere (`openProjectSheets`: Home, the
 * Drawing register, a link): its disciplines, issues, kind and limits; no search, any revision.
 */
export function sectionFilterOf(scroll: ProjectSheetsFilter): SheetsGridFilter {
  const disciplines = (scroll.disciplines ?? []).filter((name): name is SetDiscipline =>
    DISCIPLINE_KEYS.has(name),
  )
  const kinds = scroll.kinds ?? []
  const kind: SheetsGridKind =
    kinds.length === 1 ? (kinds[0] === 'spec' ? 'specs' : 'drawings') : 'all'
  return {
    disciplines,
    kind,
    issueIds: [...(scroll.issueIds ?? [])],
    ...(scroll.asOfIssueId ? { asOfIssueId: scroll.asOfIssueId } : {}),
    revision: 'all',
    query: '',
    ...(scroll.sheetIds?.length ? { sheetIds: [...scroll.sheetIds] } : {}),
    ...(scroll.revisions?.length ? { revisions: [...scroll.revisions] } : {}),
  }
}

/**
 * `filter` with its collection as `collections` hold it now: the sheets rewritten after an edit here
 * or by a teammate, the field gone when the collection was deleted while on. Null: nothing to change.
 */
export function keptCollectionFilter(
  filter: SheetsGridFilter,
  collections: readonly { id: string; sheetIds: readonly string[] }[],
): SheetsGridFilter | null {
  const on = filter.collection
  if (!on) return null
  const now = collections.find((collection) => collection.id === on.id)
  if (!now) {
    const { collection: _gone, ...rest } = filter
    return rest
  }
  if (now.sheetIds.join('\n') === on.sheetIds.join('\n')) return null
  return { ...filter, collection: { id: on.id, sheetIds: [...now.sheetIds] } }
}

/**
 * The section's count: "11 of 312 sheets", "312 sheets", "1 sheet", and the user's hidden sheets
 * when there are any ("303 sheets · 9 hidden", HS5).
 */
export function sheetCountText(shown: number, total: number, hidden = 0): string {
  const noun = total === 1 ? 'sheet' : 'sheets'
  const count = shown === total ? `${total} ${noun}` : `${shown} of ${total} ${noun}`
  return hidden > 0 ? `${count} · ${hidden} hidden` : count
}

/**
 * What an empty section says while the project has shown sheets to filter (SC13). "No sheets in
 * <name> yet" only when the collection on itself holds none to show, whatever else is on; when its
 * sheets are there and a search or a chip leaves them out, the filter is why. The "n hidden" chip's
 * body asks for hidden sheets only, so there every sheet of the collection counts as its own.
 */
export function noSheetsShownText(
  sheets: readonly ProjectSheet[],
  issues: readonly ProjectIssue[],
  filter: SheetsGridFilter,
  collectionName: string | null | undefined,
  hidden: SheetsHiddenView = NO_HIDDEN_VIEW,
): string {
  if (!filter.collection || !collectionName) return 'No sheets match.'
  const view: SheetsHiddenView = hidden.show === 'only' ? { ...hidden, show: 'shown' } : hidden
  const own = { ...EMPTY_SHEETS_GRID_FILTER, collection: filter.collection }
  return sheetsGridGroups(sheets, issues, own, new Set(), view).length
    ? 'No sheets match.'
    : `No sheets in ${collectionName} yet`
}

/** The sheets a filter's groups hold (earlier revisions not counted). */
export const shownSheetCount = (groups: readonly SheetsGridGroup[]): number =>
  groups.reduce((sum, group) => sum + group.count, 0)

/** A discipline chip's toggle: `key` added to the filter's disciplines, or taken out. */
export function toggledDiscipline(
  filter: SheetsGridFilter,
  key: SheetsGridFilter['disciplines'][number],
): SheetsGridFilter {
  return {
    ...filter,
    disciplines: filter.disciplines.includes(key)
      ? filter.disciplines.filter((entry) => entry !== key)
      : [...filter.disciplines, key],
  }
}

/**
 * The issue filter set to `issueId` (`changed`: its changed sheets only, `changedSheetIds`), or to
 * any issue (`issueId` null). `asIssued` (Show as issued, IS1): the set as `issueId` left it
 * instead of a filter by it, "came with" cleared (IS5), narrowed by `changedSheetIds` when given.
 */
export function withIssue(
  filter: SheetsGridFilter,
  issueId: string | null,
  changedSheetIds?: readonly string[],
  asIssued = false,
): SheetsGridFilter {
  const { changed: _changed, asOfIssueId: _asOf, ...rest } = filter
  if (!issueId) return { ...rest, issueIds: [] }
  if (asIssued)
    return {
      ...rest,
      issueIds: [],
      asOfIssueId: issueId,
      ...(changedSheetIds ? { changed: { issueId, sheetIds: [...changedSheetIds] } } : {}),
    }
  if (!changedSheetIds) return { ...rest, issueIds: [issueId] }
  return { ...rest, issueIds: [], changed: { issueId, sheetIds: [...changedSheetIds] } }
}

/**
 * The issue the filter is set to, whether to its changed sheets only, and whether as issued (the
 * set that issue left, IS1); null: any issue, the current set.
 */
export function filterIssue(
  filter: SheetsGridFilter,
): { id: string; changed: boolean; asIssued: boolean } | null {
  if (filter.asOfIssueId)
    return { id: filter.asOfIssueId, changed: !!filter.changed, asIssued: true }
  if (filter.changed) return { id: filter.changed.issueId, changed: true, asIssued: false }
  return filter.issueIds[0] ? { id: filter.issueIds[0], changed: false, asIssued: false } : null
}
