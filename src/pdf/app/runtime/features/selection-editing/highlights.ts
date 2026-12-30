/**
 * The page highlights and the arrival flashes (pdf-app-split.md wave 2): the highlights a panel
 * sets (search hits, a list's rows), a followed region link's arrival flash (LK9) and a condition's
 * objects pulsing on arrival at a page.
 *
 * The three values are store cells the root renders with (`use-highlights.ts` reads them). The
 * flash timers are the feature's own; a new flash replaces the one running.
 */
import { PDF_LINKS } from '../../../../../config/pdf-policy'
import type { StoreCell } from '../../../../../runtime/core/store'
import type { FeatureInstance } from '../../../../../runtime/feature'
import type { PdfBox } from '../../../../../integrations/pdf'
import { CONDITION_LOCATE_PULSE_MS } from '../../../../takeoff/condition-locate'
import type { PdfPageHighlight } from '../../../../view'
import { definePdfAppFeature } from '../feature'

/** The highlights read no render values. */
export type HighlightsDeps = Record<string, never>

export interface HighlightsApi extends FeatureInstance {
  readonly highlights: StoreCell<readonly PdfPageHighlight[]>
  readonly linkFlash: StoreCell<PdfPageHighlight | null>
  readonly objectsFlash: StoreCell<readonly PdfPageHighlight[]>
  /**
   * Sets the highlights. An empty list replacing an empty list keeps the value, so a panel that
   * clears the highlights on each render does not render the app again.
   */
  setHighlights: (next: readonly PdfPageHighlight[]) => void
  /** Flashes `highlight` until `PDF_LINKS.arrivalFlashMs` has passed (a later flash replaces it). */
  flashLinkRegion: (highlight: PdfPageHighlight) => void
  /** Pulses `boxes` on page `pageId` (`CONDITION_LOCATE_PULSE_MS`: on, off, on, then gone). */
  flashObjects: (pageId: string, boxes: readonly PdfBox[]) => void
}

export const highlightsFeature = definePdfAppFeature<HighlightsDeps, HighlightsApi>(
  'selection-editing.highlights',
  ({ runtime }) => {
    const { store } = runtime
    const highlights = store.cell<readonly PdfPageHighlight[]>([], 'selection-editing.highlights')
    const linkFlash = store.cell<PdfPageHighlight | null>(null, 'selection-editing.linkFlash')
    const objectsFlash = store.cell<readonly PdfPageHighlight[]>(
      [],
      'selection-editing.objectsFlash',
    )
    let linkFlashTimer: ReturnType<typeof setTimeout> | null = null
    let objectsFlashTimer: ReturnType<typeof setTimeout> | null = null

    const setHighlights = (next: readonly PdfPageHighlight[]) => {
      const current = highlights.get()
      highlights.set(current.length === 0 && next.length === 0 ? current : next)
    }
    const flashLinkRegion = (highlight: PdfPageHighlight) => {
      if (linkFlashTimer) clearTimeout(linkFlashTimer)
      linkFlash.set(highlight)
      linkFlashTimer = setTimeout(() => {
        linkFlashTimer = null
        linkFlash.set(null)
      }, PDF_LINKS.arrivalFlashMs)
    }
    const flashObjects = (pageId: string, boxes: readonly PdfBox[]) => {
      if (objectsFlashTimer) clearTimeout(objectsFlashTimer)
      const on = boxes.map((box) => ({ pageId, box, flash: true }))
      const pulse = ([ms, ...rest]: readonly number[], shown: boolean) => {
        objectsFlash.set(shown ? on : [])
        objectsFlashTimer = ms === undefined ? null : setTimeout(() => pulse(rest, !shown), ms)
      }
      pulse(CONDITION_LOCATE_PULSE_MS, true)
    }
    return { highlights, linkFlash, objectsFlash, setHighlights, flashLinkRegion, flashObjects }
  },
)
