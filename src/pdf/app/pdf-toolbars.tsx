import { CommandLineToolbarGroup } from '../../shell/ui/cursor-command'
import { PanelLeft, PanelRight } from 'lucide-react'
import { memo } from 'react'
import type { ColourIconId } from '../../ui/colour-icons/action-icon'
import { canvasToolbarIcon } from '../../ui/canvas-toolbar-icons'
import { IconButton } from '../../ui/components/icon-button'
import type { ToolbarItem } from '../../shell/actions/registry'
import { SnapToolbar, type SnapToolbarProps } from '../../ui/snap-toolbar'
import { useDeviceLayout } from '../../ui/lib/device-layout'
import { PdfTouchToolbar, type PdfTouchPages } from './pdf-touch-toolbar'
import { PdfLevelsGroup, type PdfLevelsGroupProps } from './levels-toolbar'
import {
  PdfSelectionOptionsButton,
  type PdfSelectionOptionsProps,
} from './pdf-selection-options-menu'

/**
 * The PDF app's toolbars, in the design editor's classes (UI style guide, section 7). The top tool
 * row (Markup, Arrange, Dimension, Takeoff, Boards, the Form groups) became the ribbon
 * (`ribbon-tabs.ts`); its two docks are `PdfPanelToggle` on the ribbon's tab row (R11). What stays
 * here is the floating scene toolbar at the bottom left (Select, Pan, Undo/Redo, zoom, fit page,
 * fit width, rotate view) with the builder's snap toolbar (`auxx-pdf-snap`) and, after Snap, the
 * Levels group (↓ Level ↑, Discipline, Aspect, then `LG-5`'s Overlay in the group's `overlay`
 * slot).
 */

/**
 * A group's buttons. Under `memo`, as the Snap group: a sheet change draws only the Levels group.
 * The floating bar keeps Lucide, as the design editor's canvas toolbar (`CANVAS_TOOLBAR_ICONS`),
 * not the actions' colour icons.
 */
const SceneButtons = memo(function SceneButtons({
  items,
  group,
}: {
  items: readonly ToolbarItem<ColourIconId>[]
  group: string
}) {
  return items
    .filter((item) => !item.tab && item.group === group)
    .map(({ id, icon, ...item }) => {
      const Icon = canvasToolbarIcon(id, icon)
      return (
        <IconButton
          key={id}
          wrap={item.disabled}
          data-toolbar-item={id}
          variant="ghost"
          size="icon-xs"
          label={item.label}
          tooltip={item.title}
          disabledReason={item.disabledReason}
          shortcut={item.shortcut}
          aria-keyshortcuts={item.keyShortcuts}
          aria-pressed={item.pressed}
          disabled={item.disabled}
          onClick={() => item.run()}
        >
          {Icon && <Icon size={14} />}
        </IconButton>
      )
    })
})

const SceneSnapToolbar = memo(SnapToolbar)

/** View › 3D view as the bar's "3D" button, in the info colours while its tile is open. */
const Scene3dButton = memo(function Scene3dButton({
  items,
}: {
  items: readonly ToolbarItem<ColourIconId>[]
}) {
  const item = items.find((entry) => entry.id === 'takeoff-3d')
  if (!item) return null
  return (
    <div className="toolbar-group">
      <IconButton
        wrap={item.disabled}
        data-toolbar-item={item.id}
        variant="ghost"
        size="xs"
        label={item.label}
        tooltip={item.title}
        disabledReason={item.disabledReason}
        shortcut={item.shortcut}
        aria-keyshortcuts={item.keyShortcuts}
        aria-pressed={!!item.pressed}
        disabled={item.disabled}
        onClick={() => item.run()}
      >
        3D
      </IconButton>
    </div>
  )
})

export interface PdfToolbarsProps {
  items: readonly ToolbarItem<ColourIconId>[]
  /** The snap toolbar in the scene toolbar; absent: none. */
  snap?: SnapToolbarProps
  /**
   * The Levels group after Snap; absent: none. `LG-5`'s Overlay ▾ menu goes in its `overlay` slot,
   * after Aspect.
   */
  levels?: PdfLevelsGroupProps
  /**
   * The scene toolbar is drawn on the workspace's active tile instead (`PdfSceneToolbar`, the
   * workspace's `renderActiveToolbar`); absent or false: here, over the whole canvas.
   */
  sceneOnTile?: boolean
  /** Opens the command line at a point (the Command button, `/`); absent: no button. */
  onCommandLine?: (point: { x: number; y: number }) => void
  /**
   * The Selection options button after Select text; absent: none (a board).
   */
  selectionOptions?: PdfSelectionOptionsProps
}

/**
 * The canvas's toolbar: the floating scene toolbar only. The top tool row is gone; its tools are
 * the ribbon's buttons (`ribbon-tabs.ts`) and its docks the ribbon's tab row (`PdfPanelToggle`,
 * R11). Under `memo`: the app passes kept items and stable handlers.
 */
export const PdfToolbars = memo(function PdfToolbars({
  items,
  snap,
  levels,
  sceneOnTile,
  onCommandLine,
  selectionOptions,
}: PdfToolbarsProps) {
  return sceneOnTile ? null : (
    <PdfSceneToolbar
      items={items}
      snap={snap}
      levels={levels}
      onCommandLine={onCommandLine}
      selectionOptions={selectionOptions}
    />
  )
})

/**
 * A side panel's toggle on the ribbon's tab row (R11: the Sidebar toggle at its start, the
 * Inspector toggle at its end), as the old tool row's docks drew them.
 */
export const PdfPanelToggle = memo(function PdfPanelToggle({
  side,
  open,
  disabledReason,
  onToggle,
}: {
  side: 'left' | 'right'
  open: boolean
  /** Why the panel cannot be shown (no PDF open); absent: the toggle works. */
  disabledReason?: string
  onToggle: () => void
}) {
  return side === 'left' ? (
    <IconButton
      size="icon-sm"
      label="Sidebar"
      tooltip="Sidebar"
      data-panel-toggle="tools"
      aria-pressed={open}
      wrap={!!disabledReason}
      disabledReason={disabledReason}
      onClick={onToggle}
    >
      <PanelLeft size={16} />
    </IconButton>
  ) : (
    <IconButton
      size="icon-sm"
      className="inspector-toggle"
      label="Inspector"
      tooltip="Inspector panel"
      aria-pressed={open}
      wrap={!!disabledReason}
      disabledReason={disabledReason}
      onClick={onToggle}
    >
      <PanelRight size={16} />
    </IconButton>
  )
})

/**
 * The floating scene toolbar: navigation with Selection options (Select · Pan · Select text ·
 * Selection options), the 3D view on pages, camera, Snap and Levels. Undo and Redo are in the
 * ribbon's tab row; this bar draws them only where that row has none, under 600 px and in a tile
 * window (`.pdf-scene-history`). Over the whole canvas (`PdfToolbars`) or, in the workspace, on its
 * active PDF tile.
 */
export const PdfSceneToolbar = memo(function PdfSceneToolbar({
  items,
  snap,
  levels,
  onCommandLine,
  selectionOptions,
  pages = false,
  pageControl,
}: Pick<PdfToolbarsProps, 'items' | 'snap' | 'levels' | 'onCommandLine' | 'selectionOptions'> & {
  /** The tile shows a PDF's pages, which the 3D view follows; false on a board. */
  pages?: boolean
  /** The pages and the steps between them, for the touch bar's page control. */
  pageControl?: PdfTouchPages
}) {
  const device = useDeviceLayout()
  if (device !== 'desktop')
    return (
      <PdfTouchToolbar
        phone={device === 'phone'}
        items={items}
        pageControl={pageControl}
        threeD={pages}
        selectionOptions={selectionOptions && <PdfSelectionOptionsButton {...selectionOptions} />}
        snap={snap && <SceneSnapToolbar {...snap} />}
        levels={levels && <PdfLevelsGroup {...levels} />}
      />
    )
  return (
    <nav className="scene-toolbar" aria-label="Navigation and history">
      <div className="toolbar-group">
        <SceneButtons items={items} group="navigation" />
        {selectionOptions && <PdfSelectionOptionsButton {...selectionOptions} />}
      </div>
      <div className="toolbar-group pdf-scene-history">
        <SceneButtons items={items} group="history" />
      </div>
      {pages && <Scene3dButton items={items} />}
      <div className="toolbar-group" role="group" aria-label="Camera">
        <SceneButtons items={items} group="camera" />
      </div>
      {snap && <SceneSnapToolbar {...snap} />}
      {levels && <PdfLevelsGroup {...levels} />}
      {onCommandLine && <CommandLineToolbarGroup onOpen={onCommandLine} />}
    </nav>
  )
})
