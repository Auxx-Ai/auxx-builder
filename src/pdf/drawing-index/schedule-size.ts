/**
 * The size a schedule gives an element, in fixed fields whatever the schedule calls its columns
 * (`readSchedule` maps the headers): footprint sides (one: round) and a height. Conditions read
 * these, never the card's labels, which are the schedule's own headers.
 */
import type { DrawingElement } from './elements'

/** One mark's size from its schedule, in mm: footprint sides (one: round) and a height. */
export interface ScheduleSize {
  mark: string
  sides: number[]
  heightMm?: number
}

type ScheduleSegment = NonNullable<NonNullable<DrawingElement['schedule']>['segments']>[number]

const positive = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0

/** The size an element's schedule gives it, or null when it gives none. */
export function scheduleSizeOf(
  element: DrawingElement,
  segment: ScheduleSegment | undefined = element.schedule?.segments?.[0],
): ScheduleSize | null {
  const row = element.schedule?.row ?? null
  const diameter = row?.diameterMm ?? segment?.diameterMm
  const width = row?.widthMm ?? segment?.widthMm ?? undefined
  const footing = element.elementKind === 'footing'
  // A pile's LENGTH runs down its shaft: its Height, never a side of its footprint.
  const pile = element.elementKind === 'other' && element.otherKind === 'pile'
  // RY6b: a footing's plan length is its LENGTH or its size's second side (`readSchedule` reads a
  // footing schedule's DEPTH as the thickness), never its depth.
  const depth = footing
    ? (row?.lengthMm ?? row?.depthMm ?? undefined)
    : pile
      ? (row?.depthMm ?? undefined)
      : (row?.depthMm ?? row?.lengthMm ?? segment?.depthMm ?? undefined)
  const height = footing
    ? (row?.thicknessMm ?? row?.heightMm)
    : pile
      ? (row?.lengthMm ?? row?.heightMm)
      : undefined
  const sides = positive(diameter)
    ? [diameter]
    : positive(width) && positive(depth)
      ? [width, depth]
      : positive(width)
        ? [width]
        : []
  if (!sides.length) return null
  return { mark: element.mark, sides, ...(positive(height) ? { heightMm: height } : {}) }
}

/**
 * The size of one schedule segment. A segment's own size wins over the mark's row, which is its
 * first segment's: a column changes size up the building.
 */
export function segmentSizeOf(element: DrawingElement, segment: ScheduleSegment): ScheduleSize {
  return (
    scheduleSizeOf({ ...element, schedule: null, elementKind: 'column' }, segment) ?? {
      mark: element.mark,
      sides: [],
    }
  )
}

/** Every size a mark has, first segment first: a condition is made per size. */
export function scheduleSizesOf(element: DrawingElement): ScheduleSize[] {
  const segments = element.schedule?.segments ?? []
  if (!segments.length) {
    const size = scheduleSizeOf(element)
    return size ? [size] : []
  }
  const sizes = new Map<string, ScheduleSize>()
  for (const segment of segments) {
    const size = segmentSizeOf(element, segment)
    if (size.sides.length) sizes.set(size.sides.join('×'), sizes.get(size.sides.join('×')) ?? size)
  }
  return [...sizes.values()]
}
