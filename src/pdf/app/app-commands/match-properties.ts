/**
 * Match properties (`MP`, `FP` its alias): picking up a sample and painting it, out of
 * `pdf-app.tsx`. The painter's hooks and effects stay in the root; the root builds these once per
 * render with that render's values.
 */
import { toast } from '../../../ui/components/sonner'
import { matchOutcomeNote, type PdfMatchOptions } from '../../commands/match-properties'
import { pdfFormatPainter } from '../../edit'
import type { PdfDocument } from '../../model/document'
import type { PdfMarkup } from '../../model/markup'
import { matchPropertiesMutation, matchSampleOfMarkup } from '../../selection-bar'
import { readCopyFieldTicks, tickedCopiedFields } from '../../settings/copy-field-ticks'
import { browserStorage } from '../../../shell/preference-values'
import type { SheetStores } from '../use-sheet-stores'

export interface MatchPropertiesDeps {
  sheetStores: Pick<SheetStores, 'projectIdOf' | 'viewOf'>
  runFor: SheetStores['runFor']
  activeId: string | null
  matchOptions: PdfMatchOptions
  endTool: () => void
  selectedMarkupList: () => PdfMarkup[]
}

export function createMatchPropertiesCommands(deps: MatchPropertiesDeps) {
  const { sheetStores, runFor, activeId, matchOptions, endTool, selectedMarkupList } = deps
  const matchSampleOf = (document: PdfDocument, markup: PdfMarkup) =>
    matchSampleOfMarkup(document, markup, sheetStores.projectIdOf(document.documentId))
  const startFormatPainter = () => {
    endTool()
    const list = selectedMarkupList()
    const document = activeId ? sheetStores.viewOf(activeId) : undefined
    const sample = list.length === 1 && document ? matchSampleOf(document, list[0]) : null
    pdfFormatPainter().start(sample)
  }
  /** Paints the held sample onto `ids` (one click or one marquee): one undo step. */
  const matchMarkups = (documentId: string, ids: readonly string[]) => {
    const sample = pdfFormatPainter().get().sample
    if (!sample || !ids.length) return
    let note: string | null = null
    const refusal = runFor(documentId)(
      matchPropertiesMutation(ids, sample, matchOptions, {
        // The ticks as they are now: a tick in the bar applies at once (CA10).
        ...(sample.fields
          ? {
              tickedFields: tickedCopiedFields(sample.fields, readCopyFieldTicks(browserStorage())),
            }
          : {}),
        onDone: (outcome) => {
          note = matchOutcomeNote(outcome)
        },
      }),
    )
    if (refusal) toast.error(refusal)
    if (note) toast.info(note)
  }
  /** A click on a markup while Match properties runs: pick it up, or match it. */
  const formatPainterClick = (documentId: string, document: PdfDocument, markupId: string) => {
    const state = pdfFormatPainter().get()
    if (!state.active) return false
    const markup = document.records.markups.find((item) => item.id === markupId)
    if (!markup) return true
    if (!state.sample) pdfFormatPainter().pick(matchSampleOf(document, markup))
    else matchMarkups(documentId, [markupId])
    return true
  }
  /** A marquee while Match properties runs: match every markup it takes (once a source is held). */
  const formatPainterMarquee = (documentId: string, document: PdfDocument, ids: string[]) => {
    const state = pdfFormatPainter().get()
    if (!state.active) return false
    if (state.sample) matchMarkups(documentId, ids)
    else if (ids.length === 1) {
      const markup = document.records.markups.find((item) => item.id === ids[0])
      if (markup) pdfFormatPainter().pick(matchSampleOf(document, markup))
    } else if (ids.length) toast.error('Click the one markup to match properties from.')
    return true
  }
  return {
    matchSampleOf,
    startFormatPainter,
    matchMarkups,
    formatPainterClick,
    formatPainterMarquee,
  }
}
