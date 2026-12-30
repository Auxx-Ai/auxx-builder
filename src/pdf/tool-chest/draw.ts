/**
 * Draw tools (item views IV-3, decisions T1 and T2): a Draw tool is a style template. Picking it
 * starts the ordinary drawing tool of its one markup's kind, as Create Similar does
 * (`createSimilarSource` of that markup, `createSimilarRun` in the app), with
 *
 * - the markup's style (the run's style defaults, which never write: T2), its subject, and for a
 *   measurement the document's copy of its type with its own values and label;
 * - for a text box or callout its text as the starting text (`withBoxStartText`);
 * - commits that never write the kind's remembered style (`rememberStyles: false`, T2);
 * - the tool kept armed after each markup until Escape (a text box ends after one otherwise);
 * - a Place switch in the bar (`TOOL_USE_FIELD`) that re-arms the tool the other way.
 *
 * The wrapper reports the run's style and ends as the bar changes them (`onRunValues`), which Save
 * to tool keeps. Pure.
 */
import { createSimilarSource, type PdfCreateSimilarSource } from '../edit/create-similar'
import type {
  PdfEndSize,
  PdfLineEnd,
  PdfLineEndSizes,
  PdfLineEnds,
  PdfMarkup,
  PdfMarkupStyle,
  PdfRichText,
} from '../model/markup'
import { isMeasurementKind } from '../model/measurement'
import type { PdfMeasurementOverrides } from '../model/measurement-type'
import type { PdfHostedTool, PdfToolStep } from '../tools/common'
import { type PdfTextBoxToolState, withBoxStartText } from '../tools/text/box-tools'
import { hasRichTextContent } from '../../model/rich-text'
import { canDrawTool, type PdfChestTool, type PdfToolUse } from './model'

/** The bar switch of an armed Tool Chest tool: on means Place (`toolUseStatusField`). */
export const TOOL_USE_FIELD = 'toolChest.place'

/** What a Draw run starts with. */
export interface PdfToolDrawRun {
  /** The chest tool. */
  toolId: string
  toolName: string
  /** Create Similar's values: the kind, style, line ends, cloud, type and own values. */
  source: PdfCreateSimilarSource
  /** The subject new markups take (not for measurements, whose type gives it). */
  subject: string | null
  /** A text box's or callout's starting text, or null. */
  startText: PdfRichText | null
}

/**
 * The Draw run of `tool`, or null when it cannot draw (`canDrawTool`). `typeId`: the document's id
 * of the tool's measurement type (`documentMeasurementType` after `adoptMeasurementTypeMutation`);
 * `markupTypeId`: the document's markup type of the tool's `typeName` (`toolMarkupTypeMutation`).
 */
export function toolDrawRun(
  tool: PdfChestTool,
  typeId?: string,
  markupTypeId?: string,
): PdfToolDrawRun | null {
  if (!canDrawTool(tool)) return null
  const markup = tool.markups[0]
  const source = createSimilarSource([markup])
  if (!source) return null
  const measurement = isMeasurementKind(markup.kind)
  if (measurement && typeId) source.typeId = typeId
  // The document's markup type the tool names.
  if (markupTypeId) source.markupTypeId = markupTypeId
  return {
    toolId: tool.id,
    toolName: tool.name,
    source,
    subject: measurement ? null : markup.subject,
    startText: startTextOf(markup),
  }
}

function startTextOf(markup: PdfMarkup): PdfRichText | null {
  if (markup.kind !== 'text-box' && markup.kind !== 'callout') return null
  const content = markup.geometry.content
  return hasRichTextContent(content) ? structuredClone(content) : null
}

/** The values of a running drawing tool that Save to tool keeps. */
export interface PdfDrawRunValues {
  /** PDF-2 kinds: the style in the bar. */
  style?: PdfMarkupStyle
  /** Lines and arrows: Start and End in the bar. */
  lineEnds?: PdfLineEnds
  /** Lines and arrows: their sizes in the bar (ES10); null is Auto. */
  endSizesMm?: PdfLineEndSizes
  /** Callouts: End in the bar. */
  leaderEnd?: PdfLineEnd
  /** Callouts: End's size in the bar (ES10); null is Auto. */
  leaderEndSizeMm?: PdfEndSize
  /** Measurements: the run's own values. */
  overrides?: PdfMeasurementOverrides
}

/**
 * The bar values of a running drawing tool's state: a PDF-2 tool's `style` and ends, a chain or
 * count measure tool's `setup` (style and own values), a dimension tool's own values.
 */
export function drawRunValuesOf(state: unknown): PdfDrawRunValues | null {
  if (!state || typeof state !== 'object') return null
  const record = state as {
    style?: PdfMarkupStyle
    lineEnds?: PdfLineEnds
    endSizesMm?: PdfLineEndSizes
    leaderEnd?: PdfLineEnd
    leaderEndSizeMm?: PdfEndSize
    setup?: { style?: PdfMarkupStyle; overrides?: PdfMeasurementOverrides }
    overrides?: PdfMeasurementOverrides
  }
  if (record.setup?.style)
    return {
      style: record.setup.style,
      ...(record.setup.overrides ? { overrides: record.setup.overrides } : {}),
    }
  if (record.style)
    return {
      style: record.style,
      ...(record.lineEnds ? { lineEnds: record.lineEnds } : {}),
      ...(record.endSizesMm ? { endSizesMm: record.endSizesMm } : {}),
      ...(record.leaderEnd ? { leaderEnd: record.leaderEnd } : {}),
      ...(record.leaderEndSizeMm !== undefined ? { leaderEndSizeMm: record.leaderEndSizeMm } : {}),
    }
  if (record.overrides) return { overrides: record.overrides }
  return null
}

/** The bar's Place switch of an armed Tool Chest tool (off in Draw, on in Place). */
export function toolUseStatusField(use: PdfToolUse) {
  return {
    kind: 'toggle' as const,
    field: TOOL_USE_FIELD,
    label: 'Place',
    tooltip: 'Place the tool’s markups whole (on), or draw new ones with its style (off)',
    on: use === 'place',
  }
}

const ENDING_EVENTS = new Set(['escape', 'cancel', 'finish'])

export interface DrawRunWrapOptions {
  /** The run's bar values after each event (Save to tool). */
  onRunValues?: (values: PdfDrawRunValues) => void
  /** The bar's Place switch was turned on: the caller re-arms the tool in Place. */
  onSwitchUse?: () => void
}

/**
 * `tool` (the kind's drawing tool, already given the run's style defaults) run as the Draw tool of
 * `run`: subject, starting text, no remembered style, armed until Escape, the Place switch.
 */
export function withToolDrawRun<S>(
  tool: PdfHostedTool<S>,
  run: PdfToolDrawRun,
  options: DrawRunWrapOptions = {},
): PdfHostedTool<S> {
  const base =
    run.startText && (tool.kind === 'text-box' || tool.kind === 'callout')
      ? (withBoxStartText(
          tool as unknown as PdfHostedTool<PdfTextBoxToolState>,
          run.startText,
        ) as unknown as PdfHostedTool<S>)
      : tool
  const report = (state: S) => {
    const values = drawRunValuesOf(state)
    if (values) options.onRunValues?.(values)
  }
  const statusRow = base.statusRow
  return {
    ...base,
    label: run.toolName,
    begin: (context) => {
      const state = base.begin(context)
      report(state)
      return state
    },
    reduce: (state, event, context): PdfToolStep<S> => {
      if (event.type === 'typed' && event.input.field === TOOL_USE_FIELD) {
        if (event.input.value === true || event.input.value === 'true') options.onSwitchUse?.()
        return { state }
      }
      const step = base.reduce(state, event, context)
      report(step.state)
      if (!step.commit?.length) return step
      const commit = step.commit.map((draft) =>
        run.subject !== null && !isMeasurementKind(draft.kind)
          ? { ...draft, subject: run.subject }
          : draft,
      )
      const next: PdfToolStep<S> = {
        ...step,
        commit,
        commitOptions: { ...step.commitOptions, rememberStyles: false },
      }
      // Armed until Escape (T1): a tool that ends after one markup starts again.
      if (next.done && !ENDING_EVENTS.has(event.type)) delete next.done
      return next
    },
    ...(statusRow
      ? {
          statusRow: (state: S, context, preview) => {
            const row = statusRow(state, context, preview)
            return {
              ...row,
              title: `${run.toolName} (${row.title})`,
              row: {
                ...row.row,
                fields: [toolUseStatusField('draw'), ...(row.row?.fields ?? [])],
              },
            }
          },
        }
      : {}),
  }
}
