/**
 * Draw zone (`ZN`, Takeoff › Draw zone; zones set fields since takeoff-fields.md F12): draws a zone
 * in the Area tool's sketch session (`../measure/chain`; always, since
 * pdf-sketch-look-and-line-drag.md S5): its drawing tools (Rectangle first), several outlines with
 * holes, modify tools, typed lengths in the badges, snapping, the veil. Closing the first outline
 * saves the zone at once (S6) unless ⇧ is held or another step came before; else Enter or Finish.
 * The bar holds the zone's **Fields** chip (the One list picker over every choice field a zone can
 * set, U3: a choice per field, those without zones too, so a zone continuing on another sheet takes
 * the same value; those on this page cannot be picked; Create names a new choice of the field,
 * which the zone drawn brings into being, F16, and with no choice field yet the first field too)
 * and **Color** (the first choice's swatch, or one chosen here, which a new choice takes as its
 * swatch and the zone of a choice that has one keeps as its own; its popover's slider is the new
 * zone's tint) in place of the Area tool's Condition, first on the bar (S8). Detect acts in its
 * Line, with the switch shared with the other tools.
 *
 * After the chip, a field per number, length or yes/no field zones of the document already set
 * (Repeat, F18, always): what the zone gives besides its choices. The values go with each zone drawn
 * and stay for the next one. Fields the drawing reads are never offered (F8).
 *
 * A finished region is checked against the document at once: one that overlaps a zone giving one
 * of its fields on that page or takes a choice used there is refused with its message and nothing
 * is added (the sketch stays to be fixed). Otherwise the step carries a `zone` request (the app adds
 * the zone markup with `addDrawnZoneMutation`, making the document's first choice field "Zones" in
 * the same undo step when there is none) and the tool stays for the next zone: each field's next
 * choice free on the page after a choice, else the name one up ("Bay 1" → "Bay 2"). It starts on the
 * first field's sticky choice (`stickyCategories`) when that is free on the page, else on its first
 * free choice. A choice clicked in the sidebar reaches the running tool as a typed value
 * (`categoryChipValue`), as a pick does: taken when it is of a field a zone can set and free on the
 * page, else ignored.
 */
import { nearestDesignUnits } from '../../../units/length'
import { withTraits } from '../../../shell/tools/hosted-tool-traits'
import { FIRST_ZONE_FIELD_NAME, zoneStyleOf } from '../../commands/zones'
import {
  ZONE_COLOR_FIELD,
  ZONE_NEW_SET_ID,
  ZONE_TINT_FIELD,
  ZONE_VALUE_FIELD,
  zoneCategoryStatusField,
  zoneValueField,
  zoneValueOfInput,
} from '../../inspector/zone-fields'
import {
  DEFAULT_MARKUP_STATUS_ID,
  PDF_ZONE_OPACITY,
  type PdfFillPattern,
  type PdfMarkup,
  type PdfMarkupStyle,
  type PdfZoneMarkup,
} from '../../model/markup'
import type {
  PdfField,
  PdfFieldPlaceValues,
  PdfFieldValue,
  PdfFieldValues,
} from '../../model/field'
import { REPEAT_FIELD_ID } from '../../model/field'
import type { PdfMeasureVertex } from '../../model/measurement'
import { copyLoops } from '../../model/region'
import {
  orderedZoneFields,
  ZONES_LAYER_ID,
  zoneFieldRefusal,
  zoneGives,
  zoneLabelOf,
} from '../../model/zone'
import { zoneLengthPreferences } from '../../takeoff/zone-values'
import { zonePlacementRefusal } from '../../model/zone-validation'
import {
  documentFields,
  documentZones,
  fieldChoiceNamed,
  firstZoneValue,
  nextZoneColor,
  nextZoneValue,
  zoneChoiceFields,
  zoneNameTaken,
  zoneReadOnlyFields,
  zoneValueFields,
  zoneValueSets,
} from '../../takeoff/zones'
import type {
  PdfHostedTool,
  PdfToolContext,
  PdfToolEvent,
  PdfToolPreview,
  PdfToolStatusField,
  PdfToolStatusRow,
  PdfToolStep,
} from '../common'
import {
  barOpacityPart,
  barValue,
  fillPatternStatusField,
  PDF_DRAWING_TRAITS,
  readCategoryChipValue,
} from '../common'
import {
  applyFillPatternPatch,
  FILL_PATTERN_BAR_FIELDS,
  fillPatternBarPatch,
  fillPatternFieldState,
} from '../../model/fill-pattern-edit'
import {
  beginChainMeasure,
  type ChainMeasureState,
  chainMeasureBusy,
  chainMeasurePreview,
  chainMeasureSteps,
  chainMeasureTakesLookAhead,
  chainMeasureTakesTab,
  reduceChainMeasure,
  withSketch,
} from '../measure/chain/chain-measure'
import { chainMeasureStatusRow } from '../measure/chain'
import { appLinearDetectMemory } from '../measure/chain/linear-detect'
import {
  appSketchOffsetMemory,
  type PdfSketchOffsetMemory,
  withSketchOffsetMemory,
} from '../../measure/sketch/offset-memory'
import {
  MEASURE_CATEGORIES_FIELD,
  MEASURE_EDGE_TAGS_FIELD,
  MEASURE_TYPE_FIELD,
  stickyCategories,
} from '../measure/chain/measure-tool-common'
import {
  pdfSketchEndButtons,
  pdfSketchTakesModClick,
  pdfSketchTakesSpace,
  pdfSketchTypes,
  rememberedSketchMode,
  rememberSketchMode,
} from '../../measure/sketch/sketch-session'
import { pdfSketchMoveSlots } from '../../measure/sketch/sketch-grip-move'

export { ZONE_COLOR_FIELD, ZONE_VALUE_FIELD }

export const PDF_DRAW_ZONE_TOOL_ID = 'pdf-draw-zone'
export const PDF_DRAW_ZONE_CHORD = 'ZN'
export const ZONE_NAME_BLANK_TOOL_MESSAGE = 'Type a name for the zone.'

/** What Draw zone hands the app: a zone to add (`addDrawnZoneMutation`). */
export interface PdfZoneRequest {
  kind: 'zone'
  /**
   * The field values it gives (F12), choices and numbers, by field id. No choice: the document has
   * no choice field; the app makes `newFieldName` first with the choice `name` (one undo step).
   */
  zoneFields: PdfFieldPlaceValues
  /** The name of the choice field the app makes when there is none. */
  newFieldName: string
  /** The first choice drawn with; with no choice field yet, the choice of the field to be made. */
  name: string
  pageId: string
  loops: PdfMeasureVertex[][]
  /** The color chosen in the bar (`NewZoneInput.color`); absent: the choice's swatch. */
  color?: string
  /** The bar's Pattern; absent: none. */
  fillPattern?: PdfFillPattern
  /** The tint set in the bar's Color popover; absent: a new zone's default. */
  fillOpacity?: number
}

export interface PdfZoneToolStep<S> extends PdfToolStep<S> {
  request?: PdfZoneRequest
}

export interface PdfDrawZoneState {
  /** The Area tool's drawing (an area run whose drafts become the zone). */
  inner: ChainMeasureState
  /**
   * The chosen choices by field id (`drawZoneChoices` reads them); empty: the first field's `name`,
   * or with no choice field yet the choice of the field the first zone makes.
   */
  choices: Record<string, string>
  /** The first choice drawn with (field order); with no field yet, the choice of the one made. */
  name: string
  /** The color shown: the first choice's swatch, or the one picked in the bar. */
  color: string
  /** The color was picked in the bar (it no longer follows the choice). */
  colorChosen: boolean
  /** The bar's number, length and yes/no values by field id (F12); kept for the next zone. */
  values?: PdfFieldValues
  /** The bar's Pattern, kept for the next zone; absent: none. */
  fillPattern?: PdfFillPattern
  /** The tint set in the bar's Color popover, kept for the next zone; absent: the default. */
  fillOpacity?: number
}

const ZONE_VALUE_PREFIX = zoneValueField('')

/**
 * The number, length and yes/no fields the bar offers: those a zone can set that zones of the
 * document already give, with Repeat (F18) always, in field order. Others are set on a zone in the
 * Inspector first.
 */
export function drawZoneValueFields(context: Pick<PdfToolContext, 'document'>): PdfField[] {
  const zones = documentZones(context.document)
  return zoneValueFields(context.document).filter(
    (field) => field.id === REPEAT_FIELD_ID || zones.some((zone) => zoneGives(zone, field.id)),
  )
}

/** The bar's values of the fields it offers (others left out). */
function drawValues(state: PdfDrawZoneState, context: PdfToolContext): PdfFieldValues {
  const values: PdfFieldValues = {}
  for (const field of drawZoneValueFields(context)) {
    const value = state.values?.[field.id]
    if (value !== undefined && zoneFieldRefusal(field, value) === null) values[field.id] = value
  }
  return values
}

/**
 * The choices the tool draws with, in field order: the chosen choices of fields a zone can still
 * set, else the first field's `name`; empty with no choice field yet (the first zone makes one).
 */
export function drawZoneChoices(
  state: Pick<PdfDrawZoneState, 'choices' | 'name'>,
  context: Pick<PdfToolContext, 'document'>,
): Record<string, string> {
  const fields = zoneChoiceFields(context.document)
  const kept = Object.fromEntries(
    Object.entries(state.choices).filter(([id]) => fields.some((field) => field.id === id)),
  )
  if (Object.keys(kept).length)
    return orderedZoneFields(documentFields(context.document), kept) as Record<string, string>
  return fields[0] ? { [fields[0].id]: state.name } : {}
}

/** The swatch of the zone drawn with `choices`: its first choice's (`name` with no field yet). */
function drawSwatch(
  document: Pick<PdfToolContext['document'], 'records'>,
  choices: Record<string, string>,
  name: string,
): string {
  const [first] = Object.entries(choices)
  return first ? nextZoneColor(document, first[0], first[1]) : nextZoneColor(document, '', name)
}

/** The drawing's style: the zone's color and tint (the rubber band and the sketch). */
const drawingStyle = (color: string, fillOpacity?: number): PdfMarkupStyle =>
  zoneStyleOf(color, fillOpacity)

const withColor = (state: PdfDrawZoneState, color: string, chosen: boolean): PdfDrawZoneState => {
  const style = drawingStyle(color, state.fillOpacity)
  const { inner } = state
  return {
    ...state,
    color,
    colorChosen: chosen,
    inner: {
      ...inner,
      setup: { ...inner.setup, style },
      sketch: inner.sketch ? { ...inner.sketch, style } : null,
    },
  }
}

/** The page the tool offers values for. */
const drawPageId = (context: PdfToolContext): string => context.stack.slots[0]?.pageId ?? ''

/** The choice a zone of `fieldId` starts on: the field's sticky choice when free here, else the first. */
function startZoneValue(context: PdfToolContext, fieldId: string): string {
  const { document } = context
  const pageId = drawPageId(context)
  const sticky = stickyCategories(document)[fieldId]
  // A sticky name outlives its choice: a deleted one is not brought back.
  return sticky !== undefined &&
    fieldChoiceNamed(document, fieldId, sticky) !== undefined &&
    !zoneNameTaken(document, fieldId, pageId, sticky)
    ? sticky
    : firstZoneValue(document, fieldId, pageId)
}

export function beginDrawZone(context: PdfToolContext): PdfDrawZoneState {
  const fieldId = zoneChoiceFields(context.document)[0]?.id ?? null
  const name = fieldId ? startZoneValue(context, fieldId) : 'Zone 1'
  const choices: Record<string, string> = fieldId ? { [fieldId]: name } : {}
  const color = drawSwatch(context.document, choices, name)
  const area = beginChainMeasure('measure-area', context, {
    memory: null,
    detectMemory: appLinearDetectMemory,
  })
  // A zone's edges take no tags: the Area tool's sticky edge tags stay out.
  const { edgeTags: _edgeTags, ...setup } = area.setup
  // Rectangle first, as Draw zone always started, until the bar's Draw chooses another tool.
  const sketchTool = rememberedSketchMode(context, PDF_DRAW_ZONE_TOOL_ID) ?? 'rectangle'
  // Detect follows the switch shared with the other tools; it only acts in the Line tool, so not
  // until the bar's Draw chooses it.
  const inner = withSketch({ ...area, setup, sketchTool }, true)
  return withColor({ inner, choices, name, color, colorChosen: false }, color, false)
}

const HEX = /^#[0-9a-f]{6}$/

/** A zone field of the bar, or null for another field. */
function typed(
  state: PdfDrawZoneState,
  field: string | null,
  value: unknown,
  context: PdfToolContext,
): PdfZoneToolStep<PdfDrawZoneState> | null {
  switch (field) {
    case ZONE_VALUE_FIELD: {
      // A pick under a field's heading sets that field's choice (D1): a field a zone can set (U3,
      // F8), a choice free on this page; '' clears it, never the last. A new field's (no choice
      // field yet) is the choice of the field the first zone makes.
      const chosen = readCategoryChipValue(value)
      if (!chosen) return { state }
      const name = chosen.name.trim()
      const current = drawZoneChoices(state, context)
      const fields = zoneChoiceFields(context.document)
      let next: PdfDrawZoneState
      if (chosen.setId === ZONE_NEW_SET_ID) {
        if (!name || fields.length) return { state }
        next = { ...state, choices: {}, name }
      } else if (!fields.some((item) => item.id === chosen.setId)) return { state }
      else if (!name) {
        if (current[chosen.setId] === undefined || Object.keys(current).length < 2) return { state }
        const { [chosen.setId]: _gone, ...rest } = current
        next = { ...state, choices: rest }
      } else {
        if (zoneNameTaken(context.document, chosen.setId, drawPageId(context), name))
          return { state }
        // A choice the field has is drawn as the field writes it ("l3" picks "L3").
        const written = fieldChoiceNamed(context.document, chosen.setId, name)?.name ?? name
        const choices = orderedZoneFields(documentFields(context.document), {
          ...current,
          [chosen.setId]: written,
        }) as Record<string, string>
        next = { ...state, choices }
      }
      // `name` follows the first choice (the choice of the field the first zone makes, with none).
      const drawn = drawZoneChoices(next, context)
      next = { ...next, name: Object.values(drawn)[0] ?? next.name }
      return {
        state: state.colorChosen
          ? next
          : withColor(next, drawSwatch(context.document, drawn, next.name), false),
      }
    }
    case ZONE_COLOR_FIELD: {
      const color = String(value).toLowerCase()
      return { state: HEX.test(color) ? withColor(state, color, true) : state }
    }
    case ZONE_TINT_FIELD: {
      const percent = Number(value)
      if (!Number.isFinite(percent) || percent <= 0 || percent > 100) return { state }
      const next = { ...state, fillOpacity: percent / 100 }
      return { state: withColor(next, state.color, state.colorChosen) }
    }
    case FILL_PATTERN_BAR_FIELDS.pattern:
    case FILL_PATTERN_BAR_FIELDS.color:
    case FILL_PATTERN_BAR_FIELDS.spacingMm:
    case FILL_PATTERN_BAR_FIELDS.angleDeg: {
      const patch = fillPatternBarPatch(field, value)
      if (!patch) return { state }
      const { fillPattern: _old, ...rest } = state
      const fillPattern = applyFillPatternPatch(state.fillPattern, patch)
      return { state: fillPattern ? { ...rest, fillPattern } : rest }
    }
    // The Area tool's Condition is not offered: a zone is no takeoff object; nor Edge tags.
    case MEASURE_TYPE_FIELD:
    case MEASURE_EDGE_TAGS_FIELD:
      return { state }
  }
  if (field?.startsWith(ZONE_VALUE_PREFIX)) {
    const id = field.slice(ZONE_VALUE_PREFIX.length)
    const definition = drawZoneValueFields(context).find((item) => item.id === id)
    if (!definition) return { state }
    const values: PdfFieldValues = { ...state.values }
    const next = zoneValueOfInput(definition, value)
    if (next === null) delete values[id]
    else if (next !== undefined && zoneFieldRefusal(definition, next) === null) values[id] = next
    else return { state }
    return { state: { ...state, values } }
  }
  return null
}

/**
 * A zone markup as Draw zone would add it (the preview's draft; never saved as it is). With no
 * choice (no choice field yet) it is named by its `name`.
 */
export function drawnZone(
  state: Pick<PdfDrawZoneState, 'name' | 'color' | 'fillPattern' | 'fillOpacity'>,
  zoneFields: PdfFieldPlaceValues,
  pageId: string,
  loops: readonly (readonly PdfMeasureVertex[])[],
): PdfZoneMarkup {
  return {
    id: 'pdf-tool-draft',
    pageId,
    kind: 'zone',
    geometry: { loops: copyLoops(loops) },
    subject: zoneLabelOf({ zoneFields, subject: state.name }),
    author: '',
    statusId: DEFAULT_MARKUP_STATUS_ID,
    layerId: ZONES_LAYER_ID,
    comments: [],
    createdAt: '',
    modifiedAt: '',
    locked: false,
    style: {
      ...zoneStyleOf(state.color, state.fillOpacity),
      ...(state.fillPattern ? { fillPattern: state.fillPattern } : {}),
    },
    zoneFields,
  } as PdfZoneMarkup
}

/** Everything the zone drawn gives: its choices, then the bar's values (field order). */
function drawZoneFields(state: PdfDrawZoneState, context: PdfToolContext): PdfFieldPlaceValues {
  return orderedZoneFields(documentFields(context.document), {
    ...drawValues(state, context),
    ...drawZoneChoices(state, context),
  })
}

export function reduceDrawZone(
  state: PdfDrawZoneState,
  event: PdfToolEvent,
  context: PdfToolContext,
): PdfZoneToolStep<PdfDrawZoneState> {
  if (event.type === 'typed') {
    const step = typed(state, event.input.field, event.input.value, context)
    if (step) return step
  }
  // No condition, chain or justification memory: a zone writes none. Only Detect's switch.
  const { commit, unsaved, ...rest } = reduceChainMeasure(
    state.inner,
    event,
    context,
    null,
    null,
    null,
    appLinearDetectMemory,
  )
  const inner = rest.state
  rememberSketchMode(context, PDF_DRAW_ZONE_TOOL_ID, event, inner.sketch)
  const next: PdfDrawZoneState = { ...state, inner }
  const draft = commit?.[0]
  if (!draft || draft.kind !== 'measure-area') return { ...rest, state: next }
  const loops = (draft.geometry as { loops: PdfMeasureVertex[][] }).loops
  const choices = drawZoneChoices(state, context)
  const zoneFields = drawZoneFields(state, context)
  const name = state.name.trim()
  // A refusal adds nothing; the sketch stays to be fixed: as it was before Enter's Finish, or with
  // the outline whose close saved it (S6).
  const refused = (error: string): PdfZoneToolStep<PdfDrawZoneState> => {
    const closed =
      unsaved?.sketch?.machine.session?.chains !== state.inner.sketch?.machine.session?.chains
    const kept = (closed ? unsaved : null) ?? (state.inner.sketch ? state.inner : inner)
    return { ...rest, state: { ...state, inner: { ...kept, error } }, error }
  }
  if (!Object.keys(choices).length && !name) return refused(ZONE_NAME_BLANK_TOOL_MESSAGE)
  const refusal = zonePlacementRefusal(
    documentZones(context.document),
    zoneFields,
    draft.pageId,
    loops,
  )
  if (refusal) return refused(refusal)
  // The tool stays: each field's next choice free on this page, or the name one up, its color
  // following.
  const added = drawnZone(state, zoneFields, draft.pageId, loops)
  const after = {
    records: {
      ...context.document.records,
      markups: [...context.document.records.markups, added as PdfMarkup],
    },
  }
  const step = (fieldId: string, value: string) =>
    nextZoneValue(context.document, after, fieldId, draft.pageId, value)
  // No choice field yet: the name is typed (or the first choice of the field Create makes), so the
  // next is the name one up that no zone on the page reads ("Bay 1" → "Bay 2").
  const typedName = () => {
    const taken = new Set(
      documentZones(after)
        .filter((zone) => zone.pageId === draft.pageId)
        .map((zone) => zoneLabelOf(zone).trim().toLocaleLowerCase()),
    )
    const trimmed = name || 'Zone 1'
    if (!taken.has(trimmed.toLocaleLowerCase())) return trimmed
    const match = /^(.*?)(\d+)(\D*)$/.exec(trimmed)
    const [stem, start, tail] = match
      ? [match[1], Number(match[2]), match[3]]
      : [`${trimmed} `, 1, '']
    for (let n = start + 1; ; n++) {
      const candidate = `${stem}${n}${tail}`
      if (!taken.has(candidate.toLocaleLowerCase())) return candidate
    }
  }
  const advancedChoices = Object.fromEntries(
    Object.entries(choices).map(([fieldId, value]) => [fieldId, step(fieldId, value)]),
  )
  const [first] = Object.values(advancedChoices)
  const advanced: PdfDrawZoneState = {
    ...next,
    choices: advancedChoices,
    name: first ?? typedName(),
  }
  return {
    ...rest,
    state: state.colorChosen
      ? advanced
      : withColor(advanced, drawSwatch(after, advancedChoices, advanced.name), false),
    // The zone is the item (Repeat).
    saved: true,
    request: {
      kind: 'zone',
      zoneFields,
      newFieldName: FIRST_ZONE_FIELD_NAME,
      pageId: draft.pageId,
      name,
      loops: copyLoops(loops),
      ...(state.colorChosen ? { color: state.color } : {}),
      ...(state.fillPattern ? { fillPattern: structuredClone(state.fillPattern) } : {}),
      ...(state.fillOpacity !== undefined ? { fillOpacity: state.fillOpacity } : {}),
    },
  }
}

/** The Area drawing's preview with its area drafts drawn as the zone. */
export function drawZonePreview(
  state: PdfDrawZoneState,
  context: PdfToolContext,
): PdfToolPreview | null {
  const preview = chainMeasurePreview(state.inner, context)
  if (!preview) return null
  const zoneFields = drawZoneFields(state, context)
  return {
    ...preview,
    drafts: preview.drafts.map((draft) =>
      draft.kind === 'measure-area'
        ? drawnZone(state, zoneFields, draft.pageId, draft.geometry.loops)
        : draft,
    ),
  }
}

export const drawZoneBusy = (state: PdfDrawZoneState): boolean => chainMeasureBusy(state.inner)

/** Fields and Color: the bar's zone fields (in place of the Area tool's Condition). */
function zoneStatusFields(
  state: PdfDrawZoneState,
  context: PdfToolContext | null,
): PdfToolStatusField[] {
  const choices = context ? drawZoneChoices(state, context) : {}
  const count = Object.keys(choices).length
  return [
    // No choice field yet: the value goes into the first field, made with the zone.
    zoneCategoryStatusField({
      sets: context ? zoneValueSets(context.document, [drawPageId(context)]) : [],
      chosen: Object.fromEntries(Object.entries(choices).map(([id, name]) => [id, { name }])),
      clearable: () => count > 1,
      summary: count ? zoneLabelOf({ zoneFields: choices, subject: state.name }) : state.name,
      color: state.color,
      ...(context ? { readOnly: zoneReadOnlyFields(context.document) } : {}),
    }),
    ...(context ? valueStatusFields(state, context) : []),
    {
      kind: 'fill',
      field: ZONE_COLOR_FIELD,
      label: 'Color',
      value: { value: state.color, mixed: false },
      noNone: true,
      colorName: 'Zone color',
      opacity: barOpacityPart(
        ZONE_TINT_FIELD,
        barValue(Math.round((state.fillOpacity ?? PDF_ZONE_OPACITY.fill) * 100)),
        1,
      ),
    },
    fillPatternStatusField(fillPatternFieldState([state.fillPattern])!),
  ]
}

/** A number as the bar writes it: as typed, without float noise. */
const numberText = (value: PdfFieldValue | undefined): string =>
  typeof value === 'number' ? String(Number(value.toFixed(6))) : ''

/** A field per number, length or yes/no field the bar offers (`drawZoneValueFields`), after the chip. */
function valueStatusFields(state: PdfDrawZoneState, context: PdfToolContext): PdfToolStatusField[] {
  const pageId = context.stack.slots[0]?.pageId ?? ''
  const length = zoneLengthPreferences(context.document, pageId)
  return drawZoneValueFields(context).map((definition): PdfToolStatusField => {
    const field = zoneValueField(definition.id)
    const value = state.values?.[definition.id]
    if (definition.kind === 'length')
      return {
        kind: 'length',
        field,
        label: definition.name,
        name: `Zone ${definition.name}`,
        valueMm: typeof value === 'number' ? value : 0,
        units: nearestDesignUnits(length.displayUnits),
        preferences: length,
      }
    if (definition.kind === 'boolean')
      return {
        kind: 'choice',
        field,
        label: definition.name,
        as: 'select',
        value: value === true ? 'yes' : value === false ? 'no' : '',
        options: [
          { value: '', label: '—', tooltip: `No ${definition.name}` },
          { value: 'yes', label: 'Yes', tooltip: 'Yes' },
          { value: 'no', label: 'No', tooltip: 'No' },
        ],
      }
    return {
      kind: 'text',
      field,
      label: definition.name,
      name: `Zone ${definition.name}`,
      value: numberText(value),
    }
  })
}

/** The Area tool's bar as Draw zone's: its title and keys, the zone fields for the Condition. */
export function drawZoneStatusRow(
  state: PdfDrawZoneState,
  context: PdfToolContext | null,
): PdfToolStatusRow {
  const base = context
    ? chainMeasureStatusRow(state.inner, context.document, context.paperUnits)
    : null
  const zoneFields = zoneStatusFields(state, context)
  // A zone takes no hand categories (TK16): the Area tool's Categories chip is left out.
  const fields = (base?.row?.fields ?? []).flatMap((field) =>
    'field' in field && field.field === MEASURE_TYPE_FIELD
      ? zoneFields
      : 'field' in field &&
          (field.field === MEASURE_CATEGORIES_FIELD || field.field === MEASURE_EDGE_TAGS_FIELD)
        ? []
        : [field],
  )
  return {
    ...(base ?? { prompt: '', error: null }),
    label: 'Active takeoff tool',
    className: 'pdf-markup-tool-status',
    slot: 'after',
    title: 'Draw zone',
    keys: PDF_DRAW_ZONE_CHORD,
    error: state.inner.error || base?.error || null,
    row: { fields: base ? fields : zoneFields },
    // Save zone, Close outline or Done; Discard points, Discard outlines or Cancel.
    ...(state.inner.sketch
      ? pdfSketchEndButtons(state.inner.sketch, { tool: 'draw zone', item: 'zone' })
      : { cancel: { label: 'Cancel draw zone', command: { run: 'end' } } }),
  } as PdfToolStatusRow
}

/** A Draw zone tool: a hosted tool whose steps may carry a request. */
export interface PdfZoneTool<S> extends PdfHostedTool<S> {
  reduce(state: S, event: PdfToolEvent, context: PdfToolContext): PdfZoneToolStep<S>
}

/** A Draw zone tool. */
export function createDrawZoneTool(
  offsetMemory: PdfSketchOffsetMemory | null = appSketchOffsetMemory,
): PdfZoneTool<PdfDrawZoneState> {
  return withTraits(
    {
      id: PDF_DRAW_ZONE_TOOL_ID,
      kind: 'zone',
      label: 'Draw zone',
      begin: (context) => beginDrawZone(context),
      reduce: (state, event, context) =>
        withSketchOffsetMemory(
          offsetMemory,
          (held: PdfDrawZoneState) => held.inner.sketch,
          (held, sketch) => ({ ...held, inner: { ...held.inner, sketch } }),
          state,
          (held) => reduceDrawZone(held, event, context),
        ),
      preview: drawZonePreview,
      busy: drawZoneBusy,
      steps: (state) => chainMeasureSteps(state.inner),
      statusRow: (state, context) => drawZoneStatusRow(state, context ?? null),
      typing: (state) =>
        !state.inner.sketch || pdfSketchTypes(state.inner.sketch)
          ? { to: 'badge', chars: 'digits' }
          : null,
      space: (state) => !!state.inner.sketch && pdfSketchTakesSpace(state.inner.sketch),
      // ⌘/Ctrl click adds or removes a node in the zone's sketch session, flips Add/Subtract for
      // the shape it closes, or takes Detect's helper (DF22).
      modClick: (state) =>
        (!!state.inner.sketch && pdfSketchTakesModClick(state.inner.sketch)) ||
        chainMeasureTakesLookAhead(state.inner),
      // Tab takes Detect's helper line while one shows (DF20); else it cycles the snaps.
      tab: (state) => chainMeasureTakesTab(state.inner),
      // While ⌘/Ctrl is held with a helper showing, the preview of what its click takes (DF39).
      modKey: () => true,
      // X, Y and the right-click while a clicked grip follows the pointer.
      ...pdfSketchMoveSlots((state: PdfDrawZoneState) => state.inner.sketch),
      // Zones snap as takeoff, as their Edit sketch does.
      snapRole: () => 'takeoff',
    } satisfies Omit<PdfZoneTool<PdfDrawZoneState>, 'traits'>,
    PDF_DRAWING_TRAITS,
  )
}

export const PDF_DRAW_ZONE_TOOL: PdfZoneTool<PdfDrawZoneState> = createDrawZoneTool()

/**
 * `tool` starting on choice `name` of field `fieldId` alone (a value's + in the Zones section),
 * whatever the sticky value says; after the first zone it goes on as always, to the field's next
 * free choice.
 */
export function drawZoneStartingOn(
  tool: PdfHostedTool<unknown>,
  fieldId: string,
  name: string,
): PdfHostedTool<unknown> {
  return {
    ...tool,
    begin: (context) => {
      const state = tool.begin(context) as PdfDrawZoneState
      const choices = { [fieldId]: name }
      const color = drawSwatch(context.document, choices, name)
      return withColor({ ...state, choices, name }, color, false)
    },
  }
}

/** The tool as the host runs it: every step's request goes to `onRequest`. */
export function withZoneRequests<S>(
  tool: PdfZoneTool<S>,
  onRequest: (request: PdfZoneRequest) => void,
): PdfHostedTool<S> {
  return {
    ...tool,
    reduce: (state, event, context) => {
      const step = tool.reduce(state, event, context)
      if (step.request) onRequest(step.request)
      return step
    },
  }
}
