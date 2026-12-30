/**
 * Split in Knife mode on markups: the cut is drawn with the sketch engine's chain tool
 * (`chainToolReducer`, K2) on points the host has already snapped (the modify tools' point snap,
 * measured from the last point), so the chain tool takes them as they are (snapping off). Each
 * sample cuts the page's areas, perimeters, zones and polygons with the cut and the live point
 * (`knifeCut`) for the preview and the bar's count.
 *
 * - **Targets:** with markups of a cut kind selected before the tool, only those are cut; else
 *   every one the cut separates.
 * - **Enter or a double-click** applies the cut drawn so far (two points at least) as one undo
 *   step; the tool stays for the next cut. Enter with no cut ends the tool.
 * - **Escape** drops the last point, then (the last one) the cut, then ends the tool.
 *
 * Pure; page mm.
 */
import {
  type ChainToolEvent,
  type ChainToolState,
  chainToolReducer,
  initialChainTool,
} from '../../editor/sketch/chain-tool'
import { EMPTY_SNAP_TARGETS } from '../../editor/snap/targets'
import { DEFAULT_SNAP_SETTINGS, type SnapSettings } from '../../editor/snap/settings'
import type { Point2 } from '../../geometry/vec2'
import {
  isPdfAreaCutKind,
  knifeCut,
  knifeEdit,
  knifeRefusal,
  PDF_KNIFE_TEXTS,
  type PdfKnifeResult,
} from './area-cut'
import type { MarkupModifyCommit, MarkupModifyContext } from './modify-target'

export interface PdfKnifeSession {
  tool: 'knife'
  /** The cut's placed points (the chain tool's state). */
  chain: ChainToolState
  /** The page of the first point (null before it). */
  pageId: string | null
  /** The page under the cursor before the first point. */
  hoverPage: string | null
  /** The markups of a cut kind selected before the tool (empty: every one). */
  targetIds: readonly string[]
  /** The cut with the live point and what it would do, as of the last sample. */
  preview: { pageId: string; cut: Point2[]; result: PdfKnifeResult } | null
}

export interface PdfKnifeStep {
  session: PdfKnifeSession
  commit?: MarkupModifyCommit
  done?: boolean
  error?: string
}

/** The host's points are snapped already: the chain tool places them as they are. */
const PLACED: SnapSettings = Object.freeze({ ...DEFAULT_SNAP_SETTINGS, master: false })
let ids = 0
const ENV = { newId: () => `knife-${++ids}` }

const sketchPointer = (point: Point2) => ({
  input: { x: point.x, y: point.y },
  mmPerPixel: 1,
  targets: EMPTY_SNAP_TARGETS,
  snap: PLACED,
})

export function knifeBegin(context: MarkupModifyContext): PdfKnifeSession {
  const wanted = new Set(context.ids)
  return {
    tool: 'knife',
    chain: initialChainTool(),
    pageId: null,
    hoverPage: null,
    targetIds: context.document.records.markups
      .filter((markup) => wanted.has(markup.id) && isPdfAreaCutKind(markup.kind))
      .map((markup) => markup.id),
    preview: null,
  }
}

const SAME_MM = 1e-6
const cutPoints = (session: PdfKnifeSession, withLive: boolean): Point2[] => {
  const points = session.chain.vertices.map((vertex) => ({ x: vertex.x, y: vertex.y }))
  const live = session.chain.live
  const last = points.at(-1)
  if (withLive && live && last && Math.hypot(live.x - last.x, live.y - last.y) > SAME_MM)
    points.push({ x: live.x, y: live.y })
  return points
}

/** The session with its preview for its cut (and live point) on its page. */
function previewed(session: PdfKnifeSession, context: MarkupModifyContext): PdfKnifeSession {
  const pageId = session.pageId
  const cut = cutPoints(session, true)
  if (!pageId || cut.length < 2) return { ...session, preview: null }
  const result = knifeCut({
    document: context.document,
    pageId,
    cut,
    targetIds: session.targetIds,
    ...(context.hiddenLayerIds ? { hiddenLayerIds: context.hiddenLayerIds } : {}),
  })
  return { ...session, preview: { pageId, cut, result } }
}

const chainStep = (session: PdfKnifeSession, event: ChainToolEvent) =>
  chainToolReducer(session.chain, event, ENV)

/** A pointer sample, snapped by the host, on page `pageId` (the page under the cursor). */
export function knifePointer(
  session: PdfKnifeSession,
  pointer: { phase: 'move' | 'click'; point: Point2; pageId?: string },
  context: MarkupModifyContext,
): PdfKnifeStep {
  const page = session.pageId ?? pointer.pageId ?? null
  if (!page) return { session }
  const base = session.pageId ? session : { ...session, hoverPage: page }
  if (pointer.phase === 'move') {
    const step = chainStep(base, { type: 'move', pointer: sketchPointer(pointer.point) })
    const next = previewed({ ...base, chain: step.state }, context)
    return { session: next, ...refusalOf(next) }
  }
  // A repeated click on the last point is ignored (a double-click's second click).
  const step = chainStep(base, { type: 'click', pointer: sketchPointer(pointer.point), detail: 2 })
  // A click on the first point closes the chain tool's line: the cut takes it as its next point.
  const chain: ChainToolState = step.output
    ? {
        ...base.chain,
        vertices: [
          ...step.output.vertices,
          { id: ENV.newId(), x: pointer.point.x, y: pointer.point.y },
        ],
        live: { x: pointer.point.x, y: pointer.point.y },
        error: '',
      }
    : step.state
  const next = previewed({ ...base, chain, pageId: page }, context)
  return { session: next, ...refusalOf(next) }
}

const refusalOf = (session: PdfKnifeSession): { error?: string } => {
  const message = session.preview ? knifeRefusal(session.preview.result) : ''
  return message ? { error: message } : {}
}

/** Enter (or a double-click) applies the cut; Escape steps back. */
export function knifeKey(
  session: PdfKnifeSession,
  key: 'enter' | 'escape',
  context: MarkupModifyContext,
): PdfKnifeStep {
  if (key === 'escape') {
    if (!session.chain.vertices.length) return { session, done: true }
    const chain = chainStep(session, { type: 'step-back' }).state
    const next = { ...session, chain, ...(chain.vertices.length ? {} : { pageId: null }) }
    return { session: previewed(next, context) }
  }
  const cut = cutPoints(session, false)
  if (!cut.length) return { session, done: true }
  if (cut.length < 2 || !session.pageId) return { session, error: PDF_KNIFE_TEXTS.needsTwo }
  const result = knifeCut({
    document: context.document,
    pageId: session.pageId,
    cut,
    targetIds: session.targetIds,
    ...(context.hiddenLayerIds ? { hiddenLayerIds: context.hiddenLayerIds } : {}),
  })
  const edit = knifeEdit(context.document, result, context.commandOptions)
  if (!edit) return { session, error: knifeRefusal(result) || PDF_KNIFE_TEXTS.nothing }
  const refusal = knifeRefusal(result)
  return {
    // The tool stays for the next cut; a restricted one goes on with the pieces.
    session: {
      ...session,
      chain: initialChainTool(),
      pageId: null,
      targetIds: session.targetIds.length ? edit.selectIds : [],
      preview: null,
    },
    commit: { mutation: edit.mutation, selectIds: edit.selectIds },
    ...(refusal ? { error: refusal } : {}),
  }
}

/** The bar's prompt: what to do next, with the count of the pieces the cut makes. */
export function knifePrompt(session: PdfKnifeSession): string {
  if (!session.chain.vertices.length) return PDF_KNIFE_TEXTS.prompt
  const result = session.preview?.result
  const cut = result?.items.filter((item) => item.ok).length ?? 0
  if (!result || !cut) return PDF_KNIFE_TEXTS.drawing
  const markups = cut === 1 ? '1 markup' : `${cut} markups`
  return `Cuts ${markups} into ${result.pieceCount} pieces. Press Enter or double-click to cut; Escape drops a point.`
}

/** The page the cut is on (its first point's), else the one under the cursor. */
export const knifePage = (session: PdfKnifeSession): string | null =>
  session.pageId ?? session.hoverPage

/** The last placed point (the next point's snap is measured from it), or null. */
export function knifeFrom(session: PdfKnifeSession): Point2 | null {
  const last = session.chain.vertices.at(-1)
  return last ? { x: last.x, y: last.y } : null
}
