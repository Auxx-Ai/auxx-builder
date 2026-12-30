/**
 * The badges of a selected area's holes: one per hole for the first holes field in list order, in
 * the shared pass with the edge badges. A hole has no edge to stand on, so its badge stands at the
 * hole's middle and may slide along a line through it, the hole's longer side on screen; that line
 * is its "edge", so a hole smaller on screen than its badge shows a tick (EB5). Pure; pane px;
 * `selected-area-badges.tsx` holds the state.
 */
import type { Point2 } from '../../geometry/vec2'
import { regionHoles } from '../measure/quantities'
import type { PdfDocument } from '../model/document'
import type { PdfField } from '../model/field'
import { holeLoopIndexes } from '../model/hole-fields'
import type { PdfMarkup } from '../model/markup'
import { flattenVertices } from '../model/polygon'
import { seamNotchesOf } from '../model/seam-item'
import { holeFieldsOf } from '../takeoff/field-list'
import { fieldValueText, holeFieldValue } from '../takeoff/field-values'
import {
  type EdgeBadgeTone,
  type SelectedAreaBadgeInput,
  VARYING_POINT_PX,
} from './edge-badge-inputs'
import type { EdgeBadgeRank, PaneBox } from './edge-badge-layout'
import { EDGE_BADGE_HEIGHT_PX, edgeBadgeWidthPx } from './varying-badges'

/** What a hole's badge reads while it has no value. */
export const HOLE_BADGE_BLANK = '—'

/** Keys in the pass, and the edge of its tick and peek: a hole is no edge. */
export const holeBadgeKey = (loop: number): string => `hole:${loop}`

/** One hole's badge, whatever the camera. */
export interface HoleBadge {
  loop: number
  text: string
  tone: EdgeBadgeTone
  /** The hole's middle, page mm. */
  center: Point2
  /** Its outline, page mm: a loop's, or a seam notch's run. */
  outline: readonly Point2[]
}

export interface HoleBadges {
  /** The first holes field in list order. */
  field: PdfField
  badges: HoleBadge[]
}

/**
 * The badges of `markup`: null for any other markup than an area, an area with no holes, or a family with
 * no holes field. A value of the hole's own reads as saved, an inherited or worked-out one muted, none blank.
 */
export function holeBadgesOf(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  markup: PdfMarkup,
): HoleBadges | null {
  if (markup.kind !== 'measure-area') return null
  const [field] = holeFieldsOf(document, markup)
  if (!field) return null
  const { loops } = markup.geometry
  const notches = loops.flatMap((loop) => seamNotchesOf(loop))
  const loopCount = holeLoopIndexes(loops).length
  const badges = regionHoles(markup.geometry).map((hole): HoleBadge => {
    const resolved = holeFieldValue(document, markup, hole.loop, field.id)
    const blank =
      resolved.value === null || (Array.isArray(resolved.value) && !resolved.value.length)
    return {
      loop: hole.loop,
      text: blank ? HOLE_BADGE_BLANK : fieldValueText(document, field.id, resolved.value),
      tone: blank ? 'blank' : resolved.origin === 'item' ? 'saved' : 'worked-out',
      center: hole.center,
      outline:
        hole.loop >= 0
          ? flattenVertices(loops[hole.loop], true)
          : (notches[-1 - hole.loop - loopCount]?.vertices ?? []),
    }
  })
  return badges.length ? { field, badges } : null
}

/**
 * The pass's inputs. Rank 0 for the hole whose pick is open, 1 for a picked hole, then a value, then blank.
 * The line runs through the middle across the outline's bounds on screen, along its longer side. A
 * hole's size never makes its badge a tick (HF15, unlike EB5): a badge stands in a hole, not along an
 * edge, and small holes are the ones worth reading. A hole too small for it gets a line reaching past
 * its corners, so the badge can stand beside them; only overlap makes it a tick.
 */
export function holeBadgeInputs(input: {
  badges: readonly HoleBadge[]
  open: number | null
  picked: readonly number[]
  toPane(point: Point2): Point2
}): SelectedAreaBadgeInput[] {
  const { badges, open, picked, toPane } = input
  return badges.map((badge) => {
    const home = toPane(badge.center)
    const pane = badge.outline.map(toPane)
    const xs = pane.map((point) => point.x)
    const ys = pane.map((point) => point.y)
    const [left, right] = xs.length ? [Math.min(...xs), Math.max(...xs)] : [home.x, home.x]
    const [top, bottom] = ys.length ? [Math.min(...ys), Math.max(...ys)] : [home.y, home.y]
    const wide = right - left >= bottom - top
    const width = edgeBadgeWidthPx(badge.text)
    const span = wide ? right - left : bottom - top
    const reach = VARYING_POINT_PX + 2
    // Half the line: the hole's own, or far enough for the badge to clear its corners.
    const half = span >= width + 2 * reach ? span / 2 : (span + width) / 2 + reach
    const rank: EdgeBadgeRank =
      badge.loop === open ? 0 : picked.includes(badge.loop) ? 1 : badge.tone === 'blank' ? 4 : 3
    return {
      key: holeBadgeKey(badge.loop),
      edge: holeBadgeKey(badge.loop),
      rank,
      worked: badge.tone === 'worked-out',
      from: wide
        ? { x: (left + right) / 2 - half, y: home.y }
        : { x: home.x, y: (top + bottom) / 2 - half },
      to: wide
        ? { x: (left + right) / 2 + half, y: home.y }
        : { x: home.x, y: (top + bottom) / 2 + half },
      home,
      width,
      height: EDGE_BADGE_HEIGHT_PX,
      tone: badge.tone,
      middle: home,
    }
  })
}

/** The holes' corners on the pane: a click on one picks the hole, so badges stand off them. */
export function holeCornerBoxes(
  badges: readonly HoleBadge[],
  toPane: (point: Point2) => Point2,
): PaneBox[] {
  const reach = VARYING_POINT_PX + 2
  return badges.flatMap((badge) =>
    badge.outline.map(toPane).map(({ x, y }) => ({
      left: x - reach,
      top: y - reach,
      right: x + reach,
      bottom: y + reach,
    })),
  )
}
