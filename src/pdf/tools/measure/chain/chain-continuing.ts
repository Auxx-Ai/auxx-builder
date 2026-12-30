import type { PdfFieldValues } from '../../../model/field'
import type { PdfEdgeTags, PdfLinearSegment } from '../../../model/measurement'
import type { PdfBandJustification } from '../../../model/measurement-type'

/** A polylength being continued from one of its ends. */
export interface ChainContinuing {
  markupId: string
  pageId: string
  /** Continued from its start: the drawn chain runs backwards and is turned back on finish. */
  fromStart: boolean
  /** The points the polylength had before Continue: the steps back stop there (B7). */
  before: number
  /**
   * The polylength's own justification along the drawn path (B16): Left and Right swapped when
   * continued from its start. Its segments without a value of their own lie there.
   */
  justification: PdfBandJustification
  /**
   * The edge tags of its segments along the drawn path, by segment index; they go back on the
   * segments it had on finish. Absent: none tagged.
   */
  edgeTags?: readonly (PdfEdgeTags | null)[]
  /** Its segments' edge field values, as `edgeTags`. Absent: none. */
  edgeFields?: readonly (PdfFieldValues | null)[]
  /**
   * Its segments' segment values, as `edgeTags`; the segments drawn on take the Linear's own.
   * Absent: none.
   */
  segmentValues?: readonly (PdfLinearSegment | null)[]
}
