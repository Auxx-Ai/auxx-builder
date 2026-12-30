/**
 * WE36: a hosted object's work items, worked out as one of its host's rows, read the host
 * condition's settings as the host's own rows do: a choice compared by its label, a choice field's
 * formula default, a rate in its written unit, a family's and a field's default.
 */
import { describe, expect, it } from 'vitest'
import type { AgentPartField, AgentTakeoffMeasure } from '../../agent/core/quantities'
import {
  createCalibration,
  createMeasurementMarkup,
  createPdfDocument,
  defaultMeasureFormat,
} from '../model/factory'
import type { PdfField } from '../model/field'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import { defaultMeasurementType, type PdfMeasurementType } from '../model/measurement-type'
import type { PdfTakeoffFolder } from '../model/takeoff'
import { hostedWorkItemMeasures } from './hosted-work-items'

const AT = '2026-11-10T12:00:00.000Z'
const SF = 92_903.04
/** The blockout's own area: 10 sf. */
const AREA = 10 * SF

const choices = (names: readonly string[]) => names.map((name) => ({ id: `c-${name}`, name }))

const FIELDS: PdfField[] = [
  {
    id: 'sys',
    name: 'Wall system',
    kind: 'choice',
    order: 0,
    choices: choices(['Gang forms', 'One-sided']),
  },
  {
    id: 'basis',
    name: 'Rebar basis',
    kind: 'choice',
    order: 1,
    choices: choices(['lb/CY', 'lb/SF']),
    // A field default the host's family leaves alone: a choice field's formula gives its label.
    default: { kind: 'formula', text: '"lb/SF"' },
  },
  { id: 'density', name: 'Rebar density', kind: 'number', unit: 'lb/sf', order: 2 },
  { id: 'openings', name: 'Openings', kind: 'number', quantity: 'area', order: 3 },
  {
    id: 'edge',
    name: 'Edge type',
    kind: 'choice',
    several: 'tags',
    appliesTo: 'edges',
    order: 4,
    choices: choices(['Wall template']),
  },
  {
    id: 'wi-forms',
    name: 'Wall forms',
    kind: 'number',
    quantity: 'area',
    order: 10,
    default: {
      kind: 'formula',
      text: 'if([Wall system] = "One-sided", 1, 2) * (0 sf - [Openings])',
    },
    workItem: {},
  },
  {
    id: 'wi-rebar',
    name: 'Wall rebar',
    kind: 'number',
    unit: 'LB',
    order: 11,
    // A worked-out density is a plain number (WE-1a decision 5), so the area is read per sf, as the
    // starter writes it (`[Neat CY] / [One CY] * [Rebar density]`).
    default: { kind: 'formula', text: '(0 sf - [Openings]) / 1 sf * [Rebar density]' },
    workItem: {},
  },
  {
    id: 'wi-typed',
    name: 'Wall rebar, typed rate',
    kind: 'number',
    unit: 'LB',
    order: 12,
    default: { kind: 'formula', text: '(0 sf - [Openings]) * [Typed density]' },
    workItem: {},
  },
  // A rate typed on the host condition reads in its written unit and converts (WE29).
  { id: 'typed', name: 'Typed density', kind: 'number', unit: 'lb/sf', order: 5 },
  {
    id: 'wi-template',
    name: 'Wall template',
    kind: 'number',
    quantity: 'length',
    order: 13,
    default: { kind: 'formula', text: '[Edge length · Edge type: Wall template]' },
    workItem: {},
  },
]

const folder = (id: string, fieldDefaults: Record<string, unknown>): PdfTakeoffFolder => ({
  id,
  name: id,
  parentId: null,
  order: 0,
  family: { fieldDefaults, guideEntryIds: [] } as never,
})

/** A wall condition (`hostSystem` its Wall system) and a blockout hosted on it, drawn once. */
function setup(hostSystem: string) {
  const document = createPdfDocument({
    assetId: 'c'.repeat(64),
    fileName: 'job.pdf',
    byteLength: 10,
    pageCount: 1,
    pages: [{ sourceIndex: 0, widthMm: 841, heightMm: 594, rotation: 0 }],
    documentId: 'hosted-pdf',
  })
  document.records.calibrations.push(
    createCalibration({
      pageId: document.pages[0]!.id,
      ratio: 1,
      source: { kind: 'preset', presetId: 'one' },
      format: defaultMeasureFormat('imperial'),
    }),
  )
  document.records.fields = structuredClone(FIELDS)
  document.records.takeoffFolders.push(
    // The walls' family: a rebar density by basis, the starter's `select` over the choice's label.
    folder('walls', {
      density: { kind: 'formula', text: 'select([Rebar basis], "lb/SF", 2, "lb/CY", 50, 0)' },
    }),
    folder('blockouts', { openings: { kind: 'formula', text: '[Area]' } }),
  )
  const wall = {
    ...defaultMeasurementType('measure-polylength'),
    id: 'c-wall',
    name: 'Walls',
    folderId: 'walls',
    fieldDefaults: {
      sys: { kind: 'constant', value: hostSystem },
      typed: { kind: 'constant', value: 3 },
    },
  } as PdfMeasurementType
  const blockout = {
    ...defaultMeasurementType('measure-area'),
    id: 'c-blockout',
    name: 'Blockouts',
    folderId: 'blockouts',
    hostConditionId: 'c-wall',
  } as PdfMeasurementType
  document.records.measurementTypes.push(wall, blockout)
  const markup = createMeasurementMarkup(
    document,
    {
      kind: 'measure-area',
      pageId: document.pages[0]!.id,
      typeId: blockout.id,
      geometry: {
        loops: [
          [
            { x: 0, y: 0 },
            { x: 1000, y: 0 },
            { x: 1000, y: 1000 },
            { x: 0, y: 1000 },
          ],
        ],
      } as never,
      author: 'Test',
      at: AT,
    },
    () => 'm-blockout',
  ) as PdfMeasurementMarkup
  document.records.markups.push(markup as PdfMarkup)
  return { document, markup }
}

/** The blockout's own cells and measures, as the port hands them: Openings = [Area] by its family. */
const CELLS: AgentPartField[] = [
  { fieldId: 'openings', formula: '[Area]', origin: 'family', value: AREA } as AgentPartField,
]
const MEASURES: AgentTakeoffMeasure[] = [{ name: 'Area', quantity: 'area', value: AREA }]

function hosted(hostSystem: string) {
  const { document, markup } = setup(hostSystem)
  const out = hostedWorkItemMeasures(document, markup, 'c-wall', CELLS, MEASURES)
  return Object.fromEntries(out.map((measure) => [measure.name, measure.value]))
}

describe('a hosted row reads its host condition’s settings (WE36)', () => {
  it('compares a choice field by the host’s label', () => {
    expect(hosted('One-sided')['Wall forms']).toBeCloseTo(-AREA, 6)
    expect(hosted('Gang forms')['Wall forms']).toBeCloseTo(-2 * AREA, 6)
  })

  it('reads a rate in its written unit, from the host family’s formula over a field default', () => {
    // Rebar basis has no value but its field's own default, "lb/SF"; the walls' family then gives
    // 2 lb/sf, and 10 sf of opening deducts 20 lb.
    expect(hosted('One-sided')['Wall rebar']).toBeCloseTo(-20, 9)
    // 3 lb/sf typed on the wall's condition: 30 lb.
    expect(hosted('One-sided')['Wall rebar, typed rate']).toBeCloseTo(-30, 9)
  })

  it('reads no edge of its own: an edge length by tag is 0 (WE-4b)', () => {
    expect(hosted('One-sided')['Wall template']).toBe(0)
  })
})
