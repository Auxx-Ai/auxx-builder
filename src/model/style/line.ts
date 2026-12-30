/**
 * The merge of line style layers: one function for the detail-line chain (design default → record →
 * segment), graphic overrides' line fields and subcategory lines.
 */
import type { LineStyle, ResolvedLineStyle } from '../sketch'
import { isPenNumber, SEED_PEN_WIDTHS } from '../pen-table'
import type { StyleLayer } from './layers'

/**
 * `base` with the layers `above` over it, field by field; `above` runs bottom to top, so the last
 * layer that sets a field (a value other than null or undefined) wins. `pen` and `weightMm` are one
 * unit: a layer's pen wins over its own `weightMm` and clears a custom width below it; a layer's
 * `weightMm` alone clears a pen below it.
 */
export function mergeLineStyles(
  base: ResolvedLineStyle,
  ...above: StyleLayer<LineStyle>[]
): ResolvedLineStyle {
  let { weightMm, color, patternId, pen } = base
  for (const layer of above) {
    if (layer?.pen != null && isPenNumber(layer.pen)) {
      pen = layer.pen
      weightMm = SEED_PEN_WIDTHS[layer.pen - 1]
    } else if (layer?.weightMm != null) {
      weightMm = layer.weightMm
      pen = undefined
    }
    color = layer?.color ?? color
    patternId = layer?.patternId ?? patternId
  }
  return { weightMm, color, patternId, ...(pen !== undefined ? { pen } : {}) }
}

/**
 * Two partial line styles: `above` over `below` (`{ ...below, ...above }`, so a key `above` holds
 * wins even when undefined, and `below`'s key order is kept), or whichever is present.
 */
export function overLineStyle(below?: LineStyle, above?: LineStyle): LineStyle | undefined {
  if (!below || !above) return above ?? below
  const merged: LineStyle = { ...below, ...above }
  // LW2: a pen above clears a custom width below, and a custom width above clears a pen below.
  if (above.pen !== undefined && above.weightMm === undefined) delete merged.weightMm
  if (above.weightMm !== undefined && above.pen === undefined) delete merged.pen
  return merged
}
