/**
 * Select text's React side: the selection resolved per page, the pane's highlights with it, the
 * style its bar shows, and the effect that clears a selection whose pages are out of sight. The
 * commands are the feature's (`text-selection.ts`).
 */
import { useEffect, useMemo } from 'react'
import { useRuntimeFeature } from '../../../../../runtime/react/use-runtime-feature'
import { appMarkupStyleDefaults } from '../../../../tools/common'
import {
  resolveTextSelection,
  SELECT_TEXT_FIELDS,
  textSelectionCharCount,
  textSelectionShown,
} from '../../../../tools/text'
import type { PdfTextSelection, RunOffsets } from '../../../../tools/text/text-selection'
import type { PdfToolHost } from '../../../../tools/host'
import type { PageStack, PdfPageHighlight } from '../../../../view'
import type { PdfDocument } from '../../../../model/document'
import type { PdfSelectTextToolState } from '../../../../tools/text'
import { typed } from '../../../app-helpers'
import type { PdfAppRuntime } from '../../core'
import {
  type TextSelectionDeps,
  type TextSelectionInput,
  textSelectionFeature,
} from './text-selection'

/** What the root passes: the commands' values plus what the render's memos and effect read. */
export interface UseTextSelectionInput extends TextSelectionInput {
  selectTextState: PdfSelectTextToolState | null
  textSelection: PdfTextSelection | null
  activePages: PdfDocument['pages'] | undefined
  runOffsets: RunOffsets
  /** Bumped when a page's text arrives. */
  textVersion: number
  /** Bumped when the Select text tool's bar changes the text markup style. */
  textStyleVersion: number
  activeStack: PageStack | null
  toolHost: Pick<PdfToolHost, 'send'>
  highlights: readonly PdfPageHighlight[]
  linkFlash: PdfPageHighlight | null
  objectsFlash: readonly PdfPageHighlight[]
}

export function useTextSelection(runtime: PdfAppRuntime, input: UseTextSelectionInput) {
  const {
    selectTextState,
    textSelection,
    pageText,
    activePages,
    runOffsets,
    textVersion,
    textStyleVersion,
    activeStack,
    toolHost,
    highlights,
    linkFlash,
    objectsFlash,
  } = input
  /** The selection as parts, quads and text per page (`resolveTextSelection`); empty without one. */
  const textSelectionPages = useMemo(
    () =>
      textSelection && pageText && activePages
        ? resolveTextSelection(
            textSelection,
            (pageId) => pageText.runs(pageId),
            activePages.map((page) => page.id),
            runOffsets,
          )
        : [],
    // `textVersion`: a page's text arrived.
    [textSelection, pageText, activePages, runOffsets, textVersion],
  )
  const textSelectionChars = textSelectionCharCount(textSelectionPages)
  // Drawn with the search hits, above the tiles and under the markups.
  const paneHighlights = useMemo((): readonly PdfPageHighlight[] => {
    const shown = textSelectionPages.length
      ? [
          ...highlights,
          ...textSelectionPages.map(({ pageId, selection }) => ({
            pageId,
            quads: selection.quads,
          })),
        ]
      : highlights
    return linkFlash || objectsFlash.length
      ? [...shown, ...objectsFlash, ...(linkFlash ? [linkFlash] : [])]
      : shown
  }, [highlights, textSelectionPages, linkFlash, objectsFlash])
  /** The text markup style the selection's commands use and its bar shows: the tool's last one. */
  const textMarkupStyle = useMemo(
    () => (selectTextState ? appMarkupStyleDefaults.read('text-markup') : null),
    [!!selectTextState, textStyleVersion],
  )
  // No spread of `input`: its getters (later root names) are read only when a command runs.
  const deps: TextSelectionDeps = { root: input, textSelectionPages, textSelectionChars }
  const api = useRuntimeFeature(runtime, textSelectionFeature, deps)
  // A selection goes when one of its pages is no longer shown (Single Page and Side by Side turn
  // the page; a page mode is chosen): the bar and the commands never act on a page out of sight.
  // effects-review.md §1 (c): M; kept a React effect with its array.
  useEffect(() => {
    if (
      textSelection &&
      activeStack &&
      !textSelectionShown(textSelection, (id) => activeStack.byId.has(id))
    )
      toolHost.send(typed(SELECT_TEXT_FIELDS.clear, true))
  }, [textSelection, activeStack, toolHost.send])
  return {
    textSelectionPages,
    textSelectionChars,
    paneHighlights,
    textMarkupStyle,
    clearTextSelection: api.clearTextSelection,
    copyTextSelection: api.copyTextSelection,
    selectAllText: api.selectAllText,
    markupTextSelection: api.markupTextSelection,
    searchTextSelection: api.searchTextSelection,
    noteTextSelection: api.noteTextSelection,
    calloutTextSelection: api.calloutTextSelection,
    replaceTextSelection: api.replaceTextSelection,
  }
}
