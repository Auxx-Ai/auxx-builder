import type { PageContentOf } from '../store/types'

export interface PdfTextReadInterest {
  contentOf: PageContentOf
  /** Text tools can be selecting across pages and also preload neighboring pages. */
  textTool: boolean
  /** Scale suggestions are currently visible in Calibrate or its dialog. */
  scaleUi: boolean
}

/**
 * A delayed text read of a sheet passed during scrolling must not render the app on arrival.
 * Its cache still retains the result; entering that sheet later reads it synchronously.
 */
export function pdfTextArrival(
  contentOf: PageContentOf,
  current: () => PdfTextReadInterest,
  changed: () => void,
): (pageId: string) => void {
  return () => {
    const interest = current()
    if (interest.contentOf === contentOf && (interest.textTool || interest.scaleUi)) changed()
  }
}
