import { describe, expect, it } from 'vitest'
import { type DragPayload, dropRowAt, leftRow, sessionDropTarget } from './drag-session'

const payload: DragPayload = { type: 'pdf-markups', ids: ['m1', 'm2'] }

/** An element inside a drop row with these attributes (or none). */
const inRow = (attributes: Record<string, string> | null) =>
  ({
    closest: () =>
      attributes ? { getAttribute: (name: string) => attributes[name] ?? null } : null,
  }) as unknown as Element

describe('drag session targeting', () => {
  const targets = new Map([
    [
      'conditions',
      {
        type: 'pdf-markups',
        accepts: (id: string, dragged: DragPayload) =>
          id === 'folder' ? 'A folder takes no objects.' : dragged.ids.length ? null : 'Nothing.',
      },
    ],
    ['pages', { type: 'pdf-pages', accepts: () => null }],
  ])

  it('reads the drop row of the element under the pointer', () => {
    expect(dropRowAt(inRow({ 'data-drop-row': 'conditions', 'data-drop-row-id': 'c1' }))).toEqual({
      key: 'conditions',
      id: 'c1',
    })
    expect(dropRowAt(inRow(null))).toBeNull()
    expect(dropRowAt(null)).toBeNull()
  })

  it('accepts on a row of a target that takes the payload type', () => {
    expect(sessionDropTarget({ key: 'conditions', id: 'c1' }, payload, targets)).toEqual({
      key: 'conditions',
      id: 'c1',
      refusal: null,
    })
  })

  it("gives a refusing row's reason", () => {
    expect(sessionDropTarget({ key: 'conditions', id: 'folder' }, payload, targets)).toEqual({
      key: 'conditions',
      id: 'folder',
      refusal: 'A folder takes no objects.',
    })
  })

  it('passes over rows of another type, unknown targets and no row', () => {
    expect(sessionDropTarget({ key: 'pages', id: 'p1' }, payload, targets)).toBeNull()
    expect(sessionDropTarget({ key: 'gone', id: 'c1' }, payload, targets)).toBeNull()
    expect(sessionDropTarget(null, payload, targets)).toBeNull()
  })
})

describe('a target that follows the pointer', () => {
  const sheet = { key: 'surfaces', id: 'tile-1', refusal: null }

  it('leaves an accepting row for another row, a refusing row or no row', () => {
    expect(leftRow(sheet, { ...sheet, id: 'tile-2' })).toBe(sheet)
    expect(leftRow(sheet, { ...sheet, refusal: 'Drop the view on a sheet.' })).toBe(sheet)
    expect(leftRow(sheet, null)).toBe(sheet)
  })

  it('stays on the row while the pointer moves over it', () => {
    expect(leftRow(sheet, { ...sheet })).toBeNull()
  })

  it('never leaves a row it did not follow (a refusal or none)', () => {
    expect(leftRow({ ...sheet, refusal: 'No.' }, null)).toBeNull()
    expect(leftRow(null, sheet)).toBeNull()
  })
})
