/**
 * The document's markup layers (PDF-2 brief, decision 11): add, rename, visibility and delete, each
 * one atomic `PdfHistory` command. Unlike the PDF's own layers (switched per tab), a markup layer's
 * visibility is saved on the document and undoable. Names are trimmed, not blank and unique
 * regardless of case.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfDocument } from '../model/document'
import { COMPARE_LAYER_ID, LINKS_LAYER_ID } from '../model/link'
import { DEFAULT_MARKUP_LAYER_ID } from '../model/markup'
import { ZONES_LAYER_ID, ZONES_LAYER_NAME } from '../model/zone'
import { type PdfCommandResult, type PdfHistory, runPdfCommand } from './history'
import { findOrRefuse, type MarkupCommandOptions, markupCommandId, refuse } from './markups'
import { uniqueListName } from './unique-name'

export function addLayerMutation(
  name: string,
  options?: MarkupCommandOptions & { onAdded?: (id: string) => void },
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const unique = uniqueListName(candidate.layers, name, 'markup layer')
    const id = markupCommandId(options)
    candidate.layers.push({ id, name: unique, visible: true })
    options?.onAdded?.(id)
  }
}

/** Adds a visible layer at the end of the list; returns its id when committed. */
export function addPdfMarkupLayer(
  history: PdfHistory,
  name: string,
  options?: MarkupCommandOptions,
): { result: PdfCommandResult; layerId: string | null } {
  let layerId: string | null = null
  const result = runPdfCommand(
    history,
    addLayerMutation(name, { ...options, onAdded: (id) => (layerId = id) }),
  )
  return { result, layerId: result.status === 'committed' ? layerId : null }
}

export function renameLayerMutation(id: string, name: string): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const layer = findOrRefuse(candidate.layers, id, 'The markup layer no longer exists.')
    layer.name = uniqueListName(candidate.layers, name, 'markup layer', id)
  }
}

export function renamePdfMarkupLayer(
  history: PdfHistory,
  id: string,
  name: string,
): PdfCommandResult {
  return runPdfCommand(history, renameLayerMutation(id, name))
}

/** Shows or hides one or more layers in one step (a hidden layer's markups are not drawn). */
export function setLayersVisibleMutation(
  ids: readonly string[],
  visible: boolean,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    if (!ids.length) refuse('No markup layer is selected.')
    for (const id of ids) {
      const layer = findOrRefuse(candidate.layers, id, 'The markup layer no longer exists.')
      layer.visible = visible
    }
  }
}

export function setPdfMarkupLayersVisible(
  history: PdfHistory,
  ids: readonly string[],
  visible: boolean,
): PdfCommandResult {
  return runPdfCommand(history, setLayersVisibleMutation(ids, visible))
}

/** Why the layer cannot be deleted, or null when it can. */
export const markupLayerDeleteRefusal = (id: string): string | null =>
  id === DEFAULT_MARKUP_LAYER_ID ? 'The default markup layer cannot be deleted.' : null

/** Deletes one or more layers in one step; their markups move to the default layer. */
export function deleteLayersMutation(ids: readonly string[]): HistoryMutation<PdfDocument> {
  return (candidate) => {
    if (!ids.length) refuse('No markup layer is selected.')
    const gone = new Set(ids)
    for (const id of gone) {
      if (!candidate.layers.some((item) => item.id === id))
        refuse('The markup layer no longer exists.')
      const refusal = markupLayerDeleteRefusal(id)
      if (refusal) refuse(refusal)
    }
    const moved = candidate.records.markups.filter((markup) => gone.has(markup.layerId))
    if (moved.length > 0 && !candidate.layers.some((item) => item.id === DEFAULT_MARKUP_LAYER_ID))
      refuse('A markup layer in use cannot be deleted without the default layer.')
    candidate.layers = candidate.layers.filter((item) => !gone.has(item.id))
    for (const markup of moved) markup.layerId = DEFAULT_MARKUP_LAYER_ID
  }
}

export function deletePdfMarkupLayers(
  history: PdfHistory,
  ids: readonly string[],
): PdfCommandResult {
  return runPdfCommand(history, deleteLayersMutation(ids))
}

/** The layers seeded on first use, by fixed id: Links (L1), Compare (L7), Zones (A8). */
export const SEEDED_MARKUP_LAYERS = Object.freeze({
  links: Object.freeze({ id: LINKS_LAYER_ID, name: 'Links' }),
  compare: Object.freeze({ id: COMPARE_LAYER_ID, name: 'Compare' }),
  zones: Object.freeze({ id: ZONES_LAYER_ID, name: ZONES_LAYER_NAME }),
})
export type SeededMarkupLayer = keyof typeof SEEDED_MARKUP_LAYERS

/**
 * The id of the seeded layer `which`, added to `candidate` (visible, at the end) when it is not
 * there yet; for use inside a mutation, so the seeding is part of the command that first needs the
 * layer. A user layer that already has the name keeps it; the seeded one is then "Links 2" (the
 * first free number).
 */
export function ensureSeededMarkupLayer(
  candidate: Pick<PdfDocument, 'layers'>,
  which: SeededMarkupLayer,
): string {
  const { id, name } = SEEDED_MARKUP_LAYERS[which]
  if (candidate.layers.some((layer) => layer.id === id)) return id
  const taken = new Set(candidate.layers.map((layer) => layer.name.trim().toLowerCase()))
  let unique: string = name
  for (let n = 2; taken.has(unique.toLowerCase()); n++) unique = `${name} ${n}`
  candidate.layers.push({ id, name: unique, visible: true })
  return id
}

export const ensureLinksLayer = (candidate: Pick<PdfDocument, 'layers'>): string =>
  ensureSeededMarkupLayer(candidate, 'links')
export const ensureCompareLayer = (candidate: Pick<PdfDocument, 'layers'>): string =>
  ensureSeededMarkupLayer(candidate, 'compare')
/** The Zones layer, seeded by the first zone. */
export const ensureZonesLayer = (candidate: Pick<PdfDocument, 'layers'>): string =>
  ensureSeededMarkupLayer(candidate, 'zones')

/** The ids of the visible markup layers (drawing, picking, snapping, Export's default filter). */
export const visibleMarkupLayerIds = (document: PdfDocument): Set<string> =>
  new Set(document.layers.filter((layer) => layer.visible).map((layer) => layer.id))

/**
 * View › Show zones: shows or hides the Zones layer, seeding it when the document has none yet. One
 * undoable step, as every layer's visibility.
 */
export function setZonesLayerVisibleMutation(visible: boolean): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const id = ensureZonesLayer(candidate)
    const layer = candidate.layers.find((item) => item.id === id)
    if (layer) layer.visible = visible
  }
}
