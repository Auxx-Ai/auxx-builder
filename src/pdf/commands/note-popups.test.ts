import { describe, expect, it } from 'vitest'
import type { PdfMarkup } from '../model/markup'
import { noteContentFromPlain } from '../model/note'
import { runPdfCommand } from './history'
import { setMarkupGeometriesMutation } from './markups'
import {
  NOTE_POPUP_MESSAGES,
  NOTE_POPUP_OPEN_COMMIT,
  popupCounts,
  setNotePopupBoxMutation,
  setNotePopupsOpenMutation,
} from './note-popups'
import { markupHistory, T1, testLine, testMarkup, testNote } from './test-fixtures'

const popupOf = (markup: PdfMarkup | undefined) =>
  markup?.kind === 'note'
    ? markup.geometry.popup
    : markup?.kind === 'text-markup'
      ? (markup.geometry.note?.popup ?? null)
      : null

function highlightWithNote(id: string, pageId = 'page-1') {
  return testMarkup(
    'text-markup',
    {
      variant: 'highlight',
      quads: [
        [
          { x: 10, y: 10 },
          { x: 30, y: 10 },
          { x: 30, y: 14 },
          { x: 10, y: 14 },
        ],
      ],
      text: 'covered',
      note: {
        content: noteContentFromPlain('Why?'),
        popup: { box: { x: 40, y: 50, widthMm: 60, heightMm: 40 }, open: false },
      },
    } as never,
    id,
    pageId,
  )
}

describe('note popups open and close (pdf-notes.md N8, Q1)', () => {
  const doc = () => {
    const other = { ...testNote('n3'), pageId: 'page-2' } as PdfMarkup
    if (other.kind === 'note') other.geometry.anchor = { x: 5, y: 90 }
    if (other.kind === 'note') other.geometry.popup.box = { x: 5, y: 80, widthMm: 40, heightMm: 30 }
    return markupHistory([
      testNote('n1'),
      testNote('n2'),
      highlightWithNote('h1'),
      testLine('l1'),
      other,
    ])
  }

  it('opens the popups of a page, notes and text markups’ notes, with no undo step', () => {
    const history = doc()
    const result = runPdfCommand(
      history,
      setNotePopupsOpenMutation({ kind: 'page', pageId: 'page-1' }, true),
      NOTE_POPUP_OPEN_COMMIT,
    )
    expect(result.status).toBe('committed')
    const markups = history.document.records.markups
    expect(markups.map((m) => popupOf(m)?.open ?? null)).toEqual([true, true, true, null, false])
    // Saved as a new revision, not an undo step; nothing else changed (`modifiedAt` kept).
    expect(history.canUndo).toBe(false)
    expect(markups[0].modifiedAt).toBe('2026-10-11T08:00:00.000Z')
    expect(popupCounts(markups, { kind: 'page', pageId: 'page-1' })).toEqual({ open: 3, closed: 0 })
    expect(popupCounts(markups, { kind: 'all' })).toEqual({ open: 3, closed: 1 })
  })

  it('closes all, one markup, and commits nothing when nothing changes', () => {
    const history = doc()
    runPdfCommand(history, setNotePopupsOpenMutation({ kind: 'all' }, true), NOTE_POPUP_OPEN_COMMIT)
    runPdfCommand(
      history,
      setNotePopupsOpenMutation({ kind: 'markups', ids: ['n2', 'l1'] }, false),
      NOTE_POPUP_OPEN_COMMIT,
    )
    expect(history.document.records.markups.map((m) => popupOf(m)?.open ?? null)).toEqual([
      true,
      false,
      true,
      null,
      true,
    ])
    runPdfCommand(
      history,
      setNotePopupsOpenMutation({ kind: 'all' }, false),
      NOTE_POPUP_OPEN_COMMIT,
    )
    expect(popupCounts(history.document.records.markups, { kind: 'all' }).open).toBe(0)
    const again = runPdfCommand(
      history,
      setNotePopupsOpenMutation({ kind: 'all' }, false),
      NOTE_POPUP_OPEN_COMMIT,
    )
    expect(again.status).toBe('no-change')
  })

  it('opens a locked note too (reading it changes nothing of it)', () => {
    const locked = { ...testNote('n1'), locked: true }
    const history = markupHistory([locked])
    const result = runPdfCommand(
      history,
      setNotePopupsOpenMutation({ kind: 'markups', ids: ['n1'] }, true),
      NOTE_POPUP_OPEN_COMMIT,
    )
    expect(result.status).toBe('committed')
    expect(popupOf(history.document.records.markups[0])?.open).toBe(true)
  })

  it('keeps the undo steps around it: Undo still undoes the step before, Redo stays', () => {
    const history = markupHistory([testNote('n1'), testLine('l1')])
    const lineTo = (x: number) =>
      setMarkupGeometriesMutation([
        {
          id: 'l1',
          geometry: { start: { x: 0, y: 0 }, end: { x, y: 0 }, lineEnds: ['none', 'none'] },
        },
      ])
    runPdfCommand(history, lineTo(5))
    runPdfCommand(history, lineTo(8))
    expect(history.undo()).not.toBeNull()
    runPdfCommand(
      history,
      setNotePopupsOpenMutation({ kind: 'markups', ids: ['n1'] }, true),
      NOTE_POPUP_OPEN_COMMIT,
    )
    // The open is no step: the first move is still Undo's, the second still Redo's.
    expect(history.canUndo).toBe(true)
    expect(history.canRedo).toBe(true)
    expect(popupOf(history.document.records.markups[0])?.open).toBe(true)
    history.undo()
    expect(history.canUndo).toBe(false)
  })
})

describe('note popups moved and resized (pdf-notes.md N7)', () => {
  it('moves a popup as one undo step, stamping modifiedAt', () => {
    const history = markupHistory([testNote('n1'), highlightWithNote('h1')])
    const box = { x: 120, y: 250, widthMm: 50, heightMm: 30 }
    const result = runPdfCommand(history, setNotePopupBoxMutation('n1', box, { now: T1 }))
    expect(result.status).toBe('committed')
    const [note] = history.document.records.markups
    expect(popupOf(note)?.box).toEqual(box)
    expect(note.modifiedAt).toBe(T1)
    expect(history.canUndo).toBe(true)
    history.undo()
    expect(popupOf(history.document.records.markups[0])?.box).not.toEqual(box)
    // A text markup's note moves the same way (N17).
    runPdfCommand(history, setNotePopupBoxMutation('h1', box))
    expect(popupOf(history.document.records.markups[1])?.box).toEqual(box)
  })

  it('refuses a locked markup, one without a note and a box under 10 mm', () => {
    const history = markupHistory([
      { ...testNote('n1'), locked: true },
      testNote('n2'),
      testLine('l1'),
    ])
    const box = { x: 0, y: 50, widthMm: 50, heightMm: 30 }
    const refusal = (id: string, b = box) => {
      const result = runPdfCommand(history, setNotePopupBoxMutation(id, b))
      return result.status === 'rejected' ? result.errors[0] : null
    }
    expect(refusal('n1')).toMatch(/locked/)
    expect(refusal('l1')).toBe(NOTE_POPUP_MESSAGES.noNote)
    expect(refusal('n2', { ...box, heightMm: 5 })).toBe(NOTE_POPUP_MESSAGES.size)
  })

  it('commits nothing for the box it already has', () => {
    const note = testNote('n1')
    const history = markupHistory([note])
    const box = popupOf(note)
    if (!box) throw new Error('no popup')
    expect(runPdfCommand(history, setNotePopupBoxMutation('n1', { ...box.box })).status).toBe(
      'no-change',
    )
  })
})
