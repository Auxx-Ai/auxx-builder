/**
 * Starter templates: built-in, read-only templates per trade that ship with the app, so a PDF does
 * not start from an empty Takeoff panel. They have the shape of a library template and are applied
 * the same way (Apply template, New from template); the library never stores them, and a starter
 * chosen as the default for new PDFs is copied into the library first
 * (`PdfTemplateStore.copyStarter`).
 *
 * Folders follow MasterFormat with element subfolders, the code in the folder name; a company
 * renames them to its own cost codes in its copy. Each condition takes the next condition swatch,
 * so every type reads apart on the sheet. Imperial only.
 *
 * Quantities are neat: a condition's Waste % shows only in the with-waste columns, which each
 * starter's Summary view shows for the quantity its trade prices with waste (concrete volume,
 * flooring and roofing area, masonry wall area). Concrete's formwork is formula columns.
 *
 * Concrete also prices deck formwork by clear height: a Clear height field, a Deck soffit area
 * condition, a Shoring band rule column over the parts' Clear height and a Summary view "Deck by
 * shoring band" (by band, then by clear height). Drawing the zones with their heights and the deck
 * is all a PDF then needs.
 *
 * Concrete also carries an Edge type set that applies to edges: the values the Concrete guide's
 * CON-4 and CON-6 read on the decks' edges.
 *
 * Starters have no revision of their own: applying one is a one-time copy (T3) and the library
 * never stores them, so a change here reaches the next apply and no PDF or saved copy changes.
 */
import {
  COUNTS_AS_FIELD_ID,
  COUNTS_AS_NAMES,
  PLACEMENT_FIELD_ID,
  PLACEMENT_NAMES,
  type PlacementKey,
  type CountsAsKey,
  FIXED_INPUT_IDS,
} from '../../project-records/fixed-fields'
import { adoptOneList, countsAsFieldOf, placementFieldOf } from '../model/condition-inputs'
import { MM_PER_INCH } from '../../units/length'
import { defaultMarkupsListSetup, type PdfCustomColumn } from '../model/markups-list'
import {
  defaultMeasurementType,
  type PdfAttachedFaces,
  type PdfMeasurementType,
} from '../model/measurement-type'
import {
  defaultTakeoffSummarySetup,
  type PdfTakeoffFolder,
  type PdfTakeoffSummaryColumnId,
  type PdfTakeoffView,
} from '../model/takeoff'
import type { PdfCondition } from '../model/takeoff-tree'
import { applyConditionSwatch, CONDITION_SWATCHES } from '../takeoff/swatches'
import { type PdfField, varyingRangeFieldId } from '../model/field'
import type { PdfMarkupStyle } from '../model/markup'
import { createPdfTemplate, type PdfTemplateDocument, type PdfTemplateSections } from './model'

/**
 * A deck's holes, as the Concrete book's template ships them: the value is the deck conditions'
 * default, so a Deck soffit in the same folder keeps plain holes.
 */
const HOLE_TYPE_FORMULA = 'if([Hole area] < 25sf, "Blockout", "Opening")'
const FORMED_AREA_FORMULA = '[Area] + [Hole area · Hole type: Blockout]'
const HOLE_TYPE_FIELD: PdfField = {
  id: 'concrete-hole-type',
  name: 'Hole type',
  kind: 'choice',
  order: 2,
  appliesTo: 'holes',
  choices: ['Opening', 'Blockout', 'Other slab'].map((name, index) => ({
    id: `concrete-hole-type-${index + 1}`,
    name,
  })),
}
const FORMED_AREA_FIELD: PdfField = {
  id: 'concrete-formed-area',
  name: 'Formed area',
  kind: 'number',
  quantity: 'area',
  order: 3,
}

/** Starter ids are fixed, so a starter is told apart from a library template by its id. */
const STARTER_ID_PREFIX = 'starter-'

export const isStarterTemplateId = (id: string): boolean => id.startsWith(STARTER_ID_PREFIX)

const inches = (value: number) => value * MM_PER_INCH

/** What every condition may set: its Waste % (shown only in the with-waste columns). */
interface Common {
  name: string
  waste?: number
  /** Drawn with a volume though it names no depth, so it takes the concrete waste. */
  volume?: true
  /** VF28: the length fields its new areas start with on Varies. */
  varies?: readonly string[]
  /** VF3: what its objects count as, as a default. */
  countsAs?: CountsAsKey
  /** TP1: where its solid sits in the 3D tile, as a default; the starter's choice, not the app's. */
  placement?: PlacementKey
  /** Its label (`PdfMeasurementType.labelText`) and look over the swatch, as examples (VF14). */
  label?: string
  look?: (style: PdfMarkupStyle) => Partial<PdfMarkupStyle>
}

type ConditionSpec = Common &
  (
    | {
        kind: 'area'
        depthIn?: number
        /** A deck: its holes by `Hole type`, and its Formed area. */
        deck?: true
      }
    | { kind: 'band'; widthIn: number; heightIn?: number }
    | { kind: 'linear'; heightIn?: number }
    | { kind: 'count' }
    | {
        kind: 'rectangular'
        widthIn: number
        lengthIn: number
        heightIn?: number
        /** TF1, TF2: faces against a wall, and the size as the projection only (a pilaster). */
        attachedFaces?: PdfAttachedFaces
        sizeIsProjection?: true
      }
    | { kind: 'round'; diameterIn: number; heightIn?: number }
  )

interface FolderSpec {
  name: string
  /** The field columns it hides (`PdfTakeoffFolder.hiddenFields`). */
  hiddenFields?: readonly string[]
  folders?: FolderSpec[]
  conditions?: ConditionSpec[]
}

function conditionType(spec: ConditionSpec): PdfMeasurementType {
  const type = shapeOf(spec)
  if (spec.waste) type.quantities.wastePercent = spec.waste
  if (spec.varies) type.fieldVaryingDefaults = [...spec.varies]
  if (spec.countsAs)
    type.fieldDefaults = {
      ...type.fieldDefaults,
      [COUNTS_AS_FIELD_ID]: { kind: 'constant', value: COUNTS_AS_NAMES[spec.countsAs] },
    }
  if (spec.placement)
    type.fieldDefaults = {
      ...type.fieldDefaults,
      [PLACEMENT_FIELD_ID]: { kind: 'constant', value: PLACEMENT_NAMES[spec.placement] },
    }
  if (spec.label) type.labelText = spec.label
  // A starter names no book yet: its Waste is a formula until an assembly prices it.
  adoptOneList(type)
  return type
}

function shapeOf(spec: ConditionSpec): PdfMeasurementType {
  switch (spec.kind) {
    case 'area': {
      const type = defaultMeasurementType('measure-area')
      if (spec.depthIn) type.quantities.depthMm = inches(spec.depthIn)
      if (spec.deck)
        type.fieldDefaults = {
          ...type.fieldDefaults,
          [HOLE_TYPE_FIELD.id]: { kind: 'formula', text: HOLE_TYPE_FORMULA },
          [FORMED_AREA_FIELD.id]: { kind: 'formula', text: FORMED_AREA_FORMULA },
        }
      return type
    }
    case 'band': {
      const type = defaultMeasurementType('measure-polylength')
      type.drawAs = 'band'
      type.thicknessMm = inches(spec.widthIn)
      // A band is filled (as Draw as › Band does): the swatch sets its fill below.
      type.style.fillColor = type.style.strokeColor
      type.style.fillOpacity = Math.min(type.style.fillOpacity, 0.5)
      if (spec.heightIn) type.quantities.heightMm = inches(spec.heightIn)
      return type
    }
    case 'linear': {
      const type = defaultMeasurementType('measure-polylength')
      if (spec.heightIn) type.quantities.heightMm = inches(spec.heightIn)
      return type
    }
    case 'count':
      return defaultMeasurementType('measure-count')
    case 'rectangular': {
      const type = defaultMeasurementType('measure-count')
      type.countShape = 'rectangular'
      type.countWidthMm = inches(spec.widthIn)
      type.countLengthMm = inches(spec.lengthIn)
      if (spec.heightIn) type.quantities.heightMm = inches(spec.heightIn)
      if (spec.attachedFaces) type.attachedFaces = spec.attachedFaces
      if (spec.sizeIsProjection) type.sizeIsProjection = true
      return type
    }
    case 'round': {
      const type = defaultMeasurementType('measure-count')
      type.countShape = 'round'
      type.countDiameterMm = inches(spec.diameterIn)
      if (spec.heightIn) type.quantities.heightMm = inches(spec.heightIn)
      return type
    }
  }
}

const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

/** The folders and conditions of `tree`, with ids under `prefix` and the swatches in turn. */
function conditionSet(prefix: string, tree: readonly FolderSpec[]) {
  const folders: PdfTakeoffFolder[] = []
  const conditions: PdfCondition[] = []
  const walk = (specs: readonly FolderSpec[], parentId: string | null, path: string) =>
    specs.forEach((spec, index) => {
      const id = `${path}-${slug(spec.name)}`
      folders.push({
        id,
        name: spec.name,
        parentId,
        order: index,
        ...(spec.hiddenFields ? { hiddenFields: [...spec.hiddenFields] } : {}),
      })
      const offset = spec.folders?.length ?? 0
      walk(spec.folders ?? [], id, id)
      for (const [at, condition] of (spec.conditions ?? []).entries()) {
        const type = conditionType(condition)
        applyConditionSwatch(
          type,
          CONDITION_SWATCHES[conditions.length % CONDITION_SWATCHES.length],
        )
        if (condition.look) type.style = { ...type.style, ...condition.look(type.style) }
        conditions.push({
          ...type,
          id: `${id}-${slug(condition.name)}`,
          name: condition.name,
          folderId: id,
          order: offset + at,
        } as PdfCondition)
      }
    })
  walk(tree, null, prefix)
  return { folders, conditions }
}

/** A starter's Summary: its setup and a view of the same name (the with-waste and formula columns). */
interface SummarySpec {
  waste: readonly PdfTakeoffSummaryColumnId[]
  formulas?: readonly PdfCustomColumn[]
}

/** What a starter may add after its Summary: fields, list columns, more views. */
type ExtraSpec = (conditions: readonly PdfCondition[]) => Pick<PdfTemplateSections, 'fields'> & {
  columns?: readonly PdfCustomColumn[]
  views?: PdfTakeoffView[]
}

function summarySections(id: string, name: string, spec: SummarySpec): PdfTemplateSections {
  const setup = defaultTakeoffSummarySetup()
  setup.columns = [
    ...(['condition', 'quantity1', 'quantity2', 'quantity3', ...spec.waste] as const).map(
      (column) => ({ id: column, widthPx: null }),
    ),
    ...(spec.formulas ?? []).map((column) => ({
      id: `custom:${column.id}` as const,
      widthPx: null,
    })),
  ]
  const markupsList = defaultMarkupsListSetup()
  markupsList.customColumns = [...(spec.formulas ?? [])]
  return {
    takeoffSummary: {
      setup,
      views: [{ id: `${id}-view`, name, setup: structuredClone(setup) }],
    },
    ...(spec.formulas?.length ? { markupsList } : {}),
  }
}

/** A fixed date, so a starter reads the same in every build. */
const STARTER_DATE = new Date('2026-10-13T00:00:00.000Z')

function starter(
  id: string,
  name: string,
  description: string,
  tree: readonly FolderSpec[],
  summary: SummarySpec,
  extra?: ExtraSpec,
) {
  const conditions = conditionSet(id, tree)
  const sections: PdfTemplateSections = { conditions, ...summarySections(id, name, summary) }
  const more = extra?.(conditions.conditions)
  if (more?.fields) sections.fields = more.fields
  if (more?.columns?.length) {
    sections.markupsList ??= defaultMarkupsListSetup()
    sections.markupsList.customColumns.push(...more.columns)
  }
  if (more?.views?.length) sections.takeoffSummary!.views.push(...more.views)
  return createPdfTemplate({
    documentId: `${STARTER_ID_PREFIX}${id}`,
    name,
    description,
    sections,
    now: STARTER_DATE,
  })
}

// ── Concrete ──

/** Concrete waste: on its volume only (the with-waste column); formwork and the rest neat. */
const CONCRETE_WASTE = 5

const DEPTH = FIXED_INPUT_IDS.depthMm

const CONCRETE: readonly FolderSpec[] = [
  {
    name: '03 30 00 Cast-in-Place Concrete',
    folders: [
      {
        name: 'Footings',
        conditions: [
          {
            kind: 'band',
            name: 'Cont. footing 24x12',
            widthIn: 24,
            heightIn: 12,
            placement: 'under',
          },
          {
            kind: 'band',
            name: 'Cont. footing 36x12',
            widthIn: 36,
            heightIn: 12,
            placement: 'under',
          },
          {
            kind: 'rectangular',
            name: 'Spread footing 6x6x18',
            widthIn: 72,
            lengthIn: 72,
            heightIn: 18,
            placement: 'under',
          },
        ],
      },
      {
        name: 'Foundation walls',
        conditions: [
          { kind: 'band', name: '8" Fdn wall', widthIn: 8 },
          { kind: 'band', name: '12" Fdn wall', widthIn: 12 },
        ],
      },
      {
        name: 'Slabs on grade',
        conditions: [
          { kind: 'area', name: '4" SOG', depthIn: 4 },
          { kind: 'area', name: '6" SOG', depthIn: 6 },
        ],
      },
      {
        // VF26, VF27: one Mat, as the book's: Mat transition's depth starts on Varies; Mat wedge is the
        // layer method's added concrete, Volume only. Each look and label is an example (VF14).
        name: 'Mat',
        folders: [
          { name: 'Mat areas', conditions: [{ kind: 'area', name: '60" Mat', depthIn: 60 }] },
          {
            name: 'Mat transition',
            conditions: [
              {
                kind: 'area',
                name: 'Mat transition',
                volume: true,
                varies: [DEPTH],
                label: `[field:${varyingRangeFieldId(DEPTH, 'max')}] → [field:${varyingRangeFieldId(DEPTH, 'min')}] (avg [field:${DEPTH}])`,
                look: (style) => ({
                  fillPattern: {
                    pattern: 'diagonal',
                    color: style.strokeColor ?? '#000000',
                    spacingMm: 4,
                    angleDeg: 0,
                    units: 'paper',
                  },
                }),
              },
            ],
          },
          {
            name: 'Mat wedge',
            conditions: [
              {
                kind: 'area',
                name: 'Mat wedge',
                volume: true,
                countsAs: 'volumeOnly',
                placement: 'under',
                label: `Wedge [field:${DEPTH}]`,
                look: () => ({ linePattern: 'dashed' }),
              },
            ],
          },
        ],
      },
      {
        name: 'Suspended decks',
        // WB17: a takeoff of its own, drawn over the slabs that slope; an area, no depth, neat.
        folders: [{ name: 'Extras', conditions: [{ kind: 'area', name: 'Screeds' }] }],
        conditions: [
          { kind: 'area', name: '8" PT Deck', depthIn: 8, deck: true },
          { kind: 'area', name: '10" PT Deck', depthIn: 10, deck: true },
          { kind: 'area', name: '12" Mild deck', depthIn: 12, deck: true },
          // Formwork under the decks, by clear height: an area, no depth, neat.
          { kind: 'area', name: 'Deck soffit' },
        ],
      },
      {
        name: 'Beams',
        conditions: [
          { kind: 'band', name: '12x24 BM', widthIn: 12, heightIn: 24, placement: 'under' },
          { kind: 'band', name: '18x30 BM', widthIn: 18, heightIn: 30, placement: 'under' },
          { kind: 'band', name: '24x36 BM', widthIn: 24, heightIn: 36, placement: 'under' },
        ],
      },
      {
        name: 'Columns',
        conditions: [
          { kind: 'rectangular', name: '18x18 COL', widthIn: 18, lengthIn: 18 },
          { kind: 'rectangular', name: '24x24 COL', widthIn: 24, lengthIn: 24 },
          { kind: 'round', name: '18" RD COL', diameterIn: 18 },
          // A pilaster: 24″ along the wall, 12″ out of it, one face against the wall; its Contact
          // area is net of that face, the Wall deduction typed on the wall.
          {
            kind: 'rectangular',
            name: '24x12 PIL, 1 side',
            widthIn: 24,
            lengthIn: 12,
            attachedFaces: 1,
            sizeIsProjection: true,
          },
        ],
      },
      {
        name: 'Walls',
        conditions: [
          { kind: 'band', name: '12" Wall', widthIn: 12 },
          { kind: 'band', name: '24" Shear wall', widthIn: 24 },
          { kind: 'band', name: '36" Core wall', widthIn: 36 },
        ],
      },
      {
        name: 'Misc',
        conditions: [
          { kind: 'band', name: 'Curb 6x12', widthIn: 6, heightIn: 12 },
          { kind: 'area', name: '4" Housekeeping pad', depthIn: 4 },
          { kind: 'linear', name: 'Slab edge' },
          { kind: 'count', name: 'Stair' },
        ],
      },
    ],
  },
  {
    name: '05 50 00 Metal Fabrications',
    folders: [
      {
        name: 'Embeds',
        conditions: [
          { kind: 'count', name: 'Embed plate' },
          { kind: 'count', name: 'Anchor bolt' },
          { kind: 'linear', name: 'Edge angle' },
        ],
      },
    ],
  },
]

/** Concrete's conditions with a volume take the concrete waste (an area without a depth has none). */
const withConcreteWaste = (tree: readonly FolderSpec[]): FolderSpec[] =>
  tree.map((folder) => ({
    ...folder,
    ...(folder.folders ? { folders: withConcreteWaste(folder.folders) } : {}),
    ...(folder.conditions
      ? {
          conditions: folder.conditions.map((condition) =>
            condition.kind === 'count' ||
            condition.kind === 'linear' ||
            (condition.kind === 'area' && !condition.depthIn && !condition.volume)
              ? condition
              : { ...condition, waste: CONCRETE_WASTE },
          ),
        }
      : {}),
  }))

/**
 * Concrete's formwork, square feet of contact area, each column filled for the conditions its
 * quantities exist on: both sides of walls, footings and beams (Height − Deduct for a beam under a
 * slab), slab and deck edges (Perimeter × Thickness), and columns and spread footings (a pilaster's
 * Contact area is net of its faces against the wall, TF1).
 */
const CONCRETE_FORMWORK: readonly PdfCustomColumn[] = [
  {
    id: 'forms-sides',
    name: 'Side forms (SFCA)',
    kind: 'formula',
    expression: '2 * [Wall Area]',
    decimals: 2,
  },
  {
    id: 'forms-edges',
    name: 'Edge forms (SFCA)',
    kind: 'formula',
    expression: '[Perimeter] * [Thickness]',
    decimals: 2,
  },
  {
    id: 'forms-contact',
    name: 'Column forms (SFCA)',
    kind: 'formula',
    expression: '[Contact Area]',
    decimals: 2,
  },
]

/**
 * The Clear height field (the set's property as a field): a length that zones set, so the Shoring
 * band reads `[Clear height]` per part.
 */
const CLEAR_HEIGHT_FIELD: PdfField = {
  id: 'clear-height',
  name: 'Clear height',
  kind: 'length',
  order: 0,
}

/**
 * The Edge type field (edge tags become a choice field with several values in tags mode, applying
 * to edges), with the values the Concrete guide declares (`src/guides/starters/concrete.ts`), so a
 * slab's edges can be tagged at once.
 */
const EDGE_TYPE_FIELD: PdfField = {
  id: 'concrete-edge-type',
  name: 'Edge type',
  kind: 'choice',
  order: 1,
  several: 'tags',
  appliesTo: 'edges',
  choices: [
    'Glazing system',
    'Exterior other',
    'Interior',
    'Stair or opening',
    'Elevator shaft',
  ].map((name, index) => ({ id: `concrete-edge-type-${index + 1}`, name })),
}

/**
 * The plan's Shoring band: the first band whose clear height holds, written in the between form the
 * rule editor shows (over From, up to To); over 20′ otherwise. Imperial, as every starter is.
 */
const SHORING_BAND: PdfCustomColumn = {
  id: 'shoring-band',
  name: 'Shoring band',
  kind: 'rule',
  bands: [
    { when: "[Clear height] <= 10'", label: 'A · up to 10′' },
    { when: "[Clear height] > 10' and [Clear height] <= 14'", label: 'B · 10′ to 14′' },
    { when: "[Clear height] > 14' and [Clear height] <= 20'", label: 'C · 14′ to 20′' },
  ],
  otherwise: { label: 'D · over 20′' },
}

/**
 * Concrete's deck formwork by clear height: the fields, the Shoring band and the view "Deck by
 * shoring band": the Deck soffit's area by band, then by clear height.
 */
const concreteShoring: ExtraSpec = (conditions) => {
  const soffit = conditions.find((condition) => condition.name === 'Deck soffit')!
  const setup = defaultTakeoffSummarySetup()
  setup.breakdown = [
    { kind: 'column', columnId: SHORING_BAND.id },
    { kind: 'field', fieldId: CLEAR_HEIGHT_FIELD.id },
  ]
  setup.columns = [
    { id: 'condition', widthPx: null },
    { id: 'quantity1', widthPx: null },
  ]
  setup.filter.conditionIds = [soffit.id]
  // VF14: adds and deducts, where a Void's negative volume nets out.
  const countedAs = defaultTakeoffSummarySetup()
  countedAs.breakdown = [{ kind: 'field', fieldId: COUNTS_AS_FIELD_ID }]
  countedAs.columns = (['condition', 'quantity1', 'quantity3'] as const).map((id) => ({
    id,
    widthPx: null,
  }))
  return {
    fields: [
      structuredClone(CLEAR_HEIGHT_FIELD),
      structuredClone(EDGE_TYPE_FIELD),
      { ...structuredClone(HOLE_TYPE_FIELD), usedBy: [soffit.folderId!] },
      { ...structuredClone(FORMED_AREA_FIELD), usedBy: [soffit.folderId!] },
      countsAsFieldOf([]),
      placementFieldOf([]),
    ],
    columns: [structuredClone(SHORING_BAND)],
    views: [
      { id: 'concrete-deck-by-shoring-band', name: 'Deck by shoring band', setup },
      { id: 'concrete-by-counts-as', name: 'By Counts as', setup: countedAs },
    ],
  }
}

// ── Other trades (leaner) ──

const DRYWALL: readonly FolderSpec[] = [
  {
    name: '09 22 16 Non-Structural Metal Framing',
    conditions: [
      { kind: 'linear', name: '3-5/8" MTL stud 16" o.c.' },
      { kind: 'linear', name: '6" MTL stud 16" o.c.' },
      { kind: 'linear', name: 'Furring channel' },
    ],
  },
  {
    name: '09 21 16 Gypsum Board Assemblies',
    conditions: [
      { kind: 'linear', name: 'A1 5/8" GWB 1 side' },
      { kind: 'linear', name: 'A2 5/8" GWB 2 sides' },
      { kind: 'linear', name: 'A3 Shaft wall' },
      { kind: 'area', name: 'GWB ceiling' },
      { kind: 'linear', name: 'GWB soffit' },
    ],
  },
  {
    name: '09 51 00 Acoustical Ceilings',
    conditions: [
      { kind: 'area', name: 'ACT 2x2', waste: 5 },
      { kind: 'area', name: 'ACT 2x4', waste: 5 },
    ],
  },
]

const FLOORING: readonly FolderSpec[] = [
  {
    name: '09 65 00 Resilient Flooring',
    conditions: [
      { kind: 'area', name: 'LVT', waste: 10 },
      { kind: 'area', name: 'Sheet vinyl', waste: 10 },
      { kind: 'linear', name: '4" Rubber base', waste: 5 },
    ],
  },
  {
    name: '09 68 00 Carpeting',
    conditions: [
      { kind: 'area', name: 'Carpet tile', waste: 5 },
      { kind: 'area', name: 'Broadloom carpet', waste: 10 },
    ],
  },
  {
    name: '09 30 00 Tiling',
    conditions: [
      { kind: 'area', name: 'Floor tile', waste: 10 },
      { kind: 'area', name: 'Wall tile', waste: 10 },
      { kind: 'linear', name: 'Tile base', waste: 5 },
    ],
  },
  {
    name: 'Transitions',
    conditions: [{ kind: 'count', name: 'Transition strip' }],
  },
]

const PAINTING: readonly FolderSpec[] = [
  {
    name: '09 91 23 Interior Painting',
    conditions: [
      { kind: 'linear', name: 'Paint walls' },
      { kind: 'area', name: 'Paint ceilings' },
      { kind: 'linear', name: 'Paint soffits' },
      { kind: 'count', name: 'Paint door' },
      { kind: 'count', name: 'Paint frame' },
    ],
  },
  {
    name: '09 91 13 Exterior Painting',
    conditions: [
      { kind: 'linear', name: 'Exterior walls' },
      { kind: 'linear', name: 'Railings' },
    ],
  },
]

const ROOFING: readonly FolderSpec[] = [
  {
    name: '07 54 00 Thermoplastic Membrane Roofing',
    conditions: [
      { kind: 'area', name: 'Roof membrane', waste: 10 },
      { kind: 'area', name: 'Roof insulation', waste: 5 },
      { kind: 'area', name: 'Cover board', waste: 5 },
    ],
  },
  {
    name: '07 62 00 Sheet Metal Flashing and Trim',
    conditions: [
      { kind: 'linear', name: 'Edge metal' },
      { kind: 'linear', name: 'Coping' },
      { kind: 'linear', name: 'Counterflashing' },
    ],
  },
  {
    name: '07 72 00 Roof Accessories',
    conditions: [
      { kind: 'count', name: 'Roof drain' },
      { kind: 'count', name: 'Pipe penetration' },
      { kind: 'count', name: 'Roof hatch' },
    ],
  },
]

const SITEWORK: readonly FolderSpec[] = [
  {
    name: '32 12 16 Asphalt Paving',
    conditions: [
      { kind: 'area', name: '3" Asphalt paving', depthIn: 3, waste: 5 },
      { kind: 'area', name: '6" Aggregate base', depthIn: 6, waste: 5 },
    ],
  },
  {
    name: '32 13 13 Concrete Paving',
    conditions: [
      { kind: 'area', name: '6" Concrete paving', depthIn: 6, waste: 5 },
      { kind: 'area', name: '4" Sidewalk', depthIn: 4, waste: 5 },
    ],
  },
  {
    name: '32 16 13 Curbs and Gutters',
    conditions: [{ kind: 'linear', name: 'Curb and gutter' }],
  },
  {
    name: '32 17 23 Pavement Markings',
    conditions: [
      { kind: 'linear', name: '4" Striping' },
      { kind: 'count', name: 'Parking stall' },
      { kind: 'count', name: 'ADA symbol' },
    ],
  },
]

const MASONRY: readonly FolderSpec[] = [
  {
    name: '04 22 00 Concrete Unit Masonry',
    conditions: [
      { kind: 'band', name: '8" CMU wall', widthIn: 8, waste: 5 },
      { kind: 'band', name: '12" CMU wall', widthIn: 12, waste: 5 },
      { kind: 'linear', name: 'Bond beam' },
      { kind: 'linear', name: 'Lintel' },
      { kind: 'linear', name: 'Control joint' },
    ],
  },
  {
    name: '04 20 00 Unit Masonry',
    conditions: [{ kind: 'band', name: 'Brick veneer', widthIn: 4, waste: 5 }],
  },
]

/** The starters, in the order the pickers list them. */
export const STARTER_TEMPLATES: readonly PdfTemplateDocument[] = Object.freeze([
  starter(
    'concrete',
    'Concrete',
    'Footings, foundation walls, slabs, mats with transitions and wedges, decks, beams, columns, walls and embeds in MasterFormat families; volume with 5 % waste and formwork columns; deck soffit by clear height and shoring band; a view by Counts as.',
    // TP1: Placement says where a solid draws and moves no quantity, so it is no tab's column.
    withConcreteWaste(CONCRETE).map((folder) => ({
      ...folder,
      hiddenFields: [PLACEMENT_FIELD_ID],
    })),
    { waste: ['quantity3-waste'], formulas: CONCRETE_FORMWORK },
    concreteShoring,
  ),
  starter(
    'drywall',
    'Drywall & framing',
    'Metal stud framing, gypsum board wall types, ceilings and soffits, acoustical ceilings.',
    DRYWALL,
    { waste: ['quantity1-waste'] },
  ),
  starter(
    'flooring',
    'Flooring',
    'Resilient flooring, carpet, tile and base, with the usual waste on the area.',
    FLOORING,
    { waste: ['quantity1-waste'] },
  ),
  starter(
    'painting',
    'Painting',
    'Interior walls, ceilings, soffits, doors and frames; exterior walls and railings.',
    PAINTING,
    { waste: [] },
  ),
  starter(
    'roofing',
    'Roofing',
    'Membrane, insulation and cover board, edge metal and flashing, drains and penetrations.',
    ROOFING,
    { waste: ['quantity1-waste'] },
  ),
  starter(
    'sitework',
    'Sitework & paving',
    'Asphalt and concrete paving with their base, curbs and gutters, striping and markings.',
    SITEWORK,
    { waste: ['quantity3-waste'] },
  ),
  starter(
    'masonry',
    'Masonry',
    'CMU walls and brick veneer (wall area with waste), bond beams, lintels and control joints.',
    MASONRY,
    { waste: ['quantity2-waste'] },
  ),
])
