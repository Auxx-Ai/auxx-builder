/**
 * The demo building as boxes, with a place for every box in each of the three states: standing as a
 * model, flat on its drawing sheet, and sorted into piles to be priced. Y is up; one unit is about
 * eight feet. The counts shown on the page are the counts of these boxes.
 */
export type Mode = 'sheet' | 'model' | 'count'
export type Kind = 'slab' | 'column' | 'wall' | 'core' | 'light' | 'room'

export interface Item {
  kind: Kind
  floor: number
  /** Which room (its color), for a room tile. */
  room: number
  at: [number, number, number]
  size: [number, number, number]
  /** Its number among the items of its kind, bottom floor first. */
  order: number
}

export interface Place {
  at: [number, number, number]
  size: [number, number, number]
}

export const MAX_FLOORS = 8
export const STOREY = 1.5
const SLAB = 0.18
/** Seven rows of lights, clear of the partitions. */
const LIGHT_X = [-6, -4.4, -2.5, -0.9, 1.7, 4.4, 6]

function floorItems(floor: number): Omit<Item, 'order'>[] {
  const y = floor * STOREY
  const top = y + SLAB
  const out: Omit<Item, 'order'>[] = []
  const add = (
    kind: Kind,
    x: number,
    z: number,
    w: number,
    h: number,
    d: number,
    base = top,
    room = 0,
  ) => out.push({ kind, floor, room, at: [x, base + h / 2, z], size: [w, h, d] })
  add('slab', 0, 0, 14.4, SLAB, 8.4, y)
  const tall = STOREY - SLAB
  for (const x of [-6.8, -3.4, 0, 3.4, 6.8])
    for (const z of [-3.8, 0, 3.8]) if (x !== 0 || z !== 0) add('column', x, z, 0.3, tall, 0.3)
  // The facade: low walls, with every third one full height.
  const bays = [-5.1, -1.7, 1.7, 5.1]
  bays.forEach((x, i) => {
    for (const z of [-3.95, 3.95])
      add('wall', x, z, 3, (i + floor + (z > 0 ? 1 : 0)) % 3 === 0 ? tall : 0.5, 0.12)
  })
  for (const x of [-6.95, 6.95])
    for (const z of [-1.9, 1.9]) add('wall', x, z, 0.12, z * x > 0 ? tall : 0.5, 3.4)
  // Rooms along the back and the front, a corridor between them, and the core.
  for (const x of [-3.4, 0, 3.4]) add('wall', x, -2.55, 0.1, 0.85, 2.2)
  for (const x of [-3.4, 3.4]) add('wall', x, 2.55, 0.1, 0.85, 2.2)
  for (const z of [-1.4, 1.4]) for (const x of [-5.4, 5.4]) add('wall', x, z, 2.6, 0.85, 0.1)
  for (const z of [-0.8, 0.8]) add('core', 0, z, 2.8, tall, 0.16)
  for (const x of [-1.32, 1.32]) add('core', x, 0, 0.16, tall, 1.44)
  const rooms: [number, number, number, number][] = [
    [-5.15, -2.65, 3.3, 2.3],
    [-1.7, -2.65, 3.2, 2.3],
    [1.7, -2.65, 3.2, 2.3],
    [5.15, -2.65, 3.3, 2.3],
    [-5.15, 2.65, 3.3, 2.3],
    [0, 2.65, 6.6, 2.3],
    [5.15, 2.65, 3.3, 2.3],
  ]
  rooms.forEach(([x, z, w, d], i) => add('room', x, z, w, 0.03, d, top, i))
  for (let i = 0; i < 7; i++)
    for (const z of [-3.2, -2, 2, 3.2]) add('light', LIGHT_X[i]!, z, 0.62, 0.07, 0.3, top + 1)
  return out
}

export const ITEMS: readonly Item[] = (() => {
  const seen: Partial<Record<Kind, number>> = {}
  return Array.from({ length: MAX_FLOORS }, (_, f) => floorItems(f))
    .flat()
    .map((item) => {
      const order = seen[item.kind] ?? 0
      seen[item.kind] = order + 1
      return { ...item, order }
    })
})()

/** How many of each kind stand on the first n floors, by n. */
const COUNTS = Array.from({ length: MAX_FLOORS + 1 }, (_, floors) => {
  const counts: Record<Kind, number> = { slab: 0, column: 0, wall: 0, core: 0, light: 0, room: 0 }
  for (const item of ITEMS) if (item.floor < floors) counts[item.kind]++
  return counts
})

export const countOf = (kind: Kind, floors: number): number =>
  COUNTS[Math.max(0, Math.min(MAX_FLOORS, floors))]![kind]

export interface Layout {
  mode: Mode
  floors: number
  /** Gap added between floors, in stories. */
  spread: number
  /** The slab's thickness, 1 as drawn. */
  slab: number
}

const gone = (at: Place['at']): Place => ({ at, size: [0, 0, 0] })

/** Where `item` stands in `layout`. */
export function placeOf(item: Item, { mode, floors, spread, slab }: Layout): Place {
  const [x, y, z] = item.at
  const [w, h, d] = item.size
  if (mode === 'model') {
    if (item.floor >= floors) return gone([x, y + 6, z])
    const lift = item.floor * spread * STOREY
    const thick = item.kind === 'slab' ? h * slab : h
    return { at: [x, y + lift + (h - thick) / 2, z], size: [w, thick, d] }
  }
  if (mode === 'sheet') {
    if (item.floor > 0 || item.kind === 'slab') return gone([x, 0.1, z])
    // Rooms lowest, then lines, then lights, so nothing flickers.
    const level = item.kind === 'room' ? 0.05 : item.kind === 'light' ? 0.12 : 0.08
    return { at: [x, level, z], size: [w, 0.03, d] }
  }
  if (item.floor >= floors || item.kind === 'room') return gone([x * 0.4 - 5, 0.4, z * 0.3])
  const n = item.order
  if (item.kind === 'slab')
    return { at: [-6.6, 0.12 + n * 0.3 * slab, 0], size: [4.6, 0.2 * slab, 2.8] }
  if (item.kind === 'column') {
    // Lying in rows of seven, crossed like timber on a truck.
    const row = Math.floor(n / 7)
    return { at: [-2.55 + (n % 7) * 0.36, 0.16 + row * 0.33, 0], size: [0.28, 0.28, 2.6] }
  }
  if (item.kind === 'wall' || item.kind === 'core') {
    const at = item.kind === 'wall' ? n : countOf('wall', floors) + n
    const long = Math.max(w, d)
    return {
      at: [2.6, 0.07 + Math.floor(at / 3) * 0.13, ((at % 3) - 1) * 1.15],
      size: [Math.min(3, long), 0.1, 1.05],
    }
  }
  const layer = Math.floor(n / 28)
  return {
    at: [5.7 + (n % 4) * 0.72, 0.08 + layer * 0.16, -1.35 + (Math.floor(n / 4) % 7) * 0.45],
    size: [0.62, 0.12, 0.34],
  }
}

/** The piles' labels: what each is and where its text stands (over the pile). */
export const PILES: readonly { kind: Kind; name: string; x: number; z: number }[] = [
  { kind: 'slab', name: 'Slabs', x: -6.6, z: 0 },
  { kind: 'column', name: 'Columns', x: -1.5, z: 0 },
  { kind: 'wall', name: 'Walls', x: 2.6, z: 0 },
  { kind: 'light', name: 'Lights', x: 6.8, z: 0 },
]

/** The states a project shows at once, left to right. */
export const TOGETHER: readonly Mode[] = ['sheet', 'model', 'count']

/** A column's place on the canvas, from its top left corner. */
export interface Column {
  x: number
  y: number
  width: number
  height: number
}

/**
 * Writes where the three states stand side by side into `out`: equal columns between the shares
 * `top` and `bottom` of the height, with a small margin left and right on a phone.
 */
export function placeColumns(
  out: readonly Column[],
  width: number,
  height: number,
  top: number,
  bottom: number,
): void {
  const margin = Math.min(40, width * 0.04)
  const each = (width - 2 * margin) / out.length
  for (let i = 0; i < out.length; i++) {
    const column = out[i]!
    column.x = margin + i * each
    column.y = top * height
    column.width = each
    column.height = Math.max(1, (bottom - top) * height)
  }
}
