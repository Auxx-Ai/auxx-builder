/** A press's reach on the selected object's edges. */
import { describe, expect, it } from 'vitest'
import { TOUCH_POINTER } from '../../config/editor-policy'
import type { PdfDocument } from '../model/document'
import type { PdfEdgeTagMarkup } from '../model/edge-tags'
import { edgePickAt, edgePickReachPx, pressKeptTarget, pressOnPickableEdge } from './edge-picking'

const area = {
  id: 'area',
  kind: 'measure-area',
  layerId: 'layer',
  pageId: 'page-1',
  geometry: {
    loops: [
      [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
        { x: 0, y: 100 },
      ],
    ],
  },
} as unknown as PdfEdgeTagMarkup
const document = { records: { markups: [area] } } as unknown as PdfDocument
const NO_LAYERS = new Set<string>()

describe('edgePickReachPx', () => {
  it('is 22 px for a finger, 5 px for a mouse and a pen', () => {
    expect(TOUCH_POINTER.cursorFaceTolerancePx).toBe(22)
    expect(edgePickReachPx('touch')).toBe(22)
    expect(edgePickReachPx('mouse')).toBe(5)
    expect(edgePickReachPx('pen')).toBe(5)
    expect(edgePickReachPx(undefined)).toBe(5)
  })
})

describe('pressKeptTarget (ET8, owner, November 5)', () => {
  it('a press on the markup already selected may pick', () => {
    expect(pressKeptTarget('area', 'area')).toBe(true)
  })

  it('a press that switched to another markup only selects it', () => {
    expect(pressKeptTarget('area', 'other')).toBe(false)
  })

  it('a press that began with nothing to pick only selects', () => {
    expect(pressKeptTarget(null, 'area')).toBe(false)
    expect(pressKeptTarget(null, null)).toBe(false)
  })

  it('a press whose target went picks nothing', () => {
    expect(pressKeptTarget('area', null)).toBe(false)
  })
})

describe('edgePickAt', () => {
  it('a mouse reaches 5 px from an edge, and no further', () => {
    expect(edgePickAt(area, { x: 50, y: -5 }, 1, 'mouse')).toEqual({ loop: 0, index: 0 })
    expect(edgePickAt(area, { x: 50, y: -6 }, 1, 'mouse')).toBeNull()
  })

  it('a finger reaches 22 px from an edge, and no further', () => {
    expect(edgePickAt(area, { x: 50, y: -22 }, 1, 'touch')).toEqual({ loop: 0, index: 0 })
    expect(edgePickAt(area, { x: 50, y: -23 }, 1, 'touch')).toBeNull()
  })

  it('reads the reach in screen px, at any zoom', () => {
    expect(edgePickAt(area, { x: 50, y: -44 }, 2, 'touch')).toEqual({ loop: 0, index: 0 })
    expect(edgePickAt(area, { x: 50, y: -45 }, 2, 'touch')).toBeNull()
  })

  it('takes the nearest of the edges a finger reaches', () => {
    expect(edgePickAt(area, { x: 10, y: 12 }, 1, 'touch')).toEqual({ loop: 0, index: 3 })
    expect(edgePickAt(area, { x: 12, y: 10 }, 1, 'touch')).toEqual({ loop: 0, index: 0 })
  })
})

describe('pressOnPickableEdge', () => {
  const at = { x: 50, y: -15 }

  it('reaches further for a finger only', () => {
    expect(pressOnPickableEdge(document, ['area'], NO_LAYERS, at, 1, 'touch')).toBe(true)
    expect(pressOnPickableEdge(document, ['area'], NO_LAYERS, at, 1, 'mouse')).toBe(false)
    expect(pressOnPickableEdge(document, ['area'], NO_LAYERS, at, 1)).toBe(false)
  })

  it('takes only the one selected object, on a shown layer', () => {
    expect(pressOnPickableEdge(document, [], NO_LAYERS, at, 1, 'touch')).toBe(false)
    expect(pressOnPickableEdge(document, ['area', 'b'], NO_LAYERS, at, 1, 'touch')).toBe(false)
    expect(pressOnPickableEdge(document, ['area'], new Set(['layer']), at, 1, 'touch')).toBe(false)
  })
})
