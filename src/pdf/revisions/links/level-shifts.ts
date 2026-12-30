/**
 * The Levels tab's model: the levels two issues' drawings read lined up floor by floor, a run of
 * rows whose names differ by one step offered as one rule, and the manual edits. The rule itself
 * and how names are read through it are `persistence/level-shifts.ts`.
 *
 * - **Rows** line the two issues up in one pass that keeps their order and leaves gaps: by height
 *   where both have elevations (and never against them); else by what their plans show (grids and
 *   view title words with the level's own words taken out), so a typical floor one number apart
 *   still pairs; else only the same name. Names are compared in the project's frame, so a rule
 *   already applied leaves no problem behind, and a later issue numbered like a shifted one gets
 *   the same suggestion.
 * - **Which issue gets the rule:** the newer one, whose names then become the project's (RL16),
 *   unless the newer names are already the project's and the older ones are not; then the older
 *   issue is mapped and nothing is renamed.
 * - **Never applied without a click:** a suggestion is data. One read without elevations is marked
 *   `needsConfirm` (RL17). Sheet numbers are never read here or changed (RL18).
 *
 * Pure.
 */
import { LEVEL_SHIFTS } from '../../../config/pdf-policy'
import {
  applyLevelShift,
  type ApplyLevelShiftOptions,
  type LevelShift,
  type LevelShiftEdit,
  type LevelShiftInput,
  type LevelsNotSame,
  levelsNotSameErrors,
  mapLevelName,
  numberedLevel,
} from '../../../persistence/level-shifts'
import {
  foldName,
  levelKey,
  levelRank,
  type ProjectLevel,
} from '../../../persistence/project-levels'
import { SET_DISCIPLINES, type SetDiscipline } from '../../../persistence/set-disciplines'
import type { DocumentIndex } from '../../drawing-index/index-view'
import { readingLevelName } from '../../drawing-index/level-list'
import { isTaggedPlan } from '../../drawing-index/view-tags'

/** A level as one issue's drawings read it. */
export interface IssueLevel {
  name: string
  /** Its elevation per discipline, as the drawings write it; empty or absent: none read. */
  elevations?: readonly { discipline: SetDiscipline | null; elevationMm: number }[]
  /** The sheets naming it, as the drawings number them. */
  sheets?: readonly string[]
  /** The gridlines its plans show. */
  grids?: readonly string[]
  /** Its plans' titles. */
  viewTitles?: readonly string[]
}

/** What each issue's drawings read, by issue id (`issueLevelsOf`). */
export type LevelsByIssue = Readonly<Record<string, readonly IssueLevel[]>>

/** What the tab reads of the project. */
export interface LevelTabProject {
  levels?: readonly ProjectLevel[]
  levelShifts?: readonly LevelShift[]
  levelsNotSame?: readonly LevelsNotSame[]
  issues?: readonly { id: string; name: string; date: string }[]
}

/** One side of a row: the level as read, and its name in the project's frame. */
export interface LevelRowSide {
  level: IssueLevel
  name: string
  mappedName: string
}

/** A row of the tab, lowest first; a side is null where that issue has no level there. */
export interface LevelRow {
  key: string
  older: LevelRowSide | null
  newer: LevelRowSide | null
  /** What lined the two sides up; null for a row with one side. */
  by: 'height' | 'alike' | 'name' | null
  /** The names differ by one step in rank, newer over older (+1, −1); else null. */
  step: 1 | -1 | null
  /** The two sides are one floor by different names, in words; else null. */
  problem: string | null
}

/** A column of the Levels table: a discipline, or null for elevations with no known discipline. */
export type LevelColumn = SetDiscipline | null

/** Every discipline either issue read on `rows`, in the Set panel's order, unknown last (RL25). */
export function levelColumns(rows: readonly LevelRow[]): LevelColumn[] {
  const present = new Set<LevelColumn>()
  for (const row of rows)
    for (const side of [row.older, row.newer])
      for (const each of side?.level.elevations ?? []) present.add(each.discipline)
  return [
    ...SET_DISCIPLINES.filter((each) => present.has(each)),
    ...(present.has(null) ? [null] : []),
  ]
}

/** A cell of the Levels table. */
export interface LevelCell {
  /** The newer issue's elevation, else the older's. */
  elevationMm: number
  /** The older issue's, where the two differ. */
  wasMm: number | null
  /** Not the height most disciplines read on this floor. */
  differs: boolean
}

const elevationOf = (side: LevelRowSide | null, column: LevelColumn) =>
  side?.level.elevations?.find((each) => each.discipline === column)?.elevationMm

/** Elevations this close read as one in the table: a rounding, not another height (mm). */
const SAME_ELEVATION_MM = 1

/** The row's `column`; null: neither issue read it. */
export function levelCell(row: LevelRow, column: LevelColumn): LevelCell | null {
  const newer = elevationOf(row.newer, column)
  const older = elevationOf(row.older, column)
  const elevationMm = newer ?? older
  if (elevationMm === undefined) return null
  const side = row.newer?.level.elevations?.length ? row.newer : row.older
  const tally: { elevationMm: number; count: number }[] = []
  for (const each of side?.level.elevations ?? []) {
    const known = tally.find(
      (other) => Math.abs(other.elevationMm - each.elevationMm) <= SAME_ELEVATION_MM,
    )
    if (known) known.count++
    else tally.push({ elevationMm: each.elevationMm, count: 1 })
  }
  const common = tally.reduce<(typeof tally)[number] | null>(
    (best, each) => (!best || each.count > best.count ? each : best),
    null,
  )
  return {
    elevationMm,
    wasMm:
      newer !== undefined && older !== undefined && Math.abs(newer - older) > SAME_ELEVATION_MM
        ? older
        : null,
    differs: !!common && Math.abs(common.elevationMm - elevationMm) > SAME_ELEVATION_MM,
  }
}

/** A run of rows offered as one rule (RL11). Applied only on a click. */
export interface LevelShiftSuggestion {
  key: string
  /** The rule, for `applySuggestion`. */
  shift: LevelShiftInput
  /** Its issue's names become the project's (the newer issue's, RL16). */
  renames: boolean
  /** "From L13 up, 100CD names each level one higher." */
  words: string
  /** "100CD names each level one higher from L13 up.": the settings page's notice (LR4). */
  notice: string
  /** The rows it covers. */
  rowKeys: string[]
  /** Read without elevations: ask before applying (RL17). */
  needsConfirm: boolean
}

/** A name short: "LEVEL 13" as L13, "LEVEL B2" as B2, a word as it is. */
function shortName(name: string): string {
  const level = numberedLevel(name)
  return level && !level.family ? `L${level.number}${level.suffix}` : (levelKey(name) ?? name)
}

/** The words of a view title that say what it draws, not which floor. */
function titleWords(title: string, level: string): string[] {
  const own = new Set(foldName(level).split(' '))
  return foldName(title)
    .split(/[^A-Z0-9]+/)
    .filter(
      (word) =>
        word.length > 2 &&
        !/\d/.test(word) &&
        !own.has(word) &&
        !['LEVEL', 'FLOOR', 'THE'].includes(word),
    )
}

const overlap = (a: ReadonlySet<string>, b: ReadonlySet<string>): number | null => {
  if (!a.size || !b.size) return null
  const shared = [...a].filter((each) => b.has(each)).length
  return shared / (a.size + b.size - shared)
}

/** How alike two levels' plans are (0 to 1), by what both sides have; 0 with nothing to compare. */
function similarity(a: IssueLevel & { name: string }, b: IssueLevel & { name: string }): number {
  const words = (level: IssueLevel) =>
    new Set((level.viewTitles ?? []).flatMap((title) => titleWords(title, level.name)))
  const parts = [
    overlap(new Set(a.grids ?? []), new Set(b.grids ?? [])),
    overlap(words(a), words(b)),
  ].filter((part): part is number => part !== null)
  return parts.length ? parts.reduce((sum, part) => sum + part, 0) / parts.length : 0
}

/** How far apart two levels' elevations are (the same discipline first); null with none to compare. */
function heightApart(a: IssueLevel, b: IssueLevel): number | null {
  const [first, second] = [a.elevations ?? [], b.elevations ?? []]
  if (!first.length || !second.length) return null
  const same = first.flatMap((x) =>
    second.filter((y) => y.discipline === x.discipline).map((y) => [x, y] as const),
  )
  const pairs = same.length ? same : first.flatMap((x) => second.map((y) => [x, y] as const))
  return Math.min(...pairs.map(([x, y]) => Math.abs(x.elevationMm - y.elevationMm)))
}

const sideOf = (shifts: readonly LevelShift[], issueId: string, level: IssueLevel) => ({
  level,
  name: level.name,
  mappedName: mapLevelName(shifts, issueId, level.name),
})

const lowestFirst = (levels: readonly IssueLevel[]): IssueLevel[] => {
  const height = (level: IssueLevel) => level.elevations?.[0]?.elevationMm ?? 0
  const seen = new Set<string>()
  return levels
    .filter((level) => {
      const key = levelKey(level.name)
      return !!key && !seen.has(key) && !!seen.add(key)
    })
    .sort((a, b) => levelRank(a.name) - levelRank(b.name) || height(a) - height(b))
}

/**
 * The rows of the tab (RL10): the two issues' levels lined up, lowest first, with gaps. See the file
 * comment for what lines them up.
 */
export function levelRows(
  project: LevelTabProject,
  newerIssueId: string,
  olderIssueId: string,
  levelsByIssue: LevelsByIssue,
): LevelRow[] {
  const shifts = project.levelShifts ?? []
  const older = lowestFirst(levelsByIssue[olderIssueId] ?? []).map((level) =>
    sideOf(shifts, olderIssueId, level),
  )
  const newer = lowestFirst(levelsByIssue[newerIssueId] ?? []).map((level) =>
    sideOf(shifts, newerIssueId, level),
  )
  const split = new Set(
    (project.levelsNotSame ?? []).flatMap((pair) => {
      const key = (a: string, b: string) => `${levelKey(a)}|${levelKey(b)}`
      if (pair.issueId === olderIssueId && pair.otherIssueId === newerIssueId)
        return [key(pair.name, pair.otherName)]
      if (pair.issueId === newerIssueId && pair.otherIssueId === olderIssueId)
        return [key(pair.otherName, pair.name)]
      return []
    }),
  )
  const { score } = LEVEL_SHIFTS
  /** What pairing two levels is worth and what lined them up; null: they are not one floor. */
  const pairing = (a: LevelRowSide, b: LevelRowSide) => {
    if (split.has(`${levelKey(a.name)}|${levelKey(b.name)}`)) return null
    const same = levelKey(a.mappedName) === levelKey(b.mappedName)
    const bonus = same ? score.sameName : 0
    // A link says so by hand (RL13), whatever the elevations read.
    const linked =
      same &&
      shifts.some((shift) => shift.toName && levelKey(shift.toName) === levelKey(a.mappedName))
    const apart = heightApart(a.level, b.level)
    if (apart !== null && !linked) {
      if (apart > LEVEL_SHIFTS.elevationToleranceMm) return null
      return { worth: score.height + bonus, by: 'height' as const }
    }
    if (similarity(a.level, b.level) >= LEVEL_SHIFTS.minSimilarity)
      return { worth: score.alike + bonus, by: 'alike' as const }
    return same ? { worth: score.name + bonus, by: 'name' as const } : null
  }
  // The best order-keeping alignment: pairs and gaps, from the top of both lists down.
  const best = Array.from({ length: older.length + 1 }, () =>
    new Array<number>(newer.length + 1).fill(0),
  )
  for (let i = older.length - 1; i >= 0; i--)
    best[i][newer.length] = best[i + 1][newer.length] + score.gap
  for (let j = newer.length - 1; j >= 0; j--)
    best[older.length][j] = best[older.length][j + 1] + score.gap
  for (let i = older.length - 1; i >= 0; i--)
    for (let j = newer.length - 1; j >= 0; j--) {
      const pair = pairing(older[i], newer[j])
      best[i][j] = Math.max(
        pair ? pair.worth + best[i + 1][j + 1] : Number.NEGATIVE_INFINITY,
        score.gap + best[i + 1][j],
        score.gap + best[i][j + 1],
      )
    }
  const rows: LevelRow[] = []
  const issueName = (id: string) => project.issues?.find((issue) => issue.id === id)?.name ?? id
  let [i, j] = [0, 0]
  while (i < older.length || j < newer.length) {
    const pair = i < older.length && j < newer.length ? pairing(older[i], newer[j]) : null
    if (pair && best[i][j] === pair.worth + best[i + 1][j + 1]) {
      const [a, b] = [older[i], newer[j]]
      const differs = levelKey(a.mappedName) !== levelKey(b.mappedName)
      const [ra, rb] = [numberedLevel(a.mappedName), numberedLevel(b.mappedName)]
      const gap = ra && rb && ra.family === rb.family ? rb.rank - ra.rank : null
      rows.push({
        key: `${levelKey(a.name)}|${levelKey(b.name)}`,
        older: a,
        newer: b,
        by: pair.by,
        step: differs && (gap === 1 || gap === -1) ? gap : null,
        problem: differs
          ? pair.by === 'height'
            ? `${shortName(b.name)} in ${issueName(newerIssueId)} is at ${shortName(a.name)}’s height in ${issueName(olderIssueId)}`
            : `${shortName(b.name)} in ${issueName(newerIssueId)} shows what ${shortName(a.name)} shows in ${issueName(olderIssueId)}`
          : null,
      })
      i++
      j++
    } else if (
      i < older.length &&
      (j >= newer.length || best[i][j] === score.gap + best[i + 1][j])
    ) {
      rows.push({
        key: `${levelKey(older[i].name)}|`,
        older: older[i],
        newer: null,
        by: null,
        step: null,
        problem: null,
      })
      i++
    } else {
      rows.push({
        key: `|${levelKey(newer[j].name)}`,
        older: null,
        newer: newer[j],
        by: null,
        step: null,
        problem: null,
      })
      j++
    }
  }
  return rows
}

/** How many of `sides`' names are the project's level of that name at that height. */
function projectAgreement(
  levels: readonly ProjectLevel[],
  sides: readonly (LevelRowSide | null)[],
): number {
  return sides.filter((side) => {
    if (!side) return false
    const key = levelKey(side.name)
    const level = levels.find((each) => levelKey(each.name) === key)
    if (!level) return false
    const apart = heightApart(side.level, { name: level.name, elevations: level.elevations })
    return apart === null || apart <= LEVEL_SHIFTS.elevationToleranceMm
  }).length
}

/**
 * The shifts between two issues (RL11, RL17): each run of consecutive rows whose names differ by
 * the same step is one suggestion, the rows with one side not breaking it (a bulletin holds only
 * some floors, RL3). Elevations agreeing make it firm; without them it needs a few rows that show
 * the same, and asks (`needsConfirm`).
 */
export function levelShiftSuggestions(
  project: LevelTabProject,
  newerIssueId: string,
  olderIssueId: string,
  levelsByIssue: LevelsByIssue,
): LevelShiftSuggestion[] {
  const rows = levelRows(project, newerIssueId, olderIssueId, levelsByIssue)
  const paired = rows.filter((row) => row.older && row.newer)
  const issueName = (id: string) => project.issues?.find((issue) => issue.id === id)?.name ?? id
  const suggestions: LevelShiftSuggestion[] = []
  for (let at = 0; at < paired.length; at++) {
    const { step } = paired[at]
    if (!step) continue
    const family = numberedLevel((paired[at].newer as LevelRowSide).mappedName)?.family
    let end = at
    while (
      end + 1 < paired.length &&
      paired[end + 1].step === step &&
      numberedLevel((paired[end + 1].newer as LevelRowSide).mappedName)?.family === family
    )
      end++
    const run = paired.slice(at, end + 1)
    const firm = run.every((row) => row.by === 'height')
    if (firm || run.length >= LEVEL_SHIFTS.minRowsWithoutElevations) {
      suggestions.push(
        suggestionOf(project, run, step, {
          below: paired.slice(0, at).some((row) => sameFamily(row, family)),
          above: paired.slice(end + 1).some((row) => sameFamily(row, family)),
          newerIssueId,
          olderIssueId,
          firm,
          issueName,
        }),
      )
    }
    at = end
  }
  return suggestions
}

const sameFamily = (row: LevelRow, family: string | undefined) =>
  numberedLevel((row.newer as LevelRowSide).mappedName)?.family === family

function suggestionOf(
  project: LevelTabProject,
  run: readonly LevelRow[],
  newerOverOlder: 1 | -1,
  context: {
    below: boolean
    above: boolean
    newerIssueId: string
    olderIssueId: string
    firm: boolean
    issueName: (id: string) => string
  },
): LevelShiftSuggestion {
  const { below, above, newerIssueId, olderIssueId } = context
  const levels = project.levels ?? []
  const onNewer =
    projectAgreement(
      levels,
      run.map((row) => row.newer),
    ) <=
    projectAgreement(
      levels,
      run.map((row) => row.older),
    )
  const own = (row: LevelRow) => (onNewer ? row.newer : row.older) as LevelRowSide
  const other = (row: LevelRow) => (onNewer ? row.older : row.newer) as LevelRowSide
  const step = (onNewer ? newerOverOlder : -newerOverOlder) as 1 | -1
  const first = numberedLevel(own(run[0]).name)
  const [low, high] = [run[0], run[run.length - 1]]
  // A run with a row of the same names on one side ends there; open on the far side. Open on both
  // sides, it starts at the floor nearest grade.
  const belowGrade = (first?.rank ?? 0) < 0
  const down = above ? !below : !below && belowGrade
  const start = down ? high : low
  const issueId = onNewer ? newerIssueId : olderIssueId
  const shift: LevelShiftInput = {
    issueId,
    fromKey: levelKey(own(start).name) as string,
    step,
    ...(down ? { down: true as const } : {}),
    ...(below && above ? { throughKey: levelKey(own(high).name) as string } : {}),
  }
  const from = shortName(other(start).name)
  const direction = down ? 'down' : 'up'
  const issue = context.issueName(issueId)
  const oneStep = `one ${step > 0 ? 'higher' : 'lower'}`
  const words = `From ${from} ${direction}, ${issue} names each level ${oneStep}.`
  return {
    key: `${issueId}|${shift.fromKey}|${step}`,
    shift,
    renames: onNewer,
    words,
    notice: `${issue} names each level ${oneStep} from ${from} ${direction}.`,
    rowKeys: run.map((row) => row.key),
    needsConfirm: !context.firm,
  }
}

/** A suggestion applied: its rule, and the project's names when its issue is the newer one. */
export const applySuggestion = (
  project: Parameters<typeof applyLevelShift>[0],
  suggestion: Pick<LevelShiftSuggestion, 'shift' | 'renames'>,
  options: ApplyLevelShiftOptions = {},
): LevelShiftEdit =>
  applyLevelShift(project, suggestion.shift, { rename: suggestion.renames, ...options })

/**
 * Shift from here (RL13): +1 or −1 for this row and every row above or below it, in `issueId`'s own
 * names. `name`: the row's name as that issue reads it.
 */
export function shiftFromHere(
  project: Parameters<typeof applyLevelShift>[0],
  request: { issueId: string; name: string; step: 1 | -1; direction: 'above' | 'below' },
  options: ApplyLevelShiftOptions = {},
): LevelShiftEdit {
  const key = levelKey(request.name)
  if (!key || !numberedLevel(request.name))
    return { refusal: `${request.name} has no number to shift.` }
  return applyLevelShift(
    project,
    {
      issueId: request.issueId,
      fromKey: key,
      step: request.step,
      ...(request.direction === 'below' ? { down: true as const } : {}),
    },
    options,
  )
}

/**
 * This level is that one (RL13, dragged onto another row): `name` of `issueId`'s drawings is the
 * project's level `toName`, whatever their numbers. One rule, so one undo step.
 */
export function linkLevels(
  project: Parameters<typeof applyLevelShift>[0],
  request: { issueId: string; name: string; toName: string },
  options: ApplyLevelShiftOptions = {},
): LevelShiftEdit {
  const key = levelKey(request.name)
  if (!key) return { refusal: 'A level needs a name.' }
  return applyLevelShift(
    project,
    { issueId: request.issueId, fromKey: key, toName: request.toName },
    { shownName: request.name, ...options },
  )
}

/**
 * Not the same level (RL13, a row split): the two names are kept apart in this pair of issues, and
 * a rule that made them one is left for the person to remove. One undo step.
 */
export function markNotSameLevel(
  project: Pick<LevelTabProject, 'levelsNotSame'>,
  pair: LevelsNotSame,
): { levelsNotSame: LevelsNotSame[] } | { refusal: string } {
  const list = [...(project.levelsNotSame ?? [])]
  const sameKey = (a: string, b: string) => levelKey(a) === levelKey(b)
  const held = list.some(
    (each) =>
      (each.issueId === pair.issueId &&
        each.otherIssueId === pair.otherIssueId &&
        sameKey(each.name, pair.name) &&
        sameKey(each.otherName, pair.otherName)) ||
      (each.issueId === pair.otherIssueId &&
        each.otherIssueId === pair.issueId &&
        sameKey(each.name, pair.otherName) &&
        sameKey(each.otherName, pair.name)),
  )
  if (!held) list.push({ ...pair })
  const errors = levelsNotSameErrors(list)
  return errors.length ? { refusal: errors[0] } : { levelsNotSame: list }
}

/**
 * What each issue's drawings read (RL10): per issue, each level named by a plan view or a levels
 * reading on a page of that issue, as the page writes it, with its elevations, sheets, grids and
 * view titles. Pages not in the register belong to no issue.
 */
export function issueLevelsOf(
  indexes: readonly DocumentIndex[],
  register:
    | readonly { revisions: readonly { documentId: string; pageId: string; issueId?: string }[] }[]
    | undefined,
): Record<string, IssueLevel[]> {
  const issues = new Map<string, string>()
  for (const sheet of register ?? [])
    for (const revision of sheet.revisions)
      if (revision.issueId)
        issues.set(`${revision.documentId}|${revision.pageId}`, revision.issueId)
  type Open = {
    name: string
    readings: Map<SetDiscipline | null, number[]>
    sheets: Set<string>
    grids: Set<string>
    viewTitles: Set<string>
  }
  const byIssue = new Map<string, Map<string, Open>>()
  const levelAt = (documentId: string, pageId: string, name: string): Open | null => {
    const issueId = issues.get(`${documentId}|${pageId}`)
    const key = levelKey(name)
    if (!issueId || !key || key === 'FOUNDATION') return null
    const levels = byIssue.get(issueId) ?? new Map<string, Open>()
    byIssue.set(issueId, levels)
    const open = levels.get(key) ?? {
      name,
      readings: new Map(),
      sheets: new Set<string>(),
      grids: new Set<string>(),
      viewTitles: new Set<string>(),
    }
    levels.set(key, open)
    return open
  }
  const seen = new Set<string>()
  for (const index of indexes) {
    if (seen.has(index.documentId)) continue
    seen.add(index.documentId)
    const disciplines = new Map<string, SetDiscipline | null>()
    for (const sheet of index.sheets ?? []) {
      disciplines.set(sheet.pageId, sheet.discipline ?? null)
      for (const view of sheet.views ?? []) {
        if ((!isTaggedPlan(view) && view.kind !== 'rcp') || !view.level) continue
        const open = levelAt(index.documentId, sheet.pageId, view.level)
        if (!open) continue
        if (sheet.sheetNumber) open.sheets.add(sheet.sheetNumber)
        if (view.title) open.viewTitles.add(view.title)
        for (const grid of view.grids?.names ?? []) open.grids.add(grid)
      }
    }
    for (const page of index.levels ?? [])
      for (const reading of page.levels) {
        const name = readingLevelName(reading.name)
        const open = name && levelAt(index.documentId, page.pageId, name)
        if (!open) continue
        const discipline = disciplines.get(page.pageId) ?? null
        open.readings.set(discipline, [
          ...(open.readings.get(discipline) ?? []),
          reading.elevationMm,
        ])
      }
  }
  const result: Record<string, IssueLevel[]> = {}
  for (const [issueId, levels] of byIssue)
    result[issueId] = [...levels.values()].map((open) => ({
      name: open.name,
      elevations: [...open.readings].map(([discipline, values]) => ({
        discipline,
        elevationMm: [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)],
      })),
      sheets: [...open.sheets],
      grids: [...open.grids],
      viewTitles: [...open.viewTitles],
    }))
  return result
}
