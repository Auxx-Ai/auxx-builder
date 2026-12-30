/**
 * Whether a page view moves (PDF rendering performance plan): its camera changed within the last
 * `PDF_PAGE_VIEW.tileLevelSettleMs` (a pan, wheel scroll or zoom; every change restarts the wait).
 * True already in the render that first sees a change, so the tile level of that render is the
 * moving one. While it moves, tiles are asked at device pixel ratio 1 (`nextTileLevel`).
 */
import { useEffect, useRef, useState } from 'react'
import { PDF_PAGE_VIEW } from '../../config/pdf-policy'
import type { PdfCamera } from '../workspace/contracts'

export function useViewMoving(camera: PdfCamera): boolean {
  const [moving, setMoving] = useState(false)
  const seen = useRef(camera)
  const { zoom, pan } = camera
  const changed =
    seen.current.zoom !== zoom || seen.current.pan.x !== pan.x || seen.current.pan.y !== pan.y
  if (changed) {
    seen.current = camera
    if (!moving) setMoving(true)
  }
  useEffect(() => {
    if (!moving) return
    const timer = setTimeout(() => setMoving(false), PDF_PAGE_VIEW.tileLevelSettleMs)
    return () => clearTimeout(timer)
  }, [moving, zoom, pan.x, pan.y])
  return moving || changed
}
