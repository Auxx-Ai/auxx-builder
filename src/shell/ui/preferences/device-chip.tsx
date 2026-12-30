/**
 * The 💻 This device chip: just before a Preferences row's control, next to the override dot, while
 * the row has a value on this device only. Hovering or clicking it opens a small card naming the
 * account's value (signed out: this device's saved value) with **Use account value** (**Use saved
 * value**), which clears the override.
 */
import { Laptop } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '../../../ui/components/button'
import { Popover, PopoverContent, PopoverTrigger } from '../../../ui/components/popover'
import {
  PREFERENCE_DEFINITIONS,
  type PreferenceApp,
  type PreferenceId,
  type PreferenceStore,
} from '../../preferences'
import { preferenceValueText } from './preference-controls'

/** How long the card stays once the pointer left the chip and the card. */
const CLOSE_DELAY_MS = 150

/** The account's (or saved) value as words; a split row names each app's. */
function baseValueText(store: PreferenceStore, id: PreferenceId): string {
  const of = (app?: PreferenceApp) => preferenceValueText(id, store.state(id, app).baseValue)
  if (!store.state(id).split) return of()
  return `Builder ${of('builder')}, PDF ${of('pdf')}`
}

export function DevicePreferenceChip({
  id,
  store,
  signedIn,
}: {
  id: PreferenceId
  store: PreferenceStore
  signedIn: boolean
}) {
  const [open, setOpen] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const show = () => {
    window.clearTimeout(timer.current)
    setOpen(true)
  }
  const hide = () => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setOpen(false), CLOSE_DELAY_MS)
  }
  const label = PREFERENCE_DEFINITIONS[id].label
  const base = baseValueText(store, id)
  const source = signedIn ? 'Your account' : 'Saved on this device'
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="flex h-5 shrink-0 items-center gap-1 rounded-full border border-info/40 bg-info/10 px-1.5 text-[11px] font-medium text-info outline-none hover:bg-info/20 focus-visible:border-info"
          aria-label={`${label}: this device only. ${source}: ${base}`}
          data-testid={`preference-device-chip-${id}`}
          onPointerEnter={show}
          onPointerLeave={hide}
        >
          <Laptop className="size-3" aria-hidden />
          This device
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        className="w-64 gap-2 p-3"
        data-testid={`preference-device-card-${id}`}
        onPointerEnter={show}
        onPointerLeave={hide}
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <p className="text-xs text-muted-foreground">
          Used on this device only. {source}: <span className="text-foreground">{base}</span>
        </p>
        <Button
          size="sm"
          variant="outline"
          className="self-start"
          data-testid={`preference-use-account-${id}`}
          onClick={() => {
            setOpen(false)
            store.clearOverride(id)
          }}
        >
          {signedIn ? 'Use account value' : 'Use saved value'}
        </Button>
      </PopoverContent>
    </Popover>
  )
}
