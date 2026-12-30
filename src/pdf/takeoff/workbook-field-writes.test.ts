/**
 * A field cell of the workbook written by hand: what a typed cell holds, what is refused before
 * anything runs, and a family's hidden columns. The write itself is stream F's
 * `setFieldValueMutation`, held by its own tests.
 */
import { describe, expect, it } from 'vitest'
import type { TakeoffCellWrite } from '../../takeoff/contract/write-port'
import type { PdfDocument } from '../model/document'
import { type PdfField, REPEAT_FIELD } from '../model/field'
import { cellMutation, fieldWriteValue, setFolderHiddenFieldsMutation } from './workbook-writes'

const field = (more: Partial<PdfField>): PdfField => ({
  id: 'f',
  name: 'Field',
  kind: 'choice',
  order: 0,
  ...more,
})

describe('what a typed field cell holds', () => {
  it('takes a choice’s name, several joined by commas, and clears on null', () => {
    expect(fieldWriteValue(field({}), ' Podium ')).toBe('Podium')
    expect(fieldWriteValue(field({ several: 'copies' }), 'L3, L4,')).toEqual(['L3', 'L4'])
    expect(fieldWriteValue(field({}), null)).toBeNull()
    expect(fieldWriteValue(field({}), 3)).toMatchObject({ code: 'invalid' })
  })

  it('takes a number, a length of 0 or more, and Repeat above 0', () => {
    expect(fieldWriteValue(field({ kind: 'length' }), 3048)).toBe(3048)
    expect(fieldWriteValue(field({ kind: 'length' }), -1)).toMatchObject({ code: 'invalid' })
    expect(fieldWriteValue(field({ kind: 'number' }), 'tall')).toMatchObject({ code: 'invalid' })
    expect(fieldWriteValue(REPEAT_FIELD, 9)).toBe(9)
    expect(fieldWriteValue(REPEAT_FIELD, 0)).toMatchObject({ code: 'invalid' })
  })

  it('takes yes or no', () => {
    expect(fieldWriteValue(field({ kind: 'boolean' }), true)).toBe(true)
    expect(fieldWriteValue(field({ kind: 'boolean' }), 'No')).toBe(false)
    expect(fieldWriteValue(field({ kind: 'boolean' }), 'maybe')).toMatchObject({ code: 'invalid' })
  })
})

describe('a field cell of a measured row', () => {
  const cell = (fieldId: string): TakeoffCellWrite => ({
    row: {
      id: 'markup:d:m',
      projectId: 'p',
      source: {
        kind: 'measured',
        scope: { id: 'd', kind: 'document' },
        markupId: 'm',
        pageId: 'page',
        zones: [],
      },
    },
    field: { kind: 'field', fieldId },
    value: 3,
  })

  it('refuses a measure: the drawing gives it (F3)', () => {
    expect(cellMutation(cell('measure:area'))).toMatchObject({ code: 'invalid' })
  })
})

describe('a family’s hidden field columns (F20)', () => {
  const document = () =>
    ({
      records: {
        takeoffFolders: [{ id: 'walls', name: 'Walls', parentId: null, order: 0 }],
      },
    }) as unknown as PdfDocument

  it('saves the fields hidden, and none when it shows them all', () => {
    const held = document()
    setFolderHiddenFieldsMutation('walls', ['mix', 'mix', 'measure:area'])(held, held)
    expect(held.records.takeoffFolders[0].hiddenFields).toEqual(['mix'])
    setFolderHiddenFieldsMutation('walls', [])(held, held)
    expect(held.records.takeoffFolders[0].hiddenFields).toBeUndefined()
  })

  it('refuses a family no longer there', () => {
    const held = document()
    expect(() => setFolderHiddenFieldsMutation('gone', ['mix'])(held, held)).toThrow()
  })
})
