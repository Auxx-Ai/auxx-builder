/**
 * The Type field of the plain markup tools: the bar of a tool that draws a typed kind shows a Type
 * field ("None" first, then the document's types of the kind by name). The last type per kind is
 * remembered per document and browser (`localStorage`, `auxx-pdf-markup-types` v1); "None" is
 * remembered too, and a remembered type that is gone reads as None. While a type is picked the tool
 * draws with the type's style (`typedMarkupStyles`) and every markup it adds follows the type
 * (`withNewMarkupTypes`): a style value, line end or leader end changed in the bar during the run
 * is the new markups' own value. The tool's remembered untyped style and ends
 * (`auxx-pdf-markup-defaults`) are not written while a type is picked (MT7).
 *
 * The Paint bucket and other tools use the same parts: `markupTypeFieldOptions` lists the types
 * of a kind, `markupStyleForType` (`../commands/markup-types`) resolves the style of a new markup
 * from a type id, and a markup added with `markupTypeId` is written from its type by the funnel.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import { browserStorage, readJson, writeJson } from '../../shell/preference-values'
import type { AppStatusField, StatusField, ToolStatusRow } from '../../shell/ui/tool-status-bar'
import type { PdfDocument } from '../model/document'
import { PDF_LABELED_PLAIN_KINDS } from '../model/label-text'
import { normalLabelFont, takesLabelFont } from '../model/label-font'
import {
  DEFAULT_LEADER_END,
  defaultLineEnds,
  type PdfEndSize,
  type PdfLabelFont,
  type PdfLineEnd,
  type PdfLineEndSizes,
  type PdfLineEnds,
  type PdfMarkup,
  type PdfMarkupKind,
} from '../model/markup'
import {
  isTypedMarkupKind,
  MARKUP_TYPE_STYLE_FIELDS,
  markupFieldIs,
  markupTypeById,
  markupTypeFieldApplies,
  markupTypesOfKind,
  markupTypeStyle,
  markupTypeValue,
  PDF_TYPED_MARKUP_KINDS,
  type PdfMarkupType,
  type PdfMarkupTypeField,
  type PdfTypedMarkupKind,
} from '../model/markup-type'
import type { PdfMarkupStyleDefaults } from '../tools/common'

/** The tool bar's Type field. */
export const MARKUP_TOOL_TYPE_FIELD = 'markup.tool-type'
/** The selection bar's Type field. */
export const MARKUP_TYPE_FIELD = 'markup.typeId'
/** The "None" choice of a Type field (untyped). */
export const NO_MARKUP_TYPE = '__none'

export const PDF_MARKUP_TYPES_KEY = 'auxx-pdf-markup-types'
const VERSION = 1

/**
 * What a remembered type is kept under: a typed kind, or `snapshot` for the Snapshot tool, whose
 * stamps take stamp Types apart from the Stamp tool's.
 */
export type PdfMarkupTypeMemoryKey = PdfTypedMarkupKind | 'snapshot'
export const SNAPSHOT_TYPE_MEMORY_KEY = 'snapshot' satisfies PdfMarkupTypeMemoryKey

const isMemoryKey = (key: string): key is PdfMarkupTypeMemoryKey =>
  key === SNAPSHOT_TYPE_MEMORY_KEY || isTypedMarkupKind(key)

interface StoredMarkupTypes {
  version: typeof VERSION
  /** Document id → kind (or `snapshot`) → type id, or '' for None. */
  documents: Record<string, Partial<Record<PdfMarkupTypeMemoryKey, string>>>
}

const empty = (): StoredMarkupTypes => ({ version: VERSION, documents: {} })

function restore(value: unknown): StoredMarkupTypes {
  const out = empty()
  const stored = value as Partial<StoredMarkupTypes> | null
  if (!stored || stored.version !== VERSION || typeof stored.documents !== 'object') return out
  for (const [documentId, kinds] of Object.entries(stored.documents ?? {})) {
    if (!kinds || typeof kinds !== 'object') continue
    const kept: Partial<Record<PdfMarkupTypeMemoryKey, string>> = {}
    for (const [kind, id] of Object.entries(kinds))
      if (isMemoryKey(kind) && typeof id === 'string') kept[kind] = id
    if (Object.keys(kept).length) out.documents[documentId] = kept
  }
  return out
}

/** Where the tools keep the last type per kind and document. */
export interface PdfMarkupTypeMemory {
  /** The remembered type id; null: None or nothing remembered. */
  read(documentId: string, kind: PdfMarkupTypeMemoryKey): string | null
  write(documentId: string, kind: PdfMarkupTypeMemoryKey, typeId: string | null): void
}

export function storageMarkupTypeMemory(
  storage: () => Pick<Storage, 'getItem' | 'setItem'> = browserStorage,
  key: string = PDF_MARKUP_TYPES_KEY,
): PdfMarkupTypeMemory {
  const load = () => readJson(storage(), key, restore, empty)
  return {
    read: (documentId, kind) => load().documents[documentId]?.[kind] || null,
    write: (documentId, kind, typeId) => {
      const stored = load()
      stored.documents[documentId] = { ...stored.documents[documentId], [kind]: typeId ?? '' }
      writeJson(storage(), key, stored)
    },
  }
}

export const appMarkupTypeMemory: PdfMarkupTypeMemory = storageMarkupTypeMemory()

/**
 * The type a new markup of `kind` takes from `memory`: the remembered one if it exists, else none.
 * `key`: where it is remembered when not under its kind (`SNAPSHOT_TYPE_MEMORY_KEY`).
 */
export function toolMarkupTypeId(
  document: Pick<PdfDocument, 'documentId' | 'records'>,
  kind: PdfMarkupKind,
  memory: PdfMarkupTypeMemory,
  key?: PdfMarkupTypeMemoryKey,
): string | null {
  if (!isTypedMarkupKind(kind)) return null
  const id = memory.read(document.documentId, key ?? kind)
  return id && markupTypeById(document.records, id, kind) ? id : null
}

/**
 * `typeFor` read once for each typed kind: what a render's commits go by. Picking a Type writes the
 * memory before the old run is left, so a read at its last commit would give the next run's type
 * (`recordedRunOptions`: that commit is the old render's), and a None just picked would let the
 * type's style through to the remembered untyped one (MT7).
 */
export function pinnedMarkupTypes(
  typeFor: (kind: PdfMarkupKind) => string | null,
): (kind: PdfMarkupKind) => string | null {
  const types = new Map<PdfMarkupKind, string | null>(
    PDF_TYPED_MARKUP_KINDS.map((kind) => [kind, typeFor(kind)]),
  )
  return (kind) => types.get(kind) ?? null
}

/** The choices of a Type field for `kind`: None, then the document's types by name. */
export function markupTypeFieldOptions(
  document: Pick<PdfDocument, 'records'>,
  kind: PdfTypedMarkupKind,
): { value: string; label: string; tooltip: string }[] {
  return [
    { value: NO_MARKUP_TYPE, label: 'None', tooltip: 'No type: the markup keeps its own style.' },
    ...markupTypesOfKind(document.records, kind).map((type) => ({
      value: type.id,
      label: type.name,
      tooltip: type.name,
    })),
  ]
}

/** A Type field (`as: 'select'`) for `kind` showing `typeId` (null: None). */
export function markupTypeStatusField(
  document: Pick<PdfDocument, 'records'>,
  kind: PdfTypedMarkupKind,
  typeId: string | null,
  field: string = MARKUP_TOOL_TYPE_FIELD,
  extra: { mixed?: boolean; disabled?: boolean } = {},
): StatusField {
  return {
    kind: 'choice',
    field,
    label: 'Type',
    as: 'select',
    value: typeId ?? NO_MARKUP_TYPE,
    options: markupTypeFieldOptions(document, kind),
    ...(extra.mixed ? { mixed: true } : {}),
    ...(extra.disabled ? { disabled: true } : {}),
  } as StatusField
}

/** The type id a Type field's value names (null: None). */
export const markupTypeOfFieldValue = (value: unknown): string | null =>
  typeof value === 'string' && value && value !== NO_MARKUP_TYPE ? value : null

/** `row` with the tool's Type field first in its options row. */
function withMarkupTypeField<X extends AppStatusField, R extends ToolStatusRow<X>>(
  row: R,
  field: StatusField,
): R {
  return {
    ...row,
    row: { ...row.row, fields: [field as StatusField<X>, ...(row.row?.fields ?? [])] },
  }
}

/** `row` with `fields` after its options row's own (the label font of labelled kinds' tools). */
function withTrailingFields<X extends AppStatusField, R extends ToolStatusRow<X>>(
  row: R,
  fields: readonly StatusField<X>[],
): R {
  if (!fields.length) return row
  return { ...row, row: { ...row.row, fields: [...(row.row?.fields ?? []), ...fields] } }
}

/**
 * `row` as the bar of a typed kind's tool shows it (whose test runs this order): the Type first,
 * the tool's own fields, then the Label button of the labelled kinds (TF2), after their style.
 * `labelField` is the app's: it reads the run's label.
 */
export function withMarkupToolFields<X extends AppStatusField, R extends ToolStatusRow<X>>(
  row: R,
  document: Pick<PdfDocument, 'records'>,
  kind: PdfTypedMarkupKind,
  typeId: string | null,
  labelField: (kind: PdfTypedMarkupKind) => StatusField<X>,
): R {
  return withTrailingFields(
    withMarkupTypeField(row, markupTypeStatusField(document, kind, typeId)),
    takesLabelFont(kind) ? [labelField(kind)] : [],
  )
}

/**
 * `base` with the type each kind draws with (`typeFor`; null: untyped): the reads give the type's
 * style, line ends and leader end over the remembered ones (BP5), the writes keep the remembered
 * untyped values as they were (MT7).
 */
export function typedMarkupStyles(
  base: PdfMarkupStyleDefaults,
  document: Pick<PdfDocument, 'records'> | null,
  typeFor: (kind: PdfMarkupKind) => string | null,
): PdfMarkupStyleDefaults {
  const typeOf = (kind: PdfMarkupKind) => {
    const id = document && isTypedMarkupKind(kind) ? typeFor(kind) : null
    return id ? markupTypeById(document!.records, id, kind) : undefined
  }
  return {
    ...base,
    read: (kind) => {
      const type = typeOf(kind)
      return type
        ? markupTypeStyle(type, kind as PdfTypedMarkupKind, base.read(kind))
        : base.read(kind)
    },
    write: (kind, style) => {
      if (!typeOf(kind)) base.write(kind, style)
    },
    readLineEnds: (kind) => {
      const type = typeOf(kind)
      if (type) return markupTypeValue(type, kind, 'lineEnds') as PdfLineEnds
      return base.readLineEnds?.(kind) ?? defaultLineEnds(kind)
    },
    writeLineEnds: (kind, ends) => {
      if (!typeOf(kind)) base.writeLineEnds?.(kind, ends)
    },
    readLeaderEnd: (kind) => {
      const type = typeOf(kind)
      if (type) return markupTypeValue(type, kind, 'leaderEnd') as PdfLineEnd
      return base.readLeaderEnd?.(kind) ?? DEFAULT_LEADER_END
    },
    writeLeaderEnd: (kind, end) => {
      if (!typeOf(kind)) base.writeLeaderEnd?.(kind, end)
    },
    // The ends' sizes go with the ends (ES10).
    readLineEndSizes: (kind) => {
      const type = typeOf(kind)
      if (type) return markupTypeValue(type, kind, 'endSizesMm') as PdfLineEndSizes
      return base.readLineEndSizes?.(kind) ?? [null, null]
    },
    writeLineEndSizes: (kind, sizes) => {
      if (!typeOf(kind)) base.writeLineEndSizes?.(kind, sizes)
    },
    readLeaderEndSize: (kind) => {
      const type = typeOf(kind)
      if (type) return markupTypeValue(type, kind, 'leaderEndSizeMm') as PdfEndSize
      return base.readLeaderEndSize?.(kind) ?? null
    },
    writeLeaderEndSize: (kind, size) => {
      if (!typeOf(kind)) base.writeLeaderEndSize?.(kind, size)
    },
  }
}

/**
 * The kind fields a tool's bar offers over a type's: a text markup's variant, a line's ends and a
 * callout's leader end, and their sizes (ES10). Picking the type restarts the tool on the type's
 * value, so a difference at commit is a change in the bar or a Create Similar source's own value.
 * The other kind fields the tools do not offer: they follow the type.
 */
const TOOL_KIND_FIELDS = [
  'variant',
  'lineEnds',
  'endSizesMm',
  'leaderEnd',
  'leaderEndSizeMm',
] as const satisfies readonly PdfMarkupTypeField[]

/**
 * Whether `markup` can hold its own value of a `TOOL_KIND_FIELDS` field. A box without leaders
 * reads the default leader end, which says nothing: it takes the type's, for a leader added later.
 */
const holdsToolKindField = (markup: PdfMarkup, field: PdfMarkupTypeField): boolean =>
  (field !== 'leaderEnd' && field !== 'leaderEndSizeMm') ||
  ((markup.kind === 'text-box' || markup.kind === 'callout') && markup.geometry.leaders.length > 0)

/**
 * `markup` made a follower of `type` (of its kind): a style value that differs from the type's is
 * its own (MT3), as is a label or a label font that differs (Create Similar, `withNewMarkupLabel`,
 * the bar's label font, `withNewMarkupLabelFont`) or a kind field the tool's bar offers
 * (`TOOL_KIND_FIELDS`); a markup without them takes the type's. The funnel then writes the type's
 * subject and other kind fields.
 */
export function followMarkupType(markup: PdfMarkup, type: PdfMarkupType): void {
  markup.markupTypeId = type.id
  const own: PdfMarkupTypeField[] = MARKUP_TYPE_STYLE_FIELDS.filter(
    (field) =>
      markupTypeFieldApplies(type.kind, field) &&
      !markupFieldIs(markup, field, markupTypeValue(type, type.kind, field)),
  )
  if (
    markup.labelText &&
    markupTypeFieldApplies(type.kind, 'labelText') &&
    !markupFieldIs(markup, 'labelText', markupTypeValue(type, type.kind, 'labelText'))
  )
    own.push('labelText')
  for (const field of TOOL_KIND_FIELDS)
    if (
      markupTypeFieldApplies(type.kind, field) &&
      holdsToolKindField(markup, field) &&
      !markupFieldIs(markup, field, markupTypeValue(type, type.kind, field))
    )
      own.push(field)
  // A label font set in the tool's bar over the type's.
  if (
    markup.labelFont &&
    markupTypeFieldApplies(type.kind, 'labelFont') &&
    !markupFieldIs(markup, 'labelFont', markupTypeValue(type, type.kind, 'labelFont'))
  )
    own.push('labelFont')
  if (own.length) markup.ownStyle = own
}

/**
 * `mutate` with every markup it adds of a kind `typeFor` names a type for made a follower of that
 * type (`followMarkupType`).
 */
export function withNewMarkupTypes(
  mutate: HistoryMutation<PdfDocument>,
  typeFor: (kind: PdfMarkupKind) => string | null,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const result = mutate(candidate, base)
    const before = new Set(base.records.markups.map((markup) => markup.id))
    for (const markup of candidate.records.markups) {
      if (before.has(markup.id) || markup.markupTypeId || !isTypedMarkupKind(markup.kind)) continue
      const id = typeFor(markup.kind)
      const type = id ? markupTypeById(candidate.records, id, markup.kind) : undefined
      if (type) followMarkupType(markup, type)
    }
    return result
  }
}

/**
 * `mutate` with every labelled plain markup it adds given `labelText` (a Create Similar run of a
 * markup with a label, the text in the tool's bar). `mutate` itself without a label, so an empty
 * text clears nothing a type gives.
 */
export function withNewMarkupLabel(
  mutate: HistoryMutation<PdfDocument>,
  labelText: string | undefined,
): HistoryMutation<PdfDocument> {
  if (!labelText) return mutate
  return (candidate, base) => {
    const result = mutate(candidate, base)
    const before = new Set(base.records.markups.map((markup) => markup.id))
    for (const markup of candidate.records.markups)
      if (!before.has(markup.id) && takesPlainLabel(markup.kind)) markup.labelText = labelText
    return result
  }
}

/**
 * `mutate` with every labelled plain markup it adds given the label font `fontFor` names for its
 * kind (the tool bar's label font; undefined: none, the type's or the default).
 */
export function withNewMarkupLabelFont(
  mutate: HistoryMutation<PdfDocument>,
  fontFor: (kind: PdfMarkupKind) => PdfLabelFont | undefined,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const result = mutate(candidate, base)
    const before = new Set(base.records.markups.map((markup) => markup.id))
    for (const markup of candidate.records.markups) {
      if (before.has(markup.id) || !takesPlainLabel(markup.kind)) continue
      const font = normalLabelFont(fontFor(markup.kind))
      if (font) markup.labelFont = font
    }
    return result
  }
}

const takesPlainLabel = (kind: PdfMarkupKind): boolean =>
  (PDF_LABELED_PLAIN_KINDS as readonly string[]).includes(kind)
