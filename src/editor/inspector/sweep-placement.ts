/**
 * How a sweep's profile sits on its host, as the action bar's placement picker offers it: a slab
 * edge's two flips, or a wall sweep's or reveal's side and flip, as four named choices. Shared by
 * the placement tools, the selection bar and the picker's pictures. Gutters and fascias have no
 * picker (SWP15a). Pure.
 */
/** The wall's side a sweep stands on, as the saved sweep names it. */
type WallSweepSide = 'exterior' | 'interior'

/** Whose host the pictures draw. */
export type SweepPlacementSection = 'slab-edge' | 'wall-sweep' | 'wall-reveal'

/** What a choice sets: a slab edge reads `flipH` and `flipV`, a wall sweep `side` and `flipV`. */
export interface SweepPlacement {
  flipH: boolean
  flipV: boolean
  side: WallSweepSide
}

export interface SweepPlacementChoice {
  value: string
  title: string
  placement: SweepPlacement
}

const choice = (
  value: string,
  title: string,
  set: Partial<SweepPlacement> = {},
): SweepPlacementChoice => ({
  value,
  title,
  placement: { flipH: false, flipV: false, side: 'exterior', ...set },
})

/** Columns flip horizontally, rows vertically. */
const HOSTED_CHOICES: readonly SweepPlacementChoice[] = [
  choice('as-drawn', 'As drawn'),
  choice('flip-h', 'Flipped horizontal', { flipH: true }),
  choice('flip-v', 'Flipped vertical', { flipV: true }),
  choice('flip-hv', 'Flipped both', { flipH: true, flipV: true }),
]

/** Columns are the wall's sides, rows the profile's flip. */
const WALL_CHOICES: readonly SweepPlacementChoice[] = [
  choice('exterior', 'Exterior'),
  choice('interior', 'Interior', { side: 'interior' }),
  choice('exterior-flipped', 'Exterior, flipped', { flipV: true }),
  choice('interior-flipped', 'Interior, flipped', { side: 'interior', flipV: true }),
]

/** The picker's four choices, in reading order of its two columns. */
export const sweepPlacementChoices = (
  section: SweepPlacementSection,
): readonly SweepPlacementChoice[] => (section === 'slab-edge' ? HOSTED_CHOICES : WALL_CHOICES)

/** The choice value of a slab edge's flips. */
export const hostedPlacementValue = (flipH: boolean, flipV: boolean): string =>
  HOSTED_CHOICES.find((one) => one.placement.flipH === flipH && one.placement.flipV === flipV)!
    .value

/** The choice value of a wall sweep's side and flip. */
export const wallPlacementValue = (side: WallSweepSide, flipped: boolean): string =>
  WALL_CHOICES.find((one) => one.placement.side === side && one.placement.flipV === flipped)!.value

/** What choice `value` sets, or null for a value the section does not offer. */
export const sweepPlacementOf = (
  section: SweepPlacementSection,
  value: unknown,
): SweepPlacement | null =>
  sweepPlacementChoices(section).find((one) => one.value === value)?.placement ?? null
