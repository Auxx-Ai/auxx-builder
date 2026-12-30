/** The drafts and marks the Fill area preview is drawn from. */
import type { Point2 } from '../../../geometry/vec2'
import type { FaceSegment } from '../../drawing/face-map'
import type { PdfMarkup, PdfMarkupStyle } from '../../model/markup'
import { markupFromDraft, type PdfMarkupDraft } from '../common'

export const previewMarkup = (draft: PdfMarkupDraft, n: number): PdfMarkup =>
  markupFromDraft(draft, { id: `fill-area-preview-${n}`, author: '', now: '' })

export const lineStyle = (
  color: string,
  widthMm: number,
  pattern: PdfMarkupStyle['linePattern'],
): PdfMarkupStyle => ({
  strokeColor: color,
  fillColor: null,
  opacity: 1,
  fillOpacity: 1,
  lineWidthMm: widthMm,
  linePattern: pattern,
})

export const ringDraft = (
  pageId: string,
  ring: readonly Point2[],
  style: PdfMarkupStyle,
): PdfMarkupDraft => ({
  kind: 'polygon',
  pageId,
  geometry: { points: ring.map((p) => ({ x: p.x, y: p.y })) },
  style,
})

export const segmentDraft = (
  pageId: string,
  s: FaceSegment,
  style: PdfMarkupStyle,
): PdfMarkupDraft => ({
  kind: 'line',
  pageId,
  geometry: { start: s.a, end: s.b, lineEnds: ['none', 'none'] },
  style,
})

export const boxesMeet = (
  a: { minX: number; minY: number; maxX: number; maxY: number },
  s: FaceSegment,
): boolean =>
  Math.max(s.a.x, s.b.x) >= a.minX &&
  Math.min(s.a.x, s.b.x) <= a.maxX &&
  Math.max(s.a.y, s.b.y) >= a.minY &&
  Math.min(s.a.y, s.b.y) <= a.maxY
