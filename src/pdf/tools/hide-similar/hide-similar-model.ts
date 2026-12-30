/**
 * What Hide similar's card and highlight show: a gesture answered by the matcher, the matches taken
 * out by hand, the group `HH` and `HI` act on, and the lines the overlay draws. Pure; indices are
 * into the page's `LineworkPaths` and `LineworkTexts`.
 */
import { isHiddenOrdinal, type PdfHiddenMask } from '../../../integrations/pdf/hidden-ops'
import type { PageLinework } from '../../../integrations/pdf/linework'
import {
  type SimilarHit,
  type SimilarIndex,
  type SimilarPick,
  type SimilarRefine,
  similarInWindow,
  similarToPick,
  similarWithout,
} from '../../drawing/similar'
import type { SimilarGroup } from '../../drawing/similar-types'
import type { HideSimilarGesture } from './hide-similar-tool'

/** A match taken out of the group by hand: a whole object. */
export type HideSimilarLeft = Pick<SimilarHit, 'paths' | 'texts'>

/** What no longer shows, as the matcher reads it. */
export interface HideSimilarShown {
  hidden: PdfHiddenMask | null
  layerOn?: (layerId: string) => boolean | undefined
}

export interface HideSimilarAnswer {
  /** Largest first; one or none for a click. */
  groups: readonly SimilarGroup[]
  chips: SimilarPick['chips']
}

export const hideSimilarIsClick = (gesture: HideSimilarGesture) => !!gesture.point

/** What a gesture finds with the chips, the matches left out taken out of every group. */
export function hideSimilarAnswer(
  input: {
    index: SimilarIndex
    gesture: HideSimilarGesture
    refine: SimilarRefine
    left: readonly HideSimilarLeft[]
  } & HideSimilarShown,
): HideSimilarAnswer {
  const { index, gesture, refine, left, hidden, layerOn } = input
  const shown = { index, hidden, ...(layerOn ? { layerOn } : {}) }
  const found = gesture.point
    ? pickAnswer(
        similarToPick({
          ...shown,
          point: gesture.point,
          reachMm: gesture.reachMm,
          refine,
          box: gesture.boxMm,
          crossing: gesture.crossing,
        }),
      )
    : similarInWindow({ ...shown, box: gesture.boxMm, crossing: gesture.crossing, refine })
  return {
    chips: found.chips,
    groups: found.groups.flatMap((group) => similarWithout({ ...shown, group, left }) ?? []),
  }
}

const pickAnswer = ({ group, chips }: SimilarPick) => ({ chips, groups: group ? [group] : [] })

/** Whether nothing of a click's item shows any more: it was hidden, so the gesture is over. */
export function hitHidden(
  linework: PageLinework,
  hit: HideSimilarLeft,
  hidden: PdfHiddenMask | null,
): boolean {
  if (!hidden) return false
  const paths = linework.paths?.ordinal
  const texts = linework.texts?.ordinal
  return (
    hit.paths.every((p) => isHiddenOrdinal(hidden, paths?.[p] ?? -1)) &&
    hit.texts.every((t) => isHiddenOrdinal(hidden, texts?.[t] ?? -1))
  )
}

/** Whether the object of `hit` is in `group`. */
export const hitInGroup = (hit: HideSimilarLeft, group: SimilarGroup) => {
  const paths = new Set(group.paths)
  const texts = new Set(group.texts)
  return hit.paths.some((p) => paths.has(p)) || hit.texts.some((t) => texts.has(t))
}

/** The same object as `other`: one object's first item names it. */
export const sameHit = (a: HideSimilarLeft, b: HideSimilarLeft) =>
  a.paths[0] === b.paths[0] && a.texts[0] === b.texts[0]

/** "64 dashed lines, 17 tags and 3 more". */
function togetherLabel(groups: readonly SimilarGroup[]) {
  const named = groups.slice(0, 2).map((group) => group.label)
  const more = groups.length - named.length
  return more ? `${named.join(', ')} and ${more} more` : named.join(' and ')
}

/**
 * The groups of a window as one, for `HH` and `HI` on the whole list (as built, awaiting the owner's
 * confirmation). A page's objects are in one group each, so nothing counts twice.
 */
export function groupsTogether(groups: readonly SimilarGroup[]): SimilarGroup | null {
  if (groups.length < 2) return groups[0] ?? null
  return {
    id: `together:${groups.map((group) => group.id).join('+')}`,
    label: togetherLabel(groups),
    kind: 'unknown',
    count: groups.reduce((sum, group) => sum + group.count, 0),
    paths: groups.flatMap((group) => group.paths),
    texts: groups.flatMap((group) => group.texts),
  }
}

/** A group in a card: what it really takes, which can be more than its count says. */
export function groupTakes(group: Pick<SimilarGroup, 'paths' | 'texts'>) {
  const parts: string[] = []
  const say = (count: number, one: string, many: string) => {
    if (count) parts.push(`${count.toLocaleString('en-US')} ${count === 1 ? one : many}`)
  }
  say(group.paths.length, 'path', 'paths')
  say(group.texts.length, 'text', 'texts')
  return parts.join(', ')
}

/** Items of a page for the highlight: `[ax, ay, bx, by]` per line, `[minX, minY, maxX, maxY]` per box. */
export interface SimilarHighlightItems {
  pageId: string
  lines: Float64Array
  boxes: Float64Array
}

/** The lines and text boxes of `paths` and `texts`, page mm. */
export function similarHighlightItems(
  pageId: string,
  linework: PageLinework,
  paths: readonly number[],
  texts: readonly number[],
): SimilarHighlightItems {
  const c = linework.coords
  const linePaths = linework.paths
  const items = linework.texts
  let segments = 0
  if (linePaths) for (const p of paths) segments += linePaths.segmentCount[p]
  const lines = new Float64Array(4 * segments)
  let at = 0
  if (linePaths)
    for (const p of paths) {
      const first = linePaths.firstSegment[p]
      const count = linePaths.segmentCount[p]
      lines.set(c.subarray(4 * first, 4 * (first + count)), at)
      at += 4 * count
    }
  const boxes = new Float64Array(items ? 4 * texts.length : 0)
  if (items)
    texts.forEach((t, i) => {
      boxes.set(items.boxes.subarray(4 * t, 4 * t + 4), 4 * i)
    })
  return { pageId, lines, boxes }
}
