/** Guide line and ruler commands. */
import { describe, expect, it } from 'vitest'
import { mirrorAcross, rotationAbout, scaleAbout } from '../../editor/actions/transform'
import { pageClipboard, pastedPagesRequest } from '../clipboard/page-clipboard'
import { createGuideLine, type PdfGuideLine } from '../model/guide-line'
import { SUPERSEDED_PAGE_MESSAGE } from '../model/page-versions'
import { parsePdfDocument, serializePdfDocument } from '../model/serialization'
import {
  addGuideLinesMutation,
  copyGuideLinesMutation,
  copyGuideLinesToPagesMutation,
  deleteGuideLinesMutation,
  flipGuideLinesMutation,
  GUIDE_LINE_ANGLED_MESSAGE,
  LOCKED_GUIDE_LINE_MESSAGE,
  moveGuideLinesMutation,
  setGuideLinePositionMutation,
  setGuideLinesLockedMutation,
  setRulerOriginMutation,
  setRulerUnitsMutation,
  transformGuideLinesMutation,
  updateGuideLinesMutation,
} from './guide-lines'
import { type PdfCommandResult, PdfHistory, runPdfCommand } from './history'
import { deletePagesMutation } from './pages'
import { markupHistory } from './test-fixtures'

const line = (id: string, direction: 'horizontal' | 'vertical', at: number, pageId = 'page-1') =>
  createGuideLine({
    id,
    pageId,
    direction,
    point: direction === 'horizontal' ? { x: 0, y: at } : { x: at, y: 0 },
  })

function withLines(...lines: PdfGuideLine[]): PdfHistory {
  const history = markupHistory()
  if (lines.length)
    expect(runPdfCommand(history, addGuideLinesMutation(lines)).status).toBe('committed')
  return history
}

const lines = (history: PdfHistory) => history.document.records.guideLines ?? []
const refusal = (result: PdfCommandResult) =>
  result.status === 'rejected' ? result.errors.join(' ') : result.status

describe('guide line commands', () => {
  it('creates guide lines in one undo step and refuses a repeated id or unknown page', () => {
    const history = markupHistory()
    let created: string[] = []
    const result = runPdfCommand(
      history,
      addGuideLinesMutation([line('g1', 'horizontal', 40), line('g2', 'vertical', 12)], {
        onCreated: (ids) => (created = ids),
      }),
    )
    expect(result.status).toBe('committed')
    expect(created).toEqual(['g1', 'g2'])
    expect(lines(history).map((item) => item.id)).toEqual(['g1', 'g2'])
    history.undo()
    expect(history.document.records.guideLines).toBeUndefined()
    history.redo()
    expect(
      refusal(runPdfCommand(history, addGuideLinesMutation([line('g1', 'vertical', 3)]))),
    ).toMatch(/already in use/)
    expect(
      refusal(runPdfCommand(history, addGuideLinesMutation([line('g3', 'vertical', 3, 'nope')]))),
    ).toMatch(/page is not in the document/)
    const angled = { ...line('g4', 'horizontal', 3), direction: { angle: 30 } }
    expect(refusal(runPdfCommand(history, addGuideLinesMutation([angled])))).toBe(
      GUIDE_LINE_ANGLED_MESSAGE,
    )
  })

  it('moves by a delta and to a position along the normal', () => {
    const history = withLines(line('h', 'horizontal', 40), line('v', 'vertical', 12))
    runPdfCommand(history, moveGuideLinesMutation(['h', 'v'], { x: 5, y: -10 }))
    expect(lines(history).map((item) => item.point)).toEqual([
      { x: 0, y: 30 },
      { x: 17, y: 0 },
    ])
    runPdfCommand(history, setGuideLinePositionMutation('v', 100))
    expect(lines(history)[1].point).toEqual({ x: 100, y: 0 })
    expect(refusal(runPdfCommand(history, setGuideLinePositionMutation('v', Number.NaN)))).toBe(
      'Type a position.',
    )
    expect(
      refusal(runPdfCommand(history, moveGuideLinesMutation(['gone'], { x: 1, y: 1 }))),
    ).toMatch(/no longer exists/)
  })

  it('copies once or as an array in one step, unlocked, and deletes', () => {
    const history = withLines({ ...line('h', 'horizontal', 10), locked: true, name: 'A' })
    let made: string[] = []
    let n = 0
    const result = runPdfCommand(
      history,
      copyGuideLinesMutation(
        ['h'],
        [1, 2, 3].map((k) => ({ x: 0, y: 20 * k })),
        { newId: () => `c${++n}`, onCreated: (ids) => (made = ids) },
      ),
    )
    expect(result.status).toBe('committed')
    expect(made).toEqual(['c1', 'c2', 'c3'])
    expect(lines(history).map((item) => [item.point.y, item.locked, item.name])).toEqual([
      [10, true, 'A'],
      [30, false, 'A'],
      [50, false, 'A'],
      [70, false, 'A'],
    ])
    history.undo()
    expect(lines(history)).toHaveLength(1)
    history.redo()
    expect(runPdfCommand(history, deleteGuideLinesMutation(['c1', 'c2', 'c3'])).status).toBe(
      'committed',
    )
    expect(lines(history).map((item) => item.id)).toEqual(['h'])
  })

  it('refuses every change of a locked guide line but unlocking', () => {
    const history = withLines({ ...line('h', 'horizontal', 10), locked: true })
    const refused = [
      moveGuideLinesMutation(['h'], { x: 0, y: 1 }),
      setGuideLinePositionMutation('h', 3),
      deleteGuideLinesMutation(['h']),
      updateGuideLinesMutation(['h'], { name: 'B' }),
      transformGuideLinesMutation(['h'], rotationAbout({ x: 0, y: 0 }, Math.PI / 2)),
      flipGuideLinesMutation(['h'], { x: 0, y: 0 }),
    ]
    for (const mutation of refused)
      expect(refusal(runPdfCommand(history, mutation))).toBe(LOCKED_GUIDE_LINE_MESSAGE)
    expect(runPdfCommand(history, setGuideLinesLockedMutation(['h'], false)).status).toBe(
      'committed',
    )
    expect(runPdfCommand(history, deleteGuideLinesMutation(['h'])).status).toBe('committed')
    expect(history.document.records.guideLines).toBeUndefined()
  })

  it('sets name and color, refusing bad values', () => {
    const history = withLines(line('h', 'horizontal', 10))
    runPdfCommand(history, updateGuideLinesMutation(['h'], { name: '  Grid 1 ', color: '#00BCD4' }))
    expect(lines(history)[0]).toMatchObject({ name: 'Grid 1', color: '#00bcd4' })
    runPdfCommand(history, updateGuideLinesMutation(['h'], { name: '', color: null }))
    expect(lines(history)[0]).toMatchObject({ name: null, color: null })
    expect(
      refusal(runPdfCommand(history, updateGuideLinesMutation(['h'], { color: 'cyan' }))),
    ).toMatch(/#rrggbb/)
  })

  it('rotates in quarter turns, mirrors, flips, and refuses angled or scaled results', () => {
    const history = withLines(line('h', 'horizontal', 40))
    runPdfCommand(
      history,
      transformGuideLinesMutation(['h'], rotationAbout({ x: 10, y: 10 }, Math.PI / 2)),
    )
    expect(lines(history)[0]).toMatchObject({ direction: 'vertical', point: { x: -20, y: 0 } })
    runPdfCommand(
      history,
      transformGuideLinesMutation(['h'], mirrorAcross({ x: 0, y: 0 }, Math.PI / 2)),
    )
    expect(lines(history)[0]).toMatchObject({ direction: 'vertical', point: { x: 20, y: 0 } })
    runPdfCommand(history, flipGuideLinesMutation(['h'], { x: 99, y: 60 }))
    expect(lines(history)[0]).toMatchObject({ direction: 'horizontal', point: { x: 0, y: 60 } })
    expect(
      refusal(
        runPdfCommand(
          history,
          transformGuideLinesMutation(['h'], rotationAbout({ x: 0, y: 0 }, 0.3)),
        ),
      ),
    ).toBe(GUIDE_LINE_ANGLED_MESSAGE)
    expect(
      refusal(
        runPdfCommand(history, transformGuideLinesMutation(['h'], scaleAbout({ x: 0, y: 0 }, 2))),
      ),
    ).toMatch(/not scaled/)
  })

  it('copies guide lines to other pages at the same place, once', () => {
    const history = withLines(line('h', 'horizontal', 40), line('v', 'vertical', 12))
    let made: string[] = []
    runPdfCommand(
      history,
      copyGuideLinesToPagesMutation(['h', 'v'], ['page-2'], { onCreated: (ids) => (made = ids) }),
    )
    expect(made).toHaveLength(2)
    expect(lines(history).filter((item) => item.pageId === 'page-2')).toHaveLength(2)
    expect(runPdfCommand(history, copyGuideLinesToPagesMutation(['h'], ['page-2'])).status).toBe(
      'no-change',
    )
    expect(refusal(runPdfCommand(history, copyGuideLinesToPagesMutation(['h'], [])))).toMatch(
      /Choose the pages/,
    )
  })

  it('sets and resets the ruler origin and units per page, undoably', () => {
    const history = markupHistory()
    runPdfCommand(history, setRulerOriginMutation('page-1', { x: 10, y: 287 }))
    runPdfCommand(history, setRulerUnitsMutation(['page-1', 'page-2'], 'paper'))
    expect(history.document.pages.map((page) => [page.rulerOrigin, page.rulerUnits])).toEqual([
      [{ x: 10, y: 287 }, 'paper'],
      [undefined, 'paper'],
    ])
    runPdfCommand(history, setRulerOriginMutation('page-1', null))
    runPdfCommand(history, setRulerUnitsMutation(['page-2'], null))
    expect('rulerOrigin' in history.document.pages[0]).toBe(false)
    expect('rulerUnits' in history.document.pages[1]).toBe(false)
    history.undo()
    history.undo()
    expect(history.document.pages[0].rulerOrigin).toEqual({ x: 10, y: 287 })
    expect(
      refusal(runPdfCommand(history, setRulerUnitsMutation(['page-1'], 'feet' as never))),
    ).toMatch(/real or paper/)
    const back = parsePdfDocument(serializePdfDocument(history.document))
    expect(back.status === 'ok' && back.document.pages[0].rulerOrigin).toEqual({ x: 10, y: 287 })
  })

  it('refuses guide lines on an earlier page version', () => {
    const document = structuredClone(markupHistory().document)
    const old = { ...document.pages[1], id: 'page-old', sourceIndex: 1, supersededBy: 'page-2' }
    document.pages[1] = { ...document.pages[1], previousVersionId: 'page-old' }
    document.source.pageCount = 3
    document.pages[1].sourceIndex = 2
    document.pageVersions = [old]
    document.records.guideLines = [line('h', 'horizontal', 10, 'page-old')]
    const history = new PdfHistory(document)
    expect(refusal(runPdfCommand(history, moveGuideLinesMutation(['h'], { x: 0, y: 1 })))).toBe(
      SUPERSEDED_PAGE_MESSAGE,
    )
    expect(
      refusal(
        runPdfCommand(history, addGuideLinesMutation([line('n', 'vertical', 1, 'page-old')])),
      ),
    ).toBe(SUPERSEDED_PAGE_MESSAGE)
  })

  it('goes with deleted pages and comes with copied pages', () => {
    const history = withLines(line('h', 'horizontal', 40), line('v', 'vertical', 12, 'page-2'))
    const clipboard = pageClipboard(history.document, ['page-2'])!
    expect(clipboard.guideLines?.map((item) => item.id)).toEqual(['v'])
    const request = pastedPagesRequest(history.document, clipboard, 'self')
    const pasted = request.guideLines(['page-9'])
    expect(pasted).toHaveLength(1)
    expect(pasted[0]).toMatchObject({ pageId: 'page-9', point: { x: 12, y: 0 } })
    expect(pasted[0].id).not.toBe('v')
    runPdfCommand(history, deletePagesMutation(['page-2']))
    expect(lines(history).map((item) => item.id)).toEqual(['h'])
    runPdfCommand(history, deleteGuideLinesMutation(['h']))
    expect(history.document.records.guideLines).toBeUndefined()
  })
})
