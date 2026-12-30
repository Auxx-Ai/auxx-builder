/** The 3D tile's Conditions panel as data. */
import { describe, expect, it } from 'vitest'
import { COLOR_BY_NO_VALUE, colorByColor } from '../markups/render/measurements'
import type { PdfDocument } from '../model/document'
import {
  createCalibration,
  createMeasurementMarkup,
  createPdfDocument,
  defaultMeasureFormat,
} from '../model/factory'
import type { PdfMeasurementMarkup } from '../model/markup'
import { defaultMeasurementType, defaultMeasurementTypeId } from '../model/measurement-type'
import {
  conditionsPanelModel,
  type ConditionsPanelInput,
  heldAfterToggle,
  notShownParts,
  takeoff3dHiddenMarkupIds,
  takeoff3dPanelEmptyMessage,
} from './conditions-panel-model'
import { sheetTakeoffScene, takeoff3dEmptyMessage } from './sheet-scene'

let n = 0
const id = () => `id-${++n}`
const LOOP = [
  { x: 0, y: 0 },
  { x: 10, y: 0 },
  { x: 10, y: 10 },
  { x: 0, y: 10 },
]
const DEPTH = { 'input-depth': { kind: 'constant' as const, value: 300 } }
const pour = (value: string) => ({ pour: { kind: 'constant' as const, value } })

/**
 * Foundations > Mats holds Mat (two markups) and Wedge (one); Decks holds Deck (one, on page 2);
 * Empty family holds nothing; Screed has no size; and one area has no condition.
 */
function sample() {
  const doc = createPdfDocument({
    assetId: 'c'.repeat(64),
    fileName: 'Sheet.pdf',
    byteLength: 10,
    pageCount: 2,
    pages: [
      { sourceIndex: 0, widthMm: 400, heightMm: 300, rotation: 0 },
      { sourceIndex: 1, widthMm: 400, heightMm: 300, rotation: 0 },
    ],
  })
  const pageId = doc.pages[0].id
  doc.records.calibrations.push(
    createCalibration(
      {
        pageId,
        ratio: 100,
        source: { kind: 'preset', presetId: 'one' },
        format: defaultMeasureFormat('metric'),
      },
      id,
    ),
  )
  doc.records.fields = [
    { id: 'input-depth', name: 'Depth', kind: 'length', order: 0 },
    {
      id: 'pour',
      name: 'Pour',
      kind: 'choice',
      order: 1,
      choices: [
        { id: 'p2', name: 'Pour 2' },
        { id: 'p1', name: 'Pour 1', color: '#e03131' },
      ],
    },
  ]
  doc.records.takeoffFolders = [
    { id: 'foundations', name: 'Foundations', parentId: null, order: 0 },
    { id: 'mats', name: 'Mats', parentId: 'foundations', order: 0 },
    { id: 'decks', name: 'Decks', parentId: null, order: 1 },
    { id: 'empty', name: 'Empty family', parentId: null, order: 2 },
  ]
  const area = defaultMeasurementType('measure-area')
  doc.records.measurementTypes.push(
    {
      ...area,
      id: 'mat',
      name: 'Mat',
      folderId: 'mats',
      order: 0,
      fieldDefaults: { ...DEPTH, ...pour('Pour 1') },
    },
    {
      ...area,
      id: 'wedge',
      name: 'Wedge',
      folderId: 'mats',
      order: 1,
      fieldDefaults: { ...DEPTH, ...pour('Pour 2') },
    },
    { ...area, id: 'deck', name: 'Deck', folderId: 'decks', order: 0, fieldDefaults: DEPTH },
    { ...area, id: 'screed', name: 'Screed', order: 5 },
    { ...area, id: 'unused', name: 'Unused', order: 6, fieldDefaults: DEPTH },
  )
  const add = (typeId: string | undefined, page = pageId): PdfMeasurementMarkup => {
    const markup = createMeasurementMarkup(
      doc,
      {
        kind: 'measure-area',
        pageId: page,
        geometry: { loops: [LOOP] },
        ...(typeId && { typeId }),
        author: 'Test',
      },
      id,
    ) as PdfMeasurementMarkup
    doc.records.markups.push(markup)
    return markup
  }
  const markups = {
    matA: add('mat'),
    matB: add('mat'),
    wedge: add('wedge'),
    screed: add('screed'),
    none: add(undefined),
    defaulted: add(defaultMeasurementTypeId('measure-area')),
    deck: add('deck', doc.pages[1].id),
  }
  return { doc, pageId, markups }
}

const modelOf = (
  doc: PdfDocument,
  pageId: string,
  more: Partial<ConditionsPanelInput> = {},
): ReturnType<typeof conditionsPanelModel> =>
  conditionsPanelModel({ document: doc, pageId, sheetHiddenMarkupIds: new Set(), ...more })

const outline = (rows: ReturnType<typeof conditionsPanelModel>['rows']): unknown[] =>
  rows.map((row) =>
    row.children ? [row.name, row.count, outline(row.children)] : [row.name, row.count],
  )

describe('conditionsPanelModel', () => {
  it('is a tree of what is on this sheet, with counts and one row for no condition', () => {
    const { doc, pageId } = sample()
    expect(outline(modelOf(doc, pageId).rows)).toEqual([
      [
        'Foundations',
        3,
        [
          [
            'Mats',
            3,
            [
              ['Mat', 2],
              ['Wedge', 1],
            ],
          ],
        ],
      ],
      ['Screed', 1],
      ['No condition', 2],
    ])
    // The other page's family shows there alone.
    expect(outline(modelOf(doc, doc.pages[1].id).rows)).toEqual([['Decks', 1, [['Deck', 1]]]])
  })

  it('hides a switched-off condition’s markups, and the no-condition row’s by its key', () => {
    const { doc, pageId, markups } = sample()
    const model = modelOf(doc, pageId, { hiddenConditions: ['mat', ''] })
    expect([...model.panelHiddenMarkupIds].sort()).toEqual(
      [markups.matA.id, markups.matB.id, markups.none.id, markups.defaulted.id].sort(),
    )
    expect(model.panelOnlyHiddenCount).toBe(4)
    const none = model.rows.at(-1)!
    expect(none).toMatchObject({ key: '', name: 'No condition', visibility: 'hidden' })
  })

  it('ignores conditions no longer present, and those on other sheets, and keeps them', () => {
    const { doc, pageId } = sample()
    const model = modelOf(doc, pageId, { hiddenConditions: ['gone', 'deck'] })
    expect(model.panelHiddenMarkupIds.size).toBe(0)
    expect(model.panelOnlyHiddenCount).toBe(0)
    expect(heldAfterToggle(model, 'wedge')).toEqual(['gone', 'deck', 'wedge'])
  })

  it('a family’s eye turns its conditions one way, and says mixed when they differ', () => {
    const { doc, pageId } = sample()
    const all = modelOf(doc, pageId)
    const held = heldAfterToggle(all, 'family:foundations')
    expect(held.sort()).toEqual(['mat', 'wedge'])
    const off = modelOf(doc, pageId, { hiddenConditions: held })
    expect(off.rows[0].visibility).toBe('hidden')
    expect(heldAfterToggle(off, 'family:mats')).toEqual([])

    const some = modelOf(doc, pageId, { hiddenConditions: ['mat'] })
    expect(some.rows[0].visibility).toBe('mixed')
    expect(heldAfterToggle(some, 'family:mats').sort()).toEqual(['mat', 'wedge'])
    expect(heldAfterToggle(some, 'mat')).toEqual([])
  })

  it('says what the sheet hides, and a row wholly hidden there takes no click', () => {
    const { doc, pageId, markups } = sample()
    const model = modelOf(doc, pageId, {
      sheetHiddenMarkupIds: new Set([markups.wedge.id, markups.matA.id]),
    })
    const mats = model.rows[0].children![0]
    const [mat, wedge] = mats.children!
    expect(wedge).toMatchObject({ sheetHiddenCount: 1, sheetNote: 'Hidden on the sheet' })
    expect(mat).toMatchObject({ sheetHiddenCount: 1, sheetNote: '1 hidden on the sheet' })
    expect(mats.sheetNote).toBe('2 hidden on the sheet')
    expect(model.sheetHiddenCount).toBe(2)
    // The wedge's eye does nothing, and the family's leaves it as it was.
    expect(heldAfterToggle(model, 'wedge')).toEqual([])
    expect(heldAfterToggle(model, 'family:mats')).toEqual(['mat'])
    // The sheet's wedge does not decide the family's eye.
    const matOff = modelOf(doc, pageId, {
      sheetHiddenMarkupIds: new Set([markups.wedge.id]),
      hiddenConditions: ['mat'],
    })
    expect(matOff.rows[0].children![0].visibility).toBe('hidden')
  })

  it('with a Color by, rows are its values in the field’s order, with the sheet’s colors', () => {
    const { doc, pageId, markups } = sample()
    const model = modelOf(doc, pageId, { colorBy: 'pour' })
    expect(model.rows.map((row) => [row.name, row.kind, row.count, row.color])).toEqual([
      ['Pour 2', 'value', 1, expect.any(String)],
      ['Pour 1', 'value', 2, '#e03131'],
      ['No value', 'value', 3, COLOR_BY_NO_VALUE],
    ])
    for (const markup of Object.values(markups))
      if (markup.pageId === pageId)
        expect(model.colorOverrides!.get(markup.id)).toBe(colorByColor(doc, markup, 'pour'))
    expect(modelOf(doc, pageId).colorOverrides).toBeUndefined()
  })

  it('with a Color by, only that field’s list applies, by the value’s key', () => {
    const { doc, pageId, markups } = sample()
    const lists = {
      hiddenConditions: ['wedge'],
      hiddenColorValues: { pour: ['pour 1'], other: ['pour 2'] },
    }
    const byValue = modelOf(doc, pageId, { colorBy: 'pour', ...lists })
    expect([...byValue.panelHiddenMarkupIds].sort()).toEqual(
      [markups.matA.id, markups.matB.id].sort(),
    )
    expect(byValue.rows[1].visibility).toBe('hidden')
    expect(heldAfterToggle(byValue, '')).toEqual(['pour 1', ''])
    // Back on conditions, its list is what applies again.
    expect([...modelOf(doc, pageId, lists).panelHiddenMarkupIds]).toEqual([markups.wedge.id])
  })
})

describe('TP8: a solid shows when neither the sheet nor the panel hides it', () => {
  it('the panel hides in the scene, and never shows what the sheet hides', () => {
    const { doc, pageId, markups } = sample()
    const sheet = new Set([markups.wedge.id])
    const panel = modelOf(doc, pageId, {
      sheetHiddenMarkupIds: sheet,
      hiddenConditions: ['mat'],
    }).panelHiddenMarkupIds
    const before = JSON.stringify(doc)
    const scene = sheetTakeoffScene({
      document: doc,
      page: doc.pages[0],
      calibrationId: null,
      hiddenMarkupIds: takeoff3dHiddenMarkupIds(sheet, panel),
    })
    expect(scene.solids).toEqual([])
    // Nothing the panel does reaches the document.
    expect(JSON.stringify(doc)).toBe(before)
    const shown = sheetTakeoffScene({
      document: doc,
      page: doc.pages[0],
      calibrationId: null,
      hiddenMarkupIds: takeoff3dHiddenMarkupIds(sheet, new Set()),
    })
    expect(shown.solids.map((solid) => solid.markupId).sort()).toEqual(
      [markups.matA.id, markups.matB.id].sort(),
    )
  })

  it('joins the two without losing either', () => {
    const joined = takeoff3dHiddenMarkupIds(new Set(['a']), new Set(['b']))
    expect([...joined].sort()).toEqual(['a', 'b'])
    expect([...takeoff3dHiddenMarkupIds(new Set(['a']), new Set())]).toEqual(['a'])
    expect([...takeoff3dHiddenMarkupIds(new Set(), new Set(['b']))]).toEqual(['b'])
  })
})

describe('what the tile says', () => {
  const notShown = [{ markupId: 's', name: 'Screed', reason: 'no-size' as const }]

  it('with the panel hiding nothing, says what the scene says', () => {
    const model = { panelOnlyHiddenCount: 0, sheetHiddenCount: 0 }
    expect(takeoff3dPanelEmptyMessage(notShown, model)).toBe(takeoff3dEmptyMessage(notShown))
    expect(takeoff3dPanelEmptyMessage([], model)).toBe(takeoff3dEmptyMessage([]))
  })

  it('names the panel when it hides everything, never saying there is no takeoff', () => {
    const all = takeoff3dPanelEmptyMessage([], { panelOnlyHiddenCount: 3, sheetHiddenCount: 0 })
    expect(all).toContain('The Conditions panel is hiding 3 objects')
    expect(all).not.toContain('No takeoff')
    const rest = takeoff3dPanelEmptyMessage(notShown, {
      panelOnlyHiddenCount: 1,
      sheetHiddenCount: 2,
    })
    expect(rest).toContain('hiding 1 object on')
    expect(rest).toContain('The sheet hides 2 objects')
    expect(rest).toContain('1 object cannot be shown in 3D')
  })

  it('splits the list: what should draw and no host first, then no size', () => {
    const { attention, noSize } = notShownParts({
      notShown: [
        { markupId: 'a', name: 'Screed', reason: 'no-size' },
        { markupId: 'b', name: 'Outlet', reason: 'unsupported' },
        { markupId: 'c', name: 'Mat', reason: 'varying-incomplete' },
        { markupId: 'd', name: 'Far', reason: 'uncalibrated' },
        { markupId: 'e', name: 'Detail', reason: 'outside-region' },
      ],
      noHost: [{ markupId: 'f', name: 'Wedge' }],
    })
    expect(attention.map((line) => line.markupId)).toEqual(['c', 'd', 'e', 'f'])
    expect(attention.at(-1)!.why).toContain('no area there')
    expect(noSize.map((line) => line.markupId)).toEqual(['a', 'b'])
  })

  it('reads a scene with no noHost, and leaves out what is hidden', () => {
    expect(notShownParts({ notShown: [] })).toEqual({ attention: [], noSize: [] })
    const { attention } = notShownParts(
      { notShown: [], noHost: [{ markupId: 'f', name: 'Wedge' }] },
      new Set(['f']),
    )
    expect(attention).toEqual([])
  })
})
