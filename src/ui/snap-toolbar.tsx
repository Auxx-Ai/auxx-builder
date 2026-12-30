import { Fragment, useSyncExternalStore } from 'react'
import { Magnet } from 'lucide-react'
import { IconMagnetOff } from '@tabler/icons-react'
import {
  angleIncrementDeg,
  resolveSnapSettings,
  SNAP_ANGLE_INCREMENTS_DEG,
  type SnapAngleSettings,
  type SnapKind,
  type SnapSettings,
  type SnapTool,
} from '../editor/snap'
import { Button } from './components/button'
import { useTouchPointer } from './lib/pointer-kind'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './components/dropdown-menu'
import { IconButton } from './components/icon-button'

/** Shift (ortho) and Alt (suspend) held during a draft. */
export interface HeldSnapModifiers {
  ortho: boolean
  suspend: boolean
}

/**
 * A value that changes without a render of the component that passes it (the design app's held
 * modifiers, `SnapModifiersStore`): the component that shows it subscribes itself.
 */
export interface LiveValue<T> {
  subscribe(listener: () => void): () => void
  get(): T
}

const isLive = <T,>(value: T | LiveValue<T>): value is LiveValue<T> =>
  typeof value === 'object' && value !== null && 'subscribe' in value && 'get' in value
const noSubscribe = () => () => {}

/** `value` itself, or a live value's current one (this component re-renders when it changes). */
export function useLiveValue<T>(value: T | LiveValue<T>): T {
  const live = isLive(value) ? value : null
  const read = live ? live.get : () => value as T
  return useSyncExternalStore(live ? live.subscribe : noSubscribe, read, read)
}

/** Candidate families that some tool produces, in menu order. */
export const SNAP_KIND_OPTIONS: readonly { kind: SnapKind; label: string }[] = [
  { kind: 'endpoint', label: 'Endpoints' },
  { kind: 'midpoint', label: 'Midpoints' },
  { kind: 'intersection', label: 'Intersections' },
  { kind: 'nearest', label: 'Nearest on edge' },
  { kind: 'center', label: 'Centers' },
  { kind: 'quadrant', label: 'Quadrants' },
  { kind: 'tangent', label: 'Tangent' },
  { kind: 'perpendicular', label: 'Perpendicular' },
  { kind: 'parallel', label: 'Parallel' },
  { kind: 'alignment', label: 'Alignment tracking' },
  { kind: 'extension', label: 'Extension' },
  { kind: 'equal-length', label: 'Equal length' },
  { kind: 'face-contact', label: 'Wall contact (objects)' },
]

const angleValue = (angle: SnapAngleSettings | null) =>
  !angle
    ? 'default'
    : angle.mode === 'off'
      ? 'off'
      : angle.mode === 'orthogonal' || angleIncrementDeg(angle) === 90
        ? 'orthogonal'
        : `increment:${angle.incrementDeg}`

function angleFromValue(
  value: string,
  current: SnapAngleSettings | null,
): SnapAngleSettings | null {
  if (value === 'default') return null
  const preservedStrength = current && current.mode !== 'off' ? current.strength : 'attract'
  const angle = { base: 'absolute', strength: preservedStrength } as const
  if (value === 'off')
    return { base: 'absolute', strength: 'attract', mode: 'off', incrementDeg: 45 }
  // Hard by default, so walls and sketches drawn with it stay on the axes unless unlocked.
  if (value === 'orthogonal')
    return { base: 'absolute', mode: 'orthogonal', incrementDeg: 90, strength: 'hard' }
  return { ...angle, mode: 'increment', incrementDeg: Number(value.split(':')[1]) }
}

const degrees = (angle: SnapAngleSettings) => {
  const increment = angleIncrementDeg(angle)
  return increment === null ? 'Off' : `${increment}°`
}

/** An app's own on/off choice in the snap menu, listed under the snap kinds. */
export interface SnapToolbarSwitch {
  /** Stable within the menu (React key, `data-snap-switch`). */
  id: string
  label: string
  checked: boolean
  onCheckedChange: (checked: boolean) => void
}

/** An app's own choice of one of a few values in the snap menu, listed under its switches. */
export interface SnapToolbarChoice {
  /** Stable within the menu (React key, `data-snap-choice`). */
  id: string
  label: string
  value: string
  /** The values in menu order (`data-snap-choice-value` on each item). */
  options: readonly { value: string; label: string }[]
  onValueChange: (value: string) => void
}

export interface SnapToolbarProps {
  settings: SnapSettings
  onChange: (settings: SnapSettings) => void
  /** The snapping tool in use, or null; the angle chip describes this tool. */
  tool: SnapTool | null
  /**
   * The user's settings with the held modifiers applied, for the chip (unresolved); a function
   * applies the modifiers it is given (with live `modifiers`).
   */
  gesture: SnapSettings | ((modifiers: HeldSnapModifiers) => SnapSettings)
  /**
   * Modifiers held during the current draft ("Ortho", "Snap off" are shown while held); live: the
   * toolbar subscribes, so a Shift or Alt change renders only it.
   */
  modifiers: HeldSnapModifiers | LiveValue<HeldSnapModifiers>
  /** The default angle of the tools the angle choice applies to (sketch). */
  defaultAngle: SnapAngleSettings
  disabled?: boolean
  /** The snap kinds offered, in menu order (default: the design app's, `SNAP_KIND_OPTIONS`). */
  kindOptions?: readonly { kind: SnapKind; label: string }[]
  /** The angle section's heading (default: the design app's tools). */
  angleLabel?: string
  /** The note under the angle choices; null: none (the default). */
  angleNote?: string | null
  /** Offer the "Wall faces" switch (default true; the design app). */
  wallFaces?: boolean
  /** The app's own switches under the snap kinds (default none; the PDF app's linework switches). */
  switches?: readonly SnapToolbarSwitch[]
  /** The app's own choices under its switches (default none; the PDF app's Snap to annotation). */
  choices?: readonly SnapToolbarChoice[]
}

/** Scene-toolbar Snap group: master switch, angle chip and the snap options menu. */
export function SnapToolbar({
  settings,
  onChange,
  tool,
  gesture: gestureOf,
  modifiers: heldModifiers,
  defaultAngle,
  disabled = false,
  kindOptions = SNAP_KIND_OPTIONS,
  angleLabel = 'Angle: walls, sections, detail lines and regions',
  angleNote = null,
  wallFaces = true,
  switches = [],
  choices = [],
}: SnapToolbarProps) {
  const modifiers = useLiveValue(heldModifiers)
  const gesture = typeof gestureOf === 'function' ? gestureOf(modifiers) : gestureOf
  const resolvedAngle = resolveSnapSettings(tool ?? 'sketch', gesture).angle
  const chip = degrees(resolvedAngle)
  const effectiveSettingAngle = settings.angle ?? defaultAngle
  const held = [modifiers.ortho && 'Ortho', modifiers.suspend && 'Snap off'].filter(Boolean)
  return (
    <div
      className="toolbar-group snap-toolbar"
      role="group"
      aria-label="Snapping"
      data-snap-suspended={modifiers.suspend || undefined}
    >
      <IconButton
        tooltip={
          settings.master
            ? 'Snapping on. Hold Alt (Option) to suspend it while drawing.'
            : 'Snapping off'
        }
        size="icon-xs"
        label="Snap"
        className="snap-toggle"
        aria-pressed={settings.master}
        disabled={disabled}
        onClick={() => onChange({ ...settings, master: !settings.master })}
      >
        {settings.master ? <Magnet /> : <IconMagnetOff aria-hidden="true" />}
      </IconButton>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="xs"
            className="snap-angle-chip"
            aria-label={`Angle snap ${chip}`}
            title="Angle snap and snap options"
            data-snap-angle={chip}
            disabled={disabled}
          >
            {chip}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" className="snap-options">
          <DropdownMenuLabel>{angleLabel}</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={angleValue(settings.angle)}
            onValueChange={(value) =>
              onChange({ ...settings, angle: angleFromValue(value, settings.angle) })
            }
          >
            <DropdownMenuRadioItem value="default">
              Tool default ({degrees(defaultAngle)})
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="off">Off</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="orthogonal">Orthogonal (90°)</DropdownMenuRadioItem>
            {SNAP_ANGLE_INCREMENTS_DEG.filter((increment) => increment !== 90).map((increment) => (
              <DropdownMenuRadioItem key={increment} value={`increment:${increment}`}>
                {increment}°
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          {effectiveSettingAngle.mode !== 'off' && (
            <DropdownMenuCheckboxItem
              checked={effectiveSettingAngle.strength === 'hard'}
              data-snap-angle-lock=""
              onSelect={(event) => event.preventDefault()}
              onCheckedChange={(checked) =>
                onChange({
                  ...settings,
                  angle: {
                    ...effectiveSettingAngle,
                    strength: checked === true ? 'hard' : 'attract',
                  },
                })
              }
            >
              Lock to angle
            </DropdownMenuCheckboxItem>
          )}
          {angleNote !== null && (
            <DropdownMenuLabel className="snap-options-note">{angleNote}</DropdownMenuLabel>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuLabel>Snap to</DropdownMenuLabel>
          {kindOptions.map(({ kind, label }) => (
            <DropdownMenuCheckboxItem
              key={kind}
              checked={settings.kinds[kind]}
              onSelect={(event) => event.preventDefault()}
              onCheckedChange={(checked) =>
                onChange({ ...settings, kinds: { ...settings.kinds, [kind]: checked === true } })
              }
            >
              {label}
            </DropdownMenuCheckboxItem>
          ))}
          {wallFaces && (
            <DropdownMenuCheckboxItem
              checked={settings.wallFaces === true}
              onSelect={(event) => event.preventDefault()}
              onCheckedChange={(checked) => onChange({ ...settings, wallFaces: checked === true })}
            >
              Wall faces (drawing walls)
            </DropdownMenuCheckboxItem>
          )}
          {(switches.length > 0 || choices.length > 0) && <DropdownMenuSeparator />}
          {switches.map(({ id, label, checked, onCheckedChange }) => (
            <DropdownMenuCheckboxItem
              key={id}
              data-snap-switch={id}
              checked={checked}
              onSelect={(event) => event.preventDefault()}
              onCheckedChange={(value) => onCheckedChange(value === true)}
            >
              {label}
            </DropdownMenuCheckboxItem>
          ))}
          {choices.map(({ id, label, value, options, onValueChange }) => (
            <Fragment key={id}>
              <DropdownMenuLabel>{label}</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={value}
                onValueChange={onValueChange}
                aria-label={label}
                data-snap-choice={id}
              >
                {options.map((option) => (
                  <DropdownMenuRadioItem
                    key={option.value}
                    value={option.value}
                    data-snap-choice-value={option.value}
                    onSelect={(event) => event.preventDefault()}
                  >
                    {option.label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </Fragment>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="snap-options-note">
            Hold Shift to invert orthogonal, Alt (Option) to suspend snapping.
          </DropdownMenuLabel>
        </DropdownMenuContent>
      </DropdownMenu>
      {held.length > 0 && (
        <output className="snap-held" data-snap-held>
          {held.join(' · ')}
        </output>
      )}
    </div>
  )
}

/**
 * A finger's status line: without the plain snap angle, which the canvas toolbar's button shows
 * ("Angle 45° (rule)" stays: that is not the button's).
 */
export const touchSnapText = (text: string): string => text.replace(/^Angle [\d.]+°(?: · |$)/, '')

/** One status line naming the angle mode and the active snap, for tool status overlays. */
export function SnapStatus({ text }: { text: string | LiveValue<string> }) {
  const live = useLiveValue(text)
  const shown = useTouchPointer() ? touchSnapText(live) : live
  if (!shown) return null
  return (
    <span className="snap-status" data-snap-status>
      {shown}
    </span>
  )
}
