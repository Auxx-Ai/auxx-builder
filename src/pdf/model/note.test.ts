/**
 * Notes: the icon names both ways with unknown imported names kept, the popup tint, the default
 * popup boxes beside an icon and a text markup's last quad, and the plain text of rich content.
 */
import { describe, expect, it } from 'vitest'
import { markupNoteText } from './markup'
import { testMarkup } from '../commands/test-fixtures'
import {
  defaultAttachedNotePopupBox,
  defaultNotePopupBox,
  isPdfNoteIconValue,
  NOTE_ICON_MM,
  noteContentFromPlain,
  noteIconDrawn,
  noteIconFromPdfName,
  noteIconPdfName,
  notePopupTint,
  PDF_NOTE_ICONS,
  plainNoteGeometry,
  popupMovedWith,
  richTextPlain,
} from './note'

const PAGE = { widthMm: 210, heightMm: 297 }

describe('note icons (N5)', () => {
  it('maps every icon to its /Name and back, case-insensitively', () => {
    expect(PDF_NOTE_ICONS).toHaveLength(13)
    for (const icon of PDF_NOTE_ICONS) {
      expect(noteIconFromPdfName(noteIconPdfName(icon))).toBe(icon)
      expect(noteIconFromPdfName(noteIconPdfName(icon).toUpperCase())).toBe(icon)
    }
    expect(noteIconPdfName('new-paragraph')).toBe('NewParagraph')
    expect(noteIconFromPdfName(null)).toBe('comment')
  })

  it('keeps an unknown imported name, draws it as Comment and exports it again', () => {
    const kept = noteIconFromPdfName('Pushpin')
    expect(kept).toBe('/Pushpin')
    expect(isPdfNoteIconValue(kept)).toBe(true)
    expect(noteIconDrawn(kept)).toBe('comment')
    expect(noteIconPdfName(kept)).toBe('Pushpin')
    expect(isPdfNoteIconValue('pushpin')).toBe(false)
    expect(isPdfNoteIconValue('/a b')).toBe(false)
    expect(isPdfNoteIconValue('/')).toBe(false)
  })
})

describe('note popups (N4, N17)', () => {
  it('tints the stroke color pale, with a fallback for none', () => {
    expect(notePopupTint('#ff0000')).toBe('#ffcccc')
    expect(notePopupTint('#000000')).toBe('#cccccc')
    expect(notePopupTint(null)).toBe('#ffffcc')
  })

  it('puts a new popup right of the icon, else left, kept on the page', () => {
    const right = defaultNotePopupBox({ x: 20, y: 200 }, PAGE)
    expect(right).toEqual({ x: 29.06, y: 200, widthMm: 60, heightMm: 40 })
    expect(right.x).toBeCloseTo(20 + NOTE_ICON_MM + 2, 1)
    expect(defaultNotePopupBox({ x: 180, y: 200 }, PAGE)).toEqual({
      x: 118,
      y: 200,
      widthMm: 60,
      heightMm: 40,
    })
    // Near the bottom: raised so it stays on the page; a tiny page: as large as the page.
    expect(defaultNotePopupBox({ x: 20, y: 10 }, PAGE).y).toBe(40)
    expect(defaultNotePopupBox({ x: 0, y: 30 }, { widthMm: 30, heightMm: 30 })).toEqual({
      x: 0,
      y: 30,
      widthMm: 30,
      heightMm: 30,
    })
  })

  it('puts a text markup note’s popup beside its last quad’s upper end', () => {
    const quad = (x: number, y: number) =>
      [
        { x, y },
        { x: x + 30, y },
        { x: x + 30, y: y + 4 },
        { x, y: y + 4 },
      ] as [never, never, never, never]
    expect(defaultAttachedNotePopupBox([quad(10, 100), quad(10, 94)], PAGE)).toEqual({
      x: 42,
      y: 98,
      widthMm: 60,
      heightMm: 40,
    })
    expect(defaultAttachedNotePopupBox([quad(170, 100)], PAGE).x).toBe(138)
  })

  it('moves a popup with its icon', () => {
    const popup = { box: { x: 1, y: 2, widthMm: 3, heightMm: 4 }, open: true }
    expect(popupMovedWith(popup, { x: 0, y: 0 }, { x: 5, y: -1 })).toEqual({
      box: { x: 6, y: 1, widthMm: 3, heightMm: 4 },
      open: true,
    })
    expect(popupMovedWith(popup, { x: 1, y: 1 }, { x: 1, y: 1 })).toBe(popup)
  })
})

describe('note text (N4)', () => {
  it('reads plain text from content, one paragraph per line', () => {
    const content = noteContentFromPlain('One\n\nThree')
    expect(content.paragraphs).toHaveLength(3)
    expect(richTextPlain(content)).toBe('One\n\nThree')
  })

  it('gives the plain text of a note and of a text markup’s note', () => {
    expect(markupNoteText(testMarkup('note', plainNoteGeometry({ x: 0, y: 50 }, 'Hi')))).toBe('Hi')
    const highlight = testMarkup('text-markup', {
      variant: 'highlight',
      quads: [],
      text: 'Door',
      note: null,
    })
    expect(markupNoteText(highlight)).toBeNull()
    if (highlight.kind === 'text-markup')
      highlight.geometry.note = {
        content: noteContentFromPlain('Wrong door'),
        popup: { box: { x: 0, y: 50, widthMm: 60, heightMm: 40 }, open: false },
      }
    expect(markupNoteText(highlight)).toBe('Wrong door')
  })
})
