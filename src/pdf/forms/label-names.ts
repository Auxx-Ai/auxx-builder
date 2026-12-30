/**
 * Label text for field names (used by Detect and Table fill, `FA-i`): the page's text beside a box,
 * turned into a field name and a tooltip. Pure: the page's text comes in as pieces (horizontal runs
 * in page mm), so placing (`FA-d`), Detect and the agent tools share it.
 *
 * - **Where:** on the same line to the left of the box, else directly above it within
 *   `FORM_AUTHORING.labelAboveHeights` box heights (FA24). Detect also asks for a label to the right
 *   (checkboxes and radio buttons: `☐ Yes`) and below (a caption under a signature line).
 *   Neighbouring pieces on the label's line are joined into one phrase.
 * - **Name:** leading list numbering (`1.`, `a)`, `(iv)`, `#3`) and trailing colons, underscores,
 *   dots and asterisks removed, accents dropped, lowercase words joined with underscores
 *   (`Applicant name:` → `applicant_name`), at most `MAX_NAME_WORDS` words. Made unique in the
 *   document with `uniqueFormFieldName` (`_2`, `_3`).
 * - **Tooltip (`/TU`):** the label as written, with whitespace collapsed and a trailing colon or
 *   underscores removed.
 */
import { FORM_AUTHORING } from '../../config/form-authoring-policy'
import { type PdfFormBox, numberedFormFieldName, uniqueFormFieldName } from '../model/owned-form'

/** A piece of a page's text on one horizontal line, page mm (Y up). */
export interface FormTextPiece {
  text: string
  box: PdfFormBox
}

export type FormLabelSide = 'left' | 'above' | 'right' | 'below'

/** A label found beside a box. */
export interface FormLabel {
  /** The joined text as on the page. */
  text: string
  side: FormLabelSide
  box: PdfFormBox
}

export interface FindFieldLabelOptions {
  /** The sides asked, in order; default left then above (FA24). */
  sides?: readonly FormLabelSide[]
  /** The farthest gap to a label on the left or right, mm. */
  sideMaxGapMm?: number
  /** How far above, in box heights (default `FORM_AUTHORING.labelAboveHeights`). */
  aboveHeights?: number
  /** How far below, mm (default `FORM_AUTHORING.detect.captionBelowMaxMm`). */
  belowMaxMm?: number
}

/** The most words a name keeps. */
export const MAX_NAME_WORDS = 6
/** The longest name made from a label, characters. */
export const MAX_NAME_LENGTH = 48

const LEADING_NUMBERING = /^\s*(?:\(?(?:\d{1,3}|[a-z]|[ivx]{1,4})[.)]|#\s*\d+[.:)]?)\s+/i
const TRAILING_MARKS = /[\s_:.*#…-]+$/

/** The label as a tooltip (`/TU`): as written, trailing colon and underscores removed. */
export function labelTooltip(text: string): string | null {
  const cleaned = text
    .replace(/\s+/g, ' ')
    .replace(/[\s_]+$/, '')
    .replace(/\s*:\s*$/, '')
    .trim()
  return cleaned ? cleaned : null
}

/** The field name a label gives (`Applicant name:` → `applicant_name`), or null for none. */
export function labelFieldName(text: string): string | null {
  let s = text.normalize('NFKD').replace(/\p{M}/gu, '')
  s = s.replace(LEADING_NUMBERING, '').replace(TRAILING_MARKS, '')
  const words = s.toLowerCase().match(/[\p{L}\p{N}]+/gu)
  if (!words) return null
  let name = words.slice(0, MAX_NAME_WORDS).join('_')
  if (name.length > MAX_NAME_LENGTH) name = name.slice(0, MAX_NAME_LENGTH).replace(/_+$/, '')
  return name || null
}

/**
 * A unique field name from a label (FA24), else the next numbered default of `stem` (`Text1`,
 * FA7); `taken` are the names in use (the document's and those already proposed).
 */
export function fieldNameFromLabel(
  label: string | null | undefined,
  taken: Iterable<string>,
  stem: string,
): string {
  const base = label ? labelFieldName(label) : null
  return base ? uniqueFormFieldName(base, taken) : numberedFormFieldName(stem, taken)
}

// ---------------------------------------------------------------------------------------------
// Finding the label of a box

const height = (box: PdfFormBox) => box.maxY - box.minY
const overlap = (a0: number, a1: number, b0: number, b1: number) =>
  Math.max(0, Math.min(a1, b1) - Math.max(a0, b0))

/** Whether `piece` sits on the line of `box` (half its height overlaps the box's height). */
const onLineOf = (piece: PdfFormBox, box: PdfFormBox) =>
  overlap(piece.minY, piece.maxY, box.minY, box.maxY) >=
  0.5 * Math.min(height(piece), Math.max(height(box), 1e-6))

const SLACK_MM = 0.5
const joinGap = (piece: PdfFormBox) => Math.max(2, 0.6 * height(piece))

const union = (a: PdfFormBox, b: PdfFormBox): PdfFormBox => ({
  minX: Math.min(a.minX, b.minX),
  minY: Math.min(a.minY, b.minY),
  maxX: Math.max(a.maxX, b.maxX),
  maxY: Math.max(a.maxY, b.maxY),
})

/**
 * The phrase around `start`: pieces on its line that follow each other with small gaps, joined in
 * reading order; `direction` says which way to grow (`both`, `left` or `right` only).
 */
function phrase(
  start: FormTextPiece,
  pieces: readonly FormTextPiece[],
  direction: 'left' | 'right' | 'both',
): { text: string; box: PdfFormBox } {
  const line = pieces
    .filter((piece) => piece === start || onLineOf(piece.box, start.box))
    .sort((a, b) => a.box.minX - b.box.minX)
  let first = line.indexOf(start)
  let last = first
  if (direction !== 'right')
    while (
      first > 0 &&
      line[first].box.minX - line[first - 1].box.maxX <= joinGap(line[first].box) &&
      line[first - 1].box.maxX <= line[first].box.minX + SLACK_MM
    )
      first--
  if (direction !== 'left')
    while (
      last < line.length - 1 &&
      line[last + 1].box.minX - line[last].box.maxX <= joinGap(line[last].box) &&
      line[last + 1].box.minX >= line[last].box.maxX - SLACK_MM
    )
      last++
  let box = line[first].box
  const texts: string[] = []
  for (let i = first; i <= last; i++) {
    texts.push(line[i].text.trim())
    box = union(box, line[i].box)
  }
  return { text: texts.filter(Boolean).join(' '), box }
}

/**
 * The label of `box` among the page's text `pieces` (FA24), looked for on `options.sides` in
 * order; null when none is found. Pieces inside the box are never its label.
 */
export function findFieldLabel(
  box: PdfFormBox,
  pieces: readonly FormTextPiece[],
  options: FindFieldLabelOptions = {},
): FormLabel | null {
  const sides = options.sides ?? (['left', 'above'] as const)
  const sideGap = options.sideMaxGapMm ?? FORM_AUTHORING.detect.labelSideMaxGapMm
  const aboveMax = (options.aboveHeights ?? FORM_AUTHORING.labelAboveHeights) * height(box)
  const belowMax = options.belowMaxMm ?? FORM_AUTHORING.detect.captionBelowMaxMm
  const xOverlaps = (piece: PdfFormBox) => piece.maxX > box.minX && piece.minX < box.maxX
  const usable = pieces.filter((piece) => piece.text.trim())
  for (const side of sides) {
    let best: FormTextPiece | null = null
    let bestKey = Number.POSITIVE_INFINITY
    for (const piece of usable) {
      const p = piece.box
      let key: number | null = null
      if (side === 'left') {
        const gap = box.minX - p.maxX
        if (onLineOf(p, box) && p.maxX <= box.minX + SLACK_MM && gap <= sideGap) key = gap
      } else if (side === 'right') {
        const gap = p.minX - box.maxX
        if (onLineOf(p, box) && p.minX >= box.maxX - SLACK_MM && gap <= sideGap) key = gap
      } else if (side === 'above') {
        const gap = p.minY - box.maxY
        if (p.minY >= box.maxY - SLACK_MM && gap <= aboveMax && xOverlaps(p))
          key = gap * 1000 + (p.minX - box.minX)
      } else {
        const gap = box.minY - p.maxY
        if (p.maxY <= box.minY + SLACK_MM && gap <= belowMax && xOverlaps(p))
          key = gap * 1000 + (p.minX - box.minX)
      }
      if (key !== null && key < bestKey) {
        best = piece
        bestKey = key
      }
    }
    if (!best) continue
    const direction = side === 'left' ? 'left' : side === 'right' ? 'right' : 'both'
    const found = phrase(best, usable, direction)
    if (found.text) return { text: found.text, side, box: found.box }
  }
  return null
}
