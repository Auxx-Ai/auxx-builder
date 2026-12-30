/**
 * Markup types: add, duplicate, rename, edit and delete the document's `records.markupTypes`; set a
 * type on markups, Reset to type and Make type from selection; the funnel step that keeps typed
 * markups in step (`reconcileMarkupTypes`); and the types moved with markups between documents.
 * Each command is one atomic `PdfHistory` step.
 *
 * A typed markup saves the values in force (`markup-type.ts`). The funnel step, run after every
 * command, is what makes every other command type-aware without a rule of its own: a field of a
 * typed markup that a command changed (the Inspector, the selection bar, Match properties) becomes
 * its own value (MT3), and every field it does not own is written from its type. A type edit
 * reaches locked markups too, as for measurement types.
 */
import { normalizePictureColors, type PdfPictureColors } from '../color-processing/colors'
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfDocument } from '../model/document'
import {
  markupDefaultSubject,
  type PdfLabelFont,
  type PdfMarkup,
  type PdfMarkupStyle,
  savedLineEndSizes,
} from '../model/markup'
import { applyLabelFontPatch, normalLabelFont, type PdfLabelFontPatch } from '../model/label-font'
import type { PdfLabelLeader } from '../model/label-text'
import {
  isTypedMarkupKind,
  MARKUP_TYPE_KIND_FIELDS,
  MARKUP_TYPE_STYLE_FIELDS,
  markupFieldIs,
  markupTakesTypeField,
  ownMarkupFields,
  markupFieldValue,
  markupTypeById,
  markupTypeByName,
  markupTypeFieldApplies,
  markupTypeFields,
  markupTypeStyle,
  markupTypeValue,
  markupTypeValuesOf,
  materializeMarkupType,
  type PdfMarkupType,
  type PdfMarkupTypeField,
  type PdfMarkupTypeKindStyle,
  type PdfTypedMarkupKind,
} from '../model/markup-type'
import { markupTypeSwatchStyle, nextMarkupTypeSwatch } from '../takeoff/swatches'
import { type PdfHistory, runPdfCommand } from './history'
import {
  findOrRefuse,
  type MarkupCommandOptions,
  markupCommandId,
  markupCommandTime,
  markupsById,
  refuse,
  refuseLocked,
} from './markups'
import { type AddedOptions, nextCopyName, stampFollowers, withAdded } from './type-commands'
import { uniqueListName } from './unique-name'

export {
  markupTypeById,
  markupTypeByName,
  markupTypeFields,
  markupTypesOfKind,
  markupTypeStyle,
  isTypedMarkupKind,
  type PdfMarkupType,
  type PdfMarkupTypeField,
  type PdfTypedMarkupKind,
} from '../model/markup-type'

// ── Lookups ──────────────────────────────────────────────────────────────────────────────────

/** The markups that follow type `id`. */
export const markupTypeFollowers = (
  document: Pick<PdfDocument, 'records'>,
  id: string,
): PdfMarkup[] => document.records.markups.filter((markup) => markup.markupTypeId === id)

/** The type `markup` follows, or undefined (untyped, or a type no longer in the document). */
export const markupTypeOf = (
  document: Pick<PdfDocument, 'records'>,
  markup: Pick<PdfMarkup, 'kind' | 'markupTypeId'>,
): PdfMarkupType | undefined => markupTypeById(document.records, markup.markupTypeId, markup.kind)

/**
 * The style a new markup of `kind` drawn with type `typeId` takes (the bucket's and every tool's
 * preview), or `fallback` when the type is not in the document. The command funnel writes the same
 * values when the markup is added with `markupTypeId`.
 */
export function markupStyleForType(
  document: Pick<PdfDocument, 'records'>,
  kind: PdfTypedMarkupKind,
  typeId: string | null | undefined,
  fallback: PdfMarkupStyle,
): PdfMarkupStyle {
  const type = typeId ? markupTypeById(document.records, typeId, kind) : undefined
  return type ? markupTypeStyle(type, kind, fallback) : fallback
}

const typeById = (candidate: PdfDocument, id: string): PdfMarkupType =>
  findOrRefuse(candidate.records.markupTypes ?? [], id, 'The markup type no longer exists.')

const typeList = (candidate: PdfDocument): PdfMarkupType[] => (candidate.records.markupTypes ??= [])

/** Removes `records.markupTypes` when it is empty (present only with at least one). */
function pruneTypeList(candidate: PdfDocument): void {
  if (candidate.records.markupTypes && !candidate.records.markupTypes.length)
    delete candidate.records.markupTypes
}

/** A trimmed name no other type of `kind` (but `exceptId`) has; refuses a blank or taken name. */
const uniqueTypeName = (
  candidate: PdfDocument,
  kind: PdfTypedMarkupKind,
  name: string,
  exceptId?: string,
): string =>
  uniqueListName(
    (candidate.records.markupTypes ?? []).filter((type) => type.kind === kind),
    name,
    'markup type',
    exceptId,
  )

/** The next free "<name> <n>" (from 2) among the types of `kind`, regardless of case. */
export function markupTypeCopyName(
  document: Pick<PdfDocument, 'records'>,
  kind: PdfTypedMarkupKind,
  name: string,
): string {
  return nextCopyName(name, (copy) => !!markupTypeByName(document.records, kind, copy))
}

/** A name for a new type of `kind`: `name` when free, else the next copy name. */
export const freeMarkupTypeName = (
  document: Pick<PdfDocument, 'records'>,
  kind: PdfTypedMarkupKind,
  name: string,
): string =>
  markupTypeByName(document.records, kind, name)
    ? markupTypeCopyName(document, kind, name)
    : name.trim()

/** Writes the chain on every follower of `typeId`; stamps those that changed. */
function syncFollowers(candidate: PdfDocument, typeId: string, now: string): void {
  const type = markupTypeById(candidate.records, typeId)
  if (!type) return
  stampFollowers(
    markupTypeFollowers(candidate, typeId),
    (markup) => materializeMarkupType(markup, type),
    now,
  )
}

// ── Type commands ────────────────────────────────────────────────────────────────────────────

/** The values a new type is given. */
export interface PdfMarkupTypeValues {
  subject?: string
  style?: Partial<PdfMarkupStyle>
  kindStyle?: PdfMarkupTypeKindStyle
  /** The followers' label and its leader; labelled kinds only. */
  labelText?: string
  labelLeader?: PdfMarkupType['labelLeader']
  /** The followers' label font; labelled kinds only. */
  labelFont?: PdfLabelFont
}

/**
 * Adds a type of `kind` named `name` with `values`; absent values (a fresh New type): the kind's
 * system style (so a new type shows every field, as a new measurement type does) in the first
 * swatch no type of the kind uses (TD19).
 */
export function addMarkupTypeMutation(
  kind: PdfTypedMarkupKind,
  name: string,
  values?: PdfMarkupTypeValues,
  options?: AddedOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    if (!isTypedMarkupKind(kind)) refuse('This kind of markup has no types.')
    const unique = uniqueTypeName(candidate, kind, name)
    const id = markupCommandId(options)
    const type: PdfMarkupType = {
      id,
      kind,
      name: unique,
      style: structuredClone(values?.style ?? systemTypeStyle(kind)),
    }
    if (values?.subject?.trim()) type.subject = values.subject.trim()
    if (values?.kindStyle && Object.keys(values.kindStyle).length)
      type.kindStyle = structuredClone(values.kindStyle)
    // A label on a kind without one is dropped, as Make type from selection drops it.
    if (markupTypeFieldApplies(kind, 'labelText')) {
      if (values?.labelText) type.labelText = values.labelText
      if (values?.labelLeader) type.labelLeader = values.labelLeader
      const labelFont = normalLabelFont(values?.labelFont)
      if (labelFont) type.labelFont = labelFont
    }
    if (!values?.style)
      Object.assign(
        type.style,
        // A new type keeps its kind's fill or none (a new text box stays unfilled).
        markupTypeSwatchStyle(
          type,
          nextMarkupTypeSwatch(candidate.records, kind),
          type.style.fillColor != null,
        ),
      )
    typeList(candidate).push(type)
    options?.onAdded?.(id)
  }
}

/** The kind's system style as a type's values (every style field the kind takes). */
function systemTypeStyle(kind: PdfTypedMarkupKind): Partial<PdfMarkupStyle> {
  const blank: PdfMarkupType = { id: '', kind, name: '', style: {} }
  const style: Partial<PdfMarkupStyle> = {}
  for (const field of MARKUP_TYPE_STYLE_FIELDS) {
    if (!markupTypeFieldApplies(kind, field)) continue
    const value = markupTypeValue(blank, kind, field)
    // No system fill pattern: the field stays absent.
    if (value !== undefined) (style as Record<string, unknown>)[field] = value
  }
  return style
}

/** Copies type `id` as `name` (absent: "<name> 2"). */
export function duplicateMarkupTypeMutation(
  id: string,
  name?: string,
  options?: AddedOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const type = typeById(candidate, id)
    const copyId = markupCommandId(options)
    const copyName = uniqueTypeName(
      candidate,
      type.kind,
      name ?? markupTypeCopyName(candidate, type.kind, type.name),
    )
    typeList(candidate).push({ ...structuredClone(type), id: copyId, name: copyName })
    options?.onAdded?.(copyId)
  }
}

/** Renames type `id`; a follower without a subject of its own takes the new name (MT10). */
export function renameMarkupTypeMutation(
  id: string,
  name: string,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const type = typeById(candidate, id)
    type.name = uniqueTypeName(candidate, type.kind, name, id)
    syncFollowers(candidate, id, markupCommandTime(options))
  }
}

/**
 * A change of a type's values. `style` and `kindStyle` set literal values (a null stroke or fill
 * color is "none"); `clear` removes values so the system default applies; `subject: null` returns
 * the followers' subject to the type's name.
 */
export interface PdfMarkupTypePatch {
  subject?: string | null
  style?: Partial<PdfMarkupStyle>
  kindStyle?: PdfMarkupTypeKindStyle
  /**
   * The followers' label: text with references; empty or null for none. Labelled kinds only.
   */
  labelText?: string | null
  /**
   * The color mode of the snapshots that follow the type; null for the default. Stamp types only.
   */
  pictureColors?: PdfPictureColors | null
  /**
   * The followers' label font: the parts given over the type's (`color: null` follows the line);
   * null for the default font. Labelled kinds only.
   */
  labelFont?: PdfLabelFontPatch | null
  /**
   * When the followers' moved labels draw their leader: `never`, or `away` or null for the default
   * (saved as absent). Labelled kinds only.
   */
  labelLeader?: PdfLabelLeader | null
  clear?: readonly PdfMarkupTypeField[]
}

/** Edits type `id` (one step): every follower's field it does not set itself follows. */
export function editMarkupTypeMutation(
  id: string,
  patch: PdfMarkupTypePatch,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const type = typeById(candidate, id)
    if (typeof patch.subject === 'string') {
      if (!patch.subject.trim()) refuse('A markup type’s subject cannot be blank.')
      type.subject = patch.subject.trim()
    } else if (patch.subject === null) delete type.subject
    if (patch.labelText !== undefined) {
      if (!markupTypeFieldApplies(type.kind, 'labelText'))
        refuse(`A ${type.kind} type has no label.`)
      if (patch.labelText) type.labelText = patch.labelText
      else delete type.labelText
    }
    if (patch.pictureColors !== undefined) {
      if (type.kind !== 'stamp') refuse(`A ${type.kind} type has no color mode.`)
      if (patch.pictureColors) type.pictureColors = normalizePictureColors(patch.pictureColors)
      else delete type.pictureColors
    }
    if (patch.labelFont !== undefined) {
      if (!markupTypeFieldApplies(type.kind, 'labelFont'))
        refuse(`A ${type.kind} type has no label font.`)
      const labelFont = patch.labelFont && applyLabelFontPatch(type.labelFont, patch.labelFont)
      if (labelFont) type.labelFont = labelFont
      else delete type.labelFont
    }
    if (patch.labelLeader !== undefined) {
      if (!markupTypeFieldApplies(type.kind, 'labelText'))
        refuse(`A ${type.kind} type has no label.`)
      if (patch.labelLeader && patch.labelLeader !== 'away') type.labelLeader = patch.labelLeader
      else delete type.labelLeader
    }
    const padding = patch.kindStyle?.paddingMm
    if (padding !== undefined && (!Number.isFinite(padding) || padding < 0))
      refuse('The padding must be zero or more.')
    for (const field of MARKUP_TYPE_STYLE_FIELDS) {
      const value = patch.style?.[field]
      if (value === undefined) continue
      if (!markupTypeFieldApplies(type.kind, field)) refuse(`A ${type.kind} type has no ${field}.`)
      ;(type.style as Record<string, unknown>)[field] = structuredClone(value)
    }
    const kindStyle: PdfMarkupTypeKindStyle = { ...type.kindStyle }
    for (const [field, value] of Object.entries(patch.kindStyle ?? {}) as [
      keyof PdfMarkupTypeKindStyle,
      unknown,
    ][]) {
      if (value === undefined) continue
      if (!markupTypeFieldApplies(type.kind, field)) refuse(`A ${type.kind} type has no ${field}.`)
      ;(kindStyle as Record<string, unknown>)[field] = structuredClone(value)
    }
    // Auto end sizes are not stored (ES7): both Auto, or a leader's null.
    if (kindStyle.endSizesMm && !savedLineEndSizes(kindStyle.endSizesMm))
      delete kindStyle.endSizesMm
    if ((kindStyle.leaderEndSizeMm as number | null | undefined) === null)
      delete kindStyle.leaderEndSizeMm
    for (const field of patch.clear ?? []) {
      if (field === 'subject') delete type.subject
      else if (field === 'labelText') delete type.labelText
      else if (field === 'labelFont') delete type.labelFont
      else if (field === 'pictureColors') delete type.pictureColors
      else if (field in kindStyle) delete kindStyle[field as keyof PdfMarkupTypeKindStyle]
      else delete (type.style as Record<string, unknown>)[field]
    }
    // Held types run the schema 60 upgrade on every read, which takes an absent fill opacity from
    // `opacity`: a type with a line's opacity states its fill's, so an edit of one keeps the other.
    if (type.style.opacity !== undefined && type.style.fillOpacity === undefined)
      type.style.fillOpacity = markupTypeValue(type, type.kind, 'fillOpacity') as number
    if (Object.keys(kindStyle).length) type.kindStyle = kindStyle
    else delete type.kindStyle
    syncFollowers(candidate, id, markupCommandTime(options))
  }
}

/** Deletes type `id`: its followers become untyped and keep their look (MT4's untyped markups). */
export function deleteMarkupTypeMutation(
  id: string,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    typeById(candidate, id)
    const now = markupCommandTime(options)
    for (const markup of markupTypeFollowers(candidate, id)) {
      delete markup.markupTypeId
      delete markup.ownStyle
      markup.modifiedAt = now
    }
    candidate.records.markupTypes = typeList(candidate).filter((type) => type.id !== id)
    pruneTypeList(candidate)
  }
}

// ── Markup commands ──────────────────────────────────────────────────────────────────────────

function typedMarkups(candidate: PdfDocument, ids: readonly string[]): PdfMarkup[] {
  const markups = markupsById(candidate, ids)
  if (!markups.every((markup) => isTypedMarkupKind(markup.kind)))
    refuse('Only plain markups have a markup type.')
  return markups
}

/**
 * Switches the markups `ids` to type `typeId` of their kind, or with null makes them untyped (they
 * keep their look). Values they set themselves stay their own; an untyped markup has none, so it
 * takes the whole look of its type.
 */
export function setMarkupsTypeMutation(
  ids: readonly string[],
  typeId: string | null,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const markups = typedMarkups(candidate, ids)
    refuseLocked(markups)
    const type = typeId === null ? null : typeById(candidate, typeId)
    if (type && markups.some((markup) => markup.kind !== type.kind))
      refuse(`The type "${type.name}" is not of the selected markups’ kind.`)
    const now = markupCommandTime(options)
    for (const markup of markups) {
      if ((markup.markupTypeId ?? null) === typeId) continue
      if (type) {
        markup.markupTypeId = type.id
        materializeMarkupType(markup, type)
      } else {
        delete markup.markupTypeId
        delete markup.ownStyle
      }
      markup.modifiedAt = now
    }
  }
}

/** Reset to type: the markups' `fields` (every own value for `'all'`) follow their type again. */
export function resetMarkupsToTypeMutation(
  ids: readonly string[],
  fields: readonly PdfMarkupTypeField[] | 'all',
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const markups = typedMarkups(candidate, ids)
    refuseLocked(markups)
    const now = markupCommandTime(options)
    for (const markup of markups) {
      const type = markupTypeOf(candidate, markup)
      if (!type || !markup.ownStyle) continue
      const kept =
        fields === 'all' ? [] : markup.ownStyle.filter((field) => !fields.includes(field))
      if (kept.length === markup.ownStyle.length) continue
      if (kept.length) markup.ownStyle = kept
      else delete markup.ownStyle
      materializeMarkupType(markup, type)
      markup.modifiedAt = now
    }
  }
}

/**
 * Update type to match: the own values of the markups `ids` (of one type, agreeing where several
 * set a value) become their type's, and they follow it again. The type's other followers take the
 * new values where they do not set their own.
 */
export function updateMarkupTypeFromSelectionMutation(
  ids: readonly string[],
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const markups = typedMarkups(candidate, ids)
    refuseLocked(markups)
    const types = new Set(markups.map((markup) => markupTypeOf(candidate, markup)?.id))
    const [typeId] = types
    if (types.size !== 1 || !typeId) refuse('Select markups of one type to update it.')
    const values = new Map<PdfMarkupTypeField, unknown>()
    for (const markup of markups)
      for (const field of ownMarkupFields(markup)) {
        if (!markupTakesTypeField(markup, field)) continue
        const value = markupFieldValue(markup, field)
        if (values.has(field) && JSON.stringify(values.get(field)) !== JSON.stringify(value))
          refuse('The selected markups set different values of their own.')
        values.set(field, value)
      }
    if (!values.size) refuse('The selection has no values of its own.')
    const style: Record<string, unknown> = {}
    const kindStyle: Record<string, unknown> = {}
    const clear: PdfMarkupTypeField[] = []
    const patch: PdfMarkupTypePatch = {}
    for (const [field, value] of values) {
      if (field === 'subject') patch.subject = (value as string) || null
      else if (field === 'labelText') patch.labelText = (value as string) || null
      else if (field === 'labelFont') patch.labelFont = (value as PdfLabelFont | undefined) ?? null
      else if (field === 'pictureColors')
        patch.pictureColors = (value as PdfPictureColors | undefined) ?? null
      else if (value === undefined) clear.push(field)
      else if ((MARKUP_TYPE_KIND_FIELDS as readonly string[]).includes(field))
        kindStyle[field] = value
      else style[field] = value
    }
    if (Object.keys(style).length) patch.style = style as Partial<PdfMarkupStyle>
    if (Object.keys(kindStyle).length) patch.kindStyle = kindStyle as PdfMarkupTypeKindStyle
    if (clear.length) patch.clear = clear
    editMarkupTypeMutation(typeId, patch, options)(candidate, base)
    resetMarkupsToTypeMutation(ids, [...values.keys()], options)(candidate, base)
  }
}

/** How many markups of type `typeId` outside `ids` an update of it reaches. */
export function otherMarkupTypeFollowers(
  document: Pick<PdfDocument, 'records'>,
  typeId: string,
  ids: readonly string[],
): number {
  const selected = new Set(ids)
  return markupTypeFollowers(document, typeId).filter((markup) => !selected.has(markup.id)).length
}

/**
 * Make type from selection (MT4): a new type of the markups' one kind named `name`, with the look
 * of the first of them (every field of its kind), and every one of them following it with no own
 * values.
 */
export function makeMarkupTypeFromSelectionMutation(
  ids: readonly string[],
  name: string,
  options?: AddedOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const markups = typedMarkups(candidate, ids)
    refuseLocked(markups)
    const kind = markups[0].kind as PdfTypedMarkupKind
    if (markups.some((markup) => markup.kind !== kind))
      refuse('Make type from selection needs markups of one kind.')
    const id = markupCommandId(options)
    const values = markupTypeValuesOf(markups[0], markupDefaultSubject(markups[0]))
    const type: PdfMarkupType = {
      id,
      kind,
      name: uniqueTypeName(candidate, kind, name),
      ...structuredClone(values),
    }
    typeList(candidate).push(type)
    const now = markupCommandTime(options)
    for (const markup of markups) {
      markup.markupTypeId = id
      delete markup.ownStyle
      materializeMarkupType(markup, type)
      markup.modifiedAt = now
    }
    options?.onAdded?.(id)
  }
}

/**
 * The document's type of `kind` named `name` (a Tool Chest tool's `typeName`, MT5), added with the
 * look of `sample` when the document has none; `onType` gets its id.
 */
export function ensureMarkupTypeMutation(
  kind: PdfTypedMarkupKind,
  name: string,
  sample: PdfMarkup,
  options: AddedOptions & { onType: (id: string) => void },
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const same = markupTypeByName(candidate.records, kind, name)
    if (same) return options.onType(same.id)
    const id = markupCommandId(options)
    typeList(candidate).push({
      id,
      kind,
      name: uniqueTypeName(candidate, kind, name),
      ...structuredClone(markupTypeValuesOf(sample, markupDefaultSubject(sample))),
    })
    options.onType(id)
  }
}

// ── The funnel step ──────────────────────────────────────────────────────────────────────────

/**
 * `PdfHistory`'s markup type step (see the file's notes), on `candidate` in place:
 *
 * - a `markupTypeId` naming no type of the markup's kind (deleted, pasted, converted to another
 *   kind) is dropped with its `ownStyle`: the markup keeps its look;
 * - a field of a typed markup the command changed, while its type and type id stayed, becomes its
 *   own value (unless it now equals the type's);
 * - every field a typed markup does not own takes its type's value.
 */
export function reconcileMarkupTypes(base: PdfDocument, candidate: PdfDocument): void {
  const types = candidate.records.markupTypes ?? []
  pruneTypeList(candidate)
  let before: Map<string, PdfMarkup> | null = null
  let baseTypes: Map<string, PdfMarkupType> | null = null
  const unchanged = new Map<string, boolean>()
  const typeUnchanged = (type: PdfMarkupType): boolean => {
    let known = unchanged.get(type.id)
    if (known === undefined) {
      baseTypes ??= new Map((base.records.markupTypes ?? []).map((item) => [item.id, item]))
      const old = baseTypes.get(type.id)
      known = !!old && JSON.stringify(old) === JSON.stringify(type)
      unchanged.set(type.id, known)
    }
    return known
  }
  for (const markup of candidate.records.markups) {
    if (markup.markupTypeId === undefined) {
      if (markup.ownStyle) delete markup.ownStyle
      continue
    }
    const type = types.length
      ? markupTypeById(candidate.records, markup.markupTypeId, markup.kind)
      : undefined
    if (!type || !isTypedMarkupKind(markup.kind)) {
      delete markup.markupTypeId
      delete markup.ownStyle
      continue
    }
    if (typeUnchanged(type)) {
      before ??= new Map(base.records.markups.map((item) => [item.id, item]))
      const old = before.get(markup.id)
      if (old && old.markupTypeId === markup.markupTypeId && old !== markup) {
        const own = new Set(markup.ownStyle ?? [])
        for (const field of markupTypeFields(markup.kind)) {
          if (own.has(field)) continue
          const value = markupFieldValue(markup, field)
          if (markupFieldIs(old, field, value)) continue
          if (!markupFieldIs(markup, field, markupTypeValue(type, markup.kind, field)))
            own.add(field)
        }
        if (own.size) markup.ownStyle = markupTypeFields(markup.kind).filter((f) => own.has(f))
      }
    }
    if (markup.ownStyle && !markup.ownStyle.length) delete markup.ownStyle
    materializeMarkupType(markup, type)
  }
}

// ── Markups moved between documents (paste of markups or pages) ──────────────────────────────

/** The types of `document` the typed markups among `markups` follow (for a clipboard). */
export function usedMarkupTypes(
  document: Pick<PdfDocument, 'records'>,
  markups: readonly PdfMarkup[],
): PdfMarkupType[] {
  const used = new Set(markups.flatMap((markup) => markup.markupTypeId ?? []))
  return structuredClone((document.records.markupTypes ?? []).filter((type) => used.has(type.id)))
}

/** What a carried type does when the target has one of its kind and name (MT2, as templates). */
export type PdfMarkupTypeConflict = 'skip' | 'replace' | 'rename'

/**
 * Makes the types the typed markups among `markups` (copies about to be added to `candidate`)
 * follow known to it, in place, inside the same mutation. A type the candidate has (same id) is
 * kept. Otherwise the carried type is matched by kind and name: with `skip` (the default) the
 * target's type takes the markup, with `replace` the target's type takes the carried values, with
 * `rename` the carried type is added under a free name; a carried type with no match is added. A
 * type that was not carried leaves the markup untyped (it keeps its look).
 */
export function adoptMarkupTypes(
  candidate: PdfDocument,
  markups: readonly PdfMarkup[],
  carried: readonly PdfMarkupType[] = [],
  conflict: PdfMarkupTypeConflict = 'skip',
): void {
  const mapped = new Map<string, string | null>()
  const target = (markup: PdfMarkup): string | null => {
    const from = markup.markupTypeId!
    const known = mapped.get(from)
    if (known !== undefined) return known
    let id: string | null = from
    if (!markupTypeById(candidate.records, from)) {
      const copy = carried.find((type) => type.id === from && type.kind === markup.kind)
      const same = copy && markupTypeByName(candidate.records, copy.kind, copy.name)
      if (!copy) id = null
      else if (same && conflict === 'skip') id = same.id
      else if (same && conflict === 'replace') {
        const { id: _id, name: _name, ...values } = structuredClone(copy)
        // What the carried type may leave absent: its absence replaces the target's value.
        delete same.subject
        delete same.kindStyle
        delete same.labelText
        delete same.labelLeader
        delete same.labelFont
        delete same.pictureColors
        Object.assign(same, values)
        id = same.id
      } else
        typeList(candidate).push({
          ...structuredClone(copy),
          name: same ? markupTypeCopyName(candidate, copy.kind, copy.name) : copy.name,
        })
    }
    mapped.set(from, id)
    return id
  }
  for (const markup of markups) {
    if (markup.markupTypeId === undefined) continue
    const id = target(markup)
    if (id === null) {
      delete markup.markupTypeId
      delete markup.ownStyle
    } else markup.markupTypeId = id
  }
}

// ── On a history ─────────────────────────────────────────────────────────────────────────────

export const addPdfMarkupType = (
  history: PdfHistory,
  kind: PdfTypedMarkupKind,
  name: string,
  values?: PdfMarkupTypeValues,
  options?: MarkupCommandOptions,
) =>
  withAdded(history, (onAdded) =>
    addMarkupTypeMutation(kind, name, values, { ...options, onAdded }),
  )

export const duplicatePdfMarkupType = (
  history: PdfHistory,
  id: string,
  name?: string,
  options?: MarkupCommandOptions,
) => withAdded(history, (onAdded) => duplicateMarkupTypeMutation(id, name, { ...options, onAdded }))

export const makePdfMarkupTypeFromSelection = (
  history: PdfHistory,
  ids: readonly string[],
  name: string,
  options?: MarkupCommandOptions,
) =>
  withAdded(history, (onAdded) =>
    makeMarkupTypeFromSelectionMutation(ids, name, { ...options, onAdded }),
  )

export const renamePdfMarkupType = (history: PdfHistory, id: string, name: string) =>
  runPdfCommand(history, renameMarkupTypeMutation(id, name))

export const editPdfMarkupType = (
  history: PdfHistory,
  id: string,
  patch: PdfMarkupTypePatch,
  options?: MarkupCommandOptions,
) => runPdfCommand(history, editMarkupTypeMutation(id, patch, options))

export const deletePdfMarkupType = (history: PdfHistory, id: string) =>
  runPdfCommand(history, deleteMarkupTypeMutation(id))

export const setPdfMarkupsType = (
  history: PdfHistory,
  ids: readonly string[],
  typeId: string | null,
  options?: MarkupCommandOptions,
) => runPdfCommand(history, setMarkupsTypeMutation(ids, typeId, options))

export const resetPdfMarkupsToType = (
  history: PdfHistory,
  ids: readonly string[],
  fields: readonly PdfMarkupTypeField[] | 'all',
  options?: MarkupCommandOptions,
) => runPdfCommand(history, resetMarkupsToTypeMutation(ids, fields, options))
