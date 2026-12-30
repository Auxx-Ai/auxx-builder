/**
 * The rows of the Revision links dialog. Pure but for `readRevisionLinkIndex`, which reads the
 * drawing index for it.
 *
 * - **Rows** are the newer issue's sheets in register order (RL3: a bulletin of 6 sheets is 6 rows).
 *   An older sheet appears as its pair, as a suggestion's other side, or with `all` as a row of its
 *   own with a gap on the newer side, which is never a problem. Spec sections are left out: they
 *   are not aligned (`job.ts`) and have no drawing to check.
 * - **Pairs** are the register's chains: intake paired them by number, and a fix made since stands.
 *   The older side is the revision in force as of the older issue (`revisionIndexAsOf`), so a sheet
 *   the older bulletin did not reissue still has its pair.
 * - **The check:** a pair's alignment over the revisions between its two sides (the weakest record,
 *   as `revisionChain` reads them) and its plan views' grid names. Grids are compared per direction
 *   and the weaker direction speaks: 80CD's 1–7 / A–F and 100CD's 7–14 / A–F are one gridline of
 *   seven, however many letters they share. An alignment a person confirmed is not checked again.
 * - **Suggestions:** the newer pages added in the issue or in a `different-area` pair, against the
 *   older pages with no revision in the newer issue or in a `different-area` pair, by title words,
 *   grids, view titles and level (`REVISION_LINKS`), best first, each page used once. Words naming
 *   a sheet's own level leave its titles first, so typical floors compare by what they draw; two
 *   levels that differ (after `levelMapping`, RL14) rule a pair out. Without index data for both
 *   sides there is no suggestion: the rows are the number pairs alone.
 * - **`levelMapping`** also marks a pair whose two sides map to different levels (a shift between
 *   the issues, RL11): S2.14 of 100CD beside S2.14 of 80CD is "Different level?", and S2.14 of 100CD
 *   is suggested as the revision of 80CD's S2.13.
 *
 * The changed ink behind "Not aligned (36 % changed)" and a revision's markups are not on the
 * register: `changedShareOf` and `markupCountOf` give them where the caller has them.
 */
import type { PageRef } from '../../../persistence/page-ref'
import {
  issueOrder,
  type ProjectIssue,
  type ProjectSheet,
  type RevisionAlignmentConfidence,
  revisionIndexAsOf,
} from '../../../persistence/project-register'
import { levelKey } from '../../../persistence/project-levels'
import type { SetDiscipline } from '../../../persistence/set-disciplines'
import { REVISION_LINKS } from '../../../config/revision-links-policy'
import type { DrawingIndexStore } from '../../../persistence/drawing-index-store'
import { type IndexedSheet, readDocumentIndex } from '../../drawing-index/index-view'
import { isTaggedPlan } from '../../drawing-index/view-tags'
import { compareNatural } from '../../../units/collation'
import type { SheetStore } from '../../store/types'

/** What the rows ask of a sheet file's index; every field may be empty. */
export interface RevisionLinkSheetFacts {
  /** The title as this revision's title block reads it; null: not read. */
  title: string | null
  /** The level its plan views name; null: none. */
  level: string | null
  /** Each plan view's grid names per direction ("1–7", "A–F"); a view without grids is left out. */
  planGrids: readonly (readonly (readonly string[])[])[]
  viewTitles: readonly string[]
}

/** The index data of the revisions, by page id. A page it does not know is simply not known. */
export interface RevisionLinkIndex {
  factsOf(pageId: string): RevisionLinkSheetFacts | null
}

/** The project level `levelName` of an issue's drawings is (its id); null: not known. */
export type RevisionLinkLevelMapping = (issueId: string, levelName: string) => string | null

export type RevisionLinkStatus =
  | 'linked'
  | 'different-area'
  | 'not-aligned'
  | 'poor'
  | 'suggested'
  | 'added'
  | 'not-in-newer'

/** One side of a row: a revision of a register sheet. */
export interface RevisionLinkSide extends PageRef {
  sheetId: string
  issueId: string
  /** Its place in the sheet's revisions (0 the oldest). */
  revisionIndex: number
  number: string
  /** This revision's title as read, else the sheet's; null: neither. */
  title: string | null
}

export interface RevisionLinkRow {
  /** Stable while the pair stands (React keys, the selected row). */
  id: string
  older: RevisionLinkSide | null
  newer: RevisionLinkSide | null
  status: RevisionLinkStatus
  /** The row's problem in words; null: nothing to say. */
  reason: string | null
  /** Of the pair's alignment; `pending`: no current record yet; null: not a register pair. */
  alignment: RevisionAlignmentConfidence | 'pending' | null
  /** Grid names shared in the weaker direction, of `gridsCompared`; null: nothing to compare. */
  sharedGrids: number | null
  gridsCompared: number | null
  /** A suggestion's score (0 to 1); null on other rows. */
  suggestionScore: number | null
  /** Both revisions' titles were read and differ. */
  titleChanged: boolean
  /** Markups on the older revision; null: not given (`markupCountOf`) or no older side. */
  markupCount: number | null
}

export interface RevisionLinkOptions {
  /** Rows for the older sheets with no revision in the newer issue too (All sheets). */
  all?: boolean
  /** Only the rows `isRevisionLinkProblem` takes (Problems only). */
  problemsOnly?: boolean
  levelMapping?: RevisionLinkLevelMapping
  /** The share of the ink that changed between a pair's revisions (0 to 1), where known. */
  changedShareOf?(older: RevisionLinkSide, newer: RevisionLinkSide): number | null
  /** The markups on a revision, where known. */
  markupCountOf?(older: RevisionLinkSide): number | null
}

type LinkProject = {
  sheets?: readonly ProjectSheet[]
  issues?: readonly Pick<ProjectIssue, 'id'>[]
}

/**
 * The two issues as `[newer, older]` by the project's issue order: any two can be picked in either
 * order (RL4), and a revision only has a revision before it in that order. Unknown issues stay put.
 */
export function orderedIssuePair(
  project: LinkProject,
  first: string,
  second: string,
): [string, string] {
  const order = issueOrder(project)
  const a = order.get(first)
  const b = order.get(second)
  return a !== undefined && b !== undefined && a < b ? [second, first] : [first, second]
}

// ── Comparing ────────────────────────────────────────────────────────────────────────────────

const IGNORED_WORDS: ReadonlySet<string> = new Set(REVISION_LINKS.ignoredTitleWords)

const wordsIn = (text: string): string[] => text.toLowerCase().match(/[a-z0-9]+/g) ?? []

/** The words saying which drawing `text` names: not the ignored ones, nor the sheet's own level. */
function drawingWords(text: string | null | undefined, level: string | null): Set<string> {
  if (!text) return new Set()
  const key = level ? levelKey(level) : null
  const levelWords = new Set(level ? wordsIn(level) : [])
  return new Set(
    wordsIn(text).filter(
      (word) =>
        !IGNORED_WORDS.has(word) && !levelWords.has(word) && !(key && levelKey(word) === key),
    ),
  )
}

/** Words in common over words in either; null when a side has none. */
function wordShare(a: ReadonlySet<string>, b: ReadonlySet<string>): number | null {
  if (!a.size || !b.size) return null
  let shared = 0
  for (const word of a) if (b.has(word)) shared++
  return shared / (a.size + b.size - shared)
}

interface GridOverlap {
  shared: number
  of: number
}

const gridStyle = (name: string): 'number' | 'letter' => (/^\d/.test(name) ? 'number' : 'letter')

const gridSet = (names: readonly string[]): Set<string> =>
  new Set(names.map((name) => name.trim().toUpperCase()).filter(Boolean))

/**
 * Two plan views' overlap in their weaker direction. A direction meets the other view's with the
 * most names in common among those of its kind (numbered or lettered), as a misread family of the
 * other kind would otherwise read as no overlap; null when no direction has enough names to tell.
 */
function viewOverlap(
  a: readonly (readonly string[])[],
  b: readonly (readonly string[])[],
): GridOverlap | null {
  const others = b.map(gridSet).filter((family) => family.size)
  let weakest: GridOverlap | null = null
  for (const names of a) {
    const family = gridSet(names)
    const style = family.size ? gridStyle([...family][0]!) : null
    let best: GridOverlap | null = null
    for (const other of others) {
      if (gridStyle([...other][0]!) !== style) continue
      let shared = 0
      for (const name of family) if (other.has(name)) shared++
      const of = Math.min(family.size, other.size)
      if (of < REVISION_LINKS.minComparedGrids) continue
      if (!best || shared > best.shared) best = { shared, of }
    }
    if (best && (!weakest || best.shared / best.of < weakest.shared / weakest.of)) weakest = best
  }
  return weakest
}

/** Two sheets' overlap: the plan views that agree best speak for the sheet. */
function sheetOverlap(
  a: RevisionLinkSheetFacts | null,
  b: RevisionLinkSheetFacts | null,
): GridOverlap | null {
  let best: GridOverlap | null = null
  for (const first of a?.planGrids ?? [])
    for (const second of b?.planGrids ?? []) {
      const overlap = viewOverlap(first, second)
      if (overlap && (!best || overlap.shared / overlap.of > best.shared / best.of)) best = overlap
    }
  return best
}

/** Each view title of the shorter list against its best match in the longer; null: nothing to read. */
function viewTitleShare(a: readonly Set<string>[], b: readonly Set<string>[]): number | null {
  const [few, many] = a.length <= b.length ? [a, b] : [b, a]
  if (!few.length) return null
  let total = 0
  for (const words of few) {
    let best = 0
    for (const other of many) best = Math.max(best, wordShare(words, other) ?? 0)
    total += best
  }
  return total / few.length
}

/** Whether two levels are the same one; null when it cannot be told. */
function sameLevel(
  a: Prepared,
  b: Prepared,
  levelMapping: RevisionLinkLevelMapping | undefined,
): boolean | null {
  const first = a.facts?.level
  const second = b.facts?.level
  if (!first || !second) return null
  const mappedFirst = levelMapping?.(a.side.issueId, first) ?? null
  const mappedSecond = levelMapping?.(b.side.issueId, second) ?? null
  if (mappedFirst !== null && mappedSecond !== null) return mappedFirst === mappedSecond
  return levelKey(first) === levelKey(second)
}

/** Whether `levelMapping` puts the two sides on different project levels (a shift, RL11). */
function levelsMappedApart(
  a: Prepared,
  b: Prepared,
  levelMapping: RevisionLinkLevelMapping | undefined,
): boolean {
  const first = a.facts?.level
  const second = b.facts?.level
  if (!levelMapping || !first || !second) return false
  const mappedFirst = levelMapping(a.side.issueId, first)
  const mappedSecond = levelMapping(b.side.issueId, second)
  return mappedFirst !== null && mappedSecond !== null && mappedFirst !== mappedSecond
}

/** A side made ready for comparing. */
interface Prepared {
  side: RevisionLinkSide
  sheet: ProjectSheet
  facts: RevisionLinkSheetFacts | null
  titleWords: Set<string>
  viewWords: Set<string>[]
}

function prepared(
  side: RevisionLinkSide,
  sheet: ProjectSheet,
  facts: RevisionLinkSheetFacts | null,
) {
  const level = facts?.level ?? null
  return {
    side,
    sheet,
    facts,
    titleWords: drawingWords(side.title, level),
    viewWords: (facts?.viewTitles ?? [])
      .map((title) => drawingWords(title, level))
      .filter((words) => words.size),
  } satisfies Prepared
}

/** How much `newer` looks like a revision of `older` (0 to 1); null: not a candidate. */
function suggestionScore(
  newer: Prepared,
  older: Prepared,
  levelMapping: RevisionLinkLevelMapping | undefined,
): number | null {
  if (!newer.facts || !older.facts) return null
  const disciplines = [newer.sheet.discipline, older.sheet.discipline]
  if (disciplines[0] && disciplines[1] && disciplines[0] !== disciplines[1]) return null
  const level = sameLevel(newer, older, levelMapping)
  if (level === false) return null
  const overlap = sheetOverlap(newer.facts, older.facts)
  const weights = REVISION_LINKS.suggestionWeights
  const parts: [number, number | null][] = [
    [weights.title, wordShare(newer.titleWords, older.titleWords)],
    [weights.grids, overlap && overlap.shared / overlap.of],
    [weights.viewTitles, viewTitleShare(newer.viewWords, older.viewWords)],
    [weights.level, level === null ? null : 1],
  ]
  let weight = 0
  let score = 0
  for (const [partWeight, value] of parts) {
    if (value === null) continue
    weight += partWeight
    score += partWeight * value
  }
  return weight >= REVISION_LINKS.minSuggestionEvidence ? score / weight : null
}

// ── The check of a pair ──────────────────────────────────────────────────────────────────────

const CONFIDENCE_RANK: Readonly<Record<Exclude<RevisionAlignmentConfidence, 'failed'>, number>> = {
  confirmed: 0,
  'auto-good': 1,
  'auto-poor': 2,
}

/** The pair's alignment over the revisions after `olderAt` up to `newerAt`: its weakest record. */
function pairAlignment(
  sheet: ProjectSheet,
  olderAt: number,
  newerAt: number,
): RevisionAlignmentConfidence | 'pending' {
  let weakest: Exclude<RevisionAlignmentConfidence, 'failed'> = 'confirmed'
  let pending = false
  for (let at = olderAt + 1; at <= newerAt; at++) {
    const alignment = sheet.revisions[at]!.alignment
    if (!alignment || alignment.fromRevision !== sheet.revisions[at - 1]!.pageId) pending = true
    else if (alignment.confidence === 'failed') return 'failed'
    else if (CONFIDENCE_RANK[alignment.confidence] > CONFIDENCE_RANK[weakest])
      weakest = alignment.confidence
  }
  return pending ? 'pending' : weakest
}

const sameWords = (a: string, b: string) => wordsIn(a).join(' ') === wordsIn(b).join(' ')

const notAlignedReason = (changedShare: number | null | undefined): string =>
  typeof changedShare === 'number'
    ? `Not aligned (${Math.round(changedShare * 100)} % changed)`
    : 'Not aligned'

function checkedPair(
  older: Prepared,
  newer: Prepared,
  alignment: RevisionAlignmentConfidence | 'pending',
  options: RevisionLinkOptions,
): Pick<RevisionLinkRow, 'status' | 'reason' | 'sharedGrids' | 'gridsCompared' | 'titleChanged'> {
  const overlap = sheetOverlap(older.facts, newer.facts)
  const grids = {
    sharedGrids: overlap ? overlap.shared : null,
    gridsCompared: overlap ? overlap.of : null,
  }
  const titles = [older.facts?.title, newer.facts?.title]
  const titleChanged = !!titles[0] && !!titles[1] && !sameWords(titles[0], titles[1])
  const base = { ...grids, titleChanged }
  const linked = {
    ...base,
    status: 'linked',
    reason: titleChanged ? 'Title changed' : null,
  } as const
  if (alignment === 'confirmed') return linked
  if (levelsMappedApart(older, newer, options.levelMapping))
    return { ...base, status: 'different-area', reason: 'Different level?' }
  const fewGrids = !!overlap && overlap.shared / overlap.of <= REVISION_LINKS.fewSharedGridShare
  if (fewGrids) return { ...base, status: 'different-area', reason: 'Different area?' }
  if (alignment === 'failed') {
    const titleShare =
      !overlap && titleChanged ? wordShare(older.titleWords, newer.titleWords) : null
    if (titleShare !== null && titleShare < REVISION_LINKS.differentTitleBelow)
      return { ...base, status: 'different-area', reason: 'Different area?' }
    return {
      ...base,
      status: 'not-aligned',
      reason: notAlignedReason(options.changedShareOf?.(older.side, newer.side)),
    }
  }
  if (alignment === 'auto-poor') return { ...base, status: 'poor', reason: 'Poor alignment' }
  return linked
}

// ── The rows ─────────────────────────────────────────────────────────────────────────────────

/** Whether Problems only shows `row` (a gap on the newer side and a plain added sheet do not). */
export const isRevisionLinkProblem = (row: RevisionLinkRow): boolean =>
  row.status === 'different-area' ||
  row.status === 'not-aligned' ||
  row.status === 'poor' ||
  row.status === 'suggested' ||
  row.titleChanged

/** The problems among `rows`: the 3 of "Check 3 sheets…" (RL7). */
export const revisionLinkProblems = (rows: readonly RevisionLinkRow[]): number =>
  rows.filter(isRevisionLinkProblem).length

function lastRevisionOfIssue(sheet: ProjectSheet, issueId: string): number {
  for (let at = sheet.revisions.length - 1; at >= 0; at--)
    if (sheet.revisions[at]!.issueId === issueId) return at
  return -1
}

/** The revisions a dialog on the two issues reads, once each (see `readRevisionLinkIndex`). */
function eachLinkRevision(
  project: LinkProject,
  newerIssueId: string,
  olderIssueId: string,
  visit: (sheet: ProjectSheet, newerAt: number, olderAt: number) => void,
): void {
  const order = issueOrder(project)
  for (const sheet of project.sheets ?? []) {
    if (sheet.kind === 'spec') continue
    const newerAt = lastRevisionOfIssue(sheet, newerIssueId)
    const olderAt = revisionIndexAsOf(sheet, order, olderIssueId)
    if (newerAt >= 0 || olderAt >= 0) visit(sheet, newerAt, olderAt)
  }
}

interface Entry {
  sheet: ProjectSheet
  older: Prepared | null
  newer: Prepared | null
  /** The row of the pair, an added sheet or a sheet not in the newer issue. */
  row: RevisionLinkRow
}

const NO_CHECK = {
  reason: null,
  alignment: null,
  sharedGrids: null,
  gridsCompared: null,
  suggestionScore: null,
  titleChanged: false,
} as const

/**
 * The dialog's rows for the two issues (see the file comment), the newer one first; they are put
 * in order (`orderedIssuePair`) if picked the other way round. `index` null: no index data.
 */
export function revisionLinkRows(
  project: LinkProject,
  newerIssueId: string,
  olderIssueId: string,
  index: RevisionLinkIndex | null | undefined,
  options: RevisionLinkOptions = {},
): RevisionLinkRow[] {
  const [newerId, olderId] = orderedIssuePair(project, newerIssueId, olderIssueId)
  if (newerId === olderId) return []
  const sideOf = (sheet: ProjectSheet, revisionIndex: number): Prepared => {
    const revision = sheet.revisions[revisionIndex]!
    const facts = index?.factsOf(revision.pageId) ?? null
    return prepared(
      {
        sheetId: sheet.id,
        documentId: revision.documentId,
        pageId: revision.pageId,
        issueId: revision.issueId,
        revisionIndex,
        number: sheet.number,
        title: facts?.title ?? sheet.title ?? null,
      },
      sheet,
      facts,
    )
  }
  const markupsOf = (older: Prepared | null) =>
    older ? (options.markupCountOf?.(older.side) ?? null) : null

  const entries: Entry[] = []
  eachLinkRevision(project, newerId, olderId, (sheet, newerAt, olderAt) => {
    const older = olderAt >= 0 ? sideOf(sheet, olderAt) : null
    const newer = newerAt >= 0 ? sideOf(sheet, newerAt) : null
    const id = `${sheet.id}:${older?.side.pageId ?? ''}:${newer?.side.pageId ?? ''}`
    let row: RevisionLinkRow
    if (older && newer) {
      const alignment = pairAlignment(sheet, olderAt, newerAt)
      row = {
        ...NO_CHECK,
        ...checkedPair(older, newer, alignment, options),
        id,
        older: older.side,
        newer: newer.side,
        alignment,
        markupCount: markupsOf(older),
      }
    } else
      row = {
        ...NO_CHECK,
        id,
        older: older?.side ?? null,
        newer: newer?.side ?? null,
        status: newer ? 'added' : 'not-in-newer',
        reason: newer ? 'Added' : null,
        markupCount: markupsOf(older),
      }
    entries.push({ sheet, older, newer, row })
  })

  // Suggestions, best first; the register's order among equals (`sort` is stable).
  const candidates: { newer: Entry; older: Entry; score: number; overlap: GridOverlap | null }[] =
    []
  const newerSides = entries.filter(
    (each) => each.row.status === 'added' || each.row.status === 'different-area',
  )
  const olderSides = entries.filter(
    (each) => each.row.status === 'not-in-newer' || each.row.status === 'different-area',
  )
  for (const newer of newerSides)
    for (const older of olderSides) {
      if (newer === older) continue
      const score = suggestionScore(newer.newer!, older.older!, options.levelMapping)
      if (score !== null && score >= REVISION_LINKS.strongSuggestion)
        candidates.push({
          newer,
          older,
          score,
          overlap: sheetOverlap(newer.newer!.facts, older.older!.facts),
        })
    }
  candidates.sort((a, b) => b.score - a.score)
  const usedNewer = new Set<Entry>()
  const usedOlder = new Set<Entry>()
  const suggestionOf = new Map<Entry, RevisionLinkRow>()
  for (const { newer, older, score, overlap } of candidates) {
    if (usedNewer.has(newer) || usedOlder.has(older)) continue
    usedNewer.add(newer)
    usedOlder.add(older)
    suggestionOf.set(newer, {
      ...NO_CHECK,
      id: `suggested:${older.sheet.id}:${older.older!.side.pageId}:${newer.newer!.side.pageId}`,
      older: older.older!.side,
      newer: newer.newer!.side,
      status: 'suggested',
      reason: 'Suggested: same drawing',
      sharedGrids: overlap ? overlap.shared : null,
      gridsCompared: overlap ? overlap.of : null,
      suggestionScore: score,
      markupCount: markupsOf(older.older),
    })
  }

  const rows: RevisionLinkRow[] = []
  for (const entry of entries) {
    const suggestion = suggestionOf.get(entry)
    const { status } = entry.row
    if (status === 'not-in-newer' && (!options.all || usedOlder.has(entry))) continue
    if (status !== 'added' || !suggestion) rows.push(entry.row)
    if (suggestion) rows.push(suggestion)
  }
  return options.problemsOnly ? rows.filter(isRevisionLinkProblem) : rows
}

// ── Link to another sheet ────────────────────────────────────────────────────────────────────

/** A sheet a revision could belong to, in Link to another sheet's list (RL21 to RL23). */
export interface RevisionLinkCandidate {
  sheetId: string
  number: string
  title: string | null
  discipline: SetDiscipline | undefined
  /** The revision shown for it: as of the older issue, else its first other revision. */
  side: RevisionLinkSide
  /** It has a revision as of the older issue. */
  inOlder: boolean
  /** The sheet the revision is on now. */
  current: boolean
  /** No revision of it in the newer issue yet, so nothing else is on that place. */
  free: boolean
  sameLevel: boolean | null
  sharedGrids: number | null
  gridsCompared: number | null
  /** How much the revision looks like a revision of it (`suggestionScore`); null: cannot be told. */
  score: number | null
}

/**
 * The sheets `newer` could be moved to, by sheet number, not in the register's order: a sheet added
 * in a later issue sits at the register's end, so only the numbers say what is next to what. Sheets
 * of another kind are left out (the link refuses them), and so is `newer`'s own sheet when this
 * revision is all it has.
 */
export function revisionLinkCandidates(
  project: LinkProject,
  newer: RevisionLinkSide,
  newerIssueId: string,
  olderIssueId: string,
  index: RevisionLinkIndex | null | undefined,
  options: Pick<RevisionLinkOptions, 'levelMapping'> = {},
): RevisionLinkCandidate[] {
  const order = issueOrder(project)
  const own = project.sheets?.find((sheet) => sheet.id === newer.sheetId)
  if (!own) return []
  const preparedNewer = prepared(newer, own, index?.factsOf(newer.pageId) ?? null)
  const candidates: RevisionLinkCandidate[] = []
  for (const sheet of project.sheets ?? []) {
    if (sheet.kind === 'spec' || (sheet.kind ?? null) !== (own.kind ?? null)) continue
    const olderAt = revisionIndexAsOf(sheet, order, olderIssueId)
    const at =
      olderAt >= 0 ? olderAt : sheet.revisions.findIndex((each) => each.pageId !== newer.pageId)
    if (at < 0) continue
    const revision = sheet.revisions[at]!
    const facts = index?.factsOf(revision.pageId) ?? null
    const side: RevisionLinkSide = {
      sheetId: sheet.id,
      documentId: revision.documentId,
      pageId: revision.pageId,
      issueId: revision.issueId,
      revisionIndex: at,
      number: sheet.number,
      title: facts?.title ?? sheet.title ?? null,
    }
    const other = prepared(side, sheet, facts)
    const overlap = sheetOverlap(preparedNewer.facts, facts)
    candidates.push({
      sheetId: sheet.id,
      number: sheet.number,
      title: side.title,
      discipline: sheet.discipline,
      side,
      inOlder: olderAt >= 0,
      current: sheet.id === newer.sheetId,
      free:
        sheet.id !== newer.sheetId &&
        !sheet.revisions.some((each) => each.issueId === newerIssueId),
      sameLevel: sameLevel(preparedNewer, other, options.levelMapping),
      sharedGrids: overlap ? overlap.shared : null,
      gridsCompared: overlap ? overlap.of : null,
      score: suggestionScore(preparedNewer, other, options.levelMapping),
    })
  }
  return candidates.sort((a, b) => compareNatural(a.number, b.number))
}

export interface RevisionLinkCandidateGroups {
  likely: readonly RevisionLinkCandidate[]
  /** The sheets next to the number, by number. */
  near: readonly RevisionLinkCandidate[]
}

/**
 * The list's first sheets in `discipline`: the likely ones, then those next to `number` (on both
 * sides of it, so its neighbors are one look away; RL23).
 */
export function groupRevisionLinkCandidates(
  candidates: readonly RevisionLinkCandidate[],
  number: string,
  discipline: SetDiscipline | 'all',
): RevisionLinkCandidateGroups {
  const inDiscipline =
    discipline === 'all' ? candidates : candidates.filter((each) => each.discipline === discipline)
  const likely = inDiscipline
    .filter(
      (each) =>
        !each.current && each.free && (each.score ?? 0) >= REVISION_LINKS.likelyLinkCandidate,
    )
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
    .slice(0, REVISION_LINKS.likelyLinkCandidates)
  const others = inDiscipline.filter((each) => !likely.includes(each))
  let anchor = others.findIndex((each) => compareNatural(each.number, number) >= 0)
  if (anchor < 0) anchor = others.length
  const near = new Set(
    others
      .map((each, at) => ({ each, away: at < anchor ? anchor - at - 0.5 : at - anchor }))
      .sort((a, b) => a.away - b.away)
      .slice(0, REVISION_LINKS.nearLinkCandidates)
      .map(({ each }) => each),
  )
  return { likely, near: others.filter((each) => near.has(each)) }
}

/** Why a sheet is in the list, in words ("Same level · 6 of 7 grids · No revision in 100CD"). */
export function revisionLinkCandidateWords(
  candidate: RevisionLinkCandidate,
  newerName: string,
): string {
  if (candidate.current) return 'Linked now'
  const words: string[] = []
  if (candidate.sameLevel) words.push('Same level')
  if (candidate.sharedGrids !== null)
    words.push(`${candidate.sharedGrids} of ${candidate.gridsCompared} grids`)
  words.push(candidate.free ? `No revision in ${newerName}` : `Has a revision in ${newerName}`)
  return words.join(' · ')
}

// ── From the drawing index ───────────────────────────────────────────────────────────────────

/** The facts the rows ask of an index's sheet entry. */
export function revisionLinkFactsOf(sheet: IndexedSheet): RevisionLinkSheetFacts {
  const views = sheet.views ?? []
  const plans = views.filter((view) => isTaggedPlan(view) || view.kind === 'rcp')
  return {
    title: sheet.title,
    level: plans.find((view) => view.level)?.level ?? null,
    planGrids: plans.flatMap((view) => {
      const grids = view.grids
      if (!grids) return []
      if (grids.families.length) return [grids.families.map((family) => family.names)]
      return grids.names.length ? [[grids.names]] : []
    }),
    viewTitles: views.flatMap((view) => (view.title ? [view.title] : [])),
  }
}

/**
 * The index data of the two issues' revisions, read file by file. Through `readDocumentIndex` and
 * not `SheetStore.indexOf`, which names every revision by the register: the older revision's own
 * title would be lost. A file that cannot be read is not known; `store` null knows nothing.
 */
export async function readRevisionLinkIndex(
  sheets: Pick<SheetStore, 'indexDocumentOf'>,
  store: DrawingIndexStore | null,
  project: LinkProject,
  newerIssueId: string,
  olderIssueId: string,
  signal?: AbortSignal,
): Promise<RevisionLinkIndex> {
  const facts = new Map<string, RevisionLinkSheetFacts>()
  const [newerId, olderId] = orderedIssuePair(project, newerIssueId, olderIssueId)
  const pages: PageRef[] = []
  eachLinkRevision(project, newerId, olderId, (sheet, newerAt, olderAt) => {
    for (const at of [newerAt, olderAt])
      if (at >= 0) {
        const { documentId, pageId } = sheet.revisions[at]!
        pages.push({ documentId, pageId })
      }
  })
  if (store)
    for (const ref of pages) {
      signal?.throwIfAborted()
      if (facts.has(ref.pageId)) continue
      const document = sheets.indexDocumentOf(ref)
      if (!document) continue
      const read = await readDocumentIndex(document, store).catch(() => null)
      const sheet = read?.sheets?.find((each) => each.pageId === ref.pageId)
      if (sheet) facts.set(ref.pageId, revisionLinkFactsOf(sheet))
    }
  return { factsOf: (pageId) => facts.get(pageId) ?? null }
}
