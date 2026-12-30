import { createContext, useContext, type ReactNode } from 'react'

/**
 * What an app adds to every action bar (`EditorActionStatus`) below it: the design supplies its
 * touch selection strip (Move, Rotate, Duplicate, Delete and More of the selection). Absent: the
 * bars show nothing there.
 */
export interface ActionBarSlots {
  /** Drawn after the bar's commands; it decides itself when to show (touch and a selection). */
  selectionActions?: ReactNode
  /**
   * An app's own step of the running tool or the selection that a finger needs in reach (the PDF
   * app's Calibrate): before the buttons of the bar, a phone's too. Absent on a mouse.
   */
  touchActions?: ReactNode
  /**
   * The way back to the tab the bar acts on, when that tab is hidden and the bar shows in another
   * tile: first in the row, where a full row cannot clip it. An empty bar draws nothing, so neither is it
   * drawn: the tile's own controls still restore and switch tabs.
   */
  origin?: ReactNode
}

export const NO_ACTION_BAR_SLOTS: ActionBarSlots = {}

export const ActionBarSlotsContext = createContext<ActionBarSlots>(NO_ACTION_BAR_SLOTS)

export const useActionBarSlots = () => useContext(ActionBarSlotsContext)
