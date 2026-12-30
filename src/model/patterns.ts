/**
 * Line pattern and fill pattern records (line-styles.md "Saved contracts" for the line pattern
 * shape; patterns.md PT5 from `PATTERN_REFS_SCHEMA`).
 *
 * Every saved pattern use names a record by id (`model/pattern-refs.ts`): a design record of
 * `records.linePatterns` / `records.fillPatterns` (an import's Revit patterns, a user's new or
 * duplicated ones, the upgrade's records of non-default built-in uses) or a system record
 * generated in code (`model/system-patterns.ts`), never saved in a design.
 *
 * CONTRACT written by the coordinator; package `RAT-5a` implemented the bodies, `PT-1` the refs.
 *
 * Saved rules (`PATTERNS_SCHEMA`): strict keys, ids `<prefix>-…` (safe ids, never a system id),
 * names non-blank, trimmed, at most `PATTERN_LIMITS.maxNameLength` and unique per library (case
 * aside). A line pattern's segments: a nonempty bounded list of pairs, a mark (a dash of finite
 * positive length or a dot) then a gap of finite positive length, so marks and gaps alternate when
 * it repeats (only the system Solid has none). A fill pattern: `solid` with no families, or one to
 * `maxFamilies` families, each with a finite angle and origin, a nonzero offset, a finite shift and
 * an even list of dash (≥ 0, 0 a dot) and gap (> 0) lengths. `origin` (`PATTERN_REFS_SCHEMA`, PT14):
 * the library entry a record was copied from. Every saved ref names a system record or an existing
 * record of its library.
 */
import { isRevitElementId } from './revit-source'
import { ownEntry } from './own-entry'
import type { RegionPatternParams } from './fill-patterns'
import { isSystemPatternId } from './pattern-ids'
import { forEachSavedStyleReference, type StyleReferenceMemo } from './saved-style-references'
import {
  isFiniteNumber,
  isNonBlankText,
  isPlainObject,
  isSafeId,
  keysOf,
  unsupportedKeys,
} from './validation'

/** Record ids of line patterns start with this and a hyphen (`addLinePatternRecord`). */
export const LINE_PATTERN_ID_PREFIX = 'line-pattern'
/** Record ids of fill patterns start with this and a hyphen. */
export const FILL_PATTERN_ID_PREFIX = 'fill-pattern'

export type LinePatternRecordId = `${typeof LINE_PATTERN_ID_PREFIX}-${string}`
export type FillPatternRecordId = `${typeof FILL_PATTERN_ID_PREFIX}-${string}`

/** One step of a line pattern; lengths are paper mm, the same at every view scale (as Revit). */
export type LinePatternSegment =
  | { kind: 'dash'; lengthMm: number }
  | { kind: 'gap'; lengthMm: number }
  /** A round mark of zero length, drawn at the pen width. */
  | { kind: 'dot' }

/**
 * Where a design pattern record was copied from (PT14, `PATTERN_REFS_SCHEMA`): a pattern library
 * entry at a revision, the shape materials use (`MaterialOrigin`).
 */
export interface PatternOrigin {
  libraryId: string
  revision: string
}
export const PATTERN_ORIGIN_KEYS = keysOf<PatternOrigin>()(['libraryId', 'revision'])

/**
 * A line pattern record. `segments` repeat; marks (dash, dot) and gaps alternate, starting with a
 * mark, with at least one gap. Only the system Solid (`SOLID_LINE_PATTERN_ID`) has none.
 */
export interface LinePatternDefinition {
  id: LinePatternRecordId
  name: string
  segments: LinePatternSegment[]
  /** The Revit element id an import of the design's `revitSource` created it from. */
  revitElementId?: number
  /** PT14: the library entry this design record was copied from. */
  origin?: PatternOrigin
}

/**
 * One line family of a fill pattern, the AutoCAD `.pat` / Revit `FillGrid` layout: parallel lines at
 * `angleRad` (counterclockwise from +X) through `origin`, `offsetMm` apart along their normal, each
 * next line shifted `shiftMm` along the line; `dashesMm` alternates dash and gap lengths starting
 * with a dash (a 0 dash is a dot); empty draws continuous lines.
 */
export interface FillPatternFamily {
  angleRad: number
  originMm: { x: number; y: number }
  offsetMm: number
  shiftMm: number
  dashesMm: number[]
}

/**
 * A fill pattern record. `target` `drafting`: lengths are paper mm (the same at every view scale);
 * `model`: model mm (fixed to the model, scaling with the view). `solid` fills the whole area and
 * has no families.
 */
export interface FillPatternDefinition {
  id: FillPatternRecordId
  name: string
  target: 'drafting' | 'model'
  families: FillPatternFamily[]
  solid?: true
  /** The Revit element id an import of the design's `revitSource` created it from. */
  revitElementId?: number
  /** PT14: the library entry this design record was copied from. */
  origin?: PatternOrigin
}

/** The limits of saved pattern records (policy: presentation and import bounds, never geometry). */
export const PATTERN_LIMITS = Object.freeze({
  maxNameLength: 120,
  /** Segments of one line pattern (Revit saves 2 to 8). */
  maxLineSegments: 32,
  /** A line pattern dash or gap, paper mm. */
  maxLineLengthMm: 500,
  /** Line families of one fill pattern. */
  maxFamilies: 64,
  /** Dash and gap entries of one fill family. */
  maxDashes: 32,
  /** Any length or origin coordinate of a drafting fill pattern, paper mm. */
  maxDraftingLengthMm: 1000,
  /** Any length or origin coordinate of a model fill pattern, model mm. */
  maxModelLengthMm: 100_000,
})

export const LINE_PATTERN_KEYS = keysOf<LinePatternDefinition>()([
  'id',
  'name',
  'segments',
  'revitElementId',
  'origin',
])
export const FILL_PATTERN_KEYS = keysOf<FillPatternDefinition>()([
  'id',
  'name',
  'target',
  'families',
  'solid',
  'revitElementId',
  'origin',
])
export const FILL_PATTERN_FAMILY_KEYS = keysOf<FillPatternFamily>()([
  'angleRad',
  'originMm',
  'offsetMm',
  'shiftMm',
  'dashesMm',
])
const SEGMENT_KEYS: Readonly<Record<LinePatternSegment['kind'], readonly string[]>> = {
  dash: ['kind', 'lengthMm'],
  gap: ['kind', 'lengthMm'],
  dot: ['kind'],
}
const FILL_PATTERN_TARGETS = ['drafting', 'model'] as const

const hasPrefix = (id: unknown, prefix: string): id is string =>
  isSafeId(id) && id.startsWith(`${prefix}-`) && id.length > prefix.length + 1

const nameErrors = (name: unknown, label: string): string[] =>
  !isNonBlankText(name) || name.trim() !== name
    ? [`invalid ${label} name`]
    : name.length > PATTERN_LIMITS.maxNameLength
      ? [`${label} name is too long`]
      : []

const positiveUpTo = (value: unknown, max: number): boolean =>
  isFiniteNumber(value) && value > 0 && value <= max

/** Problems of a saved `origin` (a plain object of a non-blank library id and revision). */
const originErrors = (value: unknown, label: string): string[] =>
  value === undefined
    ? []
    : !isPlainObject(value) ||
        unsupportedKeys(value, PATTERN_ORIGIN_KEYS).length ||
        !isNonBlankText(value.libraryId) ||
        !isNonBlankText(value.revision)
      ? [`invalid ${label} origin`]
      : []

/**
 * Every problem of one saved line pattern record (`LinePatternDefinition`); `options.system` checks
 * a system record instead (`model/system-patterns.ts`: Solid may have no segments).
 */
export function linePatternErrors(value: unknown, options: { system?: boolean } = {}): string[] {
  if (!isPlainObject(value)) return ['invalid line pattern']
  const errors: string[] = []
  for (const key of unsupportedKeys(value, LINE_PATTERN_KEYS))
    errors.push(`Unsupported line pattern field ${key}`)
  if (!hasPrefix(value.id, LINE_PATTERN_ID_PREFIX)) errors.push('invalid line pattern id')
  errors.push(...nameErrors(value.name, 'line pattern'))
  if (value.revitElementId !== undefined && !isRevitElementId(value.revitElementId))
    errors.push('invalid line pattern Revit element id')
  errors.push(...originErrors(value.origin, 'line pattern'))
  if (!options.system && typeof value.id === 'string' && isSystemPatternId(value.id))
    errors.push('a design line pattern cannot take a system id')
  const segments = value.segments
  if (options.system && Array.isArray(segments) && !segments.length) return errors
  if (!Array.isArray(segments) || !segments.length)
    return [...errors, 'line pattern needs segments']
  if (segments.length > PATTERN_LIMITS.maxLineSegments)
    errors.push('line pattern has too many segments')
  // Pairs of a mark and a gap: alternating, starting with a mark, at least one gap.
  if (segments.length % 2 !== 0) errors.push('line pattern must end with a gap')
  segments.forEach((segment, index) => {
    const at = `line pattern segment ${index}`
    if (!isPlainObject(segment) || !Object.hasOwn(SEGMENT_KEYS, segment.kind as string)) {
      errors.push(`invalid ${at}`)
      return
    }
    const kind = segment.kind as LinePatternSegment['kind']
    for (const key of unsupportedKeys(segment, SEGMENT_KEYS[kind]))
      errors.push(`Unsupported ${at} field ${key}`)
    const mark = index % 2 === 0
    if (mark !== (kind !== 'gap'))
      errors.push(`${at}: marks and gaps alternate, starting with a mark`)
    if (kind !== 'dot' && !positiveUpTo(segment.lengthMm, PATTERN_LIMITS.maxLineLengthMm))
      errors.push(`invalid ${at} length`)
  })
  return errors
}

/**
 * Every problem of one saved fill pattern record (`FillPatternDefinition`); `options.system`
 * checks a system record (which takes a system id).
 */
export function fillPatternErrors(value: unknown, options: { system?: boolean } = {}): string[] {
  if (!isPlainObject(value)) return ['invalid fill pattern']
  const errors: string[] = []
  for (const key of unsupportedKeys(value, FILL_PATTERN_KEYS))
    errors.push(`Unsupported fill pattern field ${key}`)
  if (!hasPrefix(value.id, FILL_PATTERN_ID_PREFIX)) errors.push('invalid fill pattern id')
  errors.push(...nameErrors(value.name, 'fill pattern'))
  if (value.revitElementId !== undefined && !isRevitElementId(value.revitElementId))
    errors.push('invalid fill pattern Revit element id')
  errors.push(...originErrors(value.origin, 'fill pattern'))
  if (!options.system && typeof value.id === 'string' && isSystemPatternId(value.id))
    errors.push('a design fill pattern cannot take a system id')
  if (!(FILL_PATTERN_TARGETS as readonly unknown[]).includes(value.target))
    errors.push('invalid fill pattern target')
  if (value.solid !== undefined && value.solid !== true) errors.push('invalid fill pattern solid')
  const families = value.families
  if (!Array.isArray(families)) return [...errors, 'invalid fill pattern families']
  if (value.solid === true && families.length) errors.push('a solid fill pattern has no families')
  if (value.solid !== true && !families.length) errors.push('fill pattern needs a line family')
  if (families.length > PATTERN_LIMITS.maxFamilies)
    errors.push('fill pattern has too many families')
  const max =
    value.target === 'model' ? PATTERN_LIMITS.maxModelLengthMm : PATTERN_LIMITS.maxDraftingLengthMm
  const bounded = (v: unknown) => isFiniteNumber(v) && Math.abs(v) <= max
  families.forEach((family, index) => {
    const at = `fill pattern family ${index}`
    if (!isPlainObject(family)) {
      errors.push(`invalid ${at}`)
      return
    }
    for (const key of unsupportedKeys(family, FILL_PATTERN_FAMILY_KEYS))
      errors.push(`Unsupported ${at} field ${key}`)
    if (!isFiniteNumber(family.angleRad)) errors.push(`invalid ${at} angle`)
    const origin = family.originMm
    if (
      !isPlainObject(origin) ||
      unsupportedKeys(origin, ['x', 'y']).length ||
      !bounded(origin.x) ||
      !bounded(origin.y)
    )
      errors.push(`invalid ${at} origin`)
    if (!bounded(family.offsetMm) || family.offsetMm === 0) errors.push(`invalid ${at} offset`)
    if (!bounded(family.shiftMm)) errors.push(`invalid ${at} shift`)
    const dashes = family.dashesMm
    if (
      !Array.isArray(dashes) ||
      dashes.length % 2 !== 0 ||
      dashes.length > PATTERN_LIMITS.maxDashes ||
      dashes.some((d, i) => !bounded(d) || (i % 2 === 0 ? d < 0 : d <= 0))
    )
      errors.push(`invalid ${at} dashes`)
  })
  return errors
}

/** One error per record of `library` whose name an earlier one has (trimmed, case aside). */
export function patternNameErrors(
  library: Readonly<Record<string, unknown>> | undefined,
  collection: 'linePatterns' | 'fillPatterns',
): string[] {
  const errors: string[] = []
  const names = new Set<string>()
  for (const [id, record] of Object.entries(library ?? {})) {
    if (!isPlainObject(record) || typeof record.name !== 'string') continue
    const name = record.name.trim().toLowerCase()
    if (names.has(name)) errors.push(`${collection}/${id}: duplicate pattern name`)
    names.add(name)
  }
  return errors
}

/** `name` when no record of `library` has it (case aside), else `name 2`, `name 3`, … */
export function freePatternName(
  library: Readonly<Record<string, { name: string }>> | undefined,
  name: string,
): string {
  const taken = new Set(Object.values(library ?? {}).map((r) => r.name.trim().toLowerCase()))
  const base = name.trim()
  if (!taken.has(base.toLowerCase())) return base
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`
}

/** What the pattern functions read of a design: its two pattern libraries. */
export interface PatternRecordsHolder {
  records: {
    linePatterns?: Record<string, LinePatternDefinition>
    fillPatterns?: Record<string, FillPatternDefinition>
  }
}

/** The design's pattern records, looked up by id (built once per records object). */
export interface PatternLibrary {
  line(id: string | undefined): LinePatternDefinition | undefined
  fill(id: string | undefined): FillPatternDefinition | undefined
}

const libraries = new WeakMap<object, PatternLibrary>()

/**
 * The library of `d`'s records, cached per `d.records`. Lookups read the collections live (own keys
 * only), so a draft that adds a record finds it; a design read before `PATTERNS_SCHEMA` has none.
 */
export function patternLibrary(d: PatternRecordsHolder): PatternLibrary {
  const records = d.records
  let library = libraries.get(records)
  if (!library) {
    library = {
      line: (id) => (id === undefined ? undefined : ownEntry(records.linePatterns, id)),
      fill: (id) => (id === undefined ? undefined : ownEntry(records.fillPatterns, id)),
    }
    libraries.set(records, library)
  }
  return library
}

/**
 * The dash array a renderer draws for `definition` at pen width `penMm` (paper mm, alternating on
 * and off lengths, a dot as a short on length of about the pen width and its gap shortened to
 * match, never below half its length), or null for a pattern that draws solid.
 */
export function linePatternDashMm(
  definition: LinePatternDefinition,
  penMm: number,
): number[] | null {
  const dash: number[] = []
  const segments = definition.segments
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i]
    const on = dash.length % 2 === 0
    if (segment.kind === 'gap') {
      if (on) dash.push(0)
      dash.push(segment.lengthMm)
      continue
    }
    if (!on) dash.push(0)
    if (segment.kind === 'dash') {
      dash.push(segment.lengthMm)
      continue
    }
    const next = segments[(i + 1) % segments.length]
    const gap = next?.kind === 'gap' ? next.lengthMm : 0
    const dot = Math.min(Math.max(penMm, 0), gap / 2)
    dash.push(dot > 0 ? dot : Math.max(penMm, 0))
    if (next?.kind === 'gap') {
      dash.push(gap - dot)
      i++
    }
  }
  if (dash.length % 2 !== 0) dash.push(0)
  const off = dash.filter((_, i) => i % 2 === 1).reduce((sum, v) => sum + v, 0)
  return off > 0 ? dash : null
}

/**
 * The drawing description of a fill pattern record (a `families` or `solid`
 * `RegionPatternParams`), lengths in paper mm: a model pattern's lengths are divided by
 * `viewScale` (model mm per paper mm, e.g. 96 at 1/8″ = 1′-0″); a drafting pattern's are kept.
 * `angleDeg` turns the whole pattern (the layer's angle) about the coordinate origin, as for
 * built-in patterns.
 */
export function fillPatternRecordParams(
  definition: FillPatternDefinition,
  options: { viewScale: number; angleDeg?: number },
): RegionPatternParams {
  if (definition.solid) return { kind: 'solid' }
  if (!definition.families.length) return { kind: 'none' }
  const f = definition.target === 'model' ? 1 / options.viewScale : 1
  const turn = ((options.angleDeg ?? 0) * Math.PI) / 180
  const c = Math.cos(turn),
    s = Math.sin(turn)
  return {
    kind: 'families',
    families: definition.families.map((family) => ({
      angleRad: family.angleRad + turn,
      originMm: {
        x: f * (c * family.originMm.x - s * family.originMm.y),
        y: f * (s * family.originMm.x + c * family.originMm.y),
      },
      offsetMm: f * family.offsetMm,
      shiftMm: f * family.shiftMm,
      dashesMm: family.dashesMm.map((d) => f * d),
    })),
  }
}

/** The first `<prefix>-<n>` (n = 1, 2, …) no record of `d` uses. */
function freePatternId(d: PatternRecordsHolder, prefix: string): string {
  const used = (id: string) => Object.values(d.records).some((c) => c && Object.hasOwn(c, id))
  for (let n = 1; ; n++) if (!used(`${prefix}-${n}`)) return `${prefix}-${n}`
}

/**
 * Adds a line pattern record to `d` (a fresh id) and returns its id. Callers inside a command
 * transaction or the import pass the draft document; the name is theirs to keep unique
 * (`freePatternName`).
 */
export function addLinePatternRecord(
  d: PatternRecordsHolder,
  definition: Omit<LinePatternDefinition, 'id'>,
): LinePatternRecordId {
  const id = freePatternId(d, LINE_PATTERN_ID_PREFIX) as LinePatternRecordId
  const record: LinePatternDefinition = { id, name: definition.name, segments: definition.segments }
  if (definition.origin) record.origin = { ...definition.origin }
  d.records.linePatterns ??= {}
  d.records.linePatterns[id] = record
  return id
}

/** Adds a fill pattern record to `d` and returns its id. */
export function addFillPatternRecord(
  d: PatternRecordsHolder,
  definition: Omit<FillPatternDefinition, 'id'>,
): FillPatternRecordId {
  const id = freePatternId(d, FILL_PATTERN_ID_PREFIX) as FillPatternRecordId
  const record: FillPatternDefinition = {
    id,
    name: definition.name,
    target: definition.target,
    families: definition.families,
  }
  if (definition.solid) record.solid = true
  if (definition.origin) record.origin = { ...definition.origin }
  d.records.fillPatterns ??= {}
  d.records.fillPatterns[id] = record
  return id
}

/** A saved pattern ref found by `forEachPatternReference`. */
export interface PatternReferenceSite {
  /** Which library it must name. */
  library: 'linePatterns' | 'fillPatterns'
  /** The record (or `design` for a document field) that holds it. */
  ownerId: string
  /** The field path below the owner, `/`-separated, ending in the ref's key. */
  path: string
  value: unknown
}

const PATTERN_COLLECTIONS: ReadonlySet<string> = new Set(['linePatterns', 'fillPatterns'])
/**
 * A `patternId` directly under one of these keys is a fill pattern ref; any other a line one. A
 * wall type's `coarseFill` (design step `parameter-system`) holds a fill ref too.
 */
export const FILL_REF_PARENT_KEYS: ReadonlySet<string> = new Set([
  'foreground',
  'background',
  'fill',
  'coarseFill',
])
/** Keys whose string value is a fill pattern ref (material and graphic override patterns). */
export const FILL_REF_KEYS: ReadonlySet<string> = new Set(['cutPattern', 'surfacePattern'])
/** Keys whose string value is a line pattern ref (MEP system and segment types). */
export const LINE_REF_KEYS: ReadonlySet<string> = new Set(['linePattern'])

/**
 * Calls `visit` for every saved pattern ref of `document` (a design or unknown JSON), on every
 * record of every collection (detail lines and regions and their segment styles, filled region
 * types, materials, subcategories, families, views and templates with their overrides, datum,
 * section and MEP types …) and the document's own fields (phase looks …):
 * - a `patternId` under a `foreground`, `background` or `fill` key is a fill layer's (region
 *   layers, family region parts); any other `patternId` a line style's or a type line's;
 * - a string `cutPattern` or `surfacePattern` is a fill ref (materials, graphic overrides);
 * - a string `linePattern` is a line ref (MEP types).
 * The pattern libraries themselves are skipped. Family `fill-pattern` parameter values are not
 * visited (`fitsKind` checks their shape).
 */
export function forEachPatternReference(
  document: unknown,
  visit: (site: PatternReferenceSite) => void,
  memo?: StyleReferenceMemo,
): void {
  forEachSavedStyleReference(
    document,
    PATTERN_COLLECTIONS,
    (ownerId, { key, parentKey, path, value }) => {
      if (key === 'lineStyleId') return
      const fill =
        key === 'patternId' ? FILL_REF_PARENT_KEYS.has(parentKey) : FILL_REF_KEYS.has(key)
      visit({ library: fill ? 'fillPatterns' : 'linePatterns', ownerId, path, value })
    },
    memo,
  )
}

/**
 * Where a pattern record is referenced (`LineStyle.patternId` and `FillPatternLayer.patternId` on
 * every record, type and view override that holds them, and the document's own fields as owner
 * `design`), as record or type ids with a field path; for usage counts and delete-with-replace.
 */
export function patternReferences(
  d: PatternRecordsHolder,
  patternId: string,
): { ownerId: string; path: string }[] {
  const found: { ownerId: string; path: string }[] = []
  forEachPatternReference(d, (site) => {
    if (site.value === patternId) found.push({ ownerId: site.ownerId, path: site.path })
  })
  return found
}

/**
 * How many places use each pattern record (`patternReferences` for every id at once): one walk of
 * the document, for a list of many patterns.
 */
export function patternUseCounts(d: PatternRecordsHolder): Map<string, number> {
  const counts = new Map<string, number>()
  forEachPatternReference(d, ({ value }) => {
    if (typeof value === 'string' && value !== 'none')
      counts.set(value, (counts.get(value) ?? 0) + 1)
  })
  return counts
}

/**
 * Every problem of the saved pattern refs of `document`: each names a system record (`isSystem`,
 * from `pattern-refs.ts` `isKnownSystemPattern`) or an existing record of its library (`'none'` is
 * a fill ref's "no pattern").
 */
export function patternReferenceErrors(
  document: Record<string, unknown>,
  isSystem: (library: 'linePatterns' | 'fillPatterns', id: string) => boolean,
  memo?: StyleReferenceMemo,
): string[] {
  const errors: string[] = []
  const records = isPlainObject(document.records) ? document.records : {}
  forEachPatternReference(
    document,
    ({ library, ownerId, path, value }) => {
      const at = ownerId === 'design' ? path : `${ownerId}/${path}`
      const kind = library === 'linePatterns' ? 'line' : 'fill'
      if (library === 'fillPatterns' && value === 'none') return
      if (!isSafeId(value) || !value.startsWith(`${kind}-pattern-`)) {
        errors.push(`${at}: invalid ${kind} pattern reference`)
        return
      }
      if (isSystemPatternId(value)) {
        if (!isSystem(library, value)) errors.push(`${at}: names a missing ${kind} pattern`)
        return
      }
      const collection = records[library]
      if (!isPlainObject(collection) || !Object.hasOwn(collection, value))
        errors.push(`${at}: names a missing ${kind} pattern`)
    },
    memo,
  )
  return errors
}
