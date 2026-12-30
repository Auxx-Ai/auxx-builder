/**
 * A linked item across a seam in a project, whose sheets are separate sheet files: one undo step
 * across the files, nothing half applied, each piece stored on its own sheet, and a piece on a
 * sheet not loaded never left behind.
 */
import { describe, expect, it } from 'vitest'
import { addMarkupsMutation, deleteMarkupsMutation } from '../commands/markups'
import { setMeasurementsTypeMutation } from '../commands/measurement-types'
import { seamCutMutation, SEAM_REFUSALS, seamRecutMutation } from '../commands/seam-items'
import { setMarkupGeometriesMutation } from '../commands/markups'
import { runAfterLoading } from './run-loading'
import { createMeasurementMarkup } from '../model/factory'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import { type SeamCell, type SeamFrame } from '../takeoff/seam-cut'
import { projectFixture, SHEETS } from './project-test-fixtures'

const T0 = '2026-10-31T00:00:00.000Z'

const cell = (key: string, pageId: string, minX: number, shift: number): SeamCell => ({
  key,
  documentId: 'd',
  pageId,
  sheetNumber: pageId,
  polygon: [
    { x: minX, y: 0 },
    { x: minX + 100, y: 0 },
    { x: minX + 100, y: 100 },
    { x: minX, y: 100 },
  ],
  holes: [],
  toGrid: (p) => ({ x: p.x + shift, y: p.y }),
  toPage: (p) => ({ x: p.x - shift, y: p.y }),
})

/** Page 1 (sheet A) left of grid x 100, page 2 (sheet S) right of it. */
const frame: SeamFrame = {
  groupId: 'g',
  activeKey: 'a',
  cells: [cell('a', 'page-1', 0, 0), cell('b', 'page-2', 100, 100)],
}

const area = (document: PdfDocument, id = 'drawn') =>
  createMeasurementMarkup(
    document,
    {
      kind: 'measure-area',
      pageId: 'page-1',
      author: 'Ann',
      at: T0,
      geometry: {
        loops: [
          [
            { x: 60, y: 10 },
            { x: 160, y: 10 },
            { x: 160, y: 50 },
            { x: 60, y: 50 },
          ],
        ],
      },
    },
    () => id,
  ) as PdfMarkup

async function opened(load: readonly string[] = [SHEETS.a, SHEETS.s, SHEETS.m]) {
  const fixture = await projectFixture()
  const store = fixture.open()
  await store.ready
  await store.load(load)
  return { ...fixture, store }
}

/** What a new store reads from storage of one sheet alone. */
async function reopenedOn(fixture: Awaited<ReturnType<typeof opened>>, sheetId: string) {
  const store = fixture.open()
  await store.ready
  await store.load([sheetId])
  return store.viewOf()
}

const pieces = (document: PdfDocument) =>
  document.records.markups.filter((markup) => markup.seamItemId)

const cut = (document: PdfDocument, on: SeamFrame = frame) => {
  let n = 0
  return seamCutMutation(addMarkupsMutation([area(document)]), on, {
    now: T0,
    newId: () => `piece-${++n}`,
  })
}

describe('a shape across two sheet files', () => {
  it('is one undo step, and undo and redo take every piece together', async () => {
    const { store } = await opened()
    const before = store.viewOf().records.markups.length
    expect(store.run(cut(store.viewOf())).status).toBe('committed')
    expect(pieces(store.viewOf()).map((piece) => piece.pageId)).toEqual(['page-1', 'page-2'])
    expect(store.undo()).toBe(true)
    expect(pieces(store.viewOf())).toEqual([])
    expect(store.viewOf().records.markups).toHaveLength(before)
    expect(store.canUndo).toBe(false)
    expect(store.redo()).toBe(true)
    expect(pieces(store.viewOf())).toHaveLength(2)
  })

  it('stores each piece in its own sheet’s file', async () => {
    const fixture = await opened()
    const { store } = fixture
    store.run(cut(store.viewOf()))
    expect([...store.dirty().sheets].sort()).toEqual([SHEETS.a, SHEETS.s].sort())
    await store.flush()
    const again = await reopenedOn(fixture, SHEETS.s)
    expect(pieces(again).map((piece) => piece.pageId)).toEqual(['page-2'])
  })

  it('applies nothing when one sheet refuses', async () => {
    const { store } = await opened()
    const away: SeamFrame = {
      ...frame,
      cells: [frame.cells[0], { ...frame.cells[1], pageId: 'page-nowhere', sheetNumber: 'S-9' }],
    }
    const result = store.run(cut(store.viewOf(), away))
    expect(result).toMatchObject({ status: 'rejected', errors: [SEAM_REFUSALS.notHere('S-9')] })
    expect(pieces(store.viewOf())).toEqual([])
    expect(store.dirty().sheets).toEqual([])
  })

  it('applies nothing when a sheet is not loaded', async () => {
    const { store } = await opened([SHEETS.a])
    const result = store.run(cut(store.viewOf()))
    expect(result.status).toBe('rejected')
    expect(pieces(store.viewOf())).toEqual([])
  })
})

describe('a piece on a sheet not loaded', () => {
  /** Two pieces saved, the store reopened with only the first sheet loaded. */
  async function savedThenOne() {
    const fixture = await projectFixture()
    const first = fixture.open()
    await first.ready
    await first.load([SHEETS.a, SHEETS.s])
    first.run(cut(first.viewOf()))
    await first.flush()
    const store = fixture.open()
    await store.ready
    await store.load([SHEETS.a])
    return store
  }

  it('is never left behind by a delete: the run loads its sheet, then takes both', async () => {
    const store = await savedThenOne()
    const [piece] = pieces(store.viewOf())
    const mutate = deleteMarkupsMutation([piece.id])
    const refused = store.run(mutate)
    expect(refused.status).toBe('rejected')
    expect(pieces(store.viewOf())).toHaveLength(1)
    const reach = store.unloadedReach(mutate)
    expect(reach).toHaveLength(1)
    const done = await runAfterLoading(store, mutate, refused)
    expect(done.status).toBe('committed')
    expect(pieces(store.viewOf())).toEqual([])
    expect(store.undo()).toBe(true)
    expect(pieces(store.viewOf())).toHaveLength(2)
  })

  it('is never left behind by a move to a condition or a recut', async () => {
    const store = await savedThenOne()
    const [piece] = pieces(store.viewOf()) as PdfMeasurementMarkup[]
    const other = store
      .viewOf()
      .records.measurementTypes.find(
        (type) => type.kind === 'measure-area' && type.id !== piece.typeId,
      )
    if (other)
      expect(store.run(setMeasurementsTypeMutation([piece.id], other.id)).status).toBe('rejected')
    const edit = setMarkupGeometriesMutation([
      {
        id: piece.id,
        geometry: { loops: (piece.geometry as { loops: unknown[][] }).loops },
      } as never,
    ])
    const moved = setMarkupGeometriesMutation([
      {
        id: piece.id,
        geometry: {
          loops: [
            [
              { x: 30, y: 10 },
              { x: 100, y: 10, seamEdge: true },
              { x: 100, y: 50 },
              { x: 30, y: 50 },
            ],
          ],
        },
      } as never,
    ])
    expect(store.run(edit).status).not.toBe('rejected')
    expect(store.run(seamRecutMutation(moved, frame)).status).toBe('rejected')
  })
})
