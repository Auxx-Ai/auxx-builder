/**
 * The model of the PDF Types dialog: the sidebar's rows (one per typed markup kind under
 * **Markups**, one per measurement kind under **Measurements**, each with its type count, 0
 * included), what a request opens on (a group, a kind, a type drilled into; or nothing checked once
 * the root crumb cleared it, TD15), and the search across every kind. Pure: the dialog
 * (`types-dialog.tsx`) draws it.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import {
  addMarkupTypeMutation,
  duplicateMarkupTypeMutation,
  freeMarkupTypeName,
} from '../commands/markup-types'
import {
  addMeasurementTypeMutation,
  duplicateMeasurementTypeMutation,
  measurementTypeCopyName,
  measurementTypesOfKind,
} from '../commands/measurement-types'
import type { PdfDocument } from '../model/document'
import { PDF_MEASUREMENT_KINDS, type PdfMeasurementKind } from '../model/measurement'
import {
  isTypedMarkupKind,
  markupTypesOfKind,
  PDF_TYPED_MARKUP_KINDS,
  type PdfMarkupType,
  type PdfTypedMarkupKind,
  TYPED_MARKUP_KIND_LABELS,
} from '../model/markup-type'
import type { PdfMeasurementType } from '../model/measurement-type'
import { MEASUREMENT_KIND_LABELS, measurementTypeTree } from '../measure/type-fields'
import { markupTypeTree } from '../markup-types/type-fields'

/** The dialog's two sidebar groups (TD4). */
export type PdfTypesGroup = 'markups' | 'measurements'

export const PDF_TYPES_GROUP_LABELS: Readonly<Record<PdfTypesGroup, string>> = Object.freeze({
  markups: 'Markups',
  measurements: 'Measurements',
})

/** A sidebar row: the kind, with its group in the key (`markup:cloud`, `measure:measure-area`). */
export type PdfTypesKey = `markup:${PdfTypedMarkupKind}` | `measure:${PdfMeasurementKind}`

/** What the dialog opens on (Markup › Markup types…, Measure › Measurement types…, `TY`, Edit type). */
export interface PdfTypesDialogRequest {
  /** The group whose first kind is checked when neither `kind` nor `typeId` says. */
  group?: PdfTypesGroup
  /** The kind checked in the sidebar. */
  kind?: PdfTypedMarkupKind | PdfMeasurementKind
  /** The type drilled into (its kind checked); one just made may arrive a render later. */
  typeId?: string
  /**
   * The selected markups the dialog was opened from (`TY`, Edit type; TD30, TD31): Create on a new
   * or duplicated type switches those that can take it. Absent (menus, the ribbon): Create only
   * makes the type.
   */
  markupIds?: readonly string[]
}

/** One kind of the dialog: its key, group, name and types. */
export type PdfTypesKind =
  | {
      key: PdfTypesKey
      group: 'markups'
      kind: PdfTypedMarkupKind
      label: string
      types: PdfMarkupType[]
    }
  | {
      key: PdfTypesKey
      group: 'measurements'
      kind: PdfMeasurementKind
      label: string
      types: PdfMeasurementType[]
    }

export const typesKeyOfKind = (kind: PdfTypedMarkupKind | PdfMeasurementKind): PdfTypesKey =>
  isTypedMarkupKind(kind) ? `markup:${kind}` : `measure:${kind}`

/** The kind of a sidebar key. */
export function typesKindOfKey(key: PdfTypesKey): PdfTypedMarkupKind | PdfMeasurementKind {
  return key.slice(key.indexOf(':') + 1) as PdfTypedMarkupKind | PdfMeasurementKind
}

/** Every kind in sidebar order, each with its types (none too: TD14, MT7 seeds no markup type). */
export function pdfTypesKinds(document: PdfDocument): PdfTypesKind[] {
  return [
    ...PDF_TYPED_MARKUP_KINDS.map(
      (kind): PdfTypesKind => ({
        key: `markup:${kind}`,
        group: 'markups',
        kind,
        label: TYPED_MARKUP_KIND_LABELS[kind],
        types: markupTypesOfKind(document.records, kind),
      }),
    ),
    ...PDF_MEASUREMENT_KINDS.map(
      (kind): PdfTypesKind => ({
        key: `measure:${kind}`,
        group: 'measurements',
        kind,
        label: MEASUREMENT_KIND_LABELS[kind],
        types: measurementTypesOfKind(document, kind),
      }),
    ),
  ]
}

/** The key of type `typeId`'s kind, or null when the document has no such type. */
export function typesKeyOfType(document: PdfDocument, typeId: string): PdfTypesKey | null {
  const markup = (document.records.markupTypes ?? []).find((type) => type.id === typeId)
  if (markup) return `markup:${markup.kind}`
  const measure = document.records.measurementTypes.find((type) => type.id === typeId)
  return measure ? `measure:${measure.kind}` : null
}

/**
 * The selected markups that can take a type of `kind` (TD30): those still in the document (an Undo
 * may have removed some) of that kind (a markup type's markups, a measurement type's measurements,
 * a condition's takeoff measurements), unlocked; `locked`: how many of that kind are left out
 * because they are locked (a locked markup refuses a type change).
 */
export interface PdfTypeSelection {
  ids: string[]
  locked: number
}

export function typeSelection(
  document: Pick<PdfDocument, 'records'>,
  markupIds: readonly string[] | undefined,
  kind: string,
): PdfTypeSelection {
  if (!markupIds?.length) return { ids: [], locked: 0 }
  const wanted = new Set(markupIds)
  const ids: string[] = []
  let locked = 0
  for (const markup of document.records.markups) {
    if (!wanted.has(markup.id) || markup.kind !== kind) continue
    if (markup.locked) locked++
    else ids.push(markup.id)
  }
  return { ids, locked }
}

/** "cloud" / "clouds", "text box" / "text boxes"; a measurement kind: "area measurement(s)". */
function selectionNoun(kind: string, count: number): string {
  if (isTypedMarkupKind(kind)) {
    const label = TYPED_MARKUP_KIND_LABELS[kind].toLowerCase()
    return count === 1 ? label : /(s|x)$/.test(label) ? `${label}es` : `${label}s`
  }
  const label = (MEASUREMENT_KIND_LABELS[kind as PdfMeasurementKind] ?? 'measurement').toLowerCase()
  return `${label} measurement${count === 1 ? '' : 's'}`
}

/**
 * The note of a draft page (TD28): what Create does with the selection, as "Creates a new type; 3
 * selected clouds switch to it." Without a selection that can take it: "Creates a new type." (or
 * condition); locked ones are named as left out.
 */
export function typeSelectionNote(
  selection: PdfTypeSelection,
  kind: string,
  what: 'type' | 'condition',
): string {
  const count = selection.ids.length
  const switched = count
    ? `; ${count} selected ${selectionNoun(kind, count)} switch${count === 1 ? 'es' : ''} to it`
    : ''
  const n = selection.locked
  const kept = n
    ? ` ${n} locked ${selectionNoun(kind, n)} ${n === 1 ? 'keeps its' : 'keep their'} type.`
    : ''
  return `Creates a new ${what}${switched}.${kept}`
}

/** A copy of `document` whose type list holds `draft` (a draft page's fields read it). */
export function documentWithDraft(
  document: PdfDocument,
  draft: PdfMarkupType | PdfMeasurementType,
): PdfDocument {
  const records = document.records
  return isTypedMarkupKind(draft.kind)
    ? {
        ...document,
        records: {
          ...records,
          markupTypes: [...(records.markupTypes ?? []), draft as PdfMarkupType],
        },
      }
    : {
        ...document,
        records: {
          ...records,
          measurementTypes: [...records.measurementTypes, draft as PdfMeasurementType],
        },
      }
}

/** The type `mutate` adds to a scratch copy of `document`, or null when it refuses. */
function scratchAdded<T extends PdfMarkupType | PdfMeasurementType>(
  document: PdfDocument,
  make: (onAdded: (id: string) => void) => HistoryMutation<PdfDocument>,
): T | null {
  const scratch: PdfDocument = {
    ...document,
    records: {
      ...document.records,
      ...(document.records.markupTypes ? { markupTypes: [...document.records.markupTypes] } : {}),
      measurementTypes: [...document.records.measurementTypes],
    },
  }
  let id = ''
  try {
    make((added) => (id = added))(scratch, document)
  } catch {
    return null
  }
  const found =
    (scratch.records.markupTypes ?? []).find((type) => type.id === id) ??
    scratch.records.measurementTypes.find((type) => type.id === id)
  return (found as T | undefined) ?? null
}

/**
 * A New type draft of `kind` (TD27, not a takeoff kind): the kind's defaults in the first swatch no
 * type of the kind uses (TD19), named "<Kind> type" or the next free copy of it; not in the document
 * until Create.
 */
export function newTypeDraft(
  document: PdfDocument,
  kind: PdfTypedMarkupKind | PdfMeasurementKind,
): PdfMarkupType | PdfMeasurementType | null {
  if (isTypedMarkupKind(kind)) {
    const name = freeMarkupTypeName(document, kind, `${TYPED_MARKUP_KIND_LABELS[kind]} type`)
    return scratchAdded(document, (onAdded) =>
      addMarkupTypeMutation(kind, name, undefined, { onAdded }),
    )
  }
  const base = `${MEASUREMENT_KIND_LABELS[kind]} type`
  const taken = measurementTypesOfKind(document, kind).some(
    (each) => each.name.toLowerCase() === base.toLowerCase(),
  )
  const name = taken ? measurementTypeCopyName(document, kind, base) : base
  return scratchAdded(document, (onAdded) => addMeasurementTypeMutation(kind, name, { onAdded }))
}

/** A Duplicate draft of type `typeId` (TD26): its values under the next free "<name> <n>". */
export function duplicateTypeDraft(
  document: PdfDocument,
  typeId: string,
): PdfMarkupType | PdfMeasurementType | null {
  const markup = (document.records.markupTypes ?? []).some((type) => type.id === typeId)
  return scratchAdded(document, (onAdded) =>
    markup
      ? duplicateMarkupTypeMutation(typeId, undefined, { onAdded })
      : duplicateMeasurementTypeMutation(typeId, undefined, { onAdded }),
  )
}

/**
 * Runs a type page's edit on the draft (TD27): `mutate` (a rename or an edit of the draft's id) on a
 * copy of the document holding it; the edited draft, or the refusal.
 */
export function editTypeDraft<T extends PdfMarkupType | PdfMeasurementType>(
  document: PdfDocument,
  draft: T,
  mutate: HistoryMutation<PdfDocument>,
): { draft: T } | { error: string } {
  const scratch = documentWithDraft(document, structuredClone(draft))
  try {
    mutate(scratch, scratch)
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'The edit was refused.' }
  }
  const edited =
    (scratch.records.markupTypes ?? []).find((type) => type.id === draft.id) ??
    scratch.records.measurementTypes.find((type) => type.id === draft.id)
  return edited ? { draft: edited as T } : { error: 'The draft type is gone.' }
}

/** The group's first kind: a markup kind with types first (Pen otherwise), Linear dimension. */
export function defaultTypesKey(document: PdfDocument, group: PdfTypesGroup): PdfTypesKey {
  if (group === 'measurements') return `measure:${PDF_MEASUREMENT_KINDS[0]}`
  const kind =
    PDF_TYPED_MARKUP_KINDS.find((each) => markupTypesOfKind(document.records, each).length) ??
    PDF_TYPED_MARKUP_KINDS[0]
  return `markup:${kind}`
}

/**
 * The sidebar's pick: a kind, `'none'` (the root crumb cleared it, TD15) or null (nothing picked
 * yet: the request says).
 */
export type PdfTypesPick = PdfTypesKey | 'none' | null

/**
 * The checked kind (TD6): the one picked in the sidebar, else the drilled type's, else the
 * request's kind, else its group's first; null when the root crumb cleared the selection (TD15),
 * the pane then showing its empty template (TD16).
 */
export function checkedTypesKey(
  document: PdfDocument,
  request: PdfTypesDialogRequest,
  picked: PdfTypesPick,
  typeId: string | null,
): PdfTypesKey | null {
  if (picked === 'none') return typeId ? typesKeyOfType(document, typeId) : null
  return (
    picked ??
    (typeId ? typesKeyOfType(document, typeId) : null) ??
    (request.kind ? typesKeyOfKind(request.kind) : null) ??
    defaultTypesKey(document, request.group ?? 'markups')
  )
}

/**
 * The search across every kind (TD10): the kinds with a type whose name matches, or whose own name
 * matches (then every type of it), in sidebar order; a kind with no type left is not listed.
 */
export function pdfTypesSearch(document: PdfDocument, query: string): PdfTypesKind[] {
  if (!query.trim()) return []
  return [
    ...markupTypeTree(document, query).map(
      ({ kind, types }): PdfTypesKind => ({
        key: `markup:${kind}`,
        group: 'markups',
        kind,
        label: TYPED_MARKUP_KIND_LABELS[kind],
        types,
      }),
    ),
    ...measurementTypeTree(document, query).map(
      ({ kind, types }): PdfTypesKind => ({
        key: `measure:${kind}`,
        group: 'measurements',
        kind,
        label: MEASUREMENT_KIND_LABELS[kind],
        types,
      }),
    ),
  ].filter((entry) => entry.types.length > 0)
}
