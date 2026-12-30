/**
 * Whether the ribbon's button row shows where a component renders, for anything outside the ribbon
 * that offers its buttons in their absence (ES2). The collapse rule is the ribbon's own
 * (`ribbonCollapsedAt`).
 */
import { useContext, useEffect, useState } from 'react'
import { mainWindow } from '../../../app-windows/registry'
import { TileWindowContext } from '../../../app-windows/tile-window-context'
import { useDeviceLayout } from '../../../ui/lib/device-layout'
import {
  ribbonPreferenceStore,
  useRibbonCollapsed,
  type RibbonPreferenceStore,
} from '../../../ui/ribbon-preference'
import { ribbonCollapsedAt } from './ribbon-layout'

/** The main window's inner width, following resizes: the ribbon lives there (TW7). */
export function useWindowWidth(): number {
  const [width, setWidth] = useState(() => mainWindow()?.innerWidth ?? 1600)
  useEffect(() => {
    const main = mainWindow()
    if (!main) return
    const update = () => setWidth(main.innerWidth)
    main.addEventListener('resize', update)
    return () => main.removeEventListener('resize', update)
  }, [])
  return width
}

/**
 * Whether the ribbon's button row shows for this component: not in a tile window (TW7, it has no
 * ribbon, whatever the main window's shows), not while collapsed, saved or by the width, the phone
 * layout included. A collapsed ribbon peeking its overlay counts as collapsed.
 */
export function useRibbonButtonsShowing(
  store: RibbonPreferenceStore = ribbonPreferenceStore(),
  embed = false,
): boolean {
  const inTileWindow = useContext(TileWindowContext) !== null
  const saved = useRibbonCollapsed(store)
  const width = useWindowWidth()
  const device = useDeviceLayout()
  return (
    !inTileWindow &&
    device !== 'phone' &&
    !ribbonCollapsedAt(saved, width, embed, device === 'tablet')
  )
}
