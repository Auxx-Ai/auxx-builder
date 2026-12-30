/**
 * The system Levels field over the project's level list. The project owns the levels; takeoff reads
 * them where fields resolve, which is the field's choices (`PdfFieldChoice.level`), so they follow
 * the project-to-PDF path of every project field and the resolver stays synchronous and pure.
 *
 * - **Each choice is one level**, lowest first: its id, Floor or Reference, its height per discipline
 *   as `levelHeight` works it out, a typed height, its deduct. Proposed levels of the drawings join
 *   with `proposed`, so takeoff never waits for levels to be confirmed (PLV3).
 * - **A choice with no `level` is a level someone typed in a PDF's picker** (PLV3). Read back into a
 *   project, it joins the project's list, proposed.
 * - **`levelsFieldInStep`** runs on every project revision: a change of the levels rewrites the field
 *   in the same step, a rename rewrites its by-view lists (PLV18), and a rejected level leaves them
 *   (PLV8). What only the drawing index can answer (a restored level's views) is the PDF app's
 *   (`level-view-fill.ts`).
 *
 * Plain numbers, ids and names, so the design app's Levels page may reach this: no import of `src/pdf`.
 */
import { FIXED_INPUT_IDS, FIXED_INPUT_NAMES } from '../project-records/fixed-fields'
import {
  isFiniteNumber,
  isNonBlankText,
  isPlainObject,
  isSafeId,
  unsupportedKeys,
} from '../model/validation'
import {
  foldName,
  type HeightLevel,
  levelOfName,
  levelRank,
  levelUpTo,
  orderedLevels,
  type ProjectLevel,
  type RejectedLevel,
} from './project-levels'
import { isSetDiscipline, SET_DISCIPLINES, type SetDiscipline } from './set-disciplines'

/** One discipline's calculated height of a level, with the level it runs up to (PLV12, PLV19). */
export interface ChoiceLevelHeight {
  discipline: SetDiscipline
  /** The Up to level's elevation less this one's, in this discipline; not above: not positive. */
  heightMm: number
  /** The Up to level's name, for the row's source: "10 ft, to L3, structural". */
  upTo: string
}

/** What a choice of the Levels field knows of its level (`PdfFieldChoice.level`). */
export interface ChoiceLevel {
  /** The project level it is; absent: a level of the PDF's own list. */
  levelId?: string
  /** A level the drawings propose, not saved in the project. */
  proposed?: true
  /** A datum: no height, no deduct (PLV9). */
  role?: 'reference'
  /** Calculated, per discipline, in `SET_DISCIPLINES` order; absent: none known. */
  heights?: ChoiceLevelHeight[]
  /** Typed: stands for every discipline (PLV11). */
  typedHeightMm?: number
  /** Its Deduct above (PLV13). */
  deductMm?: number
}

/** A height a choice reads for a sheet, and where it came from (the row's source, PLV19). */
export type ChoiceHeightRead =
  | { heightMm: number; source: 'typed' }
  | { heightMm: number; source: 'calculated'; upTo: string; discipline: SetDiscipline }

/** A level as a choice reads it, from the live list (no rejected level in it). */
export function choiceLevelOf(
  levels: readonly (HeightLevel & Partial<Pick<ProjectLevel, 'deductAboveMm'>>)[],
  id: string,
  options: { saved?: boolean } = {},
): ChoiceLevel {
  const own = levels.find((level) => level.id === id)
  const base: ChoiceLevel = options.saved !== false ? { levelId: id } : { proposed: true }
  if (!own) return base
  if (own.role === 'reference') return { ...base, role: 'reference' }
  const upTo = levelUpTo(levels, id)
  const heights = upTo
    ? SET_DISCIPLINES.flatMap((discipline): ChoiceLevelHeight[] => {
        const of = (level: HeightLevel) =>
          level.elevations?.find((each) => each.discipline === discipline)?.elevationMm
        const [from, to] = [of(own), of(upTo)]
        return from === undefined || to === undefined
          ? []
          : [{ discipline, heightMm: to - from, upTo: upTo.name }]
      })
    : []
  return {
    ...base,
    ...(heights.length ? { heights } : {}),
    ...(own.heightMm !== undefined ? { typedHeightMm: own.heightMm } : {}),
    ...(own.deductAboveMm !== undefined ? { deductMm: own.deductAboveMm } : {}),
  }
}

/**
 * What a level's height reads for a sheet of `discipline` (PLV12, PLV19), as `levelHeight` works it
 * out: typed for every discipline; else this discipline's, else structural's, else another's both
 * levels share, never two disciplines. Null: a Reference, the top, nothing shared, or not above.
 */
export function choiceLevelHeight(
  level: ChoiceLevel | undefined,
  discipline?: SetDiscipline | null,
): ChoiceHeightRead | null {
  if (!level || level.role === 'reference') return null
  if (level.typedHeightMm !== undefined) return { heightMm: level.typedHeightMm, source: 'typed' }
  const order: readonly SetDiscipline[] = [
    ...(discipline ? [discipline] : []),
    'structural',
    ...SET_DISCIPLINES,
  ]
  for (const each of order) {
    const held = level.heights?.find((entry) => entry.discipline === each)
    if (!held) continue
    return held.heightMm > 0
      ? {
          heightMm: held.heightMm,
          source: 'calculated',
          upTo: held.upTo,
          discipline: held.discipline,
        }
      : null
  }
  return null
}

/** A level's deduct, null when it has none (a Reference never does). */
export const choiceLevelDeduct = (level: ChoiceLevel | undefined): number | null =>
  level && level.role !== 'reference' && level.deductMm !== undefined ? level.deductMm : null

const CHOICE_LEVEL_KEYS = [
  'levelId',
  'proposed',
  'role',
  'heights',
  'typedHeightMm',
  'deductMm',
] as const

/** The errors of a choice's `level` (project schema 54, PDF schema 86); empty when valid. */
export function choiceLevelErrors(value: unknown, at: string): string[] {
  if (!isPlainObject(value)) return [`${at} needs its level as an object.`]
  const errors: string[] = unsupportedKeys(value, CHOICE_LEVEL_KEYS).map(
    (key) => `${at} saves an unsupported level value "${key}".`,
  )
  if (value.levelId !== undefined && !isSafeId(value.levelId))
    errors.push(`${at} needs a valid level id or none.`)
  if (value.proposed !== undefined && value.proposed !== true)
    errors.push(`${at} saves a proposed level as true, or not at all.`)
  if (value.role !== undefined && value.role !== 'reference')
    errors.push(`${at} saves a level's type as reference, or not at all.`)
  for (const key of ['typedHeightMm', 'deductMm'] as const) {
    const held = value[key]
    if (held !== undefined && !(isFiniteNumber(held) && held >= 0))
      errors.push(`${at} needs a level's ${key} as a length or none.`)
  }
  if (value.heights !== undefined) {
    const list = value.heights
    if (
      !Array.isArray(list) ||
      !list.every(
        (entry) =>
          isPlainObject(entry) &&
          !unsupportedKeys(entry, ['discipline', 'heightMm', 'upTo']).length &&
          isSetDiscipline(entry.discipline) &&
          isFiniteNumber(entry.heightMm) &&
          isNonBlankText(entry.upTo),
      )
    )
      errors.push(`${at} needs a level's heights as a discipline, a length and a level.`)
  }
  return errors
}

// ── The field in step with the project ───────────────────────────────────────────────────────

interface FieldChoiceShape {
  id: string
  name: string
  level?: ChoiceLevel
  [key: string]: unknown
}

interface ViewShape {
  pageId: string
  name: string
  names?: string[]
  discipline?: SetDiscipline
  [key: string]: unknown
}

export interface LevelsFieldShape {
  id: string
  name: string
  kind: string
  order: number
  several?: string
  splitRows?: true
  choices?: FieldChoiceShape[]
  byView?: { tag: string; views: ViewShape[] }
  [key: string]: unknown
}

type ListLevel = HeightLevel & Partial<Pick<ProjectLevel, 'deductAboveMm' | 'status'>>

/** The field's shape where nothing holds it yet. */
const newLevelsField = (order: number): LevelsFieldShape => ({
  id: FIXED_INPUT_IDS.levels,
  name: FIXED_INPUT_NAMES.levels,
  kind: 'choice',
  order,
  several: 'copies',
  splitRows: true,
  choices: [],
})

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** A view's level names, whichever way it holds them. */
export const viewLevelNames = (view: Pick<ViewShape, 'name' | 'names'>): string[] =>
  view.names?.length ? view.names : view.name.trim() ? [view.name] : []

/** Where a level or choice of `name` goes among `list`, kept lowest first; by its number, else on top. */
export function placeOfLevelName(list: readonly { name: string }[], name: string): number {
  const rank = levelRank(name)
  if (!Number.isFinite(rank)) return list.length
  const at = list.findIndex((each) => levelRank(each.name) > rank)
  return at < 0 ? list.length : at
}

/**
 * `field` as `levels` make it (see the file comment): a choice per level, lowest first, each keeping
 * its swatch; the proposed ones not saved or rejected, in their place; by-view lists with renamed
 * levels renamed and rejected ones gone. A view with nothing left is no view. Returns the same object
 * when nothing changes.
 */
export function levelsFieldOfList(
  field: LevelsFieldShape | undefined,
  levels: readonly ListLevel[],
  rejected: readonly RejectedLevel[],
  order = 0,
): LevelsFieldShape {
  const base = field ?? newLevelsField(order)
  const before = base.choices ?? []
  const byId = new Map(before.map((choice) => [choice.id, choice]))
  const renames = new Map<string, string>()
  for (const choice of before) {
    const level = levelOfName(levels, choice.level?.levelId ?? choice.id)
    if (level && foldName(level.name) !== foldName(choice.name))
      renames.set(foldName(choice.name), level.name)
  }
  const saved: FieldChoiceShape[] = orderedLevels(levels).map((level) => {
    const held = byId.get(level.id)
    const { level: _old, ...rest } = held ?? { id: level.id, name: level.name }
    return { ...rest, name: level.name, level: choiceLevelOf(levels, level.id) }
  })
  const gone = (name: string) => !!levelOfName(rejected, name)
  const known = (name: string) => saved.some((choice) => foldName(choice.name) === foldName(name))
  const choices = [...saved]
  for (const choice of before) {
    if (levels.some((level) => level.id === choice.id)) continue
    if (gone(choice.name) || known(choice.name) || renames.has(foldName(choice.name))) continue
    // Another of a level's names (a typed alias) reads that level; a proposal keeps its own values.
    const named = levelOfName(levels, choice.name)
    const kept = named ? { ...choice, level: choiceLevelOf(levels, named.id) } : choice
    choices.splice(placeOfLevelName(choices, choice.name), 0, kept)
  }
  const views = base.byView?.views.flatMap((view) => {
    const names = [
      ...new Map(
        viewLevelNames(view)
          .map((name) => renames.get(foldName(name)) ?? name)
          .filter((name) => !gone(name))
          .map((name) => [foldName(name), name] as const),
      ).values(),
    ]
    if (!names.length) return []
    const { names: _names, ...rest } = view
    return [{ ...rest, name: names[0]!, ...(names.length > 1 ? { names } : {}) }]
  })
  const next: LevelsFieldShape = {
    ...base,
    choices,
    ...(base.byView && views ? { byView: { ...base.byView, views } } : {}),
  }
  return sameJson(next, base) ? base : next
}

/**
 * Keeps `draft`'s Levels field and its level list in step, in the same revision
 * (`reviseProjectDocument`): levels typed in a PDF's picker join the list (PLV3), and a change of the
 * list or a level's values rewrites the field (PLV18). Nothing to do when neither changed, so a
 * project with no levels holds no field.
 */
export function levelsFieldInStep(
  before: { levels?: readonly ListLevel[]; rejectedLevels?: readonly RejectedLevel[] },
  draft: { levels?: ProjectLevel[]; rejectedLevels?: RejectedLevel[]; takeoff?: unknown },
): void {
  const takeoff = (draft.takeoff ?? {}) as { fields?: LevelsFieldShape[] }
  const fields = takeoff.fields ?? []
  const at = fields.findIndex((field) => field.id === FIXED_INPUT_IDS.levels)
  const held = at >= 0 ? fields[at] : undefined
  const rejected = draft.rejectedLevels ?? []
  let levels: readonly ListLevel[] = draft.levels ?? []
  // Typed in a picker: no `level`, and no level or rejected level of the name.
  for (const choice of held?.choices ?? []) {
    if (choice.level || levelOfName(levels, choice.name) || levelOfName(rejected, choice.name))
      continue
    const list = [...orderedLevels(levels)]
    list.splice(placeOfLevelName(list, choice.name), 0, {
      id: choice.id,
      name: choice.name.trim(),
      order: 0,
      status: 'proposed',
    })
    levels = list.map((level, order) => ({ ...level, order }))
    draft.levels = levels as ProjectLevel[]
  }
  const changed =
    !sameJson(before.levels ?? [], levels) || !sameJson(before.rejectedLevels ?? [], rejected)
  // Read back from a PDF, a field may hold stale values of its levels: the project's stand.
  const untyped = levels === (draft.levels ?? []) && !changed
  if (untyped && !held) return
  if (!held && !levels.length) return
  const order = fields.reduce((top, field) => Math.max(top, field.order + 1), 0)
  const next = levelsFieldOfList(held, levels, rejected, order)
  if (next === held) return
  const list = [...fields]
  if (at >= 0) list[at] = next
  else list.push(next)
  draft.takeoff = { ...takeoff, fields: list }
}
