/**
 * The views and navigation feature's results on the PDF app's board (`../../results.ts`). Each
 * slot is published by the root (`pdf-app.tsx`) right after the call it is named after. A slot
 * read during render must come from a hook the root called earlier in that render; read any other
 * slot only at event time.
 */
import type { pdfHideIsolate } from './hide-isolate'
import type { useViewsNavigation } from './use-views-navigation'
import type { usePdfFramePreferences } from './use-frame-preferences'
import type { usePdfSidebarFlags } from './use-sidebar-flags'
import type { usePdfSearchWiring } from './use-search-wiring'
import type { usePdfLinkPlaces } from './use-link-places'
import type { usePdfAppLinks } from './use-app-links'
import type { usePdfStitch } from './use-stitch'
import type { usePdfNavigation } from './use-navigation'
import type { usePdfSidebarSections } from './use-sidebar-sections'

declare module '../../results' {
  interface PdfAppFeatureResults {
    /** Published by the root after `useViewsNavigation` (the feature's holders). */
    viewsNavigation: ReturnType<typeof useViewsNavigation>
    /** Published by the root after `usePdfFramePreferences`. */
    framePreferences: ReturnType<typeof usePdfFramePreferences>
    /** Published by the root after `usePdfSidebarFlags`. */
    sidebarFlags: ReturnType<typeof usePdfSidebarFlags>
    /** Published by the root after `usePdfSearchWiring`. */
    searchWiring: ReturnType<typeof usePdfSearchWiring>
    /** Published by the root after `pdfHideIsolate`. */
    hideIsolate: ReturnType<typeof pdfHideIsolate>
    /** Published by the root after `usePdfLinkPlaces`. */
    linkPlaces: ReturnType<typeof usePdfLinkPlaces>
    /** Published by the root after `usePdfAppLinks`. */
    appLinks: ReturnType<typeof usePdfAppLinks>
    /** Published by the root after `usePdfStitch`. */
    stitch: ReturnType<typeof usePdfStitch>
    /** Published by the root after `usePdfNavigation`. */
    navigation: ReturnType<typeof usePdfNavigation>
    /** Published by the root after `usePdfSidebarSections`. */
    sidebarSections: ReturnType<typeof usePdfSidebarSections>
  }
}
