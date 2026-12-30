/**
 * The color popover's color wheel: any color from a hue and saturation disc (hue around it, red at
 * the top, saturation from the gray center to the rim) and a brightness slider under it, the HSV
 * model of `color.ts`. A drag previews live through `onPreview` (the popover's swatch and hex field
 * follow) and writes one edit on release through `onCommit`, as the hex field does; the keyboard
 * moves the disc's thumb with the arrow keys (Left/Right the hue, Up/Down the saturation, Shift for
 * steps of ten) and writes on key up.
 *
 * The disc is drawn with CSS gradients only: a conic hue gradient under a white-to-transparent
 * radial one is exactly HSV at full value in sRGB, and a black layer of opacity 1 − value darkens it.
 */
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from 'react'
import { ownerWindow } from '../../app-windows/owner'
import { Slider } from '../components/slider'
import { type Hsv, hexToHsv, hsvToHex, wheelHueSaturation, wheelPoint } from './color'

const SIZE = 168
const RADIUS = SIZE / 2
const HUES = 'conic-gradient(#ff0000, #ffff00, #00ff00, #00ffff, #0000ff, #ff00ff, #ff0000)'

/** A new HSV for `hex`, keeping the hue (and saturation) the hex cannot carry (grays, black). */
function followHex(previous: Hsv, hex: string): Hsv {
  const next = hexToHsv(hex)
  if (next.v === 0) return { ...previous, v: 0 }
  if (next.s === 0) return { ...next, h: previous.h }
  return next
}

export function ColorWheel({
  label,
  value,
  disabled,
  onPreview,
  onCommit,
}: {
  label: string
  /** The color shown (`#rrggbb`); undefined while Mixed or unset (the wheel starts at white). */
  value: string | undefined
  disabled?: boolean
  /** Every change while dragging or holding a key. */
  onPreview: (hex: string) => void
  /** The release: one edit. */
  onCommit: (hex: string) => void
}) {
  const [hsv, setHsv] = useState<Hsv>(() => (value ? hexToHsv(value) : { h: 0, s: 0, v: 1 }))
  const latest = useRef(hsv)
  const dirty = useRef(false)
  // A value from outside (a swatch, the hex field, the commit coming back) moves the thumb, unless
  // it is the color the wheel shows already.
  useEffect(() => {
    if (value && value !== hsvToHex(latest.current)) {
      const next = followHex(latest.current, value)
      latest.current = next
      setHsv(next)
    }
  }, [value])

  const change = (next: Hsv) => {
    latest.current = next
    dirty.current = true
    setHsv(next)
    onPreview(hsvToHex(next))
  }
  const release = () => {
    if (!dirty.current) return
    dirty.current = false
    onCommit(hsvToHex(latest.current))
  }

  const fromPointer = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const { h, s } = wheelHueSaturation(
      event.clientX - (box.left + box.width / 2),
      event.clientY - (box.top + box.height / 2),
      box.width / 2,
    )
    change({ ...latest.current, h, s })
  }
  const onWheelKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 10 : 1
    const { h, s, v } = latest.current
    const moves: Record<string, Hsv> = {
      ArrowLeft: { h: (h - step + 360) % 360, s, v },
      ArrowRight: { h: (h + step) % 360, s, v },
      ArrowUp: { h, s: Math.min(1, s + step / 100), v },
      ArrowDown: { h, s: Math.max(0, s - step / 100), v },
    }
    const next = moves[event.key]
    if (!next) return
    event.preventDefault()
    change(next)
  }

  const thumb = wheelPoint(hsv.h, hsv.s, RADIUS)
  const hex = hsvToHex(hsv)
  const brightness = Math.round(hsv.v * 100)
  return (
    <div className="flex flex-col items-center gap-2" data-color-wheel="">
      <div
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={`${label}: hue and saturation`}
        aria-valuemin={0}
        aria-valuemax={359}
        aria-valuenow={Math.round(hsv.h)}
        aria-valuetext={`Hue ${Math.round(hsv.h)}°, saturation ${Math.round(hsv.s * 100)}%`}
        aria-disabled={disabled || undefined}
        data-hex={hex}
        className="relative shrink-0 cursor-crosshair touch-none rounded-full focus:outline-hidden focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-info aria-disabled:cursor-default aria-disabled:opacity-50"
        style={{
          width: SIZE,
          height: SIZE,
          background: `radial-gradient(circle closest-side, #ffffff, transparent), ${HUES}`,
        }}
        onPointerDown={(event) => {
          if (disabled || event.button !== 0) return
          event.currentTarget.setPointerCapture(event.pointerId)
          event.currentTarget.focus({ preventScroll: true })
          fromPointer(event)
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) fromPointer(event)
        }}
        onPointerUp={release}
        onPointerCancel={release}
        onKeyDown={disabled ? undefined : onWheelKey}
        onKeyUp={release}
        onBlur={release}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-full bg-black"
          style={{ opacity: 1 - hsv.v }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.5)]"
          style={{ left: RADIUS + thumb.x, top: RADIUS + thumb.y, background: hex }}
        />
      </div>
      <Slider
        fraction={hsv.v}
        bubble={`${brightness}%`}
        aria-label={`${label}: brightness`}
        aria-valuetext={`${brightness}%`}
        min={0}
        max={100}
        step={1}
        value={brightness}
        disabled={disabled}
        wrapperClassName="w-full"
        onPointerDown={(event) =>
          ownerWindow(event.currentTarget).addEventListener('pointerup', release, { once: true })
        }
        onChange={(event) =>
          change({ ...latest.current, v: Number(event.currentTarget.value) / 100 })
        }
        onKeyUp={release}
        onBlur={release}
      />
    </div>
  )
}
