/**
 * The PDF Inspector's Mixed-capable field rows: number, percentage slider, option, checkbox, text,
 * color, the one-line text style (Bold, Italic, Underline, Strikethrough, color, size) and the
 * Line picker (width, pattern, color in one popover), on `FieldPanelRow` and `FieldInputAdapter`. A narrower copy of `src/ui/mixed-controls.tsx` (listed for merging): that
 * module's level select reaches the building model through `inspector-fields/control-model`, which
 * the PDF chunk must not load. Each shows one value or Mixed (empty input with the placeholder
 * "Mixed", a disabled "Mixed" select entry, an indeterminate checkbox) and calls `onCommit` only
 * on a real edit; the returned refusal shows under the value. Each takes the row's `override` mark
 * (a measurement's own value against its type, with Reset to type), as `FieldPanelRow` does.
 */
import {
  Bold,
  Check,
  ChevronDown,
  Italic,
  Minus,
  Pencil,
  Plus,
  Strikethrough,
  Underline,
  X,
} from 'lucide-react'
import type React from 'react'
import {
  type ComponentProps,
  createContext,
  type ReactNode,
  useContext,
  useRef,
  useState,
} from 'react'
import { AngleDial } from '../../ui/angle-dial'
import { isHTMLElement } from '../../app-windows/dom-guards'
import { AnchoredCardHeader, anchoredPopoverClassName } from '../../ui/components/anchored-card'
import { Checkbox } from '../../ui/components/checkbox'
import { IconButton } from '../../ui/components/icon-button'
import { OverrideDot } from '../../ui/components/override-dot'
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/components/popover'
import { MIXED_SWATCH } from '../../ui/color-popover/color'
import { colorDisplayName } from '../../ui/color-popover/color-names'
import { useColorPaletteSource } from '../../ui/color-popover/palette-source'
import {
  type ColorPipetteSession,
  ColorPopover,
  type ColorPopoverOpacity,
} from '../../ui/color-popover/color-popover'
import { type NamedColor, STANDARD_COLORS } from '../../ui/color-popover/default-grid'
import { PercentSlider } from '../../ui/color-popover/percent-slider'
import { ErrorMessage } from '../../ui/error-message'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import { FieldPanelRow, type FieldRowValueCell } from '../../ui/field-panel'
import { GalleryPicker } from '../../ui/gallery-picker'
import { cn } from '../../ui/lib/utils'
import { isPdfNoteIcon, PDF_NOTE_ICONS, type PdfNoteIcon } from '../model/note'
import { NOTE_ICON_LABELS } from '../tools/note-bar-fields'
import { NoteIconSample } from './note-icon-sample'
import {
  FILL_PATTERN_PART_INPUT_CLASS,
  FillPatternList,
  FillPatternParts,
  FillPatternPopover,
} from '../../ui/fill-pattern-popover'
import { NumberSlider } from '../../ui/number-slider'
import { PaperNumberSlider } from '../../ui/paper-number-slider'
import { pdfPaperLengthContext } from './paper-length'
import { PdfPointsInput, usePdfPaperUnits } from './paper-length-field'
import { MIXED_PLACEHOLDER } from '../../ui/measurement-field'
import { RecordPicker, type RecordPickerOption } from '../../ui/record-picker'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../ui/components/select'
import { ActionBarField } from '../../shell/ui/action-bar-field'
import { ActionBarButton } from '../../shell/ui/editor-action-status'
import { PDF_LINE_PATTERNS, type PdfLinePattern } from '../../model/sketch'
import {
  PDF_END_SIZE_LIMITS_MM,
  PDF_END_SIZE_STEP_MM,
  PDF_FILL_PATTERN_LIMITS,
} from '../model/markup'
import { Button } from '../../ui/components/button'
import {
  Command,
  CommandDetailItem,
  CommandGroup,
  CommandItem,
  CommandList,
} from '../../ui/components/command'
import {
  fillPatternShowsParts,
  PDF_FILL_PATTERN_MIN_SPACING_MM,
  type PdfFillPatternFieldState,
  type PdfFillPatternPatch,
} from '../model/fill-pattern-edit'
import {
  DRAFTING_FILL_PATTERNS,
  isDraftingFillPattern,
  type RegionFillPattern,
} from '../../model/fill-patterns'
import { pdfPipetteStore } from '../interaction/pipette'
import {
  LINE_PATTERN_LABELS,
  lineSampleWeight,
  lineStyleSummary,
  MAX_LINE_WIDTH_PT,
  type PdfFieldState,
  type PdfLineSummaryParts,
} from './markup-fields'

type Commit<V> = (value: V) => string | null

/** The override mark of a row (`FieldPanelRow`'s `override`). */
export type PdfRowOverride = ComponentProps<typeof FieldPanelRow>['override']

interface RowProps<V> {
  label: string
  state: PdfFieldState<V>
  disabled?: boolean
  description?: string
  override?: PdfRowOverride
  /** A small picture of what the row holds, before its name (`FieldPanelRow`). */
  icon?: ReactNode
  /** Compact actions before the control (`FieldPanelRow`). */
  labelActions?: ReactNode
  /** The ƒ button and `=` of a row that takes a formula (`FieldPanelRow`). */
  valueCell?: FieldRowValueCell
  /** The cells under the panel's columns (`FieldPanelRow`). */
  trailing?: ComponentProps<typeof FieldPanelRow>['trailing']
  /** An empty value's placeholder in the warning color (`FieldPanelRow`). */
  valueTone?: 'warning'
  onCommit: Commit<V>
  /**
   * What the field reads while Mixed, as `PdfNumberField` and `PdfPickerField` show it: the parts'
   * values of one object. Absent: "Mixed".
   */
  mixedText?: string
}

const MIXED_KEY = '__mixed'

export function PdfNumberField({
  label,
  state,
  disabled,
  description,
  override,
  icon,
  labelActions,
  valueCell,
  min,
  max,
  step,
  unit,
  integer,
  mixedText,
  onCommit,
}: RowProps<number> & {
  min?: number
  max?: number
  step?: number
  unit?: string
  integer?: boolean
}) {
  const [error, setError] = useState<string | null>(null)
  return (
    <FieldPanelRow
      title={label}
      icon={icon}
      description={description}
      error={error}
      override={override}
      labelActions={labelActions}
      valueCell={valueCell}
    >
      <FieldInputAdapter
        kind="number"
        aria-label={label}
        value={state.mixed ? undefined : state.value}
        {...(state.mixed ? { placeholder: mixedText ?? MIXED_PLACEHOLDER } : {})}
        min={min}
        max={max}
        step={step}
        unit={unit}
        integer={integer}
        disabled={disabled}
        onValueChange={(next) => {
          if (next === undefined || (!state.mixed && next === state.value)) return
          const message = onCommit(next)
          setError(message)
          return message
        }}
      />
    </FieldPanelRow>
  )
}

/**
 * A percentage as a slider and a typed value in one row. The PDF history has no preview, so a drag
 * moves only the slider and writes one edit on release (pointer up anywhere, a key, or blur); the
 * typed value commits on Enter or blur. While Mixed the input reads "Mixed" and the slider rests
 * at 100%.
 */
export function PdfPercentSliderField({
  label,
  state,
  disabled,
  description,
  override,
  onCommit,
  unit,
}: RowProps<number> & { unit?: string }) {
  const [error, setError] = useState<string | null>(null)
  return (
    <FieldPanelRow title={label} description={description} error={error} override={override}>
      <PercentSlider
        label={label}
        value={state.value}
        mixed={state.mixed}
        disabled={disabled}
        {...(unit !== undefined ? { unit } : {})}
        onCommit={(next) => {
          const message = onCommit(next)
          setError(message)
          return message
        }}
      />
    </FieldPanelRow>
  )
}

export interface PdfFieldOption<V extends string> {
  value: V
  label: string
  /** Drawn before the label in the list and in the trigger (a line end's `LineEndSample`). */
  sample?: React.ReactNode
  /** `PdfPickerField`: why it cannot be picked here, shown on its row. */
  unavailable?: string
  /**
   * `PdfPickerField`: the heading it is listed under (a zone's Category lists every set's values);
   * options of one group follow each other. Absent: no heading.
   */
  group?: { id: string; heading: string }
  /**
   * `PdfSelectField` with `gallery`: the option's tile picture, a `galleryPicture(key)` or a node
   * drawn from data.
   */
  picture?: React.ReactNode
}

/**
 * A select; a value missing from `options` is shown as a disabled entry. `gallery`: picture tiles
 * of the options' `picture` instead of a list (short, fixed lists only), Mixed and a missing value
 * as the trigger's placeholder.
 */
export function PdfSelectField<V extends string>({
  label,
  state,
  disabled,
  description,
  override,
  icon,
  labelActions,
  valueCell,
  trailing,
  valueTone,
  options,
  gallery,
  onCommit,
}: RowProps<V> & {
  options: readonly PdfFieldOption<V>[]
  /** Picture tiles instead of a list (GQ2); `columns` default 3. */
  gallery?: { columns?: number }
}) {
  const [error, setError] = useState<string | null>(null)
  const known = state.mixed || options.some((option) => option.value === state.value)
  const selected = state.mixed ? MIXED_KEY : (state.value ?? '')
  return (
    <FieldPanelRow
      title={label}
      icon={icon}
      description={description}
      error={error}
      override={override}
      labelActions={labelActions}
      valueCell={valueCell}
      trailing={trailing}
      valueTone={valueTone}
    >
      {gallery ? (
        <GalleryPicker<V>
          look="field"
          aria-label={label}
          disabled={disabled}
          options={options.map((option) => ({
            value: option.value,
            title: option.label,
            ...(option.picture !== undefined ? { picture: option.picture } : {}),
            itemProps: { 'data-option-value': option.value },
          }))}
          {...(gallery.columns ? { columns: gallery.columns } : {})}
          value={state.mixed || !known ? null : (state.value ?? null)}
          placeholder={state.mixed ? MIXED_PLACEHOLDER : String(state.value ?? '')}
          onValueChange={(value) => {
            const option = options.find((entry) => entry.value === value)
            if (!option || (!state.mixed && option.value === state.value)) return
            setError(onCommit(option.value))
          }}
        />
      ) : (
        <FieldInputAdapter
          kind="select"
          aria-label={label}
          disabled={disabled}
          value={selected}
          onValueChange={(key) => {
            const option = options.find((entry) => entry.value === key)
            if (!option || (!state.mixed && option.value === state.value)) return
            setError(onCommit(option.value))
          }}
        >
          {state.mixed && (
            <option value={MIXED_KEY} disabled>
              {MIXED_PLACEHOLDER}
            </option>
          )}
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.sample ? (
                <span className="flex items-center gap-2">
                  {option.sample}
                  {option.label}
                </span>
              ) : (
                option.label
              )}
            </option>
          ))}
          {!known && (
            <option value={selected} disabled>
              {state.value}
            </option>
          )}
        </FieldInputAdapter>
      )}
    </FieldPanelRow>
  )
}

/**
 * A select for longer lists (category values): the searchable `RecordPicker`, with each option's
 * `sample` as its icon. While Mixed the trigger reads "Mixed"; a value missing from `options` is
 * shown as a disabled entry. Options with a `group` are listed under its heading. With `create` the
 * list ends in "Create {noun}", named by the search ("Create category "Tower B""); its refusal
 * shows under the value.
 */
export function PdfPickerField<V extends string>({
  label,
  state,
  disabled,
  description,
  override,
  icon,
  labelActions,
  valueCell,
  trailing,
  valueTone,
  options,
  create,
  manage,
  mixedText,
  onCommit,
}: RowProps<V> & {
  options: readonly PdfFieldOption<V>[]
  create?: { noun: string; onCreate: (name: string) => string | null }
  /** An action after Create that edits the list itself ("Edit categories…"). */
  manage?: { label: string; onManage: () => void }
}) {
  const [error, setError] = useState<string | null>(null)
  const known = state.mixed || options.some((option) => option.value === state.value)
  const groups: { id: string; heading?: string; options: RecordPickerOption[] }[] = []
  for (const option of options) {
    const id = option.group?.id ?? 'options'
    let group = groups.at(-1)
    if (!group || group.id !== id)
      groups.push(
        (group = {
          id,
          ...(option.group ? { heading: option.group.heading } : {}),
          options: [],
        }),
      )
    group.options.push({
      value: option.value,
      title: option.label,
      icon: option.sample,
      ...(option.unavailable ? { secondary: option.unavailable, disabled: true } : {}),
    })
  }
  if (!known && state.value !== undefined)
    groups.push({
      id: 'unknown',
      options: [{ value: state.value, title: state.value, disabled: true }],
    })
  return (
    <FieldPanelRow
      title={label}
      icon={icon}
      description={description}
      error={error}
      override={override}
      labelActions={labelActions}
      valueCell={valueCell}
      trailing={trailing}
      valueTone={valueTone}
    >
      <RecordPicker
        aria-label={label}
        disabled={disabled}
        groups={groups}
        value={state.mixed ? MIXED_KEY : (state.value ?? '')}
        placeholder={state.mixed ? (mixedText ?? MIXED_PLACEHOLDER) : 'Choose…'}
        footer={(query) => [
          ...(create
            ? [
                {
                  label: query.trim()
                    ? `Create ${create.noun} "${query.trim()}"`
                    : `Create ${create.noun}`,
                  icon: <Plus aria-hidden="true" />,
                  disabled,
                  onSelect: (name: string) => setError(create.onCreate(name)),
                },
              ]
            : []),
          ...(manage
            ? [
                {
                  label: manage.label,
                  icon: <Pencil aria-hidden="true" />,
                  onSelect: () => manage.onManage(),
                },
              ]
            : []),
        ]}
        onValueChange={(key) => {
          const option = options.find((entry) => entry.value === key)
          if (!option || (!state.mixed && option.value === state.value)) return
          setError(onCommit(option.value))
        }}
      />
    </FieldPanelRow>
  )
}

/** A checkbox; indeterminate while Mixed, and any click sets one value on every markup. */
export function PdfCheckboxField({
  label,
  state,
  disabled,
  description,
  override,
  icon,
  onCommit,
}: RowProps<boolean>) {
  const [error, setError] = useState<string | null>(null)
  return (
    <FieldPanelRow
      title={label}
      icon={icon}
      description={description}
      error={error}
      override={override}
    >
      <Checkbox
        aria-label={label}
        disabled={disabled}
        checked={state.mixed ? 'indeterminate' : !!state.value}
        onCheckedChange={(checked) => setError(onCommit(checked === true))}
      />
    </FieldPanelRow>
  )
}

/** Free text: Enter or blur commits a changed value, Escape restores. */
export function PdfTextField({
  label,
  state,
  disabled,
  description,
  override,
  icon,
  labelActions,
  valueCell,
  trailing,
  valueTone,
  placeholder,
  onCommit,
  onDraft,
}: RowProps<string> & {
  /** Each keystroke, for a host whose buttons follow the text before it commits. */
  onDraft?: (text: string) => void
  /** What the empty box says. */
  placeholder?: string
}) {
  const shown = state.mixed ? '' : (state.value ?? '')
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const commit = () => {
    if (draft === null) return
    if (draft === shown || (state.mixed && draft === '')) {
      setDraft(null)
      setError(null)
      return
    }
    const message = onCommit(draft)
    setError(message)
    if (!message) setDraft(null)
  }
  return (
    <FieldPanelRow
      title={label}
      icon={icon}
      description={description}
      error={error}
      override={override}
      labelActions={labelActions}
      valueCell={valueCell}
      trailing={trailing}
      valueTone={valueTone}
    >
      <FieldInputAdapter
        kind="text"
        aria-label={label}
        aria-invalid={!!error}
        disabled={disabled}
        value={draft ?? shown}
        placeholder={state.mixed ? MIXED_PLACEHOLDER : placeholder}
        onChange={(event) => {
          setDraft(event.target.value)
          setError(null)
          onDraft?.(event.target.value)
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            commit()
          } else if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            setDraft(null)
            setError(null)
            onDraft?.(shown)
          }
        }}
      />
    </FieldPanelRow>
  )
}

/** A read-only value. */
export function PdfOutputRow({
  label,
  value,
  description,
}: {
  label: string
  value: string
  description?: string
}) {
  return (
    <FieldPanelRow title={label} description={description}>
      <output aria-label={label} className="truncate px-2 text-xs" title={value}>
        {value}
      </output>
    </FieldPanelRow>
  )
}

/**
 * Markup colors (document data, they print; never theme tokens): Bluebeam's common markup colors,
 * the Standard row of the shared popover's Default grid.
 */
export const MARKUP_SWATCHES: readonly NamedColor[] = STANDARD_COLORS

export interface PdfColorPopoverProps {
  label: string
  state: PdfFieldState<string | null>
  disabled?: boolean
  allowNone?: boolean
  /** The None choice's name (`ColorPopover`'s `noneLabel`). */
  noneLabel?: string
  /** None first in the popover (`ColorPopover`'s `noneFirst`). */
  noneFirst?: boolean
  /** Shows the opacity slider in the popover: this color's opacity. */
  opacity?: ColorPopoverOpacity
  /** The trigger's look and size. */
  triggerClassName: string
  /** The trigger's content, given the shown color (undefined while Mixed). */
  children: (value: string | null | undefined) => React.ReactNode
  onCommit: Commit<string | null>
  onError: (message: string | null) => void
}

/**
 * Where a color field sits, for the pipette: the Inspector (the popover opens again when the
 * pipette ends), an action bar (the text format bar, tool and selection bars) or a dialog that
 * closes itself while the pipette runs (the snapshot Colors… dialog). Without a provider (other
 * dialogs) the popover shows no pipette.
 */
export type PdfPipetteOrigin = 'inspector' | 'bar' | 'dialog'

export const PdfPipetteOriginContext = createContext<PdfPipetteOrigin | null>(null)

/** The open rich text editor's editable element, if one is open. */
const openRichTextEditor = (): HTMLElement | null =>
  globalThis.document?.querySelector<HTMLElement>(
    '[data-rich-text-field] [contenteditable="true"]',
  ) ?? null

/** Starts the app's pipette for a field's popover. */
function startPdfPipette(label: string, origin: PdfPipetteOrigin, session: ColorPipetteSession) {
  const editor = origin === 'bar' ? openRichTextEditor() : null
  pdfPipetteStore.start({
    label,
    commit: session.commit,
    collect: session.collect,
    onEnd(outcome) {
      if (origin === 'inspector') {
        // Opened from the Inspector: the popover opens again (the field may have gone meanwhile).
        if (session.trigger?.isConnected) session.reopen()
      } else if (editor?.isConnected && outcome === 'cancel') {
        // From the format bar: back to the text (a commit already focused the editor).
        editor.focus()
      }
    },
  })
}

/** The swatch background for a color state. */
export const swatchBackground = (state: PdfFieldState<string | null>) =>
  state.mixed ? MIXED_SWATCH : (state.value ?? 'transparent')

/** The shared color popover (`src/ui/color-popover`) over a PDF field state. */
export function PdfColorPopover({
  label,
  state,
  disabled,
  allowNone,
  noneLabel,
  noneFirst,
  opacity,
  triggerClassName,
  children,
  onCommit,
  onError,
}: PdfColorPopoverProps) {
  const value = state.mixed ? undefined : state.value
  const origin = useContext(PdfPipetteOriginContext)
  return (
    <ColorPopover
      label={label}
      value={value}
      mixed={state.mixed}
      disabled={disabled}
      allowNone={allowNone}
      {...(noneLabel ? { noneLabel } : {})}
      {...(noneFirst ? { noneFirst } : {})}
      opacity={opacity}
      triggerTitle
      triggerClassName={triggerClassName}
      onPick={(color) => onError(onCommit(color))}
      onError={onError}
      {...(origin && !disabled
        ? { onPipette: (session: ColorPipetteSession) => startPdfPipette(label, origin, session) }
        : {})}
    >
      {children(value)}
    </ColorPopover>
  )
}

/** A markup color: the trigger shows the swatch and name, the popover picks one. */
export function PdfColorField({
  label,
  state,
  disabled,
  description,
  override,
  allowNone,
  opacity,
  onCommit,
}: RowProps<string | null> & { allowNone?: boolean; opacity?: ColorPopoverOpacity }) {
  const [error, setError] = useState<string | null>(null)
  const palettes = useColorPaletteSource()
  return (
    <FieldPanelRow title={label} description={description} error={error} override={override}>
      <PdfColorPopover
        label={label}
        state={state}
        disabled={disabled}
        allowNone={allowNone}
        opacity={opacity}
        triggerClassName="w-full justify-start gap-2 px-2"
        onCommit={onCommit}
        onError={setError}
      >
        {(value) => (
          <>
            <span
              aria-hidden="true"
              className="size-4 shrink-0 rounded-full border border-primary-300"
              style={{ background: value ?? 'transparent' }}
            />
            <span className="truncate text-xs">
              {state.mixed ? MIXED_PLACEHOLDER : value ? colorDisplayName(value, palettes) : 'None'}
            </span>
          </>
        )}
      </PdfColorPopover>
    </FieldPanelRow>
  )
}

/**
 * One toggle of the text style row; `aria-pressed="mixed"` while the markups differ. `bar`: the
 * action bar's button (`ActionBarButton`, icon only).
 */
export function StyleToggle({
  label,
  state,
  disabled,
  bar,
  disabledReason,
  children,
  onCommit,
}: {
  label: string
  state: PdfFieldState<boolean>
  disabled?: boolean
  bar?: boolean
  /** Why the toggle is unavailable (a family without bold, FNTQ5): disables it, says why. */
  disabledReason?: string | null | undefined
  children: React.ReactNode
  onCommit: (on: boolean) => void
}) {
  const next = state.mixed || !state.value
  if (bar)
    return (
      <ActionBarButton
        label={label}
        icon={children}
        iconOnly
        pressed={!state.mixed && !!state.value}
        {...(state.mixed ? { 'aria-pressed': 'mixed' as const } : {})}
        {...(disabledReason ? { disabledReason } : {})}
        disabled={disabled || !!disabledReason}
        onClick={() => onCommit(next)}
      />
    )
  return (
    <IconButton
      size="icon-sm"
      variant="ghost"
      label={label}
      aria-pressed={state.mixed ? 'mixed' : !!state.value}
      {...(disabledReason ? { disabledReason } : {})}
      disabled={disabled || !!disabledReason}
      className="aria-pressed:bg-primary-200 aria-[pressed=mixed]:bg-primary-200/50"
      onClick={() => onCommit(next)}
    >
      {children}
    </IconButton>
  )
}

/**
 * A one-line row without a label (the `field-row` slots without the label column, as
 * `FieldPanelRow` always has a label), or in the action bar (`bar`) a group of bar fields. The
 * refusal of the last edit shows under it.
 */
function CompoundRow({
  label,
  bar,
  error,
  override,
  labelled,
  children,
}: {
  label: string
  bar?: boolean
  error: string | null
  /** The Inspector's row with its label and one override mark over every value in it. */
  override?: PdfRowOverride
  /** The row with its label and no mark (a dialog's field panel). */
  labelled?: boolean
  children: React.ReactNode
}) {
  if (bar)
    return (
      <div role="group" aria-label={label} className="editor-action-status-group relative">
        {/* The bar has no label column: the mark leads the group (`PdfBarOverride`). */}
        {override && (
          <OverrideDot
            state={override.active ? 'all' : override.some ? 'some' : 'none'}
            label={override.label}
            from={override.from}
            disabled={override.disabled}
            onReset={override.onReset}
            className="self-center"
          />
        )}
        {children}
        {error && <span className="action-bar-field-error">{error}</span>}
      </div>
    )
  if (override || labelled)
    return (
      <FieldPanelRow title={label} error={error} override={override}>
        <div role="group" aria-label={label} className="flex w-full min-w-0 items-center gap-1">
          {children}
        </div>
      </FieldPanelRow>
    )
  // A row without a label column spans the panel, so it lies over the panel's label-column resizer
  // (`FieldPanel`, z-10): it stays above it, or the middle of its control would only resize.
  return (
    <div data-slot="field-row" className="relative z-[11] flex border-b dark:border-b-[#404754]/20">
      <div
        data-slot="field-row-content"
        className="relative flex min-h-7 w-full flex-1 flex-col items-start justify-center"
      >
        <div role="group" aria-label={label} className="flex w-full items-center gap-1 ps-1">
          {children}
        </div>
        <ErrorMessage error={error} className="field-inline-error" />
      </div>
    </div>
  )
}

/** A color dot in a compound row: the popover's trigger. */
function ColorDot({
  label,
  state,
  disabled,
  allowNone,
  noneLabel,
  noneFirst,
  opacity,
  bar,
  barLabel,
  onCommit,
  onError,
}: {
  label: string
  state: PdfFieldState<string | null>
  disabled?: boolean
  allowNone?: boolean
  noneLabel?: string
  noneFirst?: boolean
  opacity?: ColorPopoverOpacity
  bar?: boolean
  /** The visible label before the dot in the action bar; absent: none (the Line row). */
  barLabel?: string
  onCommit: Commit<string | null>
  onError: (message: string | null) => void
}) {
  const popover = (
    <PdfColorPopover
      label={label}
      state={state}
      disabled={disabled}
      allowNone={allowNone}
      {...(noneLabel ? { noneLabel } : {})}
      {...(noneFirst ? { noneFirst } : {})}
      opacity={opacity}
      triggerClassName={bar ? 'justify-center' : 'size-7 shrink-0 p-0'}
      onCommit={onCommit}
      onError={onError}
    >
      {() => (
        <span
          aria-hidden="true"
          className="size-4 shrink-0 rounded-full border border-primary-300"
          style={{ background: swatchBackground(state) }}
        />
      )}
    </PdfColorPopover>
  )
  return bar ? (
    <ActionBarField width="count" label={barLabel}>
      {popover}
    </ActionBarField>
  ) : (
    popover
  )
}

/**
 * A color of the action bar on its own (`PdfFillStatusField`): its label and a dot opening the
 * shared color popover, the compact form of `PdfColorField`.
 */
export function PdfColorBarField({
  label,
  name,
  state,
  disabled,
  allowNone,
  opacity,
  onCommit,
}: {
  /** The visible label ("Fill"). */
  label: string
  /** The popover's name ("Fill color"). */
  name: string
  state: PdfFieldState<string | null>
  disabled?: boolean
  allowNone?: boolean
  /** Shows this color's opacity in the popover. */
  opacity?: ColorPopoverOpacity
  onCommit: Commit<string | null>
}) {
  const [error, setError] = useState<string | null>(null)
  return (
    <div className="relative">
      <ColorDot
        label={name}
        state={state}
        disabled={disabled}
        allowNone={allowNone}
        opacity={opacity}
        bar
        barLabel={label}
        onCommit={(value) => {
          const message = onCommit(value)
          setError(message)
          return message
        }}
        onError={setError}
      />
      {error && <span className="action-bar-field-error">{error}</span>}
    </div>
  )
}

/** A size or width in points in a compound row. */
function PointsInput({
  label,
  state,
  min,
  max,
  disabled,
  bar,
  onCommit,
}: {
  label: string
  state: PdfFieldState<number>
  min: number
  max: number
  disabled?: boolean
  bar?: boolean
  onCommit: (value: number) => string | null
}) {
  // Points, and any length typed with a unit.
  const input = (
    <PdfPointsInput
      label={label}
      className={bar ? undefined : 'w-20 shrink-0'}
      state={state}
      min={min}
      max={max}
      {...(disabled !== undefined ? { disabled } : {})}
      onCommit={onCommit}
    />
  )
  return bar ? (
    <ActionBarField
      width="count"
      style={{ '--action-bar-field-width': '76px' } as React.CSSProperties}
    >
      {input}
    </ActionBarField>
  ) : (
    input
  )
}

export interface PdfTextStyleFieldProps {
  disabled?: boolean
  /** The action bar's compact form (`PdfTextStyleStatusField`). */
  bar?: boolean
  /** Each part is shown only when it applies to the selection (not null). */
  /** A measurement's row: labelled "Text", with one mark over its values (reset resets them all). */
  override?: PdfRowOverride
  /** The row labelled "Text" without a mark (the condition and types dialogs). */
  labelled?: boolean
  /** The row's label in place of "Text" (a plain markup's "Label style"). */
  label?: string
  sizePt: PdfFieldState<number> | null
  bold: PdfFieldState<boolean> | null
  /**
   * Why Bold is unavailable (`fontBoldUnavailableReason` of the text's family, FNTQ5): the toggle
   * is disabled and says why; a saved bold value stays as it is.
   */
  boldUnavailableReason?: string | null | undefined
  italic: PdfFieldState<boolean> | null
  underline: PdfFieldState<boolean> | null
  strike: PdfFieldState<boolean> | null
  /** Null in the state: `colorNone`'s choice (a label following its line). */
  color: PdfFieldState<string | null> | null
  /**
   * A color choice for no color of its own, named `label` ("Follow line"), offered in the color
   * menu; its pick calls `onCommit`. Absent: a color is always set.
   */
  colorNone?: { label: string; onCommit: () => string | null; first?: boolean }
  maxSizePt: number
  onCommitSize: Commit<number>
  onCommitBold: Commit<boolean>
  onCommitItalic: Commit<boolean>
  onCommitUnderline: Commit<boolean>
  onCommitStrike: Commit<boolean>
  onCommitColor: Commit<string>
}

/**
 * The text style in one row without a label: Bold, Italic, Underline and Strikethrough toggles,
 * the text color as a dot and the size. A Mixed toggle sets the style on every markup on its
 * first click.
 */
export function PdfTextStyleField({
  disabled,
  bar,
  override,
  labelled,
  label,
  sizePt,
  bold,
  boldUnavailableReason,
  italic,
  underline,
  strike,
  color,
  colorNone,
  maxSizePt,
  onCommitSize,
  onCommitBold,
  onCommitItalic,
  onCommitUnderline,
  onCommitStrike,
  onCommitColor,
}: PdfTextStyleFieldProps) {
  const [error, setError] = useState<string | null>(null)
  const commit =
    <V,>(onCommit: Commit<V>) =>
    (value: V) => {
      const message = onCommit(value)
      setError(message)
      return message
    }
  const toggles = [
    {
      label: 'Bold',
      state: bold,
      icon: <Bold />,
      onCommit: onCommitBold,
      disabledReason: boldUnavailableReason,
    },
    { label: 'Italic', state: italic, icon: <Italic />, onCommit: onCommitItalic },
    { label: 'Underline', state: underline, icon: <Underline />, onCommit: onCommitUnderline },
    { label: 'Strikethrough', state: strike, icon: <Strikethrough />, onCommit: onCommitStrike },
  ]
  return (
    <CompoundRow
      label={label ?? (override || labelled ? 'Text' : 'Text style')}
      bar={bar}
      error={error}
      override={override}
      labelled={labelled}
    >
      {toggles.map(
        (toggle) =>
          toggle.state && (
            <StyleToggle
              key={toggle.label}
              label={toggle.label}
              state={toggle.state}
              disabled={disabled}
              disabledReason={'disabledReason' in toggle ? toggle.disabledReason : undefined}
              bar={bar}
              onCommit={commit(toggle.onCommit)}
            >
              {toggle.icon}
            </StyleToggle>
          ),
      )}
      {color && (
        <ColorDot
          label={label ? `${label} color` : 'Text color'}
          state={color}
          disabled={disabled}
          bar={bar}
          {...(colorNone
            ? { allowNone: true, noneLabel: colorNone.label, noneFirst: colorNone.first }
            : {})}
          onCommit={(next) =>
            next ? onCommitColor(next) : colorNone ? commit(colorNone.onCommit)(undefined) : null
          }
          onError={setError}
        />
      )}
      {sizePt && (
        <PointsInput
          label="Size"
          state={sizePt}
          min={1}
          max={maxSizePt}
          disabled={disabled}
          bar={bar}
          onCommit={commit(onCommitSize)}
        />
      )}
    </CompoundRow>
  )
}

/** SVG `stroke-dasharray` of each line pattern in the samples (as the design's line styles). */
const PATTERN_DASHES: Record<PdfLinePattern, string | undefined> = {
  solid: undefined,
  dashed: '6 3',
  dotted: '1 3',
  'dash-dot': '8 3 1 3',
  hidden: '3 3',
}

function LinePatternSample({
  pattern,
  weight = 1.5,
}: {
  pattern: PdfLinePattern
  weight?: number
}) {
  return (
    <svg aria-hidden width="28" height="8" viewBox="0 0 28 8" className="shrink-0">
      <line
        x1="1"
        y1="4"
        x2="27"
        y2="4"
        stroke="currentColor"
        strokeWidth={weight}
        strokeLinecap={pattern === 'dotted' ? 'round' : 'butt'}
        strokeDasharray={PATTERN_DASHES[pattern]}
      />
    </svg>
  )
}

/** The shape that draws nothing: the Size row is hidden while it is chosen. */
const LINE_END_NONE = 'none'

export interface LineEndPanelProps<S extends string> {
  /** The field's name ("Start", "End", "Leader end", "End marks"); the parts' names start with it. */
  label: string
  /** The shapes in order with their samples: `lineEndOptions(side)` or `measureEndMarkOptions()`. */
  options: readonly PdfFieldOption<S>[]
  /** The shape (undefined while Mixed). */
  shape: PdfFieldState<S>
  /** The size, paper mm; `null` is Auto (undefined while Mixed). */
  size: PdfFieldState<number | null>
  /**
   * What Auto draws now, paper mm, where the slider rests while the size is Auto (ES7): a markup's
   * `lineEndSizeMm(lineWidthMm)`, a dimension's `endMarkArrowMm(look)`.
   */
  autoSizeMm: number
  disabled?: boolean
  onCommitShape: Commit<S>
  /** A size in `PDF_END_SIZE_LIMITS_MM`, or `null` for Auto (the typed value cleared). */
  onCommitSize: Commit<number | null>
}

/**
 * The line end popover's body (ES3), on the Pattern popover's parts: the shapes as a list with
 * their samples, and under them a Size row (`NumberSlider` in its Auto mode: empty is Auto, the
 * slider resting at what Auto draws). The Size row is hidden while the shape is None. Shape and
 * size commit on their own, so a Mixed selection keeps the other part of each object; picking a
 * shape keeps the popover open on its size.
 */
export function LineEndPanel<S extends string>({
  label,
  options,
  shape,
  size,
  autoSizeMm,
  disabled,
  onCommitShape,
  onCommitSize,
}: LineEndPanelProps<S>) {
  const [error, setError] = useState<string | null>(null)
  const commit = <V,>(write: Commit<V>, value: V) => {
    const message = write(value)
    setError(message)
    return message
  }
  const current = shape.mixed ? undefined : shape.value
  return (
    <div className="flex min-w-0 flex-col" data-pdf-line-end-panel="">
      <Command value={current ?? MIXED_KEY}>
        <CommandList aria-label={label}>
          <CommandGroup>
            {current === undefined && (
              <CommandItem value={MIXED_KEY} disabled>
                {MIXED_PLACEHOLDER}
              </CommandItem>
            )}
            {options.map((option) => (
              <CommandDetailItem
                key={option.value}
                value={option.value}
                keywords={[option.label]}
                icon={option.sample}
                title={option.label}
                selected={option.value === current}
                selectionMode="check"
                disabled={disabled}
                onSelect={() => {
                  if (option.value !== current) commit(onCommitShape, option.value)
                }}
              />
            ))}
          </CommandGroup>
        </CommandList>
      </Command>
      <FillPatternParts>
        {current !== LINE_END_NONE && (
          <FieldPanelRow
            title="Size"
            description="The end's length on the paper. Empty is Auto: it follows the line width or text size."
          >
            <NumberSlider
              label={`${label} size`}
              value={size.mixed ? undefined : (size.value ?? null)}
              mixed={size.mixed}
              min={PDF_END_SIZE_LIMITS_MM.min}
              max={PDF_END_SIZE_LIMITS_MM.max}
              step={PDF_END_SIZE_STEP_MM}
              inputStep={PDF_END_SIZE_STEP_MM}
              unit="mm"
              mixedAt={autoSizeMm}
              autoValue={autoSizeMm}
              inputClassName={FILL_PATTERN_PART_INPUT_CLASS}
              disabled={disabled}
              onCommit={(value) => commit(onCommitSize, value)}
              onClear={() => commit(onCommitSize, null)}
            />
          </FieldPanelRow>
        )}
      </FillPatternParts>
      <ErrorMessage error={error} className="field-inline-error px-3 pb-2" />
    </div>
  )
}

export interface LineEndPopoverProps<S extends string> extends LineEndPanelProps<S> {
  /** The action bar's compact form (`ActionBarField`). */
  bar?: boolean
  /** The row's mark (one chain field for shape and size, or the shape's alone). */
  override?: PdfRowOverride
  /** The Inspector row's description. */
  description?: string
}

/**
 * A line end field (ES3, ES9) in the Inspector (`FieldPanelRow`) and the action bar (`bar`): a
 * trigger with the shape's sample and name (nothing about the size) opening `LineEndPanel`. Serves
 * a line's Start and End (`lineEndOptions(side)`), a leader's End, and a dimension's End marks
 * (`measureEndMarkOptions()`).
 */
export function LineEndPopover<S extends string>({
  bar,
  override,
  description,
  ...panel
}: LineEndPopoverProps<S>) {
  const [open, setOpen] = useState(false)
  const { label, options, shape, disabled } = panel
  const current = shape.mixed ? undefined : options.find((option) => option.value === shape.value)
  const name = current?.label ?? MIXED_PLACEHOLDER
  const picker = (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-label={label}
          variant="transparent"
          size="sm"
          disabled={disabled}
          title={bar ? name : undefined}
          className={cn('builder-field-input min-w-0 justify-start gap-2 px-2', !bar && 'w-full')}
        >
          {current?.sample ?? <span aria-hidden="true" className="block h-2.5 w-7 shrink-0" />}
          <span className="min-w-0 flex-1 truncate text-left text-xs">{name}</span>
          <ChevronDown className="size-3.5 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-80 p-0"
        // Focus inside the popover, so its Escape closes it and never reaches a running tool.
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          if (isHTMLElement(event.currentTarget)) event.currentTarget.focus()
        }}
      >
        <LineEndPanel {...panel} />
      </PopoverContent>
    </Popover>
  )
  if (bar)
    return (
      <ActionBarField
        width="select"
        label={label}
        style={{ '--action-bar-field-width': '132px' } as React.CSSProperties}
        data-pdf-line-end=""
      >
        {picker}
      </ActionBarField>
    )
  return (
    <FieldPanelRow title={label} description={description} override={override}>
      <div className="flex w-full min-w-0 items-center" data-pdf-line-end="">
        {picker}
      </div>
    </FieldPanelRow>
  )
}

/**
 * A note's Icon in the action bar: the select of the generic `choice` field with each icon drawn
 * beside its name (`NoteIconSample`).
 */
export function PdfNoteIconBarField({
  label,
  value,
  mixed,
  disabled,
  onCommit,
}: {
  label: string
  value: string
  mixed?: boolean
  disabled?: boolean
  onCommit: (icon: PdfNoteIcon) => void
}) {
  return (
    <ActionBarField
      label={label}
      width="select"
      style={{ '--action-bar-field-width': '164px' } as React.CSSProperties}
    >
      <Select
        value={mixed ? '' : value}
        disabled={disabled}
        onValueChange={(next) => {
          if (isPdfNoteIcon(next)) onCommit(next)
        }}
      >
        <SelectTrigger size="xs" aria-label={label} data-pdf-note-icon-select="">
          <SelectValue placeholder={mixed ? MIXED_PLACEHOLDER : undefined} />
        </SelectTrigger>
        <SelectContent>
          {PDF_NOTE_ICONS.map((icon) => (
            <SelectItem key={icon} value={icon}>
              <span className="flex items-center gap-2">
                <NoteIconSample icon={icon} size={14} />
                {NOTE_ICON_LABELS[icon]}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </ActionBarField>
  )
}

export interface PdfLineStyleFieldProps {
  disabled?: boolean
  /** The action bar's compact form (`PdfLineStyleStatusField`). */
  bar?: boolean
  /** A measurement's row: labelled, with one mark over its values (reset resets them all). */
  override?: PdfRowOverride
  /** The row labelled "Line" without a mark (the condition and types dialogs). */
  labelled?: boolean
  /** Each part is shown only when it applies to the selection (not null). Points. */
  widthPt: PdfFieldState<number> | null
  pattern: PdfFieldState<PdfLinePattern> | null
  color: PdfFieldState<string | null> | null
  /** The color's name: "Line color" beside a fill, else "Color". */
  colorLabel: string
  allowNone?: boolean
  /** Shows the line's opacity in the color popover (the Inspector, the dialogs, the action bar). */
  opacity?: ColorPopoverOpacity
  onCommitWidth: Commit<number>
  onCommitPattern: Commit<PdfLinePattern>
  onCommitColor: Commit<string | null>
}

/** The Line picker's popover: the anchored card, as the Label popover's (S8a). */
const PDF_LINE_POPOVER_CLASS = cn(anchoredPopoverClassName, 'w-64')

/** A dismissal of the Line card while the pipette runs: refused. */
const keepForPipette = (event: { preventDefault(): void }) => {
  if (pdfPipetteStore.get().request) event.preventDefault()
}

/**
 * The line drawn in its own color, pattern and weight, then what it reads: a pill in a row; in the
 * action bar the bar field's box is around it, so only the select's chevron is added.
 */
function PdfLineReadout({ bar, widthPt, pattern, color }: PdfLineSummaryParts & { bar?: boolean }) {
  const summary = lineStyleSummary({ widthPt, pattern, color })
  const stroke = color && !color.mixed ? (color.value ?? undefined) : undefined
  return (
    <span
      data-pdf-line-pill=""
      className={cn(
        'inline-flex max-w-full min-w-0 items-center gap-1.5 text-xs',
        bar ? 'w-full' : 'h-6 rounded-full border bg-muted/40 px-2.5',
      )}
    >
      <span
        aria-hidden="true"
        className={cn('inline-flex shrink-0', !stroke && 'text-muted-foreground')}
        style={stroke ? { color: stroke } : {}}
      >
        <LinePatternSample
          pattern={pattern && !pattern.mixed ? (pattern.value ?? 'solid') : 'solid'}
          weight={lineSampleWeight(widthPt)}
        />
      </span>
      <span className={cn('min-w-0 flex-1 truncate', !stroke && 'text-muted-foreground')}>
        {summary}
      </span>
      {bar && <ChevronDown aria-hidden="true" className="size-4 shrink-0 opacity-50" />}
    </span>
  )
}

/**
 * The patterns as a list of their drawn samples, the current one checked; none while Mixed. A pick
 * keeps the popover open on the other parts.
 */
function LinePatternList({
  state,
  disabled,
  onCommit,
}: {
  state: PdfFieldState<PdfLinePattern>
  disabled?: boolean
  onCommit: (pattern: PdfLinePattern) => void
}) {
  return (
    <div role="group" aria-label="Line style" className="flex flex-col border-t p-1">
      {PDF_LINE_PATTERNS.map((entry) => {
        const current = !state.mixed && state.value === entry
        return (
          <button
            key={entry}
            type="button"
            aria-pressed={current}
            disabled={disabled}
            data-pdf-line-pattern={entry}
            className="flex h-7 w-full cursor-pointer items-center gap-2 rounded-md px-1.5 text-xs outline-hidden hover:bg-primary-200/40 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-info disabled:cursor-default disabled:opacity-60"
            onClick={() => {
              if (!current) onCommit(entry)
            }}
          >
            <LinePatternSample pattern={entry} />
            <span className="min-w-0 flex-1 truncate text-start">{LINE_PATTERN_LABELS[entry]}</span>
            {current && <Check aria-hidden="true" className="size-3.5 shrink-0" />}
          </button>
        )
      })}
    </div>
  )
}

/**
 * The line opening its card, the Label picker's pattern: in the action bar a bar field's box, as
 * its selects, in a row the row's width with a pill. Each part commits on its own, so a Mixed
 * selection keeps the other parts of each markup and the card stays open.
 */
function PdfLinePicker({
  bar,
  disabled,
  widthPt,
  pattern,
  color,
  colorLabel,
  allowNone,
  opacity,
  onCommitWidth,
  onCommitPattern,
  onCommitColor,
}: Omit<PdfLineStyleFieldProps, 'override' | 'labelled'>) {
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const card = useRef<HTMLDivElement>(null)
  const commit =
    <V,>(onCommit: Commit<V>) =>
    (value: V) => {
      const message = onCommit(value)
      setError(message)
      return message
    }
  const onOpenChange = (next: boolean) => {
    // A click outside unmounts the width before its blur: a typed value is committed first.
    const typing = card.current?.ownerDocument.activeElement
    if (!next && isHTMLElement(typing) && card.current?.contains(typing)) typing.blur()
    setError(null)
    setOpen(next)
  }
  const picker = (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Line"
          aria-expanded={open}
          title={lineStyleSummary({ widthPt, pattern, color })}
          disabled={disabled}
          data-pdf-line-trigger=""
          className={cn(
            'min-w-0 cursor-pointer outline-hidden focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-info disabled:cursor-default disabled:opacity-60',
            !bar &&
              'flex h-full min-h-7 w-full items-center rounded-md ps-1 hover:bg-primary-200/40 data-[state=open]:bg-primary-200/40',
          )}
        >
          <PdfLineReadout bar={bar} widthPt={widthPt} pattern={pattern} color={color} />
        </button>
      </PopoverTrigger>
      <PopoverContent
        ref={card}
        align={bar ? 'start' : 'end'}
        className={PDF_LINE_POPOVER_CLASS}
        data-pdf-line-popover=""
        // The popover, never the header's Close, whose tooltip would take the first Escape.
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          if (isHTMLElement(event.currentTarget)) event.currentTarget.focus()
        }}
        // The pipette's clicks and Esc are its own: its color popover opens again from this card.
        onInteractOutside={keepForPipette}
        onEscapeKeyDown={keepForPipette}
      >
        <AnchoredCardHeader className="h-7.5 gap-0.5 pr-1 pl-2.5">
          <Minus aria-hidden="true" className="size-3.5 shrink-0" />
          <strong className="min-w-0 flex-1 truncate px-1 text-[13px] font-semibold">Line</strong>
          <IconButton
            size="icon-2xs"
            label="Close line"
            // Keeps the field's focus, so closing commits what is typed.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onOpenChange(false)}
          >
            <X />
          </IconButton>
        </AnchoredCardHeader>
        <div className="flex items-center gap-2 border-t px-2 py-1.5">
          {widthPt && (
            <>
              <span className="shrink-0 text-xs text-muted-foreground">Width</span>
              <PointsInput
                label="Line width"
                state={widthPt}
                min={0}
                max={MAX_LINE_WIDTH_PT}
                disabled={disabled}
                onCommit={commit(onCommitWidth)}
              />
            </>
          )}
          {color && (
            <>
              <span className="ms-auto shrink-0 text-xs text-muted-foreground">Color</span>
              <ColorDot
                label={colorLabel}
                state={color}
                disabled={disabled}
                allowNone={allowNone}
                opacity={opacity}
                onCommit={commit(onCommitColor)}
                onError={setError}
              />
            </>
          )}
        </div>
        {pattern && (
          <LinePatternList state={pattern} disabled={disabled} onCommit={commit(onCommitPattern)} />
        )}
        {error && (
          <p role="alert" className="border-t px-2.5 py-1.5 text-xs text-[var(--destructive)]">
            {error}
          </p>
        )}
      </PopoverContent>
    </Popover>
  )
  return bar ? (
    <ActionBarField
      width="select"
      style={{ '--action-bar-field-width': '152px' } as React.CSSProperties}
    >
      {picker}
    </ActionBarField>
  ) : (
    picker
  )
}

/**
 * The Line row, the one border control of every markup, takeoff object, link, form field and
 * connector: the Line picker where the kind has a width or a pattern, in the Inspector, the dialogs
 * and, compact, the action bar. A kind with only a color (a note, a stamp) keeps its dot, one click
 * from the palette.
 */
export function PdfLineStyleField(props: PdfLineStyleFieldProps) {
  const { disabled, bar, override, labelled, color, colorLabel, allowNone, opacity } = props
  const { onCommitColor } = props
  const [error, setError] = useState<string | null>(null)
  const picked = !!props.widthPt || !!props.pattern
  return (
    <CompoundRow
      label="Line"
      bar={bar}
      error={picked ? null : error}
      override={override}
      labelled={labelled}
    >
      {picked ? (
        <PdfLinePicker {...props} />
      ) : (
        color && (
          <ColorDot
            label={colorLabel}
            state={color}
            disabled={disabled}
            allowNone={allowNone}
            opacity={opacity}
            bar={bar}
            onCommit={(value) => {
              const message = onCommitColor(value)
              setError(message)
              return message
            }}
            onError={setError}
          />
        )
      )}
    </CompoundRow>
  )
}

/** The pattern list's entries: None first, then every drafting pattern. */
const FILL_PATTERN_ENTRIES: readonly RegionFillPattern[] = ['none', ...DRAFTING_FILL_PATTERNS]

/** The pattern the shared list shows: undefined while Mixed, `none` for no pattern. */
const fillPatternShown = (state: PdfFillPatternFieldState): RegionFillPattern | undefined =>
  state.pattern.mixed ? undefined : (state.pattern.value ?? 'none')

export interface PdfFillPatternPanelProps {
  state: PdfFillPatternFieldState
  disabled?: boolean
  /** The parts' names start with it (default "Pattern": "Pattern color", "Pattern spacing"). */
  label?: string
  /** Shows the opacity the pattern follows, the fill's (FO2), in its color's popover. */
  opacity?: ColorPopoverOpacity
  onCommit: Commit<PdfFillPatternPatch>
  /** After None is picked (the popover closes). */
  onCleared?: () => void
}

/**
 * The Pattern popover's body on the shared `FillPatternList` and `FillPatternParts`: the patterns,
 * None first, and while a pattern is set (or Mixed) its Color, Spacing (page mm) and Angle under
 * them. Each part commits on its own (`PdfFillPatternPatch`), so a Mixed selection keeps the other
 * parts of each markup; picking a pattern keeps the popover open on its parts.
 */
export function PdfFillPatternPanel({
  state,
  disabled,
  label = 'Pattern',
  opacity,
  onCommit,
  onCleared,
}: PdfFillPatternPanelProps) {
  const paperUnits = usePdfPaperUnits()
  const [error, setError] = useState<string | null>(null)
  const commit = (patch: PdfFillPatternPatch) => {
    const message = onCommit(patch)
    setError(message)
    return message
  }
  const shown = fillPatternShown(state)
  return (
    <div className="flex min-w-0 flex-col" data-pdf-fill-pattern-panel="">
      <FillPatternList
        label={label}
        patterns={FILL_PATTERN_ENTRIES}
        value={shown}
        disabled={disabled}
        onSelect={(next) => {
          const pattern = isDraftingFillPattern(next) ? next : null
          if (shown === undefined || next !== shown) commit({ pattern })
          if (pattern === null) onCleared?.()
        }}
      />
      <FillPatternParts>
        {fillPatternShowsParts(state) && (
          <>
            <FieldPanelRow title="Color">
              <ColorDot
                label={`${label} color`}
                state={state.color}
                disabled={disabled}
                opacity={opacity}
                onCommit={(value) => (value ? commit({ color: value }) : null)}
                onError={setError}
              />
            </FieldPanelRow>
            <FieldPanelRow
              title="Spacing"
              description="The distance between the pattern's lines on the page."
            >
              <PaperNumberSlider
                label={`${label} spacing`}
                value={state.spacingMm.mixed ? undefined : state.spacingMm.value}
                mixed={state.spacingMm.mixed}
                min={PDF_FILL_PATTERN_MIN_SPACING_MM}
                max={PDF_FILL_PATTERN_LIMITS.maxSpacingMm}
                step={0.5}
                unit={paperUnits}
                paper={{ context: pdfPaperLengthContext(paperUnits), paperUnits }}
                mixedAt={PDF_FILL_PATTERN_MIN_SPACING_MM}
                inputClassName={FILL_PATTERN_PART_INPUT_CLASS}
                disabled={disabled}
                onCommit={(spacingMm) => commit({ spacingMm })}
              />
            </FieldPanelRow>
            <FieldPanelRow title="Angle" description="The pattern turned counterclockwise.">
              <AngleDial
                label={`${label} angle`}
                value={state.angleDeg.mixed ? undefined : state.angleDeg.value}
                mixed={state.angleDeg.mixed}
                inputClassName={FILL_PATTERN_PART_INPUT_CLASS}
                disabled={disabled}
                onCommit={(angleDeg) => commit({ angleDeg })}
              />
            </FieldPanelRow>
          </>
        )}
      </FillPatternParts>
      <ErrorMessage error={error} className="field-inline-error px-3 pb-2" />
    </div>
  )
}

export interface PdfFillPatternFieldProps {
  state: PdfFillPatternFieldState
  disabled?: boolean
  /** The action bar's compact form (`PdfFillPatternStatusField`). */
  bar?: boolean
  /** The mark over the whole pattern (one chain field): its reset resets every part. */
  override?: PdfRowOverride
  /** The row's label (default "Pattern"). */
  label?: string
  /** `PdfFillPatternPanelProps.opacity`. */
  opacity?: ColorPopoverOpacity
  onCommit: Commit<PdfFillPatternPatch>
}

/**
 * The Pattern row under Fill, as the builder's region pattern rows (`PatternLayerRows`): the shared
 * `FillPatternPopover` trigger opening `PdfFillPatternPanel`, which holds the list and the
 * pattern's Color, Spacing and Angle, in the Inspector and the action bar (`bar`) alike.
 */
export function PdfFillPatternField({
  state,
  disabled,
  bar,
  override,
  label = 'Pattern',
  opacity,
  onCommit,
}: PdfFillPatternFieldProps) {
  const [open, setOpen] = useState(false)
  const picker = (
    <FillPatternPopover
      label={label}
      value={fillPatternShown(state)}
      disabled={disabled}
      bar={bar}
      open={open}
      onOpenChange={setOpen}
    >
      <PdfFillPatternPanel
        state={state}
        disabled={disabled}
        label={label}
        opacity={opacity}
        onCommit={onCommit}
        onCleared={() => setOpen(false)}
      />
    </FillPatternPopover>
  )
  if (bar)
    return (
      <ActionBarField
        width="select"
        label={label}
        style={{ '--action-bar-field-width': '132px' } as React.CSSProperties}
        data-pdf-fill-pattern=""
      >
        {picker}
      </ActionBarField>
    )
  return (
    <FieldPanelRow
      title={label}
      description="A hatch drawn over the fill color, from the page's origin."
      override={override}
    >
      <div className="flex w-full min-w-0 items-center" data-pdf-fill-pattern="">
        {picker}
      </div>
    </FieldPanelRow>
  )
}
