/**
 * The editor's open surface (a dialog or full-screen page such as the library or settings), the
 * Properties panel and its tab, with the FE-1 inspector helpers (`inspectorSelection` in
 * `editor-features/editor-helpers`): select something and show its properties. The Tools panel and
 * the compact-viewport rule stay in `usePanels` (they read the window size).
 */
import { type Setter, settableCell } from './cell-setter'
import { choosePanel, createPanelPresence, type PanelPresence } from './panel-presence'
import type { SelectionSlice } from './selection'
import type { Store, StoreCell } from './store'

export interface PanelsState<Surface = unknown> {
  /** The open surface; null when none is. */
  readonly surface: StoreCell<Surface | null>
  /**
   * The Properties panel's last chosen state; it holds while `showPropertiesEpoch` is the current
   * epoch of `presence`, else the epoch's default shows (`panelOpen`, read by `usePanels`).
   */
  readonly showProperties: StoreCell<boolean>
  /** The `presence` epoch `showProperties` was chosen in. */
  readonly showPropertiesEpoch: StoreCell<number>
  /** Whether a design is open, followed by `usePanels` in render (`observePanelPresence`). */
  readonly presence: PanelPresence
  /** The inspector's tab (`'properties'` by default). */
  readonly propertyTab: StoreCell<string>
  readonly setSurface: Setter<Surface | null>
  readonly setShowProperties: Setter<boolean>
  readonly setPropertyTab: Setter<string>
}

export interface SelectInInspectorOptions {
  /** Selects in its own way instead of `setSelected(id)` (the FE-1 `selectWith`). */
  select?: () => void
}

export interface InspectorCommands {
  /** Shows the inspector on its Properties tab. */
  revealProperties(): void
  /**
   * Clears the checked views, selects `id` (or runs `options.select`) and shows the properties,
   * in that order.
   */
  selectInInspector(id: string | null, options?: SelectInInspectorOptions): void
  /** `selectInInspector` with its own select step. */
  selectWith(select: () => void): void
}

export type PanelsSlice<Surface = unknown> = PanelsState<Surface> & InspectorCommands

export function createPanelsState<Surface = unknown>(store: Store): PanelsState<Surface> {
  const [surface, setSurface] = settableCell<Surface | null>(store, null, 'panels.surface')
  const showProperties = store.cell(false, 'panels.showProperties')
  const showPropertiesEpoch = store.cell(-1, 'panels.showPropertiesEpoch')
  const presence = createPanelPresence()
  // Applied to what the panel shows now, and stamped with the current epoch.
  const setShowProperties: Setter<boolean> = (next) =>
    store.batch(() => {
      const current = { open: showProperties.get(), epoch: showPropertiesEpoch.get() }
      const chosen = choosePanel(current, next, presence)
      showProperties.set(chosen.open)
      showPropertiesEpoch.set(chosen.epoch)
    })
  const [propertyTab, setPropertyTab] = settableCell(store, 'properties', 'panels.propertyTab')
  return {
    surface,
    showProperties,
    showPropertiesEpoch,
    presence,
    propertyTab,
    setSurface,
    setShowProperties,
    setPropertyTab,
  }
}

const EMPTY: string[] = []

export function inspectorCommands(
  store: Store,
  panels: PanelsState<unknown>,
  selection: SelectionSlice,
): InspectorCommands {
  const revealProperties = () =>
    store.batch(() => {
      panels.setShowProperties(true)
      panels.setPropertyTab('properties')
    })
  const selectWith = (select: () => void) =>
    store.batch(() => {
      selection.setCheckedViewIds(EMPTY)
      select()
      revealProperties()
    })
  return {
    revealProperties,
    selectWith,
    selectInInspector: (id, options) =>
      selectWith(options?.select ?? (() => selection.setSelected(id))),
  }
}
