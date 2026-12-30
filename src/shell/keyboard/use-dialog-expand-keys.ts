/**
 * The expand and collapse keys in dialogs: the apps' key handlers ignore every key pressed in a
 * dialog, so a dialog's lists (the Visibility/Graphics table, a view template's, the parameters of
 * a type) hear `[`, `]` and ⌘/Ctrl `[` and `]` here, in the capture phase, as `DialogContent` keeps
 * its keys from bubbling to the window. A press acts on a list of the dialog it was pressed in only
 * (`expandDialogOf`, `runExpandCommand`'s `within`), with the bindings the user gave the four
 * actions in `scope`.
 */
import { useEffect } from 'react'
import { listenAppWindows } from '../../app-windows/listen'
import { expandDialogOf, runExpandCommand } from '../../ui/lib/expand/target'
import { EXPAND_ACTIONS, expandCommandOf } from '../actions/expand-keys'
import { applyKeymap, type KeyScope, type ModKey, pressAction } from '../actions/keys'

/** The presses one listener took: an app that mounts this twice (two Estimator workspaces) acts once. */
const taken = new WeakSet<KeyboardEvent>()

/** Listens while `shown` (the app is on screen); `modKey` as the app's own matcher reads ⌘/Ctrl. */
export function useDialogExpandKeys(scope: KeyScope, shown: boolean, modKey: ModKey = 'either') {
  useEffect(() => {
    if (!shown) return
    const onKey = (event: KeyboardEvent) => {
      const dialog = taken.has(event) ? null : expandDialogOf(event)
      if (!dialog) return
      taken.add(event)
      const found = pressAction(applyKeymap(EXPAND_ACTIONS, scope), event, modKey)
      const command = found && expandCommandOf(found.id)
      if (command && runExpandCommand(command, dialog)) event.preventDefault()
    }
    // In the capture phase: a dialog stops its keys from bubbling out of it (`DialogContent`).
    return listenAppWindows('window', 'keydown', onKey, { capture: true })
  }, [scope, shown, modKey])
}
