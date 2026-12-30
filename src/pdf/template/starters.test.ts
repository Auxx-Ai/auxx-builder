/** Starter templates: valid, and applied as a template is. */
import { PLACEMENT_FIELD_ID } from '../../project-records/fixed-fields'
import { conditionSizes } from '../model/measurement-type'
import { describe, expect, it } from 'vitest'
import {
  LibraryRepository,
  type StorageLike,
  type WriterLocks,
} from '../../persistence/library-store'
import { markupHistory, T1, testId } from '../commands/test-fixtures'
import { markupsListEntriesInDocument } from '../list/entries-scan'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import { summaryCellTexts, summaryTable } from '../takeoff/summary'
import { conditionTotalsInDocument } from '../takeoff/quantities-scan'
import { isTakeoffKind } from '../model/takeoff'
import { pdfDocumentErrors } from '../model/validation'
import { applyTemplateToNewPdf } from './apply'
import { templateDocumentErrors } from './model'
import { isStarterTemplateId, STARTER_TEMPLATES } from './starters'
import { PdfTemplateStore } from './store'
import { fileSheetQuery } from '../store/file-query'

const FOOT = 304.8

describe('STARTER_TEMPLATES', () => {
  it('every starter template is valid and has a starter id', () => {
    for (const t of STARTER_TEMPLATES) {
      expect(templateDocumentErrors(t), t.name).toEqual([])
      expect(isStarterTemplateId(t.documentId), t.name).toBe(true)
    }
  })

  it('every starter template applies to a new PDF with its folders, conditions and distinct colors', () => {
    for (const t of STARTER_TEMPLATES) {
      const out = applyTemplateToNewPdf(markupHistory().document, t, { newId: testId, now: T1 })
      expect(out, t.name).not.toBeNull()
      const document = out!.document
      expect(pdfDocumentErrors(document), t.name).toEqual([])
      const own = document.records.measurementTypes.filter(
        (type) => isTakeoffKind(type.kind) && !type.id.startsWith('default-'),
      )
      expect(
        own.map((type) => type.name),
        t.name,
      ).toEqual(t.sections.conditions!.conditions.map((c) => c.name))
      expect(document.records.takeoffFolders, t.name).toHaveLength(
        t.sections.conditions!.folders.length,
      )
      expect(new Set(own.map((type) => type.style.strokeColor)).size, t.name).toBe(own.length)
      for (const type of own)
        expect(
          conditionTotalsInDocument(document, type.id, {}),
          `${t.name}:${type.name}`,
        ).toBeTruthy()
    }
  })

  it('Concrete’s decks take Hole type and Formed area as fields; a soffit keeps plain holes (HF12)', () => {
    const concrete = STARTER_TEMPLATES.find((t) => t.name === 'Concrete')!
    const { conditions } = concrete.sections.conditions!
    const named = (name: string) => conditions.find((type) => type.name === name)!
    const holeType = concrete.sections.fields!.find((field) => field.name === 'Hole type')!
    const formed = concrete.sections.fields!.find((field) => field.name === 'Formed area')!
    const soffit = named('Deck soffit')
    expect(holeType.appliesTo).toBe('holes')
    expect(holeType.usedBy).toEqual([soffit.folderId])
    for (const deck of ['8" PT Deck', '10" PT Deck', '12" Mild deck']) {
      expect(named(deck).fieldDefaults?.[holeType.id]).toEqual({
        kind: 'formula',
        text: 'if([Hole area] < 25sf, "Blockout", "Opening")',
      })
      expect(named(deck).fieldDefaults?.[formed.id]).toEqual({
        kind: 'formula',
        text: '[Area] + [Hole area · Hole type: Blockout]',
      })
    }
    expect(soffit.fieldDefaults?.[holeType.id]).toBeUndefined()
  })

  it('starts every condition on its swatch: a full line, a filled one’s fill at 40 %', () => {
    const conditions = STARTER_TEMPLATES.flatMap((t) => t.sections.conditions!.conditions)
    expect(conditions.length).toBeGreaterThan(0)
    for (const { style } of conditions) {
      expect(style.opacity).toBe(1)
      if (style.fillColor !== null) expect(style.fillOpacity).toBe(0.4)
    }
  })

  it('Concrete has Mat transition on Varies, Mat wedge Volume only and a view by Counts as (VF-5)', () => {
    const concrete = STARTER_TEMPLATES.find((t) => t.name === 'Concrete')!
    const { conditions } = concrete.sections.conditions!
    const named = (name: string) => conditions.find((type) => type.name === name)!
    expect(named('Mat transition').fieldVaryingDefaults).toEqual(['input-depth'])
    expect(named('Mat transition').labelText).toContain('avg')
    expect(named('Mat transition').style.fillPattern?.pattern).toBe('diagonal')
    expect(named('Mat wedge').fieldDefaults?.['input-counts-as']).toEqual({
      kind: 'constant',
      value: 'Volume only',
    })
    expect(named('Mat wedge').style.linePattern).toBe('dashed')
    const view = concrete.sections.takeoffSummary!.views.find(
      (entry) => entry.name === 'By Counts as',
    )!
    expect(view.setup.breakdown).toEqual([{ kind: 'field', fieldId: 'input-counts-as' }])
    expect(concrete.sections.fields?.some((field) => field.id === 'input-counts-as')).toBe(true)
  })

  it('Concrete puts footings, beams and Mat wedge Under, and no tab gains a column (TP1)', () => {
    const concrete = STARTER_TEMPLATES.find((t) => t.name === 'Concrete')!
    const { conditions, folders } = concrete.sections.conditions!
    const under = conditions
      .filter((type) => type.fieldDefaults?.[PLACEMENT_FIELD_ID])
      .map((type) => {
        expect(type.fieldDefaults?.[PLACEMENT_FIELD_ID]).toEqual({
          kind: 'constant',
          value: 'Under',
        })
        return type.name
      })
    expect(under.sort()).toEqual(
      [
        '12x24 BM',
        '18x30 BM',
        '24x36 BM',
        'Cont. footing 24x12',
        'Cont. footing 36x12',
        'Mat wedge',
        'Spread footing 6x6x18',
      ].sort(),
    )
    expect(concrete.sections.fields?.some((field) => field.id === PLACEMENT_FIELD_ID)).toBe(true)
    for (const folder of folders.filter((entry) => !entry.parentId))
      expect(folder.hiddenFields).toEqual([PLACEMENT_FIELD_ID])
    for (const other of STARTER_TEMPLATES.filter((t) => t.name !== 'Concrete'))
      expect(JSON.stringify(other)).not.toContain(PLACEMENT_FIELD_ID)
  })

  it('Concrete files its conditions in MasterFormat folders with element subfolders', () => {
    const concrete = STARTER_TEMPLATES.find((t) => t.name === 'Concrete')!
    const { folders, conditions } = concrete.sections.conditions!
    const top = folders.filter((f) => f.parentId === null).map((f) => f.name)
    expect(top).toEqual(['03 30 00 Cast-in-Place Concrete', '05 50 00 Metal Fabrications'])
    const beams = folders.find((f) => f.name === 'Beams')!
    const beam = conditions.find((c) => c.name === '24x36 BM')!
    expect(beam).toMatchObject({
      folderId: beams.id,
      kind: 'measure-polylength',
      drawAs: 'band',
    })
    expect(beam.thicknessMm).toBeCloseTo(609.6)
    expect(conditionSizes(beam).heightMm).toBeCloseTo(914.4)
    const deck = conditions.find((c) => c.name === '8" PT Deck')!
    expect(deck.kind).toBe('measure-area')
    expect(conditionSizes(deck).depthMm).toBeCloseTo(203.2)
  })
})

describe('starters in the template store', () => {
  const store = () =>
    new PdfTemplateStore(new LibraryRepository(new MemoryStorage(), serialLocks()))

  it('lists them beside the library’s templates and finds them by id', async () => {
    const templates = store()
    const list = await templates.load()
    expect(list.templates).toEqual([])
    expect(list.starters).toBe(STARTER_TEMPLATES)
    expect(templates.template(STARTER_TEMPLATES[0].documentId)).toBe(STARTER_TEMPLATES[0])
  })

  it('makes a starter the default for new PDFs through a copy in the library', async () => {
    const templates = store()
    await templates.load()
    const starter = STARTER_TEMPLATES[0]
    await templates.setDefault(starter.documentId)
    const list = templates.get()
    expect(list.templates).toHaveLength(1)
    const copy = list.templates[0]
    expect(copy.documentId).not.toBe(starter.documentId)
    expect(copy).toMatchObject({ name: starter.name, sections: starter.sections })
    expect(list.defaultId).toBe(copy.documentId)
    expect(templates.defaultTemplate()).toEqual(copy)
  })
})

class MemoryStorage implements StorageLike {
  data = new Map<string, string>()
  getItem(key: string) {
    return this.data.get(key) ?? null
  }
  setItem(key: string, value: string) {
    this.data.set(key, value)
  }
}

function serialLocks(): WriterLocks {
  let tail: Promise<unknown> = Promise.resolve()
  return {
    request<T>(_name: string, callback: () => Promise<T>): Promise<T> {
      const run = tail.then(callback, callback)
      tail = run.catch(() => {})
      return run
    },
  }
}

describe('the Concrete starter at work (ST-2, ST-3, ST-4)', () => {
  it('gives a beam under a slab its volume, volume with waste and side forms with the Deduct', () => {
    const concrete = STARTER_TEMPLATES.find((t) => t.name === 'Concrete')!
    const out = applyTemplateToNewPdf(markupHistory().document, concrete, {
      newId: testId,
      now: T1,
    })!
    const document = structuredClone(out.document)
    document.records.calibrations.push(
      createCalibration(
        {
          pageId: 'page-1',
          ratio: 1,
          source: { kind: 'preset', presetId: 'one' },
          format: defaultMeasureFormat('imperial'),
        },
        testId,
      ),
    )
    const beam = document.records.measurementTypes.find((t) => t.name === '24x36 BM')!
    // A 10′ beam under an 8″ deck: its own Deduct.
    const markup = createMeasurementMarkup(
      document,
      {
        kind: 'measure-polylength',
        pageId: 'page-1',
        typeId: beam.id,
        geometry: {
          points: [
            { x: 0, y: 0 },
            { x: 10 * FOOT, y: 0 },
          ],
        },
        author: 'Ann',
        at: T1,
      },
      testId,
    ) as PdfMeasurementMarkup
    markup.overrides = { quantities: { deductMm: 8 * 25.4 } }
    document.records.markups.push(markup as PdfMarkup)
    expect(pdfDocumentErrors(document)).toEqual([])

    // Volume: 10′ × 2′ × (3′ − 8″) = 46.67 ft³ neat; 5 % waste in Quantity 3 + waste only.
    const totals = conditionTotalsInDocument(document, beam.id)!
    const cubicFeet = 10 * 2 * (28 / 12)
    expect(totals.quantities[3]!.value! / FOOT ** 3).toBeCloseTo(cubicFeet, 6)
    expect(totals.quantities[3]!.withWaste! / FOOT ** 3).toBeCloseTo(cubicFeet * 1.05, 6)
    // Both sides below the slab: 2 × 10′ × 2′-4″.
    const entry = markupsListEntriesInDocument(document).find((e) => e.markup.id === markup.id)!
    expect(entry.custom['forms-sides'].number).toBeCloseTo(2 * 10 * (28 / 12), 6)
    expect(entry.custom['forms-edges'].number).toBeUndefined()

    // Edge forms read `[Thickness]`, an area's as a band's: 40′ of edge × 8″ (PO13).
    const deck = document.records.measurementTypes.find((t) => t.kind === 'measure-area')!
    deck.fieldDefaults = {
      ...deck.fieldDefaults,
      'input-depth': { kind: 'constant', value: 8 * 25.4 },
    }
    const area = createMeasurementMarkup(
      document,
      {
        kind: 'measure-area',
        pageId: 'page-1',
        typeId: deck.id,
        geometry: {
          loops: [
            [
              { x: 0, y: 0 },
              { x: 10 * FOOT, y: 0 },
              { x: 10 * FOOT, y: 10 * FOOT },
              { x: 0, y: 10 * FOOT },
            ],
          ],
        },
        author: 'Ann',
        at: T1,
      },
      testId,
    ) as PdfMeasurementMarkup
    document.records.markups.push(area as PdfMarkup)
    const slab = markupsListEntriesInDocument(document).find((e) => e.markup.id === area.id)!
    expect(slab.custom['forms-edges'].number).toBeCloseTo(40 * (8 / 12), 6)
    document.records.markups.pop()

    const table = summaryTable(fileSheetQuery(document), document)
    expect(table.columns.map((c) => c.header)).toContain('Side forms (SFCA)')
    const row = table.rows.find((r) => r.conditionId === beam.id)!
    const volume = table.columns.findIndex((c) => c.id === 'quantity3')
    const waste = table.columns.findIndex((c) => c.id === 'quantity3-waste')
    expect(summaryCellTexts(table, row)[volume]).toBe('46.67 ft³')
    expect(summaryCellTexts(table, row)[waste]).toBe('49.00 ft³')
  })
})
