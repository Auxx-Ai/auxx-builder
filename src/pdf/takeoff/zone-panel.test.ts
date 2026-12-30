/**
 * The Zones section's model and its clicks (ZS9): a zone under two fields, Named zones, fields of
 * edges only left out, a row on a page not listed left out, the search, a + on a value already on
 * the sheet, and a zone on a sheet not loaded.
 */
import { describe, expect, it, vi } from 'vitest'
import { markupHistory, testZone } from '../commands/test-fixtures'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { fileSheetQuery } from '../store/file-query'
import type { SheetQuery } from '../store/types'
import { markupPlaces, zonePlaces } from './condition-places'
import { goToZone, isZoneRow, selectZones, type ZoneGoHost } from './zone-go'
import {
  narrowedZonePanel,
  scopedZonePanel,
  zoneDrawStart,
  zoneIdsOf,
  zonePanel,
  zoneSheetLimit,
} from './zone-panel'

const square = (x: number, size = 10) => [
  { x, y: 0 },
  { x: x + size, y: 0 },
  { x: x + size, y: size },
  { x, y: size },
]

/**
 * Pour (Pour 1, Pour 3, Pour 9), Area (Podium, Tower) and Edge type (edges only). Pour 3 on pages 1
 * and 2, one of them also Podium; Pour 1 on page 1; a zone named "Core" with no field value.
 */
function job(): PdfDocument {
  const document: PdfDocument = structuredClone(markupHistory().document)
  const choices = (...names: string[]) => names.map((name, at) => ({ id: `${name}-${at}`, name }))
  document.records.fields = [
    {
      id: 'pour',
      name: 'Pour',
      kind: 'choice',
      order: 0,
      choices: choices('Pour 1', 'Pour 3', 'Pour 9'),
    },
    { id: 'area', name: 'Area', kind: 'choice', order: 1, choices: choices('Podium', 'Tower') },
    {
      id: 'edge',
      name: 'Edge type',
      kind: 'choice',
      order: 2,
      appliesTo: 'edges',
      choices: choices('Exterior'),
    },
  ] as PdfDocument['records']['fields']
  const zone = (
    id: string,
    x: number,
    pageId: string,
    zoneFields: Record<string, string>,
    subject?: string,
  ) =>
    ({
      ...testZone({ id, setId: 'pour', name: subject ?? id, outline: square(x), pageId }),
      zoneFields,
      subject: subject ?? id,
    }) as PdfMarkup
  document.records.markups.push(
    zone('a', 0, 'page-1', { pour: 'Pour 3', area: 'Podium' }),
    zone('b', 0, 'page-2', { pour: 'Pour 3' }),
    zone('c', 20, 'page-1', { pour: 'Pour 1' }),
    zone('named', 40, 'page-1', {}, 'Core'),
  )
  return document
}

const panelOf = (document = job()) => zonePanel(fileSheetQuery(document), document)
const valueOf = (panel: ReturnType<typeof panelOf>, fieldId: string, name: string) =>
  panel.fields.find((entry) => entry.field.id === fieldId)?.values.find((v) => v.name === name)

describe('the Zones section (ZS6 to ZS8)', () => {
  it('lists a zone under both fields it gives, its sheet first and its other value after', () => {
    const panel = panelOf()
    expect(panel.fields.map((entry) => entry.field.id)).toEqual(['pour', 'area'])
    const pour3 = valueOf(panel, 'pour', 'Pour 3')
    expect(zoneIdsOf(pour3?.zones ?? [])).toEqual(['a', 'b'])
    expect(pour3?.sheetCount).toBe(2)
    expect(pour3?.zones[0].others).toEqual(['Podium'])
    expect(zoneIdsOf(valueOf(panel, 'area', 'Podium')?.zones ?? [])).toEqual(['a'])
    expect(valueOf(panel, 'area', 'Podium')?.zones[0].others).toEqual(['Pour 3'])
    expect(panel.zoneCount).toBe(4)
  })

  it('keeps values without zones, so a + can start their first', () => {
    expect(valueOf(panelOf(), 'pour', 'Pour 9')?.zones).toEqual([])
  })

  it('leaves out a field of edges only, whose values a zone cannot set', () => {
    expect(panelOf().fields.some((entry) => entry.field.id === 'edge')).toBe(false)
  })

  it('groups zones with no field value under Named zones', () => {
    expect(panelOf().named.map((zone) => zone.name)).toEqual(['Core'])
  })

  it('keeps a zone whose only value is of a field no longer listed, by its name', () => {
    const document = job()
    const zone = document.records.markups.find((markup) => markup.id === 'c')
    Object.assign(zone as object, { zoneFields: { edge: 'Exterior' } })
    expect(panelOf(document).named.map((row) => row.id)).toContain('c')
  })

  it('lists a read-only field zones hold, not drawable, and hides one they do not', () => {
    const document = job()
    for (const field of document.records.fields ?? []) field.readOnly = true
    for (const markup of document.records.markups)
      if (markup.id === 'a') Object.assign(markup, { zoneFields: { pour: 'Pour 3' } })
    expect(panelOf(document).fields.map((entry) => [entry.field.id, entry.drawable])).toEqual([
      ['pour', false],
    ])
  })

  it('leaves out a zone on a page the query does not list (a superseded sheet)', () => {
    const document = job()
    const query = fileSheetQuery(document)
    const limited: SheetQuery = {
      ...query,
      pages: (filter) => query.pages(filter).filter((page) => page.id !== 'page-2'),
    }
    const panel = zonePanel(limited, document)
    expect(zoneIdsOf(valueOf(panel, 'pour', 'Pour 3')?.zones ?? [])).toEqual(['a'])
    expect(panel.zoneCount).toBe(3)
  })

  it('leads with the sheet number and title in a project', () => {
    const document = job()
    const query = fileSheetQuery(document)
    const titled: SheetQuery = {
      ...query,
      pages: (filter) => query.pages(filter).map((page) => ({ ...page, label: 'S-203' })),
      scope: {
        kind: 'project',
        projectId: 'p',
        setupRevision: 0,
        sheetOf: () => 's',
        sheetTitleOf: () => 'Level 3 plan',
        currentPageOf: () => null,
        sheetRevision: () => null,
      },
    }
    const zone = valueOf(zonePanel(titled, document), 'pour', 'Pour 1')?.zones[0]
    expect(zone?.sheetText).toBe('S-203 · Level 3 plan')
  })

  it('narrows by field, value, sheet and a named zone’s name', () => {
    const panel = panelOf()
    const fieldsOf = (query: string) => {
      const narrowed = narrowedZonePanel(panel, { query })
      return [narrowed.fields.map((entry) => entry.field.id), narrowed.named.map((z) => z.id)]
    }
    expect(fieldsOf('area')).toEqual([['area'], []])
    expect(fieldsOf('tower')).toEqual([['area'], []])
    expect(fieldsOf('core')).toEqual([[], ['named']])
    const label = panel.fields[0].values[1].zones[1].sheetLabel
    const onSheet = narrowedZonePanel(panel, { query: label })
    expect(zoneIdsOf(onSheet.fields[0].values.flatMap((value) => value.zones))).toContain('b')
    expect(narrowedZonePanel(panel, { query: ' ' })).toBe(panel)
  })
})

describe('This sheet / All sheets (ZS13)', () => {
  it('keeps every value, with the zones and counts of the page only', () => {
    const panel = panelOf()
    const page = valueOf(panel, 'pour', 'Pour 3')?.zones[1].pageId ?? null
    const scoped = scopedZonePanel(panel, page)
    expect(scoped.fields.map((entry) => entry.values.length)).toEqual(
      panel.fields.map((entry) => entry.values.length),
    )
    expect(valueOf(scoped, 'pour', 'Pour 3')?.sheetCount).toBe(1)
    expect(valueOf(scoped, 'pour', 'Pour 3')?.zones.every((zone) => zone.pageId === page)).toBe(
      true,
    )
    expect(valueOf(scoped, 'pour', 'Pour 9')?.sheetCount).toBe(0)
    expect(scoped.zoneCount).toBeLessThan(panel.zoneCount)
    expect(scoped.zoneCount).toBeGreaterThan(0)
  })

  it('counts each zone once, under two fields, and holds none without a page', () => {
    const panel = panelOf()
    const a = valueOf(panel, 'area', 'Podium')?.zones[0]
    expect(a).toBeDefined()
    const scoped = scopedZonePanel(panel, a?.pageId ?? null)
    const held = new Set(
      [
        ...scoped.fields.flatMap((entry) => entry.values.flatMap((value) => value.zones)),
        ...scoped.named,
      ].map((zone) => zone.id),
    )
    expect(scoped.zoneCount).toBe(held.size)
    const none = scopedZonePanel(panel, null)
    expect(none.zoneCount).toBe(0)
    expect(none.named).toEqual([])
  })
})

describe('Show only these sheets (ZS12)', () => {
  it('limits to the sheets and pages of the zones, each once', () => {
    const zones = valueOf(panelOf(), 'pour', 'Pour 3')?.zones ?? []
    const twice = [...zones, ...zones]
    expect(zoneSheetLimit(twice).pageIds).toEqual([...new Set(zones.map((zone) => zone.pageId))])
    // A plain PDF's pages name no sheet.
    expect(zoneSheetLimit(twice).sheetIds).toEqual([])
    const onSheet = zones.map((zone, at) => ({
      ...zone,
      ref: { ...zone.ref, sheetId: `sheet-${at}` },
    }))
    expect(zoneSheetLimit([...onSheet, ...onSheet]).sheetIds).toEqual(
      onSheet.map((zone) => zone.ref.sheetId),
    )
  })
})

describe('a value’s + (ZS14)', () => {
  it('starts on the value when it is free on the sheet', () => {
    expect(zoneDrawStart(job(), 'pour', 'Pour 9', 'page-1')).toEqual({
      value: 'Pour 9',
      note: null,
    })
  })

  it('starts on the next free value, saying why, when it is taken', () => {
    expect(zoneDrawStart(job(), 'pour', 'Pour 3', 'page-1')).toEqual({
      value: 'Pour 9',
      note: 'Pour 3 is already on this sheet.',
    })
  })

  it('asks nothing without a page in view', () => {
    expect(zoneDrawStart(job(), 'pour', 'Pour 3', null).note).toBeNull()
  })
})

describe('going to a zone (ZS9)', () => {
  const host = (document: PdfDocument, hidden: readonly string[] = []) => {
    const steps: string[] = []
    const query = fileSheetQuery(document)
    const made = {
      query,
      ensureLoaded: vi.fn(async () => {
        steps.push('load')
      }),
      isHidden: (markup: PdfMarkup) => hidden.includes(markup.id),
      show: (_place, _box, then) => {
        steps.push('show')
        then()
      },
      flash: () => steps.push('flash'),
      select: (ids) => steps.push(`select ${ids.join()}`),
    } satisfies ZoneGoHost
    return { made, steps }
  }

  it('loads the sheet, then shows and flashes it, then selects', async () => {
    const { made, steps } = host(job())
    await goToZone(made, 'b')
    expect(steps).toEqual(['load', 'show', 'flash', 'select b'])
  })

  it('fits and flashes a hidden zone without selecting it', async () => {
    const { made, steps } = host(job(), ['b'])
    await goToZone(made, 'b')
    expect(steps).toEqual(['load', 'show', 'flash'])
  })

  it('a zone’s places read the zones, which the markup rows leave out', () => {
    const document = job()
    const query = fileSheetQuery(document)
    expect(markupPlaces(query, ['b'])).toEqual([])
    expect(
      zonePlaces(query, ['a', 'b', 'c']).map((place) => [place.pageId, place.markupIds]),
    ).toEqual([
      ['page-1', ['a', 'c']],
      ['page-2', ['b']],
    ])
  })

  it('tells a zone by its id though the markup rows leave zones out (the list’s Go to)', () => {
    const query = fileSheetQuery(job())
    expect(query.markups({ ids: ['a'] })).toEqual([])
    expect(isZoneRow(query, 'a')).toBe(true)
    expect(isZoneRow(query, 'gone')).toBe(false)
  })

  it('does nothing for a zone gone', async () => {
    const { made, steps } = host(job())
    await goToZone(made, 'nope')
    expect(steps).toEqual([])
  })

  it('Select zones loads first and leaves hidden zones out', async () => {
    const { made, steps } = host(job(), ['a'])
    const refs = [made.query.pages({ ids: ['page-1'] })[0].ref]
    expect(await selectZones(made, ['a', 'c'], refs)).toBe(1)
    expect(steps).toEqual(['load', 'select c'])
    expect(made.ensureLoaded).toHaveBeenCalledWith(refs)
  })
})
