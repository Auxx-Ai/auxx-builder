/**
 * The cross-design pattern library (package `PT-7a`): what a library entry holds, its revision,
 * copying an entry into a design (a starter type the design keeps without the library) and finding
 * the design copies whose library entry changed since, for the type update notice. Pure: no storage
 * (that is `src/persistence/pattern-library-store.ts`), no document mutation (callers insert the
 * returned record inside their command transaction).
 *
 * A design copy remembers its source by `origin: { libraryId, revision }`, the shape materials use
 * (`MaterialOrigin`), saved as `origin?: PatternOrigin` on `LinePatternDefinition` and
 * `FillPatternDefinition` (`model/patterns.ts`). An update is never applied silently: the
 * notice lists `libraryUpdates`, and `applyLibraryUpdate` is for the user's explicit update.
 */
import { canonicalJson } from './canonical-json'
import {
  FILL_PATTERN_ID_PREFIX,
  LINE_PATTERN_ID_PREFIX,
  fillPatternErrors,
  freePatternName,
  linePatternErrors,
  type FillPatternDefinition,
  type LinePatternDefinition,
  type PatternOrigin,
} from './patterns'
import { isNonBlankText, isPlainObject, isSafeId } from './validation'

export type { PatternOrigin }

/** A fill pattern's geometry and name, without design ids. */
export type LibraryFillGeometry = Omit<FillPatternDefinition, 'id' | 'revitElementId'>
/** A line pattern's geometry and name, without design ids. */
export type LibraryLineGeometry = Omit<LinePatternDefinition, 'id' | 'revitElementId'>

/** One library entry: a fill or a line pattern, in a group, at a revision. */
export type LibraryPattern =
  | LibraryPatternBase<'fill', LibraryFillGeometry>
  | LibraryPatternBase<'line', LibraryLineGeometry>

interface LibraryPatternBase<K extends 'fill' | 'line', D> {
  /** The library id (`LIBRARY_PATTERN_ID_PREFIX-…`), stable across edits of the entry. */
  id: string
  kind: K
  /** The group it is listed under (free text, trimmed; '' for none). */
  group: string
  definition: D
  /** `patternRevision(definition)`. */
  revision: string
  /** Epoch ms of the last save. */
  updatedAt: number
}

/** Library pattern ids start with this and a hyphen. */
export const LIBRARY_PATTERN_ID_PREFIX = 'library-pattern'

/** The design collection a library pattern of `kind` is copied into. */
export const patternCollectionOf = (kind: LibraryPattern['kind']) =>
  kind === 'fill' ? ('fillPatterns' as const) : ('linePatterns' as const)

type AnyPatternDefinition =
  | LibraryFillGeometry
  | LibraryLineGeometry
  | FillPatternDefinition
  | LinePatternDefinition

const isLineDefinition = (
  definition: AnyPatternDefinition,
): definition is LibraryLineGeometry | LinePatternDefinition => 'segments' in definition

/** The name and geometry of `definition`, without ids, Revit source or origin. */
function geometryOf(definition: AnyPatternDefinition): LibraryFillGeometry | LibraryLineGeometry {
  if (isLineDefinition(definition))
    return { name: definition.name, segments: structuredClone(definition.segments) }
  const geometry: LibraryFillGeometry = {
    name: definition.name,
    target: definition.target,
    families: structuredClone(definition.families),
  }
  if (definition.solid) geometry.solid = true
  return geometry
}

/** cyrb53: a 53-bit string hash as 14 hex digits (as `families/family-key.ts` `hashText`). */
function hashText(text: string): string {
  let h1 = 0xdeadbeef,
    h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0')
}

/**
 * A stable content hash of a pattern's name and geometry (kind, segments or target, families and
 * solid): equal for equal content whatever the key order, object identity, design id, Revit
 * element id or origin; different when the name or any length or angle changes.
 */
export function patternRevision(definition: AnyPatternDefinition): string {
  const kind = isLineDefinition(definition) ? 'line' : 'fill'
  return `r${hashText(canonicalJson({ kind, ...geometryOf(definition) }))}`
}

/** The origin of a design pattern record, read structurally (undefined when it has none). */
export function patternOriginOf(record: unknown): PatternOrigin | undefined {
  if (!isPlainObject(record) || !isPlainObject(record.origin)) return undefined
  const { libraryId, revision } = record.origin
  return isNonBlankText(libraryId) && isNonBlankText(revision) ? { libraryId, revision } : undefined
}

/** The design records a library copy reads: any collections of records keyed by id. */
export type PatternDesignRecords = Readonly<
  Record<string, Readonly<Record<string, unknown>> | undefined>
>

/** The first `<prefix>-<n>` (n = 1, 2, …) no record of any collection of `records` uses. */
function freeRecordId(records: PatternDesignRecords, prefix: string): string {
  const collections = Object.values(records)
  const used = (id: string) => collections.some((c) => c && Object.hasOwn(c, id))
  for (let n = 1; ; n++) if (!used(`${prefix}-${n}`)) return `${prefix}-${n}`
}

/** A design record copied from the library, with the origin the schema package is to add. */
export type LibraryFillCopy = FillPatternDefinition & { origin: PatternOrigin }
export type LibraryLineCopy = LinePatternDefinition & { origin: PatternOrigin }

/** What to insert into a design: the collection and the record. */
export type LibraryPatternInsert =
  | { collection: 'fillPatterns'; record: LibraryFillCopy }
  | { collection: 'linePatterns'; record: LibraryLineCopy }

/**
 * The id of the design's copy of `pattern` at its current revision, if it has one (a second add
 * reuses it, as `copyLibraryMaterial` does).
 */
export function existingLibraryCopy(
  records: PatternDesignRecords,
  pattern: LibraryPattern,
): string | undefined {
  for (const [id, record] of Object.entries(records[patternCollectionOf(pattern.kind)] ?? {})) {
    const origin = patternOriginOf(record)
    if (origin?.libraryId === pattern.id && origin.revision === pattern.revision) return id
  }
  return undefined
}

/**
 * The design record that copies `pattern` into a design with `records`: a fresh id with the
 * collection's prefix (unused by any collection), the library name made unique among the
 * collection's names (" 2", " 3", …, `freePatternName`) and `origin: { libraryId, revision }`.
 * The caller inserts it (or reuses `existingLibraryCopy`).
 */
export function addLibraryPatternToDesign(
  records: PatternDesignRecords,
  pattern: LibraryPattern,
): LibraryPatternInsert {
  const collection = patternCollectionOf(pattern.kind)
  const names = records[collection] as Readonly<Record<string, { name: string }>> | undefined
  const name = freePatternName(names, pattern.definition.name)
  const origin = { libraryId: pattern.id, revision: pattern.revision }
  if (pattern.kind === 'line') {
    const id = freeRecordId(records, LINE_PATTERN_ID_PREFIX) as LinePatternDefinition['id']
    const geometry = geometryOf(pattern.definition) as LibraryLineGeometry
    return { collection: 'linePatterns', record: { id, ...geometry, name, origin } }
  }
  const id = freeRecordId(records, FILL_PATTERN_ID_PREFIX) as FillPatternDefinition['id']
  const geometry = geometryOf(pattern.definition) as LibraryFillGeometry
  return { collection: 'fillPatterns', record: { id, ...geometry, name, origin } }
}

/** A design copy whose library entry has a newer revision (for the type update notice). */
export interface LibraryPatternUpdate {
  collection: 'fillPatterns' | 'linePatterns'
  recordId: string
  libraryId: string
  /** The revision the design copy was made from. */
  fromRevision: string
  pattern: LibraryPattern
}

/**
 * The design pattern records copied from an entry of `library` whose revision has changed since,
 * in collection then record order. Copies of entries the library no longer has, or of the other
 * kind, are not listed (a design copy keeps working without the library).
 */
export function libraryUpdates(
  records: PatternDesignRecords,
  library: Iterable<LibraryPattern>,
): LibraryPatternUpdate[] {
  const byId = new Map<string, LibraryPattern>()
  for (const pattern of library) byId.set(pattern.id, pattern)
  const updates: LibraryPatternUpdate[] = []
  for (const collection of ['fillPatterns', 'linePatterns'] as const) {
    for (const [recordId, record] of Object.entries(records[collection] ?? {})) {
      const origin = patternOriginOf(record)
      const pattern = origin && byId.get(origin.libraryId)
      if (!pattern || patternCollectionOf(pattern.kind) !== collection) continue
      if (pattern.revision === origin.revision) continue
      updates.push({
        collection,
        recordId,
        libraryId: pattern.id,
        fromRevision: origin.revision,
        pattern,
      })
    }
  }
  return updates
}

/**
 * The design record `record` updated to `pattern` (the user's explicit update): the library's
 * geometry and revision, the record's own id and name kept (so references and the name stay).
 */
export function applyLibraryUpdate<R extends FillPatternDefinition | LinePatternDefinition>(
  record: R,
  pattern: LibraryPattern,
): R & { origin: PatternOrigin } {
  const { name: _name, ...geometry } = geometryOf(pattern.definition)
  const {
    solid: _solid,
    families: _families,
    segments: _segments,
    target: _target,
    ...kept
  } = record as R & Partial<FillPatternDefinition & LinePatternDefinition>
  return {
    ...kept,
    ...geometry,
    origin: { libraryId: pattern.id, revision: pattern.revision },
  } as unknown as R & { origin: PatternOrigin }
}

/** A new library pattern id (random). */
export const newLibraryPatternId = (): string =>
  `${LIBRARY_PATTERN_ID_PREFIX}-${globalThis.crypto.randomUUID()}`

/**
 * The library entry that saves design record `record` under `group`. A record copied from the
 * library saves back over its source entry (its `origin.libraryId`) unless `id` is given; any
 * other gets a new id. `now` is the save time (epoch ms).
 */
export function saveToLibraryEntry(
  record: FillPatternDefinition | LinePatternDefinition,
  group: string,
  options: { now: number; id?: string },
): LibraryPattern {
  const id = options.id ?? patternOriginOf(record)?.libraryId ?? newLibraryPatternId()
  const base = {
    id,
    group: group.trim(),
    revision: patternRevision(record),
    updatedAt: options.now,
  }
  return isLineDefinition(record)
    ? { ...base, kind: 'line', definition: geometryOf(record) as LibraryLineGeometry }
    : { ...base, kind: 'fill', definition: geometryOf(record) as LibraryFillGeometry }
}

const LIBRARY_PATTERN_KEYS = ['id', 'kind', 'group', 'definition', 'revision', 'updatedAt']

/**
 * Every problem of a stored library entry (unknown JSON): its fields, its geometry by the design
 * record rules (`fillPatternErrors`, `linePatternErrors`, without the id) and its revision, which
 * must match its geometry. Empty when valid.
 */
export function libraryPatternErrors(value: unknown): string[] {
  if (!isPlainObject(value)) return ['invalid library pattern']
  const errors: string[] = []
  for (const key of Object.keys(value))
    if (!LIBRARY_PATTERN_KEYS.includes(key)) errors.push(`Unsupported library pattern field ${key}`)
  if (!isSafeId(value.id) || !value.id.startsWith(`${LIBRARY_PATTERN_ID_PREFIX}-`))
    errors.push('invalid library pattern id')
  if (typeof value.group !== 'string' || value.group.trim() !== value.group)
    errors.push('invalid library pattern group')
  if (typeof value.updatedAt !== 'number' || !Number.isFinite(value.updatedAt))
    errors.push('invalid library pattern time')
  if (value.kind !== 'fill' && value.kind !== 'line')
    return [...errors, 'invalid library pattern kind']
  const definition = value.definition
  if (!isPlainObject(definition)) return [...errors, 'invalid library pattern definition']
  const withId = {
    ...definition,
    id: `${value.kind === 'fill' ? FILL_PATTERN_ID_PREFIX : LINE_PATTERN_ID_PREFIX}-library`,
  }
  const geometryErrors =
    value.kind === 'fill' ? fillPatternErrors(withId) : linePatternErrors(withId)
  if ('revitElementId' in definition) geometryErrors.push('library pattern has a Revit element id')
  errors.push(...geometryErrors)
  if (
    !geometryErrors.length &&
    value.revision !== patternRevision(definition as unknown as AnyPatternDefinition)
  )
    errors.push('library pattern revision does not match its geometry')
  return errors
}
