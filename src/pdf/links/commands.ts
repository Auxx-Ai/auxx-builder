/**
 * Link commands (PDF-5 plan; P5-d), each one undo step:
 *
 * - `addLinkMutation`: a drawn link on the **Links** layer, seeded in the same step when the
 *   document has none yet (`ensureLinksLayer`).
 * - `setLinkActionMutation`: Edit link and Locate file… rewrite a link's action. A link Batch Link
 *   made becomes a hand-made one (its `generated` tag is dropped), so a later run leaves it alone.
 * - `setLinksShapeMutation`: the selection bar's Shape turns hotspots into another shape
 *   (`linkHotspotAs`), the action kept.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import { ensureLinksLayer } from '../commands/layers'
import {
  addMarkupsMutation,
  type MarkupCommandOptions,
  markupById,
  refuse,
  setMarkupGeometriesMutation,
} from '../commands/markups'
import type { PdfDocument } from '../model/document'
import { boxCorners, boxFromCorners } from '../markups/geometry/box'
import {
  PDF_LINK_DEFAULT_LOOK,
  type PdfLinkAction,
  type PdfLinkHotspot,
  type PdfLinkShape,
  type PdfLinkStyle,
} from '../model/link'
import {
  DEFAULT_MARKUP_STATUS_ID,
  defaultMarkupStyle,
  defaultMarkupSubject,
  type PdfMarkup,
  type PdfMarkupOfKind,
} from '../model/markup'

export type PdfLinkMarkup = PdfMarkupOfKind<'link'>

export const NOT_A_LINK_MESSAGE = 'The markup is not a link.'

/**
 * A new link markup: the hotspot and action given, subject "Link", the default status, and the
 * style and look given (`look`), else the kind's (a light blue highlight, Q2). Its layer is set by
 * `addLinkMutation`.
 */
export function newLinkMarkup(
  pageId: string,
  hotspot: PdfLinkHotspot,
  action: PdfLinkAction,
  identity: { id: string; author: string; now: string },
  look?: PdfLinkStyle,
): PdfLinkMarkup {
  return {
    id: identity.id,
    pageId,
    kind: 'link',
    geometry: {
      ...structuredClone(hotspot),
      action: structuredClone(action),
      appearance: look?.appearance ?? PDF_LINK_DEFAULT_LOOK.appearance,
      hover: look?.hover ?? PDF_LINK_DEFAULT_LOOK.hover,
    },
    subject: defaultMarkupSubject('link'),
    author: identity.author,
    statusId: DEFAULT_MARKUP_STATUS_ID,
    layerId: '',
    comments: [],
    createdAt: identity.now,
    modifiedAt: identity.now,
    locked: false,
    style: look ? structuredClone(look.style) : defaultMarkupStyle('link'),
  } as PdfLinkMarkup
}

/** Adds `link` on the Links layer (seeded on first use) in one step. */
export function addLinkMutation(
  link: PdfLinkMarkup,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const layerId = ensureLinksLayer(candidate)
    addMarkupsMutation([{ ...link, layerId } as PdfMarkup], options)(candidate, base)
  }
}

/** Sets the action of the link `id`; refuses another kind and a locked link. */
export function setLinkActionMutation(
  id: string,
  action: PdfLinkAction,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const markup = markupById(candidate, id)
    if (markup.kind !== 'link') refuse(NOT_A_LINK_MESSAGE)
    const geometry = { ...structuredClone(markup.geometry), action: structuredClone(action) }
    setMarkupGeometriesMutation([{ id, geometry }], options)(candidate, base)
    const written = markupById(candidate, id)
    delete written.generated
    // A hand edit clears Auto-setup's mark too (AS10).
    delete written.autoSetup
  }
}

/**
 * `hotspot` drawn as `shape`: a rectangle and an ellipse share their (turned) box; a box becomes
 * the polygon of its corners; a polygon becomes the box around its points, square to the page.
 */
export function linkHotspotAs(hotspot: PdfLinkHotspot, shape: PdfLinkShape): PdfLinkHotspot {
  if (hotspot.shape === shape) return structuredClone(hotspot)
  if (shape === 'polygon')
    return hotspot.shape === 'polygon'
      ? structuredClone(hotspot)
      : { shape, points: boxCorners(hotspot.box).map((p) => ({ x: p.x, y: p.y })) }
  if (hotspot.shape !== 'polygon') return { shape, box: structuredClone(hotspot.box) }
  const xs = hotspot.points.map((p) => p.x)
  const ys = hotspot.points.map((p) => p.y)
  return {
    shape,
    box: boxFromCorners(
      { x: Math.min(...xs), y: Math.min(...ys) },
      { x: Math.max(...xs), y: Math.max(...ys) },
    ),
  }
}

/** Sets the hotspot shape of the links `ids` (other kinds left out); refuses a locked link. */
export function setLinksShapeMutation(
  ids: readonly string[],
  shape: PdfLinkShape,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const edits = ids.flatMap((id) => {
      const markup = markupById(candidate, id)
      if (markup.kind !== 'link' || markup.geometry.shape === shape) return []
      const { action, appearance, hover } = markup.geometry
      return [
        { id, geometry: { ...linkHotspotAs(markup.geometry, shape), action, appearance, hover } },
      ]
    })
    if (edits.length) setMarkupGeometriesMutation(edits, options)(candidate, base)
  }
}

/** The link `id` of `document`, or null. */
export function linkMarkup(document: PdfDocument, id: string): PdfLinkMarkup | null {
  const markup = document.records.markups.find((item) => item.id === id)
  return markup?.kind === 'link' ? markup : null
}
