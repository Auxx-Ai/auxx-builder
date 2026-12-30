/**
 * The control of each Preferences row: 28 px selects and switches, the author's text field, and for
 * rows whose editor belongs to an app (Drawing tags, Signatures) what the app lends
 * (`./lent-controls.tsx`). The Snap modes rows hold the snap toolbars' settings as opaque text the
 * shell cannot read (`snapping.builderModes`, `snapping.pdfModes`): they are changed on each app's
 * snap toolbar, which writes them, and the row says so; its dot resets them.
 */
import { ChevronDown } from 'lucide-react'
import { useEffect, useState } from 'react'
import {
  DOUBLE_CLICK_ACTION_LABELS,
  type DoubleClickRowId,
  doubleClickRow,
  doubleClickValues,
} from '../../../config/double-click-actions'
import { PICK_GROUP_IDS, PICK_GROUP_LABELS, type PickGroupId } from '../../../config/editor-policy'
import {
  PDF_PICK_GROUP_IDS,
  PDF_PICK_GROUP_LABELS,
  type PdfPickGroupId,
} from '../../../config/pdf-policy'
import { Button } from '../../../ui/components/button'
import { Checkbox } from '../../../ui/components/checkbox'
import { Input } from '../../../ui/components/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../ui/components/select'
import { Switch } from '../../../ui/components/switch'
import { GalleryPicker, type GalleryOption, type GalleryRow } from '../../../ui/gallery-picker'
import { galleryPicture } from '../../../ui/gallery-pictures'
import { RECORD_PICKER_LOOK_CLASS } from '../../../ui/record-picker'
import { cn } from '../../../ui/lib/utils'
import { TOOLBAR_DISPLAYS } from '../../../ui/toolbar-display'
import {
  normalizeAuthorPreference,
  PDF_APPEARANCE_CHOICES,
  type PreferenceApp,
  type PreferenceId,
  type PreferenceValues,
  type SignatureDateFormatPreference,
} from '../../preferences'
import { useLentPreferenceControl } from './lent-controls'
import { ViewBackgroundControl, viewBackgroundText } from './view-background-control'

/** A row's control for one app's value. */
export interface PreferenceControlProps<K extends PreferenceId = PreferenceId> {
  id: K
  /** The row's label: the control's accessible name (with the app on a split row). */
  label: string
  value: PreferenceValues[K]
  onChange: (value: PreferenceValues[K]) => void
  app?: PreferenceApp
  /** Closes the settings dialog (a lent control opening a dialog of its app). */
  close: () => void
}

type Options<T extends string> = readonly { value: T; label: string }[]

const THEMES: Options<PreferenceValues['general.theme']> = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
]
const SELECTION_KEYS: Options<PreferenceValues['selection.modifiers']> = [
  { value: 'revit', label: 'Revit' },
  { value: 'toggle', label: 'Toggle (select)' },
]
const SNAP_TO_ANNOTATION: Options<PreferenceValues['snapping.snapToAnnotation']> = [
  { value: 'by-zoom', label: 'By zoom' },
  { value: 'always', label: 'Always' },
  { value: 'never', label: 'Never' },
]
/** The wheel modes (`navigation.wheel`, `navigation.familyWheel`), as the Orbit menu's rows. */
export const WHEEL_NAVIGATION: Options<PreferenceValues['navigation.wheel']> = [
  { value: 'mouse', label: 'Mouse (wheel zooms)' },
  { value: 'trackpad', label: 'Trackpad (pinch zooms)' },
  { value: 'trackpadPan', label: 'Trackpad (scroll pans)' },
]
/** A Double-click row's options (DCA10): Ask, then the row's choices. */
const doubleClickOptions = (id: string): Options<string> =>
  doubleClickValues(doubleClickRow(id.slice('doubleClick.'.length) as DoubleClickRowId)).map(
    (value) => ({ value, label: DOUBLE_CLICK_ACTION_LABELS[value] }),
  )
const isDoubleClickRow = (id: string) => id.startsWith('doubleClick.')

/** As the PDF status bar's units (`pdf-status-bar.tsx`). */
const PDF_LENGTHS: Options<PreferenceValues['units.pdfLengths']> = [
  { value: 'mm', label: 'Millimeters' },
  { value: 'in', label: 'Inches' },
]

/** The overlays' color pairs, as the Overlay menu's Colors ▸ rows. */
const OVERLAY_COLORS: Options<PreferenceValues['pdfMarkup.overlayColors']> = [
  { value: 'red-green', label: 'Red / green' },
  { value: 'magenta-green', label: 'Magenta / green' },
  { value: 'red-cyan', label: 'Red / cyan' },
]

/** The select's value for "the browser language's format" (Radix selects take no null). */
const AUTOMATIC = 'automatic'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const two = (n: number) => String(n).padStart(2, '0')

/** Today in `format`, as `formatSignatureDate` (`src/pdf/signatures/preferences.ts`) writes it. */
export function signatureDateSample(date: Date, format: SignatureDateFormatPreference): string {
  const [year, month, day] = [date.getFullYear(), date.getMonth(), date.getDate()]
  if (format === 'us') return `${two(month + 1)}/${two(day)}/${year}`
  if (format === 'eu') return `${two(day)}.${two(month + 1)}.${year}`
  if (format === 'iso') return `${year}-${two(month + 1)}-${two(day)}`
  return `${MONTHS[month]} ${day}, ${year}`
}

const SIGNATURE_FORMATS: readonly SignatureDateFormatPreference[] = ['medium', 'us', 'eu', 'iso']

/**
 * A value as words, for the This device chip naming the account's value (UP11): a switch's On or
 * Off, a list's option, the author's name; the app-edited values (Snap modes, Drawing tags) as
 * Default or Custom.
 */
export function preferenceValueText<K extends PreferenceId>(id: K, value: PreferenceValues[K]) {
  const option = (options: Options<string>) =>
    options.find((entry) => entry.value === value)?.label ?? String(value)
  if (typeof value === 'boolean') return value ? 'On' : 'Off'
  if (isDoubleClickRow(id)) return option(doubleClickOptions(id))
  switch (id) {
    case 'general.theme':
      return option(THEMES)
    case 'general.toolbarButtons':
      return option(TOOLBAR_DISPLAYS)
    case 'general.pdfAppearance':
      return option(PDF_APPEARANCE_CHOICES)
    case 'general.viewBackground':
      return viewBackgroundText(value as PreferenceValues['general.viewBackground'])
    case 'selection.modifiers':
      return option(SELECTION_KEYS)
    case 'snapping.snapToAnnotation':
      return option(SNAP_TO_ANNOTATION)
    case 'navigation.wheel':
    case 'navigation.familyWheel':
      return option(WHEEL_NAVIGATION)
    case 'units.pdfLengths':
      return option(PDF_LENGTHS)
    case 'pdfMarkup.overlayColors':
      return option(OVERLAY_COLORS)
    case 'units.signatureDateFormat':
      return value === null
        ? 'Automatic (your language)'
        : signatureDateSample(new Date(), value as SignatureDateFormatPreference)
    case 'pdfMarkup.authorName':
      return (value as string) || 'None yet'
    case 'selection.excludedGroups': {
      const off = value as readonly PickGroupId[]
      return off.length
        ? `Not picking: ${PICK_GROUP_IDS.filter((group) => off.includes(group))
            .map((group) => PICK_GROUP_LABELS[group])
            .join(', ')}`
        : 'Every group'
    }
    // The PDF app's pick groups.
    case 'selection.pdfExcludedGroups': {
      const off = value as readonly PdfPickGroupId[]
      return off.length
        ? `Not picking: ${PDF_PICK_GROUP_IDS.filter((group) => off.includes(group))
            .map((group) => PDF_PICK_GROUP_LABELS[group])
            .join(', ')}`
        : 'Every group'
    }
    default:
      return value === null ? 'Default' : 'Custom'
  }
}

/** Rows whose control sits under the label, full width, rather than at the row's end. */
export const PREFERENCE_CONTROLS_BELOW: ReadonlySet<string> = new Set([
  'general.viewBackground',
  'pdfMarkup.drawingTags',
  'selection.excludedGroups',
  'selection.pdfExcludedGroups',
])

/**
 * The excluded groups after one of the Pickable row's checkboxes is changed (SO14): checked is
 * pickable, the inverse of the stored list, which keeps the groups' order.
 */
export const withPickGroup = (
  excluded: readonly PickGroupId[],
  group: PickGroupId,
  pickable: boolean,
): PickGroupId[] =>
  PICK_GROUP_IDS.filter((id) => (id === group ? !pickable : excluded.includes(id)))

/**
 * The Pickable row (the PDF app's): one checkbox per pick group of `ids`, checked while the group
 * is pickable.
 */
function PickGroupChecks<Id extends string>({
  label,
  ids,
  labels,
  value,
  onChange,
  testId,
}: {
  label: string
  ids: readonly Id[]
  labels: Readonly<Record<Id, string>>
  value: readonly Id[]
  onChange: (value: Id[]) => void
  testId: string
}) {
  return (
    <div
      role="group"
      aria-label={label}
      data-testid={testId}
      className="grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-3"
    >
      {ids.map((group) => (
        <label key={group} className="m-0! flex! items-center gap-2 text-sm">
          <Checkbox
            checked={!value.includes(group)}
            data-pick-group={group}
            onCheckedChange={(checked) =>
              onChange(ids.filter((id) => (id === group ? checked !== true : value.includes(id))))
            }
          />
          {labels[group]}
        </label>
      ))}
    </div>
  )
}

/** Lent controls' ids beside the preferences' (`useLendPreferenceControl`). */
export const LENT_PREFERENCE_CONTROLS = {
  drawingTags: 'pdfMarkup.drawingTags',
  signatures: 'pdfMarkup.signatures',
} as const

function OptionSelect<T extends string>({
  label,
  options,
  value,
  onChange,
  testId,
}: {
  label: string
  options: Options<T>
  value: T
  onChange: (value: T) => void
  testId?: string
}) {
  return (
    <Select value={value} onValueChange={(next) => onChange(next as T)}>
      <SelectTrigger size="sm" className="w-44" aria-label={label} data-testid={testId}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/**
 * `OptionSelect` as a gallery (Tier 2): each option a tile with the picture
 * `<picturePrefix>/<value>`, two to a row; an option without a picture (Toolbar buttons' Automatic,
 * whose look follows the window) is a row under the tiles.
 */
function GallerySelect<T extends string>({
  label,
  options,
  picturePrefix,
  value,
  onChange,
  testId,
}: {
  label: string
  options: Options<T>
  picturePrefix: string
  value: T
  onChange: (value: T) => void
  testId?: string
}) {
  const tiles: GalleryOption<T>[] = []
  const rows: GalleryRow<T>[] = []
  for (const option of options) {
    const picture = galleryPicture(`${picturePrefix}/${option.value}`)
    const common = {
      value: option.value,
      title: option.label,
      itemProps: { 'data-option-value': option.value },
    }
    if (picture === undefined) rows.push(common)
    else tiles.push({ ...common, picture })
  }
  const current = options.find((option) => option.value === value)
  return (
    <GalleryPicker<T>
      aria-label={label}
      options={tiles}
      rows={rows}
      columns={2}
      value={value}
      onValueChange={onChange}
      trigger={
        <Button
          type="button"
          role="combobox"
          aria-label={label}
          variant="transparent"
          size="sm"
          data-gallery-picker=""
          data-testid={testId}
          // The look of the page's other selects (a 28 px trigger, 11rem wide).
          className={cn('justify-start gap-2', RECORD_PICKER_LOOK_CLASS.bar, 'w-44')}
        >
          <span className="min-w-0 flex-1 truncate text-left">{current?.label ?? value}</span>
          <ChevronDown className="size-3.5 shrink-0 opacity-50" />
        </Button>
      }
    />
  )
}

/** The author's name: saved on Enter or leaving the field, as the old General page's draft was on OK. */
function AuthorNameInput({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (value: string) => void
}) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const commit = () => {
    const next = normalizeAuthorPreference(draft)
    setDraft(next)
    if (next !== value) onChange(next)
  }
  return (
    <Input
      size="sm"
      className="w-44"
      aria-label={label}
      autoComplete="name"
      maxLength={100}
      placeholder="Asked at the first markup"
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit()
        if (event.key === 'Escape' && draft !== value) {
          event.stopPropagation()
          setDraft(value)
        }
      }}
    />
  )
}

/** Where a row edited in an app says it is changed while that app is not loaded. */
function ElsewhereNote({ children }: { children: string }) {
  return <span className="text-xs text-muted-foreground">{children}</span>
}

/** An action row's control (no value): Signatures › Manage… while the PDF app is loaded. */
export function PreferenceActionControl({ id, close }: { id: string; close: () => void }) {
  const lent = useLentPreferenceControl(id)
  if (lent) return <>{lent({ close })}</>
  return <ElsewhereNote>Open a PDF to manage them</ElsewhereNote>
}

/** A shown preference's control for one app's value. */
export function PreferenceControl(props: PreferenceControlProps) {
  const { id, label, close } = props
  const lent = useLentPreferenceControl(id)
  const testId = `preference-control-${id}${props.app ? `-${props.app}` : ''}`
  // Typed per id below: the props' value and setter are the id's.
  const value = props.value as never
  const onChange = props.onChange as (value: unknown) => void
  if (typeof props.value === 'boolean')
    return (
      <Switch
        size="sm"
        checked={props.value}
        aria-label={label}
        data-testid={testId}
        onCheckedChange={(checked) => onChange(checked)}
      />
    )
  if (isDoubleClickRow(id))
    return (
      <OptionSelect
        label={label}
        options={doubleClickOptions(id)}
        value={value}
        onChange={onChange}
        testId={testId}
      />
    )
  switch (id) {
    case 'general.theme':
      return (
        <OptionSelect
          label={label}
          options={THEMES}
          value={value}
          onChange={onChange}
          testId={testId}
        />
      )
    case 'general.toolbarButtons':
      return (
        <GallerySelect
          label={label}
          options={TOOLBAR_DISPLAYS}
          picturePrefix="toolbar-buttons"
          value={value}
          onChange={onChange}
          testId={testId}
        />
      )
    case 'general.viewBackground':
      return (
        <ViewBackgroundControl
          value={props.value as PreferenceValues['general.viewBackground']}
          onChange={onChange}
          testId={testId}
        />
      )
    case 'general.pdfAppearance':
      return (
        <GallerySelect
          label={label}
          options={PDF_APPEARANCE_CHOICES}
          picturePrefix="pdf-appearance"
          value={value}
          onChange={onChange}
          testId={testId}
        />
      )
    case 'selection.modifiers':
      return (
        <OptionSelect
          label={label}
          options={SELECTION_KEYS}
          value={value}
          onChange={onChange}
          testId={testId}
        />
      )
    case 'snapping.snapToAnnotation':
      return (
        <OptionSelect
          label={label}
          options={SNAP_TO_ANNOTATION}
          value={value}
          onChange={onChange}
          testId={testId}
        />
      )
    case 'navigation.wheel':
    case 'navigation.familyWheel':
      return (
        <OptionSelect
          label={label}
          options={WHEEL_NAVIGATION}
          value={value}
          onChange={onChange}
          testId={testId}
        />
      )
    case 'units.pdfLengths':
      return (
        <OptionSelect
          label={label}
          options={PDF_LENGTHS}
          value={value}
          onChange={onChange}
          testId={testId}
        />
      )
    case 'pdfMarkup.overlayColors':
      return (
        <OptionSelect
          label={label}
          options={OVERLAY_COLORS}
          value={value}
          onChange={onChange}
          testId={testId}
        />
      )
    case 'units.signatureDateFormat': {
      const today = new Date()
      const options: Options<string> = [
        { value: AUTOMATIC, label: 'Automatic (your language)' },
        ...SIGNATURE_FORMATS.map((format) => ({
          value: format,
          label: signatureDateSample(today, format),
        })),
      ]
      return (
        <OptionSelect
          label={label}
          options={options}
          value={(props.value as string | null) ?? AUTOMATIC}
          onChange={(next) => onChange(next === AUTOMATIC ? null : next)}
          testId={testId}
        />
      )
    }
    case 'selection.excludedGroups':
      return (
        <PickGroupChecks
          label={label}
          ids={PICK_GROUP_IDS}
          labels={PICK_GROUP_LABELS}
          value={props.value as readonly PickGroupId[]}
          onChange={onChange}
          testId={testId}
        />
      )
    case 'selection.pdfExcludedGroups':
      return (
        <PickGroupChecks
          label={label}
          ids={PDF_PICK_GROUP_IDS}
          labels={PDF_PICK_GROUP_LABELS}
          value={props.value as readonly PdfPickGroupId[]}
          onChange={onChange}
          testId={testId}
        />
      )
    case 'pdfMarkup.authorName':
      return <AuthorNameInput label={label} value={props.value as string} onChange={onChange} />
    case 'pdfMarkup.drawingTags':
      return lent ? (
        <>{lent({ close })}</>
      ) : (
        <ElsewhereNote>Open a PDF to edit the aspects and their title words.</ElsewhereNote>
      )
    case 'snapping.builderModes':
      return <ElsewhereNote>On the Builder’s snap toolbar</ElsewhereNote>
    case 'snapping.pdfModes':
      return <ElsewhereNote>On the PDF app’s snap toolbar</ElsewhereNote>
    default:
      return null
  }
}

/** A lent control's button (Signatures' Manage…): closes Settings, then runs `onClick`. */
export function ManageButton({
  close,
  onClick,
  testId,
}: {
  close: () => void
  onClick: () => void
  testId?: string
}) {
  return (
    <Button
      variant="outline"
      size="sm"
      data-testid={testId}
      onClick={() => {
        close()
        onClick()
      }}
    >
      Manage…
    </Button>
  )
}
