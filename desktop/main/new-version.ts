/**
 * The new version notice's Electron side (`new-version-policy.ts` has the rules): looks shortly
 * after start and then daily while it is turned on, tells every window, and opens the download page
 * when asked. The choice is kept in `<userData>/new-version.json`. Turned off, it sends nothing.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, BrowserWindow, ipcMain, type IpcMainInvokeEvent, shell } from 'electron'
import { decideNavigation } from './navigation.ts'
import {
  DAILY_MS,
  DOWNLOAD_PAGE,
  enabledIn,
  findNewVersion,
  NEW_VERSION_CHANNELS,
} from './new-version-policy.ts'
import { FIRST_CHECK_DELAY_MS, scheduleChecks } from './update-policy.ts'

/** Call once, after the single-instance lock is held. */
export function installNewVersionNotice(origins: readonly string[]): void {
  const settingsFile = join(app.getPath('userData'), 'new-version.json')
  let version: string | null = null
  let stop: (() => void) | null = null
  let on = true

  const tell = (next: string | null) => {
    if (next === version) return
    version = next
    for (const window of BrowserWindow.getAllWindows())
      if (!window.isDestroyed()) window.webContents.send(NEW_VERSION_CHANNELS.changed, version)
  }
  const apply = (firstDelayMs: number) => {
    stop?.()
    stop = null
    if (!on) return tell(null)
    stop = scheduleChecks(
      async () => {
        const found = await findNewVersion(app.getVersion())
        // Turned off while the answer was on its way.
        if (on) tell(found)
      },
      undefined,
      firstDelayMs,
      DAILY_MS,
    )
  }
  const ready = readFile(settingsFile, 'utf8')
    .catch(() => null)
    .then((settings) => {
      on = enabledIn(settings)
    })
  void Promise.all([ready, app.whenReady()]).then(() => apply(FIRST_CHECK_DELAY_MS))

  const handle = (channel: string, answer: (value: unknown) => unknown) =>
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, value: unknown) => {
      if (decideNavigation(event.senderFrame?.url ?? '', origins) !== 'allow')
        throw new Error('Not allowed.')
      return answer(value)
    })
  handle(NEW_VERSION_CHANNELS.found, () => version)
  handle(NEW_VERSION_CHANNELS.enabled, () => ready.then(() => on))
  handle(NEW_VERSION_CHANNELS.setEnabled, async (value) => {
    await ready
    if (on === (value === true)) return
    on = value === true
    apply(0)
    await writeFile(settingsFile, JSON.stringify({ enabled: on }))
  })
  handle(NEW_VERSION_CHANNELS.openDownload, () => shell.openExternal(DOWNLOAD_PAGE))
}
