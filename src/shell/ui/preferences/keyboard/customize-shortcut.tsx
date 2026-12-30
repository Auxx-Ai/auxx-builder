/**
 * Customize shortcut…: the right-click menu of a ribbon button, a ribbon group list row and an
 * application menu row (File, the settings tile's entries) offers **Customize shortcut…**, which
 * opens a popover anchored to the row with the command's chips (`ShortcutEditor`: Record, the clash
 * line) and **More in Keyboard settings** (Preferences › Keyboard on the app's filter).
 *
 * The places mark themselves with `data-key-action` (the action id); one listener on the document
 * finds them, so the ribbon and the menus carry no menu of their own. Drawn by
 * `ShellSettingsDialog` while a settings dialog can open (not in the embed). The command is looked
 * up in the shown app's table first.
 */
import { Keyboard } from 'lucide-react'
import { useEffect, useState } from 'react'
import { isElement } from '../../../../app-windows/dom-guards'
import { listenAppWindows } from '../../../../app-windows/listen'
import { ownerDocument, ownerWindow } from '../../../../app-windows/owner'
import { type TileWindow, TileWindowContext } from '../../../../app-windows/tile-window-context'
import { Button } from '../../../../ui/components/button'
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
} from '../../../../ui/components/popover'
import type { KeptAppKind } from '../../../app-visibility'
import type { AppKeyScope } from '../../../keyboard/bindings'
import type { KeyboardRow } from '../../../keyboard/editing'
import {
  keyboardSettingsAvailable,
  openKeyboardSettings,
} from '../../../keyboard/settings-keyboard'
import { rowCaption } from './model'
import { ShortcutEditor } from './shortcut-editor'
import { useKeyboardData } from './use-keyboard'

/** The attribute a ribbon button or menu row carries: its action id. */
export const KEY_ACTION_ATTRIBUTE = 'data-key-action'

const SCOPE_OF_APP: Record<KeptAppKind, AppKeyScope> = {
  design: 'builder',
  pdf: 'pdf',
  estimator: 'estimator',
}

interface Box {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/** `tile`: the window right-clicked in (a popped-out tile's too), where the popover opens. */
type Stage =
  | { kind: 'menu'; actionId: string; point: Box; rect: Box; tile: TileWindow }
  | { kind: 'edit'; actionId: string; rect: Box; tile: TileWindow }

/** The row of an action: the shown app's first, else any app's. */
export function rowOfAction(
  rows: readonly KeyboardRow[],
  actionId: string,
  scope: AppKeyScope | null,
): KeyboardRow | undefined {
  return (
    (scope ? rows.find((row) => row.actionIds[scope] === actionId) : undefined) ??
    rows.find((row) => Object.values(row.actionIds).includes(actionId))
  )
}

const boxOf = (element: Element): Box => {
  const rect = element.getBoundingClientRect()
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
}

/** An invisible element at a box, for the popover to sit against. */
function AnchorBox({ box }: { box: Box }) {
  return (
    <PopoverAnchor asChild>
      <div
        aria-hidden
        style={{ position: 'fixed', pointerEvents: 'none', ...box }}
        data-customize-shortcut-anchor=""
      />
    </PopoverAnchor>
  )
}

/** The popover's body for a command: its chips with Record and the link to the page. */
function CustomizeBody({
  actionId,
  scope,
  onClose,
}: {
  actionId: string
  scope: AppKeyScope | null
  onClose: () => void
}) {
  const data = useKeyboardData()
  const row = rowOfAction(data.rows, actionId, scope)
  return (
    <>
      <PopoverHeader>
        <PopoverTitle>{row?.label ?? 'Shortcut'}</PopoverTitle>
        <PopoverDescription>{row ? rowCaption(row) : 'Reading the commands…'}</PopoverDescription>
      </PopoverHeader>
      {row && <ShortcutEditor data={data} row={row} className="items-start" />}
      <Button
        size="sm"
        variant="ghost"
        className="self-start"
        data-testid="customize-shortcut-more"
        onClick={() => {
          onClose()
          openKeyboardSettings(scope ?? 'all')
        }}
      >
        More in Keyboard settings
      </Button>
    </>
  )
}

export function CustomizeShortcutHost({ shownApp }: { shownApp: KeptAppKind | null }) {
  const [stage, setStage] = useState<Stage | null>(null)
  useEffect(() => {
    const onContextMenu = (event: MouseEvent) => {
      if (!isElement(event.target) || !keyboardSettingsAvailable()) return
      const place = event.target.closest(`[${KEY_ACTION_ATTRIBUTE}]`)
      const actionId = place?.getAttribute(KEY_ACTION_ATTRIBUTE)
      if (!place || !actionId) return
      event.preventDefault()
      event.stopPropagation()
      setStage({
        kind: 'menu',
        actionId,
        point: { left: event.clientX, top: event.clientY, width: 0, height: 0 },
        rect: boxOf(place),
        tile: { window: ownerWindow(event), document: ownerDocument(event) },
      })
    }
    return listenAppWindows('document', 'contextmenu', onContextMenu, true)
  }, [])
  const close = () => setStage(null)
  const scope = shownApp ? SCOPE_OF_APP[shownApp] : null
  return (
    <TileWindowContext.Provider value={stage?.tile ?? null}>
      <Popover open={!!stage} onOpenChange={(open) => !open && close()}>
        {stage && <AnchorBox box={stage.kind === 'menu' ? stage.point : stage.rect} />}
        {stage?.kind === 'menu' && (
          <PopoverContent
            align="start"
            side="bottom"
            sideOffset={2}
            className="w-auto min-w-44 rounded-lg p-1"
            role="menu"
            aria-label="Shortcut"
            data-testid="customize-shortcut-menu"
            // The menu the row was in closes as this opens; its focus going back must not close this.
            onFocusOutside={(event) => event.preventDefault()}
          >
            <button
              type="button"
              role="menuitem"
              className="flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent [&_svg]:size-4"
              onClick={() =>
                setStage({
                  kind: 'edit',
                  actionId: stage.actionId,
                  rect: stage.rect,
                  tile: stage.tile,
                })
              }
            >
              <Keyboard /> Customize shortcut…
            </button>
          </PopoverContent>
        )}
        {stage?.kind === 'edit' && (
          <PopoverContent
            align="start"
            side="bottom"
            className="w-80 gap-3 p-3"
            data-testid="customize-shortcut-popover"
            onFocusOutside={(event) => event.preventDefault()}
          >
            <CustomizeBody actionId={stage.actionId} scope={scope} onClose={close} />
          </PopoverContent>
        )}
      </Popover>
    </TileWindowContext.Provider>
  )
}
