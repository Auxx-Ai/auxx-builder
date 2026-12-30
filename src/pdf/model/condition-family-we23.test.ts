/**
 * WE23: a condition's family is its nearest family folder, an Extra is a family marked so (or a
 * hosted condition), and Unsorted is a condition in no family. With WE30's class record, read up
 * the folders as the nearest giving one.
 */
import { describe, expect, it } from 'vitest'
import {
  conditionClassRecord,
  conditionFamilyFolder,
  familyGivesValues,
  isExtraCondition,
  isExtrasFamily,
  isFamilyFolder,
  isUnsortedCondition,
  isUsedByFamily,
  topFamilyFolder,
} from './condition-family'
import type { PdfTakeoffFolder } from './takeoff'

const pricing = { bookId: 'b', assemblyCode: 'A.DK' }
const deckClass = { bookId: 'b', assemblyCode: 'A.DK', recordId: 'a-dk' }
const ptClass = { bookId: 'b', itemCode: 'PT.1' }

const folder = (
  id: string,
  parentId: string | null,
  family?: PdfTakeoffFolder['family'],
): PdfTakeoffFolder => ({ id, name: id, parentId, order: 0, ...(family ? { family } : {}) })

const folders: PdfTakeoffFolder[] = [
  // A template's group: Drawn as only, or nothing.
  folder('tab', null, { drawnAs: 'area' }),
  folder('bare-tab', null),
  folder('decks', 'tab', { pricing, classRecord: deckClass } as never),
  folder('pt', 'decks', { fieldDefaults: {}, classRecord: ptClass }),
  folder('extras', 'decks', { extra: true }),
  folder('screeds', 'extras', { fieldDefaults: {} }),
  folder('empty', 'bare-tab', {}),
  folder('loose', 'bare-tab'),
]
const of = (id: string) => folders.find((entry) => entry.id === id)!

describe('isFamilyFolder', () => {
  it('is a folder holding a family record, `{}` included, and not a group’s Drawn as alone', () => {
    expect(isFamilyFolder(of('empty'))).toBe(true)
    expect(isFamilyFolder(of('decks'))).toBe(true)
    expect(isFamilyFolder(of('extras'))).toBe(true)
    expect(isFamilyFolder(of('tab'))).toBe(false)
    expect(isFamilyFolder(of('bare-tab'))).toBe(false)
    expect(isFamilyFolder(of('loose'))).toBe(false)
  })

  it('is the test Used by makes (U1)', () => {
    for (const entry of folders) expect(isUsedByFamily(entry)).toBe(isFamilyFolder(entry))
  })
})

describe('conditionFamilyFolder and topFamilyFolder', () => {
  it('takes the nearest family, over a priced one above it', () => {
    expect(conditionFamilyFolder(folders, { folderId: 'pt' })?.id).toBe('pt')
    expect(conditionFamilyFolder(folders, { folderId: 'screeds' })?.id).toBe('screeds')
    expect(conditionFamilyFolder(folders, { folderId: 'decks' })?.id).toBe('decks')
  })

  it('finds no family in a group with Drawn as only, and one in an empty family', () => {
    expect(conditionFamilyFolder(folders, { folderId: 'tab' })).toBeUndefined()
    expect(conditionFamilyFolder(folders, { folderId: 'loose' })).toBeUndefined()
    expect(conditionFamilyFolder(folders, { folderId: 'empty' })?.id).toBe('empty')
  })

  it('reads the tab from the outermost family, past the group above it', () => {
    expect(topFamilyFolder(folders, { folderId: 'screeds' })?.id).toBe('decks')
    expect(topFamilyFolder(folders, { folderId: 'empty' })?.id).toBe('empty')
    expect(topFamilyFolder(folders, { folderId: 'tab' })).toBeUndefined()
  })
})

describe('isExtraCondition and isExtrasFamily', () => {
  it('marks a condition in the marked family or below it', () => {
    expect(isExtrasFamily(of('extras'))).toBe(true)
    expect(isExtrasFamily(of('screeds'))).toBe(false)
    expect(isExtraCondition(folders, { folderId: 'extras' })).toBe(true)
    expect(isExtraCondition(folders, { folderId: 'screeds' })).toBe(true)
    expect(isExtraCondition(folders, { folderId: 'pt' })).toBe(false)
    expect(isExtraCondition(folders, { folderId: 'decks' })).toBe(false)
  })

  it('makes a hosted condition an extra wherever it is filed', () => {
    expect(isExtraCondition(folders, { folderId: 'decks', hostConditionId: 'wall' })).toBe(true)
    expect(isExtraCondition(folders, { hostConditionId: 'wall' })).toBe(true)
  })
})

describe('isUnsortedCondition', () => {
  it('holds at the top level and right in a group’s folder', () => {
    expect(isUnsortedCondition(folders, {})).toBe(true)
    expect(isUnsortedCondition(folders, { folderId: 'tab' })).toBe(true)
    expect(isUnsortedCondition(folders, { folderId: 'loose' })).toBe(true)
  })

  it('does not hold in a family, an empty one included, nor for a hosted condition', () => {
    expect(isUnsortedCondition(folders, { folderId: 'empty' })).toBe(false)
    expect(isUnsortedCondition(folders, { folderId: 'screeds' })).toBe(false)
    expect(isUnsortedCondition(folders, { hostConditionId: 'wall' })).toBe(false)
  })
})

describe('conditionClassRecord (WE30)', () => {
  it('reads the nearest family giving a class record', () => {
    expect(conditionClassRecord(folders, { folderId: 'pt' })).toEqual(ptClass)
    expect(conditionClassRecord(folders, { folderId: 'screeds' })).toEqual(deckClass)
    expect(conditionClassRecord(folders, { folderId: 'decks' })).toEqual(deckClass)
    expect(conditionClassRecord(folders, { folderId: 'empty' })).toBeUndefined()
    expect(conditionClassRecord(folders, {})).toBeUndefined()
  })
})

describe('familyGivesValues', () => {
  it('counts the Extras mark and a class record, so the reconcile step keeps such a family', () => {
    expect(familyGivesValues(folder('x', null, { extra: true }))).toBe(true)
    expect(familyGivesValues(folder('x', null, { classRecord: ptClass }))).toBe(true)
    expect(familyGivesValues(folder('x', null, { drawnAs: 'area' }))).toBe(false)
  })
})
