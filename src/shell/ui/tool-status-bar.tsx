/**
 * The one bar of a running hosted tool (TU-HOST-3): a tool describes its bar as a `ToolStatusRow`
 * (title, prompt, error, snap label, the options row's fields, Cancel and Accept) and this renders
 * it through `EditorActionStatus`. The fields here are generic: a switch, a choice, a count, a slider, a
 * length, a text and a group. An app adds its own field kinds (`X`) and draws them through
 * `renderField` (the design's annotation type and parameter text: `src/ui/tool-status-fields.tsx`).
 * A field's unfinished text stays here (or with the caller, `FieldText`); the tool gets a value
 * when one parses (`emit`).
 */
import {
  Fragment,
  type ComponentType,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
  useSyncExternalStore,
} from 'react'
import { ownerWindow } from '../../app-windows/owner'
import { useBarEntriesPart } from '../command-line/bar-entries-scope'
import { statusBarEntries, type StatusFieldTranslator } from '../command-line/status-bar-entries'
import { barSwitchKeyLabel, type BarSwitch } from '../actions/bar-switch-keys'
import { barModeKeyLabel, type BarMode } from '../actions/bar-mode-keys'
import { defaultUnitFor, formatDisplayLength, type DisplayPreferences } from '../../units/display'
import { parseLength, type DesignUnits } from '../../units/length'
import { actionIcon, type ColourIconId } from '../../ui/colour-icons/action-icon'
import { ActionBarField } from './action-bar-field'
import { ActionBarSliderField } from './action-bar-slider-field'
import { Input } from '../../ui/components/input'
import { Kbd, KbdGroup } from '../../ui/components/kbd'
import { MIXED_PLACEHOLDER } from '../../ui/measurement-field'
import { GalleryPicker, type GalleryOption, type GalleryRow } from '../../ui/gallery-picker'
import { galleryPicture } from '../../ui/gallery-pictures'
import { GALLERY_SECONDARY_MAX } from '../../ui/mixed-controls'
import { RadioTab, RadioTabItem } from '../../ui/components/radio-tab'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../ui/components/select'
import { cn } from '../../ui/lib/utils'
import { RecordPicker } from '../../ui/record-picker'
import '../../ui/level-offset-field.css'
import { StatusChoicePicker } from './status-choice-picker'
import { StatusCommitInput } from './status-commit-input'
import { useRibbonButtonsShowing } from './ribbon/ribbon-visibility'
import { ActionBarButton, EditorActionStatus, type TouchKeyRowProps } from './editor-action-status'

/**
 * What a bar button asks of the editor. The routes differ per tool today and are kept as data:
 * - `enter`: the tool's own Enter; `focus`: the canvas takes the focus after it; `clears`: a step
 *   without an error clears the viewport error (Offset's Distance).
 * - `reset-draft`: the editor's shared reset (Move, Copy, Array).
 * - `end-tool`: the reset that also ends wall drawing (Align, Trim, Split).
 * - `end`: the tool's own `cancel` (Offset).
 * - `host-cancel`: the session ends without side effects, the viewport error clears and the canvas
 *   takes the focus on the next frame (Rotate, Mirror).
 * - `finish`: the session's Finish whatever runs inside it (the PDF's sketch sessions).
 * - `drop-draft`: the tool's unfinished draft goes, unsaved, and the tool stays (a PDF drawing
 *   tool's red Discard points).
 */
export type ToolBarCommand =
  | { run: 'enter'; focus: boolean; clears?: true }
  | { run: 'reset-draft' }
  | { run: 'end-tool' }
  | { run: 'end' }
  | { run: 'host-cancel' }
  /**
   * The session's own Finish (the PDF's sketch sessions): a tool running inside the session ends
   * and the session is accepted, never the inner tool's Enter.
   */
  | { run: 'finish' }
  /**
   * Backspace's step of a drawing tool: the last placed point goes, exactly as the key removes it.
   */
  | { run: 'step-back' }
  /**
   * The red Drop of a drawing tool: the unfinished draft goes without being saved, where Escape
   * would save it, and the tool stays armed.
   */
  | { run: 'drop-draft' }
  /**
   * Escape from inside a bar field (Drop/Raise segment's Height): the field drops its unfinished
   * text, and the running tool gets the Escape as if typed on the canvas, so it steps back.
   */
  | { run: 'escape' }

/** Cancel or Accept of a tool's bar. */
export interface StatusButton {
  /** Accessible name and tooltip ("Cancel move"). */
  label: string
  /** Visible text when it is not "Cancel" / "Accept". */
  text?: string
  command: ToolBarCommand
  /** Why the button does nothing now (Finish of an invalid sketch): disabled, the reason as tooltip. */
  disabledReason?: string
  /** The key the button names; absent: the bar's own (Esc, Enter); null: none. */
  shortcut?: string | null
  /** An Accept that keeps no disabled place on the bar once it is gone (`ActionStatusEndAction`). */
  held?: false
}

/**
 * DOM data attributes of a field or option that browser specs and styles address
 * (`data-slope-preset`), kept when a bar moves from hand-written React to fields.
 */
export type StatusFieldData = Readonly<Record<`data-${string}`, string | boolean>>

/** One option of a `choice` field. */
export interface StatusChoiceOption {
  value: string
  label: string
  tooltip: string
  /** A colour icon id (CI9) or a generic control's component (CI7), drawn by `ActionBarButton`. */
  icon?: ColourIconId | ComponentType
  barKey?: string
  /** The mode key that picks the option while it shows (`BAR_MODE_KEYS`), shown as `barKey`. */
  barMode?: BarMode
  /** Short names the command line matches as well as the label (CL11: `ext`, `ctr`). */
  aliases?: readonly string[]
  data?: StatusFieldData
  /** `as: 'gallery'`: the tile's picture, a `galleryPicture` key (gallery rollout). */
  picture?: string
  /**
   * `as: 'select'` / `'buttons'`: `heading`, `detail`, `badge` draw a select as a searchable
   * picker (`StatusChoicePicker`). `disabledReason` disables the single option (on `buttons` and
   * `select`) and shows the reason in its tooltip / row.
   */
  heading?: string
  detail?: string
  badge?: string
  disabledReason?: string
}

/** Whether a select's options ask for the searchable picker (groups, details, badges, reasons). */
export const isPickerChoice = (options: readonly StatusChoiceOption[]): boolean =>
  options.some(
    (option) =>
      option.heading !== undefined ||
      option.detail !== undefined ||
      option.badge !== undefined ||
      option.disabledReason !== undefined,
  )

/**
 * The tiles of a `gallery` choice (gallery rollout, `GR-S`): the label as the caption, the
 * `picture` key's drawing, the tooltip as the second line only when it is short (GP10), and the
 * option's `data` on its tile (`true` as an empty attribute, `false` left out). In a gallery with
 * pictures, an option with neither picture nor icon is a row under the tiles (GP6, `MED1`).
 */
export function statusGalleryOptions(options: readonly StatusChoiceOption[]): {
  options: GalleryOption[]
  rows?: GalleryRow[]
} {
  const tiles = options.map((option): GalleryOption => {
    const picture = galleryPicture(option.picture)
    const icon = option.icon ? actionIcon(option.icon, 14, 'shrink-0') : undefined
    const itemProps = option.data && dataAttributes(option.data)
    return {
      value: option.value,
      title: option.label,
      ...(secondLine(option) ? { secondary: secondLine(option) } : {}),
      ...(picture !== undefined ? { picture } : {}),
      ...(icon ? { icon } : {}),
      ...(itemProps ? { itemProps } : {}),
    }
  })
  if (!tiles.some(({ picture }) => picture !== undefined)) return { options: tiles }
  const isRow = ({ picture, icon }: GalleryOption) => picture === undefined && !icon
  const rows = tiles.filter(isRow).map(({ secondary: _secondary, ...row }): GalleryRow => row)
  return rows.length ? { options: tiles.filter((tile) => !isRow(tile)), rows } : { options: tiles }
}

/**
 * A tile's second line: its explicit `detail` when given, else its tooltip when short and not a
 * restatement of the caption ("Circle" under "Circle", "Approved stamp" under "Approved").
 */
function secondLine(option: StatusChoiceOption): string | undefined {
  const detail = option.detail?.trim()
  if (detail) return detail
  const tip = option.tooltip?.trim()
  if (!tip || tip.length > GALLERY_SECONDARY_MAX) return undefined
  return tip.toLowerCase().startsWith(option.label.trim().toLowerCase()) ? undefined : tip
}

/** A field's `data` as string attributes: `true` an empty attribute, `false` none. */
const dataAttributes = (data: StatusFieldData): Record<string, string> =>
  Object.fromEntries(
    Object.entries(data)
      .filter(([, value]) => value !== false)
      .map(([key, value]) => [key, value === true ? '' : String(value)]),
  )

/** The letter shown on a choice option: its bar key, or its mode key uppercased. */
const optionKey = (option: StatusChoiceOption): string | undefined =>
  option.barKey ?? (option.barMode && barModeKeyLabel(option.barMode))

/** An app's own kind of field (`kind` differs from the generic kinds below). */
export interface AppStatusField {
  kind: string
  field: string
}

/** What any generic field of a row may carry besides its kind's own (an app kind adds its own). */
export interface StatusFieldPlace {
  /**
   * Its priority in the options row (`ActionBarControl`): when the bar is too narrow the lowest
   * move into `More ▾` first, the later first among equals. Absent: 0.
   */
  priority?: number
  /**
   * The ribbon group the field is lent to (a placement tool's Draw shapes on its `Modify | Place
   * <Kind>` tab): the bar shows it only while the ribbon's buttons are hidden (collapsed, under 800
   * px, or a tile window). It stays a command line entry either way.
   */
  ribbon?: string
}

/**
 * One field of a tool's options row; `field` names the value for `applyTyped`. `X`: the app's own
 * kinds, drawn by `renderField`.
 */
export type StatusField<X extends AppStatusField = never> =
  | (StatusFieldPlace & GenericStatusFieldKind<X>)
  | X

/** The generic kinds of a field (`StatusField`), drawn by the bar itself. */
type GenericStatusFieldKind<X extends AppStatusField> =
  | {
      kind: 'switch'
      field: string
      label: string
      tooltip: string
      on: boolean
      /** The canvas takes the focus on the next frame after a click. */
      focus?: true
      /**
       * A switch a key toggles while it shows, its key on the button: `barSwitch` (`BAR_SWITCH_KEYS`:
       * Repeat, Single and Multi of Align's and Trim's bar), `barMode` (`BAR_MODE_KEYS`: Mirror's
       * Copy …), else `barKey`, a key the tool itself handles (Reference point's N).
       */
      barSwitch?: BarSwitch
      barMode?: BarMode
      barKey?: string
      /** Short names the command line matches as well as the label (CL11). */
      aliases?: readonly string[]
      /** Why the switch does nothing now: disabled, the reason as tooltip. */
      disabledReason?: string
      /**
       * A click that turns it on puts the cursor in the bar's input of this accessible name, on
       * the next frame (a distance the switch needs and that is not set yet: Draw offset at 0).
       */
      focusOnTurnOn?: string
      data?: StatusFieldData
    }
  | {
      kind: 'choice'
      field: string
      /** Accessible name of the group. */
      label: string
      /** `select`: a dropdown, for a list that grows with the design (one entry per level). */
      /** `gallery`: picture tiles in a popover (the options give `picture`). */
      as: 'buttons' | 'tabs' | 'select' | 'gallery'
      /** `gallery` only: tiles per row (default 3). Mixed shows as the trigger's placeholder. */
      columns?: number
      /** `gallery` only: a tile's width in rem (default the picker's; WLG8). */
      tileWidthRem?: number
      value: string
      /**
       * `icon`: drawn on the button or, with `iconOnly`, the tab (not `select`). `barKey`: the letter that picks the option
       * while the bar shows (a sketch bar key, uppercased), shown as the builder's sketch bar does.
       */
      options: readonly StatusChoiceOption[]
      /** `buttons` and `tabs`: the options' icons without their labels (the tooltips name them). */
      iconOnly?: boolean
      /** `tabs`: the options' icons before their labels. */
      withIcons?: true
      /** `buttons`: the label shown before the buttons, as a field's ("Measure to"). `select` and `gallery`: set `false` to omit the visible label while keeping `label` as the accessible name and command-line entry. */
      labelShown?: boolean
      /**
       * `buttons`, `select` and `gallery`: why no option can be chosen now (disabled, the reason
       * as tooltip).
       */
      disabledReason?: string
      /** On the field's wrapper (the select's field, the buttons' group). */
      data?: StatusFieldData
      /** Short names the command line matches as well as the label (CL11). */
      aliases?: readonly string[]
      /** The values it stands for differ: no option is chosen (a select reads "Mixed"). */
      mixed?: boolean
      /** A select or a gallery only. */
      disabled?: boolean
      /**
       * `select` only: the app's own control in place of the dropdown (Place fitting's Fitting, the
       * Component picker with type pictures), given the bar's field wrapper and a `choose` that
       * applies a value as an option's would. `options` still name the values (the command line
       * reads them). `emitField` applies a value to another of the tool's fields (a picker footer's
       * own setting: the Connection tool's rule set).
       */
      render?: (
        choose: (value: string) => void,
        emitField?: (field: string, value: string) => void,
      ) => ReactNode
    }
  | {
      kind: 'count'
      field: string
      label: string
      /** Accessible name of the input. */
      name: string
      title: string
      value: number
      min: number
      max: number
      /**
       * A signed number rather than a count: negative and decimal values within `min` and `max`
       * are valid (a joint's Min and Max in degrees or millimeters). Absent: whole numbers ≥ 0.
       */
      signed?: true
      /** Short names the command line matches as well as the label (CL11). */
      aliases?: readonly string[]
    }
  | {
      /** A whole number as a slider and a typed value (`ActionBarSliderField`: Opacity). */
      kind: 'slider'
      field: string
      label: string
      value: number
      min: number
      max: number
      step?: number
      /** After the number ("%"). */
      unit?: string
      /** The values it stands for differ: the input reads "Mixed". */
      mixed?: boolean
      disabled?: boolean
      /** Short names the command line matches as well as the label (CL11). */
      aliases?: readonly string[]
    }
  | {
      kind: 'length'
      field: string
      label: string
      /** Accessible name of the input. */
      name: string
      className?: string
      valueMm: number
      units: DesignUnits
      /**
       * The design's display preferences: the value shows in their rounding and decimal places.
       * Absent: `units` at the default rounding.
       */
      preferences?: DisplayPreferences
      /** Enter in the input: the value applies, then this runs. */
      enter?: ToolBarCommand
      /** Zero and negative values are valid (a signed offset); absent: positive only. */
      signed?: true
      /** In a `joined` group: the word inside the segment, before the value ("Out", "Up"). */
      word?: string
      /** No value yet: the input is empty, `valueMm` is not shown or applied. */
      blank?: true
      /** With `blank`: the input takes the focus when it first shows blank. */
      focusWhenBlank?: true
      /** Why the field takes no value now: disabled, the reason as tooltip. */
      disabledReason?: string
      /** Short names the command line matches as well as the label (CL11: `off`). */
      aliases?: readonly string[]
    }
  | {
      /** Free text; the tool gets each text that is not blank as it is typed. */
      kind: 'text'
      field: string
      label: string
      /** Accessible name of the input. */
      name: string
      /** The input's tooltip. */
      title?: string
      value: string
      maxLength?: number
      /**
       * The field tokens the text may hold; the app's `renderField` lists them in a help popover
       * after the input (the design's, `src/ui/tool-status-fields.tsx`).
       */
      tokens?: readonly (readonly [token: string, text: string])[]
      /** Short names the command line matches as well as the label (CL11). */
      aliases?: readonly string[]
    }
  | {
      /**
       * A value typed as text and committed on Enter or blur (a slope, a height that may be
       * negative); Escape restores the shown value. The tool gets the committed text, which
       * `parse` reads (null: it does not, the input is marked invalid and nothing is emitted).
       */
      kind: 'commit'
      field: string
      label: string
      /** Accessible name of the input. */
      name: string
      /** The value now, as shown (empty or "Mixed" when there is none). */
      value: string
      /** The input's numeric keypad (a slope or a length). */
      numericKind: 'length' | 'slope'
      parse: (text: string) => unknown | null
      disabled?: boolean
      /**
       * Enter in the field: its text is emitted, then this command runs (`run: 'enter'` offers the
       * tool its Enter, so a held edit commits). Absent: Enter only emits the text.
       */
      enter?: ToolBarCommand
      /**
       * Escape in the field: its unfinished text is dropped (never emitted), the field blurs and
       * this command runs (`run: 'escape'`: the tool steps back). Absent: Escape only restores.
       */
      escape?: ToolBarCommand
      /** Each edit whose text parses is emitted as it is typed (the tool's ghost follows). */
      live?: true
      /** The field takes the focus, with its text selected, when this turns true. */
      focus?: boolean
      /** Short names the command line matches as well as the label (CL11). */
      aliases?: readonly string[]
    }
  | {
      /** A value the bar shows and nothing types (the slope a slope arrow's heights make). */
      kind: 'readout'
      field: string
      label: string
      value: string
      data?: StatusFieldData
      /**
       * A store the value follows between renders (the Pipe tool's run readout per pointer move):
       * the bar shows `live.get()` while it is not empty, else `value`.
       */
      live?: StatusLiveText
    }
  | {
      /**
       * A command of the bar (CL12: Remove last point, Close loop): a click runs `command` when
       * given, else emits `true` for `field`.
       */
      kind: 'button'
      field: string
      label: string
      tooltip?: string
      /** Visible text when it differs from the label. */
      text?: string
      /** A colour icon id (CI9) or a generic control's component (CI7). */
      icon?: ColourIconId | ComponentType
      iconOnly?: boolean
      barKey?: string
      command?: ToolBarCommand
      /** Why the button does nothing now: disabled, the reason as tooltip. */
      disabledReason?: string
      /** Short names the command line matches as well as the label (CL11). */
      aliases?: readonly string[]
      data?: StatusFieldData
    }
  | {
      kind: 'group'
      label: string
      fields: readonly StatusField<X>[]
      /** Names the group for an app's `renderField` that draws it as one control (Draw offset). */
      id?: string
      /**
       * The fields as one bordered control after the visible `label` (`level-offset-field.css`):
       * a level select and its offset, or a profile's Out and Up offsets.
       */
      joined?: true
    }
  | {
      /** A thin line between two parts of the row (what only placing has, after the rest). */
      kind: 'divider'
      field: string
    }

/** A tool's options row; with `className` the fields sit in a wrapper that keeps their keys. */
export interface StatusRow<X extends AppStatusField = never> {
  className?: string
  fields: readonly StatusField<X>[]
}

/** A hosted tool's bar, as the tool describes it for its state. */
export interface ToolStatusRow<X extends AppStatusField = never> {
  /** The bar's accessible name. */
  label: string
  className: string
  /**
   * Where the bar mounts: before or after the action bar in the viewport column, among the
   * action overlays, or in the action bar's stack. Optional: Builder routes all rows through the
   * single action-bar stack while PDF tools still set it.
   */
  slot?: 'before' | 'after' | 'overlays' | 'stack'
  title: string
  /** The tool's shortcut, or all of them as a chip each, shown after the title. */
  keys?: string | readonly string[]
  prompt: string
  /** Replaces the prompt while shown. */
  error?: string | null
  snap?: string
  row?: StatusRow<X>
  /**
   * The row's fields sit in the context row after the title, so the bar keeps one row (Align's and
   * Trim's Repeat switch); absent: in the options row below.
   */
  inline?: boolean
  cancel?: StatusButton
  accept?: StatusButton
}

/** A field's unfinished text held by the caller (a canvas digit can start it). */
export interface FieldText {
  text: string | null
  setText: (text: string | null) => void
  inputRef?: RefObject<HTMLInputElement | null>
}

/** The generic kinds only. */
type GenericStatusField = StatusField

export type StatusFieldEmit<X extends AppStatusField = never> = (
  field: StatusField<X>,
  value: number | string | boolean,
) => void

/** The generic fields' emit (an app's `StatusFieldEmit<X>` takes these as well). */
type Emit = StatusFieldEmit

/**
 * Draws a field of the app before the generic kinds are tried: its own kinds (`X`), or a generic
 * one it draws differently (a text with tokens). `undefined`: the generic field, if any.
 */
export type StatusFieldRenderer<X extends AppStatusField = never> = (
  field: StatusField<X>,
  emit: StatusFieldEmit<X>,
) => ReactNode | undefined

/**
 * The value a count field's text stands for within `min` and `max`, or null: a whole number ≥ 0,
 * or with `signed` any number with an optional sign and decimals ("−10", "-12.5").
 */
export const parsedCount = (
  text: string,
  min: number,
  max: number,
  signed = false,
): number | null => {
  const trimmed = text.trim().replace(/^\u2212/, '-')
  if (!(signed ? /^[-+]?(\d+\.?\d*|\.\d+)$/ : /^\d+$/).test(trimmed)) return null
  const count = Number(trimmed)
  return Number.isFinite(count) && count >= min && count <= max ? count : null
}

/** The format a length field shows and reads in: the design's preferences, else its units. */
export const lengthFieldFormat = (
  units: DesignUnits,
  preferences?: DisplayPreferences,
): DisplayPreferences => preferences ?? { displayUnits: units }

const parsedLength = (text: string, format: DisplayPreferences, signed = false) => {
  const result = parseLength(text, defaultUnitFor(format))
  return result.ok && (signed || result.millimeters > 0) ? result.millimeters : null
}

function CountField({
  field,
  emit,
}: {
  field: Extract<GenericStatusField, { kind: 'count' }>
  emit: Emit
}) {
  const [countText, setCountText] = useState(String(field.value))
  useEffect(() => setCountText(String(field.value)), [field.value])
  const signed = !!field.signed
  const countValid = parsedCount(countText, field.min, field.max, signed) !== null
  return (
    <ActionBarField label={field.label} width="count">
      <Input
        size="sm"
        aria-label={field.name}
        numericKind={signed ? 'number' : 'integer'}
        min={field.min}
        max={field.max}
        inputMode={signed ? 'text' : 'numeric'}
        value={countText}
        aria-invalid={!countValid}
        title={field.title}
        onChange={(event) => {
          setCountText(event.target.value)
          const count = parsedCount(event.target.value, field.min, field.max, signed)
          if (count !== null) emit(field, count)
        }}
      />
    </ActionBarField>
  )
}

/**
 * The value Enter applies in a length field, from its unfinished text (null: none typed); null:
 * nothing to apply. A blank field has no value in use, so an empty text stays as it is.
 */
export const lengthFieldEntered = (
  field: Extract<GenericStatusField, { kind: 'length' }>,
  text: string | null,
): number | null => {
  if (field.blank && !text?.trim()) return null
  if (text === null) return field.valueMm
  return parsedLength(text, lengthFieldFormat(field.units, field.preferences), !!field.signed)
}

/** Whether a length field's text reads as a value; an empty blank field is as it should be. */
export const lengthFieldValid = (
  field: Extract<GenericStatusField, { kind: 'length' }>,
  text: string | null,
): boolean =>
  text === null || !!(field.blank && !text.trim()) || lengthFieldEntered(field, text) !== null

function LengthField({
  field,
  emit,
  run,
  held,
  segment = false,
}: {
  field: Extract<GenericStatusField, { kind: 'length' }>
  emit: Emit
  run?: (command: ToolBarCommand, value: number) => void
  held?: FieldText
  /** A segment of a joined control: no label, the segment's input. */
  segment?: boolean
}) {
  const own = useState<string | null>(null)
  const text = held ? held.text : own[0]
  const setText = held ? held.setText : own[1]
  const format = lengthFieldFormat(field.units, field.preferences)
  const shown = text ?? (field.blank ? '' : formatDisplayLength(field.valueMm, format))
  const signed = !!field.signed
  const valid = lengthFieldValid(field, text)
  const ownRef = useRef<HTMLInputElement>(null)
  const inputRef = held?.inputRef ?? ownRef
  const takesFocus = !!field.blank && !!field.focusWhenBlank
  useEffect(() => {
    if (takesFocus) inputRef.current?.focus()
  }, [takesFocus, inputRef])
  return (
    <ActionBarField label={segment ? undefined : field.label} title={field.disabledReason}>
      <Input
        numericKind="length"
        ref={inputRef}
        size="sm"
        className={cn(segment && 'builder-field-input', field.className)}
        aria-label={field.name}
        value={shown}
        disabled={!!field.disabledReason}
        aria-invalid={!valid}
        onFocus={(event) => event.target.select()}
        onBlur={() => setText(null)}
        onChange={(event) => {
          setText(event.target.value)
          const mm = parsedLength(event.target.value, format, signed)
          if (mm !== null) emit(field, mm)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            // Back to the value in use; the next Escape reaches the tool.
            event.preventDefault()
            event.stopPropagation()
            setText(null)
            event.currentTarget.blur()
            return
          }
          if (event.key !== 'Enter') return
          event.preventDefault()
          const mm = lengthFieldEntered(field, text)
          if (mm === null) return
          emit(field, mm)
          setText(null)
          event.currentTarget.blur()
          if (field.enter) run?.(field.enter, mm)
        }}
      />
    </ActionBarField>
  )
}

/** A free text field; exported for an app's `renderField` that adds to it (field tokens). */
export function StatusTextField({
  field,
  emit,
}: {
  field: Extract<GenericStatusField, { kind: 'text' }>
  emit: Emit
}) {
  const [text, setText] = useState(field.value)
  useEffect(() => setText(field.value), [field.value])
  return (
    <ActionBarField label={field.label}>
      <Input
        size="sm"
        aria-label={field.name}
        title={field.title}
        value={text}
        maxLength={field.maxLength}
        aria-invalid={!text.trim()}
        onBlur={() => setText(field.value)}
        onChange={(event) => {
          setText(event.target.value)
          if (event.target.value.trim()) emit(field, event.target.value)
        }}
        onKeyDown={(event) => {
          // The keys stay in the field: a letter is no chord here. Escape and Enter leave it
          // with the value in use; the next Escape reaches the tool.
          event.stopPropagation()
          if (event.key !== 'Escape' && event.key !== 'Enter') return
          event.preventDefault()
          event.currentTarget.blur()
        }}
      />
    </ActionBarField>
  )
}

/** A text a bar field follows outside the editor's renders (`readout.live`). */
export interface StatusLiveText {
  subscribe: (listener: () => void) => () => void
  get: () => string
}

/** A readout that follows its store: only this span renders when the store changes. */
function LiveReadout({
  live,
  value,
  data,
}: {
  live: StatusLiveText
  value: string
  data?: StatusFieldData
}) {
  const text = useSyncExternalStore(live.subscribe, live.get, live.get)
  return <span {...data}>{text || value}</span>
}

interface FieldsProps<X extends AppStatusField> {
  emit: StatusFieldEmit<X>
  /** Runs a field's own command (Enter in a length); `value` is what the field just applied. */
  run?: (command: ToolBarCommand, value: number) => void
  /** Unfinished texts held by the caller, by field name. */
  fieldText?: Readonly<Record<string, FieldText>>
  /** The app's fields (its own kinds, or a generic one drawn its way); see `StatusFieldRenderer`. */
  renderField?: StatusFieldRenderer<X>
  /**
   * The app's own kinds as entries of the command line (R6); without it, or for a kind it returns
   * null for, the field is not typeable there.
   */
  translateField?: StatusFieldTranslator<X>
}

/** The input of accessible name `name` in the bar of `from` takes the focus on the next frame. */
const focusBarInput = (from: HTMLElement, name: string) =>
  ownerWindow(from).requestAnimationFrame(() =>
    from
      .closest('[role="region"]')
      ?.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)
      ?.focus(),
  )

type ChoiceField = Extract<GenericStatusField, { kind: 'choice' }>

/**
 * Releases keyboard focus from a status-bar control after a pointer click (`detail !== 0`) so
 * the next canvas key (such as Tab) reaches the canvas instead of the clicked control.
 * Keyboard activation (`detail === 0`) keeps focus on the control for keyboard navigation.
 */
export function blurAfterPointerClick(event: { detail: number; currentTarget: HTMLElement }): void {
  if (event.detail === 0) return
  const active = event.currentTarget.ownerDocument?.activeElement
  if (active && event.currentTarget.contains(active as Node) && 'blur' in active)
    (active as HTMLElement).blur()
  else event.currentTarget.blur()
}

/** A `buttons` choice: one bar button per option, the value's pressed. */
function ChoiceButtons({
  field,
  emit,
  data,
}: {
  field: ChoiceField
  emit: (field: ChoiceField, value: string) => void
  data?: StatusFieldData
}) {
  return (
    <div className="editor-action-status-group" role="group" aria-label={field.label} {...data}>
      {field.options.map((option) => (
        <ActionBarButton
          key={option.value}
          label={option.label}
          tooltip={option.tooltip}
          {...(option.icon ? { icon: option.icon } : {})}
          iconOnly={!!field.iconOnly && !!option.icon}
          barKey={optionKey(option)}
          pressed={field.value === option.value}
          disabledReason={option.disabledReason ?? field.disabledReason}
          {...option.data}
          onClick={(event) => {
            emit(field, option.value)
            blurAfterPointerClick(event)
          }}
        />
      ))}
    </div>
  )
}

/** A plain bar `select` choice that leaves focus off the trigger after an option is chosen. */
function StatusSelect({
  label,
  value,
  mixed,
  disabled,
  options,
  onChoose,
}: {
  label: string
  value: string
  mixed?: boolean
  disabled?: boolean
  options: readonly StatusChoiceOption[]
  onChoose: (value: string) => void
}) {
  const chosen = useRef(false)
  return (
    <Select
      value={mixed ? '' : value}
      disabled={disabled}
      onValueChange={(next) => {
        chosen.current = true
        onChoose(next)
      }}
    >
      <SelectTrigger size="xs" aria-label={label}>
        <SelectValue placeholder={mixed ? MIXED_PLACEHOLDER : undefined} />
      </SelectTrigger>
      <SelectContent
        onCloseAutoFocus={(event) => {
          if (chosen.current) event.preventDefault()
          chosen.current = false
        }}
      >
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** A field lent to the ribbon (`StatusFieldPlace.ribbon`): drawn only while the ribbon's buttons hide. */
function RibbonLentFieldView<X extends AppStatusField>({
  field,
  ...props
}: FieldsProps<X> & { field: StatusField<X> }) {
  const ribbonShowing = useRibbonButtonsShowing()
  if (ribbonShowing) return null
  const { ribbon: _lent, ...shown } = field as StatusField<X> & StatusFieldPlace
  return <FieldView field={shown as StatusField<X>} {...props} />
}

/**
 * A `joined` group: its fields as the segments of one bordered control after its label, as the
 * selection bar's level + offset field (`PickerOffsetField`): a select is the searchable picker
 * segment, a length an unlabeled input with its `word`, muted at zero.
 */
function JoinedGroup<X extends AppStatusField>({
  field,
  ...props
}: FieldsProps<X> & { field: Extract<GenericStatusField, { kind: 'group' }> }) {
  const { emit, run, fieldText } = props
  return (
    <div
      className="action-bar-field level-offset-field"
      role="group"
      aria-label={field.label}
      data-joined-group={field.id}
    >
      {field.label && <span className="action-bar-field-label">{field.label}</span>}
      <div className="level-offset-control">
        {field.fields.map((inner, index) => {
          if (inner.kind === 'choice' && inner.as === 'select')
            return (
              <RecordPicker
                key={inner.field}
                look="bar"
                aria-label={inner.label}
                className="level-offset-picker"
                groups={[
                  {
                    id: 'choices',
                    options: inner.options.map((option) => ({
                      value: option.value,
                      title: option.label,
                      itemProps: { 'data-option-value': option.value },
                      ...(option.detail ? { trailing: option.detail } : {}),
                    })),
                  },
                ]}
                value={inner.mixed ? '' : inner.value}
                placeholder={inner.mixed ? MIXED_PLACEHOLDER : 'Choose…'}
                searchPlaceholder="Search…"
                disabled={inner.disabled || !!inner.disabledReason}
                onValueChange={(value) => emit(inner, value)}
              />
            )
          if (inner.kind === 'length')
            return (
              <span
                key={inner.field}
                className="level-offset-segment"
                data-level-offset-segment={inner.field}
                data-zero={!inner.blank && Math.abs(inner.valueMm) < 1e-6 ? '' : undefined}
                title={inner.disabledReason ?? inner.name}
              >
                {inner.word && (
                  <span className="pl-2 text-muted-foreground" aria-hidden>
                    {inner.word}
                  </span>
                )}
                <LengthField
                  field={inner}
                  emit={emit}
                  run={run}
                  held={fieldText?.[inner.field]}
                  segment
                />
              </span>
            )
          return <FieldView key={index} field={inner as StatusField<X>} {...props} />
        })}
      </div>
    </div>
  )
}

function FieldView<X extends AppStatusField>({
  field,
  ...props
}: FieldsProps<X> & { field: StatusField<X> }) {
  if ((field as StatusFieldPlace).ribbon) return <RibbonLentFieldView field={field} {...props} />
  const own = props.renderField?.(field, props.emit)
  if (own !== undefined) return <>{own}</>
  const { emit, run, fieldText } = props
  // The app drew its own kinds above; what is left is one of the generic kinds or nothing.
  const generic = field as GenericStatusField
  switch (generic.kind) {
    case 'switch':
      return (
        <ActionBarButton
          label={generic.label}
          tooltip={generic.tooltip}
          pressed={generic.on}
          barKey={
            generic.barSwitch
              ? barSwitchKeyLabel(generic.barSwitch)
              : (generic.barMode && barModeKeyLabel(generic.barMode)) || generic.barKey
          }
          disabledReason={generic.disabledReason}
          {...generic.data}
          onClick={(event) => {
            emit(generic, !generic.on)
            if (!generic.on && generic.focusOnTurnOn)
              focusBarInput(event.currentTarget, generic.focusOnTurnOn)
            else blurAfterPointerClick(event)
          }}
        />
      )
    case 'button': {
      const icon = generic.icon
      return (
        <ActionBarButton
          label={generic.label}
          tooltip={generic.tooltip}
          {...(generic.text ? { text: generic.text } : {})}
          {...(icon ? { icon } : {})}
          iconOnly={!!generic.iconOnly && !!icon}
          barKey={generic.barKey}
          disabledReason={generic.disabledReason}
          {...generic.data}
          onClick={(event) => {
            if (generic.command) run?.(generic.command, 0)
            else emit(generic, true)
            blurAfterPointerClick(event)
          }}
        />
      )
    }
    case 'choice':
      if (generic.as === 'gallery') {
        const current = generic.mixed
          ? undefined
          : generic.options.find((option) => option.value === generic.value)
        const title = generic.disabledReason ?? current?.tooltip
        return (
          <ActionBarField
            {...(generic.labelShown === false || !generic.label ? {} : { label: generic.label })}
            width="select"
            {...(title ? { title } : {})}
            {...generic.data}
          >
            <GalleryPicker
              look="bar"
              aria-label={generic.label}
              {...statusGalleryOptions(generic.options)}
              {...(generic.columns ? { columns: generic.columns } : {})}
              {...(generic.tileWidthRem ? { tileWidthRem: generic.tileWidthRem } : {})}
              value={generic.mixed ? null : generic.value}
              {...(generic.mixed ? { placeholder: MIXED_PLACEHOLDER } : {})}
              disabled={generic.disabled || !!generic.disabledReason}
              onValueChange={(value) => emit(generic, value)}
              // The canvas keys (Enter finishing a run) work next, as for the bar's other pickers.
              leaveFocusOnChoose
            />
          </ActionBarField>
        )
      }
      if (generic.as === 'select' && generic.render)
        return (
          <ActionBarField
            {...(generic.labelShown === false || !generic.label ? {} : { label: generic.label })}
            width="select"
            {...(generic.disabledReason ? { title: generic.disabledReason } : {})}
            {...generic.data}
          >
            {generic.render(
              (value) => emit(generic, value),
              (field, value) => emit({ ...generic, field }, value),
            )}
          </ActionBarField>
        )
      if (generic.as === 'select' && isPickerChoice(generic.options))
        return (
          <ActionBarField
            {...(generic.labelShown === false || !generic.label ? {} : { label: generic.label })}
            width="select"
            {...(generic.disabledReason ? { title: generic.disabledReason } : {})}
            {...generic.data}
          >
            <StatusChoicePicker
              label={generic.label}
              options={generic.options}
              value={generic.mixed ? null : generic.value}
              disabled={generic.disabled || !!generic.disabledReason}
              onChoose={(value) => emit(generic, value)}
            />
          </ActionBarField>
        )
      if (generic.as === 'select')
        return (
          <ActionBarField
            {...(generic.labelShown === false || !generic.label ? {} : { label: generic.label })}
            width="select"
            {...(generic.disabledReason ? { title: generic.disabledReason } : {})}
            {...generic.data}
          >
            <StatusSelect
              label={generic.label}
              value={generic.value}
              mixed={generic.mixed}
              disabled={generic.disabled || !!generic.disabledReason}
              options={generic.options}
              onChoose={(value) => emit(generic, value)}
            />
          </ActionBarField>
        )
      return generic.as === 'tabs' && generic.iconOnly ? (
        // The wall's Location line (`field-row.tsx`): a div, as a label would click the first tab.
        <div className="action-bar-field" data-width="tabs" {...generic.data}>
          <RadioTab
            size="xs"
            aria-label={generic.label}
            value={generic.value}
            disabled={!!generic.disabledReason}
            onValueChange={(value) => emit(generic, value)}
            onClick={blurAfterPointerClick}
          >
            {generic.options.map((option) => (
              <RadioTabItem key={option.value} value={option.value} tooltip={option.tooltip}>
                {option.icon ? actionIcon(option.icon, 16) : option.label}
                {option.icon && <span className="sr-only">{option.label}</span>}
              </RadioTabItem>
            ))}
          </RadioTab>
        </div>
      ) : generic.as === 'tabs' ? (
        <RadioTab
          size="xs"
          aria-label={generic.label}
          value={generic.value}
          onValueChange={(value) => emit(generic, value)}
          onClick={blurAfterPointerClick}
        >
          {generic.options.map((option) => (
            <RadioTabItem
              key={option.value}
              value={option.value}
              tooltip={option.tooltip}
              aria-keyshortcuts={optionKey(option)}
            >
              {generic.withIcons && option.icon ? (
                <span className="inline-flex items-center gap-1.5">
                  {actionIcon(option.icon, 16)}
                  {option.label}
                </span>
              ) : (
                option.label
              )}
              {optionKey(option) && (
                <KbdGroup
                  variant="inline"
                  size="xs"
                  className="editor-action-status-key"
                  aria-hidden
                >
                  <Kbd>{optionKey(option)}</Kbd>
                </KbdGroup>
              )}
            </RadioTabItem>
          ))}
        </RadioTab>
      ) : generic.labelShown ? (
        // A div, as a label would click the first button.
        <div className="action-bar-field" data-width="tabs" {...generic.data}>
          <span className="action-bar-field-label">{generic.label}</span>
          <ChoiceButtons field={generic} emit={emit} />
        </div>
      ) : (
        <ChoiceButtons field={generic} emit={emit} data={generic.data} />
      )
    case 'count':
      return <CountField field={generic} emit={emit} />
    case 'slider':
      return (
        <ActionBarSliderField
          label={generic.label}
          value={generic.mixed ? undefined : generic.value}
          placeholder={MIXED_PLACEHOLDER}
          disabled={generic.disabled}
          min={generic.min}
          max={generic.max}
          step={generic.step}
          unit={generic.unit}
          onCommit={(value) => emit(generic, value)}
        />
      )
    case 'length':
      return <LengthField field={generic} emit={emit} run={run} held={fieldText?.[generic.field]} />
    case 'text':
      return <StatusTextField field={generic} emit={emit} />
    case 'commit': {
      const { enter, escape } = generic
      return (
        <StatusCommitInput
          label={generic.label}
          name={generic.name}
          value={generic.value}
          parse={generic.parse}
          numericKind={generic.numericKind}
          disabled={generic.disabled}
          onCommit={(text) => emit(generic, text)}
          {...(generic.live ? { onLive: (text: string) => emit(generic, text) } : {})}
          {...(enter && run ? { onEnter: () => run(enter, 0) } : {})}
          {...(escape && run ? { onEscape: () => run(escape, 0) } : {})}
          focus={!!generic.focus}
          held={fieldText?.[generic.field]}
        />
      )
    }
    case 'readout':
      return (
        <ActionBarField label={generic.label}>
          {generic.live ? (
            <LiveReadout live={generic.live} value={generic.value} data={generic.data} />
          ) : (
            <span {...generic.data}>{generic.value}</span>
          )}
        </ActionBarField>
      )
    case 'divider':
      return (
        <span
          aria-hidden
          className="mx-1 h-4 w-px shrink-0"
          style={{ background: 'var(--action-bar-border)' }}
        />
      )
    case 'group':
      if (generic.joined) return <JoinedGroup field={generic} {...props} />
      return (
        <div className="editor-action-status-group" role="group" aria-label={generic.label}>
          {(field as { fields: readonly StatusField<X>[] }).fields.map((inner, index) => (
            <FieldView key={index} field={inner} {...props} />
          ))}
        </div>
      )
    default:
      return null
  }
}

/**
 * A tool's options row: its fields, in a wrapper that keeps their keys when it has a class. The
 * row's fields are the command line's entries (R2): with the bar around it, or on their own.
 */
export function StatusFields<X extends AppStatusField = never>({
  row,
  translateField,
  ...props
}: FieldsProps<X> & { row: StatusRow<X> }) {
  const { emit, run } = props
  useStatusFieldEntries(row, emit, run, translateField)
  const fields = row.fields.map((field, index) => (
    <FieldView key={index} field={field} {...props} />
  ))
  return row.className ? (
    <div
      className={row.className}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        // The fields' keys stay in the panel; Escape still reaches the editor.
        if (event.key !== 'Escape') event.stopPropagation()
      }}
    >
      {fields}
    </div>
  ) : (
    <>{fields}</>
  )
}

/** Registers the row's fields as the command line's entries (R2). */
function useStatusFieldEntries<X extends AppStatusField>(
  row: StatusRow<X>,
  emit: StatusFieldEmit<X>,
  run: FieldsProps<X>['run'],
  translateField: StatusFieldTranslator<X> | undefined,
) {
  useBarEntriesPart(
    useMemo(
      () =>
        statusBarEntries(row, emit, {
          ...(run ? { run: (command, value) => run(command, value ?? 0) } : {}),
          ...(translateField ? { translate: translateField } : {}),
        }),
      [row, emit, run, translateField],
    ),
  )
}

/** The row's command line entries alone, for a row whose fields are drawn one by one. */
function StatusFieldEntries<X extends AppStatusField>({
  row,
  emit,
  run,
  translateField,
}: Pick<FieldsProps<X>, 'emit' | 'run' | 'translateField'> & { row: StatusRow<X> }) {
  useStatusFieldEntries(row, emit, run, translateField)
  return null
}

/** A field's key in the options row: its value name (a group's id or label), unique in the row. */
function statusFieldKeys(fields: readonly StatusField<AppStatusField>[]): string[] {
  const seen = new Map<string, number>()
  return fields.map((field) => {
    const named = field as { field?: string; id?: string; label?: string }
    const base = named.field ?? named.id ?? named.label ?? field.kind
    const count = seen.get(base) ?? 0
    seen.set(base, count + 1)
    return count ? `${base}#${count}` : base
  })
}

/**
 * The options row of a tool's bar: its fields as the command line's entries and, without a
 * `className` wrapper, each field rendered in order.
 */
export function statusFieldControls<X extends AppStatusField>({
  row,
  ...props
}: FieldsProps<X> & { row: StatusRow<X> }): ReactNode {
  if (row.className) return <StatusFields row={row} {...props} />
  const keys = statusFieldKeys(row.fields as readonly StatusField<AppStatusField>[])
  return [
    <StatusFieldEntries
      key="entries"
      row={row}
      emit={props.emit}
      run={props.run}
      translateField={props.translateField}
    />,
    ...row.fields.map((field, index) => (
      <Fragment key={keys[index]}>
        <FieldView field={field} {...props} />
      </Fragment>
    )),
  ]
}

export interface ToolStatusBarProps<X extends AppStatusField = never> {
  row: ToolStatusRow<X>
  /** A field's value changed (the tool's `applyTyped`). */
  emit: StatusFieldEmit<X>
  /** A button of the bar, or a field's own command. */
  run: (command: ToolBarCommand) => void
  fieldText?: Readonly<Record<string, FieldText>>
  /** The app's fields of the row (see `StatusFieldRenderer`). */
  renderField?: StatusFieldRenderer<X>
  /** The app's own kinds as entries of the command line (see `StatusFieldTranslator`). */
  translateField?: StatusFieldTranslator<X>
  /** The open parents the bar names as its breadcrumb (a bar in the action bar's stack). */
  crumbs?: readonly ReactNode[]
  /** The running tool's touch keys for its step, shown in touch mode only. */
  touchKeys?: TouchKeyRowProps | null
  /** A control of the host before the row's fields in the options row (a type select). */
  extra?: ReactNode
  /** A command of the host on the bar's first row, after the row's inline fields. */
  command?: ReactNode
}

/**
 * The touch keys the row's own buttons do not already do: an Accept that runs the tool's Enter
 * (Confirm selection, Skip, Accept columns) is the Enter key, and so is one that ends the tool (a
 * drawing tool's Done).
 */
const withoutAccept = (
  touchKeys: TouchKeyRowProps,
  row: ToolStatusRow<AppStatusField>,
): TouchKeyRowProps =>
  row.accept?.command.run === 'enter' || row.accept?.command.run === 'end'
    ? { ...touchKeys, keys: { ...touchKeys.keys, enter: null } }
    : touchKeys

/** The bar of the running hosted tool. */
export function ToolStatusBar<X extends AppStatusField = never>({
  row,
  emit,
  run,
  fieldText,
  renderField,
  translateField,
  crumbs,
  touchKeys,
  extra,
  command,
}: ToolStatusBarProps<X>) {
  // The bar's rows register with `EditorActionStatus`'s scope, its Cancel and Accept after them (R2).
  const end = (button: StatusButton | undefined) =>
    button
      ? {
          label: button.label,
          ...(button.text ? { text: button.text } : {}),
          ...(button.disabledReason ? { disabledReason: button.disabledReason } : {}),
          ...(button.shortcut !== undefined ? { shortcut: button.shortcut } : {}),
          ...(button.held === false ? { held: button.held } : {}),
          onClick: () => run(button.command),
        }
      : undefined
  return (
    <EditorActionStatus
      className={row.className}
      aria-label={row.label}
      crumbs={crumbs}
      title={
        row.keys?.length ? (
          <>
            {row.title}{' '}
            {(typeof row.keys === 'string' ? [row.keys] : row.keys).map((key) => (
              <Kbd key={key} variant="ghost">
                {key}
              </Kbd>
            ))}
          </>
        ) : (
          row.title
        )
      }
      description={row.prompt}
      error={row.error || undefined}
      snap={row.snap}
      commands={
        row.row && row.inline ? (
          <>
            <StatusFields
              row={row.row}
              emit={emit}
              run={run}
              fieldText={fieldText}
              renderField={renderField}
              translateField={translateField}
            />
            {command}
          </>
        ) : (
          command
        )
      }
      options={
        row.row && !row.inline ? (
          <>
            {extra}
            {statusFieldControls({
              row: row.row,
              emit,
              run,
              fieldText,
              renderField,
              translateField,
            })}
          </>
        ) : (
          extra
        )
      }
      cancel={end(row.cancel)}
      accept={end(row.accept)}
      touchKeys={touchKeys && withoutAccept(touchKeys, row)}
    />
  )
}
