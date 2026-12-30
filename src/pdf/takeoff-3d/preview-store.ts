/**
 * The markups as a drag or Edit sketch would leave them, for the Takeoff in 3D tile. One slot
 * outside app state, as one pointer drags at a time: the tile overlays it by id, and a markup of
 * another document never reaches the sheet shown (the scene reads the shown page's markups only).
 *
 * Published once the pointer rests for `DRAG_PREVIEW.restMs`, never on a move, and only while a
 * tile is open. Cleared at once on commit or cancel.
 */
import { useEffect } from 'react'
import { DRAG_PREVIEW } from '../../config/editor-policy'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'

let shown: readonly PdfMarkup[] | null = null
let shownText = ''
let timer: ReturnType<typeof setTimeout> | null = null
const listeners = new Set<() => void>()

const stopTimer = () => {
  if (timer) clearTimeout(timer)
  timer = null
}

/**
 * Pushes the rest on: `read` runs when no push follows for `restMs` and gives the markups, or null
 * to leave what is shown (a sketch that is not valid at the moment). Does nothing without a tile.
 */
export function restTakeoff3dPreview(read: () => readonly PdfMarkup[] | null): void {
  stopTimer()
  if (!listeners.size) return
  timer = setTimeout(() => {
    timer = null
    const markups = read()
    if (!markups) return
    // A rest with nothing changed (a hover in a sketch session) rebuilds nothing.
    const text = JSON.stringify(markups)
    if (text === shownText) return
    shown = markups
    shownText = text
    for (const listener of [...listeners]) listener()
  }, DRAG_PREVIEW.restMs)
}

/** The drag or the session ended: back to the document, at once. */
export function clearTakeoff3dPreview(): void {
  stopTimer()
  if (!shown) return
  shown = null
  shownText = ''
  for (const listener of [...listeners]) listener()
}

export const readTakeoff3dPreview = (): readonly PdfMarkup[] | null => shown

export function subscribeTakeoff3dPreview(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size) return
    stopTimer()
    shown = null
    shownText = ''
  }
}

/** `document` with `preview` over its markups by id; a new id is added. The same object without one. */
export function withPreviewedMarkups<D extends Pick<PdfDocument, 'records'>>(
  document: D,
  preview: readonly PdfMarkup[] | null,
): D {
  if (!preview?.length) return document
  const added = new Map(preview.map((markup) => [markup.id, markup]))
  const markups = document.records.markups.map((markup) => {
    const edited = added.get(markup.id)
    if (edited) added.delete(markup.id)
    return edited ?? markup
  })
  markups.push(...added.values())
  return { ...document, records: { ...document.records, markups } }
}

/**
 * A drag's preview for the tile. `copies`: the preview's markups are copies under their originals'
 * ids (a Copy drag), so the originals stay where they are.
 */
export function useRestingTakeoff3dPreview(
  markups: readonly PdfMarkup[] | null | undefined,
  copies = false,
): void {
  useEffect(() => {
    if (!markups?.length) {
      clearTakeoff3dPreview()
      return
    }
    restTakeoff3dPreview(() =>
      copies ? markups.map((markup) => ({ ...markup, id: `${markup.id}:copy` })) : markups,
    )
  }, [markups, copies])
  useEffect(() => clearTakeoff3dPreview, [])
}
