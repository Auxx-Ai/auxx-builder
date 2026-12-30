/**
 * Where a pages tab was reading, in terms of the sheet: the page and how far the camera sits from
 * that page's top. A pan alone counts from the top of the whole stack, and a project's unread
 * sheets lie at a stand-in size after a reload, so the same pan falls on a later sheet. The anchor
 * is saved beside the workspace and put back once the page is laid out. X needs no anchor: rows
 * are centred on X = 0, and a resize keeps the pan's X the same way (`resizedPagesCamera`).
 */
import type { PdfCamera } from './contracts'

export interface PdfPageAnchor {
  pageId: string
  /** The camera's pan Y minus the page's top, stack mm. */
  y: number
}

export type PdfPageAnchors = Readonly<Record<string, PdfPageAnchor>>

export const pageAnchorOf = (pageId: string, top: number, camera: PdfCamera): PdfPageAnchor => ({
  pageId,
  y: camera.pan.y - top,
})

/** `camera` with `anchor`'s page, whose top is at `top`, back where it was in the pane. */
export const anchoredCamera = (
  anchor: PdfPageAnchor,
  top: number,
  camera: PdfCamera,
): PdfCamera => ({
  zoom: camera.zoom,
  pan: { x: camera.pan.x, y: top + anchor.y },
})

/** What to do with an anchor still waiting to be put back, given the pages laid out now. */
export function pendingAnchorStep(pageCount: number, hasPage: boolean): 'apply' | 'wait' | 'drop' {
  if (hasPage) return 'apply'
  // No pages yet, or a project's one "No sheets" stand-in: its sheets are still on their way.
  return pageCount > 1 ? 'drop' : 'wait'
}

export function createPdfPageAnchors() {
  const current = new Map<string, PdfPageAnchor>()
  const restored = new Map<string, PdfPageAnchor>()
  return {
    /** The saved anchors of a restored workspace, each put back once by its view. */
    seed(anchors: PdfPageAnchors) {
      for (const [id, anchor] of Object.entries(anchors)) {
        current.set(id, anchor)
        restored.set(id, anchor)
      }
    },
    restored: (id: string) => restored.get(id) ?? null,
    settle: (id: string) => void restored.delete(id),
    set: (id: string, anchor: PdfPageAnchor) => void current.set(id, anchor),
    /** The latest anchor of each of `ids`, for saving. */
    of(ids: readonly string[]): PdfPageAnchors {
      const out: Record<string, PdfPageAnchor> = {}
      for (const id of ids) {
        const anchor = current.get(id)
        if (anchor) out[id] = anchor
      }
      return out
    },
  }
}

/** The app's anchors, by presentation id as the live cameras are. */
export const pdfPageAnchors = createPdfPageAnchors()
