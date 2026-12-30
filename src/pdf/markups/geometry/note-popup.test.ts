import { describe, expect, it } from 'vitest'
import { testMarkup, testNote } from '../../commands/test-fixtures'
import { defaultMarkupStyle } from '../../model/markup'
import { DEFAULT_NOTE_FONT, NOTE_ICON_MM, noteContentFromPlain } from '../../model/note'
import {
  clampPopupScroll,
  markupPopupNote,
  NOTE_POPUP_LOOK,
  notePopupGeometry,
  notePopupMaxScrollMm,
  notePopupPartAt,
  notePopupTextLayout,
  notePopupTitleText,
  popupBoxMoved,
  popupBoxResized,
  popupOpen,
  popupScrollThumb,
  readableOn,
  scrolledPopupLayout,
  withPopupBox,
  withPopupOpen,
} from './note-popup'
import { markupDrawing, noteBadgeRing } from './drawing'

const BOX = { x: 100, y: 200, widthMm: 60, heightMm: 40 }

describe('note popup geometry (pdf-notes.md N7)', () => {
  it('reads a note and a text markup’s note, with the line’s target', () => {
    const note = testNote('n')
    const read = markupPopupNote(note)
    expect(read?.popup).toBe(note.kind === 'note' ? note.geometry.popup : null)
    expect(read?.target).toEqual({ x: 20 + NOTE_ICON_MM / 2, y: 280 - NOTE_ICON_MM / 2 })
    const quads = [
      [
        { x: 10, y: 10 },
        { x: 30, y: 10 },
        { x: 30, y: 14 },
        { x: 10, y: 14 },
      ],
    ] as never
    const highlight = testMarkup('text-markup', {
      variant: 'highlight',
      quads,
      text: 'covered',
      note: { content: noteContentFromPlain('Why?'), popup: { box: BOX, open: true } },
    })
    expect(markupPopupNote(highlight)?.target).toEqual({ x: 30, y: 14 })
    expect(popupOpen(highlight)).toBe(true)
    const plain = testMarkup('text-markup', { variant: 'highlight', quads, text: '', note: null })
    expect(markupPopupNote(plain)).toBeNull()
    expect(
      markupPopupNote(
        testMarkup('line', {
          start: { x: 0, y: 0 },
          end: { x: 1, y: 1 },
          lineEnds: ['none', 'none'],
        }),
      ),
    ).toBeNull()
  })

  it('opens, closes and moves the popup of either kind, other markups as they are', () => {
    const note = testNote('n')
    const opened = withPopupOpen(note, true)
    expect(popupOpen(opened)).toBe(true)
    expect(withPopupOpen(opened, true)).toBe(opened)
    const moved = withPopupBox(opened, BOX)
    expect(markupPopupNote(moved)?.popup).toEqual({ box: BOX, open: true })
    // The original is not changed.
    expect(popupOpen(note)).toBe(false)
  })

  it('lays out the title bar, close button, body, grip and the line to the target', () => {
    const geometry = notePopupGeometry(BOX, { x: 90, y: 150 })
    expect(geometry.box).toEqual({ minX: 100, maxX: 160, minY: 160, maxY: 200 })
    expect(geometry.title).toEqual({ minX: 100, maxX: 160, minY: 195, maxY: 200 })
    expect(geometry.close).toEqual({ minX: 155, maxX: 160, minY: 195, maxY: 200 })
    expect(geometry.body).toEqual({ minX: 100, maxX: 160, minY: 160, maxY: 195 })
    expect(geometry.grip).toEqual({ minX: 157, maxX: 160, minY: 160, maxY: 163 })
    // From the nearest point of the box to the target.
    expect(geometry.leader).toEqual([
      { x: 100, y: 160 },
      { x: 90, y: 150 },
    ])
    expect(notePopupGeometry(BOX, { x: 120, y: 180 }).leader).toBeNull()
    expect(notePopupGeometry(BOX, null).leader).toBeNull()
  })

  it('hits the close ×, the grip, the title bar and the text, in that order', () => {
    const geometry = notePopupGeometry(BOX, null)
    expect(notePopupPartAt(geometry, { x: 158, y: 198 })).toBe('close')
    expect(notePopupPartAt(geometry, { x: 159, y: 161 })).toBe('grip')
    expect(notePopupPartAt(geometry, { x: 110, y: 197 })).toBe('title')
    expect(notePopupPartAt(geometry, { x: 110, y: 170 })).toBe('body')
    expect(notePopupPartAt(geometry, { x: 99, y: 170 })).toBeNull()
    expect(notePopupPartAt(geometry, { x: 99, y: 170 }, 1.5)).toBe('body')
  })

  it('moves by the drag and resizes from the grip, keeping the top-left corner and 10 mm', () => {
    expect(popupBoxMoved(BOX, { x: 5, y: -3 })).toEqual({ ...BOX, x: 105, y: 197 })
    // Dragging the grip right and down widens and lengthens the box.
    expect(popupBoxResized(BOX, { x: 10, y: -20 })).toEqual({ ...BOX, widthMm: 70, heightMm: 60 })
    expect(popupBoxResized(BOX, { x: -100, y: 100 })).toEqual({
      ...BOX,
      widthMm: NOTE_POPUP_LOOK.minMm,
      heightMm: NOTE_POPUP_LOOK.minMm,
    })
  })

  it('scrolls overflowing text inside the clip; the box does not grow', () => {
    const geometry = notePopupGeometry({ ...BOX, heightMm: 15 }, null)
    const long = noteContentFromPlain(Array.from({ length: 12 }, (_, i) => `Line ${i}`).join('\n'))
    const layout = notePopupTextLayout(long, { ...DEFAULT_NOTE_FONT }, geometry)
    expect(layout.frame.maxY - layout.frame.minY).toBeCloseTo(10)
    expect(layout.overflow).toBe(true)
    const max = notePopupMaxScrollMm(layout)
    expect(max).toBeGreaterThan(0)
    expect(clampPopupScroll(-5, layout)).toBe(0)
    expect(clampPopupScroll(1e6, layout)).toBe(max)
    const scrolled = scrolledPopupLayout(layout, 4)
    expect(scrolled.clip).toEqual(layout.clip)
    expect(scrolled.overflow).toBe(false)
    expect(scrolled.glyphRuns[0].baselineY).toBeCloseTo(layout.glyphRuns[0].baselineY + 4)
    expect(scrolled.lines[1].top).toBeCloseTo(layout.lines[1].top + 4)
    // The thumb is at the top when not scrolled and at the bottom (above the grip) when scrolled out.
    const top = popupScrollThumb(geometry, layout, 0)
    const bottom = popupScrollThumb(geometry, layout, max)
    expect(top?.maxY).toBeCloseTo(geometry.body.maxY)
    expect(bottom?.minY).toBeCloseTo(geometry.body.minY + NOTE_POPUP_LOOK.gripMm)
    const short = notePopupTextLayout(
      noteContentFromPlain('Hi'),
      { ...DEFAULT_NOTE_FONT },
      geometry,
    )
    expect(notePopupMaxScrollMm(short)).toBe(0)
    expect(popupScrollThumb(geometry, short, 0)).toBeNull()
  })

  it('cuts the title to its room, the author first', () => {
    expect(notePopupTitleText('Ann', '2026-10-28 09:00', 60)).toBe('Ann  2026-10-28 09:00')
    const cut = notePopupTitleText('A very long author name indeed', '2026-10-28 09:00', 35)
    expect(cut.endsWith('…  2026-10-28 09:00')).toBe(true)
    expect(notePopupTitleText('Ann', '', 60)).toBe('Ann')
    expect(notePopupTitleText('Ann', '2026-10-28 09:00', 0)).toBe('')
  })

  it('writes the title in black or white, whichever reads on the stroke', () => {
    expect(readableOn('#ffd400')).toBe('#000000')
    expect(readableOn('#1d4ed8')).toBe('#ffffff')
    expect(readableOn(defaultMarkupStyle('note').strokeColor ?? '')).toMatch(/^#(0{6}|f{6})$/)
  })
})

describe('note popup replies (PDF comments plan, Q4)', () => {
  it('has a replies part left of the close × only with replies', () => {
    expect(notePopupGeometry(BOX, null).replies).toBeNull()
    expect(notePopupGeometry(BOX, null, 0).replies).toBeNull()
    const geometry = notePopupGeometry(BOX, null, 3)
    const replies = geometry.replies!
    expect(replies.maxX).toBe(geometry.close.minX)
    expect(replies.minY).toBe(geometry.title.minY)
    const middle = { x: (replies.minX + replies.maxX) / 2, y: (replies.minY + replies.maxY) / 2 }
    expect(notePopupPartAt(geometry, middle)).toBe('replies')
    // Without the count the same point is the title bar.
    expect(notePopupPartAt(notePopupGeometry(BOX, null), middle)).toBe('title')
  })
  it('leaves it out of a popup too narrow for it', () => {
    expect(notePopupGeometry({ ...BOX, widthMm: 12 }, null, 3).replies).toBeNull()
  })
})

describe('note-badge', () => {
  const quads = [
    [
      { x: 10, y: 10 },
      { x: 30, y: 10 },
      { x: 30, y: 14 },
      { x: 10, y: 14 },
    ],
  ] as never

  describe('a text markup’s note badge (pdf-notes.md N17)', () => {
    it('draws and picks a badge in the stroke color at the last quad’s upper end', () => {
      const noted = testMarkup('text-markup', {
        variant: 'highlight',
        quads,
        text: '',
        note: {
          content: noteContentFromPlain('Check'),
          popup: { box: { x: 40, y: 20, widthMm: 60, heightMm: 40 }, open: false },
        },
      })
      const plain = testMarkup('text-markup', { variant: 'highlight', quads, text: '', note: null })
      const ring = noteBadgeRing({ x: 30, y: 14 })
      const drawn = markupDrawing(noted)
      expect(drawn.fills).toContainEqual({ ring, color: 'stroke' })
      expect(drawn.boxes).toContainEqual(ring)
      expect(drawn.fills.length).toBe(markupDrawing(plain).fills.length + 1)
      expect(markupDrawing(plain).boxes).not.toContainEqual(ring)
    })
  })
})
