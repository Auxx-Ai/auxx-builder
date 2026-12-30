/**
 * Named line styles.
 *
 * A design owns line style records in `records.lineStyles`: a name, a paper-mm weight, a color and
 * a line pattern ref (`patternId`, `PATTERN_REFS_SCHEMA`). A `LineStyle` layer may name one with `lineStyleId`; resolution then takes all of the
 * style's values for that layer and applies the layer's own explicit fields over them
 * (`expandLineStyle`), so editing a style updates every line that names it, except the fields
 * a line overrides. A layer naming no style keeps today's behavior.
 *
 * `RAT-6` covers detail lines (whole line and segments), filled region edges and revision clouds
 * (imported as detail lines). Categories, subcategories, types and view overrides keep their scalar
 * styles until a later step.
 *
 * CONTRACT written by the coordinator; package `RAT-6a` implemented the bodies.
 *
 * Saved rules (`LINE_STYLES_SCHEMA`): strict keys, ids `line-style-…` (safe ids), names non-blank,
 * trimmed, at most `LINE_STYLE_LIMITS.maxNameLength` and unique (case aside); a pen number or a
 * custom weight finite, positive and at most `SKETCH_STYLE_LIMITS.maxLineWeightMm`, never both; a
 * color a preset token or #rrggbb; a `patternId` naming a line pattern record
 * (`patternReferenceErrors` checks it, as for any line style). A saved `lineStyleId` names an
 * existing record (`lineStyleReferenceErrors`).
 */
import { isRevitElementId } from './revit-source'
import { isLinePatternRef } from './pattern-ids'
import type { LinePatternRef } from './pattern-refs'
import { penFieldError } from './pen-fields'
import type { PenNumber } from './pen-table'
import { forEachSavedStyleReference, type StyleReferenceMemo } from './saved-style-references'
// Value imports stay leaf-ward: `sketch.ts` imports this module, and `patterns.ts` / `records.ts`
// reach `types.ts`, which would close an import cycle at load.
import { isSketchColor, type LineStyle } from './sketch'
import { isNonBlankText, isPlainObject, isSafeId, keysOf, unsupportedKeys } from './validation'

/** Record ids of line styles start with this. */
export const LINE_STYLE_ID_PREFIX = 'line-style'
export type LineStyleRecordId = `${typeof LINE_STYLE_ID_PREFIX}-${string}`

/** A named line style: every value present (definitions do not inherit from each other). */
export interface LineStyleDefinition {
  id: LineStyleRecordId
  name: string
  /**
   * A custom width in paper mm; with `pen` one unit: a style saves one of the two.
   */
  weightMm?: number
  /** LW2: a pen number of the design's pen table. */
  pen?: PenNumber
  /** Preset token ('ink') or #rrggbb. */
  color: string
  /** A line pattern ref (`PATTERN_REFS_SCHEMA`; Solid is `SOLID_LINE_PATTERN_ID`). */
  patternId: LinePatternRef
  /** The Revit element id an import of the design's `revitSource` created it from. */
  revitElementId?: number
}

/** The limits of saved line style records (the same name bound as pattern records). */
export const LINE_STYLE_LIMITS = Object.freeze({ maxNameLength: 120 })

export const LINE_STYLE_DEFINITION_KEYS = keysOf<LineStyleDefinition>()([
  'id',
  'name',
  'weightMm',
  'pen',
  'color',
  'patternId',
  'revitElementId',
])

/** Whether `id` has the shape of a line style record id (a safe id `line-style-…`). */
export function isLineStyleRecordId(id: unknown): id is LineStyleRecordId {
  return (
    isSafeId(id) &&
    id.startsWith(`${LINE_STYLE_ID_PREFIX}-`) &&
    id.length > LINE_STYLE_ID_PREFIX.length + 1
  )
}

/** Every problem of one saved line style record (`LineStyleDefinition`). */
export function lineStyleDefinitionErrors(value: unknown): string[] {
  if (!isPlainObject(value)) return ['invalid line style']
  const errors: string[] = []
  for (const key of unsupportedKeys(value, LINE_STYLE_DEFINITION_KEYS))
    errors.push(`Unsupported line style field ${key}`)
  if (!isLineStyleRecordId(value.id)) errors.push('invalid line style id')
  if (!isNonBlankText(value.name) || value.name.trim() !== value.name)
    errors.push('invalid line style name')
  else if (value.name.length > LINE_STYLE_LIMITS.maxNameLength)
    errors.push('line style name is too long')
  // LW2: a pen or a custom width, exactly one.
  const weight = penFieldError(value, 'pen', 'weightMm', true)
  if (weight === 'pen') errors.push('invalid line style pen')
  else if (weight === 'both') errors.push('invalid line style pen with a custom width')
  else if (weight) errors.push('invalid line style weight')
  if (!isSketchColor(value.color)) errors.push('invalid line style color')
  if (!isLinePatternRef(value.patternId)) errors.push('invalid line style pattern')
  if (value.revitElementId !== undefined && !isRevitElementId(value.revitElementId))
    errors.push('invalid line style Revit element id')
  return errors
}

/** One error per line style record whose name an earlier one has (trimmed, case aside). */
export function lineStyleNameErrors(
  library: Readonly<Record<string, unknown>> | undefined,
): string[] {
  const errors: string[] = []
  const names = new Set<string>()
  for (const [id, record] of Object.entries(library ?? {})) {
    if (!isPlainObject(record) || typeof record.name !== 'string') continue
    const name = record.name.trim().toLowerCase()
    if (names.has(name)) errors.push(`lineStyles/${id}: duplicate line style name`)
    names.add(name)
  }
  return errors
}

/** What the line style functions read of a design: its line style records. */
export interface LineStyleRecordsHolder {
  records: { lineStyles?: Record<string, LineStyleDefinition> }
}

/** The design's line style records, looked up by id. */
export interface LineStyleLibrary {
  get(id: string | undefined): LineStyleDefinition | undefined
}

const libraries = new WeakMap<object, LineStyleLibrary>()

/**
 * The library of `d`'s line style records, cached per `d.records`. Lookups read the collection live
 * (own keys only), so a draft that adds a record finds it; a design before `LINE_STYLES_SCHEMA` has
 * none.
 */
export function lineStyleLibrary(d: LineStyleRecordsHolder): LineStyleLibrary {
  const records = d.records
  let library = libraries.get(records)
  if (!library) {
    library = {
      get: (id) => {
        const styles = records.lineStyles
        return id !== undefined && styles && Object.hasOwn(styles, id) ? styles[id] : undefined
      },
    }
    libraries.set(records, library)
  }
  return library
}

/**
 * The layer `style` with its named style expanded: when `style.lineStyleId` resolves in `library`,
 * the style's weight, color and pattern, then `style`'s own explicit `weightMm`, `color` and
 * `patternId` over them; the result carries no `lineStyleId`. A style naming no style, or an id
 * that does not resolve (no library, a deleted style), is returned without its `lineStyleId`, so it
 * resolves as today. Other fields of the layer (a region edge's `visible`) are kept.
 */
export function expandLineStyle(
  style: LineStyle | undefined,
  library?: LineStyleLibrary,
): LineStyle | undefined {
  if (!style || style.lineStyleId === undefined) return style
  const { lineStyleId, ...own } = style
  const definition = library?.get(lineStyleId)
  if (!definition) return own
  const expanded: LineStyle = { ...own, color: own.color ?? definition.color }
  // LW2: `pen` and `weightMm` are one unit; the layer's own weight wins whole.
  if (own.pen == null && own.weightMm == null) {
    delete expanded.pen
    delete expanded.weightMm
    if (definition.pen !== undefined) expanded.pen = definition.pen
    else if (definition.weightMm !== undefined) expanded.weightMm = definition.weightMm
  }
  if (own.patternId === undefined || own.patternId === null)
    expanded.patternId = definition.patternId
  return expanded
}

/** The first `line-style-<n>` (n = 1, 2, …) no record of `d` uses. */
function freeLineStyleId(d: LineStyleRecordsHolder): LineStyleRecordId {
  const used = (id: string) => Object.values(d.records).some((c) => c && Object.hasOwn(c, id))
  for (let n = 1; ; n++) {
    const id = `${LINE_STYLE_ID_PREFIX}-${n}` as const
    if (!used(id)) return id
  }
}

/**
 * Adds a line style record to `d` (a fresh id) and returns its id. Callers inside a command
 * transaction or the import pass the draft document; the name is theirs to keep unique
 * (`freePatternName` works on this library too).
 */
export function addLineStyleRecord(
  d: LineStyleRecordsHolder,
  definition: Omit<LineStyleDefinition, 'id'>,
): LineStyleRecordId {
  const id = freeLineStyleId(d)
  const record: LineStyleDefinition = {
    id,
    name: definition.name,
    ...(definition.pen !== undefined
      ? { pen: definition.pen }
      : definition.weightMm !== undefined
        ? { weightMm: definition.weightMm }
        : {}),
    color: definition.color,
    patternId: definition.patternId,
  }
  d.records.lineStyles ??= {}
  d.records.lineStyles[id] = record
  return id
}

/** A saved `lineStyleId` found by `forEachLineStyleReference`. */
export interface LineStyleReferenceSite {
  /** The record (or `design` for a document field) that holds it. */
  ownerId: string
  /** The field path below the owner, `/`-separated, ending in `lineStyleId`. */
  path: string
  value: unknown
}

/**
 * Calls `visit` for every saved `lineStyleId` of `document` (a design or unknown JSON): every record
 * of every collection but the line style library itself (detail lines and their segment styles,
 * filled regions and their loop segment edges, filled region types …) and the document's own fields.
 */
export function forEachLineStyleReference(
  document: unknown,
  visit: (site: LineStyleReferenceSite) => void,
  memo?: StyleReferenceMemo,
): void {
  forEachSavedStyleReference(
    document,
    LINE_STYLE_COLLECTIONS,
    (ownerId, { key, path, value }) => {
      if (key === 'lineStyleId') visit({ ownerId, path, value })
    },
    memo,
  )
}
const LINE_STYLE_COLLECTIONS: ReadonlySet<string> = new Set(['lineStyles'])

/**
 * Where a line style record is named (`LineStyle.lineStyleId` on detail lines and their segments,
 * filled region edges and their segments, region types' edges, and any other saved line style), as
 * owner ids with a field path; for usage counts and delete-with-replace.
 */
export function lineStyleReferences(
  d: LineStyleRecordsHolder,
  lineStyleId: string,
): { ownerId: string; path: string }[] {
  const found: { ownerId: string; path: string }[] = []
  forEachLineStyleReference(d, (site) => {
    if (site.value === lineStyleId) found.push({ ownerId: site.ownerId, path: site.path })
  })
  return found
}

/**
 * How many places name each line style record (`lineStyleReferences` for every id at once): one
 * walk of the document, for a list of many styles.
 */
export function lineStyleUseCounts(d: LineStyleRecordsHolder): Map<string, number> {
  const counts = new Map<string, number>()
  forEachLineStyleReference(d, ({ value }) => {
    if (typeof value === 'string') counts.set(value, (counts.get(value) ?? 0) + 1)
  })
  return counts
}

/**
 * Every problem of the saved line style references of `document`: each names an existing line
 * style record.
 */
export function lineStyleReferenceErrors(
  document: Record<string, unknown>,
  memo?: StyleReferenceMemo,
): string[] {
  const errors: string[] = []
  const records = isPlainObject(document.records) ? document.records : {}
  const library = records.lineStyles
  forEachLineStyleReference(
    document,
    ({ ownerId, path, value }) => {
      const at = ownerId === 'design' ? path : `${ownerId}/${path}`
      if (!isSafeId(value) || !isPlainObject(library) || !Object.hasOwn(library, value))
        errors.push(`${at}: names a missing line style`)
    },
    memo,
  )
  return errors
}
