/**
 * Merging levels: two or more levels of the project that are one floor named two ways (B8 in the
 * older structural drawings, P8 in the later issue and the architectural set) become one level, and
 * Unmerge takes one back out. Pure edits of the project's saved state; the callers (Project ›
 * Levels and grids, the Drawing index's Levels, `merge_levels` and `unmerge_level`) write the
 * result as one project edit, so one undo step.
 *
 * - **Merge** (`mergeProjectLevels`): the survivor (`into`, LM1) keeps its id, name and order; the
 *   others' names become its aliases, their elevations of disciplines it lacks become its own (a
 *   discipline both have keeps the survivor's, noted in `conflicts`), it is confirmed when either
 *   was, and any of the others' Up to, typed height and deduct it lacks (`LEVEL_VALUE_FIELDS`), unless
 *   it is a Reference; every view level classification naming a merged level's id names the survivor's
 *   (`moved`), and the dismissed suggestions naming a merged level are dropped. A level that is
 *   only a proposal of the drawings (not saved) may take part: given in `list`, the survivor is
 *   saved by the merge (as edited, `proposed`, unless a merged level was confirmed), and a merged
 *   proposal is remembered without a status. Each merged level is kept on the survivor's
 *   `mergedFrom` as it was (LM2).
 * - **Unmerge** (`unmergeProjectLevel`): the merged level comes back as it was (a proposal comes
 *   back as a proposal: it is simply no longer an alias), the survivor loses what the merge added
 *   (the names, the elevations it gave and still has, the confirmation), and the classifications
 *   the merge moved name the merged level again where they still name the survivor.
 * - **Suggestions** (`levelMergeSuggestions`, LM3): two levels at one height (within
 *   `PDF_LEVEL_MERGE.elevationToleranceMm`) or of one number with another prefix (B8 and P8 are
 *   both −8) whose disciplines are complementary (no discipline in both, or nearly), unless the
 *   pair was dismissed (`ProjectDocument.dismissedLevelMerges`). Check revision links' decisions
 *   hold too (`toldApart`): a pair marked Not the same level (`levelsNotSame`) or two names a shift
 *   rule (`levelShifts`) says are different floors is never suggested, and a number a rule reaches
 *   is no reason on its own.
 * - **The survivor offered** (`newestLevelId`, LM1): the level whose name the newest drawings use.
 *   A page's date is its register revision's (its own date, else its issue's), else the date of
 *   an issue that brought its PDF; pages of no date are older than any dated page, and among them
 *   the PDF later in the project's members is the newer. A level's date is its newest page's.
 */
import { PDF_LEVEL_MERGE } from '../config/pdf-policy'
import { formatLength } from '../units/length'
import {
  type LevelShift,
  type LevelsNotSame,
  levelOfIssueName,
  numberedLevel,
  shiftReaches,
} from './level-shifts'
import type { ProjectIssue, ProjectSheet } from './project-register'
import {
  compactProjectLevels,
  foldName,
  LEVEL_VALUE_FIELDS,
  type LevelMerge,
  levelDisciplineGrid,
  levelKey,
  levelNames,
  levelOfName,
  levelRank,
  levelValuesOf,
  mergedIdsOf,
  type ProjectLevel,
  type ProjectLevelElevation,
  projectLevelsErrors,
  projectRejectedLevelsErrors,
  type RejectedLevel,
} from './project-levels'
import { SET_DISCIPLINES, type SetDiscipline } from './set-disciplines'
import type { SetFinding } from './set-findings'

/** What a merge or an unmerge reads and rewrites of the project. */
export interface LevelMergeProject {
  levels?: readonly ProjectLevel[]
  findings?: readonly SetFinding[]
  rejectedLevels?: readonly RejectedLevel[]
  dismissedLevelMerges?: readonly (readonly string[])[]
}

/** A level as the merge may name it: saved, or a proposal of the drawings (`saved` false). */
export interface MergeCandidate {
  id: string
  name: string
  aliases?: readonly string[]
  elevations?: readonly ProjectLevelElevation[]
  /** Its place in the whole list, lowest 0 (saved levels and proposals together). */
  order: number
  saved: boolean
}

/** The next levels, findings and dismissals, and what changed; or why the edit is refused. */
export type LevelMergeChange =
  | {
      levels: ProjectLevel[]
      findings: SetFinding[]
      dismissedLevelMerges: string[][]
      /** The survivor's name, the merged (or restored) levels' names. */
      into: string
      levelNames: string[]
      /** The view level classifications renamed. */
      moved: number
      /** Elevations of a discipline both had that differ: the survivor's kept. */
      conflicts: string[]
    }
  | { refusal: string }

const elevationText = (mm: number) =>
  formatLength(mm, 'imperial', { notation: 'marks', imperialDenominator: 8 })

/** A view level classification naming `id`. */
const namesLevel = (finding: SetFinding, id: string) =>
  finding.kind === 'classification' && finding.field === 'level' && finding.value === id

/** `levels` and the other saved state if they can be saved, else the first refusal. */
function checked(
  levels: ProjectLevel[],
  rejected: readonly RejectedLevel[] | undefined,
): ProjectLevel[] | { refusal: string } {
  const next = compactProjectLevels(levels)
  const errors = [
    ...projectLevelsErrors(next.length ? next : undefined),
    ...projectRejectedLevelsErrors(rejected?.length ? rejected : undefined, next),
  ]
  return errors.length ? { refusal: errors[0] } : next
}

/**
 * The levels of `ids` merged into `into` (see the file comment). `list`: the whole level list
 * (the drawing index's, with proposals); absent: the saved levels alone.
 */
export function mergeProjectLevels(
  project: LevelMergeProject,
  request: {
    into: string
    levels: readonly string[]
    list?: readonly MergeCandidate[]
    now?: Date
  },
): LevelMergeChange {
  const saved = project.levels ?? []
  const list: readonly MergeCandidate[] =
    request.list ?? saved.map((level) => ({ ...level, saved: true }))
  const find = (id: string) => list.find((each) => each.id === id)
  const survivor = find(request.into)
  if (!survivor) return { refusal: 'The level to merge into is gone.' }
  const ids = [...new Set(request.levels)].filter((id) => id !== survivor.id)
  if (!ids.length) return { refusal: 'Choose at least two levels to merge.' }
  const merged: MergeCandidate[] = []
  for (const id of ids) {
    const level = find(id)
    if (!level) return { refusal: `The level “${id}” is gone.` }
    merged.push(level)
  }
  const at = (request.now ?? new Date()).toISOString()
  // The survivor as saved: its saved record, else the proposal saved at its place in the list.
  const own = saved.find((level) => level.id === survivor.id)
  const next: ProjectLevel = own
    ? structuredClone(own)
    : {
        id: survivor.id,
        name: survivor.name,
        ...(survivor.aliases?.length && { aliases: [...survivor.aliases] }),
        ...(survivor.elevations?.length && {
          elevations: survivor.elevations.map((each) => ({ ...each })),
        }),
        order: placeAmongSaved(saved, list, survivor),
        status: 'proposed',
      }
  const names = new Set(levelNames(next).map(foldName))
  const conflicts: string[] = []
  const records: LevelMerge[] = []
  const movedIds = new Set(ids)
  let findings = [...(project.findings ?? [])]
  let moved = 0
  for (const level of merged) {
    const record = saved.find((each) => each.id === level.id)
    const added: NonNullable<LevelMerge['added']> = {}
    for (const each of [level.name, ...(level.aliases ?? [])]) {
      const folded = foldName(each)
      if (!folded || names.has(folded)) continue
      names.add(folded)
      next.aliases = [...(next.aliases ?? []), each.trim()]
      added.aliases = [...(added.aliases ?? []), each.trim()]
    }
    for (const elevation of level.elevations ?? []) {
      const kept = next.elevations?.find((each) => each.discipline === elevation.discipline)
      if (kept) {
        if (Math.abs(kept.elevationMm - elevation.elevationMm) > 1)
          conflicts.push(
            `${level.name}’s ${elevation.discipline} elevation ${elevationText(elevation.elevationMm)} differs from ${next.name}’s ${elevationText(kept.elevationMm)}: ${next.name}’s kept.`,
          )
        continue
      }
      next.elevations = [...(next.elevations ?? []), { ...elevation }].sort(
        (a, b) => SET_DISCIPLINES.indexOf(a.discipline) - SET_DISCIPLINES.indexOf(b.discipline),
      )
      added.elevations = [...(added.elevations ?? []), elevation.discipline]
    }
    if (record?.status === 'confirmed' && next.status !== 'confirmed') {
      next.status = 'confirmed'
      added.confirmed = true
    }
    if (record && next.role !== 'reference')
      for (const field of LEVEL_VALUE_FIELDS) {
        const value = record[field]
        if (value === undefined || next[field] !== undefined) continue
        // An Up to at a level of this merge would be the survivor running up to itself.
        if (field === 'upToLevelId' && (value === next.id || movedIds.has(value as string)))
          continue
        Object.assign(next, { [field]: value })
        added.values = [...(added.values ?? []), field]
      }
    const movedFindings: { id: string; value: string }[] = []
    findings = findings.map((finding) => {
      if (!namesLevel(finding, level.id)) return finding
      movedFindings.push({ id: finding.id, value: level.id })
      return { ...finding, value: survivor.id } as SetFinding
    })
    moved += movedFindings.length
    records.push({
      id: level.id,
      name: level.name,
      ...(level.aliases?.length && { aliases: [...level.aliases] }),
      ...(level.elevations?.length && { elevations: level.elevations.map((e) => ({ ...e })) }),
      ...(record && { status: record.status }),
      ...(record && levelValuesOf(record)),
      ...(record?.mergedFrom?.length && { mergedFrom: structuredClone(record.mergedFrom) }),
      at,
      ...(level.order < survivor.order && { below: true as const }),
      ...(Object.keys(added).length && { added }),
      ...(movedFindings.length && { moved: { findings: movedFindings } }),
    })
  }
  next.mergedFrom = [...(next.mergedFrom ?? []), ...records]
  const levels = checked(
    [...saved.filter((level) => level.id !== next.id && !movedIds.has(level.id)), next],
    project.rejectedLevels,
  )
  if ('refusal' in levels) return levels
  return {
    levels,
    findings,
    dismissedLevelMerges: (project.dismissedLevelMerges ?? [])
      .filter((pair) => !pair.some((id) => movedIds.has(id)))
      .map((pair) => [...pair]),
    into: next.name,
    levelNames: merged.map((level) => level.name),
    moved,
    conflicts,
  }
}

/** A proposal's `order` among the saved levels: after the saved ones below it in `list`. */
function placeAmongSaved(
  saved: readonly ProjectLevel[],
  list: readonly MergeCandidate[],
  level: MergeCandidate,
): number {
  const below = list.filter((each) => each.saved && each.order < level.order)
  const orders = saved.filter((each) => below.some((b) => b.id === each.id)).map((e) => e.order)
  return orders.length ? Math.max(...orders) + 0.5 : -0.5
}

/**
 * Level `from` taken out of level `level` again (see the file comment): by id or by a name of
 * either. Refused when `level` merged no `from`.
 */
export function unmergeProjectLevel(
  project: LevelMergeProject,
  request: { level: string; from: string },
): LevelMergeChange {
  const saved = project.levels ?? []
  const survivor = levelOfName(saved, request.level)
  if (!survivor) return { refusal: `No saved level is “${request.level}”.` }
  const merges = survivor.mergedFrom ?? []
  const key = levelKey(request.from)
  const record =
    merges.find((merge) => merge.id === request.from) ??
    merges.find((merge) =>
      levelNames({ name: merge.name, aliases: merge.aliases }).some(
        (each) => levelKey(each) === key,
      ),
    )
  if (!record)
    return {
      refusal: merges.length
        ? `${survivor.name} merged no “${request.from}” (it merged ${merges.map((merge) => merge.name).join(', ')}).`
        : `${survivor.name} merged no level.`,
    }
  const next: ProjectLevel = structuredClone(survivor)
  const addedNames = new Set((record.added?.aliases ?? []).map(foldName))
  if (addedNames.has(foldName(next.name)))
    return {
      refusal: `${next.name} is named after ${record.name}’s names now; rename it before Unmerge.`,
    }
  next.aliases = (next.aliases ?? []).filter((alias) => !addedNames.has(foldName(alias)))
  for (const discipline of record.added?.elevations ?? []) {
    const given = record.elevations?.find((each) => each.discipline === discipline)
    const at = (next.elevations ?? []).findIndex((each) => each.discipline === discipline)
    // An elevation edited since stays the survivor's.
    if (given && at >= 0 && next.elevations![at].elevationMm === given.elevationMm)
      next.elevations!.splice(at, 1)
  }
  if (!next.elevations?.length) delete next.elevations
  if (record.added?.confirmed) next.status = 'proposed'
  // A value edited since stays the survivor's, as an elevation does.
  for (const field of record.added?.values ?? [])
    if (next[field] === record[field]) delete next[field]
  const rest = merges.filter((merge) => merge !== record)
  if (rest.length) next.mergedFrom = rest
  else delete next.mergedFrom
  const levels: ProjectLevel[] = saved.map((level) => (level.id === next.id ? next : level))
  if (record.status) {
    const below = !!record.below
    levels.push({
      id: record.id,
      name: record.name,
      ...(record.aliases?.length && { aliases: [...record.aliases] }),
      order: next.order + (below ? -0.5 : 0.5),
      ...(record.elevations?.length && { elevations: record.elevations.map((e) => ({ ...e })) }),
      status: record.status,
      ...levelValuesOf(record),
      ...(record.mergedFrom?.length && { mergedFrom: structuredClone(record.mergedFrom) }),
    })
  }
  const restored = checked(levels, project.rejectedLevels)
  if ('refusal' in restored) return restored
  const back = new Map((record.moved?.findings ?? []).map((each) => [each.id, each.value]))
  let moved = 0
  const findings = (project.findings ?? []).map((finding) => {
    const value = back.get(finding.id)
    if (value === undefined || !namesLevel(finding, next.id)) return finding
    moved++
    return { ...finding, value } as SetFinding
  })
  return {
    levels: restored,
    findings,
    dismissedLevelMerges: (project.dismissedLevelMerges ?? []).map((pair) => [...pair]),
    into: next.name,
    levelNames: [record.name],
    moved,
    conflicts: [],
  }
}

/**
 * The level `id` names now: itself, or the survivor it was merged into (LM2); null when neither
 * is a saved level.
 */
export function survivingLevelId(levels: readonly ProjectLevel[], id: string): string | null {
  if (levels.some((level) => level.id === id)) return id
  return levels.find((level) => mergedIdsOf(level.mergedFrom).includes(id))?.id ?? null
}

/** The pair `[a, b]` as dismissals keep it: sorted. */
export const levelPair = (a: string, b: string): [string, string] => (a < b ? [a, b] : [b, a])

/** `dismissed` with the pair of `a` and `b` (once). */
export function dismissLevelMerge(
  dismissed: readonly (readonly string[])[] | undefined,
  a: string,
  b: string,
): string[][] {
  const pair = levelPair(a, b)
  const list = (dismissed ?? []).map((each) => [...each])
  if (!list.some((each) => each[0] === pair[0] && each[1] === pair[1])) list.push(pair)
  return list
}

// ── Suggestions (LM3) ────────────────────────────────────────────────────────────────────────

/** A level as suggestions read it: its elevations and how many views (or sheets) per discipline. */
export interface SuggestionLevel {
  id: string
  name: string
  /** Its other names: `levelsNotSame` may name a level by one of them. */
  aliases?: readonly string[]
  elevations: readonly ProjectLevelElevation[]
  /** Views (or sheets) per discipline at it; a discipline it does not hold is absent or 0. */
  disciplines: Readonly<Partial<Record<string, number>>>
}

export interface LevelMergeSuggestion {
  /** The two levels, lower in the list first. */
  levels: [SuggestionLevel, SuggestionLevel]
  /** Why: one number with another prefix (B8, P8), or one height. */
  reason: 'rank' | 'elevation'
  /** "P8 and B8 look like the same level". */
  text: string
  /** "both level −8; Structural at B8, Architectural at P8". */
  detail: string
}

const NUMBERED_KEY = /^([BP]?)(\d+)([A-Z]?)$/

const held = (level: SuggestionLevel) =>
  Object.entries(level.disciplines).filter((entry): entry is [string, number] => !!entry[1])

/** No discipline in both, or nearly (`nearlyShare`), each holding one the other lacks. */
function complementary(a: SuggestionLevel, b: SuggestionLevel): boolean {
  const ofA = new Map(held(a))
  const ofB = new Map(held(b))
  if (!ofA.size || !ofB.size) return false
  const onlyA = [...ofA.keys()].some((d) => !ofB.has(d))
  const onlyB = [...ofB.keys()].some((d) => !ofA.has(d))
  if (!onlyA || !onlyB) return false
  let shared = 0
  for (const [discipline, count] of ofA)
    if (ofB.has(discipline)) shared += Math.min(count, ofB.get(discipline) as number)
  const total = (map: Map<string, number>) => [...map.values()].reduce((s, n) => s + n, 0)
  return shared <= PDF_LEVEL_MERGE.nearlyShare * Math.min(total(ofA), total(ofB))
}

/** Whether `a` and `b` are at one height (`same`), at two (`apart`), or it is not known. */
function heights(a: SuggestionLevel, b: SuggestionLevel): 'same' | 'apart' | null {
  const tolerance = PDF_LEVEL_MERGE.elevationToleranceMm
  let same = false
  for (const ea of a.elevations) {
    const eb = b.elevations.find((each) => each.discipline === ea.discipline)
    if (!eb) continue
    if (Math.abs(ea.elevationMm - eb.elevationMm) > tolerance) return 'apart'
    same = true
  }
  if (same) return 'same'
  if (!a.elevations.length || !b.elevations.length) return null
  // No discipline in both: an architectural floor and a structural slab within the tolerance.
  const nearest = Math.min(
    ...a.elevations.flatMap((ea) =>
      b.elevations.map((eb) => Math.abs(ea.elevationMm - eb.elevationMm)),
    ),
  )
  return nearest <= tolerance ? 'same' : 'apart'
}

const disciplineList = (level: SuggestionLevel) =>
  held(level)
    .map(([discipline]) => discipline)
    .sort(
      (x, y) =>
        SET_DISCIPLINES.indexOf(x as SetDiscipline) - SET_DISCIPLINES.indexOf(y as SetDiscipline),
    )
    .map((discipline) => discipline.replace(/-/g, ' '))
    .join(', ')

/** Check revision links' decisions, which suggestions respect (LR11). */
export interface LevelDecisions {
  levelShifts?: readonly LevelShift[]
  levelsNotSame?: readonly LevelsNotSame[]
}

const pairKey = (a: string, b: string) => [a, b].sort().join('\n')

/**
 * Whether the decisions say `a` and `b` are two floors, given `notSame` (`notSamePairs`):
 * - **Not the same level:** the person split them.
 * - **A rule's old name:** a rule renamed one of them from a name the other holds now (the older L14
 *   and the later L14).
 * - **A rule's range:** two numbers of one family, one of them in a rule's range: the rule lines that
 *   stretch up floor by floor, so two numbers are two floors whatever the heights read.
 *
 * A link says two names are one floor for one issue, and nothing about any other pair.
 */
function toldApart(
  a: SuggestionLevel,
  b: SuggestionLevel,
  notSame: ReadonlySet<string>,
  shifts: readonly LevelShift[],
): boolean {
  if (notSame.has(pairKey(a.id, b.id))) return true
  const namesOf = (level: SuggestionLevel) => [level.name, ...(level.aliases ?? [])]
  const keysOf = (level: SuggestionLevel) => new Set(namesOf(level).map(levelKey))
  const [keysA, keysB] = [keysOf(a), keysOf(b)]
  for (const rename of shifts.flatMap((shift) => shift.renames ?? [])) {
    const older = [rename.name, ...(rename.aliases ?? [])].map(levelKey)
    if (rename.levelId === a.id && older.some((key) => keysB.has(key))) return true
    if (rename.levelId === b.id && older.some((key) => keysA.has(key))) return true
  }
  for (const nameA of namesOf(a))
    for (const nameB of namesOf(b)) {
      const [one, other] = [numberedLevel(nameA), numberedLevel(nameB)]
      if (!one || !other || one.family !== other.family || one.rank === other.rank) continue
      if (shifts.some((shift) => shiftReaches(shift, nameA) || shiftReaches(shift, nameB)))
        return true
    }
  return false
}

/** The pairs of `levels` marked Not the same level, each read through its issue's rule. */
function notSamePairs(
  levels: readonly SuggestionLevel[],
  { levelShifts, levelsNotSame }: LevelDecisions,
): Set<string> {
  const pairs = new Set<string>()
  const named = levels.map(({ id, name, aliases }) => ({ id, name, aliases: [...(aliases ?? [])] }))
  for (const pair of levelsNotSame ?? []) {
    const a = levelOfIssueName(named, levelShifts, pair.issueId, pair.name)
    const b = levelOfIssueName(named, levelShifts, pair.otherIssueId, pair.otherName)
    if (a && b && a.id !== b.id) pairs.add(pairKey(a.id, b.id))
  }
  return pairs
}

/**
 * The pairs of `levels` that look like one level (see the file comment), lowest first; the pairs
 * of `dismissed` (by id, either order) and those `decisions` tell apart left out. `levels` lowest
 * first.
 */
export function levelMergeSuggestions(
  levels: readonly SuggestionLevel[],
  dismissed: readonly (readonly string[])[] = [],
  decisions: LevelDecisions = {},
): LevelMergeSuggestion[] {
  const gone = new Set(dismissed.map((pair) => [...pair].sort().join('\n')))
  const shifts = decisions.levelShifts ?? []
  const notSame = notSamePairs(levels, decisions)
  const out: LevelMergeSuggestion[] = []
  for (const [i, a] of levels.entries())
    for (const b of levels.slice(i + 1)) {
      if (gone.has([a.id, b.id].sort().join('\n'))) continue
      if (toldApart(a, b, notSame, shifts)) continue
      if (!complementary(a, b)) continue
      const height = heights(a, b)
      if (height === 'apart') continue
      const ka = NUMBERED_KEY.exec(levelKey(a.name) ?? '')
      const kb = NUMBERED_KEY.exec(levelKey(b.name) ?? '')
      // A number a rule reaches does not say which floor it is.
      const renumbered = shifts.some(
        (shift) => shiftReaches(shift, a.name) || shiftReaches(shift, b.name),
      )
      const rank =
        !renumbered && !!ka && !!kb && ka[1] !== kb[1] && levelRank(a.name) === levelRank(b.name)
      if (!rank && height !== 'same') continue
      const number = rank ? levelRank(a.name) : null
      out.push({
        levels: [a, b],
        reason: rank ? 'rank' : 'elevation',
        text: `${b.name} and ${a.name} look like the same level`,
        detail: `${
          rank ? `both level ${number! < 0 ? `−${-number!}` : number}` : 'at one height'
        }; ${disciplineList(a)} at ${a.name}, ${disciplineList(b)} at ${b.name}`,
      })
    }
  return out
}

// ── The survivor offered (LM1) ───────────────────────────────────────────────────────────────

/** What dates a project's pages: its register and issues, and its members' order. */
export interface RecencyProject {
  sheets?: readonly ProjectSheet[]
  issues?: readonly ProjectIssue[]
  members?: readonly { documentId: string }[]
}

/** A page's place in time: its date (ISO, '' when none), then its PDF's place in the members. */
type Recency = [string, number]

const later = (a: Recency, b: Recency) => (a[0] !== b[0] ? a[0] > b[0] : a[1] > b[1])

/** How recent each page of `project` is (see the file comment). */
export function pageRecency(
  project: RecencyProject,
): (page: { documentId: string; pageId: string }) => Recency {
  const issueDate = new Map((project.issues ?? []).map((issue) => [issue.id, issue.date]))
  const pages = new Map<string, string>()
  for (const sheet of project.sheets ?? [])
    for (const revision of sheet.revisions) {
      const date = revision.date ?? (revision.issueId && issueDate.get(revision.issueId))
      if (date) pages.set(`${revision.documentId}|${revision.pageId}`, date)
    }
  const documents = new Map<string, string>()
  for (const issue of project.issues ?? [])
    for (const id of issue.documentIds)
      if ((documents.get(id) ?? '') < issue.date) documents.set(id, issue.date)
  const member = new Map((project.members ?? []).map((each, at) => [each.documentId, at]))
  return (page) => [
    pages.get(`${page.documentId}|${page.pageId}`) ?? documents.get(page.documentId) ?? '',
    member.get(page.documentId) ?? -1,
  ]
}

/**
 * The level of `levels` the newest drawings name (LM1): the one whose newest page is the latest;
 * a tie keeps the earlier of `levels` (give the saved and confirmed first).
 */
export function newestLevelId(
  project: RecencyProject,
  levels: readonly { id: string; pages: readonly { documentId: string; pageId: string }[] }[],
): string | null {
  const recency = pageRecency(project)
  let best: { id: string; at: Recency } | null = null
  for (const level of levels) {
    let at: Recency = ['', -2]
    for (const page of level.pages) {
      const each = recency(page)
      if (later(each, at)) at = each
    }
    if (!best || later(at, best.at)) best = { id: level.id, at }
  }
  return best?.id ?? null
}

// ── Over the saved project alone (Project › Levels and grids, Auto-setup) ────────────────────

/** What the saved project's suggestions read: its levels, findings, register and dismissals. */
export type SavedLevelsProject = Parameters<typeof levelDisciplineGrid>[0] &
  RecencyProject &
  LevelDecisions & { dismissedLevelMerges?: readonly (readonly string[])[] }

/**
 * The saved levels as suggestions read them, lowest first: the register sheets at each by
 * discipline (`levelDisciplineGrid`), else, for a level with no sheet, the disciplines of its
 * elevations; with the pages of those sheets (the survivor offered, LM1).
 */
export function savedSuggestionLevels(
  project: SavedLevelsProject,
): (SuggestionLevel & { pages: { documentId: string; pageId: string }[] })[] {
  const grid = levelDisciplineGrid(project)
  return [...grid.rows].reverse().map(({ level, cells }) => {
    const disciplines: Partial<Record<string, number>> = {}
    const pages: { documentId: string; pageId: string }[] = []
    for (const [discipline, sheets] of Object.entries(cells)) {
      if (!sheets?.length) continue
      disciplines[discipline] = sheets.length
      pages.push(...sheets.map(({ documentId, pageId }) => ({ documentId, pageId })))
    }
    if (!pages.length) for (const each of level.elevations ?? []) disciplines[each.discipline] = 1
    return {
      id: level.id,
      name: level.name,
      ...(level.aliases?.length && { aliases: level.aliases }),
      elevations: level.elevations ?? [],
      disciplines,
      pages,
    }
  })
}

/** The suggestions over the saved project (LM3), the dismissed pairs and the decisions respected. */
export const savedLevelMergeSuggestions = (project: SavedLevelsProject): LevelMergeSuggestion[] =>
  levelMergeSuggestions(savedSuggestionLevels(project), project.dismissedLevelMerges, project)

/** The survivor offered among the saved levels `ids` (LM1): the newest drawings' name. */
export function savedNewestLevelId(
  project: SavedLevelsProject,
  ids: readonly string[],
): string | null {
  const levels = savedSuggestionLevels(project)
  const chosen = ids.flatMap((id) => levels.filter((level) => level.id === id))
  // Ties keep the confirmed first, then the higher in the list.
  const status = new Map((project.levels ?? []).map((level) => [level.id, level.status]))
  chosen.sort(
    (a, b) => Number(status.get(b.id) === 'confirmed') - Number(status.get(a.id) === 'confirmed'),
  )
  return newestLevelId(project, chosen)
}
