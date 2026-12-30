/** The quick condition from what Inspect read: kind, name, folder, size and the existing match. */
import { conditionSizes } from '../../model/measurement-type'
import { describe, expect, it } from 'vitest'
import { runPdfCommand } from '../../commands/history'
import { familySizeValues } from '../../commands/family-sizes'
import {
  addConditionMutation,
  addTakeoffFolderMutation,
  setTakeoffFamilyMutation,
} from '../../commands/takeoff'
import { markupHistory } from '../../commands/test-fixtures'
import type { InspectItem } from '../../drawing-index/inspect-types'
import {
  QUICK_KIND_SIDES,
  quickConditionMutation,
  quickValues,
} from '../../takeoff/quick-condition'
import { CONDITION_SWATCHES } from '../../takeoff/swatches'
import { inspectionCountTagsMutation, inspectionOtherTags } from './inspect-actions'
import { inspectConditionMatch, inspectConditionSeed } from './inspect-condition'
import type { DocumentIndex } from '../../drawing-index/index-view'
import { inspectHoverEvidence } from './inspect-hover'

const evidence = {
  documentId: 'doc-1',
  pageId: 'page-1',
  boxMm: { minX: 10, minY: 10, maxX: 30, maxY: 30 },
  label: 'x',
}
const base = { evidence, values: [], warnings: [], related: [] }
const footing: InspectItem = {
  ...base,
  id: 'tag:1',
  kind: 'tag',
  label: 'Tag F8',
  takeoffMark: {
    mark: 'F8',
    elementKind: 'footing',
    sides: [3657.6, 3657.6],
    heightMm: 914.4,
    occurrences: [],
  },
}
const column: InspectItem = {
  ...base,
  id: 'tag:2',
  kind: 'column',
  label: 'Column C3',
  takeoffMark: { mark: 'C3', elementKind: 'column', sides: [609.6, 609.6], occurrences: [] },
}
const drawn = (id: string, numberMm: number) => ({
  id,
  label: id,
  value: '',
  source: 'drawn' as const,
  certainty: 'measured' as const,
  evidence,
  numberMm,
})
const outline: InspectItem = {
  ...base,
  id: 'outline',
  kind: 'unknown',
  label: 'Unrecognized outline',
  scaleRatio: 96,
  evidence: {
    ...evidence,
    outline: [
      { x: 10, y: 10 },
      { x: 30, y: 10 },
      { x: 30, y: 30 },
    ],
  },
  values: [drawn('drawn:Width', 609.6), drawn('drawn:Depth', 457.2)],
}

describe('quick condition seed', () => {
  it('fills a footing from the fixed size fields, with a new Footings folder', () => {
    const { document } = markupHistory()
    const seed = inspectConditionSeed(document, footing, 'in')
    expect(seed).toMatchObject({
      kind: 'measure-count',
      names: { 'measure-count': 'Footing F8' },
      sizes: { 'measure-count': [3657.6, 3657.6, 914.4] },
      folderId: null,
      newFolderName: 'Footings',
    })
    expect(seed.provisionalName).toBeUndefined()
  })
  it('uses the family set up for the schedule', () => {
    const history = markupHistory()
    let family = ''
    runPdfCommand(
      history,
      addTakeoffFolderMutation('Foundations', null, { onAdded: (id) => (family = id) }),
    )
    runPdfCommand(history, setTakeoffFamilyMutation(family, { scheduleKinds: ['footing'] }))
    const seed = inspectConditionSeed(history.document, footing, 'in')
    expect(seed.folderId).toBe(family)
    expect(seed.newFolderName).toBeUndefined()
  })
  describe('a family already there for the schedule', () => {
    const folder = (
      history: ReturnType<typeof markupHistory>,
      name: string,
      parentId: string | null = null,
    ) => {
      let id = ''
      runPdfCommand(history, addTakeoffFolderMutation(name, parentId, { onAdded: (i) => (id = i) }))
      return id
    }
    it('takes one named Column or columns, case aside', () => {
      for (const name of ['Columns', 'columns', 'Column']) {
        const history = markupHistory()
        const id = folder(history, name)
        const seed = inspectConditionSeed(history.document, column, 'in')
        expect(seed.folderId).toBe(id)
        expect(seed.newFolderName).toBeUndefined()
      }
    })
    it('takes the first of several of that name rather than making another', () => {
      const history = markupHistory()
      const first = folder(history, 'Columns')
      const parent = folder(history, 'Precast')
      folder(history, 'Columns', parent)
      const seed = inspectConditionSeed(history.document, column, 'in')
      expect(seed.folderId).toBe(first)
      expect(seed.newFolderName).toBeUndefined()
    })
    it('files a mark beside its other sizes', () => {
      const history = markupHistory()
      folder(history, 'Columns')
      const parent = folder(history, 'Precast')
      const second = folder(history, 'Columns', parent)
      runPdfCommand(
        history,
        addConditionMutation({
          kind: 'measure-count',
          name: 'Column C3 36×36',
          folderId: second,
          values: familySizeValues('measure-count', [914.4, 914.4]),
          swatch: CONDITION_SWATCHES[0],
        }),
      )
      expect(inspectConditionSeed(history.document, column, 'in').folderId).toBe(second)
    })
    it('files a beam in the family inside a group of the same name', () => {
      const history = markupHistory()
      const inner = folder(history, 'Beams', folder(history, 'Beams'))
      runPdfCommand(history, setTakeoffFamilyMutation(inner, { extra: true }))
      const mark = { mark: 'B1', elementKind: 'beam', sides: [609.6, 609.6], occurrences: [] }
      const beam: InspectItem = { ...column, kind: 'beam', label: 'Beam B1', takeoffMark: mark }
      const seed = inspectConditionSeed(history.document, beam, 'in')
      expect(seed.folderId).toBe(inner)
      expect(seed.sizes['measure-polylength']).toEqual([609.6, 609.6])
    })
    it('the family set up for the schedule still wins', () => {
      const history = markupHistory()
      folder(history, 'Columns')
      const setUp = folder(history, 'Structure')
      runPdfCommand(history, setTakeoffFamilyMutation(setUp, { scheduleKinds: ['column'] }))
      expect(inspectConditionSeed(history.document, column, 'in').folderId).toBe(setUp)
    })
  })
  it('names a column by mark and size', () => {
    const seed = inspectConditionSeed(markupHistory().document, column, 'in')
    expect(seed.names['measure-count']).toBe('Column C3 24×24')
  })
  it('names an outline by its drawn size, for typing over, and offers Count or Area', () => {
    const seed = inspectConditionSeed(markupHistory().document, outline, 'in')
    expect(seed.names).toMatchObject({
      'measure-count': 'Each 24″ × 18″',
      'measure-area': 'Area 24″ × 18″',
    })
    expect(seed.provisionalName).toBe(true)
    expect(seed.reasons?.['measure-area']).toBeUndefined()
    expect(seed.reasons?.['measure-polylength']).toMatch(/center line/)
  })
  it('refuses Area on a tag: there is no outline', () => {
    const seed = inspectConditionSeed(markupHistory().document, footing, 'in')
    expect(seed.reasons?.['measure-area']).toMatch(/scale|outline/)
  })
})

describe('existing conditions', () => {
  const add = (name: string, sides: number[]) =>
    addConditionMutation({
      kind: 'measure-count',
      name,
      folderId: null,
      values: familySizeValues('measure-count', sides),
    })
  it('finds the same mark at the same size, and leaves a new size to a new condition', () => {
    const history = markupHistory()
    runPdfCommand(history, add('Column C3 24×24', [609.6, 609.6]))
    expect(inspectConditionMatch(history.document, column, 'in').same?.name).toBe('Column C3 24×24')
    const upper = { ...column, takeoffMark: { ...column.takeoffMark!, sides: [457.2, 457.2] } }
    expect(inspectConditionMatch(history.document, upper, 'in').same).toBeNull()
    const seed = inspectConditionSeed(history.document, upper, 'in')
    expect(seed.names['measure-count']).toBe('Column C3 18×18')
    expect(seed.note).toContain('Column C3 24×24')
  })
  it('puts the size in a footing’s name once the mark exists at another size', () => {
    const history = markupHistory()
    runPdfCommand(history, add('Footing F8', [3048, 3048]))
    const seed = inspectConditionSeed(history.document, footing, 'in')
    expect(seed.names['measure-count']).toBe(`Footing F8 12'-0"×12'-0"`)
  })
  it('does not pick one of several when the level gives no size', () => {
    const history = markupHistory()
    runPdfCommand(history, add('Column C3 24×24', [609.6, 609.6]))
    runPdfCommand(history, add('Column C3 18×18', [457.2, 457.2]))
    const unknown = { ...column, takeoffMark: { ...column.takeoffMark!, sides: [] } }
    expect(inspectConditionMatch(history.document, unknown, 'in').same).toBeNull()
  })
  it('does not take C31 for C3', () => {
    const history = markupHistory()
    runPdfCommand(history, add('Column C31 24×24', [609.6, 609.6]))
    expect(inspectConditionMatch(history.document, column, 'in').same).toBeNull()
  })
})

describe('quick condition writes', () => {
  const swatch = CONDITION_SWATCHES[0]
  it('makes the folder, the condition and its object in one undo step', () => {
    const history = markupHistory()
    const seed = inspectConditionSeed(history.document, footing, 'in')
    const sizes = seed.sizes['measure-count']!
    let added = ''
    const result = runPdfCommand(
      history,
      quickConditionMutation(
        {
          kind: 'measure-count',
          name: 'Footing F8',
          folderId: null,
          newFolderName: 'Footings',
          values: quickValues('measure-count', sizes),
          swatch,
        },
        { onAdded: (id) => (added = id) },
      ),
    )
    expect(result.status).toBe('committed')
    const type = history.document.records.measurementTypes.find((t) => t.id === added)
    expect(type).toMatchObject({
      countShape: 'rectangular',
      countWidthMm: 3657.6,
      countLengthMm: 3657.6,
    })
    expect(conditionSizes(type!).heightMm).toBe(914.4)
    expect(history.document.records.takeoffFolders.map((f) => f.name)).toEqual(['Footings'])
    expect(type?.folderId).toBe(history.document.records.takeoffFolders[0].id)
    history.undo()
    expect(history.document.records.takeoffFolders).toEqual([])
  })
  it('keeps a linear depth with no width', () => {
    expect(quickValues('measure-polylength', [undefined, 600])).toEqual({
      quantities: { heightMm: 600 },
    })
    expect(QUICK_KIND_SIDES['measure-polylength']).toHaveLength(2)
  })
})

describe('the rest of a mark', () => {
  const tagged = (pageId: string, x: number, scale?: string) => ({
    documentId: 'doc-1',
    pageId,
    atMm: { x, y: 20 },
    ...(scale ? { scale } : {}),
  })
  it('takes the same scale on this document’s pages, the rest named as elsewhere', () => {
    const history = markupHistory()
    const pageId = history.document.pages[0].id
    const here = {
      ...footing,
      evidence: { ...evidence, pageId },
      takeoffMark: {
        ...footing.takeoffMark!,
        occurrences: [
          tagged(pageId, 20, '1/8'),
          tagged(pageId, 80, '1/8'),
          tagged(pageId, 90, '1/32'),
          tagged('other-pdf-page', 30, '1/8'),
        ],
      },
    }
    const { tags, elsewhere } = inspectionOtherTags(history.document, here)
    expect(tags.map((tag) => tag.atMm.x)).toEqual([80])
    expect(elsewhere).toBe(1)
    let typeId = ''
    runPdfCommand(
      history,
      addConditionMutation(
        { kind: 'measure-count', name: 'Footing F8', folderId: null },
        { onAdded: (id) => (typeId = id) },
      ),
    )
    runPdfCommand(history, inspectionCountTagsMutation(here, tags, typeId, 'Alex'))
    expect(history.document.records.markups).toHaveLength(1)
    expect(inspectionOtherTags(history.document, here, typeId).tags).toEqual([])
  })
})

describe('inspect-hover', () => {
  const box = { minX: 0, minY: 0, maxX: 10, maxY: 10 }
  const index = (entries: Partial<DocumentIndex>) =>
    ({ tags: [], shapes: [], ...entries }) as unknown as DocumentIndex

  describe('inspectHoverEvidence', () => {
    it('takes a tag over a shape under the pointer', () => {
      const hover = inspectHoverEvidence(
        'd',
        'p',
        { x: 5, y: 5 },
        index({
          tags: [{ entryId: 't', pageId: 'p', text: 'C1', boxMm: box }],
          shapes: [{ entryId: 's', pageId: 'p', boxMm: box }],
        } as never),
        [],
      )
      expect(hover?.entryId).toBe('t')
    })
    it('has nothing to show where only a closed card read something', () => {
      expect(inspectHoverEvidence('d', 'p', { x: 5, y: 5 }, index({}), [])).toBeNull()
    })
  })
})
