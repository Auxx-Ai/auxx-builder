/**
 * The markups the PDF Navigator draws over its page picture (PDF Navigator plan, N2 and N15): the
 * page's markups as the Pages previews take them (`usePageMarkups`: hidden layers out, in drawing
 * order), less what the tab's view leaves out, and Fade drawing when it fades this page.
 *
 * The view's rule is not repeated here: the app resolves each tab's hidden set once
 * (`hideIsolateView` with Reveal Hidden, Focus while active and new objects shown anyway,
 * `withShownAnyway`) and hands the result to the tab's pane as `hideIsolate`; Hide taken off is a
 * hide entry per condition in that same set (`hide-taken-off.ts`). The navigator reads that
 * resolved view: hidden markups are left out as the pane leaves them out, and dimmed ones too, so
 * an isolation shows only what it isolates (N15; the page view draws them grey). Revealed markups
 * are drawn, as the view draws them.
 */
import { useRef } from 'react'
import type { PdfMarkup } from '../model/markup'
import type { HideIsolateView } from './hide-isolate'
import type { PdfPageFade } from './page-view'

/** What the tab's view shows, as its pane receives it (`PdfPaneProps`). */
export interface NavigatorViewState {
  /** The tab's hidden set resolved (`PdfPaneProps.hideIsolate`); null or absent: nothing hidden. */
  hideIsolate?: HideIsolateView | null
  /** Fade drawing of the tab's place isolate (`PdfPaneProps.fadeDrawing`); null: off. */
  fadeDrawing?: PdfPageFade | null
  /** Show markups (the navigator preference's `markups`); false: none drawn. Default true. */
  showMarkups?: boolean
}

export interface NavigatorMarkups {
  /** The markups to draw, in drawing order; the same array while what it holds is the same. */
  markups: readonly PdfMarkup[]
  /**
   * Fade drawing on this page (N15: a white veil over the page image under the markups, clear
   * inside `loops`); on another page than the place's, the whole page fades (no loops), as the page
   * view fades it; null when off.
   */
  fade: PdfPageFade | null
}

const NO_MARKUPS: readonly PdfMarkup[] = Object.freeze([])
const NO_LOOPS: PdfPageFade['loops'] = Object.freeze([])

/** Whether two lists hold the same markups in the same order. */
const sameMarkups = (a: readonly PdfMarkup[], b: readonly PdfMarkup[]) =>
  a.length === b.length && a.every((markup, i) => markup === b[i])

/** Whether two fades are the same (the app makes a new object per render). */
const sameFade = (a: PdfPageFade | null, b: PdfPageFade | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.pageId === b.pageId &&
    a.strength === b.strength &&
    a.loops === b.loops)

/**
 * The navigator's markups and fade for page `pageId`. `pageMarkups` is the page's list from
 * `usePageMarkups` (absent: none). With `previous`, its arrays and fade come back when the new ones
 * hold the same, so the picture does not repaint; with nothing left out, `pageMarkups` itself.
 */
export function navigatorMarkups(
  pageId: string,
  pageMarkups: readonly PdfMarkup[] | undefined,
  view: NavigatorViewState,
  previous?: NavigatorMarkups | null,
): NavigatorMarkups {
  const hidden = view.hideIsolate ?? null
  let markups: readonly PdfMarkup[] = NO_MARKUPS
  if (view.showMarkups !== false && pageMarkups?.length) {
    const left = hidden && (hidden.hiddenIds.size > 0 || hidden.dimmedIds.size > 0)
    markups = left
      ? pageMarkups.filter((m) => !hidden.hiddenIds.has(m.id) && !hidden.dimmedIds.has(m.id))
      : pageMarkups
    if (markups !== pageMarkups && markups.length === pageMarkups.length) markups = pageMarkups
    if (!markups.length) markups = NO_MARKUPS
  }
  const fade = view.fadeDrawing ?? null
  const fadeNow =
    !fade || fade.pageId === pageId ? fade : { pageId, loops: NO_LOOPS, strength: fade.strength }
  if (!previous) return { markups, fade: fadeNow }
  const keptMarkups = sameMarkups(previous.markups, markups) ? previous.markups : markups
  const keptFade = sameFade(previous.fade, fadeNow) ? previous.fade : fadeNow
  return keptMarkups === previous.markups && keptFade === previous.fade
    ? previous
    : { markups: keptMarkups, fade: keptFade }
}

/**
 * `navigatorMarkups` for a render: the same result object, and so the same arrays, while what it
 * holds is the same (as `usePageMarkups` keeps each page's list).
 */
export function useNavigatorMarkups(
  pageId: string,
  pageMarkups: readonly PdfMarkup[] | undefined,
  view: NavigatorViewState,
): NavigatorMarkups {
  const kept = useRef<NavigatorMarkups | null>(null)
  const next = navigatorMarkups(pageId, pageMarkups, view, kept.current)
  kept.current = next
  return next
}
