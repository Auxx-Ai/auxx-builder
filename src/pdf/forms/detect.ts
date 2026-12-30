/**
 * Detect and Table fill (`FA-i`): form fields proposed on a flat page from its text runs and
 * linework. Pure: a page comes in as text runs and straight segments (and small circles) in page
 * mm, so the Edit form session, the agent tools (`detect_form_fields`, FA39) and tests share it.
 * Nothing here writes the document; accepting proposals is `acceptFormProposalsMutation`
 * (`commands/form-detect.ts`).
 *
 * Detect (FA30) proposes:
 * - **Text fields** on underscore runs: `___` in the page's text (at least
 *   `detect.underlineMinUnderscores` and `detect.underlineMinLengthMm` long) and free-standing
 *   horizontal lines of the linework (no vertical line touching them, no text sitting on them, and
 *   a label beside or a caption below them, so section rules are not taken); and on empty
 *   rectangles of form height (`detect.textHeightMinMm` to `textHeightMaxMm`) with a label beside
 *   them (FA24: left, else above; text above that sits in a box of its own is a table header,
 *   whose rows are left to Table fill). A label ending in a colon counts for a linework underline
 *   from farther left (`detect.colonLabelMaxGapMm`) when no text or upright line is between them;
 *   so found (or close above), a taller empty box standing alone (`Notes:`) is a multiline text field.
 * - **Checkboxes** on empty squares (`detect.checkboxSideMinMm` to `checkboxSideMaxMm`; to
 *   `checkboxLabeledSideMaxMm` standing alone with a label just right of them) and on `☐`/`□`
 *   glyphs of the text; their label is the text just right of them (`☐ Yes`), else FA24.
 * - **Radio buttons** on small empty circles; circles in one row or column close together are one
 *   group (one field), named from the label left of or above the group, each button's value from
 *   the text right of it (else `Choice1`, `Choice2` …).
 * - **Never** dropdowns (FA30). Boxes that already hold a field (`fieldBoxes`, owned or the
 *   file's) are skipped, as is a proposal over an earlier one (glyphs, squares and circles first,
 *   then rectangles, text underscores and linework underlines).
 *
 * Boxes are the minimal axis-aligned cells of the page's horizontal and vertical lines (collinear
 * pieces joined, corners within `detect.cornerToleranceMm`), so a ruled table gives one box per
 * cell. Table fill (FA31) takes the cells connected to the clicked one: the first row of two or more
 * cells with text is the header, every empty cell below gives a field `{header}_{row}`.
 *
 * Names follow FA24 (`label-names.ts`) and are made unique against `taken` and each other, in
 * reading order (top to bottom, left to right within a row: FA33's order for new fields).
 */
import { FORM_AUTHORING } from '../../config/form-authoring-policy'
import type { PdfTextRun } from '../../integrations/pdf'
import { LINEWORK_CURVE, LINEWORK_HATCH, type PageLinework } from '../../integrations/pdf/linework'
import { FORM_FIELD_NAME_STEMS, type PdfFormBox, uniqueFormFieldName } from '../model/owned-form'
import {
  fieldNameFromLabel,
  findFieldLabel,
  type FormLabelSide,
  type FormTextPiece,
  labelFieldName,
  labelTooltip,
} from './label-names'

// ---------------------------------------------------------------------------------------------
// Shapes

export interface FormDetectPoint {
  x: number
  y: number
}

/** A straight segment of the page's linework, page mm. */
export interface FormDetectSegment {
  a: FormDetectPoint
  b: FormDetectPoint
}

/** A full circle of the page's linework, page mm. */
export interface FormDetectCircle {
  center: FormDetectPoint
  radiusMm: number
}

/** What detection reads of one page (page mm, origin lower left of the unrotated page, Y up). */
export interface FormDetectPage {
  pageId: string
  runs: readonly PdfTextRun[]
  /** Straight segments (curves and hatch left out: `formDetectGeometry`). */
  segments: readonly FormDetectSegment[]
  circles?: readonly FormDetectCircle[]
  /** The boxes of the page's existing widgets: never proposed again. */
  fieldBoxes?: readonly PdfFormBox[]
}

/** The kinds Detect and Table fill propose (never dropdowns, FA30). */
export type FormProposalKind = 'text' | 'checkbox' | 'radio'

export type FormProposalSource =
  | 'underscore-text'
  | 'underscore-line'
  | 'rectangle'
  | 'square'
  | 'glyph'
  | 'circle'
  | 'table-cell'

/** A Table fill cell (FA31): its column and row, and the cell the kind's box is made from. */
export interface FormProposalTableCell {
  /** From 0, left to right. */
  column: number
  /** From 1, the first row under the header. */
  row: number
  cell: PdfFormBox
  /** The column's header as written. */
  header: string
}

/** One proposed field (one widget; radio buttons of one `group` become one field). */
export interface FormFieldProposal {
  /** Unique among one detection's proposals. */
  id: string
  pageId: string
  kind: FormProposalKind
  /** The widget's box, page mm. */
  box: PdfFormBox
  /** The proposed name (unique against the taken names and the other proposals). */
  name: string
  /** The label the name came from, as written (the tooltip, `/TU`); absent: a default name. */
  tooltip?: string
  /** Radio buttons: the group key; buttons with one key are one field. */
  group?: string
  /** Radio buttons: the button's value (the label right of it, else `ChoiceN`). */
  onValue?: string
  /** Text fields: takes several lines (a notes box). */
  multiline?: true
  source: FormProposalSource
  table?: FormProposalTableCell
}

// ---------------------------------------------------------------------------------------------
// Boxes

const D = () => FORM_AUTHORING.detect

const width = (box: PdfFormBox) => box.maxX - box.minX
const height = (box: PdfFormBox) => box.maxY - box.minY
const area = (box: PdfFormBox) => Math.max(0, width(box)) * Math.max(0, height(box))
const centre = (box: PdfFormBox): FormDetectPoint => ({
  x: (box.minX + box.maxX) / 2,
  y: (box.minY + box.maxY) / 2,
})
const inside = (point: FormDetectPoint, box: PdfFormBox, inset = 0) =>
  point.x > box.minX + inset &&
  point.x < box.maxX - inset &&
  point.y > box.minY + inset &&
  point.y < box.maxY - inset
const intersection = (a: PdfFormBox, b: PdfFormBox) =>
  Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX)) *
  Math.max(0, Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY))

/** Whether `a` and `b` overlap by `detect.overlapShare` of the smaller one. */
export function formBoxesOverlap(a: PdfFormBox, b: PdfFormBox): boolean {
  const smaller = Math.min(area(a), area(b))
  if (smaller <= 0) return false
  return intersection(a, b) >= D().overlapShare * smaller
}

const inset = (box: PdfFormBox, by: number): PdfFormBox => {
  const x = Math.min(by, width(box) / 4)
  const y = Math.min(by, height(box) / 4)
  return { minX: box.minX + x, minY: box.minY + y, maxX: box.maxX - x, maxY: box.maxY - y }
}

const squareAround = (point: FormDetectPoint, side: number): PdfFormBox => ({
  minX: point.x - side / 2,
  minY: point.y - side / 2,
  maxX: point.x + side / 2,
  maxY: point.y + side / 2,
})

// ---------------------------------------------------------------------------------------------
// Text pieces

/** A piece of a run: text, an underscore run or a checkbox glyph. */
export interface FormDetectTextPiece extends FormTextPiece {
  kind: 'text' | 'underscores' | 'glyph'
  /** The run's font height, mm. */
  fontMm: number
  /** The baseline, page mm (horizontal pieces). */
  baseline: number
  horizontal: boolean
}

const CHECK_GLYPHS = '☐□❏❑'
const PIECE_PATTERN = new RegExp(`(_{2,}|[${CHECK_GLYPHS}])`, 'u')

/**
 * The runs split into text, underscore runs and checkbox glyphs, each with its part of the run's
 * box (by character share, as pdf.js gives no glyph positions). Runs not along the page's X axis
 * stay whole, as text.
 */
export function formTextPieces(runs: readonly PdfTextRun[]): FormDetectTextPiece[] {
  const pieces: FormDetectTextPiece[] = []
  for (const run of runs) {
    const dx = run.endMm.x - run.startMm.x
    const dy = run.endMm.y - run.startMm.y
    const fontMm = Math.hypot(run.upMm.x, run.upMm.y)
    const horizontal = dx > 0 && Math.abs(dy) <= 0.05 * dx + 0.05 && run.upMm.y > 0
    if (!horizontal) {
      if (run.text.trim())
        pieces.push({
          text: run.text,
          box: run.boxMm,
          kind: 'text',
          fontMm,
          baseline: run.startMm.y,
          horizontal: false,
        })
      continue
    }
    const chars = [...run.text]
    const length = chars.length
    const add = (from: number, to: number, kind: FormDetectTextPiece['kind']) => {
      let a = from
      let b = to
      if (kind === 'text') {
        while (a < b && !chars[a].trim()) a++
        while (b > a && !chars[b - 1].trim()) b--
      }
      if (a >= b) return
      pieces.push({
        text: chars.slice(a, b).join(''),
        box: {
          minX: run.startMm.x + (dx * a) / length,
          maxX: run.startMm.x + (dx * b) / length,
          minY: run.boxMm.minY,
          maxY: run.boxMm.maxY,
        },
        kind,
        fontMm,
        baseline: run.startMm.y,
        horizontal: true,
      })
    }
    let at = 0
    for (const part of run.text.split(PIECE_PATTERN)) {
      const size = [...part].length
      if (!size) continue
      const kind =
        part.startsWith('_') && /^_+$/.test(part)
          ? 'underscores'
          : CHECK_GLYPHS.includes(part) && size === 1
            ? 'glyph'
            : 'text'
      add(at, at + size, kind)
      at += size
    }
  }
  return pieces
}

// ---------------------------------------------------------------------------------------------
// Lines and cells

interface HLine {
  y: number
  x0: number
  x1: number
}
interface VLine {
  x: number
  y0: number
  y1: number
}

/** Collinear intervals at about one coordinate joined across small gaps. */
function mergeAxis(
  items: { at: number; from: number; to: number }[],
): { at: number; from: number; to: number }[] {
  const { axisToleranceMm: tol, joinGapMm: gap } = D()
  items.sort((a, b) => a.at - b.at)
  const out: { at: number; from: number; to: number }[] = []
  let i = 0
  while (i < items.length) {
    let j = i + 1
    while (j < items.length && items[j].at - items[j - 1].at <= tol) j++
    const group = items.slice(i, j).sort((a, b) => a.from - b.from)
    const at = group.reduce((sum, item) => sum + item.at, 0) / group.length
    let current = { at, from: group[0].from, to: group[0].to }
    for (const item of group.slice(1)) {
      if (item.from <= current.to + gap) current.to = Math.max(current.to, item.to)
      else {
        out.push(current)
        current = { at, from: item.from, to: item.to }
      }
    }
    out.push(current)
    i = j
  }
  return out
}

/** The page's horizontal and vertical lines (pieces joined). */
function axisLines(segments: readonly FormDetectSegment[]): { h: HLine[]; v: VLine[] } {
  const tol = D().axisToleranceMm
  const h: { at: number; from: number; to: number }[] = []
  const v: { at: number; from: number; to: number }[] = []
  for (const { a, b } of segments) {
    const dx = Math.abs(b.x - a.x)
    const dy = Math.abs(b.y - a.y)
    if (dx < 1e-6 && dy < 1e-6) continue
    if (dy <= tol && dx > dy)
      h.push({ at: (a.y + b.y) / 2, from: Math.min(a.x, b.x), to: Math.max(a.x, b.x) })
    else if (dx <= tol && dy > dx)
      v.push({ at: (a.x + b.x) / 2, from: Math.min(a.y, b.y), to: Math.max(a.y, b.y) })
  }
  return {
    h: mergeAxis(h).map(({ at, from, to }) => ({ y: at, x0: from, x1: to })),
    v: mergeAxis(v).map(({ at, from, to }) => ({ x: at, y0: from, y1: to })),
  }
}

const crosses = (v: VLine, h: HLine, c: number) =>
  v.x >= h.x0 - c && v.x <= h.x1 + c && h.y >= v.y0 - c && h.y <= v.y1 + c

/** The smallest side a box may have, mm (smaller ones are strokes drawn as rectangles). */
const MIN_SIDE_MM = 1
/** Candidates tried per corner, each way. */
const CORNER_CANDIDATES = 24

/**
 * The minimal axis-aligned boxes the lines enclose: from each top-left corner, the nearest right
 * side that leaves the top line downwards and the nearest bottom line that reaches both sides.
 */
function findBoxes(h: readonly HLine[], v: readonly VLine[]): PdfFormBox[] {
  const { cornerToleranceMm: c, maxLinesPerAxis } = D()
  if (h.length > maxLinesPerAxis || v.length > maxLinesPerAxis) return []
  const vOfH = h.map((line) =>
    v.filter((other) => crosses(other, line, c)).sort((a, b) => a.x - b.x),
  )
  const hOfV = new Map<VLine, HLine[]>()
  vOfH.forEach((list, i) => {
    for (const vertical of list) {
      const into = hOfV.get(vertical)
      if (into) into.push(h[i])
      else hOfV.set(vertical, [h[i]])
    }
  })
  for (const list of hOfV.values()) list.sort((a, b) => b.y - a.y)
  const seen = new Set<string>()
  const boxes: PdfFormBox[] = []
  h.forEach((top, i) => {
    const down = vOfH[i].filter((line) => line.y0 < top.y - MIN_SIDE_MM)
    down.forEach((left, k) => {
      const bottoms = (hOfV.get(left) ?? []).filter((line) => line.y < top.y - MIN_SIDE_MM)
      let found: PdfFormBox | null = null
      for (const right of down.slice(k + 1, k + 1 + CORNER_CANDIDATES)) {
        if (right.x - left.x < MIN_SIDE_MM) continue
        for (const bottom of bottoms.slice(0, CORNER_CANDIDATES)) {
          if (bottom.y < right.y0 - c) break
          if (crosses(right, bottom, c)) {
            found = { minX: left.x, minY: bottom.y, maxX: right.x, maxY: top.y }
            break
          }
        }
        if (found) break
      }
      if (!found) return
      const key = [found.minX, found.minY, found.maxX, found.maxY].map((n) => n.toFixed(1)).join()
      if (seen.has(key)) return
      seen.add(key)
      boxes.push(found)
    })
  })
  return boxes
}

// ---------------------------------------------------------------------------------------------
// The linework of a page as detection input

/** What detection reads of a page's linework index (`LineworkIndex` fits). */
export interface FormDetectLinework {
  linework: PageLinework
  /** 1 per segment shown. */
  visible: Uint8Array
  /** Indices into `linework.arcs` of the arcs shown. */
  visibleArcs: readonly number[]
}

/**
 * The straight segments (shown, not curve pieces or hatch) and full circles (the reader's arcs of
 * one centre and radius whose sweeps make a turn) of a page's linework.
 */
export function formDetectGeometry(index: FormDetectLinework | null): {
  segments: FormDetectSegment[]
  circles: FormDetectCircle[]
} {
  if (!index || index.linework.tooDense) return { segments: [], circles: [] }
  const { linework, visible } = index
  const segments: FormDetectSegment[] = []
  const c = linework.coords
  for (let i = 0; i < linework.segmentCount; i++) {
    if (!visible[i]) continue
    if (linework.segmentFlags[i] & (LINEWORK_CURVE | LINEWORK_HATCH)) continue
    if (linework.segmentArcs[i] !== -1) continue
    segments.push({ a: { x: c[4 * i], y: c[4 * i + 1] }, b: { x: c[4 * i + 2], y: c[4 * i + 3] } })
  }
  const turns = new Map<string, { circle: FormDetectCircle; sweep: number }>()
  for (const arcIndex of index.visibleArcs) {
    const arc = linework.arcs[arcIndex]
    if (!arc) continue
    const key = [arc.center.x, arc.center.y, arc.radiusMm].map((n) => (n * 20).toFixed(0)).join()
    const kept = turns.get(key)
    if (kept) kept.sweep += Math.abs(arc.sweep)
    else
      turns.set(key, {
        circle: { center: { ...arc.center }, radiusMm: arc.radiusMm },
        sweep: Math.abs(arc.sweep),
      })
  }
  const circles = [...turns.values()]
    .filter((entry) => entry.sweep >= 2 * Math.PI * 0.98)
    .map((entry) => entry.circle)
  return { segments, circles }
}

// ---------------------------------------------------------------------------------------------
// Reading order and names

/**
 * `items` in reading order: rows top to bottom (a box joins a row when half the smaller height
 * overlaps the row's first box, FA33's tolerance), left to right within a row.
 */
export function inFormReadingOrder<T>(items: readonly T[], boxOf: (item: T) => PdfFormBox): T[] {
  const sorted = [...items].sort((a, b) => boxOf(b).maxY - boxOf(a).maxY)
  const rows: T[][] = []
  for (const item of sorted) {
    const box = boxOf(item)
    const row = rows.at(-1)
    const first = row ? boxOf(row[0]) : null
    const share = FORM_AUTHORING.sortRowTolerance
    if (
      row &&
      first &&
      Math.min(first.maxY, box.maxY) - Math.max(first.minY, box.minY) >=
        share * Math.min(height(first), height(box))
    )
      row.push(item)
    else rows.push([item])
  }
  return rows.flatMap((row) => row.sort((a, b) => boxOf(a).minX - boxOf(b).minX))
}

/** A proposal before naming: its label (or none) instead of a name. */
type Unnamed = Omit<FormFieldProposal, 'id' | 'name'> & { label: string | null }

/**
 * Names the proposals (FA24) in their order against `taken`: from the label, else `Text1`,
 * `Check1`, `Group1` …; radio buttons of one group share one name. Ids are `{pageId}:{n}`.
 */
export function nameFormProposals(
  proposals: readonly (Omit<FormFieldProposal, 'id' | 'name'> & {
    label?: string | null
    name?: string
  })[],
  taken: Iterable<string>,
): FormFieldProposal[] {
  const names = [...taken]
  const groups = new Map<string, string>()
  const counts = new Map<string, number>()
  return proposals.map((proposal) => {
    const { label, ...rest } = proposal
    let name = proposal.group ? groups.get(proposal.group) : undefined
    if (!name) {
      name = proposal.name
        ? uniqueFormFieldName(proposal.name, names)
        : fieldNameFromLabel(label, names, FORM_FIELD_NAME_STEMS[proposal.kind])
      names.push(name)
      if (proposal.group) groups.set(proposal.group, name)
    }
    const n = (counts.get(proposal.pageId) ?? 0) + 1
    counts.set(proposal.pageId, n)
    const tooltip = proposal.tooltip ?? (label ? (labelTooltip(label) ?? undefined) : undefined)
    const out: FormFieldProposal = { ...rest, id: `${proposal.pageId}:${n}`, name }
    if (tooltip) out.tooltip = tooltip
    else delete out.tooltip
    return out
  })
}

// ---------------------------------------------------------------------------------------------
// Detect

export interface DetectFormFieldsOptions {
  /** Field names in use (the document's); proposals are named against them. */
  taken?: Iterable<string>
}

const labelOf = (
  box: PdfFormBox,
  pieces: readonly FormTextPiece[],
  sides: readonly FormLabelSide[],
  sideMaxGapMm?: number,
) => findFieldLabel(box, pieces, { sides, ...(sideMaxGapMm === undefined ? {} : { sideMaxGapMm }) })

/** The label close on a checkbox's right (`☐ Yes`). */
const closeRightLabel = (box: PdfFormBox, pieces: readonly FormTextPiece[]) =>
  labelOf(box, pieces, ['right'], width(box) + D().checkboxLabelRightGapMm)

/** A checkbox's label: close on its right, else left or above (FA24), else right. */
function checkboxLabel(box: PdfFormBox, pieces: readonly FormTextPiece[]): string | null {
  return (
    closeRightLabel(box, pieces)?.text ??
    labelOf(box, pieces, ['left', 'above'])?.text ??
    labelOf(box, pieces, ['right'])?.text ??
    null
  )
}

/** Whether a label asks for a value (`Notes:`), which plan text and headings rarely do. */
const asksForValue = (label: { text: string }) => /[:：]\s*$/u.test(label.text)

/** The proposals of one page (named against `options.taken`, in reading order). */
export function detectFormFields(
  page: FormDetectPage,
  options: DetectFormFieldsOptions = {},
): FormFieldProposal[] {
  return nameFormProposals(detectUnnamed(page), options.taken ?? [])
}

/**
 * The proposals of one page before naming, in reading order, each with its label (Detect over
 * several pages names them all at once: `nameFormProposals`).
 */
export function detectUnnamed(page: FormDetectPage): Unnamed[] {
  const d = D()
  const pieces = formTextPieces(page.runs)
  const labels: FormTextPiece[] = pieces.filter(
    (piece) => piece.kind === 'text' && piece.horizontal,
  )
  const occupied = [...(page.fieldBoxes ?? [])]
  const found: Unnamed[] = []
  const take = (proposal: Unnamed): boolean => {
    if (occupied.some((box) => formBoxesOverlap(box, proposal.box))) return false
    occupied.push(proposal.box)
    found.push(proposal)
    return true
  }
  const { h, v } = axisLines(page.segments)
  const boxes = findBoxes(h, v)
  const circles = (page.circles ?? []).filter((circle) => {
    const diameter = 2 * circle.radiusMm
    return diameter >= d.radioDiameterMinMm && diameter <= d.radioDiameterMaxMm
  })
  const textInside = (box: PdfFormBox) =>
    pieces.some((piece) => inside(centre(piece.box), box, 0.1))
  const isEmpty = (box: PdfFormBox) =>
    !textInside(box) &&
    !boxes.some(
      (other) => other !== box && area(other) < area(box) && inside(centre(other), box),
    ) &&
    !circles.some((circle) => inside(circle.center, box))
  /** A label ending in a colon farther left, with no text or upright line between. */
  const farLabel = (box: PdfFormBox) => {
    const label = labelOf(box, labels, ['left'], d.colonLabelMaxGapMm)
    if (!label || !asksForValue(label)) return null
    const y = centre(label.box).y
    const between = v.some(
      (line) => line.x > label.box.maxX && line.x < box.minX && line.y0 <= y && line.y1 >= y,
    )
    return between ? null : label
  }
  const standsAlone = (box: PdfFormBox) =>
    !boxes.some((other) => other !== box && sharesEdge(other, box, d.cornerToleranceMm))

  // Checkbox glyphs.
  for (const piece of pieces) {
    if (piece.kind !== 'glyph') continue
    const side = Math.min(d.checkboxSideMaxMm, Math.max(d.checkboxSideMinMm, piece.fontMm * 0.75))
    const box = squareAround(
      { x: (piece.box.minX + piece.box.maxX) / 2, y: piece.baseline + piece.fontMm * 0.35 },
      side,
    )
    take({
      pageId: page.pageId,
      kind: 'checkbox',
      box,
      source: 'glyph',
      label: checkboxLabel(box, labels),
    })
  }

  // Empty squares: checkboxes.
  const squares = new Set<PdfFormBox>()
  for (const box of boxes) {
    const w = width(box)
    const hgt = height(box)
    const side = Math.max(w, hgt)
    if (Math.abs(w - hgt) > d.squareTolerance * side) continue
    if (side < d.checkboxSideMinMm || side > d.checkboxLabeledSideMaxMm) continue
    if (!isEmpty(box)) continue
    if (side > d.checkboxSideMaxMm && !(standsAlone(box) && closeRightLabel(box, labels))) continue
    squares.add(box)
    take({
      pageId: page.pageId,
      kind: 'checkbox',
      box,
      source: 'square',
      label: checkboxLabel(box, labels),
    })
  }

  // Small circles: radio buttons, grouped by rows and columns.
  const radios = circles.filter(
    (circle) =>
      !pieces.some((piece) =>
        inside(centre(piece.box), squareAround(circle.center, 2 * circle.radiusMm)),
      ),
  )
  const parent = radios.map((_, i) => i)
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i])))
  radios.forEach((a, i) =>
    radios.forEach((b, j) => {
      if (j <= i) return
      const r = Math.max(a.radiusMm, b.radiusMm)
      const sameRow = Math.abs(a.center.y - b.center.y) <= r
      const sameColumn = Math.abs(a.center.x - b.center.x) <= r
      if (
        (sameRow && Math.abs(a.center.x - b.center.x) <= d.radioRowGapMm) ||
        (sameColumn && Math.abs(a.center.y - b.center.y) <= d.radioColumnGapMm)
      )
        parent[root(j)] = root(i)
    }),
  )
  const groups = new Map<number, FormDetectCircle[]>()
  radios.forEach((circle, i) => {
    const key = root(i)
    const list = groups.get(key)
    if (list) list.push(circle)
    else groups.set(key, [circle])
  })
  let groupNumber = 0
  for (const members of groups.values()) {
    const ordered = inFormReadingOrder(members, (circle) =>
      squareAround(circle.center, 2 * circle.radiusMm),
    )
    const boxesOf = ordered.map((circle) => squareAround(circle.center, 2 * circle.radiusMm))
    const bounds = boxesOf.reduce((a, b) => ({
      minX: Math.min(a.minX, b.minX),
      minY: Math.min(a.minY, b.minY),
      maxX: Math.max(a.maxX, b.maxX),
      maxY: Math.max(a.maxY, b.maxY),
    }))
    const inRow = ordered.length > 1 && height(bounds) < width(bounds)
    // The values: the text right of each button, up to the next button of its row.
    const valueTexts = new Set<string>()
    const values = boxesOf.map((box, i) => {
      const next = inRow ? boxesOf[i + 1] : undefined
      const gap = next ? Math.max(0, next.minX - box.maxX) : undefined
      const label = labelOf(box, labels, ['right'], gap)
      if (label) valueTexts.add(label.text)
      return label ? labelTooltip(label.text) : null
    })
    const groupLabel =
      (inRow
        ? (labelOf(boxesOf[0], labels, ['left'])?.text ?? labelOf(bounds, labels, ['above'])?.text)
        : (labelOf(bounds, labels, ['above'])?.text ??
          labelOf(boxesOf[0], labels, ['left'])?.text)) ?? null
    const label = groupLabel && !valueTexts.has(groupLabel) ? groupLabel : null
    groupNumber++
    const group = `${page.pageId}#radio${groupNumber}`
    const used = new Set<string>()
    boxesOf.forEach((box, i) => {
      let value = values[i] || `Choice${i + 1}`
      for (let n = 2; used.has(value); n++) value = `${values[i] || 'Choice'}${n}`
      if (
        take({
          pageId: page.pageId,
          kind: 'radio',
          box,
          source: 'circle',
          group,
          onValue: value,
          label,
        })
      )
        used.add(value)
    })
  }

  // Empty rectangles of form height with a label beside: text fields.
  for (const box of boxes) {
    if (squares.has(box)) continue
    const hgt = height(box)
    if (hgt < d.textHeightMinMm || hgt > d.textHeightMaxMm) continue
    if (width(box) < d.textWidthMinMm || width(box) < hgt) continue
    if (!isEmpty(box)) continue
    const label = labelOf(box, labels, ['left', 'above'])
    if (!label) continue
    // A header cell above is a table's: its rows are Table fill's (FA31), not Detect's.
    if (label.side === 'above' && boxes.some((other) => inside(centre(label.box), other))) continue
    take({
      pageId: page.pageId,
      kind: 'text',
      box: inset(box, FORM_AUTHORING.boxInsetMm),
      source: 'rectangle',
      label: label.text,
    })
  }

  // Taller empty boxes standing alone with a label that asks for a value: multiline text fields.
  const drawnIn = (box: PdfFormBox) =>
    page.segments.some(({ a, b }) =>
      [a, b, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }].some((point) =>
        inside(point, box, d.cornerToleranceMm),
      ),
    ) || (page.circles ?? []).some((circle) => inside(circle.center, box))
  for (const box of boxes) {
    const hgt = height(box)
    if (hgt <= d.textHeightMaxMm || hgt > d.notesHeightMaxMm) continue
    if (width(box) < d.notesWidthMinMm) continue
    const label =
      farLabel(box) ??
      findFieldLabel(box, labels, { sides: ['above'], aboveHeights: d.notesLabelAboveMaxMm / hgt })
    if (!label || !asksForValue(label)) continue
    if (!isEmpty(box) || !standsAlone(box) || drawnIn(box)) continue
    take({
      pageId: page.pageId,
      kind: 'text',
      multiline: true,
      box: inset(box, FORM_AUTHORING.boxInsetMm),
      source: 'rectangle',
      label: label.text,
    })
  }

  // Underscore runs of the text.
  for (const piece of pieces) {
    if (piece.kind !== 'underscores') continue
    if ([...piece.text].length < d.underlineMinUnderscores) continue
    if (width(piece.box) < d.underlineMinLengthMm) continue
    const fieldHeight = Math.min(
      d.underlineFieldMaxHeightMm,
      Math.max(d.textHeightMinMm, piece.fontMm * 1.6),
    )
    const bottom = piece.baseline - piece.fontMm * 0.2
    const box = {
      minX: piece.box.minX,
      maxX: piece.box.maxX,
      minY: bottom,
      maxY: bottom + fieldHeight,
    }
    const label =
      labelOf(box, labels, ['left', 'above'])?.text ?? labelOf(box, labels, ['below'])?.text ?? null
    take({ pageId: page.pageId, kind: 'text', box, source: 'underscore-text', label })
  }

  // Free-standing lines of the linework: underlines.
  const ticks = v.filter((line) => line.y1 - line.y0 > d.tickMaxLengthMm)
  for (const line of h) {
    if (line.x1 - line.x0 < d.underlineMinLengthMm) continue
    if (ticks.some((tick) => crosses(tick, line, d.cornerToleranceMm))) continue
    const sitting = pieces.some(
      (piece) =>
        piece.kind !== 'underscores' &&
        piece.box.minY >= line.y - 1 &&
        piece.box.minY <= line.y + 2 &&
        Math.min(piece.box.maxX, line.x1) - Math.max(piece.box.minX, line.x0) >
          0.5 * width(piece.box),
    )
    if (sitting) continue
    const probe = {
      minX: line.x0,
      maxX: line.x1,
      minY: line.y + 0.3,
      maxY: line.y + 0.3 + FORM_AUTHORING.defaultSizeMm.text.heightMm,
    }
    const label =
      labelOf(probe, labels, ['left', 'above']) ??
      labelOf({ ...probe, minY: line.y, maxY: line.y }, labels, ['below']) ??
      farLabel(probe)
    if (!label) continue
    // A label's box is one font height tall (`PAGE_TEXT_DESCENT` + `PAGE_TEXT_ASCENT`).
    const fieldHeight = Math.min(
      d.underlineFieldMaxHeightMm,
      Math.max(d.textHeightMinMm, height(label.box) * 1.6),
    )
    take({
      pageId: page.pageId,
      kind: 'text',
      box: { ...probe, maxY: probe.minY + fieldHeight },
      source: 'underscore-line',
      label: label.text,
    })
  }

  return inFormReadingOrder(found, (proposal) => proposal.box)
}

// ---------------------------------------------------------------------------------------------
// Table fill

/** A column of a table as Table fill reads it. */
export interface FormTableColumn {
  index: number
  /** The header as written ('' for an empty header cell). */
  header: string
  /** The name stem of its fields. */
  name: string
  kind: 'text' | 'checkbox'
  box: PdfFormBox
}

export type FormTableFillResult =
  | { ok: true; proposals: FormFieldProposal[]; columns: FormTableColumn[] }
  | { ok: false; reason: string }

export const NO_TABLE_MESSAGE = 'Alt-click inside a ruled table to fill it with fields.'
export const TABLE_TOO_SMALL_MESSAGE = 'Table fill needs a ruled table of at least 2 × 2 cells.'
export const TABLE_NO_HEADER_MESSAGE = 'Table fill needs a header row with text above the rows.'
export const TABLE_FULL_MESSAGE = 'Every cell under the header has text or a field already.'

/** Whether a header reads as a check column (`✓`, `Done`, `Y/N` …; `No.` is a number, `No` is not). */
export function checkLikeHeader(header: string): boolean {
  const text = header
    .trim()
    .toLowerCase()
    .replace(/[:?]+$/, '')
  return FORM_AUTHORING.tableCheckboxHeaders.includes(text)
}

/** The widget box of a Table fill cell for `kind` (FA31). */
export function tableCellWidgetBox(cell: PdfFormBox, kind: 'text' | 'checkbox'): PdfFormBox {
  const by = FORM_AUTHORING.boxInsetMm
  if (kind === 'text') return inset(cell, by)
  const d = D()
  const side = Math.min(
    d.checkboxSideMaxMm,
    Math.max(d.checkboxSideMinMm, Math.min(width(cell), height(cell)) - 2 * by),
  )
  return squareAround(centre(cell), side)
}

const sharesEdge = (a: PdfFormBox, b: PdfFormBox, c: number) => {
  const xOverlap = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX)
  const yOverlap = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY)
  return (
    ((Math.abs(a.maxX - b.minX) <= c || Math.abs(b.maxX - a.minX) <= c) && yOverlap > c) ||
    ((Math.abs(a.maxY - b.minY) <= c || Math.abs(b.maxY - a.minY) <= c) && xOverlap > c)
  )
}

/**
 * Table fill (FA31): the fields of the ruled table around `point` (page mm), one per empty cell
 * under the header row, named `{column header}_{row number}` against `taken`; the kind per column
 * from its width and header. A reason when there is no table, it is too small or has no header.
 */
export function tableFillProposals(
  page: FormDetectPage,
  point: FormDetectPoint,
  options: DetectFormFieldsOptions = {},
): FormTableFillResult {
  const c = D().cornerToleranceMm
  const { h, v } = axisLines(page.segments)
  const boxes = findBoxes(h, v)
  const start = boxes.filter((box) => inside(point, box)).sort((a, b) => area(a) - area(b))[0]
  if (!start) return { ok: false, reason: NO_TABLE_MESSAGE }
  const component = new Set([start])
  const queue = [start]
  while (queue.length) {
    const cell = queue.pop() as PdfFormBox
    for (const other of boxes)
      if (!component.has(other) && sharesEdge(cell, other, c)) {
        component.add(other)
        queue.push(other)
      }
  }
  const cells = [...component].filter(
    (cell) =>
      ![...component].some(
        (other) => other !== cell && inside(centre(other), cell) && area(other) < area(cell),
      ),
  )
  // Rows: bands of cells with one top edge, top to bottom.
  const bands: PdfFormBox[][] = []
  for (const cell of [...cells].sort((a, b) => b.maxY - a.maxY)) {
    const band = bands.at(-1)
    if (band && Math.abs(band[0].maxY - cell.maxY) <= c) band.push(cell)
    else bands.push([cell])
  }
  for (const band of bands) band.sort((a, b) => a.minX - b.minX)
  const columnsCount = Math.max(...bands.map((band) => band.length))
  if (bands.length < FORM_AUTHORING.tableMinRows || columnsCount < FORM_AUTHORING.tableMinColumns)
    return { ok: false, reason: TABLE_TOO_SMALL_MESSAGE }

  const pieces = formTextPieces(page.runs)
  const textOf = (cell: PdfFormBox) =>
    inFormReadingOrder(
      pieces.filter((piece) => inside(centre(piece.box), cell, 0.1)),
      (piece) => piece.box,
    )
      .map((piece) => piece.text.trim())
      .filter(Boolean)
      .join(' ')
  const headerIndex = bands.findIndex(
    (band) => band.length >= FORM_AUTHORING.tableMinColumns && band.some((cell) => textOf(cell)),
  )
  if (headerIndex < 0 || headerIndex === bands.length - 1)
    return { ok: false, reason: TABLE_NO_HEADER_MESSAGE }
  const headerBand = bands[headerIndex]
  const stems: string[] = []
  const columns: FormTableColumn[] = headerBand.map((cell, index) => {
    const header = textOf(cell)
    const name = uniqueFormFieldName(labelFieldName(header) ?? `column_${index + 1}`, stems)
    stems.push(name)
    const kind =
      checkLikeHeader(header) && width(cell) <= FORM_AUTHORING.tableCheckboxMaxWidthMm
        ? 'checkbox'
        : 'text'
    return { index, header, name, kind, box: cell }
  })
  const fieldBoxes = page.fieldBoxes ?? []
  const unnamed: (Omit<FormFieldProposal, 'id' | 'name'> & { name: string })[] = []
  bands.slice(headerIndex + 1).forEach((band, r) => {
    const row = r + 1
    for (const cell of band) {
      let column: FormTableColumn | null = null
      let best = 0
      for (const candidate of columns) {
        const share =
          Math.min(cell.maxX, candidate.box.maxX) - Math.max(cell.minX, candidate.box.minX)
        if (share > best) {
          best = share
          column = candidate
        }
      }
      if (!column || textOf(cell)) continue
      const box = tableCellWidgetBox(cell, column.kind)
      if (fieldBoxes.some((other) => formBoxesOverlap(other, box) || inside(centre(other), cell)))
        continue
      const proposal: Omit<FormFieldProposal, 'id' | 'name'> & { name: string } = {
        pageId: page.pageId,
        kind: column.kind,
        box,
        name: `${column.name}_${row}`,
        source: 'table-cell',
        table: { column: column.index, row, cell, header: column.header },
      }
      const tip = column.header ? labelTooltip(column.header) : null
      if (tip) proposal.tooltip = `${tip} ${row}`
      unnamed.push(proposal)
    }
  })
  if (!unnamed.length) return { ok: false, reason: TABLE_FULL_MESSAGE }
  return { ok: true, proposals: nameFormProposals(unnamed, options.taken ?? []), columns }
}
