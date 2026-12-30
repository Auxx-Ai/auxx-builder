/**
 * Edit tools of a PDF (A3 layer 2): markups, scales, measurements, conditions, Undo and Redo, and
 * `apply_batch`. Each call is one undo step "Agent: <label>" on the open PDF's history, previewed,
 * validated and refused as the user's own edits (locked markups, markups off their page, unknown
 * layers or statuses). Refused while a drawing tool or session runs.
 */
import { cleanGeneratedLoop } from '../model/generated-outline'
import { setMarkupsTypeMutation } from '../commands/markup-types'
import {
  isTypedMarkupKind,
  markupTypeById,
  markupTypeByName,
  markupTypeFields,
  markupTypesOfKind,
  type PdfMarkupType,
  type PdfMarkupTypeField,
  type PdfTypedMarkupKind,
} from '../model/markup-type'
import { z } from 'zod'
import { agentOk, agentRefusal } from '../../agent/core/define'
import { documentUndoRefusal, UNDO_SCOPE_DESCRIPTION, undoInput } from '../../agent/core/undo-scope'
import type { AgentResult } from '../../agent/core/types'
import { AGENT_LIMITS } from '../../config/agent-policy'
import type { Point2 } from '../../geometry/vec2'
import type { HistoryMutation } from '../../shell/history/document-history'
import type { UnitFamily } from '../../units/length'
import { hasRichTextContent, normalizeRichText } from '../../model/rich-text'
import type { PdfLinePattern } from '../../model/sketch'
import { pointsScaleInput, type PdfScaleInput, setScaleMutation } from '../commands/calibrations'
import {
  addMarkupsMutation,
  deleteMarkupsMutation,
  type PdfMarkupGeometryPatch,
  type PdfMarkupPatch,
  type PdfMarkupStylePatch,
  setMarkupContentMutation,
  setMarkupGeometriesMutation,
  setMarkupTextMutation,
  updateMarkupsMutation,
} from '../commands/markups'
import { setMeasurementOverridesMutation } from '../commands/measurement-types'
import { setMarkupsLabelFontMutation, setMarkupsLabelMutation } from '../commands/label'
import { LABEL_FONT_LIMITS, type PdfLabelFontPatch, takesLabelFont } from '../model/label-font'
import { resetLabelPositionMutation, setLabelRotationMutation } from '../commands/label-position'
import { PDF_LABELED_PLAIN_KINDS, takesLabel } from '../model/label-text'
import { addFieldChoiceMutation } from '../commands/field-list'
import { setFieldValuesMutation } from '../commands/fields'
import type { PdfFieldValue } from '../model/field'
import { setMarkupHostMutation } from '../commands/inputs'
import { isTakeoffKind } from '../model/takeoff'
import { reassignConditionMutation } from '../commands/takeoff'
import { type PdfAreaSubtractResult, subtractAreaMutation } from '../commands/area-subtract'
import { repairRegionLoops } from '../model/region-repair'
import { editMarkupsListCustomCellMutation } from '../list/commands'
import { leaderKnee, nearestBoxSide } from '../markups/geometry/leaders'
import { INK_MM_PER_PIXEL, inkGeometry } from '../markups/geometry/ink'
import { setStrokeSmoothingMutation } from '../commands/stroke-smoothing'
import { boxFittedToContent } from '../markups/geometry/text'
import { ratioScaleInput } from '../measure/scale-list'
import { pageScaleOf } from '../measure/regions'
import { isMeasurementMarkup } from '../measure/scale'
import { newPdfId, type PdfDocument } from '../model/document'
import { createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import {
  DEFAULT_CLOUD_ARC_LENGTH_MM,
  defaultLineEnds,
  defaultMarkupStyle,
  PDF_BOX_SIDES,
  PDF_FONT_FAMILIES,
  PDF_END_SIZE_LIMITS_MM,
  PDF_LINE_ENDS,
  type PdfLeaderBranch,
  type PdfMarkup,
  type PdfMarkupBox,
  type PdfMarkupFont,
  type PdfLineEnd,
  type PdfMarkupStyle,
  PDF_TEXT_FITS,
  type PdfTextFit,
  plainTextFrame,
  savedLineEndSizes,
  takesFillPattern,
  oneOpacity,
} from '../model/markup'
import { applyFillPatternPatch, type PdfFillPatternPatch } from '../model/fill-pattern-edit'
import type { PdfMeasurementGeometryMap, PdfMeasurementKind } from '../model/measurement'
import { markupFromDraft, type PdfMarkupDraft } from '../tools/common'
import {
  definePdfEditTool,
  definePdfTool,
  withEndedTool,
  type PdfEditPlan,
  type PdfEditTool,
  editTargetRefusal,
  pointToMm,
  ptPoint,
  ptToMm,
} from './define'
import {
  type AgentFieldInput,
  isFieldRefRefusal,
  newChoiceNames,
  pdfFieldOf,
  pdfFieldValueOf,
} from './field-refs'
import { editIdsInput, pageRef, pageRefs, resolvePage, resolvePages } from './tool-helpers'
import { measurementFieldRefusal } from './kind-fields'
import {
  editTargets,
  markupWhereInput,
  type MarkupWhere,
  whereKeyInput,
  whereResult,
} from './markup-where'
import type { SheetQuery } from '../store/types'
import type { DetectLineworkIndex } from '../measure/detect-footprint'
import { alignCountToFills, COUNT_FILL_SNAP_REACH_MM } from './count-fill'
import { createLineworkIndex } from '../view/linework-cache'
import type { PdfAgentEditOutcome, PdfAgentHost } from './host'
import { closedNotePopup, defaultNotePopupBox, noteContentFromPlain } from '../model/note'
import { markupSummary, measurementMade, pageOf, scaleSummary } from './summaries'
import {
  colorInput,
  fillPatternInput,
  fontInput,
  fontPatchOf,
  endSizeInput,
  lineStyleFields,
  richTextInput,
  richTextOf,
} from './text-input'

const color = colorInput

const ids = editIdsInput

/** `ids` of an edit that also takes `where`: one of the two. */
const targetIds = ids.optional().describe(`${ids.description}; or give where`)

/** `where` and `whereKey`: the markups an edit targets by a filter instead of `ids`. */
const whereFields = {
  where: markupWhereInput
    .optional()
    .describe(
      `Instead of ids: ${markupWhereInput.description}, resolved when the edit runs; the result says where { matched, key }`,
    ),
  whereKey: whereKeyInput,
}

type Targeted = { ids?: string[]; where?: MarkupWhere; whereKey?: string }

/**
 * The plan of an edit of the markups `input` names, by `ids` or by `where` resolved against the
 * document it plans on (the current revision; in a batch, what the operations before made), its
 * result with `where { matched, key }`. A filter matching nothing changes nothing.
 */
function targetedPlan(
  host: PdfAgentHost,
  input: Targeted,
  plan: (ids: string[]) => PdfEditPlan | string,
): PdfEditPlan | string {
  let query: SheetQuery | null = null
  try {
    query = host.query?.() ?? null
  } catch {
    query = null
  }
  const targets = editTargets(host.document(), query, input)
  if (typeof targets === 'string') return targets
  const { match } = targets
  if (!targets.ids.length)
    return {
      label: 'Edit no markups',
      mutate: () => {},
      result: () => ({
        ...whereResult(match),
        notes: ['The where filter matches no markups; nothing was changed.'],
      }),
    }
  const made = plan(targets.ids)
  if (typeof made === 'string' || !match) return made
  return {
    ...made,
    result: (after, context) => {
      const value = made.result(after, context)
      return {
        ...whereResult(match),
        ...(value && typeof value === 'object' && !Array.isArray(value) ? value : { value }),
      }
    },
  }
}

/** Style fields shared by create_markup and set_markup_properties. */
const styleFields = {
  strokeColor: color.nullable().optional().describe('#rrggbb, or null for none'),
  fillColor: color.nullable().optional().describe('#rrggbb, or null for no fill'),
  opacity: z
    .number()
    .min(0)
    .max(1)
    .optional()
    .describe('The line’s opacity, and the fill’s too unless fillOpacity is given'),
  fillOpacity: z.number().min(0).max(1).optional().describe('The fill’s opacity alone'),
  lineWidth: z.number().min(0).max(100).optional().describe('Line width in PDF points'),
  // The hatch over the fill (closed shapes; on measurements an own value over the type).
  fillPattern: fillPatternInput.optional(),
  // Line pattern, line ends, cloud scallops.
  ...lineStyleFields,
}

type StyleInput = {
  strokeColor?: string | null
  fillColor?: string | null
  opacity?: number
  fillOpacity?: number
  lineWidth?: number
  dash?: PdfLinePattern
  fillPattern?: PdfFillPatternPatch | null
}

const stylePatchOf = (input: StyleInput): Omit<PdfMarkupStylePatch, 'font'> => ({
  ...(input.fillPattern !== undefined ? { fillPattern: input.fillPattern } : {}),
  ...(input.strokeColor !== undefined ? { strokeColor: input.strokeColor } : {}),
  ...(input.fillColor !== undefined ? { fillColor: input.fillColor } : {}),
  ...(input.opacity !== undefined ? oneOpacity(input.opacity) : {}),
  ...(input.fillOpacity !== undefined ? { fillOpacity: input.fillOpacity } : {}),
  ...(input.lineWidth !== undefined ? { lineWidthMm: ptToMm(input.lineWidth) } : {}),
  ...(input.dash !== undefined ? { linePattern: input.dash } : {}),
})

type GeometryInput = {
  lineEnds?: {
    start?: PdfLineEnd
    end?: PdfLineEnd
    startSizeMm?: number | null
    endSizeMm?: number | null
  }
  cloudy?: boolean
  cloudArc?: number
}

/** The geometry fields of the style input (line ends, cloud), as the Inspector writes them. */
const geometryPatchOf = (input: GeometryInput & { fit?: PdfTextFit }): PdfMarkupGeometryPatch => ({
  ...(input.lineEnds?.start !== undefined ? { lineStart: input.lineEnds.start } : {}),
  ...(input.lineEnds?.end !== undefined ? { lineEnd: input.lineEnds.end } : {}),
  ...(input.lineEnds?.startSizeMm !== undefined ? { startSizeMm: input.lineEnds.startSizeMm } : {}),
  ...(input.lineEnds?.endSizeMm !== undefined ? { endSizeMm: input.lineEnds.endSizeMm } : {}),
  ...(input.cloudy !== undefined ? { cloudy: input.cloudy } : {}),
  ...(input.cloudArc !== undefined ? { arcLengthMm: ptToMm(input.cloudArc) } : {}),
  ...(input.fit !== undefined ? { fit: input.fit } : {}),
})

/** A markup type by name or id (`MT-2`'s agent input). */
const markupTypeInput = z
  .string()
  .min(1)
  .describe(
    'Plain markups: the markup type (name or id, of the markup’s kind) whose style it follows; style fields given are its own values over the type',
  )

/** The document's markup type `ref` (id, else name) of `kind`, or why there is none. */
function agentMarkupType(
  document: PdfDocument,
  kind: PdfMarkup['kind'],
  ref: string,
): PdfMarkupType | string {
  if (!isTypedMarkupKind(kind)) return `A ${kind} has no markup types.`
  const type =
    markupTypeById(document.records, ref, kind) ?? markupTypeByName(document.records, kind, ref)
  if (type) return type
  const names = markupTypesOfKind(document.records, kind).map((item) => item.name)
  return `There is no ${kind} markup type "${ref}"${names.length ? ` (there are ${names.join(', ')})` : ''}.`
}

/** The chain fields `create_markup`'s input sets itself (its own values over the type). */
function ownFieldsOfInput(
  input: StyleInput &
    GeometryInput & {
      subject?: string
      font?: unknown
      fontSize?: number
      textColor?: string
      leaderEnd?: unknown
      leaderEndSizeMm?: unknown
    },
  kind: PdfMarkup['kind'],
): PdfMarkupTypeField[] {
  const own: PdfMarkupTypeField[] = []
  if (input.subject !== undefined) own.push('subject')
  if (input.strokeColor !== undefined) own.push('strokeColor')
  if (input.fillColor !== undefined) own.push('fillColor')
  if (input.opacity !== undefined) own.push('opacity')
  if (input.opacity !== undefined || input.fillOpacity !== undefined) own.push('fillOpacity')
  if (input.lineWidth !== undefined) own.push('lineWidthMm')
  if (input.dash !== undefined) own.push('linePattern')
  if (input.fillPattern !== undefined) own.push('fillPattern')
  if (input.font || input.fontSize !== undefined || input.textColor !== undefined) own.push('font')
  if (input.lineEnds?.start !== undefined || input.lineEnds?.end !== undefined) own.push('lineEnds')
  if (input.lineEnds?.startSizeMm !== undefined || input.lineEnds?.endSizeMm !== undefined)
    own.push('endSizesMm')
  if (input.cloudArc !== undefined) own.push('arcLengthMm')
  if (input.leaderEnd) own.push('leaderEnd')
  if (input.leaderEndSizeMm !== undefined) own.push('leaderEndSizeMm')
  return isTypedMarkupKind(kind)
    ? own.filter((field) => markupTypeFields(kind as PdfTypedMarkupKind).includes(field))
    : []
}

// ── create_markup ──────────────────────────────────────────────────────────────────────────────

const CREATE_KINDS = [
  'line',
  'arrow',
  'polyline',
  'polygon',
  'cloud',
  'rectangle',
  'ellipse',
  'text-box',
  'callout',
  'note',
  'pen',
  'highlighter',
] as const
type CreateKind = (typeof CREATE_KINDS)[number]

const boxInput = z.strictObject({
  x: z.number().finite().describe('Lower-left corner, PDF points'),
  y: z.number().finite().describe('Lower-left corner, PDF points'),
  width: z.number().positive().describe('PDF points'),
  height: z.number().positive().describe('PDF points'),
  rotation: z.number().finite().default(0).describe('Degrees counterclockwise about the center'),
})

const leaderInput = z.strictObject({
  side: z
    .enum(PDF_BOX_SIDES)
    .optional()
    .describe(
      "The box side it leaves (the box's own); default: the side nearest the knee or first tip",
    ),
  knee: ptPoint
    .optional()
    .describe('The bend, PDF points; default: 6 mm straight out from the side’s midpoint'),
  tips: z
    .array(ptPoint)
    .min(1)
    .max(AGENT_LIMITS.maxRecordsPerEdit)
    .describe('The points the leaders of this side point at (they share the knee)'),
})
const leadersInput = z
  .array(leaderInput)
  .max(PDF_BOX_SIDES.length)
  .describe(
    'text-box, callout: leaders, at most one entry per box side; each runs side midpoint → knee → tip',
  )
const leaderEndInput = z
  .enum(PDF_LINE_ENDS)
  .describe('text-box, callout: the shape at every leader tip (default open)')
const leaderEndSizeInput = endSizeInput.describe(
  `text-box, callout: the size of every leader tip's shape, paper mm ${PDF_END_SIZE_LIMITS_MM.min} to ${PDF_END_SIZE_LIMITS_MM.max} (an arrow's length); null: Auto, which grows with the line width`,
)

/**
 * The leader branches `input` asks for on `box` (page mm): a side given or nearest the knee (else
 * the first tip), a knee given or landed out from the side (`leaderKnee`); or why not.
 */
function leaderBranchesOf(
  box: PdfMarkupBox,
  input: readonly z.output<typeof leaderInput>[],
): PdfLeaderBranch[] | string {
  const branches: PdfLeaderBranch[] = []
  for (const entry of input) {
    const tips = entry.tips.map(pointToMm)
    const knee = entry.knee ? pointToMm(entry.knee) : null
    const side = entry.side ?? nearestBoxSide(box, knee ?? tips[0])
    if (branches.some((branch) => branch.side === side))
      return `Two leaders leave the ${side} side: give one entry per side with several tips.`
    branches.push({ side, knee: knee ?? leaderKnee(box, side, tips[0]), tips })
  }
  return branches
}

/** How a label is written, for the tools' descriptions. */
export const LABEL_TEXT_HELP =
  'text with references in brackets: [value] (the main value), [name] (type, condition or zone), [q:1] to [q:3] (quantities), [type], [subject], [author], [status], [layer], [page], [col:<column id>], [zone:<set id>], [zone:<set id>:<property id>]; \\[ is a literal bracket; a line break starts another line (on a dimension the lines after the one with [value] stand below its dimension line); empty: no label'

const labelInput = z.string().max(2000)

/** A label font: the parts given over the one in force. */
const labelFontInput = z
  .strictObject({
    family: z.enum(PDF_FONT_FAMILIES).optional(),
    sizePt: z.number().min(LABEL_FONT_LIMITS.minSizePt).max(LABEL_FONT_LIMITS.maxSizePt).optional(),
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    color: color.nullable().optional().describe('#rrggbb, or null to follow the line color'),
    background: color
      .nullable()
      .optional()
      .describe('#rrggbb drawn behind the label, or null for none'),
  })
  .describe(
    `${PDF_LABELED_PLAIN_KINDS.join(', ')}: the label's font, any of its parts (default: Inter 10 pt, regular, in the line color, no background)`,
  )

const labelFontPatchOf = (font: z.output<typeof labelFontInput>): PdfLabelFontPatch =>
  Object.fromEntries(Object.entries(font).filter(([, value]) => value !== undefined))

/** A smoothing of 0 to 100, as the pen's Smoothing slider. */
const smoothingInput = z.number().min(0).max(100)

const createMarkupInput = z.strictObject({
  pageId: pageRef,
  kind: z.enum(CREATE_KINDS),
  points: z
    .array(ptPoint)
    .max(AGENT_LIMITS.maxRecordsPerEdit)
    .optional()
    .describe(
      'line/arrow: start and end; polyline, pen, highlighter: 2 or more; polygon, cloud: 3 or more',
    ),
  box: boxInput
    .optional()
    .describe('rectangle, ellipse, text-box, callout: the box before rotation'),
  tip: ptPoint.optional().describe('callout: the point its one leader points at (or give leaders)'),
  leaders: leadersInput.optional(),
  leaderEnd: leaderEndInput.optional(),
  leaderEndSizeMm: leaderEndSizeInput.optional(),
  at: ptPoint.optional().describe("note: the icon's top-left corner"),
  text: z
    .string()
    .optional()
    .describe('text-box, callout, note: the text (text or richText required)'),
  richText: richTextInput.optional().describe('text-box, callout: formatted text instead of text'),
  font: fontInput.optional(),
  subject: z.string().optional(),
  layerId: z.string().optional(),
  statusId: z.string().optional(),
  fontSize: z.number().min(1).max(400).optional().describe('text-box, callout: points'),
  textColor: color.optional().describe('text-box, callout'),
  type: markupTypeInput.optional(),
  label: labelInput
    .optional()
    .describe(
      `${PDF_LABELED_PLAIN_KINDS.join(', ')}: its label (its own over a type’s): ${LABEL_TEXT_HELP}`,
    ),
  labelFont: labelFontInput.optional(),
  smoothing: smoothingInput
    .optional()
    .describe(
      'pen, highlighter: the stroke’s Smoothing, 0 (as given, simplified) to 100, as the pen’s Smoothing slider; the points given are kept as drawn',
    ),
  ...styleFields,
})

type CreateMarkupInput = z.output<typeof createMarkupInput>

const boxOf = (box: z.output<typeof boxInput>): PdfMarkupBox => ({
  center: {
    x: ptToMm(box.x + box.width / 2),
    y: ptToMm(box.y + box.height / 2),
  },
  widthMm: ptToMm(box.width),
  heightMm: ptToMm(box.height),
  rotationDeg: ((box.rotation % 360) + 360) % 360,
})

/** The draft of a new plain markup on `page`, or why the input does not make one. */
function draftOf(
  input: CreateMarkupInput & { pageId: string },
  page: { widthMm: number; heightMm: number },
): PdfMarkupDraft | string {
  const kind: CreateKind = input.kind
  const points = (input.points ?? []).map(pointToMm)
  const { fillPattern: patternPatch, ...stylePatch } = stylePatchOf(input)
  const style: PdfMarkupStyle = { ...defaultMarkupStyle(kind), ...stylePatch }
  // A new markup's hatch is the parts given over the defaults of its pattern.
  if (patternPatch) {
    if (!takesFillPattern(kind)) return `A ${kind} has no fill pattern.`
    const fillPattern = applyFillPatternPatch(undefined, patternPatch)
    if (!fillPattern) return 'A fill pattern needs its pattern.'
    style.fillPattern = fillPattern
  }
  const needPoints = (min: number, what: string) =>
    points.length < min ? `A ${kind} needs ${what} in points.` : null
  const needBox = () => (input.box ? null : `A ${kind} needs a box.`)
  const text = input.text ?? ''
  const arcLengthMm =
    input.cloudArc !== undefined ? ptToMm(input.cloudArc) : DEFAULT_CLOUD_ARC_LENGTH_MM
  const base = {
    pageId: input.pageId,
    style,
    ...(input.subject ? { subject: input.subject } : {}),
  }
  switch (kind) {
    case 'line':
    case 'arrow': {
      if (points.length !== 2) return `A ${kind} needs exactly two points (start and end).`
      // Each end's size (ES10); Auto is not saved.
      const endSizes = savedLineEndSizes([
        input.lineEnds?.startSizeMm ?? null,
        input.lineEnds?.endSizeMm ?? null,
      ])
      return {
        ...base,
        kind,
        geometry: {
          start: points[0],
          end: points[1],
          lineEnds: [
            input.lineEnds?.start ?? defaultLineEnds(kind)[0],
            input.lineEnds?.end ?? defaultLineEnds(kind)[1],
          ],
          ...(endSizes ? { endSizesMm: endSizes } : {}),
        },
      }
    }
    case 'polyline':
    case 'polygon': {
      const missing = needPoints(
        kind === 'polygon' ? 3 : 2,
        kind === 'polygon' ? '3 or more' : '2 or more',
      )
      if (missing) return missing
      return { ...base, kind, geometry: { points } }
    }
    case 'cloud': {
      const missing = needPoints(3, '3 or more')
      if (missing) return missing
      return { ...base, kind, geometry: { points, arcLengthMm } }
    }
    case 'pen':
    case 'highlighter': {
      const missing = needPoints(2, '2 or more')
      if (missing) return missing
      // PS11, PS13: the points as drawn with their Smoothing, at 100 % zoom (PS19); without a
      // smoothing the stroke is saved as given.
      if (input.smoothing === undefined) return { ...base, kind, geometry: { strokes: [points] } }
      const geometry = inkGeometry({
        strokes: [points],
        straight: [[]],
        smoothing: Math.round(input.smoothing),
        mmPerPixel: INK_MM_PER_PIXEL,
      })
      return { ...base, kind, geometry }
    }
    case 'rectangle':
    case 'ellipse': {
      const missing = needBox()
      if (missing || !input.box) return missing ?? ''
      return {
        ...base,
        kind,
        geometry: {
          box: boxOf(input.box),
          cloudy: input.cloudy ?? false,
          arcLengthMm,
        },
      }
    }
    case 'text-box':
    case 'callout': {
      if (!input.box) return `A ${kind} needs a box.`
      if (input.richText && input.text !== undefined) return 'Give text or richText, not both.'
      const content = input.richText ? richTextOf(input.richText) : null
      if (content ? !hasRichTextContent(content) : !text.trim()) return `A ${kind} needs text.`
      if (input.tip && input.leaders) return 'Give tip or leaders, not both.'
      const font: PdfMarkupFont = {
        ...(style.font as PdfMarkupFont),
        ...fontPatchOf(input.font),
        ...(input.fontSize !== undefined ? { sizePt: input.fontSize } : {}),
        ...(input.textColor !== undefined ? { color: input.textColor } : {}),
      }
      const frame = {
        ...plainTextFrame(text),
        ...(content ? { content: normalizeRichText(content, font) } : {}),
        box: boxOf(input.box),
      }
      const box = boxFittedToContent(frame, font)
      const fontStyle = { ...style, font }
      const leaders = leaderBranchesOf(
        box,
        input.leaders ?? (input.tip ? [{ tips: [input.tip] }] : []),
      )
      if (typeof leaders === 'string') return leaders
      if (kind === 'callout' && !leaders.length) return 'A callout needs a tip or leaders.'
      const geometry = {
        ...frame,
        box,
        leaders,
        ...(input.leaderEnd ? { leaderEnd: input.leaderEnd } : {}),
        ...(typeof input.leaderEndSizeMm === 'number'
          ? { leaderEndSizeMm: input.leaderEndSizeMm }
          : {}),
      }
      return kind === 'callout'
        ? { ...base, style: fontStyle, kind, geometry }
        : { ...base, style: fontStyle, kind: 'text-box', geometry }
    }
    case 'note': {
      if (!input.at) return 'A note needs `at`, its top-left corner.'
      if (!text.trim()) return 'A note needs text.'
      const anchor = pointToMm(input.at)
      const popup = closedNotePopup(defaultNotePopupBox(anchor, page))
      return { ...base, kind, geometry: { anchor, content: noteContentFromPlain(text), popup } }
    }
  }
}

const createMarkup = definePdfEditTool({
  name: 'create_markup',
  title: 'Create markup',
  description:
    'Adds one markup to a page: line, arrow, polyline, polygon, cloud, pen or highlighter from points; rectangle, ellipse, text-box or callout from a box (a callout with a tip or leaders; a text box may take leaders too, and leaderEnd sets the shape at their tips, leaderEndSizeMm its size in paper mm, null for Auto); a note at a point; pen and highlighter take smoothing (0 to 100, as the pen’s Smoothing slider), saved with the stroke and changed later with set_markup_properties. Coordinates are PDF points from the lower-left corner of the unrotated page, y up. Style: strokeColor and fillColor as #rrggbb or null, fillPattern (rectangle, ellipse, polygon, cloud: a hatch over the fill, { pattern, color, spacingMm, angleDeg }), opacity 0 to 1 (the line’s, and the fill’s unless fillOpacity is given), fillOpacity 0 to 1 (the fill’s alone), lineWidth in points, dash (line pattern), lineEnds (lines, arrows: start and end shapes, startSizeMm and endSizeMm in paper mm, null for Auto), cloudy and cloudArc (shapes, clouds). Text boxes and callouts take text or richText (paragraphs of formatted runs, with align, list and spacing), font (the whole-text font) and the short forms fontSize and textColor. Default status and layer unless named (an unknown one is refused). Returns the new markup.',
  input: createMarkupInput,
  plan(host, input) {
    const pageId = resolvePage(host.document(), input.pageId)
    if (typeof pageId !== 'string') return pageId.refusal
    const page = pageOf(host.document(), pageId)!
    const draft = draftOf({ ...input, pageId }, page)
    if (typeof draft === 'string') return draft
    const markup = markupFromDraft(draft, {
      id: newPdfId(),
      author: host.author(),
      now: new Date().toISOString(),
    })
    if (input.layerId !== undefined) markup.layerId = input.layerId
    if (input.statusId !== undefined) markup.statusId = input.statusId
    if (input.type !== undefined) {
      // pdf-markup-types.md (MT9): the type's style; the style fields given are the markup's own.
      const type = agentMarkupType(host.document(), markup.kind, input.type)
      if (typeof type === 'string') return type
      markup.markupTypeId = type.id
      const own = ownFieldsOfInput(input, markup.kind)
      if (own.length) markup.ownStyle = own
    }
    if (input.label !== undefined && !takesLabel(markup.kind))
      return `A ${markup.kind} has no label (only ${PDF_LABELED_PLAIN_KINDS.join(', ')}).`
    if (input.labelFont !== undefined && !takesLabelFont(markup.kind))
      return `A ${markup.kind} has no label font (only ${PDF_LABELED_PLAIN_KINDS.join(', ')}).`
    return {
      label: `Create ${input.kind}`,
      mutate: (candidate, base) => {
        addMarkupsMutation([markup])(candidate, base)
        // LB24: the label as the markup's own (over its type's when typed).
        if (input.label !== undefined)
          setMarkupsLabelMutation([markup.id], input.label)(candidate, base)
        // TF2: the label font as the markup's own (over its type's when typed).
        if (input.labelFont !== undefined)
          setMarkupsLabelFontMutation([markup.id], labelFontPatchOf(input.labelFont))(
            candidate,
            base,
          )
      },
      result: (document) => created(document, markup.id),
    }
  },
})

function created(document: PdfDocument, id: string) {
  const markup = document.records.markups.find((item) => item.id === id)
  return markup ? { id, markup: markupSummary(document, markup) } : { id }
}

// ── set_markup_properties ──────────────────────────────────────────────────────────────────────

/** Custom column values by column name or id; null clears. */
const customValuesInput = z
  .record(z.string(), z.union([z.string(), z.number(), z.null()]))
  .describe('Custom column values by column name or id; null clears')

/** A real height in mm. */
const heightInput = z.number().positive().describe('Real height, mm')

/** One cell edit per column of `values` over `ids`, as the Markups List's; or the refusal. */
function customCellSteps(
  document: PdfDocument,
  ids: readonly string[],
  values: Readonly<Record<string, string | number | null>>,
): HistoryMutation<PdfDocument>[] | string {
  const columns = document.records.markupsList.customColumns
  const key = (name: string) => name.trim().toLowerCase()
  const steps: HistoryMutation<PdfDocument>[] = []
  for (const [ref, value] of Object.entries(values)) {
    const column =
      columns.find((item) => item.id === ref) ?? columns.find((item) => key(item.name) === key(ref))
    if (!column)
      return `There is no custom column "${ref}"${columns.length ? ` (there are ${columns.map((item) => item.name).join(', ')})` : ''}.`
    steps.push(
      editMarkupsListCustomCellMutation(ids, column.id, value === null ? '' : String(value)),
    )
  }
  return steps
}

const setMarkupPropertiesInput = z.strictObject({
  ids: targetIds,
  ...whereFields,
  subject: z.string().optional(),
  statusId: z.string().optional(),
  layerId: z.string().optional(),
  locked: z.boolean().optional(),
  text: z.string().optional(),
  richText: richTextInput.optional().describe('Text boxes, callouts: replaces the text'),
  font: fontInput.optional(),
  fit: z.enum(PDF_TEXT_FITS).optional().describe('Text boxes, callouts: grow to the text or fixed'),
  leaders: leadersInput
    .optional()
    .describe(
      'Text boxes, callouts: replaces every leader (an empty list removes them); entries as create_markup',
    ),
  leaderEnd: leaderEndInput
    .optional()
    .describe('Text boxes, callouts with leaders: the shape at every leader tip'),
  leaderEndSizeMm: leaderEndSizeInput
    .optional()
    .describe(
      `Text boxes, callouts with leaders: the size of every leader tip's shape, paper mm ${PDF_END_SIZE_LIMITS_MM.min} to ${PDF_END_SIZE_LIMITS_MM.max}; null: Auto`,
    ),
  customValues: customValuesInput.optional(),
  type: markupTypeInput
    .nullable()
    .optional()
    .describe(
      'Plain markups of one kind: the markup type to follow, by name or id (null: none, the markups keep their look); written before the style fields, which become own values over it',
    ),
  heightMm: heightInput.nullable().optional(),
  label: labelInput
    .nullable()
    .optional()
    .describe(
      `Measurements, zones and ${PDF_LABELED_PLAIN_KINDS.join(', ')}: the label, ${LABEL_TEXT_HELP}; null follows the type’s (a measurement’s type or condition, a markup type) or the default again. A dimension label without [value] keeps the value measured now for the stale warning. Reset the label’s place with reset_label_position`,
    ),
  labelFont: labelFontInput
    .nullable()
    .optional()
    .describe(
      `${PDF_LABELED_PLAIN_KINDS.join(', ')}: the label's font, any of its parts over the one in force (family ${PDF_FONT_FAMILIES.join(', ')}; sizePt; bold; italic; color #rrggbb or null to follow the line color; background #rrggbb or null for none); null follows the markup type's or the default font again`,
    ),
  labelRotationDeg: z
    .number()
    .min(-360)
    .max(360)
    .nullable()
    .optional()
    .describe(
      'Labeled markups: the label’s turn in degrees counterclockwise from level on the page as shown (0: level); null: Auto (along its line, else level, readable)',
    ),
  smoothing: smoothingInput
    .optional()
    .describe(
      'pen, highlighter: their Smoothing, 0 (as drawn) to 100, as the Smoothing slider; re-smoothed from the points as drawn, never cumulative',
    ),
  fields: z
    .record(
      z.string().min(1),
      z
        .union([
          z.number(),
          z.string().min(1).max(200),
          z.boolean(),
          z.array(z.string().min(1).max(200)).max(200),
        ])
        .nullable(),
    )
    .optional()
    .describe(
      'Takeoff objects only (takeoff-fields.md F5): the object’s value by hand per field (field id or name → a number, a length in real mm, a choice by id or name (a new name becomes a choice of the field), true/false; a list for a field with several values, e.g. the levels the object covers). It wins over the zone the object lies in, the view and the defaults; on a count it is the whole count’s, and points with their own value keep it (manage_count_items). null resets the field one level down (the zone or default gives the value again). Measures cannot be set. set_takeoff_field does the same and also writes zones, edges and defaults.',
    ),
  hostConditionId: z
    .string()
    .nullable()
    .optional()
    .describe(
      'WB-T15: the condition these takeoff objects belong to over their condition’s; null resets',
    ),
  ...styleFields,
})

const setMarkupProperties = definePdfEditTool({
  name: 'set_markup_properties',
  title: 'Set markup properties',
  description:
    'Changes markups: subject, status (statusId), layer (layerId), locked, style (strokeColor, fillColor as #rrggbb or null, fillPattern on closed shapes, zones, Areas and sized counts: the parts given change the hatch in force, null removes it; opacity, the line’s and the fill’s unless fillOpacity is given; fillOpacity, the fill’s alone; lineWidth in points, dash; a zone keeps its opacities, its tint is edit_zones set_tint), lineEnds (lines, arrows: shapes, and startSizeMm and endSizeMm in paper mm, null for Auto), cloudy and cloudArc (shapes, clouds), text (text boxes, callouts, notes), richText, font, fit, leaders, leaderEnd and leaderEndSizeMm (text boxes, callouts). Only the fields given are written; geometry fields only on the kinds that have them. On measurements, subject and style become the measurement’s own values over its type. smoothing (pen, highlighter, 0 to 100) re-smooths their strokes from the points as drawn, as the Smoothing slider. customValues sets custom column values by column name or id (text, a number, a choice; null clears; formula and rule columns are computed). fields (takeoff objects) sets values by hand per field, field id or name → a number, a length in real mm, a choice by id or name, true/false, a list for a field with several values (Levels); null resets one level down (zone, view or default). heightMm (real mm, null: the condition’s) is a measurement’s own Height: a sized count’s, a Linear’s or Perimeter’s wall height, an Area’s clear height; a count with a symbol has none. Locked markups refuse every change but locked: false. Instead of `ids`, `where` targets the markups a filter matches (conditionId, folderId, pageIds, field, zone, noCondition; answered as where { matched, key }; whereKey set to a dry run’s key refuses the edit as stale if the set changed).',
  // takeoff-fields.md: `categories` and `inputs` were two kinds of what `fields` sets now.
  aliases: { categories: 'fields', inputs: 'fields' },
  input: setMarkupPropertiesInput,
  plan: (host, given) =>
    targetedPlan(host, given, (targetIds) =>
      markupPropertiesPlan(host, { ...given, ids: targetIds }),
    ),
})

type MarkupPropertiesInput = z.output<typeof setMarkupPropertiesInput> & { ids: string[] }

function markupPropertiesPlan(
  host: PdfAgentHost,
  input: MarkupPropertiesInput,
): PdfEditPlan | string {
  const document = host.document()
  const byId = new Map(document.records.markups.map((markup) => [markup.id, markup]))
  const missing = input.ids.find((id) => !byId.has(id))
  if (missing) return `There is no markup "${missing}".`
  const measured = input.ids.filter((id) => isMeasurementMarkup(byId.get(id)!))
  const plain = input.ids.filter((id) => !measured.includes(id))
  const style = stylePatchOf(input)
  const hasStyle = Object.keys(style).length > 0
  const geometry = geometryPatchOf(input)
  const font = fontPatchOf(input.font)
  if (input.text !== undefined && input.richText) return 'Give text or richText, not both.'
  const steps: HistoryMutation<PdfDocument>[] = []
  if (input.locked === false) steps.push(updateMarkupsMutation(input.ids, { locked: false }))
  if (input.type !== undefined) {
    const first = byId.get(input.ids[0])!
    if (input.ids.some((id) => byId.get(id)!.kind !== first.kind))
      return 'A markup type applies to markups of one kind; select one kind.'
    if (input.type === null) steps.push(setMarkupsTypeMutation(input.ids, null))
    else {
      const type = agentMarkupType(document, first.kind, input.type)
      if (typeof type === 'string') return type
      steps.push(setMarkupsTypeMutation(input.ids, type.id))
    }
  }
  const shared: PdfMarkupPatch = {
    ...(input.statusId !== undefined ? { statusId: input.statusId } : {}),
    ...(input.layerId !== undefined ? { layerId: input.layerId } : {}),
  }
  if (Object.keys(shared).length) steps.push(updateMarkupsMutation(input.ids, shared))
  const hasFont = Object.keys(font).length > 0
  if (plain.length && (input.subject !== undefined || hasStyle || hasFont))
    steps.push(
      updateMarkupsMutation(plain, {
        ...(input.subject !== undefined ? { subject: input.subject } : {}),
        ...(hasStyle || hasFont ? { style: { ...style, ...(hasFont ? { font } : {}) } } : {}),
      }),
    )
  if (plain.length && Object.keys(geometry).length)
    steps.push(updateMarkupsMutation(plain, { geometry }))
  if (input.leaders || input.leaderEnd || input.leaderEndSizeMm !== undefined) {
    const frames = input.ids.map((id) => byId.get(id)!)
    if (frames.some((markup) => markup.kind !== 'text-box' && markup.kind !== 'callout'))
      return 'Only text boxes and callouts have leaders.'
    if (input.leaders) {
      const edits = []
      for (const markup of frames) {
        if (markup.kind !== 'text-box' && markup.kind !== 'callout') continue
        const leaders = leaderBranchesOf(markup.geometry.box, input.leaders)
        if (typeof leaders === 'string') return leaders
        edits.push({ id: markup.id, geometry: { ...markup.geometry, leaders } })
      }
      steps.push(setMarkupGeometriesMutation(edits))
    }
    // After the leaders, so markups given their first leader here take the end too.
    if (input.leaderEnd || input.leaderEndSizeMm !== undefined)
      steps.push(
        updateMarkupsMutation(input.ids, {
          geometry: {
            ...(input.leaderEnd ? { lineEnd: input.leaderEnd } : {}),
            ...(input.leaderEndSizeMm !== undefined ? { endSizeMm: input.leaderEndSizeMm } : {}),
          },
        }),
      )
  }
  if (measured.length && (input.subject !== undefined || hasStyle))
    steps.push(
      setMeasurementOverridesMutation(measured, {
        ...(input.subject !== undefined ? { subject: input.subject } : {}),
        ...(hasStyle ? { style } : {}),
      }),
    )
  if (input.text !== undefined)
    for (const id of input.ids) steps.push(setMarkupTextMutation(id, input.text))
  if (input.richText) {
    const content = richTextOf(input.richText)
    for (const id of input.ids) steps.push(setMarkupContentMutation(id, content))
  }
  if (input.label !== undefined) {
    const other = input.ids.find((id) => !takesLabel(byId.get(id)!.kind))
    if (other) return `The markup "${other}" (${byId.get(other)!.kind}) has no label.`
    steps.push(setMarkupsLabelMutation(input.ids, input.label))
  }
  if (input.labelRotationDeg !== undefined) {
    const other = input.ids.find((id) => !takesLabel(byId.get(id)!.kind))
    if (other) return `The markup "${other}" (${byId.get(other)!.kind}) has no label.`
    steps.push(setLabelRotationMutation(input.ids, input.labelRotationDeg))
  }
  if (input.labelFont !== undefined) {
    const other = input.ids.find((id) => !takesLabelFont(byId.get(id)!.kind))
    if (other) return `The markup "${other}" (${byId.get(other)!.kind}) has no label font.`
    steps.push(
      setMarkupsLabelFontMutation(input.ids, input.labelFont && labelFontPatchOf(input.labelFont)),
    )
  }
  if (input.heightMm !== undefined) {
    // The measurement's own Height (sized count, Linear, Perimeter, an Area's clear height).
    if (plain.length) return 'Only measurements have a height.'
    steps.push(
      setMeasurementOverridesMutation(measured, {
        quantities: { heightMm: input.heightMm },
      }),
    )
  }
  if (input.smoothing !== undefined) {
    // PS13: the pen and highlighter markups among ids, from their points as drawn.
    const strokes = input.ids.filter((id) => {
      const kind = byId.get(id)!.kind
      return kind === 'pen' || kind === 'highlighter'
    })
    if (!strokes.length) return 'Only pen and highlighter markups have a smoothing.'
    steps.push(setStrokeSmoothingMutation(strokes, input.smoothing))
  }
  if (input.customValues) {
    const cells = customCellSteps(document, input.ids, input.customValues)
    if (typeof cells === 'string') return cells
    steps.push(...cells)
  }
  if (input.fields) {
    // takeoff-fields.md F5, C1: fields and choices by id, name or id prefix; every markup must be a
    // takeoff object.
    const other = input.ids.find((id) => !isTakeoffKind(byId.get(id)!.kind))
    if (other)
      return `The markup "${other}" is no takeoff object; only Linear, Area, Perimeter and Count objects hold fields.`
    const values: Record<string, PdfFieldValue | null> = {}
    for (const [ref, raw] of Object.entries(input.fields)) {
      const field = pdfFieldOf(document, ref, { writable: true })
      if (isFieldRefRefusal(field)) return field.refusal
      const value = raw === null ? null : pdfFieldValueOf(field, raw as AgentFieldInput)
      if (isFieldRefRefusal(value)) return value.refusal
      // F16: a new choice is added to the field first.
      for (const name of newChoiceNames(field, value))
        steps.push(addFieldChoiceMutation(field.id, name))
      values[field.id] = value
    }
    steps.push(setFieldValuesMutation({ kind: 'markups', ids: input.ids }, values))
  }
  if (input.hostConditionId !== undefined)
    steps.push(setMarkupHostMutation(input.ids, input.hostConditionId))
  // A type given with style fields (MT3): those fields are the markups' own over the new type
  // (the funnel sees a new type and would give them the type's values).
  if (typeof input.type === 'string' && plain.length) {
    const own = ownFieldsOfInput(input, byId.get(plain[0])!.kind)
    if (own.length)
      steps.push((candidate) => {
        for (const markup of candidate.records.markups)
          if (plain.includes(markup.id) && markup.markupTypeId)
            markup.ownStyle = [...new Set([...(markup.ownStyle ?? []), ...own])]
      })
  }
  if (input.locked === true) steps.push(updateMarkupsMutation(input.ids, { locked: true }))
  if (!steps.length) return 'Name at least one property to change.'
  return {
    label: input.ids.length === 1 ? 'Edit markup' : `Edit ${input.ids.length} markups`,
    mutate: (candidate, base) => {
      for (const step of steps) step(candidate, base)
    },
    result: (after) => ({
      markups: input.ids.flatMap((id) => {
        const markup = after.records.markups.find((item) => item.id === id)
        return markup ? [markupSummary(after, markup)] : []
      }),
    }),
  }
}

// ── delete_markups ─────────────────────────────────────────────────────────────────────────────

const deleteMarkups = definePdfEditTool({
  name: 'delete_markups',
  title: 'Delete markups',
  description:
    'Deletes markups (measurements and zones included) in one step: `ids`, or the markups a `where` filter matches (conditionId, folderId, pageIds, field, zone, noCondition; the result says where { matched, key }, and whereKey set to a dry run’s key refuses the delete as stale if the set changed). Refused when any is locked or does not exist.',
  input: z.strictObject({ ids: targetIds, ...whereFields }),
  plan: (host, input) =>
    targetedPlan(host, input, (targetIds) => ({
      label: targetIds.length === 1 ? 'Delete markup' : `Delete ${targetIds.length} markups`,
      mutate: deleteMarkupsMutation(targetIds),
      result: () => ({ deletedIds: targetIds }),
    })),
})

// ── set_page_scales { pageIds } (was calibrate_page) ──────────────────────────────────────────

const REAL_UNITS = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 } as const
type RealUnit = keyof typeof REAL_UNITS

/**
 * `set_page_scales`' one scale for several pages, as Calibrate does (`calibrate_page` folded in;
 * its old name runs `set_page_scales` with the same input for one release).
 */
export const calibrationFields = {
  pageIds: pageRefs.optional().describe('Pages given one scale, by id, number or sheet number'),
  ratio: z.number().positive().optional(),
  a: ptPoint.optional(),
  b: ptPoint.optional(),
  realLength: z.number().positive().optional(),
  unit: z.enum(Object.keys(REAL_UNITS) as [RealUnit, ...RealUnit[]]).optional(),
  units: z.enum(['imperial', 'metric']).optional(),
}

/** What `calibrationFields` parse to, `pageIds` given. */
type CalibrationInput = Omit<z.output<z.ZodObject<typeof calibrationFields>>, 'pageIds'> & {
  pageIds: z.output<typeof pageRefs>
}

/** The plan of `set_page_scales { pageIds, … }`: Calibrate's, on every page named. */
export const calibration = {
  plan(host: PdfAgentHost, input: CalibrationInput): PdfEditPlan | string {
    const document = host.document()
    const ids = resolvePages(document, input.pageIds)
    if (!Array.isArray(ids)) return ids.refusal
    const family: UnitFamily =
      input.units ?? (input.unit && ['mm', 'cm', 'm'].includes(input.unit) ? 'metric' : 'imperial')
    const format = defaultMeasureFormat(family)
    let scale: PdfScaleInput
    if (input.ratio !== undefined) {
      if (input.a || input.b || input.realLength !== undefined)
        return 'Give either ratio, or a, b and realLength, not both.'
      scale = ratioScaleInput(input.ratio, family, format)
    } else {
      if (!input.a || !input.b || input.realLength === undefined || !input.unit)
        return 'Give ratio, or two points a and b with realLength and unit.'
      const made = pointsScaleInput(
        pointToMm(input.a),
        pointToMm(input.b),
        input.realLength * REAL_UNITS[input.unit],
        format,
      )
      if (!made.ok) return made.error
      scale = made.scale
    }
    return {
      label: ids.length === 1 ? 'Calibrate page' : `Calibrate ${ids.length} pages`,
      mutate: setScaleMutation({ kind: 'page' }, ids, scale),
      result: (after) => ({
        pages: ids.map((pageId) => {
          const calibration = pageScaleOf(after, pageId)
          return {
            pageId,
            scale: calibration ? scaleSummary(calibration) : null,
          }
        }),
      }),
    }
  },
}

// ── create_measurement ─────────────────────────────────────────────────────────────────────────

const MEASURE_KINDS = [
  'measure-length',
  'measure-polylength',
  'measure-area',
  'measure-perimeter',
  'measure-count',
  'measure-angle',
] as const satisfies readonly PdfMeasurementKind[]
type MeasureKind = (typeof MEASURE_KINDS)[number]

/** The fields one measurement's geometry takes, at the top or per item of `items`. */
const measurementGeometryFields = {
  holes: z
    .array(z.array(ptPoint).min(3))
    .optional()
    .describe('measure-area, measure-perimeter: inner loops cut out of the area'),
  label: z
    .string()
    .optional()
    .describe(
      `Its own label over its type’s, such as "Wall: [value]": ${LABEL_TEXT_HELP}. A dimension label without [value] keeps the value measured now for the stale warning`,
    ),
  heightMm: heightInput
    .optional()
    .describe(
      'Own Height, real mm: a sized count’s; Linear, Perimeter: wall height; Area: clear height (IL-74)',
    ),
  rotations: z
    .array(z.number().finite())
    .optional()
    .describe(
      'measure-count: degrees counterclockwise per point, one per point (a rectangular footprint’s width runs along it)',
    ),
  subtractFrom: z
    .union([z.literal('overlapping'), z.array(z.string()).min(1)])
    .optional()
    .describe(
      'measure-area: cut the new Area out of other Areas in the same step (IL-90), so regions of one floor never overlap: "overlapping" (every unlocked Area of another condition on the page it overlaps) or Area ids; an Area it covers whole is deleted',
    ),
  rotate: z
    .literal('align-to-fill')
    .optional()
    .describe(
      'measure-count (IL-79): turn each point to the solid filled shape under it (a column’s poché), as Detect from drawing turns a point placed in the app; a point with no shape keeps its rotation (from `rotations`, else 0) and is listed in `fill.noShape`',
    ),
  snapToFill: z
    .boolean()
    .optional()
    .describe(
      `measure-count (IL-76): move each point to the center of the solid filled circle or rectangle under it, or of one of the condition’s size within ${COUNT_FILL_SNAP_REACH_MM} paper mm (about ${Math.round(COUNT_FILL_SNAP_REACH_MM / 0.3528)} pt); points with none stay and are listed in \`fill.noShape\``,
    ),
}

/** The most measurements one create_measurement makes through `items`. */
export const MAX_MEASUREMENT_ITEMS = AGENT_LIMITS.maxRecordsPerEdit
/** The most points one create_measurement places over all its items (bounded work). */
export const MAX_MEASUREMENT_POINTS = 20_000
/** The most pages one call (a whole batch) reads the drawing of for `rotate` and `snapToFill`. */
export const MAX_FILL_PAGES = 10

/**
 * One measurement of `create_measurement { items }`: one kind and condition for all, a geometry
 * each; `pageId`, `label` and `heightMm` default to the call's own. The fields mean what the call's
 * own fields of the same names mean, and are written again here without descriptions (no shared
 * schema), so the in-app list lists them by name and type, inline.
 */
export const measurementItemInput = z.strictObject({
  pageId: pageRef.optional(),
  points: z.array(ptPoint).min(1).max(AGENT_LIMITS.maxRecordsPerEdit),
  holes: z.array(z.array(ptPoint).min(3)).optional(),
  label: z.string().optional(),
  heightMm: z.number().positive().optional(),
  rotations: z.array(z.number().finite()).optional(),
  subtractFrom: z.union([z.literal('overlapping'), z.array(z.string()).min(1)]).optional(),
  rotate: z.literal('align-to-fill').optional(),
  snapToFill: z.boolean().optional(),
})

export type MeasurementItemInput = z.output<typeof measurementItemInput>

const createMeasurementInput = z.strictObject({
  pageId: pageRef.describe(
    'The page (id, number or sheet number); each item’s unless it names its own',
  ),
  kind: z.enum(MEASURE_KINDS),
  points: z.array(ptPoint).min(1).max(AGENT_LIMITS.maxRecordsPerEdit).optional(),
  conditionId: z
    .string()
    .optional()
    .describe('The condition (same kind; id or name); default: the kind’s Default'),
  items: z
    .array(measurementItemInput)
    .min(1)
    .max(MAX_MEASUREMENT_ITEMS)
    .optional()
    .describe(
      `Several measurements of this kind and conditionId in one step, at most ${MAX_MEASUREMENT_ITEMS}: each { pageId?, points, holes?, label?, heightMm?, rotations?, subtractFrom?, rotate?, snapToFill? }; label and heightMm given at the top are each item’s default`,
    ),
  ...measurementGeometryFields,
})

type CreateMeasurementInput = z.output<typeof createMeasurementInput>

/** One measurement to make: an item, or the call itself, with the call's defaults filled in. */
type MeasurementSpec = Omit<MeasurementItemInput, 'pageId'> & { pageId: string }

/** The measurements `input` makes, their pages resolved (C1), or the refusal. */
function measurementSpecs(
  input: CreateMeasurementInput,
  document: PdfDocument,
): MeasurementSpec[] | string {
  const specs = measurementSpecsAsGiven(input)
  if (typeof specs === 'string') return specs
  const out: MeasurementSpec[] = []
  for (const [index, spec] of specs.entries()) {
    const pageId = resolvePage(document, spec.pageId)
    if (typeof pageId !== 'string')
      return input.items ? `Item ${index}: ${pageId.refusal}` : pageId.refusal
    out.push({ ...spec, pageId })
  }
  return out
}

/** The measurements `input` makes, pages as written, or the refusal. */
function measurementSpecsAsGiven(
  input: CreateMeasurementInput,
): (Omit<MeasurementItemInput, 'pageId'> & { pageId: string | number })[] | string {
  if (!input.items) {
    if (!input.points) return 'Give points, or items.'
    const { kind: _kind, conditionId: _conditionId, items: _items, ...own } = input
    return [{ ...own, pageId: input.pageId, points: input.points }]
  }
  if (input.points) return 'Give points or items, not both.'
  const perItem = (['holes', 'rotations', 'subtractFrom', 'rotate', 'snapToFill'] as const).find(
    (key) => input[key] !== undefined,
  )
  if (perItem) return `With items, give ${perItem} per item.`
  return input.items.map((item) => ({
    ...item,
    pageId: item.pageId ?? input.pageId,
    ...(item.label === undefined && input.label !== undefined ? { label: input.label } : {}),
    ...(item.heightMm === undefined && input.heightMm !== undefined
      ? { heightMm: input.heightMm }
      : {}),
  }))
}

function measureGeometry(
  kind: MeasureKind,
  spec: Pick<MeasurementSpec, 'points' | 'holes' | 'rotations'>,
  mm?: readonly Point2[],
): { geometry: PdfMeasurementGeometryMap[MeasureKind]; repaired?: string[] } | string {
  const points = mm ? [...mm] : spec.points.map(pointToMm)
  switch (kind) {
    case 'measure-length':
      return points.length === 2
        ? { geometry: { a: points[0], b: points[1], offsetMm: 0 } }
        : 'A length needs exactly two points.'
    case 'measure-polylength':
      return points.length >= 2
        ? { geometry: { points: points.map(({ x, y }) => ({ x, y })) } }
        : 'A linear measurement needs 2 or more points.'
    case 'measure-area':
    case 'measure-perimeter': {
      if (points.length < 3) return 'An area or perimeter needs 3 or more points.'
      const loops = [points, ...(spec.holes ?? []).map((hole) => hole.map(pointToMm))].map((loop) =>
        cleanGeneratedLoop(loop.map(({ x, y }) => ({ x, y }))),
      )
      // Touching holes merged, a hole at the edge made a notch; a real crossing is left for the
      // validation to refuse with its message.
      const repair = repairRegionLoops(loops)
      return repair.status === 'repaired'
        ? { geometry: { loops: repair.loops }, repaired: repair.repairs }
        : { geometry: { loops } }
    }
    case 'measure-count': {
      if (!spec.rotations) return { geometry: { points } }
      if (spec.rotations.length !== points.length)
        return `Give one rotation per point (${points.length}).`
      const rotations = spec.rotations.map((degrees) => {
        const turned = (((degrees % 360) + 360) % 360) * (Math.PI / 180)
        return turned >= 2 * Math.PI ? 0 : turned
      })
      return { geometry: { points, rotations } }
    }
    case 'measure-angle': {
      if (points.length !== 3) return 'An angle needs three points: vertex, a and b.'
      const [vertex, a, b] = points as [Point2, Point2, Point2]
      const radiusMm =
        Math.min(
          Math.hypot(a.x - vertex.x, a.y - vertex.y),
          Math.hypot(b.x - vertex.x, b.y - vertex.y),
        ) / 2
      if (!(radiusMm > 0)) return 'The angle’s points must differ from its vertex.'
      return { geometry: { vertex, a, b, radiusMm } }
    }
  }
}

/**
 * The filled shapes of the pages a call's `rotate` and `snapToFill` read, read before it plans
 * (`prepareMeasurementFills`) and kept on the host its plan runs with, so the plan stays
 * synchronous and runs inside `apply_batch` too.
 */
const FILL_INDEXES = Symbol('create_measurement fill indexes')
type FillIndexes = ReadonlyMap<string, DetectLineworkIndex>
type FillHost = PdfAgentHost & { [FILL_INDEXES]?: FillIndexes }

const wantsFill = (spec: { rotate?: unknown; snapToFill?: unknown }) =>
  !!spec.rotate || !!spec.snapToFill

/** The pages of `input` whose drawing `rotate` and `snapToFill` read. */
function fillPagesOf(input: CreateMeasurementInput): (string | number)[] {
  const pages = new Set<string | number>()
  if (wantsFill(input)) pages.add(input.pageId)
  for (const item of input.items ?? []) {
    if (wantsFill(item)) pages.add(item.pageId ?? input.pageId)
  }
  return [...pages]
}

/** The page's filled shapes as the tab shows its PDF layers, or the refusal. */
async function fillIndexOf(
  host: PdfAgentHost,
  pageId: string,
): Promise<DetectLineworkIndex | string> {
  const content = await host.contentOf(pageId).catch(() => null)
  const reader = content?.reader ?? null
  const linework = content
    ? await content.reader.linework(content.sourceIndex).catch(() => null)
    : null
  if (!reader || !linework)
    return 'The page’s drawing could not be read: rotate and snapToFill need it.'
  if (linework.tooDense)
    return 'The page is too dense to read its drawing: give `rotations` instead.'
  const overrides = host.layerVisibility?.() ?? {}
  const defaults: Record<string, boolean> = Object.fromEntries(
    (await reader.layers().catch(() => [])).map((layer) => [layer.id, layer.visibleByDefault]),
  )
  return createLineworkIndex(linework, (id) => overrides[id] ?? defaults[id], undefined, {
    hatch: false,
  })
}

/**
 * `host` with the filled shapes of the pages `input`'s `rotate` and `snapToFill` read (those the
 * host holds already kept), or the refusal; `host` itself when it reads none. `apply_batch` calls
 * it for each operation before it plans (`PdfPreparedEditTool.prepare`).
 */
export async function prepareMeasurementFills(
  host: PdfAgentHost,
  input: CreateMeasurementInput,
): Promise<PdfAgentHost | string> {
  const wanted = fillPagesOf(input)
  if (!wanted.length) return host
  if (input.kind !== 'measure-count') return 'Only counts take rotate and snapToFill.'
  const held = (host as FillHost)[FILL_INDEXES] ?? new Map<string, DetectLineworkIndex>()
  const indexes = new Map(held)
  const document = host.document()
  for (const ref of wanted) {
    // The page as the plan will resolve it (C1); a `$name` or unknown page is the plan's.
    const pageId = resolvePage(document, ref)
    const page = typeof pageId === 'string' ? pageOf(document, pageId) : null
    if (!page || indexes.has(page.id)) continue
    if (indexes.size >= MAX_FILL_PAGES)
      return `rotate and snapToFill read the drawing of at most ${MAX_FILL_PAGES} pages in one call; split it.`
    const index = await fillIndexOf(host, page.id)
    if (typeof index === 'string') return index
    indexes.set(page.id, index)
  }
  return Object.assign(Object.create(host) as FillHost, { [FILL_INDEXES]: indexes })
}

const createMeasurementPlanned = definePdfEditTool({
  name: 'create_measurement',
  title: 'Create measurement',
  description:
    'Adds a measurement markup, valued at the scale under its first point: measure-length (two points), measure-polylength (Linear, 2+ points along a path), measure-area and measure-perimeter (a closed outline of 3+ points, optional holes), measure-count (1+ points; `rotations` in degrees, one per point; `rotate: "align-to-fill"` turns each point to the solid filled shape under it and `snapToFill` moves it onto that shape’s center, both read from the page’s drawing; `fill` then reports aligned, snapped and noShape point indexes), measure-angle (vertex, a, b). `items` makes many measurements of one kind and conditionId in one step, each with its own pageId, points and the fields above (`ids` and `measurements` in order). Holes that touch or share an edge are merged and a hole reaching the outline becomes a notch (`repaired` says what was repaired); real crossings are refused. `subtractFrom` cuts a new Area out of other conditions’ Areas in the same undo step (`subtracted`, `removed`, `skipped` ids). `heightMm` is its own Height over the condition’s (a sized count, a Linear’s or Perimeter’s wall height, an Area’s clear height; a count with a symbol has none); it is the whole count’s: manage_count_items gives single points their own. Points are PDF points from the lower-left corner of the unrotated page. `conditionId` (old name typeId) names a takeoff condition or measurement type of the same kind, by id, prefix or name (see list_conditions). Returns its id and value (calibrated: false where the page has no scale: calibrate it first) and any issues; get_measurements has its quantities in mm and holes.',
  // AT2: `typeId` is the old name of `conditionId` for one release.
  aliases: { typeId: 'conditionId' },
  input: createMeasurementInput,
  plan(host, input) {
    const specs = measurementSpecs(input, host.document())
    if (typeof specs === 'string') return specs
    const points = specs.reduce((sum, spec) => sum + spec.points.length, 0)
    if (points > MAX_MEASUREMENT_POINTS)
      return `At most ${MAX_MEASUREMENT_POINTS} points in one call (${points} given); split it.`
    const document = host.document()
    const fills = (host as FillHost)[FILL_INDEXES]
    const author = host.author()
    const now = new Date().toISOString()
    const made: {
      id: string
      spec: MeasurementSpec
      geometry: PdfMeasurementGeometryMap[MeasureKind]
      repaired?: string[]
      fill?: { aligned: number[]; snapped: number[]; noShape: number[] }
      subtraction?: PdfAreaSubtractResult
    }[] = []
    for (const [index, spec] of specs.entries()) {
      const at = (reason: string) => (input.items ? `Item ${index}: ${reason}` : reason)
      // C8: holes on a Linear, a height on an Angle: refused, never dropped.
      const misfit = measurementFieldRefusal(input.kind, spec)
      if (misfit) return at(misfit)
      if (spec.rotations && input.kind !== 'measure-count') return at('Only counts take rotations.')
      if (spec.subtractFrom && input.kind !== 'measure-area')
        return at('Only Areas take subtractFrom.')
      let mm: Point2[] | undefined
      let rotations = spec.rotations
      let fill: (typeof made)[number]['fill']
      if (wantsFill(spec)) {
        if (input.kind !== 'measure-count') return at('Only counts take rotate and snapToFill.')
        if (spec.rotations && spec.rotations.length !== spec.points.length)
          return at(`Give one rotation per point (${spec.points.length}).`)
        const fillIndex = fills?.get(spec.pageId)
        if (!fillIndex)
          return at('rotate and snapToFill read the page’s drawing first; it was not read.')
        const aligned = alignCountToFills({
          document,
          pageId: spec.pageId,
          ...(input.conditionId !== undefined ? { typeId: input.conditionId } : {}),
          index: fillIndex,
          points: spec.points.map(pointToMm),
          ...(spec.rotations
            ? { rotations: spec.rotations.map((degrees) => (degrees * Math.PI) / 180) }
            : {}),
          rotate: spec.rotate === 'align-to-fill',
          snap: !!spec.snapToFill,
        })
        // Points not moved stay as given.
        mm = aligned.points.map((point, i) =>
          aligned.snapped.includes(i) ? point : pointToMm(spec.points[i]),
        )
        rotations = aligned.rotations.map((radians) => (radians * 180) / Math.PI)
        fill = { aligned: aligned.aligned, snapped: aligned.snapped, noShape: aligned.noShape }
      }
      const geometry = measureGeometry(input.kind, { ...spec, rotations }, mm)
      if (typeof geometry === 'string') return at(geometry)
      made.push({ id: newPdfId(), spec, ...geometry, ...(fill ? { fill } : {}) })
    }
    const extra = (item: (typeof made)[number]) => ({
      ...(item.repaired ? { repaired: item.repaired } : {}),
      ...(item.subtraction ? item.subtraction : {}),
      ...(item.fill ? { fill: item.fill } : {}),
    })
    const kindName = input.kind.replace('measure-', '')
    return {
      label:
        made.length === 1
          ? `Create ${kindName} measurement`
          : `Create ${made.length} ${kindName} measurements`,
      mutate: (candidate, base) => {
        const markups = made.map(
          (item) =>
            createMeasurementMarkup(
              candidate,
              {
                kind: input.kind,
                pageId: item.spec.pageId,
                geometry: item.geometry as never,
                author,
                at: now,
                ...(input.conditionId !== undefined ? { typeId: input.conditionId } : {}),
              },
              () => item.id,
            ) as PdfMarkup,
        )
        addMarkupsMutation(markups, { now })(candidate, base)
        for (const item of made) {
          const { id, spec } = item
          // LB24: through the label command, so a dimension's stale reference is saved (LB4).
          if (spec.label !== undefined)
            setMarkupsLabelMutation([id], spec.label, { now })(candidate, base)
          if (spec.heightMm !== undefined)
            setMeasurementOverridesMutation(
              [id],
              { quantities: { heightMm: spec.heightMm } },
              { now },
            )(candidate, base)
          if (spec.subtractFrom)
            subtractAreaMutation(id, spec.subtractFrom, {
              now,
              onResult: (result) => {
                item.subtraction = result
              },
            })(candidate, base)
        }
      },
      result: (after) => {
        const one = (item: (typeof made)[number]) => {
          const markup = after.records.markups.find((record) => record.id === item.id)
          return markup && isMeasurementMarkup(markup)
            ? { id: item.id, measurement: measurementMade(after, markup), ...extra(item) }
            : { id: item.id, ...extra(item) }
        }
        if (!input.items) return one(made[0])
        return { ids: made.map((item) => item.id), measurements: made.map(one) }
      },
    }
  },
})

/**
 * `create_measurement` with `rotate: 'align-to-fill'` and `snapToFill`, at the top or on items: the
 * pages' linework is read first (the tab's shown PDF layers, `prepareMeasurementFills`), then the
 * plan resolves the points and rotations on their filled shapes (`alignCountToFills`).
 * `apply_batch` reads them through `prepare` the same way.
 */
const createMeasurement = Object.freeze({
  ...createMeasurementPlanned,
  prepare: (host: PdfAgentHost, input: CreateMeasurementInput) =>
    prepareMeasurementFills(host, input),
  async run(host: PdfAgentHost, input: CreateMeasurementInput & { dryRun?: boolean }) {
    if (!fillPagesOf(input).length) return createMeasurementPlanned.run(host, input)
    const refusal = editTargetRefusal(host, input)
    if (refusal) return agentRefusal(refusal)
    const prepared = await prepareMeasurementFills(host, input)
    if (typeof prepared === 'string') return agentRefusal(prepared)
    return createMeasurementPlanned.run(prepared, input)
  },
}) as typeof createMeasurementPlanned

// ── assign_condition ───────────────────────────────────────────────────────────────────────────

const assignCondition = definePdfEditTool({
  name: 'assign_condition',
  title: 'Assign condition',
  description:
    'Moves takeoff objects (`ids`: measurements of the Linear, Area, Perimeter or Count kinds; or those a `where` filter matches, such as { conditionId, pageIds } or { noCondition: true }, answered as where { matched, key }; whereKey set to a dry run’s key refuses it as stale if the set changed) onto a takeoff condition of the same kind (`conditionId`, a measurement type id from get_context or get_takeoff). Their style and quantities follow the condition.',
  aliases: { markupIds: 'ids' },
  input: z.strictObject({ ids: targetIds, ...whereFields, conditionId: z.string() }),
  plan: (host, input) =>
    targetedPlan(host, input, (targetIds) => ({
      label: 'Assign condition',
      mutate: reassignConditionMutation(targetIds, input.conditionId),
      result: (after) => ({
        measurements: targetIds.flatMap((id) => {
          const markup = after.records.markups.find((item) => item.id === id)
          return markup && isMeasurementMarkup(markup)
            ? [{ id, typeId: markup.typeId, ...measurementMade(after, markup) }]
            : []
        }),
      }),
    })),
})

// ── reset_label_position ───────────────────────────────────────────────────────────────────────

// TODO(pdf-labels integration): swap for the LB-3 Reset label position command when it lands.
const resetLabelPosition = definePdfEditTool({
  name: 'reset_label_position',
  title: 'Reset label position',
  description:
    'Moves the labels of markups (measurements, zones, lines, arrows and shapes) back to their default places, as Reset label position (pdf-labels.md, LB20): a moved label loses its offset and its leader. One undo step; locked markups and kinds without a label refuse.',
  aliases: { markupIds: 'ids' },
  input: z.strictObject({ ids }),
  plan(host, input) {
    const byId = new Map(host.document().records.markups.map((markup) => [markup.id, markup]))
    const missing = input.ids.find((id) => !byId.has(id))
    if (missing) return `There is no markup "${missing}".`
    const other = input.ids.find((id) => !takesLabel(byId.get(id)!.kind))
    if (other) return `The markup "${other}" (${byId.get(other)!.kind}) has no label.`
    return {
      label:
        input.ids.length === 1
          ? 'Reset label position'
          : `Reset ${input.ids.length} label positions`,
      mutate: resetLabelPositionMutation(input.ids),
      result: (after) => ({
        markups: input.ids.flatMap((id) => {
          const markup = after.records.markups.find((item) => item.id === id)
          return markup ? [markupSummary(after, markup)] : []
        }),
      }),
    }
  },
})

// ── Undo and Redo ──────────────────────────────────────────────────────────────────────────────

const stepOutcome = (result: PdfAgentEditOutcome, verb: string): AgentResult =>
  !result.ok
    ? agentRefusal(result.reason)
    : agentOk(withEndedTool({ [verb]: result.changed ? result.label : null }, result.endedTool))

const undo = definePdfTool({
  name: 'undo',
  title: 'Undo',
  description: `Undoes the last step of the PDF, as Edit › Undo does (any step, not only agent steps). Returns the name of the step undone. A tool left running in the app is ended first, as Escape would; one holding unfinished input refuses it. ${UNDO_SCOPE_DESCRIPTION}`,
  effect: 'edit',
  // One undo { scope }; the project and board scopes run their own tools.
  input: undoInput,
  run(host, input) {
    const refusal = documentUndoRefusal(input)
    if (refusal) return agentRefusal(refusal)
    return input.redo ? stepOutcome(host.redo(), 'redone') : stepOutcome(host.undo(), 'undone')
  },
})

const redo = definePdfTool({
  name: 'redo',
  title: 'Redo',
  description: 'Redoes the last undone step of the PDF. Returns the name of the step redone.',
  effect: 'edit',
  input: z.strictObject({}),
  run: (host) => stepOutcome(host.redo(), 'redone'),
})

/** The edit tools `apply_batch` can run, in the order `tools()` lists them. */
export const PDF_MARKUP_EDIT_TOOLS: readonly PdfEditTool[] = [
  createMarkup,
  setMarkupProperties,
  deleteMarkups,
  createMeasurement,
  assignCondition,
  resetLabelPosition,
] as unknown as PdfEditTool[]

/** Undo and Redo of the PDF. */
export const PDF_HISTORY_TOOLS = [undo, redo]
