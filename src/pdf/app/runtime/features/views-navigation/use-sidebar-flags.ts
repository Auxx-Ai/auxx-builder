/**
 * The sidebar sections' store and the View switches the root renders with (moved from
 * `pdf-app.tsx`): the sections' open state, the board sidebar's own search, the Navigator, the page
 * rail, the sheet bar and its edge, the rulers, the guide lines, link previews and the crosshairs.
 * Each is a store or preference subscription: the root renders again only for the ones it reads, as
 * before. Called where the root declared `sidebarSections`.
 */
import { useRef, useState } from 'react'
import { useGuideLinePreferences } from '../../../../guide-lines/preferences'
import {
  usePdfSidebarOpen,
  usePdfSidebarOpenShown,
  usePdfSidebarSectionsState,
  usePdfSidebarShown,
} from '../../../../panel/sidebar-sections'
import { useCrosshairsOn } from '../../../../settings/crosshairs'
import { useLinkPreviewsOn } from '../../../../settings/link-previews'
import { usePdfRulersShown } from '../../../../view/rulers-preference'
import { usePdfNavigatorField } from '../../../navigator-preference'
import { usePdfPageRailShown } from '../../../page-rail-preference'
import { useSheetBarEdge, useSheetBarShown } from '../../../sheet-bar-preference'

export function usePdfSidebarFlags({ query }: { query: string }) {
  // The sidebar sections' open state and sizes (sidebar split sections plan, S4) and the view per
  // section (item views plan, V4), per browser, in a store of their own: the app renders again only
  // for the two sections it reads.
  const sidebarSections = usePdfSidebarSectionsState(query.trim().length > 0)
  // Open and not hidden (sidebar customize plan, C9): what the menus' checks and toggles read.
  const checklistSectionOpen = usePdfSidebarOpenShown(sidebarSections, 'checklist')
  const takeoffSectionOpen = usePdfSidebarOpen(sidebarSections, 'takeoff')
  // A board tab's sidebar: its own search, so the PDF's stays as it was (BW12); Clip to board there
  // focuses it (BW3). References read live while their section shows.
  const [boardQuery, setBoardQuery] = useState('')
  const [sidebarSearchFocus, setSidebarSearchFocus] = useState(0)
  const boardReferencesSectionOpen = usePdfSidebarOpenShown(sidebarSections, 'boardReferences')
  // The PDF Navigator: View › Navigator's two switches.
  const pdfNavigatorSectionOpen = usePdfSidebarOpenShown(sidebarSections, 'navigator')
  const boardNavigatorSectionOpen = usePdfSidebarOpenShown(sidebarSections, 'boardNavigator')
  const toolChestShown = usePdfSidebarShown(sidebarSections, 'toolChest')
  const navigatorOnPage = usePdfNavigatorField((navigator) => navigator.overlay)
  const pageRailOn = usePdfPageRailShown()
  const sheetBarOn = useSheetBarShown()
  // The edge the tiles' bars are on: one render for a move, none for a change of height or view.
  const sheetBarEdge = useSheetBarEdge()
  // View › Rulers: per browser, off by default.
  const rulersOn = usePdfRulersShown()
  // Guide lines: View › Show guide lines and their color, per browser. Snapping reads them at event
  // time.
  const guideLinePrefs = useGuideLinePreferences()
  const latestGuideLinePrefs = useRef(guideLinePrefs)
  latestGuideLinePrefs.current = guideLinePrefs
  const linkPreviewsOn = useLinkPreviewsOn()
  // View › Crosshairs; the panes' overlays read it for themselves.
  const crosshairsOn = useCrosshairsOn()
  return {
    sidebarSections,
    checklistSectionOpen,
    takeoffSectionOpen,
    boardQuery,
    setBoardQuery,
    sidebarSearchFocus,
    setSidebarSearchFocus,
    boardReferencesSectionOpen,
    pdfNavigatorSectionOpen,
    boardNavigatorSectionOpen,
    toolChestShown,
    navigatorOnPage,
    pageRailOn,
    sheetBarOn,
    sheetBarEdge,
    rulersOn,
    guideLinePrefs,
    latestGuideLinePrefs,
    linkPreviewsOn,
    crosshairsOn,
  }
}
