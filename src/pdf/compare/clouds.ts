/**
 * Compare's regions as cloud markups: one cloud per region around its bounds plus
 * `PDF_COMPARE.cloudMarginMm`, colored by what changed (added, removed, changed), with subject
 * "Compare", status None, on the Compare layer and tagged with the run, the side and the change, so
 * the Markups List groups them and Remove compare results finds them. Pure: the commands
 * (`../commands/compare.ts`) add and remove them.
 */
import { PDF_COMPARE } from '../../config/pdf-compare-policy'
import { newPdfId } from '../model/document'
import { COMPARE_LAYER_ID, type PdfCompareChange, type PdfCompareSide } from '../model/link'
import { DEFAULT_MARKUP_STATUS_ID, type PdfMarkup } from '../model/markup'
import type { CompareBoxMm, CompareRegion } from './diff'

/** The subject of every Compare cloud. */
export const COMPARE_SUBJECT = 'Compare'

/** How the clouds look (L7 options: colors and cloud style). Colors `#rrggbb`. */
export interface CompareCloudStyle {
  addedColor: string
  removedColor: string
  changedColor: string
  lineWidthMm: number
  arcLengthMm: number
  marginMm: number
}

export const defaultCompareCloudStyle = (): CompareCloudStyle => ({
  addedColor: PDF_COMPARE.addedColor,
  removedColor: PDF_COMPARE.removedColor,
  changedColor: PDF_COMPARE.changedColor,
  lineWidthMm: PDF_COMPARE.cloudLineWidthMm,
  arcLengthMm: PDF_COMPARE.cloudArcMm,
  marginMm: PDF_COMPARE.cloudMarginMm,
})

export interface CompareCloudInput {
  runId: string
  /** The page the clouds go on, and which side of the pair it is. */
  pageId: string
  side: PdfCompareSide
  regions: readonly CompareRegion[]
  author: string
  /** ISO 8601 `createdAt` and `modifiedAt`. */
  now: string
  newId?: () => string
  style?: Partial<CompareCloudStyle>
}

const colorOf = (style: CompareCloudStyle, change: PdfCompareChange): string =>
  (change === 'added'
    ? style.addedColor
    : change === 'removed'
      ? style.removedColor
      : style.changedColor
  ).toLowerCase()

/** The box grown by `margin` as a counter-clockwise loop from its lower-left corner. */
const loop = (box: CompareBoxMm, margin: number) => [
  { x: box.minX - margin, y: box.minY - margin },
  { x: box.maxX + margin, y: box.minY - margin },
  { x: box.maxX + margin, y: box.maxY + margin },
  { x: box.minX - margin, y: box.maxY + margin },
]

/** One cloud markup per region on `pageId`, in the regions' order. */
export function compareCloudMarkups(input: CompareCloudInput): PdfMarkup[] {
  const style = { ...defaultCompareCloudStyle(), ...input.style }
  const newId = input.newId ?? newPdfId
  return input.regions.map((region) => {
    const color = colorOf(style, region.change)
    return {
      id: newId(),
      pageId: input.pageId,
      kind: 'cloud',
      geometry: {
        points: loop(input.side === 'newer' ? region.newerMm : region.olderMm, style.marginMm),
        arcLengthMm: style.arcLengthMm,
      },
      subject: COMPARE_SUBJECT,
      author: input.author,
      statusId: DEFAULT_MARKUP_STATUS_ID,
      layerId: COMPARE_LAYER_ID,
      comments: [],
      createdAt: input.now,
      modifiedAt: input.now,
      locked: false,
      style: {
        strokeColor: color,
        fillColor: null,
        opacity: 1,
        fillOpacity: 1,
        lineWidthMm: style.lineWidthMm,
        linePattern: 'solid',
      },
      compare: { runId: input.runId, side: input.side, change: region.change },
    }
  })
}
