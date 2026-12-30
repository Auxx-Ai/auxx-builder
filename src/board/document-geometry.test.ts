import { describe, expect, it } from 'vitest'
import {
  BOARD_SCHEMA_VERSION,
  boardDocumentErrors,
  boardSourceDocumentIds,
  createBoardDocument,
  readBoardDocument,
  reviseBoardDocument,
  serializeBoardDocument,
} from './document'
import { applyAffine, multiplyAffine } from '../geometry/affine2'
import {
  boardToPage,
  clipContains,
  clipFrame,
  clipOutline,
  frameCorners,
  movedPlacement,
  pageRegionWithoutTitleBlock,
  pageToBoard,
  rotatedPlacement,
  zoomedPlacement,
} from './geometry'
import type { BoardClip, BoardConnector, BoardItem, BoardRegion } from './model'

const box: BoardRegion = { kind: 'box', box: { x: 100, y: 50, width: 200, height: 100 } }
const clip = (id: string, changes: Partial<BoardClip> = {}): BoardClip => ({
  kind: 'clip',
  id,
  source: { documentId: 'pdf-1', pageId: 'p1', region: box },
  placement: { x: 0, y: 0, rotationDeg: 0, zoom: 1 },
  showMarkups: true,
  ...changes,
})
const connector = (id: string, from: string, to: string): BoardConnector => ({
  kind: 'connector',
  id,
  from: { kind: 'callout', itemId: from, reference: '3/S-501', point: { x: 120, y: 60 } },
  to: { kind: 'side', itemId: to },
  routing: 'straight',
  bends: [],
})
/** A board holding every item kind, every tray shape and a subject: the whole saved shape. */
const fullBoard = () =>
  createBoardDocument({
    name: 'Level 2 pour 3',
    type: 'pour',
    subject: { kind: 'zone', documentId: 'pdf-1', zoneSetId: 'zs', zoneId: 'z3', name: 'Pour 3' },
    items: [
      clip('plan', {
        name: 'Level 2',
        version: { declinedPageId: 'p9' },
        source: {
          documentId: 'pdf-1',
          pageId: 'p1',
          region: {
            kind: 'polygon',
            points: [
              { x: 0, y: 0 },
              { x: 10, y: 0 },
              { x: 10, y: 10 },
            ],
          },
          viewRef: { detail: '1', sheet: 'S-201', title: 'LEVEL 2 PLAN' },
        },
      }),
      clip('detail', { placement: { x: 400, y: 0, rotationDeg: 90, zoom: 2 }, showMarkups: false }),
      connector('c1', 'plan', 'detail'),
      {
        kind: 'connector',
        id: 'c2',
        from: { kind: 'edge', itemId: 'plan', start: { x: 0, y: 0 }, end: { x: 10, y: 0 } },
        to: { kind: 'point', itemId: 'strip', point: { x: 1, y: 2 } },
        routing: 'orthogonal',
        bends: [{ x: 5, y: 5 }],
        label: 'North wall',
        style: { color: '#123456', widthMm: 0.35, dash: 'dashed', endEnd: 'dot' },
        automatic: true,
      },
      {
        kind: 'markup',
        id: 'note',
        markup: {
          id: 'note',
          pageId: 'board',
          kind: 'rectangle',
          geometry: {
            box: { center: { x: 25, y: 10 }, widthMm: 50, heightMm: 20, rotationDeg: 0 },
            cloudy: true,
            arcLengthMm: 10,
          },
          subject: 'Rectangle',
          author: 'Guest',
          statusId: 'none',
          layerId: 'markups',
          comments: [],
          createdAt: '2026-10-21T00:00:00.000Z',
          modifiedAt: '2026-10-21T00:00:00.000Z',
          locked: false,
          style: {
            strokeColor: '#ff0000',
            fillColor: null,
            opacity: 1,
            fillOpacity: 1,
            lineWidthMm: 0.5,
            linePattern: 'solid',
          },
        },
      },
      {
        kind: 'strip',
        id: 'strip',
        clipId: 'plan',
        chain: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 10, y: 10 },
        ],
        closed: false,
        placement: { x: 0, y: -300, rotationDeg: 0, zoom: 1 },
        heightMm: 60,
      },
      {
        kind: 'frame',
        id: 'sheet-1',
        name: 'Sheet 1',
        paper: { widthMm: 841, heightMm: 594 },
        placement: { x: 0, y: 0, rotationDeg: 0 },
        scale: 0.5,
      },
    ] satisfies BoardItem[],
  })

describe('board document (DB-1)', () => {
  it('creates a valid empty Free board with the default settings', () => {
    const board = createBoardDocument({ name: '  Core wall  ' })
    expect(board).toMatchObject({
      name: 'Core wall',
      kind: 'board',
      boardSchemaVersion: BOARD_SCHEMA_VERSION,
      type: 'free',
      parentRevisionId: null,
      items: [],
      settings: { revisions: 'ask' },
    })
    expect(board.settings).not.toHaveProperty('collectDepth')
    expect(boardDocumentErrors(board)).toEqual([])
  })

  it('holds the whole saved shape of every package at version 4', () => {
    const board = fullBoard()
    expect(boardDocumentErrors(board)).toEqual([])
    const read = readBoardDocument(JSON.parse(serializeBoardDocument(board)))
    expect(read).toEqual({ status: 'read', document: board })
    expect(boardSourceDocumentIds(board)).toEqual(['pdf-1'])
  })

  it('refuses a tray and collectDepth at version 4 (BA21: dropped by the upgrade)', () => {
    const board = {
      ...fullBoard(),
      tray: [
        {
          id: 't1',
          parentId: 'plan',
          depth: 1,
          callout: {
            reference: '5/S-502',
            documentId: 'pdf-1',
            pageId: 'p1',
            point: { x: 1, y: 1 },
          },
          target: { documentId: 'pdf-1', pageId: 'p5', region: box },
        },
        {
          id: 't2',
          parentId: 't1',
          depth: 2,
          callout: {
            reference: '9/S-999',
            documentId: 'pdf-1',
            pageId: 'p5',
            point: { x: 2, y: 2 },
          },
          unresolved: 'No sheet S-999 in the set.',
        },
      ],
    }
    expect(boardDocumentErrors(board)).not.toEqual([])
    const depth = fullBoard()
    expect(
      boardDocumentErrors({ ...depth, settings: { ...depth.settings, collectDepth: 2 } }),
    ).not.toEqual([])
  })

  it('refuses the whole board for any invalid part (atomic)', () => {
    const board = fullBoard()
    const cases: [string, unknown][] = [
      ['unknown key', { ...board, extra: 1 }],
      ['unknown item kind', { ...board, items: [{ kind: 'sticker', id: 'x' }] }],
      ['duplicate id', { ...board, items: [clip('a'), clip('a')] }],
      ['missing anchor', { ...board, items: [clip('a'), connector('c', 'a', 'gone')] }],
      ['connector to a connector', { ...board, items: [clip('a'), connector('c', 'a', 'c')] }],
      [
        'zoom out of range',
        { ...board, items: [clip('a', { placement: { x: 0, y: 0, rotationDeg: 0, zoom: 0 } })] },
      ],
      [
        'polygon of two points',
        {
          ...board,
          items: [
            clip('a', {
              source: {
                documentId: 'd',
                pageId: 'p',
                region: {
                  kind: 'polygon',
                  points: [
                    { x: 0, y: 0 },
                    { x: 1, y: 1 },
                  ],
                },
              },
            }),
          ],
        },
      ],
      [
        'bad colour',
        {
          ...board,
          settings: {
            ...board.settings,
            connectorStyle: { ...board.settings.connectorStyle, color: 'red' },
          },
        },
      ],
      ['empty tray', { ...board, tray: [] }],
      [
        'markup off the board page',
        {
          ...board,
          items: board.items.map((item) =>
            item.kind === 'markup' ? { ...item, markup: { ...item.markup, pageId: 'p1' } } : item,
          ),
        },
      ],
      [
        'markup kind a board does not hold',
        {
          ...board,
          items: board.items.map((item) =>
            item.kind === 'markup' ? { ...item, markup: { ...item.markup, kind: 'stamp' } } : item,
          ),
        },
      ],
      [
        'markup id not the item id',
        {
          ...board,
          items: board.items.map((item) =>
            item.kind === 'markup' ? { ...item, markup: { ...item.markup, id: 'other' } } : item,
          ),
        },
      ],
      ['blank name', { ...board, name: ' ' }],
      ['reserved id', { ...board, items: [clip('__proto__')] }],
    ]
    for (const [label, value] of cases)
      expect(readBoardDocument(value), label).toMatchObject({ status: 'refused', code: 'invalid' })
  })

  it('keeps a clip source’s sheetId (PS-11)', () => {
    const withSheet = {
      ...fullBoard(),
      items: [
        clip('c', { source: { sheetId: 'sheet-1', documentId: 'sf-a', pageId: 'p', region: box } }),
      ],
    }
    expect(boardDocumentErrors(withSheet)).toEqual([])
    const again = readBoardDocument(JSON.parse(serializeBoardDocument(withSheet)))
    expect(again.status === 'read' && again.document.items[0]).toMatchObject({
      source: { sheetId: 'sheet-1' },
    })
    expect(
      boardDocumentErrors({
        ...withSheet,
        items: [clip('c', { source: { sheetId: ' ', documentId: 'd', pageId: 'p', region: box } })],
      }),
    ).not.toEqual([])
  })

  it('refuses a newer version as unsupported and a missing one as invalid', () => {
    expect(
      readBoardDocument({ ...fullBoard(), boardSchemaVersion: BOARD_SCHEMA_VERSION + 1 }),
    ).toMatchObject({
      status: 'refused',
      code: 'unsupported',
    })
    for (const version of [undefined, 0, 1.5, '1'])
      expect(readBoardDocument({ ...fullBoard(), boardSchemaVersion: version })).toMatchObject({
        status: 'refused',
        code: 'invalid',
      })
  })

  it('revises as one new revision', () => {
    const board = fullBoard()
    const next = reviseBoardDocument(board, (draft) => {
      draft.items = draft.items.filter((item) => item.kind === 'clip' && item.id === 'detail')
    })
    expect(next.parentRevisionId).toBe(board.revisionId)
    expect(next.revisionId).not.toBe(board.revisionId)
    expect(board.items).toHaveLength(7)
    expect(boardDocumentErrors(next)).toEqual([])
  })
})

describe('clip geometry (DB2, DB4)', () => {
  const close = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    expect(a.x).toBeCloseTo(b.x, 9)
    expect(a.y).toBeCloseTo(b.y, 9)
  }

  it('puts the centre of the region at the placement, at printed size by default', () => {
    const m = pageToBoard(box, { x: 10, y: 20, rotationDeg: 0, zoom: 1 })
    close(applyAffine(m, { x: 200, y: 100 }), { x: 10, y: 20 })
    close(applyAffine(m, { x: 300, y: 150 }), { x: 110, y: 70 })
  })

  it('turns counterclockwise, zooms, and turns by the page rotation (clockwise)', () => {
    const m = pageToBoard(box, { x: 0, y: 0, rotationDeg: 90, zoom: 2 })
    close(applyAffine(m, { x: 300, y: 100 }), { x: 0, y: 200 })
    // A page turned 90° clockwise and a clip turned 90° back show the page unturned.
    const back = pageToBoard(box, { x: 0, y: 0, rotationDeg: 90, zoom: 1 }, 90)
    close(applyAffine(back, { x: 300, y: 100 }), { x: 100, y: 0 })
    expect(clipFrame(box, { x: 0, y: 0, rotationDeg: 0, zoom: 2 }, 90)).toMatchObject({
      width: 200,
      height: 400,
    })
  })

  it('inverts exactly: board to page and back', () => {
    const placement = { x: 37, y: -12, rotationDeg: 33, zoom: 0.4 }
    const there = pageToBoard(box, placement, 270)
    const back = boardToPage(box, placement, 270)
    const both = multiplyAffine(back, there)
    close(applyAffine(both, { x: 123, y: 77 }), { x: 123, y: 77 })
  })

  it('hit-tests boxes and polygons as placed', () => {
    const placement = { x: 0, y: 0, rotationDeg: 45, zoom: 1 }
    expect(clipContains(box, placement, { x: 0, y: 0 })).toBe(true)
    expect(clipContains(box, placement, { x: 99, y: 0 })).toBe(false)
    const triangle: BoardRegion = {
      kind: 'polygon',
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 0, y: 100 },
      ],
    }
    const flat = { x: 0, y: 0, rotationDeg: 0, zoom: 1 }
    expect(clipContains(triangle, flat, { x: -30, y: -30 })).toBe(true)
    expect(clipContains(triangle, flat, { x: 20, y: 20 })).toBe(false)
    expect(clipOutline(triangle, flat)).toHaveLength(3)
  })

  it('moves, turns with a snap and zooms about the opposite corner', () => {
    const placement = { x: 0, y: 0, rotationDeg: 0, zoom: 1 }
    expect(movedPlacement(placement, { x: 5, y: -2 })).toMatchObject({ x: 5, y: -2 })
    expect(rotatedPlacement(placement, { x: 10, y: 0 }, { x: 0, y: 10 }).rotationDeg).toBeCloseTo(
      90,
    )
    expect(rotatedPlacement(placement, { x: 10, y: 0 }, { x: 10, y: 3 }, 15).rotationDeg).toBe(15)
    expect(
      rotatedPlacement(placement, { x: 10, y: 0 }, { x: 10, y: -1 }).rotationDeg,
    ).toBeGreaterThan(350)
    const corners = frameCorners(clipFrame(box, placement))
    const zoomed = zoomedPlacement(placement, corners[0], corners[2], { x: 300, y: 150 })
    expect(zoomed.zoom).toBeCloseTo(2)
    // The anchor corner stays where it was.
    close(frameCorners(clipFrame(box, zoomed))[0], corners[0])
  })

  it('leaves the title block out of a whole-page clip (the larger rest)', () => {
    const page = { widthMm: 841, heightMm: 594 }
    expect(pageRegionWithoutTitleBlock(page, { x: 760, y: 0, width: 81, height: 594 })).toEqual({
      kind: 'box',
      box: { x: 0, y: 0, width: 760, height: 594 },
    })
    expect(pageRegionWithoutTitleBlock(page, { x: 0, y: 0, width: 841, height: 60 })).toEqual({
      kind: 'box',
      box: { x: 0, y: 60, width: 841, height: 534 },
    })
    expect(pageRegionWithoutTitleBlock(page, null)).toEqual({
      kind: 'box',
      box: { x: 0, y: 0, width: 841, height: 594 },
    })
  })
})
