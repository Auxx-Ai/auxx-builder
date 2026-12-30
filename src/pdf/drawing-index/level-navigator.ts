/**
 * The level navigation the PDF app lends app-wide: where the active tab is and how to jump from it,
 * for the agent's `goto_view`, which runs outside the app's React tree. A module of its own, with
 * no React, as the drawing index service's lending is (`./service-lending.ts`).
 */
import type { PdfBox } from '../../integrations/pdf'
import type { LevelNavigation, NavPlace } from './level-navigation'

/** What a jump shows: a place at a zoom, or a view's box fitted to the pane. */
export type LevelJumpPlace = NavPlace | { documentId: string; pageId: string; boxMm: PdfBox }

export interface LevelNavigator {
  /** The active tab's page, centre and zoom now (the page's real document); null with no page shown. */
  place(): NavPlace | null
  /**
   * The real document of a page of the active tab (`pageDocumentOf`: a sheet file's on a project's
   * sheets tab); null: not its page. Absent: the tab's id names its pages.
   */
  pageDocument?(pageId: string): string | null
  /** Shows `place` as a followed link's target, the place left on the Back stack (LG17). */
  jump(place: LevelJumpPlace): void
  /**
   * The project's level list and fits the app has read (`usePdfLevels().nav`), for the agent's
   * paste to levels (`copy_markups { toLevels }`); null outside a project.
   */
  navigation?(): LevelNavigation | null
}

let lent: LevelNavigator | null = null

/** Lends `navigator` app-wide; returns the release, which clears it only while it is current. */
export function lendLevelNavigator(navigator: LevelNavigator): () => void {
  lent = navigator
  return () => {
    if (lent === navigator) lent = null
  }
}

/** The app's level navigator, or null while no PDF app is mounted (headless). */
export const levelNavigator = (): LevelNavigator | null => lent
