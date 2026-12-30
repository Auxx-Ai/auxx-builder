/**
 * The **Tag edges** tool (`TE`): the fastest way to tag many areas. Its bar holds the tags to apply
 * (the Edge tags chip, a multi-value picker per set that applies to edges), sticky per document for
 * the session. Hovering an edge of any area, perimeter or Linear on a shown layer highlights it; a
 * click adds the bar's tags to that edge, a window (a drag) adds them to every edge it touches on
 * any markup of the page; with Alt held both take them off instead. Each click or window is one
 * undo step (`tagEdgesMutation`: the tags are values of tags fields on the edge, written by
 * `setFieldValuesMutation`). A locked markup is refused with the usual message (a window passes
 * over locked markups and says so when it touched only those). Escape drops a running window, else
 * leaves the tool.
 *
 * The app shows edge tag stripes while the tool runs (`edgeTagsShown`).
 */
import type { HistoryMutation } from '../../../shell/history/document-history'
import { withTraits } from '../../../shell/tools/hosted-tool-traits'
import type { Point2 } from '../../../geometry/vec2'
import type { PdfBox } from '../../../integrations/pdf'
import { setFieldValuesMutation } from '../../commands/fields'
import { LOCKED_MARKUP_MESSAGE } from '../../commands/markups'
import { MARKUP_GEOMETRY } from '../../markups/geometry/policy'
import { edgeDistance, edgePoints, edgesInBox } from '../../markups/geometry/edge-hits'
import type { PdfDocument } from '../../model/document'
import {
  edgeChainsOf,
  edgeFieldsAt,
  edgeHasFieldTag,
  edgeTagNamesOf,
  hasTaggableEdges,
  type PdfEdgeRef,
  type PdfEdgeTagMarkup,
  type PdfEdgeTags,
} from '../../model/edge-tags'
import type { PdfFieldValues } from '../../model/field'
import { categoryKey } from '../../model/zone'
import { stackToPageMm } from '../../view/page-layout'
import {
  markupFromDraft,
  PDF_DRAWING_TRAITS,
  type PdfHostedTool,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolPointer,
  type PdfToolPreview,
  type PdfToolStatusRow,
  type PdfToolStep,
  pageUnderPoint,
} from '../common'
import {
  edgeTagFieldsOf,
  edgeTagsStatusField,
  liveEdgeTags,
  withEdgeTagChip,
} from './edge-tag-field'

export const PDF_TAG_EDGES_TOOL_ID = 'pdf-tag-edges'
/** `ET` is Edit text's (since PDF-2); Tag edges takes `TE`. */
export const PDF_TAG_EDGES_CHORD = 'TE'
export const TAG_EDGES_FIELD = 'tag-edges.tags'

export const TAG_EDGES_NO_TAGS_MESSAGE = 'Choose the edge tags to apply in the bar first.'
export const TAG_EDGES_NO_SETS_MESSAGE =
  'No field tags edges. In Fields, give a choice field several values as tags, applying to edges.'
export const TAG_EDGES_NOTE =
  'A click adds these tags to an edge, a window to every edge it touches; Alt takes them off.'

/** How the hovered edge is drawn (screen px) and in which colors (adding, Alt removing). */
export const TAG_EDGES_LOOK = Object.freeze({
  hoverPx: 5,
  addColor: '#2563eb',
  removeColor: '#dc2626',
  opacity: 0.6,
})

/** The edge under the pointer. */
export interface PdfTagEdgesHover {
  pageId: string
  markupId: string
  edge: PdfEdgeRef
  /** Page mm per CSS pixel when it was found (the highlight's width). */
  mmPerPixel: number
}

export interface PdfTagEdgesState {
  /** The bar's tags; absent: none chosen. */
  tags?: PdfEdgeTags
  hover: PdfTagEdgesHover | null
  /** A window being dragged, page mm of its page. */
  window: { pageId: string; start: Point2; end: Point2 } | null
  /** Alt was held at the last pointer event: the click or window removes. */
  alt: boolean
  error: string
}

// ── Sticky tags ──────────────────────────────────────────────────────────────────────────────

const sticky = new Map<string, PdfEdgeTags>()

/** Forgets every document's Tag edges tags (tests). */
export const clearTagEdgesMemory = (): void => sticky.clear()

// ── Hits ─────────────────────────────────────────────────────────────────────────────────────

/** The taggable markups of a page on shown layers. */
function taggableOnPage(
  document: PdfDocument,
  pageId: string,
  hiddenLayerIds: ReadonlySet<string>,
): PdfEdgeTagMarkup[] {
  return document.records.markups.filter(
    (markup) =>
      markup.pageId === pageId &&
      hasTaggableEdges(markup.kind) &&
      !hiddenLayerIds.has(markup.layerId),
  ) as PdfEdgeTagMarkup[]
}

/** The edge nearest `point` within `toleranceMm` among the taggable markups of the page, or null. */
export function tagEdgeAt(
  document: PdfDocument,
  pageId: string,
  point: Point2,
  toleranceMm: number,
  hiddenLayerIds: ReadonlySet<string> = new Set(),
): { markupId: string; edge: PdfEdgeRef } | null {
  let best: { markupId: string; edge: PdfEdgeRef; distance: number } | null = null
  for (const markup of taggableOnPage(document, pageId, hiddenLayerIds)) {
    edgeChainsOf(markup).forEach(({ vertices, closed }, loop) => {
      const count = closed ? vertices.length : vertices.length - 1
      for (let index = 0; index < count; index++) {
        const distance = edgeDistance(
          point,
          vertices[index],
          vertices[(index + 1) % vertices.length],
        )
        if (distance <= toleranceMm && (!best || distance < best.distance))
          best = { markupId: markup.id, edge: { loop, index }, distance }
      }
    })
  }
  if (!best) return null
  const { markupId, edge } = best
  return { markupId, edge }
}

/** The edges a window touches, per markup of the page (locked markups apart). */
export function tagEdgesInBox(
  document: PdfDocument,
  pageId: string,
  box: PdfBox,
  hiddenLayerIds: ReadonlySet<string> = new Set(),
): { targets: { markupId: string; edges: PdfEdgeRef[] }[]; locked: number } {
  const targets: { markupId: string; edges: PdfEdgeRef[] }[] = []
  let locked = 0
  for (const markup of taggableOnPage(document, pageId, hiddenLayerIds)) {
    const edges = edgesInBox(markup, box)
    if (!edges.length) continue
    if (markup.locked) locked++
    else targets.push({ markupId: markup.id, edges })
  }
  return { targets, locked }
}

/**
 * An edge's names of each tags field after a click or window with `tags`: added, or with `remove`
 * taken off (`categoryKey`); a field left with none is null (Reset).
 */
export function taggedEdgeValues(
  fields: Readonly<PdfFieldValues> | undefined,
  tags: Readonly<PdfEdgeTags>,
  remove: boolean,
): Record<string, string[] | null> {
  const out: Record<string, string[] | null> = {}
  for (const [fieldId, names] of Object.entries(tags)) {
    const held = edgeTagNamesOf(fields, fieldId)
    const keys = new Set(names.map(categoryKey))
    const next = remove
      ? held.filter((name) => !keys.has(categoryKey(name)))
      : [...held, ...names.filter((name) => !edgeHasFieldTag(fields, fieldId, name))]
    out[fieldId] = next.length ? next : null
  }
  return out
}

/**
 * Adds `tags` to (or with `remove` takes them off) every edge of `targets` as one undo step: each
 * edge's tags fields are written by hand through `setFieldValuesMutation`, edges that come to the
 * same values written together. A name a field lacks becomes one of its choices (F16). Refuses what
 * that refuses (a locked markup, an edge gone).
 */
export function tagEdgesMutation(
  targets: readonly { markupId: string; edges: readonly PdfEdgeRef[] }[],
  tags: Readonly<PdfEdgeTags>,
  remove: boolean,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const writes = new Map<
      string,
      { markupId: string; edges: PdfEdgeRef[]; values: Record<string, string[] | null> }
    >()
    for (const { markupId, edges } of targets) {
      const markup = candidate.records.markups.find((entry) => entry.id === markupId)
      if (!markup || !hasTaggableEdges(markup.kind)) continue
      for (const edge of edges) {
        const values = taggedEdgeValues(
          edgeFieldsAt(markup as PdfEdgeTagMarkup, edge),
          tags,
          remove,
        )
        const key = JSON.stringify([markupId, values])
        const write = writes.get(key)
        if (write) write.edges.push(edge)
        else writes.set(key, { markupId, edges: [edge], values })
      }
    }
    for (const { markupId, edges, values } of writes.values())
      setFieldValuesMutation({ kind: 'edges', markupId, edges }, values)(candidate, base)
  }
}

const boxOf = (a: Point2, b: Point2): PdfBox => ({
  minX: Math.min(a.x, b.x),
  minY: Math.min(a.y, b.y),
  maxX: Math.max(a.x, b.x),
  maxY: Math.max(a.y, b.y),
})

// ── The tool ─────────────────────────────────────────────────────────────────────────────────

export function beginTagEdges(context: PdfToolContext): PdfTagEdgesState {
  const tags = liveEdgeTags(context.document, sticky.get(context.document.documentId))
  return { ...(tags ? { tags } : {}), hover: null, window: null, alt: false, error: '' }
}

/** The page point under a pointer, on any page, or null. */
function pageSample(
  pointer: PdfToolPointer,
  context: PdfToolContext,
): { pageId: string; point: Point2 } | null {
  const page = pageUnderPoint(context.stack, pointer.stack)
  return page ? { pageId: page.pageId, point: stackToPageMm(page.slot, pointer.stack) } : null
}

/** The point of `pointer` in page `pageId`'s mm (a window keeps the page it started on). */
function onPage(pointer: PdfToolPointer, context: PdfToolContext, pageId: string): Point2 | null {
  const slot = context.stack.byId.get(pageId)
  return slot ? stackToPageMm(slot, pointer.stack) : null
}

function hoverAt(pointer: PdfToolPointer, context: PdfToolContext): PdfTagEdgesHover | null {
  const sample = pageSample(pointer, context)
  if (!sample) return null
  const hit = tagEdgeAt(
    context.document,
    sample.pageId,
    sample.point,
    MARKUP_GEOMETRY.pickTolerancePx * pointer.mmPerPixel,
    context.hiddenLayerIds,
  )
  return hit ? { pageId: sample.pageId, ...hit, mmPerPixel: pointer.mmPerPixel } : null
}

/** Why the bar's tags cannot be applied now, or null. */
function tagsRefusal(state: PdfTagEdgesState, context: PdfToolContext): string | null {
  if (!edgeTagFieldsOf(context.document).length) return TAG_EDGES_NO_SETS_MESSAGE
  return liveEdgeTags(context.document, state.tags) ? null : TAG_EDGES_NO_TAGS_MESSAGE
}

const refused = (state: PdfTagEdgesState, error: string): PdfToolStep<PdfTagEdgesState> => ({
  state: { ...state, error },
  error,
})

export function reduceTagEdges(
  state: PdfTagEdgesState,
  event: PdfToolEvent,
  context: PdfToolContext,
): PdfToolStep<PdfTagEdgesState> {
  const kept = (next: PdfTagEdgesState): PdfToolStep<PdfTagEdgesState> => ({
    state: next,
    ...(next.error ? { error: next.error } : {}),
  })
  switch (event.type) {
    case 'move': {
      const hover = hoverAt(event.pointer, context)
      return kept({ ...state, hover, alt: !!event.pointer.alt })
    }
    case 'click': {
      const hit = hoverAt(event.pointer, context)
      const next = { ...state, hover: hit, alt: !!event.pointer.alt, error: '' }
      if (!hit) return { state: next }
      const refusal = tagsRefusal(state, context)
      if (refusal) return refused(next, refusal)
      const markup = context.document.records.markups.find((m) => m.id === hit.markupId)
      if (markup?.locked) return refused(next, LOCKED_MARKUP_MESSAGE)
      const tags = liveEdgeTags(context.document, state.tags)!
      return {
        state: next,
        mutation: tagEdgesMutation(
          [{ markupId: hit.markupId, edges: [hit.edge] }],
          tags,
          !!event.pointer.alt,
        ),
      }
    }
    case 'drag-start': {
      const sample = pageSample(event.pointer, context)
      if (!sample) return { state: { ...state, window: null } }
      return {
        state: {
          ...state,
          hover: null,
          alt: !!event.pointer.alt,
          window: { pageId: sample.pageId, start: sample.point, end: sample.point },
          error: '',
        },
      }
    }
    case 'drag': {
      if (!state.window) return { state }
      const end = onPage(event.pointer, context, state.window.pageId)
      if (!end) return { state }
      return { state: { ...state, alt: !!event.pointer.alt, window: { ...state.window, end } } }
    }
    case 'drag-end': {
      const window = state.window
      if (!window) return { state }
      const end = onPage(event.pointer, context, window.pageId) ?? window.end
      const alt = !!event.pointer.alt || state.alt
      const next = { ...state, window: null, alt }
      const refusal = tagsRefusal(state, context)
      const { targets, locked } = tagEdgesInBox(
        context.document,
        window.pageId,
        boxOf(window.start, end),
        context.hiddenLayerIds,
      )
      if (!targets.length) return locked ? refused(next, LOCKED_MARKUP_MESSAGE) : { state: next }
      if (refusal) return refused(next, refusal)
      const tags = liveEdgeTags(context.document, state.tags)!
      return {
        state: next,
        mutation: tagEdgesMutation(targets, tags, alt),
      }
    }
    case 'typed': {
      if (event.input.field !== TAG_EDGES_FIELD) return { state }
      const changed = withEdgeTagChip(context.document, state.tags, event.input.value)
      if (!changed) return { state }
      if (changed.tags) sticky.set(context.document.documentId, changed.tags)
      else sticky.delete(context.document.documentId)
      const { tags: _old, ...rest } = state
      return { state: { ...rest, ...(changed.tags ? { tags: changed.tags } : {}), error: '' } }
    }
    case 'escape':
      if (state.window) return { state: { ...state, window: null } }
      return { state: { ...state, hover: null, window: null }, done: true }
    case 'finish':
    case 'cancel':
      return { state: { ...state, hover: null, window: null }, done: true }
    default:
      return { state }
  }
}

/** The hovered edge highlighted (blue to add, red with Alt) and the window as dashed guides. */
export function tagEdgesPreview(
  state: PdfTagEdgesState,
  context: PdfToolContext,
): PdfToolPreview | null {
  if (state.window) {
    const { start, end } = state.window
    const corners = [start, { x: end.x, y: start.y }, end, { x: start.x, y: end.y }]
    return {
      pageId: state.window.pageId,
      drafts: [],
      markers: [],
      guides: corners.map((corner, i) => ({ start: corner, end: corners[(i + 1) % 4] })),
      measurements: [],
    }
  }
  const hover = state.hover
  if (!hover) return null
  const markup = context.document.records.markups.find((m) => m.id === hover.markupId)
  if (!markup || !hasTaggableEdges(markup.kind)) return null
  const points = edgePoints(markup as PdfEdgeTagMarkup, hover.edge)
  if (points.length < 2) return null
  const draft = markupFromDraft(
    {
      kind: 'polyline',
      pageId: hover.pageId,
      style: {
        strokeColor: state.alt ? TAG_EDGES_LOOK.removeColor : TAG_EDGES_LOOK.addColor,
        fillColor: null,
        opacity: TAG_EDGES_LOOK.opacity,
        fillOpacity: TAG_EDGES_LOOK.opacity,
        lineWidthMm: TAG_EDGES_LOOK.hoverPx * hover.mmPerPixel,
        linePattern: 'solid',
      },
      geometry: { points },
    },
    { id: 'pdf-tool-draft', author: '', now: '' },
  )
  return { pageId: hover.pageId, drafts: [draft], markers: [], guides: [], measurements: [] }
}

export function tagEdgesStatusRow(
  state: PdfTagEdgesState,
  context: PdfToolContext,
): PdfToolStatusRow {
  const sets = edgeTagFieldsOf(context.document).length
  const prompt = !sets
    ? TAG_EDGES_NO_SETS_MESSAGE
    : state.alt
      ? 'Click an edge or drag a window to take the tags off.'
      : 'Click an edge to add the tags, or drag a window over edges. Alt takes them off.'
  return {
    label: 'Active takeoff tool',
    className: 'pdf-markup-tool-status',
    slot: 'after',
    title: 'Tag edges',
    keys: PDF_TAG_EDGES_CHORD,
    prompt,
    error: state.error || null,
    row: {
      fields: edgeTagsStatusField(context.document, TAG_EDGES_FIELD, state.tags, TAG_EDGES_NOTE),
    },
    cancel: { label: 'Leave tag edges', command: { run: 'end' } },
  }
}

export function createTagEdgesTool(): PdfHostedTool<PdfTagEdgesState> {
  return withTraits(
    {
      id: PDF_TAG_EDGES_TOOL_ID,
      label: 'Tag edges',
      begin: beginTagEdges,
      reduce: reduceTagEdges,
      preview: tagEdgesPreview,
      busy: (state) => !!state.window,
      statusRow: (state, context) => tagEdgesStatusRow(state, context),
      typing: () => null,
      space: () => false,
      // It picks edges of markups; its refusals show only after a click.
      toolCursor: () => 'tag',
    } satisfies Omit<PdfHostedTool<PdfTagEdgesState>, 'traits'>,
    PDF_DRAWING_TRAITS,
  )
}

export const PDF_TAG_EDGES_TOOL: PdfHostedTool<PdfTagEdgesState> = createTagEdgesTool()
