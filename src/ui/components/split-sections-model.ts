/**
 * The layout of split sections (sidebar split sections plan; heights reworked October 13): the open
 * sections of a sidebar stack in a column, each scrolling on its own. Each section has a height of
 * its own: the one the user gave it with the divider on its bottom edge (saved, so collapsing and
 * expanding brings it back), else its content's height up to a default. Collapsing other sections
 * does not grow a section: the space no section takes stays empty under the last. When the sections
 * do not fit, the lowest open sections give way first, down to their minimums (their own heights
 * are kept for when there is room again); when even the minimums do not fit, the column scrolls as
 * a whole. A column can be given its sections' order, which CSS `order` draws. Pure functions, no
 * DOM: the component measures and this decides.
 */

/** An open section keeps at least its header and this many rows (or its content if less). */
export const SIDEBAR_SECTION_MIN_ROWS = 3
/** A section never sized by the user shows its content up to this many rows by default. */
export const SIDEBAR_SECTION_DEFAULT_ROWS = 8
/** The pitch of a compact tree row (28 px) with its 1 px gap, CSS px. */
export const SIDEBAR_SECTION_ROW_PX = 29
/** A divider on the bottom edge of an open section: its hit zone and the line shown on hover, CSS px. */
export const SIDEBAR_SECTION_DIVIDER = Object.freeze({ hitPx: 4, linePx: 1 })
/** Keyboard steps of a divider: ↑/↓ one row, with ⇧ this many rows. */
export const SIDEBAR_SECTION_KEY_ROWS = Object.freeze({
  step: 1,
  shiftStep: 5,
})

export interface SplitSectionInput {
  id: string
  open: boolean
  /** The header's height, CSS px (always shown, open or not). */
  headerPx: number
  /** The least body height while open, CSS px, unless the content is shorter. */
  minBodyPx: number
  /** The body's height when the user has not sized it: its content up to this, CSS px. */
  defaultBodyPx: number
  /** The body height the user gave the section (a divider), CSS px; absent: the default. */
  heightPx?: number
  /**
   * A body of a fixed height (its default and minimum): it has no divider, is never given a height
   * by a neighbour's divider, and a saved `heightPx` is ignored.
   */
  fixed?: boolean
}

export interface SplitSectionLayout {
  /** Body height per section id, CSS px; 0 for a collapsed section. */
  bodyPx: Readonly<Record<string, number>>
  /** The open sections not sized by the user that show all their content. */
  fits: Readonly<Record<string, boolean>>
  /** The minimums do not fit: the column scrolls as a whole (the fallback). */
  overflow: boolean
  /** The height no section takes, CSS px; empty below the last. */
  freePx: number
}

/** Heights closer than this are equal, CSS px. */
const EPSILON_PX = 0.5

/** A section's content height; unknown (not measured yet) is unbounded. */
const contentOf = (contentPx: Readonly<Record<string, number>>, id: string) => {
  const value = contentPx[id]
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : Infinity
}

const savedHeight = (section: SplitSectionInput) =>
  !section.fixed &&
  typeof section.heightPx === 'number' &&
  Number.isFinite(section.heightPx) &&
  section.heightPx > 0
    ? section.heightPx
    : null

/** The height a section asks for: the user's, else its content up to the default. */
function wantedHeight(section: SplitSectionInput, contentPx: Readonly<Record<string, number>>) {
  const saved = savedHeight(section)
  if (saved !== null) return saved
  return Math.min(contentOf(contentPx, section.id), Math.max(0, section.defaultBodyPx))
}

/** The least height of an open section: its minimum rows, or less when it asks for less. */
function leastHeight(section: SplitSectionInput, contentPx: Readonly<Record<string, number>>) {
  return Math.min(
    wantedHeight(section, contentPx),
    contentOf(contentPx, section.id),
    Math.max(0, section.minBodyPx),
  )
}

/**
 * The body height of each section in a column `availablePx` high, given each open section's
 * content height (`contentPx`, missing: not measured yet).
 */
export function splitSectionHeights(
  sections: readonly SplitSectionInput[],
  availablePx: number,
  contentPx: Readonly<Record<string, number>>,
): SplitSectionLayout {
  const bodyPx: Record<string, number> = {}
  const fits: Record<string, boolean> = {}
  for (const section of sections) bodyPx[section.id] = 0
  const open = sections.filter((section) => section.open)
  for (const section of open)
    if (
      savedHeight(section) === null &&
      contentOf(contentPx, section.id) <= Math.max(0, section.defaultBodyPx)
    )
      fits[section.id] = true
  const headers = sections.reduce((sum, section) => sum + Math.max(0, section.headerPx), 0)
  const budget = Math.max(0, availablePx - headers)
  const least = open.reduce((sum, section) => sum + leastHeight(section, contentPx), 0)
  if (least > budget + EPSILON_PX) {
    for (const section of open) bodyPx[section.id] = leastHeight(section, contentPx)
    return { bodyPx, fits, overflow: true, freePx: 0 }
  }
  for (const section of open) bodyPx[section.id] = wantedHeight(section, contentPx)
  // Too tall: the lowest open sections give way first, each down to its least height.
  let excess = open.reduce((sum, section) => sum + bodyPx[section.id], 0) - budget
  for (let i = open.length - 1; i >= 0 && excess > EPSILON_PX; i--) {
    const section = open[i]
    const give = Math.min(excess, bodyPx[section.id] - leastHeight(section, contentPx))
    if (give <= 0) continue
    bodyPx[section.id] -= give
    excess -= give
  }
  return { bodyPx, fits, overflow: false, freePx: Math.max(0, -excess) }
}

/**
 * The body heights to save after the divider on the bottom edge of the open section `id` moved by
 * `deltaPx` (down positive) from `layout`, as VS Code's Explorer trades space between neighbours.
 * Down: the section grows into the free space, then into what the sections below leave at their
 * least heights (they give way in the layout, their own heights kept); the sections above never
 * give way. Up: the section shrinks to its least height, then the sections above it, nearest first;
 * the space freed goes to the next open section below (the one under the divider; a fixed section
 * is passed over), or stays free under the last. A fixed section is never given a height. So in a
 * full sidebar a section grows by dragging the divider above it up. The edge follows the pointer
 * and nothing moves on release. Null for a section that is not open or a column that overflows.
 */
export function resizeSplitSection(
  sections: readonly SplitSectionInput[],
  contentPx: Readonly<Record<string, number>>,
  layout: SplitSectionLayout,
  availablePx: number,
  id: string,
  deltaPx: number,
): Record<string, number> | null {
  const open = sections.filter((section) => section.open)
  const index = open.findIndex((section) => section.id === id)
  if (index < 0 || open[index].fixed || layout.overflow) return null
  const shown = (section: SplitSectionInput) => layout.bodyPx[section.id] ?? 0
  const current = shown(open[index])
  if (deltaPx >= 0) {
    const headers = sections.reduce((sum, item) => sum + Math.max(0, item.headerPx), 0)
    const above = open.slice(0, index).reduce((sum, item) => sum + shown(item), 0)
    const below = open.slice(index + 1).reduce((sum, item) => sum + leastHeight(item, contentPx), 0)
    const high = Math.max(current, availablePx - headers - above - below)
    return { [id]: Math.min(high, current + deltaPx) }
  }
  const heights: Record<string, number> = { [id]: current }
  let wanted = -deltaPx
  for (let i = index; i >= 0 && wanted > EPSILON_PX; i--) {
    const section = open[i]
    if (section.fixed) continue
    const give = Math.min(wanted, shown(section) - leastHeight(section, contentPx))
    if (give <= 0) continue
    heights[section.id] = shown(section) - give
    wanted -= give
  }
  const freed = -deltaPx - wanted
  const next = open.slice(index + 1).find((section) => !section.fixed)
  if (next && freed > 0) heights[next.id] = shown(next) + freed
  return heights
}

/**
 * The divider of each open section, on its bottom edge: it sets that section's height. A fixed
 * section has none.
 */
export function splitSectionDividers(
  sections: readonly Pick<SplitSectionInput, 'id' | 'open' | 'fixed'>[],
): Readonly<Record<string, boolean>> {
  return Object.fromEntries(
    sections
      .filter((section) => section.open && !section.fixed)
      .map((section) => [section.id, true]),
  )
}

/**
 * Each listed section's place in a column given an `order` (sidebar customize plan): its CSS
 * `order`, from 1. Sections not listed, and anything else in the column, keep 0: first, in their
 * order in the DOM.
 */
export function splitSectionRanks(order: readonly string[]): ReadonlyMap<string, number> {
  const ranks = new Map<string, number>()
  for (const id of order) if (!ranks.has(id)) ranks.set(id, ranks.size + 1)
  return ranks
}

/**
 * The ids of a column's sections in their order on screen: `domIds` (their order in the DOM)
 * sorted by `ranks` as CSS `order` places them (ties keep their DOM order); no ranks: as given.
 */
export function splitSectionScreenOrder(
  domIds: readonly string[],
  ranks: ReadonlyMap<string, number> | null,
): string[] {
  if (!ranks) return [...domIds]
  return domIds
    .map((id, index) => ({ id, index, rank: ranks.get(id) ?? 0 }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.id)
}

/** Two layouts that draw the same (heights within half a pixel). */
export function sameSplitLayout(a: SplitSectionLayout, b: SplitSectionLayout): boolean {
  if (a.overflow !== b.overflow) return false
  const ids = new Set([...Object.keys(a.bodyPx), ...Object.keys(b.bodyPx)])
  for (const id of ids) {
    if (Math.abs((a.bodyPx[id] ?? 0) - (b.bodyPx[id] ?? 0)) > EPSILON_PX) return false
    if (!!a.fits[id] !== !!b.fits[id]) return false
  }
  return true
}
