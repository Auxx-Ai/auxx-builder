/**
 * A legend floating over a canvas or a page tile (out of the builder's Color by legend): a
 * `FloatingPanel` moved by its grip title, then a row per entry with its swatch, label and an
 * optional count. A swatch picks a color only when the caller passes `onColor`; a row selects only
 * when the caller passes `onSelect`; without either the legend only reads. The `.color-by-legend*`
 * styles are the look of every legend.
 *
 * Where it floats is kept per legend kind (`placementKey`) for the browser session
 * (`sessionStorage`), shared by every tile showing that kind, from a default corner until moved.
 */
import { GripVertical } from 'lucide-react'
import { type ReactNode, useSyncExternalStore } from 'react'
import { isElement } from '../app-windows/dom-guards'
import { ColorPopover } from './color-popover/color-popover'
import { FloatingPanel } from './floating-panel'
import type { FloatingCorner, FloatingPlacement } from './floating-panel-placement'

/** One row of a legend. */
export interface LegendEntry {
  key: string
  label: string
  /** The swatch's color (`#rrggbb`), or null: no one color (an empty swatch). */
  color: string | null
  /** Shown after the label when given. */
  count?: number
  /** This entry's color cannot be picked (its swatch disabled). */
  fixed?: boolean
}

/** A legend kind's placement, kept in `sessionStorage` under its key. */
interface PlacementStore {
  read(): FloatingPlacement
  place(next: FloatingPlacement): boolean
  subscribe(listener: () => void): () => void
}

const placementStores = new Map<string, PlacementStore>()

/** The placement of legends of `key`, from `corner` until moved (one store per key). */
function legendPlacement(key: string, corner: FloatingCorner): PlacementStore {
  const made = placementStores.get(key)
  if (made) return made
  const fallback: FloatingPlacement = Object.freeze({ corner, position: null })
  const listeners = new Set<() => void>()
  let placement: FloatingPlacement | null = null
  const read = (): FloatingPlacement => {
    if (placement) return placement
    try {
      const saved = JSON.parse(globalThis.sessionStorage?.getItem(key) ?? 'null')
      const savedCorner = ['tl', 'tr', 'bl', 'br'].includes(saved?.corner) ? saved.corner : null
      const x = saved?.position?.x
      const y = saved?.position?.y
      const position = typeof x === 'number' && typeof y === 'number' ? { x, y } : null
      placement =
        savedCorner || position
          ? { corner: savedCorner, position: savedCorner ? null : position }
          : null
    } catch {
      placement = null
    }
    placement ??= fallback
    return placement
  }
  const store: PlacementStore = {
    read,
    place(next) {
      const before = read()
      if (
        before.corner === next.corner &&
        before.position?.x === next.position?.x &&
        before.position?.y === next.position?.y
      )
        return false
      placement = next
      try {
        globalThis.sessionStorage?.setItem(key, JSON.stringify(next))
      } catch {
        // A store that cannot be reached keeps the place for this page only.
      }
      for (const listener of listeners) listener()
      return true
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  placementStores.set(key, store)
  return store
}

/** Presses on the title's buttons start no move. */
const onButton = (target: EventTarget) =>
  isElement(target) && !!target.closest('button, [role="button"]:not([data-legend-grip])')

export interface LegendProps {
  /** The `sessionStorage` key of this kind's placement. */
  placementKey: string
  /** Where it floats until moved. */
  defaultCorner: FloatingCorner
  /** The room's inset over its parent (bars kept clear), CSS lengths. */
  inset?: { top?: string; right?: string; bottom?: string; left?: string }
  'aria-label': string
  title: ReactNode
  /** Buttons at the title's end (Place on sheet). */
  titleActions?: ReactNode
  entries: readonly LegendEntry[]
  /** Words in place of rows when there are none (none: nothing). */
  empty?: ReactNode
  /** A line under the rows. */
  note?: ReactNode
  /** Colors cannot change now; rows still select. */
  disabled?: boolean
  /** A row's click (none: rows only read). */
  onSelect?: (entry: LegendEntry) => void
  /** A swatch's picked color (none: swatches only show). */
  onColor?: (entry: LegendEntry, color: string) => void
  /** Attributes of a row (`data-*` for tests and styles). */
  rowAttributes?: (entry: LegendEntry) => Record<string, string>
  /** Further attributes of the panel (`data-*`). */
  [attribute: `data-${string}`]: string | undefined
}

/** A swatch: the color, or an empty box for no one color. */
function Swatch({ color }: { color: string | null }) {
  return (
    <span
      className="size-3.5 shrink-0 rounded-sm border border-black/20"
      style={color ? { background: color } : undefined}
    />
  )
}

export function Legend({
  placementKey,
  defaultCorner,
  inset,
  title,
  titleActions,
  entries,
  empty,
  note,
  disabled = false,
  onSelect,
  onColor,
  rowAttributes,
  ...attributes
}: LegendProps) {
  const store = legendPlacement(placementKey, defaultCorner)
  const place = useSyncExternalStore(store.subscribe, store.read, store.read)
  return (
    <FloatingPanel
      placement={place}
      onPlace={store.place}
      {...(inset ? { inset } : {})}
      ignoreGrip={onButton}
      className="color-by-legend"
      {...attributes}
    >
      {(grip) => (
        <>
          <div
            className="color-by-legend-title"
            data-legend-grip=""
            title="Drag to move the legend"
            {...grip}
          >
            <GripVertical className="color-by-legend-grip size-3.5 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1 truncate">{title}</span>
            {titleActions}
          </div>
          {!entries.length && empty && (
            <div className="color-by-legend-row px-1.5 text-muted-foreground">{empty}</div>
          )}
          {entries.map((entry) => {
            const words = (
              <>
                <span>{entry.label}</span>
                {entry.count !== undefined && (
                  <span className="color-by-legend-count">{entry.count}</span>
                )}
              </>
            )
            return (
              <div key={entry.key} className="color-by-legend-row" {...rowAttributes?.(entry)}>
                {onColor ? (
                  <ColorPopover
                    label={`${entry.label} color`}
                    value={entry.color}
                    disabled={disabled || !!entry.fixed}
                    triggerTitle
                    triggerClassName="size-6 shrink-0 p-0"
                    onPick={(color) => {
                      if (color && /^#[0-9a-fA-F]{6}$/.test(color)) onColor(entry, color)
                    }}
                  >
                    <Swatch color={entry.color} />
                  </ColorPopover>
                ) : (
                  <span className="flex size-6 shrink-0 items-center justify-center" aria-hidden>
                    <Swatch color={entry.color} />
                  </span>
                )}
                {onSelect ? (
                  <button
                    type="button"
                    aria-label={`Select ${entry.label}`}
                    onClick={() => onSelect(entry)}
                  >
                    {words}
                  </button>
                ) : (
                  <span className="flex min-w-0 flex-1 justify-between gap-2 py-0.5 pr-1.5">
                    {words}
                  </span>
                )}
              </div>
            )
          })}
          {note && <div className="px-1.5 pt-1 text-muted-foreground text-xs">{note}</div>}
        </>
      )}
    </FloatingPanel>
  )
}
