/**
 * The project's level list, project grid and areas (project schema 15): what the drawings' levels
 * and grid become once confirmed into the project, saved on the project document
 * (`project-document.ts`) next to the register. Pure shapes, validation and small readers; the
 * proposals from the drawing index are the PDF app's (`src/pdf/drawing-index/level-list.ts`).
 *
 *   levels?: [{ id, name, aliases?, order, elevations?: [{ discipline, elevationMm, source }],
 *     status }]
 *   grid?: { families: [{ angleDeg, lines: [{ name, aliases?, offsetMm }] }], origin?, status }
 *   areas?: [{ id, name, tags?, polygon: [{ x, y }] }]
 *   rejectedLevels?: [{ id, name, aliases?, role?, upToLevelId?, heightMm?, deductAboveMm?, order?,
 *     elevations? }]
 *   levels[].mergedFrom?: [{ id, name, aliases?, elevations?, status?, role?, upToLevelId?,
 *     heightMm?, deductAboveMm?, mergedFrom?, at, below?,
 *     added?: { aliases?, elevations?, confirmed?, values? }, moved?: { findings?: [{ id, value }] } }]
 *   levels[].role?: 'reference', upToLevelId?, heightMm?, deductAboveMm?
 *
 * - A **level** is one floor of the building across the set: its name ("LEVEL 2"), the other names
 *   the drawings write it with (`aliases`: "L2", "SECOND FLOOR", or "PODIUM" added by hand), its
 *   place from the lowest (`order`, 0 first) and its elevation per discipline (an architectural
 *   finish floor and a structural top of slab often differ; both are kept). `status` `confirmed`
 *   once Confirm all (or the person) took it; `proposed`: saved with the person's edits, not yet
 *   confirmed. A view's level is a classification finding (`set-findings.ts`) naming the level's id
 *   (or a name or alias of it), matched by `levelOfName`.
 * - The **project grid** (`LG-3` fills it: `src/pdf/drawing-index/project-grid.ts` derives it,
 *   the first saved fit of a view saves it, `withSavedFit`): parallel families with their direction
 *   (degrees in [0, 180)), each line's name and its offset across its family in real mm; `origin`
 *   the crossing of two lines' names its coordinates start at. Once saved it is the grid in force,
 *   and every saved fit (`FitFinding`, `set-findings.ts`) is measured in it; `status` `proposed`
 *   while the agent saved it, `confirmed` once the person did.
 * - A **rejected level** (project schema 18): a level the drawing index proposed and the person
 *   rejected (not a floor of this building: another building's section, a misread title). Its
 *   names are no longer proposed, and a view whose title names one is at no level. Kept apart from
 *   `levels` so that nothing reading the level list takes it for a level; Restore drops it.
 * - A **merged level** (project schema 20): a level merged into another (B8 into P8) is kept on the
 *   survivor's `mergedFrom` as it was (its names, elevations and status; no `status` when it was a
 *   proposal never saved), with what the merge added to the survivor (`added`: its names as
 *   aliases, elevations of disciplines the survivor lacked, the survivor confirmed by it) and what
 *   it moved (`moved.findings`: the view level classifications that named its id, with the id they
 *   named), so Unmerge restores it. `levelOfName` finds the survivor by a merged level's id too, so
 *   a reference kept elsewhere (a board's clip) still reads its level.
 * - **Floor or Reference, Up to, height and deduct** (project schema 53): a level is a Floor unless
 *   `role` says `reference`, and a Reference has no Up to, height or deduct. Each absent value
 *   reads as its default: the next floor up (`levelUpTo`), a height calculated per discipline
 *   (`levelHeight`), no deduct. `upToLevelId` is only a reference: a merged level's id reads as its
 *   survivor and Unmerge gives it back, and one naming a level no longer listed reads as the
 *   default again.
 * - An **area**: a named polygon in project grid space (real mm) with tags (core, slab, shaft),
 *   shared by every level stack, board, overlay and category of the project.
 *
 * Each is present only when not empty.
 */
import {
  isFiniteNumber,
  isNonBlankText,
  isOneOf,
  isPlainObject,
  isSafeId,
  keysOf,
  unsupportedKeys,
} from '../model/validation'
import { isSetDiscipline, SET_DISCIPLINES, type SetDiscipline } from './set-disciplines'

/** Where a level's elevation was read: a level table, a section or elevation's tag, slab tags, by hand. */
export const LEVEL_ELEVATION_SOURCES = ['table', 'section', 'slab', 'user'] as const
export type LevelElevationSource = (typeof LEVEL_ELEVATION_SOURCES)[number]

/** A saved level or grid: confirmed, or kept with the person's edits awaiting Confirm (`proposed`). */
export const PROJECT_VALUE_STATUSES = ['proposed', 'confirmed'] as const
export type ProjectValueStatus = (typeof PROJECT_VALUE_STATUSES)[number]

/** A level's elevation in one discipline (mm from the set's datum, as the drawings write it). */
export interface ProjectLevelElevation {
  discipline: SetDiscipline
  elevationMm: number
  source: LevelElevationSource
}

/** A level merged into another (project schema 20, LM2): what Unmerge restores. */
export interface LevelMerge {
  id: string
  name: string
  aliases?: string[]
  elevations?: ProjectLevelElevation[]
  /** Its status when it was saved; absent: a proposal of the drawings, never saved. */
  status?: ProjectValueStatus
  /** Its own values, as it had them (absent when it had none): Unmerge gives them back. */
  role?: 'reference'
  upToLevelId?: string
  heightMm?: number
  deductAboveMm?: number
  /** The levels it had taken in itself before. */
  mergedFrom?: LevelMerge[]
  /** When it was merged (ISO 8601). */
  at: string
  /** It was below the survivor in the list (Unmerge puts it back there); absent: above. */
  below?: true
  /** What the merge added to the survivor; absent when nothing. */
  added?: {
    /** Its names that became the survivor's aliases. */
    aliases?: string[]
    /** The disciplines whose elevation it gave the survivor (the survivor had none). */
    elevations?: SetDiscipline[]
    /** The survivor was confirmed by it (it was, the survivor was not). */
    confirmed?: true
    /** The values it gave the survivor (the survivor had none). */
    values?: LevelValueField[]
  }
  /** What the merge moved to the survivor; absent when nothing. */
  moved?: {
    /** The view level classifications that named its id: the finding's id and that id. */
    findings?: { id: string; value: string }[]
  }
}

export interface ProjectLevel {
  id: string
  name: string
  /** The other names the drawings write it with; absent when none. Each once, never the name. */
  aliases?: string[]
  /** Its place from the lowest (0), each level's own. */
  order: number
  /** Its elevation per discipline, each discipline once; absent when none is known. */
  elevations?: ProjectLevelElevation[]
  status: ProjectValueStatus
  /** `reference`: a datum, with no height or deduct (PLV9); absent: a Floor. */
  role?: 'reference'
  /** The level its height runs up to, by hand (PLV10); absent: the next floor up. */
  upToLevelId?: string
  /** Its height typed, mm, for every discipline (PLV11); absent: calculated (`levelHeight`). */
  heightMm?: number
  /** Its Deduct above, mm (PLV13); absent: none. */
  deductAboveMm?: number
  /** The levels merged into it, oldest first (project schema 20, LM2); absent when none. */
  mergedFrom?: LevelMerge[]
}

/** A level's own role, Up to, height and deduct, as saved. */
export function levelValuesOf(
  level: Pick<ProjectLevel, 'role' | LevelValueField>,
): Pick<ProjectLevel, 'role' | LevelValueField> {
  return {
    ...(level.role && { role: level.role }),
    ...(level.upToLevelId !== undefined && { upToLevelId: level.upToLevelId }),
    ...(level.heightMm !== undefined && { heightMm: level.heightMm }),
    ...(level.deductAboveMm !== undefined && { deductAboveMm: level.deductAboveMm }),
  }
}

/**
 * What a rejected level keeps for Restore (PLV8): its own values and its elevations typed by hand.
 * The drawings give the others back when it reads again.
 */
export function rejectedLevelValuesOf(
  level: Pick<ProjectLevel, 'role' | LevelValueField | 'elevations'>,
): Pick<ProjectLevel, 'role' | LevelValueField | 'elevations'> {
  const typed = level.elevations?.filter((each) => each.source === 'user') ?? []
  return {
    ...levelValuesOf(level),
    ...(typed.length ? { elevations: typed.map((each) => ({ ...each })) } : {}),
  }
}

/** A floor's values that a merge may hand to a survivor lacking them. */
export const LEVEL_VALUE_FIELDS = ['upToLevelId', 'heightMm', 'deductAboveMm'] as const
export type LevelValueField = (typeof LEVEL_VALUE_FIELDS)[number]

/** A level rejected from the drawings' proposals: the names it is not proposed by again. */
export interface RejectedLevel {
  id: string
  name: string
  /** The other names the drawings write it with; absent when none. Each once, never the name. */
  aliases?: string[]
  /** A saved level's own values (project schema 53, PLV8): Restore gives them back. */
  role?: 'reference'
  upToLevelId?: string
  heightMm?: number
  deductAboveMm?: number
  /** Its elevations typed by hand (`source: 'user'`), each discipline once; Restore gives them back (project schema 55). */
  elevations?: ProjectLevelElevation[]
  /** Its place in the saved list when rejected, with those values: where Restore puts it. */
  order?: number
}

export interface ProjectGridLine {
  name: string
  aliases?: string[]
  /** Along the family's normal (−sin, cos of its angle) from the grid's origin, real mm. */
  offsetMm: number
}

export interface ProjectGridFamily {
  /** The lines' direction, degrees in [0, 180). */
  angleDeg: number
  lines: ProjectGridLine[]
}

export interface ProjectGrid {
  families: ProjectGridFamily[]
  /** The crossing its coordinates start at: a line of two families; absent: the first two. */
  origin?: [string, string]
  status: ProjectValueStatus
}

export interface ProjectAreaPoint {
  x: number
  y: number
}

export interface ProjectArea {
  id: string
  name: string
  /** What it is (core, slab, shaft, transfer); absent when none. */
  tags?: string[]
  /** In project grid space, real mm; three points or more. */
  polygon: ProjectAreaPoint[]
}

/** Limits (a project stays a document). */
export const PROJECT_LEVEL_LIMITS = {
  levels: 500,
  aliases: 50,
  gridLines: 500,
  areas: 2_000,
  polygon: 1_000,
  tags: 20,
  name: 200,
} as const

const LEVEL_KEYS = keysOf<ProjectLevel>()([
  'id',
  'name',
  'aliases',
  'order',
  'elevations',
  'status',
  'role',
  'upToLevelId',
  'heightMm',
  'deductAboveMm',
  'mergedFrom',
])
const MERGE_KEYS = keysOf<LevelMerge>()([
  'id',
  'name',
  'aliases',
  'elevations',
  'status',
  'role',
  'upToLevelId',
  'heightMm',
  'deductAboveMm',
  'mergedFrom',
  'at',
  'below',
  'added',
  'moved',
])
const REJECTED_LEVEL_KEYS = keysOf<RejectedLevel>()([
  'id',
  'name',
  'aliases',
  'role',
  'upToLevelId',
  'heightMm',
  'deductAboveMm',
  'elevations',
  'order',
])
const ELEVATION_KEYS = keysOf<ProjectLevelElevation>()(['discipline', 'elevationMm', 'source'])
const GRID_KEYS = keysOf<ProjectGrid>()(['families', 'origin', 'status'])
const FAMILY_KEYS = keysOf<ProjectGridFamily>()(['angleDeg', 'lines'])
const LINE_KEYS = keysOf<ProjectGridLine>()(['name', 'aliases', 'offsetMm'])
const AREA_KEYS = keysOf<ProjectArea>()(['id', 'name', 'tags', 'polygon'])

const name = (value: unknown): value is string =>
  isNonBlankText(value) && value.length <= PROJECT_LEVEL_LIMITS.name

/** A list of names, at least one and at most `max`, each once (folded). */
const isNames = (value: unknown, max: number): value is string[] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.length <= max &&
  value.every(name) &&
  new Set(value.map(foldName)).size === value.length

// ── Names of levels ──────────────────────────────────────────────────────────────────────────

/** A name as compared: upper case, spaces collapsed, trimmed. */
export const foldName = (text: string): string => text.toUpperCase().replace(/\s+/g, ' ').trim()

const ORDINALS = [
  'FIRST',
  'SECOND',
  'THIRD',
  'FOURTH',
  'FIFTH',
  'SIXTH',
  'SEVENTH',
  'EIGHTH',
  'NINTH',
  'TENTH',
  'ELEVENTH',
  'TWELFTH',
  'THIRTEENTH',
  'FOURTEENTH',
  'FIFTEENTH',
  'SIXTEENTH',
  'SEVENTEENTH',
  'EIGHTEENTH',
  'NINETEENTH',
  'TWENTIETH',
]
const FLOOR_WORD = '(?:FLOOR|FLR|LEVEL|LVL|STOREY|STORY)'
const ORDINAL_NAME = new RegExp(`^(${ORDINALS.join('|')}) ${FLOOR_WORD}$`)
const NUMBERED_NAME = new RegExp(`^(\\d{1,3})(?:ST|ND|RD|TH) ${FLOOR_WORD}$`)
/** "LEVEL 2", "LVL 02", "L2", "FLOOR B1", "LEVEL 2M": the number with its letters. */
const LEVEL_NAME = /^(?:LEVEL|LVL|LV|L|FLOOR|FLR) ?([A-Z]{0,2})0*(\d{1,3})([A-Z]?)$/
/** "B2", "P1", "2M" alone. */
const BARE_NAME = /^([BP]?)0*(\d{1,3})([A-Z]?)$/
const BASEMENT_NAME = /^BASEMENT 0*(\d{1,2})$/

/**
 * The key a level's names share: "L2", "LVL 2", "LEVEL 02", "SECOND FLOOR" and "2ND FLR" are all
 * `2`; "LEVEL B2", "B2" and "BASEMENT 2" are `B2`; "LEVEL 2M" is `2M`; another name is itself
 * folded without its marks ("ROOF", "T.O. PARAPET" → `TO PARAPET`). Null when blank. As
 * `levelForms` in the drawing index's tag exclusions reads them.
 */
export function levelKey(text: string): string | null {
  let key = levelKeys.get(text)
  if (key === undefined) {
    key = readLevelKey(text)
    if (levelKeys.size >= LEVEL_KEYS_KEPT) levelKeys.clear()
    levelKeys.set(text, key)
  }
  return key
}

/** Names remembered (a project writes few, compared again and again); the limit only forgets them. */
const LEVEL_KEYS_KEPT = 20_000
const levelKeys = new Map<string, string | null>()

function readLevelKey(text: string): string | null {
  const folded = foldName(text.replace(/[.'’]/g, '').replace(/[_–—-]+/g, ' '))
  if (!folded) return null
  const ordinal = ORDINAL_NAME.exec(folded)
  if (ordinal) return String(ORDINALS.indexOf(ordinal[1]) + 1)
  const numbered = NUMBERED_NAME.exec(folded)
  if (numbered) return String(Number(numbered[1]))
  const basement = BASEMENT_NAME.exec(folded)
  if (basement) return `B${Number(basement[1])}`
  const level = LEVEL_NAME.exec(folded) ?? BARE_NAME.exec(folded)
  if (level) return `${level[1]}${Number(level[2])}${level[3]}`
  return folded
}

/**
 * Where a level sits by its name alone, for levels with no elevation: a foundation lowest,
 * basements (B2 below B1), then the ground, the numbered levels (a mezzanine "2M" after the level
 * it names), podium and mezzanine words after level 1, a penthouse, the roof and what is over it; a
 * name of no known shape between the numbered levels and the penthouse.
 */
export function levelRank(text: string): number {
  const key = levelKey(text) ?? ''
  const numbered = /^([BP]?)(\d+)([A-Z]?)$/.exec(key)
  if (numbered) {
    const n = Number(numbered[2])
    if (numbered[1]) return -n
    return n + (numbered[3] ? 0.5 : 0)
  }
  if (/FOUNDATION|FOOTING/.test(key)) return -1000
  if (/BASEMENT|CELLAR/.test(key)) return -1
  if (/GROUND|GRADE|STREET|PLAZA/.test(key)) return 0.9
  if (/MEZZ|PODIUM/.test(key)) return 1.5
  if (/PENTHOUSE/.test(key)) return 9000
  if (/PARAPET|BULKHEAD/.test(key)) return 10001
  if (/ROOF/.test(key)) return 10000
  return 5000
}

/** Every name of a level: its name, then its aliases. */
export const levelNames = (level: Pick<ProjectLevel, 'name' | 'aliases'>): string[] => [
  level.name,
  ...(level.aliases ?? []),
]

/**
 * The level of `levels` that `text` names: the level of that id, else the one a name or alias of
 * which shares its key (`levelKey`); null when none does.
 */
export function levelOfName<
  L extends Pick<ProjectLevel, 'id' | 'name' | 'aliases'> & {
    mergedFrom?: readonly Pick<LevelMerge, 'id' | 'mergedFrom'>[]
  },
>(levels: readonly L[], text: string | null | undefined): L | null {
  if (!text?.trim()) return null
  const byId = levels.find((level) => level.id === text)
  if (byId) return byId
  // A level merged into another (LM2) is read as its survivor by its id.
  const merged = levels.find((level) => mergedIdsOf(level.mergedFrom).includes(text))
  if (merged) return merged
  const key = levelKey(text)
  if (!key) return null
  return levels.find((level) => levelNames(level).some((each) => levelKey(each) === key)) ?? null
}

/** The ids of the levels merged in `merges`, and of those merged into them, at any depth. */
export function mergedIdsOf(
  merges: readonly Pick<LevelMerge, 'id' | 'mergedFrom'>[] | undefined,
): string[] {
  return (merges ?? []).flatMap((merge) => [merge.id, ...mergedIdsOf(merge.mergedFrom)])
}

/** `levels` lowest first (`order`). */
export const orderedLevels = <L extends Pick<ProjectLevel, 'order'>>(levels: readonly L[]): L[] =>
  [...levels].sort((a, b) => a.order - b.order)

/** A level's elevation in `discipline`, else its first, else null. */
export function levelElevation(
  level: Pick<ProjectLevel, 'elevations'>,
  discipline?: SetDiscipline | null,
): ProjectLevelElevation | null {
  const list = level.elevations ?? []
  return (discipline && list.find((each) => each.discipline === discipline)) || list[0] || null
}

// ── Up to and height (PLV10 to PLV12, PLV19) ─────────────────────────────────────────────────

/** What the height of a level reads; the review's proposals can be read as these too. */
export type HeightLevel = Pick<ProjectLevel, 'id' | 'name' | 'order' | 'role'> &
  Partial<Pick<ProjectLevel, 'aliases' | 'elevations' | 'upToLevelId' | 'heightMm' | 'mergedFrom'>>

/**
 * The floor a level's height runs up to by default: the next one up in `levels`, skipping Reference
 * levels. A rejected level is not in the list, so it is skipped too. Null at the top.
 */
export function defaultUpToLevel<L extends HeightLevel>(
  levels: readonly L[],
  id: string,
): L | null {
  const list = orderedLevels(levels)
  const at = list.findIndex((level) => level.id === id)
  if (at < 0) return null
  return list.slice(at + 1).find((level) => level.role !== 'reference') ?? null
}

/**
 * The level `id`'s height runs up to: the one it names, or the survivor of one merged since; the
 * default when it names none, or only a level no longer listed or itself. Null for a Reference and
 * at the top.
 */
export function levelUpTo<L extends HeightLevel>(levels: readonly L[], id: string): L | null {
  const own = levels.find((level) => level.id === id)
  if (!own || own.role === 'reference') return null
  const named = own.upToLevelId ? levelOfName(levels, own.upToLevelId) : null
  return named && named.id !== id ? named : defaultUpToLevel(levels, id)
}

/** Why a height is blank: flagged by whoever reads it. */
export type LevelHeightBlank = 'reference' | 'top' | 'no-shared-elevation' | 'not-above'

/** A level's height, and where it came from: typed, calculated, or blank and why. */
export type LevelHeight =
  | { heightMm: number; source: 'typed' }
  | {
      heightMm: number
      source: 'calculated'
      upTo: { id: string; name: string }
      discipline: SetDiscipline
    }
  | {
      heightMm: null
      source: 'blank'
      reason: LevelHeightBlank
      upTo: { id: string; name: string } | null
    }

/**
 * Level `id`'s height for a sheet of `discipline` (PLV11, PLV12, PLV19). A typed height stands for
 * every discipline. Else the Up to level's elevation less this level's, both in one discipline:
 * `discipline`, else structural, else another both levels have (never two disciplines). Blank for a
 * Reference, at the top, with no discipline in common, and when the Up to level is not above.
 * `levels`: the live list, without rejected levels.
 */
export function levelHeight(
  levels: readonly HeightLevel[],
  id: string,
  discipline?: SetDiscipline | null,
): LevelHeight {
  const blank = (reason: LevelHeightBlank, upTo: HeightLevel | null = null): LevelHeight => ({
    heightMm: null,
    source: 'blank',
    reason,
    upTo: upTo && { id: upTo.id, name: upTo.name },
  })
  const own = levels.find((level) => level.id === id)
  if (!own || own.role === 'reference') return blank('reference')
  if (own.heightMm !== undefined) return { heightMm: own.heightMm, source: 'typed' }
  const upTo = levelUpTo(levels, id)
  if (!upTo) return blank('top')
  const elevationIn = (level: HeightLevel, each: SetDiscipline) =>
    level.elevations?.find((elevation) => elevation.discipline === each)?.elevationMm
  const order: readonly SetDiscipline[] = [
    ...(discipline ? [discipline] : []),
    'structural',
    ...SET_DISCIPLINES,
  ]
  const shared = order.find(
    (each) => elevationIn(own, each) !== undefined && elevationIn(upTo, each) !== undefined,
  )
  if (!shared) return blank('no-shared-elevation', upTo)
  const heightMm = (elevationIn(upTo, shared) as number) - (elevationIn(own, shared) as number)
  if (heightMm <= 0) return blank('not-above', upTo)
  return {
    heightMm,
    source: 'calculated',
    upTo: { id: upTo.id, name: upTo.name },
    discipline: shared,
  }
}

/**
 * `levels` as saved: names and aliases trimmed, an alias equal to the name or another alias
 * dropped, empty lists absent, `order` renumbered 0, 1, 2… in their order. A copy.
 */
export function compactProjectLevels(levels: readonly ProjectLevel[]): ProjectLevel[] {
  return orderedLevels(levels).map((level, order) => {
    const next: ProjectLevel = { ...level, name: level.name.trim(), order }
    const seen = new Set([foldName(next.name)])
    const aliases = (level.aliases ?? [])
      .map((alias) => alias.trim())
      .filter((alias) => alias && !seen.has(foldName(alias)) && seen.add(foldName(alias)))
    if (aliases.length) next.aliases = aliases
    else delete next.aliases
    if (level.elevations?.length) next.elevations = level.elevations.map((each) => ({ ...each }))
    else delete next.elevations
    return next
  })
}

// ── Edits of the list (Project › Levels and grids) ───────────────────────────────────────────

/** The next levels, or why the edit is refused. */
export type LevelsEdit = ProjectLevel[] | { refusal: string }

/** `levels` if they can be saved (`projectLevelsErrors`), else the first refusal. */
function checked(levels: ProjectLevel[]): LevelsEdit {
  const next = compactProjectLevels(levels)
  const errors = projectLevelsErrors(next.length ? next : undefined)
  return errors.length ? { refusal: errors[0] } : next
}

const editLevel = (
  levels: readonly ProjectLevel[],
  id: string,
  change: (level: ProjectLevel) => ProjectLevel,
): LevelsEdit => {
  if (!levels.some((level) => level.id === id)) return { refusal: 'The level is gone.' }
  return checked(levels.map((level) => (level.id === id ? change(structuredClone(level)) : level)))
}

/**
 * Level `id` renamed: its old name kept as an alias, so the views and drawings naming it still find
 * it ("a renamed alias survives a re-index"); a name it had as an alias leaves the aliases.
 */
export function renameLevel(levels: readonly ProjectLevel[], id: string, name: string): LevelsEdit {
  const text = name.trim()
  if (!text) return { refusal: 'A level needs a name.' }
  return editLevel(levels, id, (level) => ({
    ...level,
    name: text,
    aliases: [level.name, ...(level.aliases ?? [])].filter(
      (alias) => foldName(alias) !== foldName(text),
    ),
  }))
}

/** Level `id`'s aliases set to `aliases` (blank ones dropped). */
export const setLevelAliases = (
  levels: readonly ProjectLevel[],
  id: string,
  aliases: readonly string[],
): LevelsEdit =>
  editLevel(levels, id, (level) => ({
    ...level,
    aliases: aliases.map((alias) => alias.trim()).filter(Boolean),
  }))

/** Level `id`'s elevation in `discipline` set by hand (`user`), or removed (null). */
export const setLevelElevation = (
  levels: readonly ProjectLevel[],
  id: string,
  discipline: SetDiscipline,
  elevationMm: number | null,
): LevelsEdit =>
  editLevel(levels, id, (level) => {
    const others = (level.elevations ?? []).filter((each) => each.discipline !== discipline)
    const elevations =
      elevationMm === null
        ? others
        : [...others, { discipline, elevationMm, source: 'user' as const }].sort(
            (a, b) => SET_DISCIPLINES.indexOf(a.discipline) - SET_DISCIPLINES.indexOf(b.discipline),
          )
    return { ...level, elevations }
  })

/**
 * Level `id` made a Floor or a Reference (PLV9). A Reference has no Up to, height or deduct, so its
 * own go; undo brings them back.
 */
export const setLevelRole = (
  levels: readonly ProjectLevel[],
  id: string,
  role: 'floor' | 'reference',
): LevelsEdit =>
  editLevel(levels, id, (level) => {
    if (role === 'floor') {
      delete level.role
      return level
    }
    for (const field of LEVEL_VALUE_FIELDS) delete level[field]
    return { ...level, role: 'reference' }
  })

/** A Floor's value edited; a Reference's refused. */
const editFloor = (
  levels: readonly ProjectLevel[],
  id: string,
  change: (level: ProjectLevel) => ProjectLevel,
): LevelsEdit =>
  levels.find((level) => level.id === id)?.role === 'reference'
    ? { refusal: 'A Reference level has no height or deduct.' }
    : editLevel(levels, id, change)

/** Level `id`'s Up to repointed at another level of the list (PLV10), or back to the default (null). */
export function setLevelUpTo(
  levels: readonly ProjectLevel[],
  id: string,
  upTo: string | null,
): LevelsEdit {
  if (upTo === null)
    return editFloor(levels, id, (level) => {
      delete level.upToLevelId
      return level
    })
  const target = levelOfName(levels, upTo)
  if (!target) return { refusal: 'That level is no longer in the list.' }
  if (target.id === id) return { refusal: 'A level cannot run up to itself.' }
  return editFloor(levels, id, (level) => ({ ...level, upToLevelId: target.id }))
}

/** Level `id`'s height typed (PLV11), or back to the calculation (null). */
export function setLevelHeight(
  levels: readonly ProjectLevel[],
  id: string,
  heightMm: number | null,
): LevelsEdit {
  if (heightMm !== null && heightMm < 0) return { refusal: 'A height cannot be negative.' }
  return editFloor(levels, id, (level) => {
    if (heightMm === null) delete level.heightMm
    else level.heightMm = heightMm
    return level
  })
}

/** Level `id`'s Deduct above (PLV13), or none (null). */
export function setLevelDeductAbove(
  levels: readonly ProjectLevel[],
  id: string,
  deductAboveMm: number | null,
): LevelsEdit {
  if (deductAboveMm !== null && deductAboveMm < 0)
    return { refusal: 'A deduct cannot be negative.' }
  return editFloor(levels, id, (level) => {
    if (deductAboveMm === null) delete level.deductAboveMm
    else level.deductAboveMm = deductAboveMm
    return level
  })
}

/** Level `id` moved `by` places up (+1, toward the roof) or down (−1). */
export function moveLevel(levels: readonly ProjectLevel[], id: string, by: number): LevelsEdit {
  const list = orderedLevels(levels)
  const at = list.findIndex((level) => level.id === id)
  if (at < 0) return { refusal: 'The level is gone.' }
  const to = Math.max(0, Math.min(list.length - 1, at + by))
  const [level] = list.splice(at, 1)
  list.splice(to, 0, level)
  return checked(list.map((each, order) => ({ ...each, order })))
}

/** A level added by hand at the top of the list, confirmed. */
export function addLevel(
  levels: readonly ProjectLevel[],
  name: string,
  id: string = `level-${crypto.randomUUID()}`,
): LevelsEdit {
  const text = name.trim()
  if (!text) return { refusal: 'A level needs a name.' }
  const order = levels.reduce((top, level) => Math.max(top, level.order + 1), 0)
  return checked([...levels, { id, name: text, order, status: 'confirmed' }])
}

/** `levels` without level `id` (its views read their titles' levels again). */
export const removeLevel = (levels: readonly ProjectLevel[], id: string): LevelsEdit =>
  levels.some((level) => level.id === id)
    ? checked(levels.filter((level) => level.id !== id))
    : { refusal: 'The level is gone.' }

/** Every level of `levels` confirmed (the page's Confirm all). */
export const confirmProjectLevels = (levels: readonly ProjectLevel[]): LevelsEdit =>
  checked(levels.map((level) => ({ ...level, status: 'confirmed' as const })))

// ── Edits of the project grid (Project › Levels and grids) ───────────────────────────

/** The next grid, or why the edit is refused. */
export type GridEdit = ProjectGrid | { refusal: string }

/**
 * Gridline `name`'s aliases set to `aliases` ("3A" where the grid says 3.5; blank ones and the
 * line's own name dropped, each once), so views naming the line otherwise fit on it. An alias
 * another line has, as its name or an alias, is refused.
 */
export function setGridLineAliases(
  grid: ProjectGrid,
  name: string,
  aliases: readonly string[],
): GridEdit {
  const own = foldName(name)
  const next = structuredClone(grid)
  const line = next.families
    .flatMap((family) => family.lines)
    .find((each) => foldName(each.name) === own)
  if (!line) return { refusal: `The project grid has no gridline ${name}.` }
  const seen = new Set([own])
  const kept = aliases
    .map((alias) => alias.trim())
    .filter((alias) => alias && !seen.has(foldName(alias)) && seen.add(foldName(alias)))
  if (kept.length) line.aliases = kept
  else delete line.aliases
  const errors = projectGridErrors(next)
  return errors.length ? { refusal: errors[0] } : next
}

/** The grid confirmed (a grid the agent saved, `proposed`, taken by the person). */
export const confirmProjectGrid = (grid: ProjectGrid): ProjectGrid => ({
  ...structuredClone(grid),
  status: 'confirmed',
})

// ── Validation ───────────────────────────────────────────────────────────────────────────────

/** The errors of a project's `levels` (absent is valid; never empty). */
export function projectLevelsErrors(value: unknown): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || !value.length || value.length > PROJECT_LEVEL_LIMITS.levels)
    return [
      `A project’s levels must be a list of 1 to ${PROJECT_LEVEL_LIMITS.levels} levels, or absent.`,
    ]
  const errors: string[] = []
  const ids = new Set<string>()
  const orders = new Set<number>()
  const keys = new Map<string, number>()
  for (const [index, level] of value.entries()) {
    const where = `Project level ${index + 1}`
    if (!isPlainObject(level)) {
      errors.push(`${where} must be an object.`)
      continue
    }
    if (unsupportedKeys(level, LEVEL_KEYS).length) errors.push(`${where} has unsupported fields.`)
    if (!isSafeId(level.id)) errors.push(`${where} needs a valid id.`)
    else if (ids.has(level.id)) errors.push(`${where} repeats the id “${level.id}”.`)
    else ids.add(level.id)
    if (!name(level.name)) errors.push(`${where} needs a name.`)
    if (
      level.aliases !== undefined &&
      (!isNames(level.aliases, PROJECT_LEVEL_LIMITS.aliases) ||
        (name(level.name) &&
          (level.aliases as string[]).some(
            (alias) => foldName(alias) === foldName(level.name as string),
          )))
    )
      errors.push(`${where}’s aliases must be other names, each once, or absent.`)
    if (!Number.isInteger(level.order) || (level.order as number) < 0)
      errors.push(`${where} needs an order of 0 or more.`)
    else if (orders.has(level.order as number))
      errors.push(`${where} repeats the order ${level.order}.`)
    else orders.add(level.order as number)
    if (!isOneOf(PROJECT_VALUE_STATUSES, level.status))
      errors.push(`${where} needs a status (${PROJECT_VALUE_STATUSES.join(', ')}).`)
    if (level.elevations !== undefined) {
      if (!isElevations(level.elevations))
        errors.push(
          `${where}’s elevations must be a discipline, an elevation and a source each, every discipline once, or absent.`,
        )
    }
    errors.push(...levelValuesErrors(level, where))
    if (level.mergedFrom !== undefined)
      errors.push(...levelMergesErrors(level.mergedFrom, `${where}’s merged levels`))
    // Two levels of one name would make a view's level ambiguous.
    if (
      name(level.name) &&
      (level.aliases === undefined || isNames(level.aliases, PROJECT_LEVEL_LIMITS.aliases))
    )
      for (const each of levelNames(level as unknown as ProjectLevel)) {
        const key = levelKey(each)
        if (!key) continue
        const other = keys.get(key)
        if (other !== undefined && other !== index) {
          errors.push(`${where} names “${each}”, as project level ${other + 1} does.`)
          break
        }
        keys.set(key, index)
      }
    if (errors.length > 20) break
  }
  // A merged level is no level of its own (Unmerge takes it off the survivor first).
  const merged = new Set<string>()
  if (!errors.length)
    for (const level of value as ProjectLevel[])
      if (level.mergedFrom)
        for (const id of mergedIdsOf(level.mergedFrom)) {
          if (ids.has(id) || merged.has(id)) {
            errors.push(`The merged level “${id}” is a level, or merged twice.`)
            break
          }
          merged.add(id)
        }
  return errors
}

/** The errors of a level's role, Up to, height and deduct (project schema 53). */
function levelValuesErrors(level: Record<string, unknown>, where: string): string[] {
  const errors: string[] = []
  if (level.role !== undefined && level.role !== 'reference')
    errors.push(`${where}’s role must be reference, or absent.`)
  if (
    level.upToLevelId !== undefined &&
    (!isSafeId(level.upToLevelId) || level.upToLevelId === level.id)
  )
    errors.push(`${where}’s Up to must name another level, or be absent.`)
  for (const [field, words] of [
    ['heightMm', 'height'],
    ['deductAboveMm', 'deduct above'],
  ] as const) {
    const value = level[field]
    if (value !== undefined && (!isFiniteNumber(value) || value < 0))
      errors.push(`${where}’s ${words} must be 0 or more millimeters, or absent.`)
  }
  if (level.role === 'reference' && LEVEL_VALUE_FIELDS.some((each) => level[each] !== undefined))
    errors.push(`${where} is a Reference level: it has no Up to, height or deduct.`)
  return errors
}

/** Merges nested deeper than this are refused (a project stays a document). */
const MAX_MERGE_DEPTH = 20

/** The errors of a level's `mergedFrom` (project schema 20; absent is valid, never empty). */
export function levelMergesErrors(value: unknown, where: string, depth = 0): string[] {
  if (value === undefined) return []
  if (
    !Array.isArray(value) ||
    !value.length ||
    value.length > PROJECT_LEVEL_LIMITS.levels ||
    depth > MAX_MERGE_DEPTH
  )
    return [`${where} must be a list of 1 to ${PROJECT_LEVEL_LIMITS.levels} merges, or absent.`]
  const errors: string[] = []
  for (const [index, merge] of value.entries()) {
    const at = `${where}, merge ${index + 1}`
    if (!isPlainObject(merge) || unsupportedKeys(merge, MERGE_KEYS).length) {
      errors.push(`${at} must be an object of the merge’s fields.`)
      continue
    }
    if (!isSafeId(merge.id)) errors.push(`${at} needs a valid id.`)
    if (!name(merge.name)) errors.push(`${at} needs a name.`)
    if (merge.aliases !== undefined && !isNames(merge.aliases, PROJECT_LEVEL_LIMITS.aliases))
      errors.push(`${at}’s aliases must be other names, each once, or absent.`)
    if (merge.elevations !== undefined && !isElevations(merge.elevations))
      errors.push(`${at}’s elevations must be a discipline, an elevation and a source each.`)
    if (merge.status !== undefined && !isOneOf(PROJECT_VALUE_STATUSES, merge.status))
      errors.push(`${at}’s status must be ${PROJECT_VALUE_STATUSES.join(' or ')}, or absent.`)
    if (!isNonBlankText(merge.at) || merge.at.length > 40 || Number.isNaN(Date.parse(merge.at)))
      errors.push(`${at} needs the date it was merged.`)
    if (merge.below !== undefined && merge.below !== true)
      errors.push(`${at}’s below must be true, or absent.`)
    errors.push(...levelValuesErrors(merge, at))
    const added = merge.added
    if (
      added !== undefined &&
      (!isPlainObject(added) ||
        unsupportedKeys(added, ['aliases', 'elevations', 'confirmed', 'values']).length ||
        (added.values !== undefined &&
          (!Array.isArray(added.values) ||
            !added.values.length ||
            !added.values.every((each) => isOneOf(LEVEL_VALUE_FIELDS, each)) ||
            new Set(added.values).size !== added.values.length)) ||
        (added.aliases !== undefined && !isNames(added.aliases, PROJECT_LEVEL_LIMITS.aliases)) ||
        (added.elevations !== undefined &&
          (!Array.isArray(added.elevations) ||
            !added.elevations.length ||
            !added.elevations.every(isSetDiscipline) ||
            new Set(added.elevations).size !== added.elevations.length)) ||
        (added.confirmed !== undefined && added.confirmed !== true))
    )
      errors.push(`${at}’s added names, elevations, status and values are not valid.`)
    const moved = merge.moved
    if (
      moved !== undefined &&
      (!isPlainObject(moved) ||
        unsupportedKeys(moved, ['findings']).length ||
        (moved.findings !== undefined &&
          (!Array.isArray(moved.findings) ||
            !moved.findings.length ||
            !moved.findings.every(
              (each) =>
                isPlainObject(each) &&
                !unsupportedKeys(each, ['id', 'value']).length &&
                isSafeId(each.id) &&
                isSafeId(each.value),
            ))))
    )
      errors.push(`${at}’s moved findings must be a finding id and the level id it named each.`)
    if (merge.mergedFrom !== undefined)
      errors.push(...levelMergesErrors(merge.mergedFrom, `${at}’s merged levels`, depth + 1))
    if (errors.length > 20) break
  }
  return errors
}

/** A level's elevations: a discipline, an elevation and a source each, every discipline once. */
function isElevations(list: unknown): boolean {
  return (
    Array.isArray(list) &&
    list.length > 0 &&
    list.every(
      (each) =>
        isPlainObject(each) &&
        !unsupportedKeys(each, ELEVATION_KEYS).length &&
        isSetDiscipline(each.discipline) &&
        isFiniteNumber(each.elevationMm) &&
        isOneOf(LEVEL_ELEVATION_SOURCES, each.source),
    ) &&
    new Set(list.map((each: ProjectLevelElevation) => each.discipline)).size === list.length
  )
}

/**
 * The errors of a project's `rejectedLevels` (absent is valid; never empty): each an id and a name
 * with its aliases, no name twice and none a saved level's (`levels`), so a name is one or the other.
 */
export function projectRejectedLevelsErrors(
  value: unknown,
  levels: readonly ProjectLevel[] = [],
): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || !value.length || value.length > PROJECT_LEVEL_LIMITS.levels)
    return [
      `A project’s rejected levels must be a list of 1 to ${PROJECT_LEVEL_LIMITS.levels} levels, or absent.`,
    ]
  const errors: string[] = []
  const ids = new Set<string>()
  const keys = new Map<string, string>()
  for (const level of levels)
    for (const each of levelNames(level)) {
      const key = levelKey(each)
      if (key) keys.set(key, `project level “${level.name}”`)
    }
  for (const [index, level] of value.entries()) {
    const where = `Rejected level ${index + 1}`
    if (!isPlainObject(level)) {
      errors.push(`${where} must be an object.`)
      continue
    }
    if (unsupportedKeys(level, REJECTED_LEVEL_KEYS).length)
      errors.push(`${where} has unsupported fields.`)
    if (!isSafeId(level.id)) errors.push(`${where} needs a valid id.`)
    else if (ids.has(level.id)) errors.push(`${where} repeats the id “${level.id}”.`)
    else ids.add(level.id)
    errors.push(...levelValuesErrors(level, where))
    if (
      level.elevations !== undefined &&
      (!isElevations(level.elevations) ||
        (level.elevations as ProjectLevelElevation[]).some((each) => each.source !== 'user'))
    )
      errors.push(`${where}’s elevations must be typed by hand, every discipline once, or absent.`)
    if (
      level.order !== undefined &&
      (!Number.isInteger(level.order) || (level.order as number) < 0)
    )
      errors.push(`${where}’s order must be 0 or more, or absent.`)
    if (!name(level.name)) {
      errors.push(`${where} needs a name.`)
      continue
    }
    if (
      level.aliases !== undefined &&
      (!isNames(level.aliases, PROJECT_LEVEL_LIMITS.aliases) ||
        (level.aliases as string[]).some(
          (alias) => foldName(alias) === foldName(level.name as string),
        ))
    ) {
      errors.push(`${where}’s aliases must be other names, each once, or absent.`)
      continue
    }
    for (const each of levelNames(level as unknown as ProjectLevel)) {
      const key = levelKey(each)
      if (!key) continue
      const other = keys.get(key)
      if (other) {
        errors.push(`${where} names “${each}”, as ${other} does.`)
        break
      }
      keys.set(key, `rejected level “${level.name}”`)
    }
    if (errors.length > 20) break
  }
  return errors
}

/** The errors of a project's `grid` (absent is valid). */
export function projectGridErrors(value: unknown): string[] {
  if (value === undefined) return []
  const where = 'The project grid'
  if (!isPlainObject(value)) return [`${where} must be an object.`]
  const errors: string[] = []
  if (unsupportedKeys(value, GRID_KEYS).length) errors.push(`${where} has unsupported fields.`)
  if (!isOneOf(PROJECT_VALUE_STATUSES, value.status))
    errors.push(`${where} needs a status (${PROJECT_VALUE_STATUSES.join(', ')}).`)
  const names = new Set<string>()
  if (!Array.isArray(value.families) || !value.families.length)
    errors.push(`${where} needs at least one family of gridlines.`)
  else {
    let lines = 0
    for (const [index, family] of value.families.entries()) {
      const at = `${where}’s family ${index + 1}`
      if (
        !isPlainObject(family) ||
        unsupportedKeys(family, FAMILY_KEYS).length ||
        !isFiniteNumber(family.angleDeg) ||
        family.angleDeg < 0 ||
        family.angleDeg >= 180
      ) {
        errors.push(`${at} needs a direction from 0° to under 180° and its lines.`)
        continue
      }
      if (!Array.isArray(family.lines) || !family.lines.length) {
        errors.push(`${at} needs at least one line.`)
        continue
      }
      for (const line of family.lines) {
        lines++
        if (
          !isPlainObject(line) ||
          unsupportedKeys(line, LINE_KEYS).length ||
          !name(line.name) ||
          !isFiniteNumber(line.offsetMm) ||
          (line.aliases !== undefined && !isNames(line.aliases, PROJECT_LEVEL_LIMITS.aliases))
        ) {
          errors.push(`${at} has a line without a name and an offset.`)
          break
        }
        for (const each of [line.name, ...((line.aliases as string[] | undefined) ?? [])]) {
          const folded = foldName(each)
          if (names.has(folded)) errors.push(`${where} names the gridline “${each}” twice.`)
          names.add(folded)
        }
      }
    }
    if (lines > PROJECT_LEVEL_LIMITS.gridLines)
      errors.push(`${where} holds at most ${PROJECT_LEVEL_LIMITS.gridLines} gridlines.`)
  }
  if (value.origin !== undefined) {
    const origin = value.origin
    if (
      !Array.isArray(origin) ||
      origin.length !== 2 ||
      !origin.every((each) => typeof each === 'string' && names.has(foldName(each)))
    )
      errors.push(`${where}’s origin must name two of its gridlines.`)
  }
  return errors
}

/** The errors of a project's `areas` (absent is valid; never empty). */
export function projectAreasErrors(value: unknown): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || !value.length || value.length > PROJECT_LEVEL_LIMITS.areas)
    return [
      `A project’s areas must be a list of 1 to ${PROJECT_LEVEL_LIMITS.areas} areas, or absent.`,
    ]
  const errors: string[] = []
  const ids = new Set<string>()
  for (const [index, area] of value.entries()) {
    const where = `Project area ${index + 1}`
    if (!isPlainObject(area)) {
      errors.push(`${where} must be an object.`)
      continue
    }
    if (unsupportedKeys(area, AREA_KEYS).length) errors.push(`${where} has unsupported fields.`)
    if (!isSafeId(area.id)) errors.push(`${where} needs a valid id.`)
    else if (ids.has(area.id)) errors.push(`${where} repeats the id “${area.id}”.`)
    else ids.add(area.id)
    if (!name(area.name)) errors.push(`${where} needs a name.`)
    if (area.tags !== undefined && !isNames(area.tags, PROJECT_LEVEL_LIMITS.tags))
      errors.push(`${where}’s tags must be words, each once, or absent.`)
    const polygon = area.polygon
    if (
      !Array.isArray(polygon) ||
      polygon.length < 3 ||
      polygon.length > PROJECT_LEVEL_LIMITS.polygon ||
      !polygon.every(
        (point) =>
          isPlainObject(point) &&
          !unsupportedKeys(point, ['x', 'y']).length &&
          isFiniteNumber(point.x) &&
          isFiniteNumber(point.y),
      )
    )
      errors.push(
        `${where} needs a polygon of 3 to ${PROJECT_LEVEL_LIMITS.polygon} points in grid space.`,
      )
    if (errors.length > 20) break
  }
  return errors
}

// ── Levels × disciplines (the overview) ──────────────────────────────────────────────────────

/** A sheet at a level in a discipline: the register's sheet and its current revision's page. */
export interface LevelSheet {
  sheetId: string
  number: string
  documentId: string
  pageId: string
}

/** One row of the overview's levels × disciplines: highest first, as a section reads. */
export interface LevelDisciplineRow {
  level: ProjectLevel
  /** The sheets of each discipline at the level; a discipline of the set without any: a check. */
  cells: Partial<Record<SetDiscipline, LevelSheet[]>>
}

/**
 * The project's levels × disciplines: for each saved level, the register sheets of each discipline
 * whose views a level classification (kept against the register sheet) puts there, opening the
 * sheet's current revision. `disciplines` are those with a sheet at any level, in the list's order;
 * an empty cell of one of them is a check. Read from the saved project only (no drawing index).
 */
export function levelDisciplineGrid(project: {
  levels?: readonly ProjectLevel[]
  sheets?: readonly {
    id: string
    number: string
    discipline?: SetDiscipline
    revisions: readonly { documentId: string; pageId: string }[]
  }[]
  findings?: readonly {
    kind: string
    field?: string
    value?: unknown
    sheet?: { sheetId: string }
  }[]
}): { disciplines: SetDiscipline[]; rows: LevelDisciplineRow[] } {
  const levels = orderedLevels(project.levels ?? [])
  const sheets = new Map((project.sheets ?? []).map((sheet) => [sheet.id, sheet]))
  const cells = new Map<string, Partial<Record<SetDiscipline, LevelSheet[]>>>()
  const used = new Set<SetDiscipline>()
  for (const finding of project.findings ?? []) {
    if (finding.kind !== 'classification' || finding.field !== 'level' || !finding.sheet) continue
    const sheet = sheets.get(finding.sheet.sheetId)
    const level = levelOfName(levels, typeof finding.value === 'string' ? finding.value : null)
    const current = sheet?.revisions.at(-1)
    if (!sheet || !level || !current) continue
    const discipline = sheet.discipline ?? 'other'
    const row = cells.get(level.id) ?? {}
    const list = row[discipline] ?? []
    if (!list.some((each) => each.sheetId === sheet.id))
      list.push({
        sheetId: sheet.id,
        number: sheet.number,
        documentId: current.documentId,
        pageId: current.pageId,
      })
    row[discipline] = list
    cells.set(level.id, row)
    used.add(discipline)
  }
  const disciplines = SET_DISCIPLINES.filter((discipline) => used.has(discipline))
  for (const row of cells.values())
    for (const list of Object.values(row))
      list?.sort((a, b) => (a.number < b.number ? -1 : a.number > b.number ? 1 : 0))
  return {
    disciplines,
    rows: [...levels].reverse().map((level) => ({ level, cells: cells.get(level.id) ?? {} })),
  }
}
