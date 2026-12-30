/**
 * Where the canvas badges stand: the anchors the scene projects on every frame (`MeasurementHelpers`,
 * `ObjectDistanceHelpers`), kept outside React state. The badge layers read them: they render again
 * only when the set of shown badges changes (`useBadgeAnchors`) and move their elements from the
 * store without a render (`useBadgePositions`). A pan, zoom or drag frame so re-renders no component.
 */
import { useLayoutEffect, useSyncExternalStore, type RefObject } from 'react'

/** A badge projected to canvas pixels; `visible` false when it is off screen or outside the crop. */
export interface BadgeAnchor {
  id: string
  x: number
  y: number
  visible: boolean
}

export interface BadgeAnchorStore {
  /** The frame's anchors; listeners hear of it only when something changed. */
  set: (anchors: readonly BadgeAnchor[]) => void
  get: () => readonly BadgeAnchor[]
  /** Every change, positions included. */
  subscribe: (listener: () => void) => () => void
  /** Changes of which badges exist and which of them show (`shownKey`). */
  subscribeShown: (listener: () => void) => () => void
  /** The anchored ids with their visibility; unchanged while the badges only move. */
  shownKey: () => string
  /** Ids projected but not shown (off screen, outside the crop); the same set until it changes. */
  hidden: () => ReadonlySet<string>
}

const NONE: readonly BadgeAnchor[] = []
const NO_IDS: ReadonlySet<string> = new Set()

/** Whether two anchor lists place the same badges at the same pixels. */
export function sameAnchors(a: readonly BadgeAnchor[], b: readonly BadgeAnchor[]): boolean {
  return (
    a.length === b.length &&
    a.every((anchor, i) => {
      const other = b[i]
      return (
        anchor.id === other.id &&
        anchor.x === other.x &&
        anchor.y === other.y &&
        anchor.visible === other.visible
      )
    })
  )
}

const shownKeyOf = (anchors: readonly BadgeAnchor[]) =>
  anchors.map((a) => `${a.visible ? '+' : '-'}${a.id}`).join('|')

export function createBadgeAnchorStore(): BadgeAnchorStore {
  let anchors = NONE
  let key = ''
  let hidden = NO_IDS
  const moved = new Set<() => void>()
  const shown = new Set<() => void>()
  const listen = (listeners: Set<() => void>) => (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }
  return {
    set(next) {
      if (sameAnchors(anchors, next)) return
      anchors = next.length ? next : NONE
      const nextKey = shownKeyOf(anchors)
      const changed = nextKey !== key
      if (changed) {
        key = nextKey
        const ids = anchors.flatMap((a) => (a.visible ? [] : [a.id]))
        if (ids.length !== hidden.size || ids.some((id) => !hidden.has(id)))
          hidden = ids.length ? new Set(ids) : NO_IDS
      }
      // First the layers that mount or drop a badge, then the positions of those that stay.
      if (changed) for (const listener of [...shown]) listener()
      for (const listener of [...moved]) listener()
    },
    get: () => anchors,
    subscribe: listen(moved),
    subscribeShown: listen(shown),
    shownKey: () => key,
    hidden: () => hidden,
  }
}

/** The badges of the selection, the running draw or placement (`MeasurementBadgeInputs`). */
export const measurementAnchorStore = createBadgeAnchorStore()
/** The wall distance badges of the selected item (`ObjectDistanceInputs`). */
export const distanceAnchorStore = createBadgeAnchorStore()

/** Anchors a badge layer takes: a list rendered as given, or a store it follows. */
export type BadgeAnchorSource = readonly BadgeAnchor[] | BadgeAnchorStore

const isStore = (source: BadgeAnchorSource): source is BadgeAnchorStore => !Array.isArray(source)
const noSubscription = () => () => {}
const noKey = () => ''

/**
 * The anchors of `source` for a render. With a store the component renders again when a badge
 * appears, goes or changes its visibility, not when it moves.
 */
export function useBadgeAnchors(source: BadgeAnchorSource): readonly BadgeAnchor[] {
  const store = isStore(source) ? source : null
  useSyncExternalStore(
    store?.subscribeShown ?? noSubscription,
    store?.shownKey ?? noKey,
    store?.shownKey ?? noKey,
  )
  return store ? store.get() : (source as readonly BadgeAnchor[])
}

const sameList = (anchors: readonly BadgeAnchor[]) => anchors

/** How far below its anchor the axis chip is drawn (px): `.move-axis-chip` in `styles.css`. */
export const AXIS_CHIP_DROP_PX = 22
/** Half the width and height (px) the chip and a badge need to stay clear of each other. */
const AXIS_CHIP_CLEARANCE_PX = { x: 115, y: 20 }

/**
 * Where the axis chip stands: at the first shown badge, moved up or down in rows to the first place
 * (below it, above it, then farther below and above) where it covers no shown badge. Undefined
 * without a shown badge.
 */
export function axisChipAnchor(anchors: readonly BadgeAnchor[]): BadgeAnchor | undefined {
  const first = anchors.find((anchor) => anchor.visible)
  if (!first) return undefined
  const covers = (y: number) =>
    anchors.some(
      (badge) =>
        badge.visible &&
        Math.abs(badge.x - first.x) < AXIS_CHIP_CLEARANCE_PX.x &&
        Math.abs(badge.y - (y + AXIS_CHIP_DROP_PX)) < AXIS_CHIP_CLEARANCE_PX.y,
    )
  // Every badge rules out at most two rows on a side, so a free one is found within this many.
  for (let row = 1; row <= 2 * anchors.length + 1; row++)
    for (const side of [1, -1]) {
      const y = first.y + (side * row - 1) * AXIS_CHIP_DROP_PX
      if (!covers(y)) return y === first.y ? first : { ...first, y }
    }
  return first
}

/**
 * Moves the badge elements in `nodes` (by anchor id) to the store's anchors: after every commit of
 * the layer and on every change of the store, by `left` and `top`, without a render. A list source
 * is positioned by the render alone. `placed` maps the anchors for an element that stands beside a
 * badge (the axis chip, `axisChipAnchor`).
 */
export function useBadgePositions(
  source: BadgeAnchorSource,
  nodes: RefObject<Map<string, HTMLElement>>,
  placed: (anchors: readonly BadgeAnchor[]) => readonly BadgeAnchor[] = sameList,
): void {
  useLayoutEffect(() => {
    if (!isStore(source)) return
    const place = () => {
      for (const anchor of placed(source.get())) {
        const node = nodes.current.get(anchor.id)
        if (!node) continue
        node.style.left = `${anchor.x}px`
        node.style.top = `${anchor.y}px`
      }
    }
    place()
    return source.subscribe(place)
  })
}

/**
 * Ids of the measurements whose badge is projected but not shown, read by the scene to keep the
 * label of such a dimension or elevation annotation drawn. Changes only when a badge crosses the
 * edge of the screen or the crop.
 */
export const useHiddenMeasurementBadges = (): ReadonlySet<string> =>
  useSyncExternalStore(
    measurementAnchorStore.subscribeShown,
    measurementAnchorStore.hidden,
    measurementAnchorStore.hidden,
  )
/** The cursor badges of the pointer overlay (`PointerOverlayLayer`, `pointer-overlay-store.ts`). */
export const pointerBadgeAnchorStore = createBadgeAnchorStore()
