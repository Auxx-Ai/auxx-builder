/**
 * Match properties (`MP`, `FP` its alias) in the PDF app runtime: the painter's commands, composed
 * from the wave 0 module (`app-commands/match-properties.ts`), built at call time from the latest
 * render's values. The painter's store, the remembered options and the effects stay in the thin
 * hook.
 */
import type { FeatureInstance } from '../../../../../runtime/feature'
import type { PdfDocument } from '../../../../model/document'
import {
  createMatchPropertiesCommands,
  type MatchPropertiesDeps,
} from '../../../app-commands/match-properties'
import { definePdfAppFeature } from '../feature'

/** What Match properties reads from the root's render (with the remembered options). */
export type MatchPropertiesFeatureDeps = MatchPropertiesDeps

export interface MatchPropertiesApi extends FeatureInstance {
  /** Starts the painter, with the one selected markup as its sample. */
  startFormatPainter: () => void
  /** A click on a markup while the painter runs; false: the painter is off. */
  formatPainterClick: (documentId: string, document: PdfDocument, markupId: string) => boolean
  /** A marquee while the painter runs; false: the painter is off. */
  formatPainterMarquee: (documentId: string, document: PdfDocument, ids: string[]) => boolean
}

export const matchPropertiesFeature = definePdfAppFeature<
  MatchPropertiesFeatureDeps,
  MatchPropertiesApi
>('selection-editing.match-properties', ({ deps }) => {
  const commands = () => createMatchPropertiesCommands(deps())
  return {
    startFormatPainter: () => commands().startFormatPainter(),
    formatPainterClick: (documentId, document, markupId) =>
      commands().formatPainterClick(documentId, document, markupId),
    formatPainterMarquee: (documentId, document, ids) =>
      commands().formatPainterMarquee(documentId, document, ids),
  }
})
