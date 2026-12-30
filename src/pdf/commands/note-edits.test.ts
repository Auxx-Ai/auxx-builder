import { describe, expect, it } from 'vitest'
import { richTextFromPlain } from '../../model/rich-text'
import type { PdfMarkup, PdfMarkupOfKind } from '../model/markup'
import { DEFAULT_NOTE_FONT, plainNoteGeometry, richTextPlain } from '../model/note'
import { runPdfCommand, type PdfHistory } from './history'
import { setMarkupContentMutation, updateMarkupsMutation } from './markups'
import {
  addAttachedNoteMutation,
  removeAttachedNoteMutation,
  setAttachedNoteContentMutation,
  setNotePopupsMutation,
} from './note-edits'
import { markupHistory, T0, testMarkup, testNote } from './test-fixtures'

const at = { now: '2026-10-28T10:00:00.000Z' }

const testHighlight = (id?: string) =>
  testMarkup(
    'text-markup',
    {
      variant: 'highlight',
      quads: [
        [
          { x: 20, y: 200 },
          { x: 80, y: 200 },
          { x: 80, y: 205 },
          { x: 20, y: 205 },
        ],
      ],
      text: 'Wall type',
      note: null,
    },
    id,
  )

const markup = (history: PdfHistory, id: string) =>
  history.document.records.markups.find((item) => item.id === id) as PdfMarkup
const highlight = (history: PdfHistory, id: string) =>
  markup(history, id) as PdfMarkupOfKind<'text-markup'>

describe('attached notes (N17)', () => {
  it('adds an empty note with the default font, popup color and box, and removes it', () => {
    const history = markupHistory([testHighlight('h')])
    expect(runPdfCommand(history, addAttachedNoteMutation('h', { ...at, open: true })).status).toBe(
      'committed',
    )
    const added = highlight(history, 'h')
    expect(added.geometry.note?.popup.open).toBe(true)
    expect(added.geometry.note?.popup.box).toMatchObject({ widthMm: 60, heightMm: 40 })
    expect(added.style.font).toEqual(DEFAULT_NOTE_FONT)
    expect(added.style.popupColor).toMatch(/^#[0-9a-f]{6}$/)
    expect(added.geometry.text).toBe('Wall type')
    // A second Add note is refused.
    expect(runPdfCommand(history, addAttachedNoteMutation('h')).status).toBe('rejected')

    expect(runPdfCommand(history, removeAttachedNoteMutation('h', at)).status).toBe('committed')
    const removed = highlight(history, 'h')
    expect(removed.geometry.note).toBeNull()
    expect(removed.style.font).toBeUndefined()
    expect(removed.style.popupColor).toBeUndefined()
    history.undo()
    expect(highlight(history, 'h').geometry.note).not.toBeNull()
  })

  it('refuses other kinds, a locked markup and Remove note without a note', () => {
    const history = markupHistory([testNote('n'), { ...testHighlight('l'), locked: true }])
    expect(runPdfCommand(history, addAttachedNoteMutation('n')).status).toBe('rejected')
    expect(runPdfCommand(history, addAttachedNoteMutation('l')).status).toBe('rejected')
    const plain = markupHistory([testHighlight('h')])
    expect(runPdfCommand(plain, removeAttachedNoteMutation('h')).status).toBe('rejected')
  })

  it("sets a text markup's note text and keeps a blank note", () => {
    const history = markupHistory([testHighlight('h')])
    runPdfCommand(history, addAttachedNoteMutation('h'))
    runPdfCommand(history, setAttachedNoteContentMutation('h', richTextFromPlain('Verify'), at))
    expect(richTextPlain(highlight(history, 'h').geometry.note!.content)).toBe('Verify')
    runPdfCommand(history, setAttachedNoteContentMutation('h', richTextFromPlain(''), at))
    expect(highlight(history, 'h').geometry.note).not.toBeNull()
  })

  it("applies a font change to a text markup's note text, as to a note's", () => {
    const history = markupHistory([testHighlight('h')])
    runPdfCommand(
      history,
      addAttachedNoteMutation('h', {
        content: {
          paragraphs: [{ runs: [{ text: 'Bold', bold: true }] }],
        },
      }),
    )
    runPdfCommand(history, updateMarkupsMutation(['h'], { style: { font: { bold: false } } }))
    const note = highlight(history, 'h').geometry.note!
    expect(note.content.paragraphs[0].runs[0].bold).toBeUndefined()
  })
})

describe('setNotePopupsMutation', () => {
  it('sets open and size over notes and text markups with a note, the corner kept', () => {
    const history = markupHistory([testNote('n'), testHighlight('h'), testHighlight('x')])
    runPdfCommand(history, addAttachedNoteMutation('h'))
    const before = (markup(history, 'n') as PdfMarkupOfKind<'note'>).geometry.popup.box
    expect(
      runPdfCommand(history, setNotePopupsMutation(['n', 'h', 'x'], { open: true, widthMm: 80 }))
        .status,
    ).toBe('committed')
    const note = (markup(history, 'n') as PdfMarkupOfKind<'note'>).geometry.popup
    expect(note).toEqual({ open: true, box: { ...before, widthMm: 80 } })
    expect(highlight(history, 'h').geometry.note?.popup).toMatchObject({ open: true })
    // The highlight without a note is left as it was.
    expect(highlight(history, 'x').modifiedAt).toBe(T0)
  })

  it('refuses a popup smaller than 10 mm and a selection without a note', () => {
    const history = markupHistory([testNote('n'), testHighlight('x')])
    expect(runPdfCommand(history, setNotePopupsMutation(['n'], { heightMm: 5 })).status).toBe(
      'rejected',
    )
    expect(runPdfCommand(history, setNotePopupsMutation(['x'], { open: true })).status).toBe(
      'rejected',
    )
  })
})

describe('note content (Inspector text field)', () => {
  it("writes a note's rich text through setMarkupContentMutation", () => {
    const note = testMarkup('note', plainNoteGeometry({ x: 20, y: 280 }, 'Old'), 'n')
    const history = markupHistory([note])
    runPdfCommand(
      history,
      setMarkupContentMutation('n', { paragraphs: [{ runs: [{ text: 'New', italic: true }] }] }),
    )
    const content = (markup(history, 'n') as PdfMarkupOfKind<'note'>).geometry.content
    expect(content.paragraphs[0].runs[0]).toEqual({ text: 'New', italic: true })
  })
})
