/**
 * The looks of a pane's pages, for what is drawn over them inside its canvas. A view that does not
 * provide it (a version viewer, a board's sheet) draws saved colors, as Original does.
 *
 * The value changes only when a look does (the preference, the toggle, the pipette), so
 * camera moves re-render nothing here.
 */
import { createContext, type ReactNode, useContext } from 'react'
import { SceneThemeContext } from '../../scene/scene-theme'
import type { PdfEffectiveAppearance } from './appearance'
import { pageSceneTheme } from './page-overlay-colors'

export interface PdfPageAppearances {
  /** What the pane's own marks follow. */
  pane: PdfEffectiveAppearance
  /** One page's look. Keep it a stable function. */
  ofPage(pageId: string): PdfEffectiveAppearance
}

const ORIGINAL_PAGES: PdfPageAppearances = Object.freeze({
  pane: 'original',
  ofPage: () => 'original',
})

/** Every page as saved: while the pipette samples what is shown, it must read saved colors. */
export const originalPageAppearances = (): PdfPageAppearances => ORIGINAL_PAGES

const PageAppearanceContext = createContext<PdfPageAppearances | null>(null)

export function PdfPageAppearanceProvider(props: {
  value: PdfPageAppearances | null | undefined
  children: ReactNode
}) {
  if (!props.value) return <>{props.children}</>
  return (
    <PageAppearanceContext.Provider value={props.value}>
      <SceneThemeContext.Provider value={pageSceneTheme(props.value.pane)}>
        {props.children}
      </SceneThemeContext.Provider>
    </PageAppearanceContext.Provider>
  )
}

/** The look of the page `pageId`; Original outside a provider. */
export function usePageAppearance(pageId: string): PdfEffectiveAppearance {
  return useContext(PageAppearanceContext)?.ofPage(pageId) ?? 'original'
}

/** Whether this view's pages have looks at all (false: its props' colors stand). */
export function usePageAppearancesProvided(): boolean {
  return useContext(PageAppearanceContext) !== null
}
