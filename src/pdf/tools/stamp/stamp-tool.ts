/**
 * The Stamp tool: places a stamp markup by a click (natural size) or a drag (aspect kept,
 * `./placement`); Space turns it a quarter turn first. Standard stamps (Bluebeam's set,
 * `PDF_STANDARD_STAMPS`) are chosen in the bar and take their standard color; a custom stamp or a
 * snapshot runs the tool with its source, whose file the caller has already stored
 * (`./stamp-files`, `../snapshot`). Stays armed for stamping again, until Escape.
 *
 * Suggested chord: `MS` (free in the PDF key table on October 12; `P4-k` registers it).
 */
import { withTraits } from '../../../shell/tools/hosted-tool-traits'
import { standardStampSizeMm } from '../../markups/geometry/stamp'
import type { PdfMarkupBox, PdfMarkupStyle } from '../../model/markup'
import {
  PDF_STANDARD_STAMP_IDS,
  PDF_STANDARD_STAMPS,
  type PdfStampSource,
  type PdfStandardStampId,
  SIGNATURE_SUBJECTS,
  SNAPSHOT_SUBJECT,
  stampVectorArt,
} from '../../model/stamp'
import {
  applyStyleField,
  markupFromDraft,
  PDF_DRAWING_TRAITS,
  PDF_SPACE_FIELD,
  type PdfHostedTool,
  type PdfMarkupDraft,
  type PdfToolContext,
  type PdfToolPreview,
  type PdfToolStatusRow,
  styleStatusFields,
} from '../common'
import {
  beginPicturePlacement,
  type PicturePlacementState,
  type PictureSizeMm,
  previewBox,
  reducePicturePlacement,
  turnPlacement,
} from './placement'

export const PDF_STAMP_CHORD = 'MS'
/** The bar field that picks a standard stamp. */
export const STAMP_STANDARD_FIELD = 'stamp.standardId'

export interface StampToolState extends PicturePlacementState {
  source: PdfStampSource
  style: PdfMarkupStyle
}

/** What a stamp run places: a standard stamp (the bar can change it) or a stored file's stamp. */
export type StampToolSource =
  | { kind: 'standard'; standardId: PdfStandardStampId }
  | {
      source: Exclude<PdfStampSource, { kind: 'standard' }>
      /** The size a click places, mm (a snapshot's paper size; a file's page or pixel size). */
      naturalSizeMm: PictureSizeMm
    }

const STANDARD_LABELS: Record<PdfStandardStampId, string> = {
  approved: 'Approved',
  reviewed: 'Reviewed',
  rejected: 'Rejected',
  draft: 'Draft',
  'for-construction': 'For Construction',
  'not-for-construction': 'Not for Construction',
}

/** The standard stamps as bar options. */
/** The bar's Stamp tiles (Tier 1): `stamp/<id>` drawings. */
export const STANDARD_STAMP_OPTIONS = PDF_STANDARD_STAMP_IDS.map((id) => ({
  value: id,
  label: STANDARD_LABELS[id],
  tooltip: `${STANDARD_LABELS[id]} stamp`,
  picture: `stamp/${id}`,
}))

const withStandard = (style: PdfMarkupStyle, id: PdfStandardStampId): PdfMarkupStyle => ({
  ...style,
  strokeColor: PDF_STANDARD_STAMPS[id].color,
})

/** The draft of a stamp of `state` in `box`. */
export function stampDraft(
  state: Pick<StampToolState, 'source' | 'style'>,
  pageId: string,
  box: PdfMarkupBox,
): PdfMarkupDraft {
  return {
    kind: 'stamp',
    pageId,
    style: structuredClone(state.style),
    geometry: { box: { ...box, center: { ...box.center } }, source: structuredClone(state.source) },
    ...(state.source.kind === 'snapshot' ? { subject: SNAPSHOT_SUBJECT } : {}),
    ...(state.source.kind === 'signature'
      ? { subject: SIGNATURE_SUBJECTS[state.source.mark] }
      : {}),
  }
}

export function beginStampTool(context: PdfToolContext, run: StampToolSource): StampToolState {
  const style = context.styles.read('stamp')
  if ('standardId' in run)
    return {
      ...beginPicturePlacement(standardStampSizeMm(run.standardId)),
      source: { kind: 'standard', standardId: run.standardId },
      style: withStandard(style, run.standardId),
    }
  return {
    ...beginPicturePlacement(run.naturalSizeMm),
    source: structuredClone(run.source),
    style,
  }
}

function reduceStamp(
  state: StampToolState,
  event: Parameters<PdfHostedTool<StampToolState>['reduce']>[1],
  context: PdfToolContext,
) {
  if (event.type === 'typed') {
    const { field, value } = event.input
    if (field === PDF_SPACE_FIELD) return { state: turnPlacement(state) }
    if (field === STAMP_STANDARD_FIELD && state.source.kind === 'standard') {
      const id = PDF_STANDARD_STAMP_IDS.find((each) => each === value)
      if (!id) return { state }
      return {
        state: {
          ...state,
          source: { kind: 'standard' as const, standardId: id },
          natural: standardStampSizeMm(id),
          style: withStandard(state.style, id),
        },
      }
    }
    const style = applyStyleField(state.style, field, value)
    return { state: style ? { ...state, style } : state }
  }
  const step = reducePicturePlacement(
    state,
    event,
    context,
    (pageId, box) => stampDraft(state, pageId, box),
    { repeat: true },
  )
  return { ...step, state: { ...state, ...step.state } }
}

function stampPreview(state: StampToolState): PdfToolPreview | null {
  const shown = previewBox(state)
  if (!shown) return null
  const draft = stampDraft(state, shown.pageId, shown.box)
  return {
    pageId: shown.pageId,
    drafts: [markupFromDraft(draft, { id: 'pdf-tool-draft', author: '', now: '' })],
    markers: [],
    guides: [],
    measurements: [],
  }
}

function stampStatusRow(state: StampToolState): PdfToolStatusRow {
  const standard = state.source.kind === 'standard' ? state.source.standardId : null
  const name =
    state.source.kind === 'custom'
      ? state.source.name
      : state.source.kind === 'snapshot'
        ? 'Snapshot'
        : state.source.kind === 'signature'
          ? SIGNATURE_SUBJECTS[state.source.mark]
          : 'Stamp'
  return {
    label: 'Stamp tool',
    className: 'pdf-tool-status pdf-stamp-tool-status',
    slot: 'after',
    title: name,
    keys: PDF_STAMP_CHORD,
    prompt: state.anchor
      ? 'Release to place the stamp.'
      : 'Click to place the stamp, or drag its size. Space turns it 90°.',
    error: state.error || null,
    row: {
      fields: [
        ...(standard
          ? [
              {
                kind: 'choice' as const,
                field: STAMP_STANDARD_FIELD,
                label: 'Stamp',
                as: 'gallery' as const,
                value: standard,
                options: STANDARD_STAMP_OPTIONS,
              },
            ]
          : []),
        // Color for what we draw in the stroke color: a standard stamp, a signature's vector art.
        ...styleStatusFields(state.style, {
          lines: false,
          stroke: !!standard || !!stampVectorArt(state.source),
        }),
      ],
    },
    cancel: { label: 'Cancel stamp', command: { run: 'host-cancel' } },
  }
}

/** A Stamp tool run placing `run` (default: the Approved standard stamp). */
export function pdfStampTool(
  run: StampToolSource = { kind: 'standard', standardId: 'approved' },
): PdfHostedTool<StampToolState> {
  return withTraits(
    {
      id: 'pdf-stamp',
      kind: 'stamp',
      label: 'Stamp',
      begin: (context) => beginStampTool(context, run),
      reduce: reduceStamp,
      preview: stampPreview,
      busy: (state) => !!state.anchor,
      space: () => true,
      statusRow: stampStatusRow,
    } satisfies Omit<PdfHostedTool<StampToolState>, 'traits'>,
    PDF_DRAWING_TRAITS,
  )
}

/** The Stamp tool with the standard stamps (the menu's Stamp). */
export const PDF_STAMP_TOOL = pdfStampTool()
