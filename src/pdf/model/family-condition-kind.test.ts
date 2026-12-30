import { describe, expect, it } from 'vitest'
import { familyConditionKind, familyDrawnAs } from './takeoff-tree'
import type { PdfConditionFamily, PdfTakeoffFolder } from './takeoff'
import type { PdfMeasurementType } from './measurement-type'

const folder = (
  id: string,
  parentId: string | null,
  family?: PdfConditionFamily,
): PdfTakeoffFolder =>
  ({ id, name: id, parentId, order: 0, ...(family ? { family } : {}) }) as PdfTakeoffFolder
const condition = (kind: PdfMeasurementType['kind'], folderId: string) =>
  ({ id: `${kind}-${folderId}`, kind, folderId }) as PdfMeasurementType

describe('what a new condition of a family is drawn as (concrete-template-fields.md, bug 7)', () => {
  const walls = folder('walls', 'tab', { drawnAs: 'linear' })
  const tab = folder('tab', null)
  const inner = folder('inner', 'walls')

  it('reads the family’s Drawn as, over the kind of a condition already in it', () => {
    const records = {
      takeoffFolders: [tab, walls],
      measurementTypes: [condition('measure-area', 'walls')],
    }
    expect(familyConditionKind(records, 'walls')).toBe('measure-polylength')
  })

  it('reads the nearest family above when its own says nothing', () => {
    const records = { takeoffFolders: [tab, walls, inner], measurementTypes: [] }
    expect(familyDrawnAs(records.takeoffFolders, 'inner')).toBe('linear')
    expect(familyConditionKind(records, 'inner')).toBe('measure-polylength')
  })

  it('falls back on its first condition, in the folder or below', () => {
    const records = {
      takeoffFolders: [tab, folder('counts', 'tab')],
      measurementTypes: [condition('measure-count', 'counts')],
    }
    expect(familyConditionKind(records, 'tab')).toBe('measure-count')
  })

  it('says nothing with neither, so the caller’s fallback stands', () => {
    expect(
      familyConditionKind({ takeoffFolders: [tab], measurementTypes: [] }, 'tab'),
    ).toBeUndefined()
  })
})
