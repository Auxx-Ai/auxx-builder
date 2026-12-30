import { describe, expect, it } from 'vitest'
import { defaultMarkupStyle, type PdfMarkup } from '../../model/markup'
import { PDF_NOTE_ICONS, type PdfNoteIconValue, plainNoteGeometry } from '../../model/note'
import { markupDrawing } from './drawing'
import { markupBounds } from './hits'
import { NOTE_GLYPH_LINE, noteIconGlyph, noteIconGlyphOnPage, noteIconSvgParts } from './note-icons'
import { MARKUP_GEOMETRY } from './policy'
import { noteIconRing } from './text'

const S = MARKUP_GEOMETRY.noteIconMm
const anchor = { x: 10, y: 100 }

let counter = 0
function note(noteIcon: PdfNoteIconValue): PdfMarkup {
  counter++
  return {
    id: `n${counter}`,
    pageId: 'p1',
    kind: 'note',
    geometry: plainNoteGeometry(anchor, 'Hello'),
    subject: 'Note',
    author: 'A',
    statusId: 'none',
    layerId: 'markups',
    comments: [],
    createdAt: '2026-10-28T00:00:00Z',
    modifiedAt: '2026-10-28T00:00:00Z',
    locked: false,
    style: { ...defaultMarkupStyle('note'), noteIcon },
  } as PdfMarkup
}

const partPoints = (icon: (typeof PDF_NOTE_ICONS)[number]) =>
  noteIconGlyph(icon).flatMap((part) => (part.kind === 'fill' ? part.ring : part.points))

describe('note icons (N5)', () => {
  it('every icon has its own glyph inside the square', () => {
    const seen = new Set<string>()
    for (const icon of PDF_NOTE_ICONS) {
      const points = partPoints(icon)
      expect(points.length, icon).toBeGreaterThan(1)
      for (const q of points) {
        expect(q.x, icon).toBeGreaterThanOrEqual(0.08)
        expect(q.x, icon).toBeLessThanOrEqual(0.92)
        expect(q.y, icon).toBeGreaterThanOrEqual(0.08)
        expect(q.y, icon).toBeLessThanOrEqual(0.92)
      }
      seen.add(JSON.stringify(noteIconGlyph(icon)))
    }
    expect(seen.size).toBe(PDF_NOTE_ICONS.length)
  })

  it('Comment keeps today’s look: three white lines across the square', () => {
    const drawing = markupDrawing(note('comment'))
    expect(drawing.fills).toEqual([{ ring: noteIconRing(anchor), color: 'stroke' }])
    const lines = drawing.strokes.filter((s) => s.color === 'paper')
    expect(lines).toHaveLength(3)
    lines.forEach((stroke, i) => {
      expect(stroke.widthMm).toBeCloseTo(S / 16)
      expect(stroke.points[0].x).toBeCloseTo(anchor.x + 0.2 * S)
      expect(stroke.points[1].x).toBeCloseTo(anchor.x + 0.8 * S)
      expect(stroke.points[0].y).toBeCloseTo(anchor.y - [0.3, 0.5, 0.7][i] * S)
    })
  })

  it('places the glyph on the page below and right of the anchor, Y up', () => {
    const [part] = noteIconGlyphOnPage('cross', anchor)
    expect(part.kind).toBe('line')
    if (part.kind !== 'line') return
    expect(part.points[0].x).toBeCloseTo(anchor.x + 0.24 * S)
    expect(part.points[0].y).toBeCloseTo(anchor.y - 0.24 * S)
    expect(part.widthMm).toBeGreaterThan(NOTE_GLYPH_LINE * S)
  })

  it('draws every icon on its square in the stroke color, the glyph in paper', () => {
    for (const icon of PDF_NOTE_ICONS) {
      const drawing = markupDrawing(note(icon))
      expect(drawing.fills[0], icon).toEqual({ ring: noteIconRing(anchor), color: 'stroke' })
      for (const fill of drawing.fills.slice(1)) expect(fill.color, icon).toBe('paper')
      const glyph = drawing.strokes.filter((s) => s.color === 'paper')
      const fills = drawing.fills.length - 1
      expect(glyph.length + fills, icon).toBe(noteIconGlyph(icon).length)
      for (const stroke of glyph) expect(stroke.patterned, icon).toBe(false)
    }
  })

  it('picking, bounds and halos see the square alone, whatever the icon', () => {
    const square = markupDrawing(note('comment'))
    for (const icon of PDF_NOTE_ICONS) {
      const drawing = markupDrawing(note(icon))
      expect(drawing.boxes, icon).toEqual([noteIconRing(anchor)])
      expect(drawing.outline, icon).toEqual(square.outline)
      expect(markupBounds(note(icon)), icon).toEqual(markupBounds(note('comment')))
    }
  })

  it('a kept unknown name draws Comment', () => {
    const unknown = markupDrawing(note('/Pushpin'))
    const comment = markupDrawing(note('comment'))
    expect(unknown.fills).toEqual(comment.fills)
    expect(unknown.strokes).toEqual(comment.strokes)
  })

  it('gives SVG paths for samples, scaled to the size', () => {
    const [shaft, head] = noteIconSvgParts('right-arrow', 20)
    expect(shaft).toMatchObject({ kind: 'line', d: 'M3.6 10L12 10' })
    expect(shaft.strokeWidth).toBeCloseTo(2)
    expect(head).toMatchObject({ kind: 'fill', d: 'M10.4 5.2L16.8 10L10.4 14.8Z' })
  })
})
