/**
 * `WE-5` contract (WE23, WE30): Apply copies a template family's Extras mark and class record onto
 * the project's folder family, the class with the template's book, as the reader then classes the
 * family's work-item lines by it (`AgentTakeoffConditionInfo.classRecord`).
 */
import { describe, expect, it } from 'vitest'
import { EMPTY_TAKEOFF_TEMPLATE, type TakeoffBookTemplate } from '../../takeoff/contract/template'
import { conditionClassRecord, isExtraCondition } from '../model/condition-family'
import type { PdfTakeoffFolder } from '../model/takeoff'
import { familyOf, fieldMapOf } from './apply-takeoff-template'

const book: TakeoffBookTemplate = {
  bookId: 'book-1',
  bookName: 'Concrete',
  revision: 'r1',
  template: EMPTY_TAKEOFF_TEMPLATE,
}
const fields = fieldMapOf([], 'book-1')

describe('familyOf, the Extras mark and the class record', () => {
  it('copies the class record with the template’s book, by code and id', () => {
    expect(
      familyOf(
        {
          id: 'decks',
          name: 'Decks',
          classRecord: { kind: 'assembly', id: 'a-dk', name: 'A.DK' },
          families: [],
        },
        book,
        fields,
      ),
    ).toEqual({ classRecord: { bookId: 'book-1', assemblyCode: 'A.DK', recordId: 'a-dk' } })
    expect(
      familyOf(
        {
          id: 'joints',
          name: 'Joints',
          classRecord: { kind: 'item', id: 'i-j', name: 'DK.030' },
          families: [],
        },
        book,
        fields,
      )?.classRecord,
    ).toEqual({ bookId: 'book-1', itemCode: 'DK.030', recordId: 'i-j' })
  })

  it('copies the Extras mark, so the family’s conditions read as extras', () => {
    const family = familyOf(
      { id: 'extras', name: 'Extras', extra: true, families: [] },
      book,
      fields,
    )
    expect(family).toEqual({ extra: true })
    const folders: PdfTakeoffFolder[] = [
      {
        id: 'decks',
        name: 'Decks',
        parentId: null,
        order: 0,
        family: { classRecord: { bookId: 'book-1', assemblyCode: 'A.DK' } },
      },
      { id: 'extras', name: 'Extras', parentId: 'decks', order: 0, family },
    ]
    expect(isExtraCondition(folders, { folderId: 'extras' })).toBe(true)
    expect(conditionClassRecord(folders, { folderId: 'extras' })).toEqual({
      bookId: 'book-1',
      assemblyCode: 'A.DK',
    })
  })
})
