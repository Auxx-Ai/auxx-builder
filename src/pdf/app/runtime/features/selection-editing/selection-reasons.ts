/**
 * Selection reasons (pdf-app-split.md wave 2): the selected markups of the active tab and what the
 * selection commands may do with them. The reasons themselves are the wave 0 derivation
 * (`derive/selection-reasons.ts`), composed by the thin hook during render; this module owns the
 * one command, `selectedMarkupList`, which the root's later commands call at event time.
 */
import type { FeatureInstance } from '../../../../../runtime/feature'
import type { PdfDocument } from '../../../../model/document'
import type { PdfMarkup } from '../../../../model/markup'
import { definePdfAppFeature } from '../feature'

/** What the selection reasons read from the root's render. */
export interface SelectionReasonsDeps {
  activeId: string | null
  /** The active tab's sheet store document (`sheetStores.viewOf(activeId)`). */
  activeView: () => PdfDocument | null
  selected: { readonly ids: readonly string[] }
}

export interface SelectionReasonsApi extends FeatureInstance {
  /** The selected markups of the active document, in selection order; ids it lacks are skipped. */
  selectedMarkupList: () => PdfMarkup[]
}

export const selectionReasonsFeature = definePdfAppFeature<
  SelectionReasonsDeps,
  SelectionReasonsApi
>('selection-editing.selection-reasons', ({ deps }) => ({
  selectedMarkupList: (): PdfMarkup[] => {
    const { activeId, activeView, selected } = deps()
    const document = activeId ? activeView() : undefined
    if (!document) return []
    const byId = new Map(document.records.markups.map((markup) => [markup.id, markup]))
    return selected.ids.flatMap((id) => byId.get(id) ?? [])
  },
}))
