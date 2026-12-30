/**
 * `combine_markups`: Merge, Subtract or Intersect of closed markups for the agent, through the
 * app's own command (`combineMarkupsMutation`), one undo step. It answers `{ kept, copies, removed
 * }` (CB5; the command's `created` as `copies`, since the edit envelope's `created` is ids per
 * kind, C7) or the command's refusal sentence (`COMBINE_MESSAGES`); a dry run adds the result's net
 * area and its parts, written nowhere.
 *
 * The area is real mm² at the keeper's scale (its own scale for a measurement, else the scale at
 * its first point), as the other tools report real values; on a page without a scale it is page
 * mm² with `calibrated: false`.
 */
import { z } from 'zod'
import { AGENT_LIMITS } from '../../config/agent-policy'
import { combineMarkupsMutation, type PdfCombineResult } from '../commands/combine'
import { PDF_COMBINE_OPERATIONS } from '../edit/combine'
import {
  isRegionMarkupKind,
  loopDepths,
  markupRegionLoops,
  type PdfRegionMarkup,
  regionChains,
} from '../edit/region-markups'
import type { PdfDocument } from '../model/document'
import { regionFilledArea } from '../model/region'
import { isMeasurementMarkup, measurementScale, scaleAt } from '../measure/scale'
import { definePdfEditTool, type PdfEditTool, round } from './define'

/** The largest gap Merge closes for the agent, page mm (the bar's field allows as much). */
const MAX_CLOSE_GAPS_MM = 100

/** The net area and outer parts of the markups `ids` in `document` (a combine's result). */
function resultArea(document: PdfDocument, ids: readonly string[]) {
  const byId = new Map(document.records.markups.map((markup) => [markup.id, markup]))
  const markups = ids.flatMap((id) => {
    const markup = byId.get(id)
    return markup && isRegionMarkupKind(markup.kind) ? [markup as PdfRegionMarkup] : []
  })
  let pageArea = 0
  let parts = 0
  for (const markup of markups) {
    const loops = markupRegionLoops(markup)
    pageArea += regionFilledArea(loops)
    parts += loopDepths(regionChains(loops)).filter((depth) => depth % 2 === 0).length
  }
  const keeper = markups[0]
  const first = keeper ? markupRegionLoops(keeper)[0]?.[0] : undefined
  const scale = !keeper
    ? null
    : isMeasurementMarkup(keeper)
      ? measurementScale(document, keeper)
      : first
        ? scaleAt(document, keeper.pageId, first)
        : null
  return scale
    ? { areaMm2: round(pageArea * scale.ratio ** 2), calibrated: true, parts }
    : { areaMm2: round(pageArea), calibrated: false, parts }
}

const combineMarkups = definePdfEditTool({
  name: 'combine_markups',
  title: 'Combine markups',
  description:
    'Combines closed markups of one page into one, as Combine in the app: `merge` (their union), `subtract` (the keeper minus the others) or `intersect` (what they all share). Takes rectangles, ellipses, polygons, clouds, Areas, Perimeters and zones (zones only with zones of the same zone set); a locked markup refuses. The keeper keeps its id, condition or type, style, categories, layer and place in the draw order; the others are removed (their comments move to the keeper). `keeper` (one of ids) picks it; default the first Area, Perimeter or zone, else the first. A rectangle, ellipse, polygon or cloud result in several parts keeps the largest and adds copies of the keeper for the others (`copies`); a hole in such a result is refused (combine into an Area). `closeGapsMm` (merge only, page mm) closes gaps up to that size. Returns { kept, copies, removed }. dryRun: true also answers the result’s net areaMm2 (real mm² at the keeper’s scale; page mm² with calibrated: false on a page without one) and its parts, writing nothing. One undo step.',
  input: z.strictObject({
    operation: z.enum(PDF_COMBINE_OPERATIONS),
    ids: z.array(z.string().min(1)).min(1).max(AGENT_LIMITS.maxRecordsPerEdit),
    keeper: z.string().min(1).optional(),
    closeGapsMm: z.number().finite().min(0).max(MAX_CLOSE_GAPS_MM).optional(),
  }),
  plan(_host, input) {
    if (input.keeper && !input.ids.includes(input.keeper))
      return `The keeper ${input.keeper} is not one of ids.`
    let heard: PdfCombineResult | null = null
    return {
      label: `Combine (${input.operation})`,
      mutate: combineMarkupsMutation(
        {
          operation: input.operation,
          ids: input.ids,
          ...(input.keeper ? { keeperId: input.keeper } : {}),
          ...(input.closeGapsMm !== undefined ? { closeGapsMm: input.closeGapsMm } : {}),
        },
        { onResult: (result) => (heard = result) },
      ),
      result: (after, context) => {
        const result: PdfCombineResult = heard ?? {
          kept: '',
          created: [],
          removed: [],
        }
        const { created, ...rest } = result
        return {
          ...rest,
          copies: created,
          ...(context?.dryRun ? resultArea(after, [result.kept, ...created]) : {}),
        }
      },
    }
  },
})

/** CB-4 edit tools, batchable. */
export const PDF_COMBINE_TOOLS: readonly PdfEditTool[] = [
  combineMarkups,
] as unknown as PdfEditTool[]
