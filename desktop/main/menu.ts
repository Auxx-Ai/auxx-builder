import { app, Menu } from 'electron'
import {
  applicationMenuTemplate,
  dockMenuTemplate,
  type JumpListLaunch,
  jumpListTemplate,
  type NativeMenuActions,
  type NativeMenuState,
  recentItems,
  TRAY_RECENT_LIMIT,
} from './native-menus.ts'
import type { TrayMenuState } from './tray.ts'

/**
 * The native menu (desktop app plan, owner decision 8): on macOS the app menu (About, Hide, Quit),
 * File with New window and Close window, the Edit roles, so ⌘C, ⌘V, ⌘X, ⌘A and ⌘Z work in text
 * fields, View with Reload (⌘R, kept free in the apps' `RESERVED_KEYS`), and Window; the builder's
 * own menus stay in the window. Windows and Linux get no menu bar: their reload keys are
 * `isReloadKey`'s, and New window and the open windows are in the app (DW9).
 */
export function installApplicationMenu(
  platform: NodeJS.Platform,
  actions: NativeMenuActions,
): void {
  if (platform !== 'darwin') {
    Menu.setApplicationMenu(null)
    return
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate(applicationMenuTemplate(actions)))
}

/** The Jump List is written to the shell; a burst of changes is one write. */
export const JUMP_LIST_DELAY_MS = 500

export interface NativeMenusOptions {
  platform: NodeJS.Platform
  actions: NativeMenuActions
  /** The state now (windows from the registry, recent projects and files). */
  state(): Promise<NativeMenuState>
  /** Sets the tray's menu (DW10); absent: no tray. */
  setTrayMenu?(state: TrayMenuState): void
  /** How a Jump List entry starts the app (Windows). */
  launch: JumpListLaunch
  /** Logs a Jump List the shell refused, or a failed rebuild. */
  log?(message: string): void
}

/**
 * The Dock menu (macOS), the Jump List (Windows) and the tray's menu (DW8, DW10), built now and
 * again by the returned `refresh` (call it when windows open, close or retitle and when Recent
 * changes). `setJumpList` errors are logged, never thrown.
 */
export function installNativeMenus(options: NativeMenusOptions): () => void {
  const { platform, actions } = options
  const log = options.log ?? ((message: string) => console.warn(message))
  let jumpListTimer: ReturnType<typeof setTimeout> | undefined
  let lastJumpList = ''
  let running = false
  let again = false

  const writeJumpList = (state: NativeMenuState) => {
    const categories = jumpListTemplate(state, options.launch)
    const key = JSON.stringify(categories)
    if (key === lastJumpList) return
    lastJumpList = key
    try {
      const result = app.setJumpList(categories)
      if (result !== 'ok') log(`The Jump List was not written: ${result}`)
    } catch (error) {
      log(`The Jump List was not written: ${String(error)}`)
    }
  }

  const build = async () => {
    const state = await options.state()
    if (platform === 'darwin' && app.dock)
      app.dock.setMenu(Menu.buildFromTemplate(dockMenuTemplate(state, actions)))
    if (platform === 'win32') {
      clearTimeout(jumpListTimer)
      jumpListTimer = setTimeout(() => writeJumpList(state), JUMP_LIST_DELAY_MS)
    }
    options.setTrayMenu?.({ windows: state.windows, recent: recentItems(state, TRAY_RECENT_LIMIT) })
  }

  // One build at a time; changes during a build make one more after it.
  const refresh = () => {
    if (running) {
      again = true
      return
    }
    running = true
    void build()
      .catch((error: unknown) => log(`The native menus were not rebuilt: ${String(error)}`))
      .finally(() => {
        running = false
        if (again) {
          again = false
          refresh()
        }
      })
  }
  refresh()
  return refresh
}
