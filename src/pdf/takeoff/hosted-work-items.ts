/**
 * WE36: a hosted condition's object is a row on its host's tab, and the tab's work item formulas
 * run on it as on the host's own rows. This works them out for one hosted object, with the one
 * function every row's formulas go through (`applyConditionFormulas`), so units, tag reads and a
 * measure the kind cannot have read as on any row. It reads what the old path's hosted pass reads
 * (`src/estimator/link/host-pass.ts`, `hostedPassValues`):
 *
 * - **No length of its own:** every quantity of the drawing is 0.
 * - **What it fills itself:** a field its own condition or family gives a formula default (a wall
 *   blockout's `Openings` = `[Area]`, `Opening perimeter` = `[Perimeter]`) holds the object's own
 *   value; a single `[Name]` reads its measure, and a count's `Area` and `Perimeter` its footprint's,
 *   so a sized count stands for its area. Such a field counts here whatever families it is used by.
 * - **Its own typed values,** then the host condition's sizes, level heights and defaults (the
 *   object's overrides are its own condition's, so they are left out, as `hostConditionMeasures`).
 *
 * The deduction is by condition, not by physical wall: no value of a host row is read.
 *
 * The host condition's settings are read as on its own rows: a choice compares its label, a choice
 * field's formula default (`Rebar basis` = `"lb/CY"`) gives its label, rates and family defaults
 * are the host's (`condition-formulas.ts` parses a field's formula in the field syntax, as the
 * field resolver does; before, every formula holding text read blank here).
 */
import type { AgentPartField, AgentTakeoffMeasure } from '../../agent/core/quantities'
import { COUNT_ITEM_PIECE } from '../model/count-geometry'
import type { PdfDocument } from '../model/document'
import type { PdfField, PdfFieldValues } from '../model/field'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import type { PdfFormulaQuantity } from '../model/measurement-type'
import { ownValuesOf, resolveMeasurementSettings } from '../measure/chain'
import { applyConditionFormulas, conditionFormulaFields } from '../measure/condition-formulas'
import type { RealQuantities } from '../measure/quantities'
import { formulaScope } from '../measure/scale'

const fold = (name: string) => name.trim().toLowerCase()

/** A count's measures standing for an area it does not hold (host-pass.ts `FOOTPRINT`). */
const FOOTPRINT: Readonly<Record<string, string>> = {
  area: 'Footprint area',
  perimeter: 'Footprint perimeter',
}

const MEASURE_OF: Readonly<Record<PdfFormulaQuantity, AgentTakeoffMeasure['quantity']>> = {
  length: 'length',
  area: 'area',
  volume: 'volume',
  count: 'count',
  number: 'number',
}

/**
 * The drawing's quantities of an object with none: every one 0, so a formula reads no length. Also
 * what a workbook row's own read starts from (`row-formulas.ts`).
 */
export const NO_LENGTH: Readonly<RealQuantities> = Object.freeze({
  lengthMm: 0,
  areaMm2: 0,
  wallAreaMm2: 0,
  volumeMm3: 0,
  planAreaMm2: 0,
  solidAreaMm2: 0,
  bottomAreaMm2: 0,
  sideAreaMm2: 0,
  count: 0,
  drawnAreaMm2: 0,
  drawnPerimeterMm: 0,
  drawnLengthMm: 0,
  drawnCount: 0,
  footprintAreaMm2: 0,
  footprintPerimeterMm: 0,
  contactAreaMm2: 0,
  wallDeductAreaMm2: 0,
  perimeterMm: 0,
  enclosedAreaMm2: 0,
  segmentCount: 0,
  holeCount: 0,
  holeAreaMm2: 0,
  holes: [],
})

const measureNamed = (measures: readonly AgentTakeoffMeasure[], name: string) =>
  measures.find((measure) => fold(measure.name) === fold(name))

/**
 * The fields hosted object `cells` fills itself (its condition's or family's formula default, as
 * `hostedReads` takes them), each with its value: a `[Name]` read of `measures`, a count's footprint
 * standing for an Area or Perimeter it lacks, else the cell's own worked-out number.
 */
export function hostedOwnValues(
  cells: readonly AgentPartField[],
  measures: readonly AgentTakeoffMeasure[],
): Record<string, number> {
  const out: Record<string, number> = {}
  for (const cell of cells) {
    if (!cell.formula || cell.fieldId.startsWith('measure:')) continue
    if (cell.origin !== 'condition' && cell.origin !== 'family' && cell.origin !== null) continue
    const name = /^\[([^\]]+)\]$/.exec(cell.formula.trim())?.[1]?.trim()
    if (name) {
      const held = measureNamed(measures, name)
      const read =
        held && held.value !== null
          ? held
          : FOOTPRINT[fold(name)]
            ? measureNamed(measures, FOOTPRINT[fold(name)])
            : undefined
      if (read && typeof read.value === 'number') {
        out[cell.fieldId] = read.value
        continue
      }
    }
    if (typeof cell.value === 'number' && Number.isFinite(cell.value))
      out[cell.fieldId] = cell.value
  }
  return out
}

/**
 * The work items of the book (`PdfField.workItem`) that run on hosted object `markup` on the tab of
 * condition `hostId`, each by its field's name; null where it gives no value (a required size left
 * blank, WB77). `cells` and `measures` are the object's own (`AgentMarkupPart.fields`, `measures`).
 * Empty when the document holds no work item or the host is gone.
 */
export function hostedWorkItemMeasures(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  hostId: string,
  cells: readonly AgentPartField[],
  measures: readonly AgentTakeoffMeasure[],
): AgentTakeoffMeasure[] {
  const fields = document.records.fields ?? []
  if (!fields.some((field) => field.workItem)) return []
  const host = document.records.measurementTypes.find((type) => type.id === hostId)
  if (!host) return []
  // The object as one of its host's: its own typed values kept, its own condition's overrides not,
  // and the host's kind, which the condition is looked up by.
  const {
    overrides: _overrides,
    [COUNT_ITEM_PIECE]: _piece,
    ...rest
  } = markup as PdfMeasurementMarkup & { [COUNT_ITEM_PIECE]?: unknown }
  const asHost = { ...rest, kind: host.kind, typeId: hostId } as PdfMeasurementMarkup
  const settings = resolveMeasurementSettings(document, asHost)
  const formulas = conditionFormulaFields(settings.type, document.records)
  const items = formulas.filter(
    (formula) => fields.find((field) => field.id === formula.id)?.workItem,
  )
  if (!items.length) return []
  // What it fills as its host does (a work item, a calculated field of the same formula) is worked
  // out on the host's settings; only what it fills otherwise (Openings = [Area]) is its own.
  const hostText = new Map(formulas.map((formula) => [formula.id, formula.text.trim()]))
  const sameAsHost = new Set(
    cells
      .filter(
        (cell) =>
          fields.find((field) => field.id === cell.fieldId)?.workItem ||
          (cell.formula !== undefined && hostText.get(cell.fieldId) === cell.formula.trim()),
      )
      .map((cell) => cell.fieldId),
  )
  const filled = Object.fromEntries(
    Object.entries(hostedOwnValues(cells, measures)).filter(([id]) => !sameAsHost.has(id)),
  )
  // What it fills itself counts on its host's tab, though Used by keeps it off the host's family.
  const setup = {
    ...document.records,
    fields: fields.map((field): PdfField => {
      if (!(field.id in filled) || !field.usedBy?.length) return field
      const { usedBy: _usedBy, ...open } = field
      return open
    }),
  }
  // One object's read, not a share of a whole one's rows (OP11).
  const { rowsWhole: _whole, ...base } = formulaScope(document, settings, asHost, null)
  const own: PdfFieldValues = { ...ownValuesOf(asHost), ...filled }
  const real = applyConditionFormulas(structuredClone(NO_LENGTH) as RealQuantities, {
    ...base,
    setup,
    own,
    // No edge of its own either: `[Edge length · F: C]` reads 0, on no level but one.
    edgeLengthByTag: () => 0,
    firstLevelShare: () => 1,
  })
  return items.map((item) => {
    const value = real.formulas?.[item.name]
    return {
      name: item.name,
      quantity: MEASURE_OF[item.quantity],
      value: typeof value === 'number' && Number.isFinite(value) ? value : null,
    }
  })
}
