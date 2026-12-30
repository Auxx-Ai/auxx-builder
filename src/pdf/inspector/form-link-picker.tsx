/**
 * The **Value from** picker of a form field (Value; `FA-j`): a select of the source (Typed,
 * Document, Takeoff, Summary, Set) and, under it, the source's own choices (the document item; the
 * condition, its quantity and an optional zone; the Summary view), then what the field shows now or
 * why the link gives nothing. The Inspector's Value section (`FA-e`) hosts it; it holds no state of
 * the document and writes through `onChange` (one undo step there), which answers a refusal or
 * null.
 */
import { conditionQuantityDefs } from '../measure/condition-quantities'
import type { PdfDocument } from '../model/document'
import {
  PDF_FIELD_DOCUMENT_ITEMS,
  type PdfFieldDocumentItem,
  type PdfFieldLink,
} from '../model/owned-form'
import { isTakeoffKind, type PdfTakeoffQuantityNumber } from '../model/takeoff'
import { FORM_LINK_DOCUMENT_LABELS, linkZoneField } from '../forms/links'
import { zoneFirstChoice } from '../takeoff/zone-choices'
import { type PdfFieldOption, PdfOutputRow, PdfSelectField } from './fields'

/** The picker's source choice. */
export type FormLinkSourceChoice = 'typed' | 'document' | 'takeoff' | 'summary-view' | 'set'

export const FORM_LINK_SOURCE_LABELS: Readonly<Record<FormLinkSourceChoice, string>> =
  Object.freeze({
    typed: 'Typed',
    document: 'Document',
    takeoff: 'Takeoff',
    'summary-view': 'Summary view',
    set: 'Project',
  })

const NO_ZONE = ''
const zoneKey = (fieldId: string, name: string) => JSON.stringify([fieldId, name])

/**
 * The choices the picker offers in `document` (pure, for tests and the Inspector): a zone value is
 * each choice value a zone gives, "Field · Value".
 */
export function formLinkChoices(document: Pick<PdfDocument, 'records'>) {
  const conditions = document.records.measurementTypes.filter((type) => isTakeoffKind(type.kind))
  const fields = new Map(
    (document.records.fields ?? [])
      .filter((field) => field.kind === 'choice')
      .map((field) => [field.id, field]),
  )
  const zones = new Map<string, { fieldId: string; name: string; label: string }>()
  for (const markup of document.records.markups)
    if (markup.kind === 'zone')
      for (const [fieldId, value] of Object.entries(markup.zoneFields ?? {})) {
        const field = fields.get(fieldId)
        if (!field) continue
        for (const name of Array.isArray(value) ? value : [value]) {
          if (typeof name !== 'string' || !name) continue
          const key = zoneKey(fieldId, name)
          if (!zones.has(key)) zones.set(key, { fieldId, name, label: `${field.name} · ${name}` })
        }
      }
  return {
    conditions,
    quantities: (typeId: string) => {
      const type = conditions.find((candidate) => candidate.id === typeId)
      return type ? conditionQuantityDefs(type) : []
    },
    zones: [...zones.entries()]
      .map(([key, zone]) => ({ key, ...zone }))
      .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })),
    views: document.records.takeoffViews,
  }
}

/**
 * The link a new source choice starts with (the first condition, Quantity 1; the first view), or
 * the refusal when the document has nothing to link to; null for Typed.
 */
export function formLinkForSource(
  document: Pick<PdfDocument, 'records'>,
  source: FormLinkSourceChoice,
): PdfFieldLink | null | string {
  const choices = formLinkChoices(document)
  switch (source) {
    case 'typed':
      return null
    case 'document':
      return { source: 'document', item: 'page-label' }
    case 'set':
      return { source: 'set' }
    case 'takeoff': {
      const first = choices.conditions[0]
      if (!first) return 'The document has no takeoff conditions.'
      const quantity = choices.quantities(first.id)[0]?.number ?? 1
      return { source: 'takeoff', measurementTypeId: first.id, quantity }
    }
    case 'summary-view': {
      const first = choices.views[0]
      if (!first) return 'The document has no saved Summary views.'
      return { source: 'summary-view', viewId: first.id }
    }
  }
}

export interface FormLinkPickerProps {
  document: Pick<PdfDocument, 'records'>
  /** The field's link; undefined: Typed. */
  link: PdfFieldLink | undefined
  /** The selected fields' links differ. */
  mixed?: boolean
  disabled?: boolean
  /** The field cannot hold a value (signature, button), or has a calculation: Typed only. */
  typedOnly?: string
  /** What the field shows now (the resolved value as text), for the Shows row. */
  shown?: string
  /** Why the link gives nothing (`ResolvedFormLink.unresolved`). */
  unresolved?: string
  /** The document is a member of the active Set (FA36): said under the Set choice. */
  inSet?: boolean
  /** Writes the new link (null: Typed); the refusal, or null. */
  onChange(link: PdfFieldLink | null): string | null
}

const one = <V,>(value: V, mixed = false) => ({ value, mixed })

export function FormLinkPicker({
  document,
  link,
  mixed = false,
  disabled = false,
  typedOnly,
  shown,
  unresolved,
  inSet = false,
  onChange,
}: FormLinkPickerProps) {
  const choices = formLinkChoices(document)
  const source: FormLinkSourceChoice = link?.source ?? 'typed'
  const sources = (Object.keys(FORM_LINK_SOURCE_LABELS) as FormLinkSourceChoice[]).map(
    (value): PdfFieldOption<FormLinkSourceChoice> => ({
      value,
      label: FORM_LINK_SOURCE_LABELS[value],
    }),
  )
  return (
    <>
      <PdfSelectField
        label="Value from"
        description={
          typedOnly ??
          (source === 'set'
            ? inSet
              ? 'Shows and writes the value of this name in the project, in every member.'
              : 'Outside its project this document shows its own last value.'
            : source === 'typed'
              ? 'The value is typed in the field.'
              : 'A linked field is read-only and updates by itself.')
        }
        state={one(source, mixed)}
        options={sources}
        disabled={disabled || !!typedOnly}
        onCommit={(next) => {
          const created = formLinkForSource(document, next)
          return typeof created === 'string' ? created : onChange(created)
        }}
      />
      {!mixed && link?.source === 'document' && (
        <PdfSelectField
          label="Document item"
          description={
            ['page-label', 'sheet-name', 'sheet-number', 'page-number'].includes(link.item)
              ? 'Each widget shows its own page’s value.'
              : undefined
          }
          state={one<PdfFieldDocumentItem>(link.item)}
          options={PDF_FIELD_DOCUMENT_ITEMS.map((item) => ({
            value: item,
            label: FORM_LINK_DOCUMENT_LABELS[item],
          }))}
          disabled={disabled}
          onCommit={(item) => onChange({ source: 'document', item })}
        />
      )}
      {!mixed && link?.source === 'takeoff' && (
        <>
          <PdfSelectField
            label="Condition"
            state={one(link.measurementTypeId)}
            options={choices.conditions.map((type) => ({ value: type.id, label: type.name }))}
            disabled={disabled}
            onCommit={(measurementTypeId) => {
              const numbers = choices.quantities(measurementTypeId).map((q) => q.number)
              const quantity = numbers.includes(link.quantity) ? link.quantity : (numbers[0] ?? 1)
              return onChange({ ...link, measurementTypeId, quantity })
            }}
          />
          <PdfSelectField
            label="Quantity"
            state={one(String(link.quantity))}
            options={choices.quantities(link.measurementTypeId).map((q) => ({
              value: String(q.number),
              label: `Quantity ${q.number} · ${q.label}`,
            }))}
            disabled={disabled}
            onCommit={(number) =>
              onChange({ ...link, quantity: Number(number) as PdfTakeoffQuantityNumber })
            }
          />
          <PdfSelectField
            label="Zone"
            description="Only the parts of its objects inside this zone."
            state={one(
              linkZoneField(link)
                ? zoneKey(linkZoneField(link)!.fieldId, linkZoneField(link)!.value)
                : link.zoneId !== undefined
                  ? (zoneKeyOfId(document, link.zoneId) ?? NO_ZONE)
                  : NO_ZONE,
            )}
            options={[
              { value: NO_ZONE, label: 'All zones' },
              ...choices.zones.map((zone) => ({ value: zone.key, label: zone.label })),
            ]}
            disabled={disabled}
            onCommit={(key) => {
              const { zone: _zone, zoneField: _zoneField, zoneId: _zoneId, ...rest } = link
              const zone = choices.zones.find((candidate) => candidate.key === key)
              return onChange(
                zone ? { ...rest, zoneField: { fieldId: zone.fieldId, value: zone.name } } : rest,
              )
            }}
          />
        </>
      )}
      {!mixed && link?.source === 'summary-view' && (
        <PdfSelectField
          label="Summary view"
          description="The view's Total line."
          state={one(link.viewId)}
          options={choices.views.map((view) => ({ value: view.id, label: view.name }))}
          disabled={disabled}
          onCommit={(viewId) => onChange({ source: 'summary-view', viewId })}
        />
      )}
      {!mixed && link && (unresolved || shown !== undefined) && (
        <PdfOutputRow
          label="Shows"
          value={unresolved ? 'Not found' : (shown ?? '')}
          {...(unresolved ? { description: unresolved } : {})}
        />
      )}
    </>
  )
}

const zoneKeyOfId = (document: Pick<PdfDocument, 'records'>, zoneId: string): string | null => {
  const markup = document.records.markups.find((m) => m.id === zoneId)
  if (markup?.kind !== 'zone') return null
  // A zone named by id (before the zone links by value): its first choice value in field order.
  const first = zoneFirstChoice(document, markup)
  return first ? zoneKey(first.fieldId, first.value) : null
}
