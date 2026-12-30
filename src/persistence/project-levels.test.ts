/**
 * The project's level list: the edits of Project › Levels and grids (a rename keeps the old name as
 * an alias, aliases, elevations by hand, order, add, remove, Confirm all) and the overview's levels
 * × disciplines from the saved level classifications and the register; the project grid's aliases
 * and Confirm.
 */
import { describe, expect, it } from 'vitest'
import {
  addLevel,
  confirmProjectGrid,
  confirmProjectLevels,
  levelDisciplineGrid,
  levelOfName,
  moveLevel,
  type ProjectGrid,
  type ProjectLevel,
  removeLevel,
  renameLevel,
  setLevelAliases,
  setGridLineAliases,
  setLevelElevation,
} from './project-levels'

const levels: ProjectLevel[] = [
  { id: 'l1', name: 'LEVEL 1', order: 0, status: 'confirmed' },
  { id: 'l2', name: 'LEVEL 2', aliases: ['L2'], order: 1, status: 'proposed' },
  { id: 'roof', name: 'ROOF', order: 2, status: 'confirmed' },
]

const list = (edit: ReturnType<typeof renameLevel>): ProjectLevel[] => {
  if ('refusal' in edit) throw new Error(edit.refusal)
  return edit
}

describe('editing the level list (LG-2)', () => {
  it('keeps a renamed level’s old name as an alias, so its views still find it', () => {
    const next = list(renameLevel(levels, 'l2', 'PODIUM'))
    expect(next[1]).toMatchObject({ name: 'PODIUM', aliases: ['LEVEL 2', 'L2'] })
    expect(levelOfName(next, 'SECOND FLOOR')?.id).toBe('l2')
    // Back to a name it has as an alias: the alias goes.
    expect(list(renameLevel(next, 'l2', 'level 2'))[1].aliases).toEqual(['PODIUM', 'L2'])
    expect(renameLevel(levels, 'l2', 'L1')).toMatchObject({ refusal: expect.stringMatching(/L1/) })
    expect(renameLevel(levels, 'l2', ' ')).toEqual({ refusal: 'A level needs a name.' })
  })

  it('sets aliases and elevations by hand', () => {
    expect(list(setLevelAliases(levels, 'l2', [' PODIUM ', '', 'LVL 2']))[1].aliases).toEqual([
      'PODIUM',
      'LVL 2',
    ])
    expect(setLevelAliases(levels, 'l2', ['ROOF'])).toHaveProperty('refusal')
    const set = list(setLevelElevation(levels, 'l2', 'structural', 3950))
    const both = list(setLevelElevation(set, 'l2', 'architectural', 4000))
    expect(both[1].elevations).toEqual([
      { discipline: 'architectural', elevationMm: 4000, source: 'user' },
      { discipline: 'structural', elevationMm: 3950, source: 'user' },
    ])
    expect(list(setLevelElevation(both, 'l2', 'structural', null))[1].elevations).toHaveLength(1)
  })

  it('moves, adds, removes and confirms levels', () => {
    expect(list(moveLevel(levels, 'roof', -1)).map((level) => level.id)).toEqual([
      'l1',
      'roof',
      'l2',
    ])
    expect(list(moveLevel(levels, 'roof', 1)).map((level) => level.order)).toEqual([0, 1, 2])
    const added = list(addLevel(levels, 'PENTHOUSE', 'ph'))
    expect(added.at(-1)).toEqual({ id: 'ph', name: 'PENTHOUSE', order: 3, status: 'confirmed' })
    expect(addLevel(levels, 'LVL 1')).toHaveProperty('refusal')
    expect(list(removeLevel(levels, 'l1')).map((level) => [level.id, level.order])).toEqual([
      ['l2', 0],
      ['roof', 1],
    ])
    expect(list(confirmProjectLevels(levels)).every((level) => level.status === 'confirmed')).toBe(
      true,
    )
    expect(moveLevel(levels, 'gone', 1)).toEqual({ refusal: 'The level is gone.' })
    expect(removeLevel(levels, 'gone')).toEqual({ refusal: 'The level is gone.' })
  })
})

describe('levels × disciplines on the overview (LG-2)', () => {
  const classification = (sheetId: string, value: string, id: string) => ({
    id,
    kind: 'classification',
    field: 'level',
    value,
    sheet: { sheetId },
  })

  it('lists the register sheets at each level by discipline, highest first', () => {
    const grid = levelDisciplineGrid({
      levels,
      sheets: [
        {
          id: 'a102',
          number: 'A-102',
          discipline: 'architectural',
          revisions: [
            { documentId: 'pdf-old', pageId: 'p1' },
            { documentId: 'pdf-new', pageId: 'p9' },
          ],
        },
        {
          id: 's102',
          number: 'S-102',
          discipline: 'structural',
          revisions: [{ documentId: 'pdf-s', pageId: 'p2' }],
        },
        {
          id: 's101',
          number: 'S-101',
          discipline: 'structural',
          revisions: [{ documentId: 'pdf-s', pageId: 'p1' }],
        },
      ],
      findings: [
        classification('a102', 'l2', 'f1'),
        classification('s102', 'SECOND FLOOR', 'f2'),
        classification('s101', 'l1', 'f3'),
        // A view of the same sheet again, and a classification of no register sheet.
        classification('s102', 'l2', 'f4'),
        { kind: 'classification', field: 'level', value: 'l1' },
      ],
    })
    expect(grid.disciplines).toEqual(['architectural', 'structural'])
    expect(grid.rows.map((row) => row.level.id)).toEqual(['roof', 'l2', 'l1'])
    expect(grid.rows[1].cells).toEqual({
      architectural: [{ sheetId: 'a102', number: 'A-102', documentId: 'pdf-new', pageId: 'p9' }],
      structural: [{ sheetId: 's102', number: 'S-102', documentId: 'pdf-s', pageId: 'p2' }],
    })
    // LEVEL 1 has no architectural sheet: an empty cell, a check.
    expect(grid.rows[2].cells.architectural).toBeUndefined()
    expect(levelDisciplineGrid({}).rows).toEqual([])
  })
})

describe('editing the project grid (LG-9)', () => {
  const grid: ProjectGrid = {
    families: [
      {
        angleDeg: 90,
        lines: [
          { name: '3', offsetMm: 0 },
          { name: '3.5', offsetMm: 3000 },
          { name: '4', offsetMm: 6000 },
        ],
      },
      { angleDeg: 0, lines: [{ name: 'A', offsetMm: 0 }] },
    ],
    status: 'proposed',
  }

  it('sets a gridline’s aliases, dropping blanks, repeats and its own name', () => {
    const next = setGridLineAliases(grid, '3.5', [' 3A ', '', '3a', '3.5'])
    if ('refusal' in next) throw new Error(next.refusal)
    expect(next.families[0].lines[1].aliases).toEqual(['3A'])
    expect(grid.families[0].lines[1].aliases).toBeUndefined()
    const cleared = setGridLineAliases(next, '3.5', [])
    if ('refusal' in cleared) throw new Error(cleared.refusal)
    expect(cleared.families[0].lines[1]).not.toHaveProperty('aliases')
  })

  it('refuses an alias another gridline has, and an unknown gridline', () => {
    expect(setGridLineAliases(grid, '3.5', ['4'])).toHaveProperty('refusal')
    expect(setGridLineAliases(grid, 'Z', ['ZZ'])).toHaveProperty('refusal')
  })

  it('confirms a proposed grid', () => {
    expect(confirmProjectGrid(grid).status).toBe('confirmed')
    expect(grid.status).toBe('proposed')
  })
})
