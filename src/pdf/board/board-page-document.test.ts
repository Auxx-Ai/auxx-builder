/**
 * The board page document and the runner from PDF commands to board edits.
 */
import { describe, expect, it } from 'vitest'
import { createBoardDocument } from '../../board/document'
import type { BoardClip, BoardItem, BoardMarkupItem } from '../../board/model'
import {
  addMarkupsMutation,
  deleteMarkupsMutation,
  updateMarkupsMutation,
} from '../commands/markups'
import { clonePdfDocument } from '../model/document'
import { annotationWithText, newAnnotation } from './annotations'
import {
  BOARD_MARKUP_COMMAND_MESSAGES,
  BOARD_PAGE,
  boardPageDocument,
  boardRunCommand,
  diffBoardMarkups,
  runBoardMarkupCommand,
} from './board-page-document'
import { BoardStore } from './board-store'
import { clipOf } from './edits'
import { itemMarkup } from './markups'

const NOW = '2026-10-21T00:00:00.000Z'
const clip = (id: string, x = 0): BoardClip =>
  clipOf(
    {
      source: {
        documentId: 'pdf-1',
        pageId: 'p1',
        region: { kind: 'box', box: { x: 0, y: 0, width: 100, height: 50 } },
      },
      at: { x, y: 0 },
    },
    id,
  )
const rectangle = (id: string, x = 10) =>
  newAnnotation('rectangle', { x, y: 10 }, { x: x + 40, y: 30 }, id, NOW) as BoardMarkupItem
const text = (id: string, words: string) =>
  annotationWithText(newAnnotation('text', { x: 0, y: 100 }, { x: 0, y: 100 }, id, NOW)!, words)
const storeOf = (items: BoardItem[]) =>
  new BoardStore(createBoardDocument({ name: 'Pour 3', items }), {
    saveBoard: async (document) => document,
  })

describe('the board page document (BA3)', () => {
  it('is one page sized to the content plus the margin, with the board’s markups', () => {
    const board = createBoardDocument({
      name: 'Pour 3',
      items: [clip('c1', 300), rectangle('r1'), rectangle('r2', 100)],
    })
    const document = boardPageDocument(board)
    expect(document.pages).toHaveLength(1)
    const [page] = document.pages
    expect(page).toMatchObject({ id: 'board', rotation: 0, sourceIndex: 0 })
    // The clip reaches x 350 and y 25; the markups y 30 (and their pens a little more).
    expect(page.widthMm).toBeCloseTo(350 + BOARD_PAGE.marginMm, 6)
    expect(page.heightMm).toBe(BOARD_PAGE.minSideMm)
    expect(document.records.markups.map((markup) => markup.id)).toEqual(['r1', 'r2'])
    // The same markup objects, no copies; no source bytes; the default layer and statuses.
    expect(document.records.markups[0]).toBe(itemMarkup(board.items[1] as BoardMarkupItem))
    expect(document.source).toMatchObject({ byteLength: 0, pageCount: 1 })
    expect(document.layers.map((layer) => layer.id)).toEqual(['markups'])
    expect(document.markupStatuses.map((status) => status.id)).toContain('none')
    expect(document.records.groups).toEqual([])
    expect(document.records.calibrations).toEqual([])
  })

  it('is cached per board revision', () => {
    const store = storeOf([rectangle('r1')])
    const first = boardPageDocument(store.document)
    expect(boardPageDocument(store.document)).toBe(first)
    runBoardMarkupCommand(store, 'Delete', deleteMarkupsMutation(['r1']))
    expect(boardPageDocument(store.document)).not.toBe(first)
    expect(boardPageDocument(store.document).records.markups).toEqual([])
  })

  it('is a page of an empty board too', () => {
    const page = boardPageDocument(createBoardDocument({ name: 'Empty' })).pages[0]
    expect(page.widthMm).toBe(BOARD_PAGE.minSideMm)
    expect(page.heightMm).toBe(BOARD_PAGE.minSideMm)
  })
})

describe('runBoardMarkupCommand (BA4)', () => {
  it('adds, edits and deletes markups as one board undo step each, clips kept in place', () => {
    const store = storeOf([rectangle('r1'), clip('c1', 300), rectangle('r2', 100)])
    const added = itemMarkup(text('t1', 'Pour 3'))
    expect(runBoardMarkupCommand(store, 'Add text box', addMarkupsMutation([added]))).toMatchObject(
      { status: 'committed' },
    )
    expect(store.document.items.map((item) => item.id)).toEqual(['r1', 'c1', 'r2', 't1'])
    expect(store.steps.list.map((step) => step.label)).toEqual(['Add text box'])

    const edit = updateMarkupsMutation(['r1', 'r2'], { style: { strokeColor: '#0000ff' } })
    const edited = runBoardMarkupCommand(store, 'Line color', edit)
    expect(edited.status).toBe('committed')
    if (edited.status === 'committed')
      expect(edited.document).toBe(boardPageDocument(store.document))
    const colors = store.document.items.flatMap((item) =>
      item.kind === 'markup' ? [itemMarkup(item).style.strokeColor] : [],
    )
    expect(colors).toEqual(['#0000ff', '#0000ff', null])

    runBoardMarkupCommand(store, 'Delete', deleteMarkupsMutation(['r1', 't1']))
    expect(store.document.items.map((item) => item.id)).toEqual(['c1', 'r2'])
    expect(store.steps.list.map((step) => step.label)).toEqual([
      'Add text box',
      'Line color',
      'Delete',
    ])
    // Each is one step: Undo brings back both deleted markups at once, then the old colours.
    expect(store.undo()).toBe(true)
    expect(store.document.items.map((item) => item.id)).toEqual(['r1', 'c1', 'r2', 't1'])
    expect(store.undo()).toBe(true)
    expect(itemMarkup(store.document.items[0] as BoardMarkupItem).style.strokeColor).toBe('#ff0000')
    expect(store.undo()).toBe(true)
    expect(store.document.items.map((item) => item.id)).toEqual(['r1', 'c1', 'r2'])
  })

  it('follows a new draw order in the markups’ slots', () => {
    const store = storeOf([rectangle('r1'), clip('c1', 300), rectangle('r2', 100)])
    runBoardMarkupCommand(store, 'Bring to front', (candidate) => {
      candidate.records.markups.reverse()
    })
    expect(store.document.items.map((item) => item.id)).toEqual(['r2', 'c1', 'r1'])
  })

  it('changes nothing and makes no step when the mutation changes nothing', () => {
    const store = storeOf([rectangle('r1')])
    const before = store.document
    expect(runBoardMarkupCommand(store, 'Nothing', () => {})).toEqual({ status: 'no-change' })
    expect(store.document).toBe(before)
    expect(store.steps.list).toEqual([])
  })

  it('refuses a change to anything but markups, a markup off the board, a kind it has not', () => {
    const store = storeOf([rectangle('r1')])
    const before = store.document
    const refusals = [
      runBoardMarkupCommand(store, 'Page', (candidate) => {
        candidate.pages[0].widthMm += 10
      }),
      runBoardMarkupCommand(store, 'Layer', (candidate) => {
        candidate.layers.push({ id: 'l2', name: 'Two', visible: true })
      }),
      runBoardMarkupCommand(store, 'Group', (candidate) => {
        candidate.records.groups.push({ id: 'g', pageId: 'board', name: 'G' } as never)
      }),
    ]
    for (const result of refusals)
      expect(result).toEqual({
        status: 'rejected',
        errors: [BOARD_MARKUP_COMMAND_MESSAGES.notMarkups],
      })
    expect(
      runBoardMarkupCommand(store, 'Move', (candidate) => {
        candidate.records.markups[0].pageId = 'p1'
      }),
    ).toEqual({ status: 'rejected', errors: [BOARD_MARKUP_COMMAND_MESSAGES.notOnBoard] })
    const note = {
      ...itemMarkup(rectangle('n1')),
      kind: 'note',
      geometry: { anchor: { x: 0, y: 0 }, text: 'Hi' },
    }
    expect(
      runBoardMarkupCommand(store, 'Note', (candidate) => {
        candidate.records.markups.push(note as never)
      }),
    ).toEqual({ status: 'rejected', errors: [BOARD_MARKUP_COMMAND_MESSAGES.kind] })
    // A command that refuses (a locked markup) answers with its message.
    expect(
      runBoardMarkupCommand(store, 'Delete', () => {
        throw new Error('The markup is locked.')
      }),
    ).toEqual({ status: 'rejected', errors: ['The markup is locked.'] })
    // A markup the PDF's validation refuses is refused by the store (a status on a board).
    const status = runBoardMarkupCommand(
      store,
      'Status',
      updateMarkupsMutation(['r1'], { statusId: 'accepted' }),
    )
    expect(status.status).toBe('rejected')
    expect(store.document).toBe(before)
    expect(store.steps.list).toEqual([])
  })

  it('works on a copy: the cached page document is never changed', () => {
    const store = storeOf([rectangle('r1')])
    const page = boardPageDocument(store.document)
    const snapshot = clonePdfDocument(page)
    runBoardMarkupCommand(store, 'Delete', deleteMarkupsMutation(['r1']))
    expect(page).toEqual(snapshot)
  })

  it('is the inspector’s PdfRunCommand through boardRunCommand', () => {
    const store = storeOf([rectangle('r1')])
    const run = boardRunCommand(store)
    expect(run(updateMarkupsMutation(['r1'], { style: { lineWidthMm: 1 } }))).toBeNull()
    expect(itemMarkup(store.document.items[0] as BoardMarkupItem).style.lineWidthMm).toBe(1)
    expect(
      run((candidate) => {
        candidate.pages = []
      }),
    ).toBe(BOARD_MARKUP_COMMAND_MESSAGES.notMarkups)
  })
})

describe('diffBoardMarkups', () => {
  it('tells added, changed, removed and reordered markups apart', () => {
    const [a, b, c] = ['a', 'b', 'c'].map((id) => itemMarkup(rectangle(id)))
    const b2 = { ...structuredClone(b), locked: true }
    const diff = diffBoardMarkups([a, b, c], [b2, a, itemMarkup(rectangle('d'))])
    expect(diff.added.map((markup) => markup.id)).toEqual(['d'])
    expect(diff.changed.map((markup) => markup.id)).toEqual(['b'])
    expect(diff.removed).toEqual(['c'])
    expect(diff.reordered).toBe(true)
    // A deep copy that is equal is no change.
    expect(diffBoardMarkups([a], [structuredClone(a)])).toMatchObject({
      added: [],
      changed: [],
      removed: [],
      reordered: false,
    })
  })
})
