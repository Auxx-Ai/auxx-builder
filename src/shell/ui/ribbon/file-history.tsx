/**
 * Undo, Redo (and Save where saving is manual) at the start of the ribbon's tab row
 * (ribbon-menus.md M3 as amended by workspace-tile-file.md WTF1, the plan of record): File is no
 * longer a button here, its entries are in the workspace tile's menu (`TileMenuBody`). **Undo** and
 * **Redo** run the app's own actions; **Save** shows only where the app lists one (the desktop's
 * file-backed documents, whose Save is manual). The row is fixed, not customizable.
 *
 * Everything comes from the menus the app lends (`AppBarMenus`), so the frame hands the ribbon this
 * element as a slot: the ribbon knows no app.
 */
import { Redo2, Save, Undo2 } from 'lucide-react'
import { memo } from 'react'
import { IconButton } from '../../../ui/components/icon-button'
import { cn } from '../../../ui/lib/utils'
import { useKeptShape } from '../stable-shape'
import { liveActionState, useLiveActionState } from '../../actions/live-disabled'
import type { AppBarMenus } from '../../app-bar'
import type { MenuCommand } from '../application-menu'
import { ShortcutKeys } from '../menu-labels'

/** The ids of each app's Undo, Redo and manual Save (builder, PDF app, Estimator, project overview). */
const HISTORY_IDS = {
  undo: ['undo', 'edit.undo', 'overview.undo'],
  redo: ['redo', 'edit.redo', 'overview.redo'],
  save: ['file-save', 'desktop-file-save'],
} as const

/**
 * The app's Undo, Redo and Save among its menu actions (M3): the first action of each id list. Save
 * is listed by the apps only where saving is manual (`visible: userFiles`), so it is absent
 * elsewhere.
 */
export function fileHistoryCommands<A extends { id: string }>(
  actions: readonly A[],
): { undo?: A; redo?: A; save?: A } {
  const find = (ids: readonly string[]) => {
    for (const id of ids) {
      const action = actions.find((a) => a.id === id)
      if (action) return action
    }
    return undefined
  }
  const undo = find(HISTORY_IDS.undo)
  const redo = find(HISTORY_IDS.redo)
  const save = find(HISTORY_IDS.save)
  return { ...(undo && { undo }), ...(redo && { redo }), ...(save && { save }) }
}

export interface FileHistoryProps {
  /**
   * The shown app's menus as lent (`AppBarMenus`; on the project overview its own menus): Undo,
   * Redo and Save. Absent (the app's chunk loading): Undo and Redo disabled.
   */
  menus?: AppBarMenus | undefined
  className?: string
}

/** The quick buttons' look (the mockup's 28 px squares, muted until hovered). */
const quickClass = 'size-7 rounded text-muted-foreground hover:text-foreground [&_svg]:size-4'

const quickIcons = { Save: <Save />, Undo: <Undo2 />, Redo: <Redo2 /> }

// History availability can change without a new menu model. Keep each button
// subscribed to its own source and recheck it at invocation.
const HistoryButton = memo(function HistoryButton({
  action,
  label,
}: {
  action?: MenuCommand
  label: keyof typeof quickIcons
}) {
  const current = useLiveActionState(action ?? { disabled: true, disabledReason: undefined })
  return (
    <IconButton
      label={action?.label ?? label}
      className={quickClass}
      disabled={!!current.disabled}
      {...(current.disabledReason ? { disabledReason: current.disabledReason } : {})}
      wrap
      shortcut={
        action?.shortcut ? <ShortcutKeys shortcut={action.shortcut} className="ml-0" /> : undefined
      }
      data-file-history={label.toLowerCase()}
      onClick={() => action && !liveActionState(action).disabled && action.run()}
    >
      {quickIcons[label]}
    </IconButton>
  )
})

/** Save, Undo and Redo (M3, WTF1). The frame passes it to the ribbon's start slot. */
export function FileHistory({ menus, className }: FileHistoryProps) {
  const history = useKeptShape(fileHistoryCommands(menus?.actions ?? []))
  return (
    <span
      className={cn('flex shrink-0 items-center gap-0.5', className)}
      onPointerDownCapture={menus?.captureFocus}
      data-file-history=""
    >
      {history.save && <HistoryButton action={history.save} label="Save" />}
      {/* Lucide, as Save; menus keep the colour arrows. */}
      <HistoryButton action={history.undo} label="Undo" />
      <HistoryButton action={history.redo} label="Redo" />
    </span>
  )
}
