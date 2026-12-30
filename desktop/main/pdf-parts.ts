/** The part only Auxx PDF as its own app has, set before `main.ts` runs (`main-pdf.ts` imports this first). */
import { app } from 'electron'
import { setDesktopParts } from './app-edition.ts'
import { installNewVersionNotice } from './new-version.ts'
import { updaterEnabled } from './update-policy.ts'

const looks = updaterEnabled({
  isPackaged: app.isPackaged,
  platform: process.platform,
  env: process.env,
})

setDesktopParts({
  apiBase: null,
  updates: false,
  newVersion: looks,
  install({ origins }) {
    if (looks) installNewVersionNotice(origins)
  },
  startUpdates: () => undefined,
})
