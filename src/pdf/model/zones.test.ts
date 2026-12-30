/**
 * Zone markups set fields: the rules among zones are per field (no overlap among zones that give
 * one choice field or Repeat on a page, a choice unique per field and page), and a zone's values
 * are checked against the field list (F8: never a field the drawing reads; U3: never one for edges
 * only).
 */
import { describe, expect, it } from 'vitest'
import { defaultMarkupStyle, type PdfZoneMarkup } from './markup'
import type { PdfField, PdfFieldValues } from './field'
import { MEASURE_FIELD_IDS, REPEAT_FIELD_ID } from './field'
import {
  orderedZoneFields,
  ZONE_NEEDS_FIELD_MESSAGE,
  ZONES_OVERLAP_MESSAGE,
  zoneCanHoldField,
  zoneDrawingReadsMessage,
  zoneEdgesOnlyMessage,
  zoneFieldRefusal,
  zoneLabelOf,
  zoneNameTakenMessage,
} from './zone'
import { zoneFieldValueErrors, zonePlacementRefusal, zoneRecordErrors } from './zone-validation'

const square = (x: number, y: number, size: number) => [
  { x, y },
  { x: x + size, y },
  { x: x + size, y: y + size },
  { x, y: y + size },
]

/** A zone giving `zoneFields` over a square. */
function zone(
  id: string,
  zoneFields: PdfFieldValues,
  outline = square(0, 0, 50),
  pageId = 'page-1',
  subject = '',
): PdfZoneMarkup {
  return {
    id,
    pageId,
    kind: 'zone',
    geometry: { loops: [outline] },
    subject,
    author: 'Ann',
    statusId: 'none',
    layerId: 'zones',
    comments: [],
    createdAt: '2026-11-03T08:00:00.000Z',
    modifiedAt: '2026-11-03T08:00:00.000Z',
    locked: false,
    style: { ...defaultMarkupStyle('zone'), strokeColor: null, fillColor: null },
    zoneFields,
  } as unknown as PdfZoneMarkup
}

const FIELDS: PdfField[] = [
  {
    id: 'phase',
    name: 'Phase',
    kind: 'choice',
    order: 0,
    choices: [
      { id: 'p1', name: 'Podium' },
      { id: 'p2', name: 'Tower' },
    ],
  },
  {
    id: 'pour',
    name: 'Pour',
    kind: 'choice',
    order: 1,
    choices: [
      { id: 'u2', name: 'Pour 2' },
      { id: 'u3', name: 'Pour 3' },
    ],
  },
  { id: 'clear', name: 'Clear height', kind: 'length', order: 2 },
  { id: 'thick', name: 'Thickness', kind: 'length', order: 3, drawingReads: true },
  { id: 'edge', name: 'Edge finish', kind: 'choice', order: 4, appliesTo: 'edges' },
  { id: 'exposed', name: 'Exposed', kind: 'boolean', order: 5 },
]

const rules = (zones: PdfZoneMarkup[], fields?: PdfField[]) =>
  zoneRecordErrors([], zones, undefined, fields)

describe('a zone’s fields (F12)', () => {
  it('reads its label from its choices, else its typed name', () => {
    expect(zoneLabelOf(zone('a', { phase: 'Podium', pour: ' Pour 3 ', clear: 6000 }))).toBe(
      'Podium · Pour 3',
    )
    expect(zoneLabelOf(zone('b', { clear: 6000 }, undefined, 'page-1', ' High bay '))).toBe(
      'High bay',
    )
  })

  it('orders values by the field list, unknown fields last', () => {
    const values = { [REPEAT_FIELD_ID]: 9, pour: 'Pour 3', phase: 'Podium' }
    expect(Object.keys(orderedZoneFields(FIELDS, values))).toEqual([
      'phase',
      'pour',
      REPEAT_FIELD_ID,
    ])
  })

  it('refuses fields the drawing reads, edge-only fields and values of the wrong kind', () => {
    const [phase, , clear, thick, edge, exposed] = FIELDS
    expect(zoneCanHoldField(clear)).toBe(true)
    expect(zoneCanHoldField(thick)).toBe(false)
    expect(zoneCanHoldField(edge)).toBe(false)
    expect(zoneCanHoldField({ id: MEASURE_FIELD_IDS.area })).toBe(false)
    expect(zoneFieldRefusal(thick, 200)).toBe(zoneDrawingReadsMessage('Thickness'))
    expect(zoneFieldRefusal(edge, 'Formed')).toBe(zoneEdgesOnlyMessage('Edge finish'))
    expect(zoneFieldRefusal(phase, ' ')).not.toBeNull()
    expect(zoneFieldRefusal(clear, -1)).not.toBeNull()
    expect(zoneFieldRefusal(clear, 0)).toBeNull()
    expect(zoneFieldRefusal(exposed, 'yes')).not.toBeNull()
    expect(zoneFieldRefusal(exposed, true)).toBeNull()
  })
})

describe('rules among zones, per field', () => {
  it('refuses overlapping zones that give one field, and allows them across fields', () => {
    const podium = zone('a', { phase: 'Podium' }, square(0, 0, 100))
    expect(rules([podium, zone('b', { phase: 'Tower' }, square(50, 0, 100))])).toContain(
      ZONES_OVERLAP_MESSAGE,
    )
    // "Pour 3" inside "Podium": they share no field.
    expect(rules([podium, zone('b', { pour: 'Pour 3' }, square(10, 10, 20))])).toEqual([])
  })

  it('lets zones of one number field overlap, but not zones of Repeat', () => {
    const high = zone('a', { clear: 6000 }, square(0, 0, 100), 'page-1', 'High bay')
    const office = zone('b', { clear: 3000 }, square(50, 0, 100), 'page-1', 'Office')
    expect(rules([high, office])).toEqual([])
    const typical = zone('a', { [REPEAT_FIELD_ID]: 9 }, square(0, 0, 100), 'page-1', 'Typical')
    const roof = zone('b', { [REPEAT_FIELD_ID]: 1 }, square(50, 0, 100), 'page-1', 'Roof')
    expect(rules([typical, roof])).toContain(ZONES_OVERLAP_MESSAGE)
  })

  it('refuses a choice repeated on a page within its field, not across pages or fields', () => {
    expect(
      rules([zone('a', { phase: 'Podium' }), zone('b', { phase: ' podium ' }, square(60, 0, 10))]),
    ).toContain(zoneNameTakenMessage('podium'))
    expect(
      rules([
        zone('a', { phase: 'Podium' }),
        zone('b', { phase: 'Podium' }, square(60, 0, 10), 'page-2'),
      ]),
    ).toEqual([])
    // Numbers repeat freely: two bays at 6 m.
    expect(
      rules([zone('a', { clear: 6000 }), zone('b', { clear: 6000 }, square(60, 0, 10))]),
    ).toEqual([])
  })

  it('places a new zone by the same rules (Draw zone’s check)', () => {
    const zones = [zone('a', { phase: 'Podium' }, square(0, 0, 100))]
    expect(zonePlacementRefusal(zones, { phase: 'Tower' }, 'page-1', [square(50, 0, 100)])).toBe(
      ZONES_OVERLAP_MESSAGE,
    )
    expect(zonePlacementRefusal(zones, { pour: 'Pour 2' }, 'page-1', [square(50, 0, 10)])).toBe(
      null,
    )
    expect(zonePlacementRefusal(zones, { phase: 'podium' }, 'page-1', [square(200, 0, 10)])).toBe(
      zoneNameTakenMessage('podium'),
    )
    // Its own place when edited.
    expect(
      zonePlacementRefusal(zones, { phase: 'Podium' }, 'page-1', [square(0, 0, 100)], 'a'),
    ).toBe(null)
  })
})

describe('a zone’s values against the field list', () => {
  it('accepts values of fields a zone can set, Repeat included', () => {
    const ok = zone('a', { phase: 'Podium', clear: 6000, exposed: true, [REPEAT_FIELD_ID]: 9 })
    expect(zoneFieldValueErrors([ok], FIELDS)).toEqual([])
  })

  it('refuses an empty zone, unknown fields, F8 fields, edge fields and unknown choices', () => {
    const errors = zoneFieldValueErrors(
      [
        zone('a', {}),
        zone('b', { gone: 'x' }),
        zone('c', { thick: 200 }),
        zone('d', { edge: 'Formed' }),
        zone('e', { phase: 'Basement' }),
      ],
      FIELDS,
    )
    expect(errors).toEqual(
      expect.arrayContaining([
        ZONE_NEEDS_FIELD_MESSAGE,
        'The zone "x" has a value of an unknown field "gone".',
        `The zone "": ${zoneDrawingReadsMessage('Thickness')}`,
        `The zone "Formed": ${zoneEdgesOnlyMessage('Edge finish')}`,
        'The zone "Basement" gives Phase "Basement", which is not one of its choices.',
      ]),
    )
  })

  it('checks only the shape without the field list (before the upgrade)', () => {
    expect(zoneFieldValueErrors([zone('b', { gone: 'x' })])).toEqual([])
    expect(zoneFieldValueErrors([zone('b', { gone: ['x'] } as never)])).toHaveLength(1)
  })
})
