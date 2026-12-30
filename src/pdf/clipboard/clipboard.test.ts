import { beforeEach, describe, expect, it } from 'vitest'
import { runPdfCommand } from '../commands/history'
import { LOCKED_MARKUP_MESSAGE } from '../commands/markups'
import { markupHistory, testLine, testRectangle, T1 } from '../commands/test-fixtures'
import {
  copySelectedMarkups,
  cutSelectedMarkups,
  deleteSelectedMarkups,
  type MarkupEditInput,
  pasteMarkups,
  selectAllMarkupsOnPage,
} from '../edit/commands'
import { pdfCommandRefusal } from '../inspector/run-command'
import { createPdfSelectionStore } from '../interaction/selection'
import type { PdfLineGeometry, PdfMarkup } from '../model/markup'
import {
  type ClipboardStorage,
  CLIPBOARD_REFUSALS,
  markupClipboard,
  PDF_MARKUP_CLIPBOARD_KEY,
  parseMarkupClipboard,
  pastedMarkups,
  readMarkupClipboard,
  resetMarkupClipboardMemory,
  writeMarkupClipboard,
} from './clipboard'

const memoryStorage = (): ClipboardStorage & { map: Map<string, string> } => {
  const map = new Map<string, string>()
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) }
}

let n = 0
const commandOptions = { now: T1, newId: () => `paste-${++n}` }

function editInput(markups: PdfMarkup[], storage: ClipboardStorage | null) {
  const history = markupHistory(markups)
  const selection = createPdfSelectionStore()
  const input = (): MarkupEditInput => ({
    document: history.document,
    selection,
    run: (mutation) => pdfCommandRefusal(runPdfCommand(history, mutation)),
    storage,
    commandOptions,
  })
  return { history, selection, input }
}

beforeEach(() => resetMarkupClipboardMemory())

describe('markup clipboard', () => {
  it('round-trips through storage and pastes at the cursor with new ids, keeping author and style', () => {
    const storage = memoryStorage()
    const source = {
      ...testLine('a'),
      locked: true,
      comments: [{ id: 'c1', author: 'Bo', text: 'x', createdAt: T1 }],
    }
    const clip = markupClipboard({ documentId: 'doc-1' }, [source])!
    expect(clip.basePoint).toEqual({ pageId: 'page-1', point: { x: 30, y: 10 } })
    writeMarkupClipboard(clip, storage)
    expect(storage.map.has(PDF_MARKUP_CLIPBOARD_KEY)).toBe(true)
    resetMarkupClipboardMemory()
    const read = readMarkupClipboard(storage)!
    expect(read).toEqual(clip)

    const target = markupHistory().document
    const pasted = pastedMarkups(
      target,
      read,
      { mode: 'cursor', pageId: 'page-2', point: { x: 50, y: 50 } },
      commandOptions,
    )!
    expect(pasted).toHaveLength(1)
    const [copy] = pasted
    expect(copy.id).not.toBe('a')
    expect(copy.pageId).toBe('page-2')
    expect(copy.locked).toBe(false)
    expect(copy.author).toBe('Ann')
    expect(copy.style).toEqual(source.style)
    expect(copy.comments[0]).toMatchObject({ author: 'Bo', text: 'x' })
    expect(copy.comments[0].id).not.toBe('c1')
    expect((copy.geometry as PdfLineGeometry).start).toEqual({ x: 30, y: 50 })
    expect((copy.geometry as PdfLineGeometry).end).toEqual({ x: 70, y: 50 })
  })

  it('pastes in place and falls back to default status and layer the document lacks', () => {
    const clip = markupClipboard({ documentId: 'other' }, [
      { ...testRectangle('r'), statusId: 'gone', layerId: 'gone' },
    ])!
    const [copy] = pastedMarkups(markupHistory().document, clip, {
      mode: 'in-place',
      pageId: 'page-1',
    })!
    expect(copy.geometry).toEqual(testRectangle().geometry)
    expect(copy.statusId).toBe('none')
    expect(copy.layerId).toBe('markups')
  })

  it('reads nothing from a missing, foreign or broken value; memory remains when storage fails', () => {
    expect(parseMarkupClipboard({ version: 2 })).toBeNull()
    expect(
      parseMarkupClipboard({
        version: 1,
        documentId: 'd',
        pageId: 'p',
        anchor: { x: 0, y: 0 },
        markups: [{ id: 'x', kind: 'blob' }],
      }),
    ).toBeNull()
    const storage = memoryStorage()
    storage.map.set(PDF_MARKUP_CLIPBOARD_KEY, '{not json')
    expect(readMarkupClipboard(storage)).toBeNull()
    const failing: ClipboardStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota')
      },
    }
    writeMarkupClipboard(markupClipboard({ documentId: 'd' }, [testLine('a')])!, failing)
    expect(readMarkupClipboard(failing)?.markups[0].id).toBe('a')
  })
})

describe('Edit commands on markups', () => {
  it('copy then paste at the cursor selects the pasted markups as one step', () => {
    const storage = memoryStorage()
    const { history, selection, input } = editInput([testLine('a')], storage)
    expect(copySelectedMarkups(input())).toBe(CLIPBOARD_REFUSALS.nothingSelected)
    selection.select(['a'])
    expect(copySelectedMarkups(input())).toBeNull()
    expect(
      pasteMarkups(input(), { mode: 'cursor', pageId: 'page-1', point: { x: 100, y: 100 } }),
    ).toBeNull()
    expect(history.document.records.markups).toHaveLength(2)
    expect(selection.get().ids).toEqual([history.document.records.markups[1].id])
    history.undo()
    expect(history.document.records.markups).toHaveLength(1)
  })

  it('pastes past the page edge, and refuses an empty clipboard', () => {
    const storage = memoryStorage()
    const { history, selection, input } = editInput([testLine('a')], storage)
    expect(pasteMarkups(input(), { mode: 'in-place', pageId: 'page-1' })).toBe(
      CLIPBOARD_REFUSALS.empty,
    )
    selection.select(['a'])
    copySelectedMarkups(input())
    // Page 2 is 100 × 100 mm; at its corner the 40 mm line runs off it.
    expect(
      pasteMarkups(input(), { mode: 'cursor', pageId: 'page-2', point: { x: 95, y: 95 } }),
    ).toBeNull()
    expect(history.document.records.markups).toHaveLength(2)
    expect(history.document.records.markups[1].pageId).toBe('page-2')
  })

  it('cut deletes and fills the clipboard; a locked markup refuses the cut and keeps the clipboard', () => {
    const storage = memoryStorage()
    const { history, selection, input } = editInput(
      [testLine('a'), { ...testRectangle('lk'), locked: true }],
      storage,
    )
    selection.select(['a'])
    expect(cutSelectedMarkups(input())).toBeNull()
    expect(history.document.records.markups.map((m) => m.id)).toEqual(['lk'])
    expect(selection.get().ids).toEqual([])
    expect(readMarkupClipboard(storage)?.markups[0].id).toBe('a')
    selection.select(['lk'])
    expect(cutSelectedMarkups(input())).toBe(LOCKED_MARKUP_MESSAGE)
    expect(readMarkupClipboard(storage)?.markups[0].id).toBe('a')
    expect(deleteSelectedMarkups(input())).toBe(LOCKED_MARKUP_MESSAGE)
  })

  it('selects all markups of a page whose layer shows', () => {
    const { history, selection } = editInput(
      [
        testLine('a'),
        { ...testLine('b'), pageId: 'page-2' },
        { ...testRectangle('h'), layerId: 'markups' },
      ],
      null,
    )
    expect(selectAllMarkupsOnPage(history.document, selection, 'page-1')).toBe(2)
    expect(selection.get().ids).toEqual(['a', 'h'])
    expect(
      selectAllMarkupsOnPage(history.document, selection, 'page-1', new Set(['markups'])),
    ).toBe(0)
  })
})
