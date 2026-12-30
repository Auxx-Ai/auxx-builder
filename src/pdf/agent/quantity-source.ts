/**
 * The PDF side of the estimate's quantity port (`AgentQuantitySource`, `src/agent/core/
 * quantities.ts`, `ES-Q`): the takeoff (`./takeoff-quantity-source.ts`: a condition's totals
 * narrowed by zones, pages and layers, the parts of takeoff markups split by zone sets and choice
 * fields with their fields and Repeat factor, the conditions and zone sets) and, with the set
 * tools' dependencies, the drawing index's elements of a Set (`ES-8`, `./element-source.ts`).
 */
import type { AgentQuantitySource } from '../../agent/core/quantities'
import type { PdfDocumentReader } from './document-reader-core'
import { drawingElementsAnswer } from './element-source'
import type { SetToolDeps } from './set-tools'
import {
  createPdfTakeoffQuantitySource,
  type PdfTakeoffSourceOptions,
} from './takeoff-quantity-source'

/**
 * The PDF quantity source over `reader`; with `sets` (the set tools' dependencies) it also answers
 * `elements`, the drawing index's elements of a Set (`ES-8`, `./element-source.ts`), and a
 * condition's totals carry the Set's checklist allowances; `options.projectTakeoff` answers a
 * project id (`./project-takeoff-source.ts`).
 */
export function createPdfQuantitySource(
  reader: PdfDocumentReader,
  sets?: SetToolDeps,
  options: PdfTakeoffSourceOptions = {},
): AgentQuantitySource {
  return {
    ...(sets
      ? {
          elements: (host: Parameters<typeof drawingElementsAnswer>[1], request) =>
            drawingElementsAnswer(sets, host, request),
        }
      : {}),
    ...createPdfTakeoffQuantitySource(reader, sets, options),
  }
}
