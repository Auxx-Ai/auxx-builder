import { describe, expect, it } from 'vitest'
import type { PdfTakeoffFolder } from '../model/takeoff'
import { usedByOptions } from './used-by'

/** What a family gives its conditions (WE8: a family holds no pricing). */
const gives: PdfTakeoffFolder['family'] = { hiddenQuantities: [3] }
const folder = (
  id: string,
  parentId: string | null,
  order: number,
  family?: PdfTakeoffFolder['family'],
): PdfTakeoffFolder => ({
  id,
  name: id,
  parentId,
  order,
  ...(family ? { family } : {}),
})

const folders = [
  folder('Walls', null, 0),
  folder('CIP', 'Walls', 0, gives),
  folder('Shotcrete', 'Walls', 1, gives),
  folder('Sheet notes', null, 1),
]

describe('usedByOptions', () => {
  const records = { takeoffFolders: folders, measurementTypes: [] }

  it('lists every family by label, one that gives nothing yet with no suffix (WB75, WE23)', () => {
    expect(usedByOptions(records).map((option) => option.path)).toEqual([
      'Walls',
      'Walls > CIP',
      'Walls > Shotcrete',
      'Sheet notes',
    ])
  })

  it('names a copy as the book does, keeping tab and folder ids', () => {
    const link = { templateLink: { bookId: 'b', templateId: 't-beams' } }
    const tree = [
      { ...folder('tab', null, 0), name: 'Beams (Cast-in-place concrete)', ...link },
      { ...folder('fam', 'tab', 0, gives), name: 'Beams' },
    ]
    const names = {
      nameOf: ({ templateId }: { templateId: string }) =>
        templateId === 't-beams' ? 'Beams' : undefined,
      tradeOf: () => undefined,
    }
    // Owner, November 3: one row for the tab and its family of one name, standing for both ids.
    expect(usedByOptions({ takeoffFolders: tree, measurementTypes: [] }, names)).toEqual([
      { id: 'tab', name: 'Beams', path: 'Beams', ids: ['tab', 'fam'] },
    ])
  })

  it('keeps a tab and its family two rows when the names differ or the tab holds more', () => {
    const tree = [
      folder('tab', null, 0),
      { ...folder('fam', 'tab', 0, gives), name: 'CIP beams' },
      folder('cols', null, 1),
      { ...folder('a', 'cols', 0, gives), name: 'cols' },
      { ...folder('b', 'cols', 1, gives), name: 'Other' },
    ]
    expect(
      usedByOptions({ takeoffFolders: tree, measurementTypes: [] }).map(({ id, ids }) =>
        ids ? ids.join('+') : id,
      ),
    ).toEqual(['tab', 'fam', 'cols', 'a', 'b'])
  })

  it('a nested family under a merged row is still its own row', () => {
    const tree = [
      { ...folder('tab', null, 0), name: 'Beams' },
      { ...folder('fam', 'tab', 0), name: 'Beams' },
      { ...folder('pt', 'fam', 0, gives), name: 'PT' },
    ]
    const options = usedByOptions({ takeoffFolders: tree, measurementTypes: [] })
    expect(options.map(({ id, ids, path }) => [id, ids ?? null, path])).toEqual([
      ['tab', ['tab', 'fam'], 'Beams'],
      ['pt', null, 'Beams > PT'],
    ])
  })

  it('leaves out a family a match emptied, unless the set names it', () => {
    const tree = [
      { ...folder('fam', null, 0, gives), name: 'Beams' },
      { ...folder('plain', null, 1), name: 'Beams' },
    ]
    const emptied = { takeoffFolders: tree, measurementTypes: [] }
    expect(usedByOptions(emptied).map((option) => option.id)).toEqual(['fam'])
    expect(usedByOptions(emptied, undefined, ['plain']).map((option) => option.id)).toEqual([
      'fam',
      'plain',
    ])
  })
})
