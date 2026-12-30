/**
 * The window keys where no app listens: on Home and on a project's overview no app's keymap runs,
 * so the shell takes New window (⇧⌘N), Close window (⇧⌘W) and, on desktop, ⌘/Ctrl W (nothing to
 * close there: the window closes). The keys are the builder scope's keymap (the Keyboard page links
 * the three apps' rows of one command).
 */
import { useEffect, useEffectEvent } from 'react'
import { listenAppWindows } from '../../app-windows/listen'
import { applyKeymap, type KeyEventLike, type KeyedDefinition, pressAction } from '../actions/keys'
import {
  CLOSE_WINDOW_ACTION_ID,
  CLOSE_WINDOW_BINDING,
  NEW_WINDOW_ACTION_ID,
  NEW_WINDOW_BINDING,
} from '../document-window-actions'
import {
  closeTabThenWindow,
  closeWindow,
  closeWindowOffered,
  newWindow,
  newWindowOffered,
} from '../document-windows'

const DEFINITIONS: readonly KeyedDefinition[] = [
  { id: NEW_WINDOW_ACTION_ID, bindings: [NEW_WINDOW_BINDING] },
  { id: CLOSE_WINDOW_ACTION_ID, bindings: [CLOSE_WINDOW_BINDING] },
  { id: 'file-close', bindings: [{ mod: true, key: 'w' }] },
]

/** What a window key press does where no app listens, or null (pure; `useDocumentWindowKeys`). */
export function documentWindowKey(
  event: KeyEventLike,
  offered: { newWindow: boolean; closeWindow: boolean },
  definitions: readonly KeyedDefinition[] = applyKeymap(DEFINITIONS, 'builder'),
): 'new-window' | 'close-window' | 'close-tab' | null {
  const action = pressAction(definitions, event, 'platform')
  if (action?.id === NEW_WINDOW_ACTION_ID && offered.newWindow) return 'new-window'
  if (action?.id === CLOSE_WINDOW_ACTION_ID && offered.closeWindow) return 'close-window'
  if (action?.id === 'file-close' && offered.closeWindow) return 'close-tab'
  return null
}

const typing = (target: EventTarget | null): boolean => {
  const element = target as { tagName?: string; isContentEditable?: boolean } | null
  return (
    !!element &&
    (element.isContentEditable === true ||
      element.tagName === 'INPUT' ||
      element.tagName === 'TEXTAREA' ||
      element.tagName === 'SELECT')
  )
}

/** Takes the window keys while `active` (no app shown: Home, a project's overview). */
export function useDocumentWindowKeys(active: boolean): void {
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.repeat || typing(event.target)) return
    const key = documentWindowKey(event, {
      newWindow: newWindowOffered(),
      closeWindow: closeWindowOffered(),
    })
    if (!key) return
    event.preventDefault()
    if (key === 'new-window') newWindow()
    else if (key === 'close-window') closeWindow()
    else void closeTabThenWindow(null)
  })
  useEffect(() => {
    if (!active) return
    return listenAppWindows('window', 'keydown', (event) => onKey(event))
  }, [active])
}
