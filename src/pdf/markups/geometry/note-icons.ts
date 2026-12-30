/**
 * The thirteen note icons: each is the icon's square filled in `strokeColor` (`noteIconRing`) with
 * a white glyph on it, today's Comment look. A glyph is described once in the unit square (x right,
 * y down from the top-left corner, as in SVG) and placed on the page by `noteIconGlyphOnPage`; the
 * page view, export appearance, flatten and thumbnails read it through `markupDrawing`, and the
 * Inspector's samples (`NoteIconSample`) through `noteIconGlyph`. Original simple vector drawings;
 * picking and snapping still see the square alone.
 */
import type { Point2 } from '../../../geometry/vec2'
import type { PdfNoteIcon } from '../../model/note'
import { MARKUP_GEOMETRY } from './policy'

/** A glyph's line width, unit square (today's Comment lines: 1/16 of the icon). */
export const NOTE_GLYPH_LINE = 1 / 16
/** The bolder line of single-mark glyphs (Check, Cross, Insert, Right Arrow). */
const BOLD = 1.6 / 16

export type NoteIconGlyphPart =
  /** An open or closed polyline drawn `width` wide (unit square). */
  | { kind: 'line'; points: readonly Point2[]; closed: boolean; width: number }
  /** A filled closed ring, no repeated first point (unit square). */
  | { kind: 'fill'; ring: readonly Point2[] }

const line = (points: Point2[], width = NOTE_GLYPH_LINE): NoteIconGlyphPart => ({
  kind: 'line',
  points,
  closed: false,
  width,
})
const loop = (points: Point2[], width = NOTE_GLYPH_LINE): NoteIconGlyphPart => ({
  kind: 'line',
  points,
  closed: true,
  width,
})
const fill = (ring: Point2[]): NoteIconGlyphPart => ({ kind: 'fill', ring })
const p = (x: number, y: number): Point2 => ({ x, y })

/** Points along a circle's arc about `c`, from `fromDeg` to `toDeg` (y down: clockwise on screen). */
function arc(c: Point2, r: number, fromDeg: number, toDeg: number, steps = 24): Point2[] {
  const out: Point2[] = []
  for (let i = 0; i <= steps; i++) {
    const a = ((fromDeg + ((toDeg - fromDeg) * i) / steps) * Math.PI) / 180
    out.push(p(c.x + r * Math.cos(a), c.y + r * Math.sin(a)))
  }
  return out
}
/** A whole circle as a closed ring (no repeated point). */
const circle = (c: Point2, r: number, steps = 32) => arc(c, r, 0, 360, steps).slice(0, -1)

function star(c: Point2, outer: number, inner: number): Point2[] {
  const out: Point2[] = []
  for (let i = 0; i < 10; i++) {
    const a = (-90 + i * 36) * (Math.PI / 180)
    const r = i % 2 ? inner : outer
    out.push(p(c.x + r * Math.cos(a), c.y + r * Math.sin(a)))
  }
  return out
}

const textLines = (rows: readonly number[], from = 0.2, to = 0.8) =>
  rows.map((y) => line([p(from, y), p(to, y)]))

const GLYPHS: Readonly<Record<PdfNoteIcon, readonly NoteIconGlyphPart[]>> = {
  // Today's look: three lines of text.
  comment: textLines([0.3, 0.5, 0.7]),
  // A page with a folded corner and its lines.
  note: [
    loop([p(0.24, 0.14), p(0.6, 0.14), p(0.76, 0.3), p(0.76, 0.86), p(0.24, 0.86)]),
    line([p(0.6, 0.14), p(0.6, 0.3), p(0.76, 0.3)]),
    ...textLines([0.46, 0.6, 0.74], 0.34, 0.66),
  ],
  // A key lying level: its ring, shaft and two teeth.
  key: [
    loop(circle(p(0.3, 0.5), 0.14)),
    line([p(0.44, 0.5), p(0.86, 0.5)]),
    line([p(0.72, 0.5), p(0.72, 0.66)]),
    line([p(0.84, 0.5), p(0.84, 0.62)]),
  ],
  // A question mark.
  help: [
    line([...arc(p(0.5, 0.36), 0.17, 180, 400, 20), p(0.5, 0.56), p(0.5, 0.64)], BOLD),
    fill(circle(p(0.5, 0.8), 0.06, 16)),
  ],
  // A pilcrow: the filled bowl, two stems and the bar over them.
  paragraph: [
    fill([...arc(p(0.5, 0.36), 0.16, 90, 270, 16)]),
    line([p(0.42, 0.2), p(0.74, 0.2)]),
    line([p(0.5, 0.2), p(0.5, 0.84)]),
    line([p(0.66, 0.2), p(0.66, 0.84)]),
  ],
  // An arrowhead over two lines: a new paragraph starts here.
  'new-paragraph': [fill([p(0.5, 0.14), p(0.78, 0.5), p(0.22, 0.5)]), ...textLines([0.66, 0.8])],
  // A caret.
  insert: [line([p(0.2, 0.76), p(0.5, 0.24), p(0.8, 0.76)], BOLD)],
  check: [line([p(0.2, 0.52), p(0.42, 0.74), p(0.8, 0.28)], BOLD)],
  circle: [loop(circle(p(0.5, 0.5), 0.3), BOLD)],
  cross: [line([p(0.24, 0.24), p(0.76, 0.76)], BOLD), line([p(0.76, 0.24), p(0.24, 0.76)], BOLD)],
  star: [fill(star(p(0.5, 0.53), 0.38, 0.16))],
  // A ring with the lines through its center.
  'cross-hairs': [
    loop(circle(p(0.5, 0.5), 0.24)),
    line([p(0.5, 0.12), p(0.5, 0.88)]),
    line([p(0.12, 0.5), p(0.88, 0.5)]),
  ],
  // A shaft and a filled head pointing right.
  'right-arrow': [
    line([p(0.18, 0.5), p(0.6, 0.5)], BOLD),
    fill([p(0.52, 0.26), p(0.84, 0.5), p(0.52, 0.74)]),
  ],
}

/** The glyph an icon draws on its square, unit square (y down); an unknown id draws Comment. */
export const noteIconGlyph = (icon: PdfNoteIcon): readonly NoteIconGlyphPart[] =>
  GLYPHS[icon] ?? GLYPHS.comment

/** A glyph part placed on the page: the icon's square hangs from `anchor` (its top-left corner). */
export type NoteIconPagePart =
  | { kind: 'line'; points: Point2[]; closed: boolean; widthMm: number }
  | { kind: 'fill'; ring: Point2[] }

/** The glyph of `icon` on the page, page mm (Y up), for the note icon at `anchor`. */
export function noteIconGlyphOnPage(icon: PdfNoteIcon, anchor: Point2): NoteIconPagePart[] {
  const s = MARKUP_GEOMETRY.noteIconMm
  const place = (q: Point2) => ({ x: anchor.x + q.x * s, y: anchor.y - q.y * s })
  return noteIconGlyph(icon).map((part) =>
    part.kind === 'fill'
      ? { kind: 'fill', ring: part.ring.map(place) }
      : {
          kind: 'line',
          points: part.points.map(place),
          closed: part.closed,
          widthMm: part.width * s,
        },
  )
}

const fmt = (v: number) => String(Math.round(v * 1000) / 1000)

/**
 * The glyph as SVG path data scaled to `size` (y down): lines (to stroke `strokeWidth` wide each,
 * in order) and fills. For samples outside the page (`NoteIconSample`).
 */
export function noteIconSvgParts(
  icon: PdfNoteIcon,
  size: number,
): { d: string; kind: 'line' | 'fill'; strokeWidth: number }[] {
  const path = (points: readonly Point2[], closed: boolean) =>
    points.map((q, i) => `${i ? 'L' : 'M'}${fmt(q.x * size)} ${fmt(q.y * size)}`).join('') +
    (closed ? 'Z' : '')
  return noteIconGlyph(icon).map((part) =>
    part.kind === 'fill'
      ? { kind: 'fill', d: path(part.ring, true), strokeWidth: 0 }
      : { kind: 'line', d: path(part.points, part.closed), strokeWidth: part.width * size },
  )
}
