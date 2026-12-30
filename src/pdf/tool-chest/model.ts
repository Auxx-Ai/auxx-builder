/**
 * The Tool Chest (brief decision 9): named tool sets kept per browser (not in any document),
 * exported and imported as `.auxxtools` files. A tool (version 2, item views T1 and T3) is one
 * markup or several (with the markup groups they hold whole), saved in page mm relative to the
 * center of their bounding box, plus the drawing scale they were drawn at (`scale`, `null`: paper
 * size), the measurement types its measurements use, and its **use**:
 *
 * - **place**: the markups are stamped whole; on a calibrated page scaled by source ratio ÷ target
 *   ratio so they keep their real size (Bluebeam's scaled tools);
 * - **draw**: the tool is a style template: the ordinary drawing tool of its one markup's kind
 *   starts with its style, subject and measurement type (`./draw.ts`).
 *
 * Version 3 adds **form fields** tools (`formFields`): selected form field boxes with their fields'
 * properties, placed as a group with numbered names or drawn as one field with the captured style
 * (`./form-fields.ts`). A tool of one plain markup may point at a markup type by name (`typeName`):
 * drawing with it uses the PDF's type of that name and kind, created from the tool's style when
 * missing.
 *
 * The current version is the oldest one read (`TOOL_CHEST_CHAIN`): a chest of an older or newer
 * version is not read and is left as it is.
 *
 * The chest kept **condition templates** beside the sets until PDF templates moved them to the
 * library: `conditionTemplates` is no longer read into the chest nor written by it; a stored value
 * that still holds them keeps them until the move (`src/pdf/template/move.ts`) has added them to
 * the library.
 *
 * Tool markups are normalized when captured: page `TOOL_PAGE_ID`, the default status and layer,
 * unlocked, no comments, no custom column values, never `imported`; groups get tool-local ids.
 */
import { isPlainObject, isSafeId } from '../../model/validation'
import { PDF_MEASURE } from '../../config/pdf-policy'
import { markupGroupListErrors, markupGroupPages } from '../model/group-validation'
import type { PdfMarkupGroup } from '../model/group'
import {
  DEFAULT_MARKUP_LAYER_ID,
  DEFAULT_MARKUP_STATUS_ID,
  GUEST_MARKUP_AUTHOR,
  type PdfMarkup,
  type PdfMarkupKind,
} from '../model/markup'
import { pdfMarkupErrors } from '../model/markup-validation'
import {
  PDF_MEASUREMENT_KINDS,
  type PdfMeasurementGeometryMap,
  type PdfMeasurementKind,
} from '../model/measurement'
import { measurementSubjectAndStyle } from '../model/factory'
import { defaultMeasurementTypeId, type PdfMeasurementType } from '../model/measurement-type'
import { measurementTypeKinds } from '../model/measure-validation'
import { isTypedMarkupKind } from '../model/markup-type'
import { createUpgradeChain, UpgradeRefusal } from '../../upgrade-chain/chain'
import {
  normalizedTabOrder,
  ownedFormErrors,
  type PdfFormFieldRecord,
  type PdfOwnedForm,
} from '../model/owned-form'

/** The `localStorage` key of the chest and its version. */
export const PDF_TOOL_CHEST_KEY = 'auxx-pdf-tool-chest'
export const PDF_TOOL_CHEST_VERSION = 7

/** The chest's upgrade chain: its current version is its oldest. */
export const TOOL_CHEST_CHAIN = createUpgradeChain({
  versionKey: 'version',
  baseline: PDF_TOOL_CHEST_VERSION,
  steps: [],
  noun: 'Tool Chest',
})

/** The page id every tool markup and group carries (tools belong to no document's page). */
export const TOOL_PAGE_ID = 'tool'

/** The drawing scale a markups tool was drawn at; `null`: it stamps at paper size. */
export type PdfToolScale = { ratio: number } | null

/** How a tool is used when picked: its markups placed whole, or a new markup drawn with its style. */
export const PDF_TOOL_USES = ['place', 'draw'] as const
export type PdfToolUse = (typeof PDF_TOOL_USES)[number]

export interface PdfChestTool {
  id: string
  /** Shown in the panel; not unique. */
  name: string
  /** Place or Draw (T1); `draw` only when `canDrawTool`. */
  use: PdfToolUse
  /** Page mm relative to the bounding box center (`TOOL_PAGE_ID`). */
  markups: PdfMarkup[]
  /** The groups the markups hold whole, nested as saved, with tool-local ids. */
  groups: PdfMarkupGroup[]
  /** The types its measurements use (adopted by the target document, as a paste). */
  measurementTypes: PdfMeasurementType[]
  scale: PdfToolScale
  /**
   * A **form fields** tool (Tool Chest version 3): the captured fields with only their captured
   * widgets, on `TOOL_PAGE_ID`, boxes in page mm relative to the center of the widgets' bounding
   * box, tool-local ids, no file objects and no locks. Such a tool holds no markups, groups or
   * measurement types and no scale (fields keep their paper size).
   */
  formFields?: PdfFormFieldRecord[]
  /**
   * The markup type its one plain markup follows, by name (version 6): names travel between PDFs,
   * ids do not. Absent: untyped (as before). Its markup keeps the look in force and no type id.
   */
  typeName?: string
}

/** The one tool shape (kept as a name for the panel and older callers). */
export type PdfMarkupsTool = PdfChestTool

/**
 * The kinds a Draw tool can start a drawing tool for: the kinds with a tool of their own (Create
 * Similar's, `createSimilarRun`). Stamps, images, signatures, links and zones are placed only.
 */
export const PDF_DRAWABLE_KINDS: ReadonlySet<PdfMarkupKind> = new Set<PdfMarkupKind>([
  'pen',
  'highlighter',
  'text-markup',
  'text-box',
  'callout',
  'cloud',
  'line',
  'arrow',
  'polyline',
  'polygon',
  'rectangle',
  'ellipse',
  'note',
  ...PDF_MEASUREMENT_KINDS,
])

/** Whether a tool can be used in Draw: one markup of a kind with a drawing tool, no group. */
export function canDrawTool(
  tool: Pick<PdfChestTool, 'markups' | 'groups'> & Pick<Partial<PdfChestTool>, 'formFields'>,
): boolean {
  // A form fields tool draws when it holds one field with one box (FA37: Draw draws one field).
  if (tool.formFields)
    return tool.formFields.length === 1 && tool.formFields[0].widgets.length === 1
  return (
    tool.markups.length === 1 && !tool.groups.length && PDF_DRAWABLE_KINDS.has(tool.markups[0].kind)
  )
}

/**
 * The use a tool takes when saved (T1): Draw for one markup of a drawable kind, Place for a group,
 * several markups, a stamp, an image or a signature.
 */
export const defaultToolUse = (
  tool: Pick<PdfChestTool, 'markups' | 'groups'> & Pick<Partial<PdfChestTool>, 'formFields'>,
): PdfToolUse => (canDrawTool(tool) ? 'draw' : 'place')

/** The use a tool is picked with: its own, or the other once (Alt-click); Place when it cannot draw. */
export function effectiveToolUse(tool: PdfChestTool, invert = false): PdfToolUse {
  const use = invert ? (tool.use === 'draw' ? 'place' : 'draw') : tool.use
  return use === 'draw' && !canDrawTool(tool) ? 'place' : use
}

/** Sample geometry of each measurement kind, page mm around the origin (a type's sample). */
const MEASUREMENT_SAMPLES: { [K in PdfMeasurementKind]: () => PdfMeasurementGeometryMap[K] } = {
  'measure-length': () => ({ a: { x: -12, y: 0 }, b: { x: 12, y: 0 }, offsetMm: 0 }),
  'measure-polylength': () => ({
    points: [
      { x: -12, y: -4 },
      { x: 0, y: 4 },
      { x: 12, y: -4 },
    ],
  }),
  'measure-area': () => ({ loops: [sampleRectangle()] }),
  'measure-perimeter': () => ({ loops: [sampleRectangle()] }),
  'measure-count': () => ({ points: [{ x: 0, y: 0 }] }),
  'measure-angle': () => ({
    vertex: { x: -8, y: -5 },
    a: { x: 12, y: -5 },
    b: { x: 4, y: 9 },
    radiusMm: 8,
  }),
  'measure-radius': () => ({ center: { x: 0, y: 0 }, radiusMm: 10, angleDeg: 45 }),
  'measure-diameter': () => ({ center: { x: 0, y: 0 }, radiusMm: 10, angleDeg: 45 }),
  'measure-arc-length': () => ({
    center: { x: 0, y: -6 },
    radiusMm: 12,
    startDeg: 30,
    sweepDeg: 120,
    offsetMm: 0,
  }),
}

function sampleRectangle() {
  return [
    { x: -10, y: -7 },
    { x: 10, y: -7 },
    { x: 10, y: 7 },
    { x: -10, y: 7 },
  ]
}

/**
 * A sample measurement of `type` on the tool page (T3): the kind's sample geometry with the type's
 * subject and style, no own values. A measurement-type tool of version 1 becomes a tool of it.
 */
export function measurementSampleMarkup(
  type: PdfMeasurementType,
  identity: { id: string; now: string },
): PdfMarkup {
  return {
    id: identity.id,
    pageId: TOOL_PAGE_ID,
    kind: type.kind,
    geometry: MEASUREMENT_SAMPLES[type.kind](),
    ...measurementSubjectAndStyle(type, {}),
    author: GUEST_MARKUP_AUTHOR,
    statusId: DEFAULT_MARKUP_STATUS_ID,
    layerId: DEFAULT_MARKUP_LAYER_ID,
    comments: [],
    createdAt: identity.now,
    modifiedAt: identity.now,
    locked: false,
    typeId: type.id,
    overrides: {},
  } as unknown as PdfMarkup
}

/** A Draw tool of a measurement type (T3): one sample measurement and the type it uses. */
export function measurementTypeTool(
  type: PdfMeasurementType,
  identity: { id: string; name?: string; markupId: string; now: string },
): PdfChestTool {
  return {
    id: identity.id,
    name: identity.name ?? type.name,
    use: 'draw',
    markups: [measurementSampleMarkup(type, { id: identity.markupId, now: identity.now })],
    groups: [],
    measurementTypes: [structuredClone(type)],
    scale: null,
  }
}

export interface PdfToolSet {
  id: string
  name: string
  tools: PdfChestTool[]
}

export interface PdfToolChest {
  version: typeof PDF_TOOL_CHEST_VERSION
  sets: PdfToolSet[]
}

export const emptyToolChest = (): PdfToolChest => ({
  version: PDF_TOOL_CHEST_VERSION,
  sets: [],
})

/** The name of a new tool set. */
export const DEFAULT_TOOL_SET_NAME = 'My Tools'

const isRatio = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isFinite(value) &&
  value >= PDF_MEASURE.ratioRange[0] &&
  value <= PDF_MEASURE.ratioRange[1]

const isName = (value: unknown): value is string => typeof value === 'string'

/** Every measurement kind's Default type, which every document has. */
const DEFAULT_TYPE_KINDS: ReadonlyMap<string, PdfMeasurementKind> = new Map(
  PDF_MEASUREMENT_KINDS.map((kind) => [defaultMeasurementTypeId(kind), kind]),
)

/**
 * The errors of a form fields tool's `formFields` (FA37): an owned form on the tool page (names,
 * kinds, options, formats, calculations among the tool's own fields), with no file objects, locks
 * or links to one document's takeoff or pages.
 */
export function toolFormFieldsErrors(value: unknown, where = 'A tool'): string[] {
  if (!Array.isArray(value) || !value.length) return [`${where} needs at least one form field.`]
  const form = { fields: value, tabOrder: {} } as unknown as PdfOwnedForm
  const errors = ownedFormErrors(
    { ...form, tabOrder: normalizedTabOrder(form) },
    new Set([TOOL_PAGE_ID]),
  ).map((error) => `${where}: ${error}`)
  for (const field of value as Record<string, unknown>[]) {
    if (!isPlainObject(field)) continue
    if (field.fileRef !== undefined) errors.push(`${where}: a form field keeps no file object.`)
    const link = field.link as { source?: unknown } | undefined
    if (link && link.source !== 'document' && link.source !== 'set')
      errors.push(`${where}: a form field links only to document data or the project.`)
    const action = (field.button as { action?: { kind?: unknown } } | undefined)?.action
    if (action?.kind === 'goto') errors.push(`${where}: a button cannot go to a page of a tool.`)
    for (const widget of Array.isArray(field.widgets) ? field.widgets : [])
      if (isPlainObject(widget) && (widget.fileRef !== undefined || widget.locked !== undefined))
        errors.push(`${where}: a form field box keeps no file object or lock.`)
  }
  return errors
}

/** The errors of one tool; empty when valid. */
export function chestToolErrors(value: unknown, where = 'A tool'): string[] {
  if (!isPlainObject(value)) return [`${where} must be an object.`]
  if (value.formFields !== undefined) return formFieldsToolErrors(value, where)
  const errors: string[] = []
  if (!isSafeId(value.id)) errors.push(`${where} needs an id.`)
  if (!isName(value.name)) errors.push(`${where} needs a name.`)
  if (!(PDF_TOOL_USES as readonly unknown[]).includes(value.use))
    errors.push(`${where} needs a use (place or draw).`)
  if (!(value.scale === null || (isPlainObject(value.scale) && isRatio(value.scale.ratio))))
    errors.push(`${where} has an invalid scale.`)
  if (!Array.isArray(value.measurementTypes))
    return [...errors, `${where} needs a measurement type list.`]
  if (!Array.isArray(value.groups)) return [...errors, `${where} needs a group list.`]
  if (!Array.isArray(value.markups) || !value.markups.length)
    return [...errors, `${where} needs at least one markup.`]
  const pages = new Set([TOOL_PAGE_ID])
  errors.push(...markupGroupListErrors(value.groups, pages).map((e) => `${where}: ${e}`))
  const typeKinds = new Map([
    ...DEFAULT_TYPE_KINDS,
    ...measurementTypeKinds(value.measurementTypes),
  ])
  const references = {
    pageIds: pages,
    statusIds: new Set([DEFAULT_MARKUP_STATUS_ID]),
    layerIds: new Set([DEFAULT_MARKUP_LAYER_ID]),
    measurementTypeKinds: typeKinds,
    groupPages: markupGroupPages(value.groups),
  }
  value.markups.forEach((markup: unknown, index) => {
    errors.push(...pdfMarkupErrors(markup, references, `${where}, markup ${index + 1}`))
  })
  if (
    value.typeName !== undefined &&
    (typeof value.typeName !== 'string' ||
      !value.typeName.trim() ||
      value.markups.length !== 1 ||
      !isTypedMarkupKind((value.markups[0] as { kind?: string }).kind ?? ''))
  )
    errors.push(`${where} names a markup type only for one plain markup, by a name.`)
  if (
    !errors.length &&
    value.use === 'draw' &&
    !canDrawTool(value as unknown as Pick<PdfChestTool, 'markups' | 'groups'>)
  )
    errors.push(`${where} cannot draw: it holds a group, several markups or a placed-only kind.`)
  return errors
}

/** The errors of a form fields tool (FA37): the common parts, no markups, and its fields. */
function formFieldsToolErrors(value: Record<string, unknown>, where: string): string[] {
  const errors: string[] = []
  if (!isSafeId(value.id)) errors.push(`${where} needs an id.`)
  if (!isName(value.name)) errors.push(`${where} needs a name.`)
  if (!(PDF_TOOL_USES as readonly unknown[]).includes(value.use))
    errors.push(`${where} needs a use (place or draw).`)
  if (value.scale !== null) errors.push(`${where} holds form fields and takes no scale.`)
  for (const key of ['markups', 'groups', 'measurementTypes'] as const)
    if (!Array.isArray(value[key]) || value[key].length)
      errors.push(`${where} holds form fields and no ${key}.`)
  errors.push(...toolFormFieldsErrors(value.formFields, where))
  if (
    !errors.length &&
    value.use === 'draw' &&
    !canDrawTool(value as unknown as Pick<PdfChestTool, 'markups' | 'groups' | 'formFields'>)
  )
    errors.push(`${where} cannot draw: it holds several form fields or boxes.`)
  return errors
}

/** The errors of a tool set; empty when valid. */
export function toolSetErrors(value: unknown, where = 'A tool set'): string[] {
  if (!isPlainObject(value)) return [`${where} must be an object.`]
  const errors: string[] = []
  if (!isSafeId(value.id)) errors.push(`${where} needs an id.`)
  if (!isName(value.name)) errors.push(`${where} needs a name.`)
  if (!Array.isArray(value.tools)) return [...errors, `${where} needs a tool list.`]
  value.tools.forEach((tool: unknown, index) => {
    errors.push(...chestToolErrors(tool, `${where}, tool ${index + 1}`))
  })
  return errors
}

/**
 * The chest, or null when the value is not one this build reads (an older or newer version, or
 * invalid; `TOOL_CHEST_CHAIN`). The condition templates a chest saved before `TPL-1` holds are not
 * part of it (the move reads them).
 */
export function parseToolChest(raw: unknown): PdfToolChest | null {
  let value: unknown
  try {
    value = TOOL_CHEST_CHAIN.upgrade(raw)
  } catch (error) {
    if (error instanceof UpgradeRefusal) return null
    throw error
  }
  if (!isPlainObject(value) || value.version !== PDF_TOOL_CHEST_VERSION) return null
  if (!Array.isArray(value.sets)) return null
  if (value.sets.some((set) => toolSetErrors(set).length)) return null
  return { version: PDF_TOOL_CHEST_VERSION, sets: value.sets as PdfToolSet[] }
}
