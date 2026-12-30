/**
 * Levels renumbered between issues (project schema 42): one issue's drawings call the floors by
 * other numbers (the later set skips 13, so its L14 is the earlier L13), and a merge cannot say so,
 * because the earlier L14 and the later L14 are different floors. A saved rule maps the names one
 * issue reads before they reach the level list; nothing is merged or duplicated and nothing on the
 * drawings changes.
 *
 *   levelShifts?: [{ id, issueId, fromKey, step?: 1 | -1, down?: true, throughKey?, toName?,
 *     renames?: [{ levelId, name, aliases?, to, proposal?: true }] }]
 *   levelsNotSame?: [{ issueId, name, otherIssueId, otherName }]
 *
 * - **A shift** (`step`): "in this issue, level N is the project's level N − step", for the issue's
 *   names from `fromKey` (a `levelKey`) upward, or downward with `down`, as far as `throughKey`
 *   (absent: to the end). It reaches one family of names only: `LEVEL 14` and `L14`, or `B3`, each
 *   with its mezzanines (`14M` goes with 14); `ROOF` and other words never shift. Numbers are read
 *   by rank, so one higher in a basement is a smaller number (`step` 1: B2 is the project's B3).
 *   `fromKey` and `throughKey` name the issue's own names, and every shift of an issue applies to
 *   the name as read: their steps add up, they do not chain.
 * - **A link** (`toName`, no step; RL13): one name of the issue is the project's level of that name.
 *   It wins over a shift of the same name.
 * - **The project's names** (RL16): applying a rule to the newest issue renames the levels it
 *   reaches to the newest names, and `renames` remembers what each level was called, so
 *   `removeLevelShift` restores it. A saved level's list of `aliases` cannot keep all the older
 *   names, because one name may mean one level to the older issue and another to the newer (the
 *   older L14 and the newer L14), and a level's names stay unique across the project. So the older
 *   names that collide live on `renames` only (`levelOlderNames` lists them for the screen), and the
 *   rest stay aliases.
 * - **Reading a name** (`levelOfIssueName`): the issue's rule gives the name in the frame the levels
 *   had before any rule (the base frame), and `renames` finds the level of that base name. Text
 *   typed by a person or an agent, with no issue, reads the names the project shows (`levelOfName`).
 * - **`levelsNotSame`** (RL13): pairs the person split, which detection no longer lines up.
 *
 * A rule naming an issue or a level that is gone is inert, so deleting either never makes a project
 * unreadable. Pure.
 */
import {
  isNonBlankText,
  isPlainObject,
  isSafeId,
  keysOf,
  unsupportedKeys,
} from '../model/validation'
import {
  compactProjectLevels,
  levelKey,
  levelOfName,
  levelRank,
  mergedIdsOf,
  type ProjectLevel,
  orderedLevels,
  projectLevelsErrors,
  projectRejectedLevelsErrors,
  type RejectedLevel,
  PROJECT_LEVEL_LIMITS,
} from './project-levels'

/** What applying a rule did to one level, for `removeLevelShift`. */
export interface LevelShiftRename {
  levelId: string
  /** Its names before the rule. */
  name: string
  aliases?: string[]
  /** The name the rule gave it. */
  to: string
  /** The rule saved it from a proposal of the drawings: removing the rule drops it again. */
  proposal?: true
}

/** A renumbering rule scoped to one issue (see the file comment). */
export interface LevelShift {
  id: string
  issueId: string
  /** The issue's own name the rule starts at, as a `levelKey` ("14", "B2"). */
  fromKey: string
  /** The issue names each level this much higher than the project. Absent on a link. */
  step?: 1 | -1
  /** The rule runs from `fromKey` downward; absent: upward. */
  down?: true
  /** The issue's own name the rule ends at (inclusive), as a `levelKey`; absent: to the end. */
  throughKey?: string
  /** A link: the name of the project's level that `fromKey` is. */
  toName?: string
  /** The project's levels the rule renamed; absent when none. */
  renames?: LevelShiftRename[]
}

/** A rule before it is applied. */
export type LevelShiftInput = Omit<LevelShift, 'id' | 'renames'>

/** A name in one issue and a name in another that are not one level (RL13). */
export interface LevelsNotSame {
  issueId: string
  name: string
  otherIssueId: string
  otherName: string
}

/** What the rules read of a project. */
export interface LevelShiftProject {
  levels?: readonly ProjectLevel[]
  rejectedLevels?: readonly RejectedLevel[]
  levelShifts?: readonly LevelShift[]
  issues?: readonly { id: string; date: string }[]
}

/** The next levels and rules, or why the edit is refused. Written as one project edit. */
export type LevelShiftEdit =
  | { levels: ProjectLevel[]; levelShifts: LevelShift[]; renamed: LevelShiftRename[] }
  | { refusal: string }

const SHIFT_KEYS = keysOf<LevelShift>()([
  'id',
  'issueId',
  'fromKey',
  'step',
  'down',
  'throughKey',
  'toName',
  'renames',
])
const RENAME_KEYS = keysOf<LevelShiftRename>()(['levelId', 'name', 'aliases', 'to', 'proposal'])
const NOT_SAME_KEYS = keysOf<LevelsNotSame>()(['issueId', 'name', 'otherIssueId', 'otherName'])

/** A name of a level: not blank, of a level name's length. */
const isName = (value: unknown): value is string =>
  isNonBlankText(value) && value.length <= PROJECT_LEVEL_LIMITS.name

// ── Numbers in names ─────────────────────────────────────────────────────────────────────────

/** Families whose number grows downward: a larger number is a lower floor. */
const BELOW_GRADE = new Set(['B', 'P', 'LL'])

/** A name read as a number in a family ("LEVEL B2" → family `B`, number 2, rank −2). */
export interface NumberedLevel {
  family: string
  number: number
  suffix: string
  /** Lowest first across its family; a mezzanine half a step above its level. */
  rank: number
}

/** `name` as a numbered level, or null for what has no number ("ROOF", "PODIUM"). */
export function numberedLevel(name: string): NumberedLevel | null {
  const found = /^([A-Z]{0,2}?)(\d+)([A-Z]?)$/.exec(levelKey(name) ?? '')
  if (!found) return null
  const [family, number, suffix] = [found[1], Number(found[2]), found[3]]
  const signed = BELOW_GRADE.has(family) ? -number : number
  return { family, number, suffix, rank: signed + (suffix ? 0.5 : 0) }
}

/** A numbered level's rank at the top of its floor: 14 takes in its mezzanine 14M. */
const topOf = (level: NumberedLevel) => (level.suffix ? level.rank : level.rank + 0.5)

/** `name` written with its number moved `by` in rank, in the same words; null past the family. */
export function nameAtRank(name: string, by: number): string | null {
  const level = numberedLevel(name)
  if (!level) return null
  if (by === 0) return name
  const below = BELOW_GRADE.has(level.family)
  const number = below ? level.number - by : level.number + by
  if (number < (below ? 1 : 0)) return null
  const key = `${level.family}${number}${level.suffix}`
  const trimmed = name.trim()
  const written = /\d(?:ST|ND|RD|TH)\b/i.test(trimmed)
    ? null
    : trimmed.replace(/\d+(?=[A-Za-z]?$)/, String(number))
  return written && levelKey(written) === key ? written : `LEVEL ${key}`
}

/** Whether the shift's range holds the issue's name `level`. */
function covers(shift: Pick<LevelShift, 'fromKey' | 'down' | 'throughKey'>, level: NumberedLevel) {
  const from = numberedLevel(shift.fromKey)
  if (!from || from.family !== level.family) return false
  const through = shift.throughKey ? numberedLevel(shift.throughKey) : null
  if (shift.down) return level.rank <= topOf(from) && (!through || level.rank >= through.rank)
  return level.rank >= from.rank && (!through || level.rank <= topOf(through))
}

/**
 * Whether a renumbering rule reaches `name`, as its issue's own name or as the project's name of a
 * floor the issue numbers otherwise. A link has no range: it reaches none.
 */
export function shiftReaches(shift: LevelShiftInput, name: string): boolean {
  if (!shift.step) return false
  const level = numberedLevel(name)
  if (!level) return false
  if (covers(shift, level)) return true
  const shown = nameAtRank(name, shift.step)
  const read = shown && numberedLevel(shown)
  return !!read && covers(shift, read)
}

/** A level's key short for the screen: "14" as L14, "B2" and words as they are. */
const shortKey = (key: string) => {
  const level = numberedLevel(key)
  return level && !level.family ? `L${key}` : key
}

/** A rule in words: "100CD: from L14 up, one lower", "100CD: L14 is LEVEL 13". Read-only lists. */
export function levelShiftWords(
  shift: Pick<LevelShift, 'fromKey' | 'step' | 'down' | 'throughKey' | 'toName'>,
  issueName: string,
): string {
  const from = shortKey(shift.fromKey)
  if (!shift.step) return `${issueName}: ${from} is ${shift.toName ?? ''}`
  const through = shift.throughKey ? ` to ${shortKey(shift.throughKey)}` : ''
  const range = through ? `from ${from}${through}` : `from ${from} ${shift.down ? 'down' : 'up'}`
  return `${issueName}: ${range}, one ${shift.step > 0 ? 'lower' : 'higher'}`
}

// ── Reading names ────────────────────────────────────────────────────────────────────────────

/**
 * The name `name` of `issueId`'s drawings is in the project's frame (RL12): "LEVEL 14" of an issue
 * with "from L14 up, one higher" is "LEVEL 13". Another issue's names, and a name no rule reaches,
 * come back as they are. Sheet numbers never pass through here (RL18).
 */
export function mapLevelName(
  shifts: readonly LevelShift[] | undefined,
  issueId: string | null | undefined,
  name: string,
): string {
  if (!shifts?.length || !issueId) return name
  const own = shifts.filter((shift) => shift.issueId === issueId)
  if (!own.length) return name
  const key = levelKey(name)
  const link = own.find((shift) => shift.toName && shift.fromKey === key)
  if (link?.toName) return link.toName
  const level = numberedLevel(name)
  if (!level) return name
  const offset = own.reduce(
    (sum, shift) => sum + (shift.step && covers(shift, level) ? shift.step : 0),
    0,
  )
  return nameAtRank(name, -offset) ?? name
}

/** Each level a rule renamed, with its first names before any rule; later renames add nothing. */
function firstRenames(shifts: readonly LevelShift[]): LevelShiftRename[] {
  const seen = new Set<string>()
  return shifts
    .flatMap((shift) => shift.renames ?? [])
    .filter((rename) => !seen.has(rename.levelId) && seen.add(rename.levelId))
}

/** The level of exactly this id, or of a level merged into it (LM2); never by a name. */
function levelOfId<L extends LevelLike>(levels: readonly L[], id: string): L | null {
  return (
    levels.find((level) => level.id === id) ??
    levels.find((level) => mergedIdsOf(level.mergedFrom).includes(id)) ??
    null
  )
}

type LevelLike = Pick<ProjectLevel, 'id' | 'name' | 'aliases'> & {
  mergedFrom?: ProjectLevel['mergedFrom']
}

/**
 * The level of `levels` that `text` names on a page of `issueId` (see the file comment): an id
 * first, then the issue's rule and the level of the name that gives. A number no level had before
 * the rules is nobody's, even when a rule gave a level that name for the screen.
 */
export function levelOfIssueName<L extends LevelLike>(
  levels: readonly L[],
  shifts: readonly LevelShift[] | undefined,
  issueId: string | null | undefined,
  text: string | null | undefined,
): L | null {
  if (!shifts?.length) return levelOfName(levels, text)
  if (!text?.trim()) return null
  const byId = levelOfId(levels, text)
  if (byId) return byId
  const base = mapLevelName(shifts, issueId, text)
  const key = levelKey(base)
  if (!key) return null
  const renames = firstRenames(shifts)
  for (const rename of renames) {
    if (![rename.name, ...(rename.aliases ?? [])].some((each) => levelKey(each) === key)) continue
    const level = levelOfId(levels, rename.levelId)
    if (level) return level
  }
  if (!numberedLevel(base)) return levelOfName(levels, base)
  const renamed = new Set(renames.map((rename) => rename.levelId))
  return levelOfName(
    levels.filter((level) => !renamed.has(level.id)),
    base,
  )
}

/** Reads the levels of pages: each page's issue from the register, then its rule. */
export interface LevelShiftReader {
  shifts: readonly LevelShift[]
  /** The issue that brought a page; null for a page not in the register. */
  issueOf(documentId: string, pageId: string): string | null
  /** The name `text` on that page is in the project's frame (`mapLevelName`). */
  name(documentId: string, pageId: string, text: string): string
  /** The level `text` on that page names (`levelOfIssueName`). */
  levelOf<L extends LevelLike>(
    levels: readonly L[],
    documentId: string,
    pageId: string,
    text: string | null | undefined,
  ): L | null
}

/** The reader over a project's rules and register; null with no rules, so nothing else changes. */
export function levelShiftReader(
  shifts: readonly LevelShift[] | undefined,
  register:
    | readonly { revisions: readonly { documentId: string; pageId: string; issueId?: string }[] }[]
    | undefined,
): LevelShiftReader | null {
  if (!shifts?.length) return null
  const issues = new Map<string, string>()
  for (const sheet of register ?? [])
    for (const revision of sheet.revisions)
      if (revision.issueId)
        issues.set(`${revision.documentId}|${revision.pageId}`, revision.issueId)
  const issueOf = (documentId: string, pageId: string) =>
    issues.get(`${documentId}|${pageId}`) ?? null
  return {
    shifts,
    issueOf,
    name: (documentId, pageId, text) => mapLevelName(shifts, issueOf(documentId, pageId), text),
    levelOf: (levels, documentId, pageId, text) =>
      levelOfIssueName(levels, shifts, issueOf(documentId, pageId), text),
  }
}

/**
 * The project level a name of an issue's drawings is, for Revision links' `levelMapping` (RL14): the
 * saved level's id, else the name's key in the project's frame (`name:14`), so two names of a level
 * not saved yet still compare; null for a blank name.
 */
export function levelMappingOf(
  project: Pick<LevelShiftProject, 'levels' | 'levelShifts'>,
): (issueId: string, levelName: string) => string | null {
  const levels = project.levels ?? []
  return (issueId, levelName) => {
    const level = levelOfIssueName(levels, project.levelShifts, issueId, levelName)
    if (level) return level.id
    const key = levelKey(mapLevelName(project.levelShifts, issueId, levelName))
    return key ? `name:${key}` : null
  }
}

/** The names a level had before the rules that renamed it (RL16), shown beside its aliases. */
export function levelOlderNames(
  level: Pick<ProjectLevel, 'id' | 'name' | 'aliases'>,
  shifts: readonly LevelShift[] | undefined,
): string[] {
  const names: string[] = []
  const held = new Set([level.name, ...(level.aliases ?? [])].map((each) => levelKey(each)))
  for (const shift of shifts ?? [])
    for (const rename of shift.renames ?? [])
      if (rename.levelId === level.id)
        for (const each of [rename.name, ...(rename.aliases ?? [])])
          if (!names.includes(each) && !held.has(levelKey(each))) names.push(each)
  return names
}

// ── Applying and removing a rule ─────────────────────────────────────────────────────────────

/** The name `level` takes under `shift` (the issue's own name for it); null: the rule misses it. */
function nameUnder(shift: LevelShiftInput, level: Pick<ProjectLevel, 'name'>): string | null {
  if (!shift.step) return null
  const shown = nameAtRank(level.name, shift.step)
  const read = shown && numberedLevel(shown)
  return read && covers(shift, read) ? shown : null
}

/** `levels` valid as saved, or the first refusal. */
function savedOrRefusal(
  levels: readonly ProjectLevel[],
  rejected: readonly RejectedLevel[] | undefined,
): ProjectLevel[] | { refusal: string } {
  const next = compactProjectLevels(levels)
  const errors = [
    ...projectLevelsErrors(next.length ? next : undefined),
    ...projectRejectedLevelsErrors(rejected?.length ? rejected : undefined, next),
  ]
  return errors.length ? { refusal: errors[0] } : next
}

/** Whether a later issue than `issueId` already gave the project its names. */
function newerRenamed(project: LevelShiftProject, issueId: string): boolean {
  const dates = new Map((project.issues ?? []).map((issue) => [issue.id, issue.date]))
  const own = dates.get(issueId)
  if (!own) return false
  return (project.levelShifts ?? []).some((shift) => {
    const date = dates.get(shift.issueId)
    return !!shift.renames?.length && !!date && date > own
  })
}

/** A level of the drawings not saved yet, which a rule may have to save to rename it. */
export type LevelShiftProposal = Pick<ProjectLevel, 'id' | 'name' | 'aliases' | 'elevations'>

export interface ApplyLevelShiftOptions {
  id?: string
  /** The list's proposals: those the rule renames are saved with it (a rule needs a saved level). */
  proposals?: readonly LevelShiftProposal[]
  /** `false`: the rule's issue is not the one whose names the project shows. */
  rename?: boolean
  /** A link: the name to show on the level it names, as the issue writes it. */
  shownName?: string
}

/**
 * `shift` added to the project and, when its issue's names are the project's (RL16), the levels it
 * reaches renamed to them. One project edit, so one undo step. The sheets are not read, so their
 * numbers stay as the drawings read them (RL18). Refused when the new names would name two levels.
 */
export function applyLevelShift(
  project: LevelShiftProject,
  shift: LevelShiftInput,
  options: ApplyLevelShiftOptions = {},
): LevelShiftEdit {
  const rule: LevelShift = {
    ...shift,
    id: options.id ?? `level-shift-${crypto.randomUUID()}`,
  }
  const prior = project.levelShifts ?? []
  const saved = orderedLevels(project.levels ?? [])
  const rename = options.rename !== false && !newerRenamed(project, shift.issueId)
  const renamed: LevelShiftRename[] = []
  const list: ProjectLevel[] = saved.map((level) => structuredClone(level))
  const shown = new Map<string, string>()
  if (rename) {
    const target = shift.toName ? levelOfIssueName(saved, prior, null, shift.toName) : null
    for (const level of list) {
      const next = shift.toName
        ? level.id === target?.id
          ? (options.shownName ?? null)
          : null
        : nameUnder(shift, level)
      if (next && levelKey(next) !== levelKey(level.name)) shown.set(level.id, next)
    }
    for (const proposal of options.proposals ?? []) {
      if (list.some((level) => level.id === proposal.id)) continue
      const next = nameUnder(shift, proposal)
      if (!next) continue
      shown.set(proposal.id, next)
      const at = list.findIndex((level) => levelRank(level.name) > levelRank(proposal.name))
      const level: ProjectLevel = {
        id: proposal.id,
        name: proposal.name,
        ...(proposal.aliases?.length ? { aliases: [...proposal.aliases] } : {}),
        order: 0,
        ...(proposal.elevations?.length
          ? { elevations: structuredClone(proposal.elevations) }
          : {}),
        status: 'proposed',
      }
      list.splice(at < 0 ? list.length : at, 0, level)
    }
  }
  // Every new name first: an older name stays an alias only where no other level holds its key.
  const taken = new Map<string, string>()
  for (const level of list) {
    if (shown.has(level.id)) continue
    for (const each of [level.name, ...(level.aliases ?? [])]) {
      const key = levelKey(each)
      if (key) taken.set(key, level.id)
    }
  }
  for (const [id, name] of shown) {
    const key = levelKey(name)
    if (!key) continue
    const other = taken.get(key)
    if (other && other !== id) {
      const held = list.find((level) => level.id === other)
      return { refusal: `The shift would name two levels ${name}: ${held?.name ?? other} too.` }
    }
    taken.set(key, id)
  }
  const proposalIds = new Set((options.proposals ?? []).map((proposal) => proposal.id))
  const next = list.map((level, order) => {
    const name = shown.get(level.id)
    if (!name) return { ...level, order }
    renamed.push({
      levelId: level.id,
      name: level.name,
      ...(level.aliases?.length ? { aliases: [...level.aliases] } : {}),
      to: name,
      ...(proposalIds.has(level.id) && !saved.some((each) => each.id === level.id)
        ? { proposal: true as const }
        : {}),
    })
    const aliases = [level.name, ...(level.aliases ?? [])].filter((each) => {
      const key = levelKey(each)
      if (!key || taken.has(key)) return false
      taken.set(key, level.id)
      return true
    })
    const { aliases: _, ...rest } = level
    return { ...rest, name, ...(aliases.length ? { aliases } : {}), order }
  })
  const levels = savedOrRefusal(next, project.rejectedLevels)
  if ('refusal' in levels) return levels
  if (renamed.length) rule.renames = renamed
  const levelShifts = [...prior, rule]
  const errors = levelShiftsErrors(levelShifts)
  if (errors.length) return { refusal: errors[0] }
  return { levels, levelShifts, renamed }
}

/**
 * Rule `id` removed and the levels it renamed given their names back (RL15). A name the person
 * changed since is kept. Refused while a later rule renamed one of the same levels: it was written
 * over this one's names, so it comes off first.
 */
export function removeLevelShift(project: LevelShiftProject, id: string): LevelShiftEdit {
  const shifts = project.levelShifts ?? []
  const at = shifts.findIndex((shift) => shift.id === id)
  if (at < 0) return { refusal: 'The shift is gone.' }
  const renames = shifts[at].renames ?? []
  const later = new Set(
    shifts.slice(at + 1).flatMap((shift) => (shift.renames ?? []).map((each) => each.levelId)),
  )
  if (renames.some((rename) => later.has(rename.levelId)))
    return { refusal: 'A later shift renamed the same levels: remove it first.' }
  let levels = orderedLevels(project.levels ?? []).map((level) => structuredClone(level))
  for (const rename of renames) {
    const level = levels.find((each) => each.id === rename.levelId)
    if (!level || level.name !== rename.to) continue
    if (rename.proposal && level.status !== 'confirmed') {
      levels = levels.filter((each) => each.id !== level.id)
      continue
    }
    const before = [rename.name, ...(rename.aliases ?? [])]
    const added = (level.aliases ?? []).filter((alias) => !before.includes(alias))
    level.name = rename.name
    const aliases = [...(rename.aliases ?? []), ...added]
    if (aliases.length) level.aliases = aliases
    else delete level.aliases
  }
  const next = savedOrRefusal(levels, project.rejectedLevels)
  if ('refusal' in next) return next
  return {
    levels: next,
    levelShifts: shifts.filter((shift) => shift.id !== id),
    renamed: renames,
  }
}

// ── Validation ───────────────────────────────────────────────────────────────────────────────

/** The errors of a project's `levelShifts` (absent is valid; never empty). */
export function levelShiftsErrors(value: unknown): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || !value.length || value.length > PROJECT_LEVEL_LIMITS.levels)
    return [
      `A project’s level shifts must be a list of 1 to ${PROJECT_LEVEL_LIMITS.levels} rules, or absent.`,
    ]
  const errors: string[] = []
  const ids = new Set<string>()
  for (const [index, shift] of value.entries()) {
    const where = `Level shift ${index + 1}`
    if (!isPlainObject(shift) || unsupportedKeys(shift, SHIFT_KEYS).length) {
      errors.push(`${where} must be an object of the rule’s fields.`)
      continue
    }
    if (!isSafeId(shift.id)) errors.push(`${where} needs a valid id.`)
    else if (ids.has(shift.id)) errors.push(`${where} repeats the id “${shift.id}”.`)
    else ids.add(shift.id)
    if (!isSafeId(shift.issueId)) errors.push(`${where} needs the issue it is scoped to.`)
    if (!isName(shift.fromKey)) errors.push(`${where} needs the level it starts at.`)
    if (shift.step !== undefined && shift.step !== 1 && shift.step !== -1)
      errors.push(`${where}’s step must be 1 or −1.`)
    if ((shift.step === undefined) === (shift.toName === undefined))
      errors.push(`${where} needs a step or the name of a level, not both.`)
    if (shift.toName !== undefined && !isName(shift.toName))
      errors.push(`${where}’s level must be a name.`)
    if (shift.down !== undefined && shift.down !== true)
      errors.push(`${where}’s down must be true, or absent.`)
    if (shift.throughKey !== undefined && !isName(shift.throughKey))
      errors.push(`${where}’s end must be a level, or absent.`)
    if (shift.toName !== undefined && (shift.down !== undefined || shift.throughKey !== undefined))
      errors.push(`${where} links one level, so it has no range.`)
    if (shift.renames !== undefined) {
      if (!Array.isArray(shift.renames) || !shift.renames.length)
        errors.push(`${where}’s renamed levels must be a list, or absent.`)
      else if (!shift.renames.every(isRename))
        errors.push(`${where} has a renamed level without its id and names.`)
    }
    if (errors.length > 20) break
  }
  return errors
}

function isRename(rename: unknown): boolean {
  return (
    isPlainObject(rename) &&
    !unsupportedKeys(rename, RENAME_KEYS).length &&
    isSafeId(rename.levelId) &&
    isName(rename.name) &&
    isName(rename.to) &&
    (rename.aliases === undefined ||
      (Array.isArray(rename.aliases) &&
        rename.aliases.length > 0 &&
        rename.aliases.length <= PROJECT_LEVEL_LIMITS.aliases &&
        rename.aliases.every(isName))) &&
    (rename.proposal === undefined || rename.proposal === true)
  )
}

/** The errors of a project's `levelsNotSame` (absent is valid; never empty). */
export function levelsNotSameErrors(value: unknown): string[] {
  if (value === undefined) return []
  if (
    !Array.isArray(value) ||
    !value.length ||
    value.length > PROJECT_LEVEL_LIMITS.levels ||
    !value.every(
      (pair) =>
        isPlainObject(pair) &&
        !unsupportedKeys(pair, NOT_SAME_KEYS).length &&
        isSafeId(pair.issueId) &&
        isSafeId(pair.otherIssueId) &&
        isName(pair.name) &&
        isName(pair.otherName),
    )
  )
    return [
      `A project’s split levels must be a list of 1 to ${PROJECT_LEVEL_LIMITS.levels} pairs of names of two issues, or absent.`,
    ]
  return []
}
