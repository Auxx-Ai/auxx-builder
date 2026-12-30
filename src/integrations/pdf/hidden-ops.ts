/**
 * Hiding drawing items of a page on screen: a compact mask of the page's hidden operators and the
 * pdf.js `operationsFilter` built from it.
 *
 * - **Ordinals, never operator indices.** pdf.js draws from a list its `QueueOptimizer` has shortened
 *   (`save`/`transform`/`restore` round a path, `endText`/`beginText`/`setFont` between text blocks,
 *   grouped images); `getOperatorList`, which `readLinework` reads, is not shortened. What both
 *   lists hold in the same order are the `constructPath`, `showText` and `showSpacedText` ops, so an
 *   item is named by its op's ordinal: its place among those ops, counted within the list at hand.
 * - **The mask** (`hiddenMaskOf`) is one bit per ordinal, so a lookup is O(1) on a sheet of 150,000
 *   ops, and plain data, so it is cloned to the drawing workers with its job. It carries `opCount`,
 *   the linework's count, for the guard, and `key`, a short name of its contents for tile keys. An
 *   empty mask is `null`: nothing changes, not the tile keys and not the drawing.
 * - **The filter** (`hiddenOpFilter`) counts ordinals within the list being drawn and decides from
 *   `fnArray` and the ordinal alone: pdf.js turns the args into `Path2D`s as it draws them, so they
 *   say something else on a later drawing. It keeps a path a pending clip waits for (the path pdf.js
 *   consumes the clip with, whatever its paint), so a clip is never lost or handed to the next path.
 *   The list may still be arriving in chunks while it draws: the indices simply go on. An index
 *   lower than the last is a new drawing of the list: the count starts over. The same index again
 *   is not: pdf.js stops at a `dependency` op whose font or image is not loaded and asks about that
 *   op again when it resumes, so that index neither resets the count nor counts twice.
 * - **The guard** (`drawWithHidden`): the drawn list's ordinal count must be the linework's. A list
 *   known whole when drawing starts (a page drawn before) is counted first and, if it differs, drawn
 *   with nothing skipped. A list still arriving (the page's first drawing) is known only at its end:
 *   a difference then draws the page again, unfiltered. Either way the caller is told
 *   (`onHiddenDrawn(false)`) and can say so. We never guess.
 *
 * Only pdf.js's ordinals apply to pdf.js's drawing: `readLinework` gives them only when asked
 * (`ordinals: true`), and a reader over PDFium's list gives none, so no mask can be made from it.
 */
import { LINEWORK_OPS, type PageLinework } from './linework'

const PATH = LINEWORK_OPS.constructPath
const TEXT = LINEWORK_OPS.showText
const SPACED_TEXT = LINEWORK_OPS.showSpacedText
const CLIP = LINEWORK_OPS.clip
const EO_CLIP = LINEWORK_OPS.eoClip

/** The hidden ops of one page (see the module comment). Plain data: it can be posted to a worker. */
export interface PdfHiddenMask {
  /** One bit per ordinal: bit `o % 32` of word `o >> 5` is set when ordinal `o` is hidden. */
  bits: Uint32Array
  /** Ordinals hidden, at least 1. */
  hiddenCount: number
  /** The ordinals of the list the mask was made for (`PageLinework.ordinalCount`). */
  opCount: number
  /** Names the mask's contents, for keys of what is drawn with it. */
  key: string
}

/**
 * The mask hiding `ordinals` of a page of `opCount` ordinals (`PageLinework.ordinalCount`), null
 * when none is hidden. Ordinals outside the page (and the -1 of an item that cannot be hidden) are
 * left out.
 */
export function hiddenMaskOf(ordinals: Iterable<number>, opCount: number): PdfHiddenMask | null {
  const bits = new Uint32Array(Math.ceil(opCount / 32))
  let hiddenCount = 0
  for (const ordinal of ordinals) {
    if (!Number.isInteger(ordinal) || ordinal < 0 || ordinal >= opCount) continue
    const word = ordinal >> 5
    const bit = 1 << (ordinal & 31)
    if (bits[word] & bit) continue
    bits[word] |= bit
    hiddenCount++
  }
  if (hiddenCount === 0) return null
  return { bits, hiddenCount, opCount, key: `${hiddenCount}.${opCount}.${hashOf(bits)}` }
}

/** Two 32-bit hashes of the words, side by side (the count and size are in the key as well). */
function hashOf(words: Uint32Array): string {
  let a = 0x811c9dc5
  let b = 0x9e3779b9
  for (let i = 0; i < words.length; i++) {
    a = Math.imul(a ^ words[i], 0x01000193)
    b = Math.imul(b ^ words[i], 0x5bd1e995)
    b ^= b >>> 15
  }
  return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`
}

/** Whether `mask` hides ordinal `ordinal`, O(1) (what snapping and picking leave out). */
export function isHiddenOrdinal(mask: PdfHiddenMask | null | undefined, ordinal: number): boolean {
  return !!mask && ordinal >= 0 && ((mask.bits[ordinal >> 5] >>> (ordinal & 31)) & 1) === 1
}

/**
 * One byte per segment of `linework`, 1 for a segment of a path `mask` hides (what snapping and
 * picking leave out). Null when no segment is hidden, also when the reading has no ordinals or
 * counts another list than the mask's: nothing is guessed.
 */
export function hiddenSegmentFlags(
  linework: Pick<PageLinework, 'paths' | 'ordinalCount' | 'segmentCount'>,
  mask: PdfHiddenMask | null | undefined,
): Uint8Array | null {
  const paths = linework.paths
  const ordinals = paths?.ordinal
  if (!mask || !paths || !ordinals || linework.ordinalCount !== mask.opCount) return null
  const flags = new Uint8Array(linework.segmentCount)
  let any = false
  for (let p = 0; p < paths.count; p++) {
    if (!isHiddenOrdinal(mask, ordinals[p]) || paths.segmentCount[p] === 0) continue
    flags.fill(1, paths.firstSegment[p], paths.firstSegment[p] + paths.segmentCount[p])
    any = true
  }
  return any ? flags : null
}

/**
 * The ordinals that hide the painted paths `paths` and the text items `texts` of `linework` (read
 * with `ordinals: true`; indices into its `paths` and `texts`): paths that also clip are left out,
 * and a text item takes its whole chain, or nothing when one of the chain cannot be hidden
 * (`./linework-text.ts`). Everything a mask is made of should come through here.
 */
export function hideableOrdinals(
  linework: Pick<PageLinework, 'paths' | 'texts'>,
  items: { paths?: Iterable<number>; texts?: Iterable<number> },
): number[] {
  const out = new Set<number>()
  const pathOrdinal = linework.paths?.ordinal
  if (pathOrdinal)
    for (const path of items.paths ?? []) {
      const ordinal = pathOrdinal[path]
      if (ordinal >= 0) out.add(ordinal)
    }
  const texts = linework.texts
  if (texts) {
    const chains = new Set<number>()
    for (const item of items.texts ?? [])
      if (item >= 0 && item < texts.count) chains.add(texts.chain[item])
    for (const chain of chains) {
      const whole: number[] = []
      for (let item = chain; item < texts.count && texts.chain[item] === chain; item++)
        whole.push(texts.ordinal[item])
      if (whole.every((ordinal) => ordinal >= 0)) for (const ordinal of whole) out.add(ordinal)
    }
  }
  return [...out]
}

/** What the filter reads of the list being drawn; a pdf.js operator list fits. */
export interface HiddenOpList {
  fnArray: ArrayLike<number>
  /** The list is whole (pdf.js sets it once the last chunk has arrived). */
  lastChunk?: boolean
}

/** How a filtered drawing ended: see `HiddenOpFilter.outcome`. */
export type HiddenDrawOutcome = 'hidden' | 'ignored' | 'redraw'

export interface HiddenOpFilter {
  /** pdf.js's `operationsFilter`: false for an op to skip. */
  keep(index: number, list: HiddenOpList): boolean
  /**
   * After a drawing: `hidden` when the list matched the mask, else the drawing holds no mask's
   * worth: `ignored` when nothing was skipped (it shows the whole page), `redraw` when ops were
   * skipped before the difference showed.
   */
  outcome(): HiddenDrawOutcome
}

/** The ordinals of a list. */
export function countOrdinalOps(fnArray: ArrayLike<number>): number {
  let count = 0
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i]
    if (fn === PATH || fn === TEXT || fn === SPACED_TEXT) count++
  }
  return count
}

/** The filter of one drawing with `mask` (see the module comment); O(1) per op. */
export function hiddenOpFilter(mask: PdfHiddenMask): HiddenOpFilter {
  const { bits, opCount } = mask
  let last = -1
  let answer = true
  let ordinal = -1
  let skipped = 0
  /** A `clip` op waits for the next path. */
  let clipWaits = false
  /** The list differs from the mask: nothing more is skipped. */
  let off = false
  return {
    keep(index, list) {
      if (index === last) return answer
      if (index < last) {
        ordinal = -1
        skipped = 0
        clipWaits = false
        off = false
      }
      last = index
      if (index === 0 && list.lastChunk && countOrdinalOps(list.fnArray) !== opCount) off = true
      answer = true
      const fn = list.fnArray[index]
      if (fn === CLIP || fn === EO_CLIP) clipWaits = true
      else if (fn === PATH || fn === TEXT || fn === SPACED_TEXT) {
        ordinal++
        const clips = fn === PATH && clipWaits
        if (fn === PATH) clipWaits = false
        if (ordinal >= opCount) off = true
        else if (!off && !clips && ((bits[ordinal >> 5] >>> (ordinal & 31)) & 1) === 1) {
          answer = false
          skipped++
        }
      }
      return answer
    },
    outcome() {
      if (ordinal + 1 === opCount) return 'hidden'
      return skipped > 0 ? 'redraw' : 'ignored'
    },
  }
}

/**
 * One drawing of a page with the request's `hidden` mask, guarded (see the module comment). `draw`
 * draws the page, with the filter when given one; `clear` empties the canvas before a second
 * drawing. Without a mask this is `draw()` and nothing else. Rejects if the signal aborted before
 * a second drawing.
 */
export async function drawWithHidden(
  request: {
    hidden?: PdfHiddenMask | null
    onHiddenDrawn?: (applied: boolean) => void
    signal?: AbortSignal
  },
  draw: (operationsFilter?: HiddenOpFilter['keep']) => Promise<void>,
  clear: () => void,
): Promise<void> {
  const { hidden } = request
  if (!hidden) return draw()
  const filter = hiddenOpFilter(hidden)
  await draw(filter.keep)
  const outcome = filter.outcome()
  if (outcome === 'redraw') {
    request.signal?.throwIfAborted()
    clear()
    await draw()
  }
  request.onHiddenDrawn?.(outcome === 'hidden')
}
