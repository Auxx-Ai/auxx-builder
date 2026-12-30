import { X } from 'lucide-react'
import { Checkbox } from '../../ui/components/checkbox'
import { IconButton } from '../../ui/components/icon-button'
import { Slider } from '../../ui/components/slider'
import {
  clampFadeStrength,
  FADE_DRAWING_STRENGTH_MAX,
  FADE_DRAWING_STRENGTH_MIN,
  type FadeDrawingPreference,
} from './place-isolate'

export interface PdfPlaceIsolateBarProps {
  /** "Isolate zone · Level 1", "Isolate window". */
  label: string
  /** Fade drawing (HI4): on or off and its strength in percent, per browser. */
  fade: FadeDrawingPreference
  onFade: (fade: FadeDrawingPreference) => void
  /** ✕, or Escape in the bar: ends the place isolate. */
  onEnd: () => void
}

/**
 * The small bar over a pane while its tab has a place isolate on: what is isolated, Fade drawing
 * with its strength (HI4, HI12) and ✕. Escape inside it ends the isolate as ✕ does. At the pane's
 * lower right: the action bars take its top, the view's floating toolbar its lower left, and toasts
 * the window's corner below it.
 */
export function PdfPlaceIsolateBar({ label, fade, onFade, onEnd }: PdfPlaceIsolateBarProps) {
  const range = FADE_DRAWING_STRENGTH_MAX - FADE_DRAWING_STRENGTH_MIN
  return (
    <div
      role="toolbar"
      aria-label={label}
      data-testid="pdf-place-isolate-bar"
      className="absolute right-3 bottom-16 z-20 flex items-center gap-2 rounded-md border border-accent-500 bg-background/95 px-2 py-1 text-xs shadow-sm"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        onEnd()
      }}
    >
      <span className="font-medium whitespace-nowrap text-accent-600 dark:text-accent-400">
        {label}
      </span>
      <label className="flex items-center gap-1.5 whitespace-nowrap">
        <Checkbox
          aria-label="Fade drawing"
          checked={fade.on}
          onCheckedChange={(checked) => onFade({ ...fade, on: checked === true })}
          data-testid="pdf-place-isolate-fade"
        />
        Fade drawing
      </label>
      <Slider
        aria-label="Fade strength"
        aria-valuetext={`${fade.strength}%`}
        wrapperClassName="w-24 flex-none"
        fraction={(fade.strength - FADE_DRAWING_STRENGTH_MIN) / range}
        bubble={`${fade.strength}%`}
        min={FADE_DRAWING_STRENGTH_MIN}
        max={FADE_DRAWING_STRENGTH_MAX}
        step={5}
        value={fade.strength}
        disabled={!fade.on}
        data-testid="pdf-place-isolate-strength"
        onChange={(event) =>
          onFade({ ...fade, strength: clampFadeStrength(Number(event.currentTarget.value)) })
        }
      />
      <IconButton label="End isolate" size="icon-xs" onClick={onEnd}>
        <X />
      </IconButton>
    </div>
  )
}
