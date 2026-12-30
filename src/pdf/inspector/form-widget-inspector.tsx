/**
 * The Inspector for field boxes selected in Edit form (`FA-e`): the header (kind icon, the field's
 * name typed in place, the padlock) and the sections General, Appearance, the kind's own (Text;
 * Checkbox and radio; Dropdown and list box with the options table; Signature; Button), Format and
 * Value. A multi-selection edits shared values, a row reading Mixed where the boxes differ.
 *
 * Every change is a queued session command (`run`, `session-commands.ts`), one undo step of the
 * session. The app fills the slots: **Value from** (`FA-j`'s `FormLinkPicker`, `valueFrom`), Format's
 * live sample (`FA-f`'s `formatSample`) and the Button section (`FA-k`'s `FormButtonSection`, with
 * `pages` and `chooseButtonImage`).
 */
import {
  CalendarDays,
  CircleDot,
  GripVertical,
  Hash,
  List,
  Lock,
  LockOpen,
  Plus,
  RectangleHorizontal,
  Signature,
  SquareCheck,
  SquareChevronDown,
  TextCursorInput,
  Trash2,
  type LucideIcon,
} from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import { IconButton } from '../../ui/components/icon-button'
import { InspectorSection } from '../../ui/inspector-section'
import { useCommittedText } from '../../ui/use-committed-text'
import type { PdfDocumentForm, PdfDocumentPageWidget } from '../forms/document-form'
import {
  fieldPatchCommand,
  type FormSessionCommand,
  widgetPatchCommand,
} from '../forms/authoring/session-commands'
import {
  PDF_FIELD_DATE_PATTERNS,
  PDF_FIELD_SEPARATOR_LABELS,
  PDF_FIELD_TIME_PATTERNS,
} from '../forms/formats'
import type { PdfPage } from '../model/document'
import {
  PDF_FIELD_NEGATIVE_STYLES,
  PDF_FIELD_NUMBER_SEPARATORS,
  PDF_FIELD_SPECIAL_FORMATS,
  PDF_FORM_BORDER_STYLES,
  PDF_FORM_CHECK_STYLES,
  PDF_FORM_FONTS,
  PDF_FORM_TEXT_ALIGNS,
  type PdfFieldFormat,
  type PdfFieldRange,
  type PdfFormButton,
  type PdfFormChoiceOption,
  type PdfFormFieldKind,
  type PdfFormFieldRecord,
  type PdfFormWidgetRotation,
  FORM_CALCULATION_SYNTAX,
} from '../model/owned-form'
import {
  PdfCheckboxField,
  PdfColorField,
  type PdfFieldOption,
  PdfNumberField,
  PdfOutputRow,
  PdfSelectField,
  PdfTextField,
} from './fields'
import { FormButtonSection } from './form-button-section'
import { PdfFormulaField } from './formula-field-row'
import {
  calculationEntryError,
  formCalculationCheck,
  formCalculationTokens,
  defaultFormat,
  defaultValueText,
  FORMAT_KINDS,
  type FormatKind,
  fieldRecordOf,
  selectedFormFields,
  selectedFormWidgets,
  sharedKind,
  sharedValue,
  widgetStyleOf,
} from './form-widget-fields'
import { picturedOptions } from './pictured-options'

/** What the Inspector needs of the session (the app gives it while Edit form runs). */
export interface PdfFormWidgetInspectorPort {
  form: PdfDocumentForm
  widgetIds: readonly string[]
  /** Runs a command in the session; the refusal, or null. */
  run(build: FormSessionCommand['build']): string | null
  /** Renames the field of a box (FA20: the app confirms a name of another kind first). */
  rename(widgetId: string, name: string): string | null
  /** `FA-j`'s **Value from** picker for the fields; absent: Typed only. */
  valueFrom?: (fieldIds: readonly string[]) => ReactNode
  /** `FA-f`'s live sample of a format ("1,234.50 USD"); absent: none shown. */
  formatSample?: (format: PdfFieldFormat) => string
  /** The document's pages (a button's Go to page, `FA-k`); absent: no Button section controls. */
  pages?: readonly Pick<PdfPage, 'id' | 'label'>[]
  /** A button's Choose image… (`FA-k`): the host picks an image and writes it on the fields. */
  chooseButtonImage?: (fieldIds: readonly string[]) => void
  readOnly?: boolean
}

export const FORM_KIND_ICONS: Record<PdfFormFieldKind, LucideIcon> = {
  text: TextCursorInput,
  checkbox: SquareCheck,
  radio: CircleDot,
  dropdown: SquareChevronDown,
  listbox: List,
  signature: Signature,
  button: RectangleHorizontal,
}

export const FORM_KIND_LABELS: Record<PdfFormFieldKind, string> = {
  text: 'Text field',
  checkbox: 'Checkbox',
  radio: 'Radio button',
  dropdown: 'Dropdown',
  listbox: 'List box',
  signature: 'Signature field',
  button: 'Button',
}

/** The kind icon of a text field with a date or number format. */
const iconOf = (entry: PdfDocumentPageWidget): LucideIcon =>
  entry.field.kind === 'text' && entry.field.format?.kind === 'date'
    ? CalendarDays
    : entry.field.kind === 'text' && entry.field.format?.kind === 'number'
      ? Hash
      : FORM_KIND_ICONS[entry.field.kind]

/** The header's title (the dock panel's accessible name). */
export function pdfFormWidgetTitle(form: PdfDocumentForm, widgetIds: readonly string[]): string {
  const entries = selectedFormWidgets(form, widgetIds)
  if (entries.length === 1) return entries[0].field.name
  return `${entries.length} form fields`
}

/** The header's kind icon and the field's name typed in place (one field only). */
export function PdfFormWidgetHeaderName({ port }: { port: PdfFormWidgetInspectorPort }) {
  const entries = selectedFormWidgets(port.form, port.widgetIds)
  const fields = selectedFormFields(entries)
  if (!entries.length) return null
  const Icon = iconOf(entries[0])
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1">
      <Icon aria-label={FORM_KIND_LABELS[entries[0].field.kind]} className="size-4 shrink-0" />
      {fields.length === 1 && (
        <NameInput
          key={`${entries[0].widget.id}:${fields[0].name}`}
          value={fields[0].name}
          disabled={!!port.readOnly || entries.some((e) => e.widget.locked)}
          apply={(text) => port.rename(entries[0].widget.id, text)}
        />
      )}
    </div>
  )
}

function NameInput({
  value,
  disabled,
  apply,
}: {
  value: string
  disabled: boolean
  apply: (text: string) => string | null
}) {
  const field = useCommittedText({
    value,
    apply: (text) => (text.trim() === value ? null : apply(text)),
    enter: { preventDefault: true, commit: false, blur: true },
    escape: { preventDefault: true, stopPropagation: true },
    ignoreComposing: true,
    clearErrorOnChange: true,
  })
  return (
    <input
      aria-label="Field name"
      aria-invalid={!!field.error}
      title={field.error ?? 'Field name'}
      disabled={disabled}
      className="h-7 w-full min-w-0 rounded bg-transparent px-1 text-xs font-semibold tracking-wide outline-none hover:bg-accent focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring aria-invalid:ring-1 aria-invalid:ring-destructive"
      {...field.inputProps}
    />
  )
}

/** The padlock: locks the boxes, or unlocks them while one is locked. */
export function PdfFormWidgetLockButton({ port }: { port: PdfFormWidgetInspectorPort }) {
  const entries = selectedFormWidgets(port.form, port.widgetIds)
  const locked = entries.some((entry) => entry.widget.locked)
  return (
    <IconButton
      size="icon-xs"
      variant="ghost"
      label={locked ? 'Unlock' : 'Lock'}
      aria-pressed={locked}
      disabled={!entries.length || !!port.readOnly}
      className="aria-pressed:bg-primary-200"
      onClick={() => port.run(widgetPatchCommand(port.widgetIds, { locked: !locked }))}
    >
      {locked ? <Lock /> : <LockOpen />}
    </IconButton>
  )
}

const FONT_LABELS: Record<string, string> = {
  helvetica: 'Helvetica',
  times: 'Times',
  courier: 'Courier',
  inter: 'Inter',
}
const SIZES = ['auto', '6', '7', '8', '9', '10', '11', '12', '14', '16', '18', '20', '22', '24']
const BORDER_LABELS: Record<string, string> = {
  solid: 'Solid',
  dashed: 'Dashed',
  beveled: 'Beveled',
  inset: 'Inset',
  underline: 'Underline',
}
const CHECK_LABELS: Record<string, string> = {
  check: 'Check',
  circle: 'Circle',
  cross: 'Cross',
  square: 'Square',
  star: 'Star',
  diamond: 'Diamond',
}
const FORMAT_LABELS: Record<FormatKind, string> = {
  none: 'None',
  number: 'Number',
  percent: 'Percent',
  date: 'Date',
  time: 'Time',
  special: 'Special',
}
const NEGATIVE_LABELS: Record<string, string> = {
  minus: '-1,234.50',
  red: 'Red',
  parentheses: '(1,234.50)',
  'red-parentheses': 'Red (1,234.50)',
}
const SPECIAL_LABELS: Record<string, string> = {
  zip: 'ZIP code',
  zip4: 'ZIP + 4',
  phone: 'Phone number',
  ssn: 'Social Security number',
}

const options = <V extends string>(
  values: readonly V[],
  labels: Record<string, string>,
): PdfFieldOption<V>[] => values.map((value) => ({ value, label: labels[value] ?? value }))

/** The Inspector's sections for the selected boxes. */
export function PdfFormWidgetInspector({ port }: { port: PdfFormWidgetInspectorPort }) {
  const entries = selectedFormWidgets(port.form, port.widgetIds)
  const fields = selectedFormFields(entries)
  if (!entries.length) return null
  const records = fields.map(fieldRecordOf)
  const kind = sharedKind(fields)
  const disabled = !!port.readOnly || entries.some((entry) => entry.widget.locked)
  const ids = port.widgetIds
  const field = (patch: Parameters<typeof fieldPatchCommand>[1]) =>
    port.run(fieldPatchCommand(ids, patch))
  const widget = (patch: Parameters<typeof widgetPatchCommand>[1]) =>
    port.run(widgetPatchCommand(ids, patch))
  const styles = entries.map(widgetStyleOf)
  const one = fields.length === 1
  const textish = fields.every((f) => f.kind === 'text')
  const noText = fields.some(
    (f) => f.kind === 'checkbox' || f.kind === 'radio' || f.kind === 'signature',
  )
  return (
    <div data-pdf-form-inspector="">
      <InspectorSection title="General">
        {one ? (
          <PdfTextField
            label="Name"
            state={{ value: fields[0].name, mixed: false }}
            disabled={disabled}
            onCommit={(name) => port.rename(entries[0].widget.id, name)}
          />
        ) : (
          <PdfOutputRow label="Name" value={`${fields.length} fields`} />
        )}
        <PdfTextField
          label="Tooltip"
          state={sharedValue(records, (r) => r.tooltip ?? '')}
          disabled={disabled}
          onCommit={(tooltip) => field({ tooltip: tooltip || undefined })}
        />
        {!fields.every((f) => f.kind === 'button') && (
          <PdfCheckboxField
            label="Required"
            state={sharedValue(records, (r) => !!r.required)}
            disabled={disabled}
            onCommit={(on) => field({ required: on || undefined })}
          />
        )}
        <PdfCheckboxField
          label="Read-only"
          state={sharedValue(records, (r) => !!r.readOnly)}
          disabled={disabled}
          onCommit={(on) => field({ readOnly: on || undefined })}
        />
        <PdfCheckboxField
          label="Exclude from export"
          description="Left out when the form's data is exported."
          state={sharedValue(records, (r) => !!r.noExport)}
          disabled={disabled}
          onCommit={(on) => field({ noExport: on || undefined })}
        />
      </InspectorSection>

      <InspectorSection title="Appearance">
        {!noText && (
          <>
            <PdfSelectField
              label="Font"
              state={sharedValue(styles, (s) => s.font)}
              options={options(PDF_FORM_FONTS, FONT_LABELS)}
              disabled={disabled}
              onCommit={(font) => widget({ style: { font } })}
            />
            <PdfSelectField
              label="Size"
              state={sharedValue(styles, (s) => String(s.fontSize))}
              options={SIZES.map((size) => ({
                value: size,
                label: size === 'auto' ? 'Auto' : `${size} pt`,
              }))}
              disabled={disabled}
              onCommit={(size) =>
                widget({ style: { fontSize: size === 'auto' ? 'auto' : Number(size) } })
              }
            />
          </>
        )}
        <PdfColorField
          label={noText ? 'Mark color' : 'Text color'}
          state={sharedValue(styles, (s) => s.textColor)}
          disabled={disabled}
          onCommit={(color) => (color ? widget({ style: { textColor: color } }) : null)}
        />
        <PdfColorField
          label="Border color"
          allowNone
          state={sharedValue(styles, (s) => s.borderColor ?? null)}
          disabled={disabled}
          onCommit={(color) => widget({ style: { borderColor: color ?? undefined } })}
        />
        <PdfNumberField
          label="Border width"
          unit="pt"
          min={0}
          max={12}
          step={0.5}
          state={sharedValue(styles, (s) => s.borderWidth)}
          disabled={disabled}
          onCommit={(width) => widget({ style: { borderWidth: Math.max(0, width) } })}
        />
        <PdfSelectField
          label="Border style"
          state={sharedValue(styles, (s) => s.borderStyle)}
          options={options(PDF_FORM_BORDER_STYLES, BORDER_LABELS)}
          disabled={disabled}
          onCommit={(borderStyle) => widget({ style: { borderStyle } })}
        />
        <PdfColorField
          label="Fill"
          allowNone
          state={sharedValue(styles, (s) => s.fillColor ?? null)}
          disabled={disabled}
          onCommit={(color) => widget({ style: { fillColor: color ?? undefined } })}
        />
        {textish && (
          <PdfSelectField
            label="Alignment"
            state={sharedValue(records, (r) => r.text?.align ?? 'left')}
            options={picturedOptions(
              PDF_FORM_TEXT_ALIGNS,
              { left: 'Left', center: 'Center', right: 'Right' },
              'text-align',
            )}
            gallery={{ columns: 3 }}
            disabled={disabled}
            onCommit={(align) =>
              port.run(
                fieldPatchCommand(ids, (fieldId) => ({
                  text: { ...(textOf(fields, fieldId) ?? {}), align },
                })),
              )
            }
          />
        )}
        <PdfSelectField
          label="Rotation"
          state={sharedValue(entries, (e) => String(e.widget.rotation))}
          options={['0', '90', '180', '270'].map((value) => ({ value, label: `${value}°` }))}
          disabled={disabled}
          onCommit={(value) => widget({ rotation: Number(value) as PdfFormWidgetRotation })}
        />
      </InspectorSection>

      {kind === 'text' && <TextSection port={port} fields={fields} disabled={disabled} />}
      {(kind === 'checkbox' || kind === 'radio') && (
        <MarkSection port={port} entries={entries} disabled={disabled} />
      )}
      {(kind === 'dropdown' || kind === 'listbox') && one && (
        <ChoiceSection port={port} record={records[0]} kind={kind} disabled={disabled} />
      )}
      {kind === 'signature' && (
        <InspectorSection title="Signature">
          <PdfOutputRow
            label="Signing"
            value="Empty signature field"
            description="Acrobat offers it for a digital signature; in Auxx the Signature tool places a visual signature in it."
          />
        </InspectorSection>
      )}
      {kind === 'button' &&
        (one && port.pages ? (
          <FormButtonSection
            button={buttonOf(records[0], fields[0].name)}
            pages={port.pages}
            disabled={disabled}
            onChange={(next) => field({ button: next })}
            {...(port.chooseButtonImage
              ? { onChooseImage: () => port.chooseButtonImage?.(fields.map((f) => f.id)) }
              : {})}
          />
        ) : (
          <InspectorSection title="Button">
            <PdfOutputRow
              label="Label"
              value={one ? buttonOf(records[0], fields[0].name).label : `${fields.length} buttons`}
            />
          </InspectorSection>
        ))}
      {kind === 'text' && <FormatSection port={port} records={records} disabled={disabled} />}
      {kind !== 'signature' && kind !== 'button' && kind !== null && (
        <ValueSection port={port} fields={fields} records={records} disabled={disabled} />
      )}
    </div>
  )
}

/** A button field's button, Reset form with its name as the label when it has none yet. */
function buttonOf(record: Partial<PdfFormFieldRecord>, name: string): PdfFormButton {
  return record.button ?? { label: name, action: { kind: 'reset' } }
}

function textOf(fields: readonly PdfDocumentPageWidget['field'][], fieldId: string) {
  const field = fields.find((f) => f.id === fieldId)
  return field ? fieldRecordOf(field).text : undefined
}

function TextSection({
  port,
  fields,
  disabled,
}: {
  port: PdfFormWidgetInspectorPort
  fields: readonly PdfDocumentPageWidget['field'][]
  disabled: boolean
}) {
  const texts = fields.map((f) => fieldRecordOf(f).text ?? { align: 'left' as const })
  const set = (change: Record<string, unknown>) =>
    port.run(
      fieldPatchCommand(port.widgetIds, (fieldId) => {
        const text = { ...(textOf(fields, fieldId) ?? { align: 'left' as const }) }
        for (const [key, value] of Object.entries(change))
          if (value === undefined || value === false) delete (text as Record<string, unknown>)[key]
          else (text as Record<string, unknown>)[key] = value
        return { text }
      }),
    )
  return (
    <InspectorSection title="Text">
      <PdfCheckboxField
        label="Multiline"
        state={sharedValue(texts, (t) => !!t.multiline)}
        disabled={disabled}
        onCommit={(on) => set({ multiline: on, ...(on ? { comb: undefined } : {}) })}
      />
      <PdfCheckboxField
        label="Comb"
        description="One character per cell; needs a Max length."
        state={sharedValue(texts, (t) => !!t.comb)}
        disabled={disabled}
        onCommit={(on) =>
          set({
            comb: on,
            ...(on ? { multiline: undefined, password: undefined } : {}),
            ...(on && !texts.every((t) => t.maxLength) ? { maxLength: 10 } : {}),
          })
        }
      />
      <PdfNumberField
        label="Max length"
        integer
        min={0}
        state={sharedValue(texts, (t) => t.maxLength ?? 0)}
        disabled={disabled}
        onCommit={(n) => set({ maxLength: n > 0 ? Math.round(n) : undefined })}
      />
      <PdfCheckboxField
        label="Password"
        state={sharedValue(texts, (t) => !!t.password)}
        disabled={disabled}
        onCommit={(on) => set({ password: on })}
      />
      <PdfCheckboxField
        label="Scroll long text"
        state={sharedValue(texts, (t) => t.scroll !== false)}
        disabled={disabled}
        onCommit={(on) => set({ scroll: on ? undefined : false })}
      />
    </InspectorSection>
  )
}

function MarkSection({
  port,
  entries,
  disabled,
}: {
  port: PdfFormWidgetInspectorPort
  entries: readonly PdfDocumentPageWidget[]
  disabled: boolean
}) {
  const styles = entries.map(widgetStyleOf)
  const fields = selectedFormFields(entries)
  const records = fields.map(fieldRecordOf)
  const checkedByDefault = sharedValue(entries, (entry) => {
    const fallback = fieldRecordOf(entry.field).defaultValue
    return entry.field.kind === 'radio'
      ? !!fallback &&
          typeof fallback === 'object' &&
          !Array.isArray(fallback) &&
          fallback.radio === entry.widget.onValue
      : fallback === true
  })
  return (
    <InspectorSection
      title={entries[0].field.kind === 'radio' ? 'Radio button' : 'Checkbox'}
      stateId="form-check-field"
    >
      {entries.length === 1 && (
        <PdfTextField
          label="Value"
          description="The export value when it is on."
          state={{ value: entries[0].widget.onValue ?? '', mixed: false }}
          disabled={disabled}
          onCommit={(onValue) =>
            onValue.trim()
              ? port.run(widgetPatchCommand(port.widgetIds, { onValue: onValue.trim() }))
              : 'A value is needed.'
          }
        />
      )}
      <PdfSelectField
        label="Style"
        state={sharedValue(
          styles,
          (s) => s.checkStyle ?? (entries[0].field.kind === 'radio' ? 'circle' : 'check'),
        )}
        options={options(PDF_FORM_CHECK_STYLES, CHECK_LABELS)}
        disabled={disabled}
        onCommit={(checkStyle) =>
          port.run(widgetPatchCommand(port.widgetIds, { style: { checkStyle } }))
        }
      />
      <PdfCheckboxField
        label="Checked by default"
        state={records.length ? checkedByDefault : { value: false, mixed: false }}
        disabled={disabled}
        onCommit={(on) =>
          port.run(
            fieldPatchCommand(port.widgetIds, (fieldId) => {
              const field = fields.find((f) => f.id === fieldId)
              if (field?.kind !== 'radio') return { defaultValue: on ? true : undefined }
              const button = entries.find((e) => e.field.id === fieldId)?.widget.onValue
              return { defaultValue: on && button ? { radio: button } : undefined }
            }),
          )
        }
      />
    </InspectorSection>
  )
}

/** The options table of a dropdown or list box: value and label, add, remove, drag to reorder. */
function ChoiceSection({
  port,
  record,
  kind,
  disabled,
}: {
  port: PdfFormWidgetInspectorPort
  record: Partial<PdfFormFieldRecord>
  kind: 'dropdown' | 'listbox'
  disabled: boolean
}) {
  const choice = record.choice ?? { options: [] }
  const list = choice.options
  const [dragged, setDragged] = useState<number | null>(null)
  const setChoice = (change: Partial<typeof choice>) =>
    port.run(fieldPatchCommand(port.widgetIds, { choice: { ...choice, ...change } }))
  const setOptions = (next: PdfFormChoiceOption[]) => setChoice({ options: next })
  return (
    <InspectorSection
      title={kind === 'dropdown' ? 'Dropdown' : 'List box'}
      stateId="form-choice-field"
    >
      <div className="col-span-full flex flex-col gap-1 py-1" data-pdf-form-options="">
        {list.map((option, index) => (
          <div
            key={`${index}:${option.value}`}
            className="flex items-center gap-1"
            draggable={!disabled}
            onDragStart={() => setDragged(index)}
            onDragOver={(event) => event.preventDefault()}
            onDrop={() => {
              if (dragged === null || dragged === index) return
              const next = [...list]
              const [moved] = next.splice(dragged, 1)
              next.splice(index, 0, moved)
              setDragged(null)
              setOptions(next)
            }}
          >
            <GripVertical aria-hidden="true" className="size-3 shrink-0 cursor-grab opacity-60" />
            <OptionInput
              label={`Option ${index + 1} value`}
              value={option.value}
              disabled={disabled}
              apply={(value) => setOptions(list.map((o, i) => (i === index ? { ...o, value } : o)))}
            />
            <OptionInput
              label={`Option ${index + 1} label`}
              value={option.label}
              disabled={disabled}
              apply={(label) => setOptions(list.map((o, i) => (i === index ? { ...o, label } : o)))}
            />
            <IconButton
              size="icon-xs"
              variant="ghost"
              label={`Remove option ${index + 1}`}
              disabled={disabled}
              onClick={() => setOptions(list.filter((_, i) => i !== index))}
            >
              <Trash2 />
            </IconButton>
          </div>
        ))}
        <div>
          <IconButton
            size="icon-xs"
            variant="ghost"
            label="Add option"
            disabled={disabled}
            onClick={() => {
              let n = list.length + 1
              while (list.some((o) => o.value === `Option ${n}`)) n++
              setOptions([...list, { value: `Option ${n}`, label: `Option ${n}` }])
            }}
          >
            <Plus />
          </IconButton>
        </div>
      </div>
      {kind === 'dropdown' && (
        <PdfCheckboxField
          label="Editable"
          description="Also takes typed text that is not one of the options."
          state={{ value: !!choice.editable, mixed: false }}
          disabled={disabled}
          onCommit={(on) => setChoice({ editable: on || undefined })}
        />
      )}
      {kind === 'listbox' && (
        <PdfCheckboxField
          label="Multi-select"
          state={{ value: !!choice.multiSelect, mixed: false }}
          disabled={disabled}
          onCommit={(on) => setChoice({ multiSelect: on || undefined })}
        />
      )}
      <PdfCheckboxField
        label="Sort"
        state={{ value: !!choice.sort, mixed: false }}
        disabled={disabled}
        onCommit={(on) => setChoice({ sort: on || undefined })}
      />
    </InspectorSection>
  )
}

function OptionInput({
  label,
  value,
  disabled,
  apply,
}: {
  label: string
  value: string
  disabled: boolean
  apply: (text: string) => string | null
}) {
  const field = useCommittedText({
    value,
    apply: (text) => (text === value ? null : apply(text)),
    enter: { preventDefault: true, commit: false, blur: true },
    escape: { preventDefault: true, stopPropagation: true },
    ignoreComposing: true,
    clearErrorOnChange: true,
  })
  return (
    <input
      aria-label={label}
      aria-invalid={!!field.error}
      title={field.error ?? label}
      disabled={disabled}
      className="h-6 min-w-0 flex-1 rounded border border-input bg-transparent px-1 text-xs outline-none focus-visible:border-ring aria-invalid:ring-1 aria-invalid:ring-destructive"
      {...field.inputProps}
    />
  )
}

/** Format (FA27): the kind and every option of its shape, a Range for numbers, the live sample. */
function FormatSection({
  port,
  records,
  disabled,
}: {
  port: PdfFormWidgetInspectorPort
  records: readonly Partial<PdfFormFieldRecord>[]
  disabled: boolean
}) {
  const formats = records.map((r) => r.format)
  const kind = sharedValue(formats, (f) => (f?.kind ?? 'none') as FormatKind)
  const format = !kind.mixed && formats.length === 1 ? formats[0] : undefined
  const set = (next: PdfFieldFormat | undefined) =>
    port.run(fieldPatchCommand(port.widgetIds, { format: next }))
  const numeric = format && (format.kind === 'number' || format.kind === 'percent') ? format : null
  const setRange = (end: 'min' | 'max', text: string) => {
    if (!numeric) return null
    const trimmed = text.trim()
    const value = trimmed === '' ? undefined : Number(trimmed.replace(',', '.'))
    if (value !== undefined && !Number.isFinite(value)) return 'Enter a number, or leave it empty.'
    const range: PdfFieldRange = { ...(numeric.range ?? {}) }
    if (value === undefined) delete range[end]
    else range[end] = value
    if (range.min !== undefined && range.max !== undefined && range.min > range.max)
      return 'The minimum is above the maximum.'
    const { range: _old, ...rest } = numeric
    return set(
      range.min === undefined && range.max === undefined
        ? (rest as PdfFieldFormat)
        : ({ ...rest, range } as PdfFieldFormat),
    )
  }
  const patterns =
    format?.kind === 'date'
      ? PDF_FIELD_DATE_PATTERNS
      : format?.kind === 'time'
        ? PDF_FIELD_TIME_PATTERNS
        : []
  return (
    <InspectorSection title="Format">
      <PdfSelectField
        label="Format"
        state={kind}
        options={options(FORMAT_KINDS, FORMAT_LABELS)}
        disabled={disabled}
        onCommit={(next) => set(defaultFormat(next))}
      />
      {numeric && (
        <>
          <PdfNumberField
            label="Decimals"
            integer
            min={0}
            max={10}
            state={{ value: numeric.decimals, mixed: false }}
            disabled={disabled}
            onCommit={(decimals) => set({ ...numeric, decimals: Math.round(decimals) })}
          />
          <PdfSelectField
            label="Separator"
            state={{ value: numeric.separator, mixed: false }}
            options={options(PDF_FIELD_NUMBER_SEPARATORS, PDF_FIELD_SEPARATOR_LABELS)}
            disabled={disabled}
            onCommit={(separator) => set({ ...numeric, separator })}
          />
        </>
      )}
      {format?.kind === 'number' && (
        <>
          <PdfSelectField
            label="Negative"
            state={{ value: format.negative, mixed: false }}
            options={options(PDF_FIELD_NEGATIVE_STYLES, NEGATIVE_LABELS)}
            disabled={disabled}
            onCommit={(negative) => set({ ...format, negative })}
          />
          <PdfTextField
            label="Currency"
            description="A symbol such as $ or USD; empty for none."
            state={{ value: format.currency?.symbol ?? '', mixed: false }}
            disabled={disabled}
            onCommit={(symbol) => {
              const { currency: _old, ...rest } = format
              return set(
                symbol.trim()
                  ? {
                      ...rest,
                      currency: { symbol, position: format.currency?.position ?? 'before' },
                    }
                  : rest,
              )
            }}
          />
          {format.currency && (
            <PdfSelectField
              label="Symbol"
              state={{ value: format.currency.position, mixed: false }}
              options={[
                { value: 'before', label: 'Before the number' },
                { value: 'after', label: 'After the number' },
              ]}
              disabled={disabled}
              onCommit={(position) =>
                format.currency
                  ? set({ ...format, currency: { ...format.currency, position } })
                  : null
              }
            />
          )}
        </>
      )}
      {numeric && (
        <>
          <PdfTextField
            label="Minimum"
            description="Range check: values below are refused. Empty for none."
            state={{
              value: numeric.range?.min === undefined ? '' : String(numeric.range.min),
              mixed: false,
            }}
            disabled={disabled}
            onCommit={(text) => setRange('min', text)}
          />
          <PdfTextField
            label="Maximum"
            description="Values above are refused. Empty for none."
            state={{
              value: numeric.range?.max === undefined ? '' : String(numeric.range.max),
              mixed: false,
            }}
            disabled={disabled}
            onCommit={(text) => setRange('max', text)}
          />
        </>
      )}
      {format && (format.kind === 'date' || format.kind === 'time') && (
        <>
          <PdfSelectField
            label="Pattern"
            state={{ value: format.pattern, mixed: false }}
            options={(patterns.includes(format.pattern)
              ? patterns
              : [...patterns, format.pattern]
            ).map((value) => ({
              value,
              label: patterns.includes(value) ? value : `${value} (custom)`,
            }))}
            disabled={disabled}
            onCommit={(pattern) => set({ ...format, pattern })}
          />
          <PdfTextField
            label="Custom pattern"
            state={{ value: format.pattern, mixed: false }}
            disabled={disabled}
            onCommit={(pattern) =>
              pattern.trim() ? set({ ...format, pattern: pattern.trim() }) : 'Enter a pattern.'
            }
          />
        </>
      )}
      {format?.kind === 'special' && (
        <PdfSelectField
          label="Special"
          state={{ value: format.special, mixed: false }}
          options={options(PDF_FIELD_SPECIAL_FORMATS, SPECIAL_LABELS)}
          disabled={disabled}
          onCommit={(special) => set({ ...format, special })}
        />
      )}
      {format && port.formatSample && (
        <PdfOutputRow label="Sample" value={port.formatSample(format)} />
      )}
    </InspectorSection>
  )
}

/** Value: Value from (`FA-j`), Default, Calculate with its error under it (FA26). */
function ValueSection({
  port,
  fields,
  records,
  disabled,
}: {
  port: PdfFormWidgetInspectorPort
  fields: readonly PdfDocumentPageWidget['field'][]
  records: readonly Partial<PdfFormFieldRecord>[]
  disabled: boolean
}) {
  const kind = sharedKind(fields)
  const all = useMemo(
    () =>
      port.form.fields.map(
        (f) => (f.record ?? { ...fieldRecordOf(f), id: f.id, widgets: [] }) as PdfFormFieldRecord,
      ),
    [port.form],
  )
  const tokens = useMemo(
    () => formCalculationTokens(fields, all, (k) => FORM_KIND_LABELS[k]),
    [fields, all],
  )
  const check = useMemo(() => formCalculationCheck(fields, all), [fields, all])
  return (
    <InspectorSection title="Value">
      {port.valueFrom ? (
        <div data-pdf-form-value-from="" className="contents">
          {port.valueFrom(fields.map((f) => f.id))}
        </div>
      ) : (
        <PdfOutputRow
          label="Value from"
          value={
            records.every((r) => !r.link)
              ? 'Typed'
              : sharedValue(records, (r) => r.link?.source ?? 'typed').mixed
                ? 'Mixed'
                : (records[0].link?.source ?? 'Typed')
          }
        />
      )}
      {(kind === 'text' || kind === 'dropdown') && (
        <PdfTextField
          label="Default"
          state={sharedValue(records, (r) => defaultValueText(r.defaultValue))}
          disabled={disabled}
          onCommit={(text) =>
            port.run(fieldPatchCommand(port.widgetIds, { defaultValue: text || undefined }))
          }
        />
      )}
      {kind === 'text' && (
        <PdfFormulaField
          label="Calculate"
          description="Other fields' names, such as qty * price; type [ for the fields and functions."
          state={sharedValue(records, (r) => r.calculate ?? '')}
          disabled={disabled}
          syntax={FORM_CALCULATION_SYNTAX}
          tokens={tokens}
          functions="form"
          check={check}
          onCommit={(formula) => {
            for (const field of fields) {
              const error = calculationEntryError(field, formula, all)
              if (error) return error
            }
            return port.run(
              fieldPatchCommand(port.widgetIds, { calculate: formula.trim() || undefined }),
            )
          }}
        />
      )}
    </InspectorSection>
  )
}

/** Re-exported for the app: the kind label of a box's field. */
export const formWidgetKindLabel = (entry: PdfDocumentPageWidget): string =>
  FORM_KIND_LABELS[entry.field.kind]
