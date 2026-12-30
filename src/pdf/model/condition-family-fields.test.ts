/**
 * A family's field defaults and zone opt-outs (takeoff-fields.md F5 levels 5 and 6): read up the
 * folders, never copied onto the conditions, so a condition holds only what it sets itself.
 */
import { describe, expect, it } from 'vitest'
import { markupHistory } from '../commands/test-fixtures'
import {
  applyConditionFamilies,
  familyGivesValues,
  familyValuesFor,
  isChainReadFamilyField,
} from './condition-family'
import type { PdfDocument } from './document'
import { defaultMeasurementType } from './measurement-type'
import type { PdfTakeoffFolder } from './takeoff'

function sample() {
  const document: PdfDocument = structuredClone(markupHistory().document)
  document.records.takeoffFolders.push({
    id: 'walls',
    name: 'Walls',
    parentId: null,
    order: 0,
    family: {
      fieldDefaults: { height: { kind: 'constant', value: 3000 } },
      fieldZoneOptOut: ['height'],
    },
  } as PdfTakeoffFolder)
  document.records.measurementTypes.push({
    ...defaultMeasurementType('measure-area'),
    id: 'wall',
    name: 'Wall',
    folderId: 'walls',
  })
  return document
}

describe('a family’s field defaults (F5, F9)', () => {
  it('make the family one that gives values', () => {
    const document = sample()
    expect(familyGivesValues(document.records.takeoffFolders[0])).toBe(true)
  })

  it('are not copied onto its conditions by the reconcile step', () => {
    const document = sample()
    const candidate = structuredClone(document)
    applyConditionFamilies(document, candidate)
    const wall = candidate.records.measurementTypes.find((type) => type.id === 'wall')!
    expect(wall.fieldDefaults).toBeUndefined()
    expect(wall.fieldZoneOptOut).toBeUndefined()
    expect(wall.familyOverrides).toBeUndefined()
  })

  it('are not in a new condition’s draft', () => {
    const document = sample()
    const values = familyValuesFor(document.records.takeoffFolders, 'walls', 'measure-area')
    expect(values).not.toHaveProperty('fieldDefaults')
    expect(isChainReadFamilyField('fieldDefaults')).toBe(true)
    expect(isChainReadFamilyField('pricing')).toBe(false)
  })
})
