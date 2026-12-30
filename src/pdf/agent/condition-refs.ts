/**
 * One resolver each for the takeoff records the agent names: conditions and families, each by its
 * id, a unique id prefix (8 characters or more, as `TB-4`'s) or its name, a family also by its path
 * ("Decks › PT", or "Decks > PT" as a person reads it) and a condition by its path and name ("Decks
 * › PT › 6\" slab"). A name or prefix matching several records is refused with the candidates, so
 * the agent picks one rather than the tool guessing. A family is a takeoff folder (WB75): field and
 * tool names keep "folder", since saved agent work calls them by it; one that gives its conditions
 * no values yet is named so.
 *
 * `resolveTakeoffRefs` applies them to a tool's whole input before it runs (`define.ts`): every
 * `conditionId`, `conditionIds`, `folderId`, `folderIds`, `familyId` and `familyIds` field at any
 * depth is made the record's id. A value nothing matches is left as it is, so the tool refuses it in
 * its own words (or, where it takes one, makes a new record of that name); an ambiguous one refuses
 * the call. Fields that name a condition or family to reuse or else create (`condition`,
 * `conditions`, `family` on the take-off tools) go through `conditionRefOrNew` and
 * `familyRefOrNew`, which keep a name nothing matches for the tool to create.
 */
import { ambiguousRefRefusal, matchRecordRef } from '../../agent/core/record-refs'
import { familyGivesValues, folderPathName } from '../model/condition-family'
import type { PdfDocument } from '../model/document'
import type { PdfMeasurementType } from '../model/measurement-type'
import {
  CONDITION_KIND_NAMES,
  conditionKindOf,
  isTakeoffKind,
  type PdfTakeoffFolder,
} from '../model/takeoff'
import { toolFieldName } from './kind-fields'

/** What the resolvers read: the document's conditions (measurement types) and takeoff folders. */
export type TakeoffRefRecords = Pick<PdfDocument, 'records'>

/** A match: the record's id, the refusal of an ambiguous reference, or null for no match. */
export type TakeoffRefMatch = { id: string } | { refusal: string } | null

/** How the agent writes a reference, said once in descriptions and refusals. */
export const TAKEOFF_REF_FORMS = 'an id, an id prefix of 8+ characters, a name or a path'

/** Condition kinds as the tools write them (`create_condition`'s `kind`) → the saved kind. */
const CONDITION_KIND_OF_INPUT: Readonly<Record<string, string>> = Object.freeze({
  linear: 'measure-polylength',
  area: 'measure-area',
  perimeter: 'measure-perimeter',
  count: 'measure-count',
})

// ── Conditions ──────────────────────────────────────────────────────────────────────────────────

/** A condition's kind as the panel names it (Linear, Area…), else its measurement kind. */
const kindName = (type: Pick<PdfMeasurementType, 'kind'>): string =>
  isTakeoffKind(type.kind) ? CONDITION_KIND_NAMES[conditionKindOf(type.kind)] : type.kind

/** The saved kind a tool's `kind` value names (`area`, `measure-area`), or undefined. */
export function conditionKindHint(kind: unknown): string | undefined {
  if (typeof kind !== 'string') return undefined
  return CONDITION_KIND_OF_INPUT[kind] ?? (kind.startsWith('measure-') ? kind : undefined)
}

/** A condition's folder path and name ("Decks › PT › Slab"), or its name at the top level. */
function conditionPath(document: TakeoffRefRecords, type: PdfMeasurementType): string {
  const folders = document.records.takeoffFolders
  const folderId = type.folderId
  return folderId && folders.some((folder) => folder.id === folderId)
    ? `${folderPathName(folders, folderId)} › ${type.name}`
    : type.name
}

/**
 * Of several conditions a reference matches, those of `kind` (a saved kind), else the takeoff
 * conditions among plain measurement types; or all of them still.
 */
function narrowConditions(
  matches: readonly PdfMeasurementType[],
  kind: string | undefined,
): readonly PdfMeasurementType[] {
  if (kind) {
    const ofKind = matches.filter((type) => type.kind === kind)
    if (ofKind.length) return ofKind
  }
  const takeoff = matches.filter((type) => isTakeoffKind(type.kind))
  return takeoff.length ? takeoff : matches
}

/**
 * The condition (takeoff condition or measurement type) `ref` names: its id, its name (case aside),
 * its folder path and name, or a unique id prefix (`matchRecordRef`); `kind` (a saved kind,
 * `conditionKindHint`) prefers that kind among several of one name, as a takeoff condition is
 * preferred to a plain measurement type. Null when none matches.
 */
export function matchCondition(
  document: TakeoffRefRecords,
  ref: string,
  options: { kind?: string } = {},
): TakeoffRefMatch {
  const match = matchRecordRef(document.records.measurementTypes, ref, {
    path: (type) => conditionPath(document, type),
    narrow: (matches) => narrowConditions(matches, options.kind),
  })
  if (!match) return null
  if ('item' in match) return { id: match.item.id }
  const first = match.ambiguous[0].name
  return {
    refusal: ambiguousRefRefusal(
      'conditions',
      ref,
      match,
      (type) => `"${conditionPath(document, type)}" (${kindName(type)}, ${type.id})`,
      `Give its id or its folder path ("Decks › PT › ${first}").`,
    ),
  }
}

/** The refusal of a condition reference nothing matches. */
export const noConditionRefusal = (ref: string): string =>
  `There is no condition "${ref}". List them with list_conditions (a condition is named by ${TAKEOFF_REF_FORMS}).`

/** The id of the condition `ref` names (`matchCondition`), or the refusal. */
export function resolveConditionRef(
  document: TakeoffRefRecords,
  ref: string,
  options: { kind?: string } = {},
): { id: string } | { refusal: string } {
  return matchCondition(document, ref, options) ?? { refusal: noConditionRefusal(ref) }
}

/**
 * The refusal of the first of `ids` that is no takeoff condition of `document`, or null: a filter
 * naming a condition that is not there says so instead of answering nothing (C1, C9).
 */
export function unknownConditionRefusal(
  document: TakeoffRefRecords,
  ids: readonly string[] | undefined,
): string | null {
  if (!ids?.length) return null
  const known = new Set(
    document.records.measurementTypes
      .filter((type) => isTakeoffKind(type.kind))
      .map((type) => type.id),
  )
  const missing = ids.find((id) => !known.has(id))
  return missing === undefined ? null : noConditionRefusal(missing)
}

/**
 * `asked` (a condition's id, prefix, name or path, or `true`) with a matched condition made its id;
 * a name nothing matches stays, for the tool to make a condition of that name. Refused when it is
 * ambiguous.
 */
export function conditionRefOrNew<T extends string | true>(
  document: TakeoffRefRecords,
  asked: T,
  options: { kind?: string } = {},
): { value: T | string } | { refusal: string } {
  if (asked === true) return { value: asked }
  const match = matchCondition(document, asked, options)
  if (!match) return { value: asked }
  return 'refusal' in match ? match : { value: match.id }
}

// ── Folders and families ────────────────────────────────────────────────────────────────────────

/**
 * The takeoff folder `ref` names: its id, its path ("Decks › PT"), its name (case aside; a family
 * first when names repeat) or a unique id prefix (`matchRecordRef`); with `familiesOnly`, family
 * folders only. Null when none matches.
 */
export function matchFolder(
  document: TakeoffRefRecords,
  ref: string,
  options: { familiesOnly?: boolean } = {},
): TakeoffRefMatch {
  const all = document.records.takeoffFolders
  const folders = options.familiesOnly ? all.filter(familyGivesValues) : all
  // A person reads a family as "Decks > PT" (WB75); the saved path says "Decks › PT".
  const match = matchRecordRef(folders, ref.replace(/\s+>\s+/g, ' › '), {
    path: (folder) => folderPathName(all, folder.id),
    pathFirst: true,
    narrow: (matches) => {
      const families = matches.filter(familyGivesValues)
      return families.length ? families : matches
    },
  })
  if (!match) return null
  if ('item' in match) return { id: match.item.id }
  return {
    refusal: ambiguousRefRefusal(
      'families',
      ref,
      match,
      (folder: PdfTakeoffFolder) =>
        `"${folderPathName(all, folder.id)}" (${familyGivesValues(folder) ? 'family' : 'family giving no values yet'}, ${folder.id})`,
      'Give its path ("Decks › PT") or its id.',
    ),
  }
}

/** The refusal of a family reference nothing matches. */
export const noFolderRefusal = (ref: string): string =>
  `There is no family "${ref}". get_takeoff_setup lists them as its folders (a family is named by ${TAKEOFF_REF_FORMS}).`

/** The refusal of the first of `ids` that is no takeoff folder of `document`, or null. */
export function unknownFolderRefusal(
  document: TakeoffRefRecords,
  ids: readonly string[] | undefined,
): string | null {
  if (!ids?.length) return null
  const known = new Set(document.records.takeoffFolders.map((folder) => folder.id))
  const missing = ids.find((id) => !known.has(id))
  return missing === undefined ? null : noFolderRefusal(missing)
}

/**
 * The folder `ref` names (`matchFolder`: id, path, name, a family first, or a unique id prefix);
 * a reason when none or several match.
 */
export function resolveFolderRef(
  document: TakeoffRefRecords,
  ref: string,
): { folderId: string } | { refusal: string } {
  const match = matchFolder(document, ref)
  if (!match) return { refusal: `No family is named “${ref}”.` }
  return 'refusal' in match ? match : { folderId: match.id }
}

/**
 * The family that gives values (`familyGivesValues`) `ref` names; one with nothing set is refused
 * as one, as is a reference nothing or several match.
 */
export function resolveFamilyRef(
  document: TakeoffRefRecords,
  ref: string,
): { folderId: string } | { refusal: string } {
  const family = matchFolder(document, ref, { familiesOnly: true })
  if (family) return 'refusal' in family ? family : { folderId: family.id }
  const folder = matchFolder(document, ref)
  if (folder && 'id' in folder) {
    const name = document.records.takeoffFolders.find((entry) => entry.id === folder.id)?.name
    return {
      refusal: `The family “${name ?? ref}” gives its conditions no values yet: set them with manage_takeoff_folders { action: "family" }, or name another.`,
    }
  }
  return { refusal: `No family is named “${ref}”. get_takeoff_setup lists them as its folders.` }
}

/**
 * `asked` (a family or folder's id, prefix, name or path) with a matched folder made its id; one
 * nothing matches stays, for the tool to make a folder of that name. Refused when it is ambiguous.
 */
export function familyRefOrNew(
  document: TakeoffRefRecords,
  asked: string,
): { value: string } | { refusal: string } {
  const match = matchFolder(document, asked)
  if (!match) return { value: asked }
  return 'refusal' in match ? match : { value: match.id }
}

/**
 * `input` with its `family` (a family to reuse or else make, `CF-5`'s take-off tools) made the id of
 * the folder it names (`familyRefOrNew`), or the refusal of an ambiguous one.
 */
export function withFamilyRef<T extends { family?: string }>(
  document: TakeoffRefRecords,
  input: T,
): { input: T } | { refusal: string } {
  if (input.family === undefined) return { input }
  const family = familyRefOrNew(document, input.family)
  if ('refusal' in family) return family
  return family.value === input.family ? { input } : { input: { ...input, family: family.value } }
}

// ── A tool's whole input ────────────────────────────────────────────────────────────────────────

type RefKind = 'condition' | 'folder'

/**
 * The input fields holding condition, folder and family references, at any depth. A family is a
 * takeoff folder (`add_family_sizes` makes any folder one), so it resolves as a folder, a family
 * first where names repeat.
 */
const REF_FIELDS: Readonly<Record<string, RefKind>> = Object.freeze({
  conditionId: 'condition',
  conditionIds: 'condition',
  folderId: 'folder',
  folderIds: 'folder',
  familyId: 'folder',
  familyIds: 'folder',
})

/**
 * `input` with every condition, folder and family reference (`REF_FIELDS`, at any depth) made the
 * id of the record it names, or the refusal of the first ambiguous one. A value nothing matches
 * stays as it is (the tool refuses it, or reads it as before); `input` itself is returned when
 * nothing changed, and is never modified. A `kind` beside a `conditionId` (create_measurement's)
 * prefers conditions of that kind among several of one name.
 */
export function resolveTakeoffRefs<T>(
  document: TakeoffRefRecords,
  input: T,
): { input: T } | { refusal: string } {
  let refusal: string | null = null

  const resolve = (value: string, kind: RefKind, conditionKind: string | undefined): string => {
    if (refusal) return value
    const match =
      kind === 'condition'
        ? matchCondition(document, value, { kind: conditionKind })
        : matchFolder(document, value)
    if (!match) return value
    if ('refusal' in match) {
      refusal = match.refusal
      return value
    }
    return match.id
  }

  const walk = (value: unknown, field: RefKind | null, conditionKind?: string): unknown => {
    if (refusal) return value
    if (typeof value === 'string') return field ? resolve(value, field, conditionKind) : value
    if (Array.isArray(value)) {
      let out: unknown[] | null = null
      value.forEach((item, index) => {
        const next = walk(item, field, conditionKind)
        if (next !== item) (out ??= [...value])[index] = next
      })
      return out ?? value
    }
    if (value && typeof value === 'object') {
      const record = value as Record<string, unknown>
      const hint = conditionKindHint(record.kind)
      let out: Record<string, unknown> | null = null
      for (const [key, item] of Object.entries(record)) {
        const next = walk(item, Object.hasOwn(REF_FIELDS, key) ? REF_FIELDS[key] : null, hint)
        if (next !== item) (out ??= { ...record })[key] = next
      }
      return out ?? value
    }
    return value
  }

  const resolved = walk(input, null) as T
  return refusal ? { refusal } : { input: resolved }
}

// ── Validator messages in tool terms (C8) ───────────────────────────────────────────────────────

/** Measurement kinds as the tools and the panel name them. */
const KIND_WORDS: Readonly<Record<string, string>> = Object.freeze({
  'measure-length': 'Length',
  'measure-polylength': 'Linear',
  'measure-area': 'Area',
  'measure-perimeter': 'Perimeter',
  'measure-count': 'Count',
  'measure-angle': 'Angle',
  'measure-radius': 'Radius',
  'measure-diameter': 'Diameter',
  'measure-arc-length': 'Arc length',
})

/** `The Linear condition "Footing"` for measurement type `index` (from 1) of `document`. */
function typeInToolTerms(document: TakeoffRefRecords, index: number): string {
  const type = document.records.measurementTypes[index - 1]
  if (!type) return 'The new condition'
  const kind = KIND_WORDS[type.kind] ?? type.kind
  return isTakeoffKind(type.kind)
    ? `The ${kind} condition "${type.name}"`
    : `The ${kind} measurement type "${type.name}"`
}

/** `The family "Decks › PT"` for folder `index` (from 1) of `document`. */
function folderInToolTerms(document: TakeoffRefRecords, index: number): string {
  const folders = document.records.takeoffFolders
  const folder = folders[index - 1]
  if (!folder) return 'The new family'
  return `The family "${folderPathName(folders, folder.id)}"`
}

/**
 * A PDF validator's refusal of an edit (`measure-validation.ts`, `takeoff-validation.ts`) in the
 * tools' terms (C8): "Measurement type 12 of kind measure-polylength saves no depthMm." becomes
 * `The Linear condition "Footing" takes no depthMm.`, a takeoff folder is named by its path, and a
 * measurement kind by its panel name. Records are read from `document` (the PDF before the edit,
 * whose record order the candidate keeps; one the edit adds is "the new condition"). Any other
 * message is returned as it is.
 */
export function conditionMessageInToolTerms(document: TakeoffRefRecords, message: string): string {
  if (!/Measurement type \d|Takeoff family \d|measurement type of/.test(message)) return message
  return (
    message
      .replace(
        /(The quantities of )?Measurement type (\d+)( of kind measure-[a-z-]+)?/g,
        (_, of: string | undefined, n: string) => {
          const named = typeInToolTerms(document, Number(n))
          return of ? `The quantities of ${named.replace(/^The /, 'the ')}` : named
        },
      )
      .replace(/Takeoff family (\d+)/g, (_, n: string) => folderInToolTerms(document, Number(n)))
      // The field by its input name (`slopeRad` is `slopeDeg`), as `inToolTerms` says it.
      .replace(
        / saves no (?:style field )?"?([^".]+)"?\./g,
        (_, field: string) => ` takes no ${toolFieldName(field)}; leave it out.`,
      )
      .replace(/ saves no /g, ' takes no ')
      .replace(/needs a measurement type of the document/g, 'needs a condition of this PDF')
      .replace(/needs a measurement type of its kind/g, 'needs a condition of its own kind')
      .replace(/ type name "/g, ' condition name "')
      .replace(/ of kind (measure-[a-z-]+)/g, (_, kind: string) => ` (${KIND_WORDS[kind] ?? kind})`)
      .replace(/\bmeasure-[a-z-]+\b/g, (kind) => KIND_WORDS[kind] ?? kind)
  )
}
