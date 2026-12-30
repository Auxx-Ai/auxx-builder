/**
 * The preset tiles at the top of Preferences › Selection & mouse: one tile per preset with keycaps
 * for what it does; the tile of the matching preset is checked, and once a row differs from every
 * preset the closest one's tile reads *Custom · based on Revit* with **Back to Revit** (a click on
 * it goes back). Choosing a tile writes its values at once, as every preference row does, except
 * over changed shortcuts: then the tiles ask *Replace your 6 changed shortcuts with Revit's?* with
 * Replace and Cancel first.
 *
 * Standalone: the Selection page shows it in its `top` slot. `store` is the browser's unless a test
 * passes its own.
 */
import { Check } from 'lucide-react'
import { useState, useSyncExternalStore } from 'react'
import { Button } from '../../../ui/components/button'
import { Kbd } from '../../../ui/components/kbd'
import { cn } from '../../../ui/lib/utils'
import {
  applyPreset,
  PREFERENCE_PRESETS,
  type PreferencePreset,
  type PresetKey,
  presetMatch,
} from '../../preferences/presets'
import { keyboardState, presetReplaceCount } from '../../keyboard/editing'
import { type PreferenceStore, preferenceStore } from '../../preferences/store'
import type { PreferencePageId } from '../../preferences/types'

/** The match as a string, so the snapshot stays equal until it changes. */
const matchKey = (store: PreferenceStore) => {
  const { preset, custom } = presetMatch(store)
  return `${preset.id}:${custom ? 'custom' : 'exact'}`
}

export function PresetTiles({
  page = 'selection',
  store = preferenceStore(),
}: {
  page?: PreferencePageId
  store?: PreferenceStore
}) {
  const key = useSyncExternalStore(
    store.subscribe,
    () => matchKey(store),
    () => matchKey(store),
  )
  const [matchedId, kind] = key.split(':')
  const custom = kind === 'custom'
  const [asking, setAsking] = useState<{ preset: PreferencePreset; count: number } | null>(null)
  const presets = PREFERENCE_PRESETS.filter((preset) => preset.page === page)
  if (presets.length === 0) return null
  const choose = (preset: PreferencePreset) => {
    const count = presetReplaceCount(keyboardState(store))
    if (count > 0) setAsking({ preset, count })
    else applyPreset(preset, store)
  }
  return (
    <div className="flex flex-col gap-2">
      <div
        className="grid grid-cols-3 gap-3"
        role="radiogroup"
        aria-label="Presets"
        data-preference-presets={page}
      >
        {presets.map((preset) => (
          <PresetTile
            key={preset.id}
            preset={preset}
            state={preset.id !== matchedId ? 'off' : custom ? 'based-on' : 'on'}
            onChoose={() => choose(preset)}
          />
        ))}
      </div>
      {asking && (
        <div
          className="flex items-center gap-2 rounded-lg border border-info/40 bg-info/5 px-3 py-2"
          role="alertdialog"
          aria-label="Replace changed shortcuts"
          data-testid="preset-replace-shortcuts"
        >
          <span className="flex-1 text-sm">
            Replace your {asking.count} changed {asking.count === 1 ? 'shortcut' : 'shortcuts'} with{' '}
            {asking.preset.label}’s?
          </span>
          <Button size="sm" variant="ghost" onClick={() => setAsking(null)}>
            Cancel
          </Button>
          <Button
            size="sm"
            onClick={() => {
              applyPreset(asking.preset, store)
              setAsking(null)
            }}
          >
            Replace
          </Button>
        </div>
      )}
    </div>
  )
}

/**
 * One tile: `on` the preset the values are; `based-on` the closest preset while they differ
 * (*Custom · based on X*, a click is Back to X); `off` the others.
 */
function PresetTile({
  preset,
  state,
  onChoose,
}: {
  preset: PreferencePreset
  state: 'on' | 'based-on' | 'off'
  onChoose: () => void
}) {
  const basedOn = state === 'based-on'
  return (
    <button
      type="button"
      role="radio"
      aria-checked={state === 'on'}
      aria-label={basedOn ? `Custom, based on ${preset.label}: Back to ${preset.label}` : undefined}
      onClick={onChoose}
      data-preference-preset={preset.id}
      data-preset-state={state}
      className={cn(
        'flex flex-col items-start gap-1.5 rounded-lg border p-3 text-left transition-colors',
        state === 'on' && 'border-info bg-info/10 ring-1 ring-info',
        basedOn && 'border-dashed border-info hover:bg-accent',
        state === 'off' && 'hover:bg-accent',
      )}
    >
      <span className="flex w-full items-center gap-2 text-sm font-medium">
        <span className="flex-1">
          {basedOn ? `Custom · based on ${preset.label}` : preset.label}
        </span>
        {state === 'on' && <Check className="size-4 text-info" aria-hidden />}
      </span>
      {preset.keys.map((entry) => (
        <span
          key={`${entry.key}-${entry.text}`}
          className="flex items-center gap-1.5 text-xs text-muted-foreground"
        >
          <KeyCap entry={entry} />
          {entry.text}
        </span>
      ))}
      {basedOn && (
        <span className="text-xs font-medium text-info underline-offset-2 hover:underline">
          Back to {preset.label}
        </span>
      )}
    </button>
  )
}

/** ⌘ on a Mac and Ctrl elsewhere (the `meta` shortcut), ⇧ for Shift. */
function KeyCap({ entry }: { entry: PresetKey }) {
  return entry.key === 'meta' ? (
    <Kbd variant="outline" shortcut="meta" aria-label="Command or Control" />
  ) : (
    <Kbd variant="outline" aria-label="Shift">
      ⇧
    </Kbd>
  )
}
