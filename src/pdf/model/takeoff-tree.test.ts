import { describe, expect, it } from 'vitest'
import { defaultMeasurementType, defaultMeasurementTypes } from './measurement-type'
import { type PdfTakeoffFolder, defaultTakeoffSummarySetup } from './takeoff'
import type { PdfMarkup } from './markup'
import {
  idleDefaultConditionIds,
  narrowedTakeoffRows,
  takeoffDropTargetOf,
  takeoffMoveItems,
  takeoffTreeRows,
} from './takeoff-tree'
import { createPdfDocument } from './factory'
import { pdfDocumentErrors } from './validation'

// Folder F (with a, b and subfolder G holding c), then d at the top level.
const folder = (id: string, parentId: string | null, order: number): PdfTakeoffFolder => ({
  id,
  name: id.toUpperCase(),
  parentId,
  order,
})
const condition = (id: string, folderId: string | null, order: number) => ({
  ...defaultMeasurementType('measure-count'),
  id,
  name: id,
  order,
  ...(folderId ? { folderId } : {}),
})
const records = {
  takeoffFolders: [folder('f', null, 0), folder('g', 'f', 2)],
  measurementTypes: [
    condition('a', 'f', 0),
    condition('b', 'f', 1),
    condition('c', 'g', 0),
    condition('d', null, 1),
  ],
}

describe('the Takeoff tree on the shared list drag (TLD-2)', () => {
  it('has the rows in panel order', () => {
    expect(takeoffTreeRows(records).map((row) => `${row.depth}${row.id}`)).toEqual([
      '0f',
      '1a',
      '1b',
      '1g',
      '2c',
      '0d',
    ])
  })

  it('moves rows in panel order, without the rows a moved folder holds', () => {
    expect(takeoffMoveItems(records, ['d', 'c', 'a'])).toEqual([
      { kind: 'condition', id: 'a' },
      { kind: 'condition', id: 'c' },
      { kind: 'condition', id: 'd' },
    ])
    expect(takeoffMoveItems(records, ['c', 'g', 'b', 'gone'])).toEqual([
      { kind: 'condition', id: 'b' },
      { kind: 'folder', id: 'g' },
    ])
    expect(takeoffMoveItems(records, ['a', 'f', 'c'])).toEqual([{ kind: 'folder', id: 'f' }])
  })

  it('converts a drop before, after or into a row to the command target', () => {
    expect(takeoffDropTargetOf(records, { kind: 'into', id: 'g' })).toEqual({
      parentId: 'g',
      beforeId: null,
    })
    expect(takeoffDropTargetOf(records, { kind: 'into', id: 'a' })).toBeNull()
    expect(takeoffDropTargetOf(records, { kind: 'before', id: 'b' })).toEqual({
      parentId: 'f',
      beforeId: 'b',
    })
    expect(takeoffDropTargetOf(records, { kind: 'after', id: 'a' })).toEqual({
      parentId: 'f',
      beforeId: 'b',
    })
    // After the last row of a folder: its end. After the folder: before its next sibling.
    expect(takeoffDropTargetOf(records, { kind: 'after', id: 'c' })).toEqual({
      parentId: 'g',
      beforeId: null,
    })
    expect(takeoffDropTargetOf(records, { kind: 'after', id: 'f' })).toEqual({
      parentId: null,
      beforeId: 'd',
    })
    expect(takeoffDropTargetOf(records, { kind: 'after', id: 'gone' })).toBeNull()
  })

  it('steps past the rows being moved', () => {
    // After a, with b moving: before g, the next row that stays.
    expect(takeoffDropTargetOf(records, { kind: 'after', id: 'a' }, ['b'])).toEqual({
      parentId: 'f',
      beforeId: 'g',
    })
    expect(takeoffDropTargetOf(records, { kind: 'before', id: 'b' }, ['b', 'g'])).toEqual({
      parentId: 'f',
      beforeId: null,
    })
  })
})

describe('Default conditions in the Conditions panel', () => {
  const defaults = {
    measurementTypes: [...defaultMeasurementTypes(), condition('d', null, 9)],
    takeoffFolders: [],
    markups: [{ kind: 'measure-area', typeId: 'default-measure-area' } as unknown as PdfMarkup],
  }

  it('leaves out the Defaults no markup uses, except the active one', () => {
    const idle = idleDefaultConditionIds(defaults, 'default-measure-count')
    expect(idle.has('default-measure-area')).toBe(false)
    expect(idle.has('default-measure-count')).toBe(false)
    expect(idle.has('d')).toBe(false)
    const shown = takeoffTreeRows(defaults, undefined, idle).map((row) => row.id)
    expect(shown).toEqual(['default-measure-area', 'default-measure-count', 'd'])
  })
})

describe('narrowedTakeoffRows', () => {
  const rows = takeoffTreeRows(records)
  const shown = (filter: Parameters<typeof narrowedTakeoffRows>[1]) => {
    const ids = narrowedTakeoffRows(rows, filter)
    return ids && rows.flatMap((row) => (ids.has(row.id) ? [row.id] : []))
  }

  it('narrows nothing without a query or a used set', () => {
    expect(shown({ query: '' })).toBeNull()
    expect(shown({ query: '   ' })).toBeNull()
  })

  it('brings the folders around a matching condition, whatever the case', () => {
    expect(shown({ query: ' C ' })).toEqual(['f', 'g', 'c'])
  })

  it('brings every condition of a matching folder, its subfolders’ too', () => {
    expect(shown({ query: 'f' })).toEqual(['f', 'a', 'b', 'g', 'c'])
  })

  it('leaves only the used conditions and the folders holding them', () => {
    expect(shown({ query: '', used: new Set(['c', 'd']) })).toEqual(['f', 'g', 'c', 'd'])
    expect(shown({ query: 'f', used: new Set(['a']) })).toEqual(['f', 'a'])
  })

  it('keeps a kept condition however the rest narrow', () => {
    expect(shown({ query: 'zzz', used: new Set(), keep: new Set(['b']) })).toEqual(['f', 'b'])
  })

  it('shows an empty folder by its name, but not as used', () => {
    const empty = takeoffTreeRows({
      ...records,
      takeoffFolders: [...records.takeoffFolders, folder('empty', null, 9)],
    })
    expect([...(narrowedTakeoffRows(empty, { query: 'empty' }) ?? [])]).toEqual(['empty'])
    expect([...(narrowedTakeoffRows(empty, { query: 'empty', used: new Set() }) ?? [])]).toEqual([])
  })
})

describe('takeoff-folders', () => {
  const document = () =>
    createPdfDocument({
      assetId: 'c'.repeat(64),
      fileName: 'Sheet.pdf',
      byteLength: 10,
      pageCount: 1,
      pages: [{ sourceIndex: 0, widthMm: 210, heightMm: 297, rotation: 0 }],
    })

  describe('PDF schema 11: conditions, folders and the Summary', () => {
    it('validates folders, places, hidden quantities, the setup and views', () => {
      const valid = document()
      expect(pdfDocumentErrors(valid)).toEqual([])
      const changed = (change: (d: Record<string, any>) => void) => {
        const doc = structuredClone(valid) as unknown as Record<string, any>
        change(doc)
        return pdfDocumentErrors(doc)
      }
      const folder = (id: string, parentId: string | null, name = id) => ({
        id,
        name,
        parentId,
        order: 0,
      })
      expect(
        changed((d) => {
          d.records.takeoffFolders = [folder('a', null), folder('b', 'a'), folder('c', 'b')]
          d.records.measurementTypes[1].folderId = 'c'
          d.records.measurementTypes[1].hiddenQuantities = [2, 3]
        }),
      ).toEqual([])
      const refused: Array<(d: Record<string, any>) => void> = [
        (d) => (d.records.takeoffFolders = [folder('a', 'missing')]),
        (d) => (d.records.takeoffFolders = [folder('a', 'b'), folder('b', 'a')]),
        (d) =>
          (d.records.takeoffFolders = [
            folder('a', null),
            folder('b', 'a'),
            folder('c', 'b'),
            folder('d', 'c'),
          ]),
        (d) => (d.records.takeoffFolders = [folder('a', null, 'X'), folder('b', null, 'x')]),
        (d) => (d.records.measurementTypes[0].folderId = 'nowhere'),
        (d) => (d.records.measurementTypes[0].order = 'first'),
        (d) => (d.records.measurementTypes[0].hiddenQuantities = [4]),
        (d) => (d.records.measurementTypes[0].hiddenQuantities = [1, 1]),
        // An angle type is no condition.
        (d) => (d.records.measurementTypes.find((t: any) => t.kind === 'measure-angle').order = 3),
        (d) => (d.records.takeoffSummary.breakdown = [{ kind: 'page' }, { kind: 'page' }]),
        (d) =>
          (d.records.takeoffSummary.breakdown = [
            { kind: 'page' },
            { kind: 'layer' },
            { kind: 'status' },
            { kind: 'zone-set', setId: 'phases' },
          ]),
        (d) => (d.records.takeoffSummary.breakdown = ['page']),
        (d) => (d.records.takeoffSummary.columns = []),
        (d) => (d.records.takeoffSummary.columns = [{ id: 'custom:nope', widthPx: null }]),
        (d) => (d.records.takeoffSummary.sort = { columnId: 'quantity1', direction: 'up' }),
        (d) => (d.records.takeoffSummary.filter.zoneIds = ['zone']),
        (d) => delete d.records.takeoffViews,
        (d) =>
          (d.records.takeoffViews = [
            { id: 'v1', name: 'Concrete', setup: defaultTakeoffSummarySetup() },
            { id: 'v2', name: 'concrete', setup: defaultTakeoffSummarySetup() },
          ]),
      ]
      for (const change of refused) expect(changed(change)).not.toEqual([])
      // A zone-set level and zone filter entries are accepted ahead of zones.
      expect(
        changed((d) => {
          d.records.takeoffSummary.breakdown = [{ kind: 'zone-set', setId: 'phases' }]
          d.records.takeoffSummary.filter.zoneIds = [{ fieldId: 'phases', name: 'Phase 1' }]
        }),
      ).toEqual([])
    })
  })
})
