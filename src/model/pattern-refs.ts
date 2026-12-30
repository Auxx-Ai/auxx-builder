/**
 * Pattern references. CONTRACT written by the coordinator; package `PT-1` implemented the bodies.
 *
 * Every saved pattern use names a pattern record by id: a fill pattern use a `FillPatternRef`
 * (a record id, or `'none'` for an explicit "no pattern"; an absent field keeps its own meaning,
 * such as "By material"), a line pattern use a `LinePatternRef`. A record is either a design
 * record (`records.fillPatterns`, `records.linePatterns`) or a system record generated in code
 * (`model/system-patterns.ts`), never copied into the design. System ids share the record id
 * prefixes (`fill-pattern-…`, `line-pattern-…`) so one id type covers both; a design record can
 * never take a system id.
 *
 * The built-in keys (`RegionFillPattern`, `LinePattern`) stay only as the PDF app's vocabulary
 * (pdfSchemaVersion is unchanged, PTQ5) and as the upgrade's input; design data no longer saves
 * them, nor a per-use spacing or angle (PTQ1).
 */
import {
  systemFillPattern,
  systemLinePattern,
  SYSTEM_FILL_PATTERNS,
  SYSTEM_LINE_PATTERNS,
} from './system-patterns'
import {
  SOLID_FILL_PATTERN_ID,
  SOLID_LINE_PATTERN_ID,
  SYSTEM_FILL_PATTERN_PREFIX,
  SYSTEM_LINE_PATTERN_PREFIX,
  isFillPatternRef,
  isLinePatternRef,
  isSystemPatternId,
} from './pattern-ids'
import type {
  FillPatternDefinition,
  FillPatternRecordId,
  LinePatternDefinition,
  LinePatternRecordId,
  PatternRecordsHolder,
} from './patterns'

export {
  SOLID_FILL_PATTERN_ID,
  SOLID_LINE_PATTERN_ID,
  SYSTEM_FILL_PATTERN_PREFIX,
  SYSTEM_LINE_PATTERN_PREFIX,
  isFillPatternRef,
  isLinePatternRef,
  isSystemPatternId,
}

/** A saved fill pattern use: a record id, or an explicit no pattern. */
export type FillPatternRef = FillPatternRecordId | 'none'
/** A saved line pattern use (Solid is `SOLID_LINE_PATTERN_ID`). */
export type LinePatternRef = LinePatternRecordId

/** The records a lookup needs (a design, or a family document's own records). */
export type PatternRecordsSource = PatternRecordsHolder | undefined

/** `collection[id]` when own (never a prototype key). */
const own = <T>(collection: Readonly<Record<string, T>> | undefined, id: string): T | undefined =>
  collection && Object.hasOwn(collection, id) ? collection[id] : undefined

/**
 * The fill pattern `ref` names: a system record, else the design's record; undefined for `'none'`,
 * an absent ref, or an id that resolves nowhere (callers draw nothing and validation refuses it).
 */
export function fillPatternOf(
  source: PatternRecordsSource,
  ref: FillPatternRef | undefined,
): FillPatternDefinition | undefined {
  if (ref === undefined || ref === 'none') return undefined
  if (isSystemPatternId(ref)) return systemFillPattern(ref)
  return own(source?.records?.fillPatterns, ref)
}

/** The line pattern `ref` names (Solid: the system solid record); undefined when unresolved. */
export function linePatternOf(
  source: PatternRecordsSource,
  ref: LinePatternRef | undefined,
): LinePatternDefinition | undefined {
  if (ref === undefined) return undefined
  if (isSystemPatternId(ref)) return systemLinePattern(ref)
  return own(source?.records?.linePatterns, ref)
}

const byName = <T extends { name: string }>(records: Readonly<Record<string, T>> | undefined) =>
  Object.values(records ?? {}).sort((a, b) =>
    a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' }),
  )

/** Every fill pattern a picker offers: system records in catalog order, then design records by name. */
export function fillPatternChoices(source: PatternRecordsSource): FillPatternDefinition[] {
  return [...SYSTEM_FILL_PATTERNS, ...byName(source?.records?.fillPatterns)]
}

/** Every line pattern a picker offers: system records in catalog order, then design records by name. */
export function linePatternChoices(source: PatternRecordsSource): LinePatternDefinition[] {
  return [...SYSTEM_LINE_PATTERNS, ...byName(source?.records?.linePatterns)]
}

/** Whether `id` is a system record of `library` that exists (not only a system-shaped id). */
export function isKnownSystemPattern(
  library: 'linePatterns' | 'fillPatterns',
  id: string,
): boolean {
  return library === 'fillPatterns'
    ? systemFillPattern(id) !== undefined
    : systemLinePattern(id) !== undefined
}

/** Whether `ref` names a solid fill (Solid fill, or a design record with `solid`). */
export const isSolidFillPattern = (
  source: PatternRecordsSource,
  ref: FillPatternRef | undefined,
): boolean => fillPatternOf(source, ref)?.solid === true
