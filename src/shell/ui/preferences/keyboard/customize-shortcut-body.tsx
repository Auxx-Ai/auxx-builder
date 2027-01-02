/** The Customize shortcut… popover's body (`customize-shortcut.tsx`), loaded when it first opens. */
import { Button } from '../../../../ui/components/button'
import { PopoverDescription, PopoverHeader, PopoverTitle } from '../../../../ui/components/popover'
import type { AppKeyScope } from '../../../keyboard/bindings'
import type { KeyboardRow } from '../../../keyboard/editing'
import { openKeyboardSettings } from '../../../keyboard/settings-keyboard'
import { rowCaption } from './model'
import { ShortcutEditor } from './shortcut-editor'
import { useKeyboardData } from './use-keyboard'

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

/** The popover's body for a command: its chips with Record and the link to the page. */
export function CustomizeBody({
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
