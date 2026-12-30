/**
 * The default PDF app: which app opens PDFs on this computer, Make default and the card's answers,
 * for the preload's `defaultPdfApp`. macOS asks through the bundled helper
 * (`desktop/default-app-helper/`), whose `setDefaultApplication` shows the system's confirmation;
 * Windows cannot be asked (DP2), so Make default opens Settings on the app's page (Windows 11) or
 * Default apps (Windows 10). The card's state is saved on this computer (DP7); the rules are in
 * `default-app-policy.ts`.
 */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { release } from 'node:os'
import { dirname, join } from 'node:path'
import { app, ipcMain, shell } from 'electron'
import type {
  DefaultPdfAppAnswer,
  DefaultPdfAppStatus,
  MakeDefaultPdfAppResult,
} from '../../src/platform/default-pdf-app.ts'
import {
  applyDefaultAppAnswer,
  DEFAULT_APP_CHANNELS,
  type DefaultAppState,
  parseDefaultAppState,
  parseMacDefaultApp,
  regQueryValue,
  shouldAskDefaultApp,
  WINDOWS_PDF_PROGID,
  windowsSettingsPage,
  windowsSettingsUrl,
} from './default-app-policy.ts'

/** The platforms with a default PDF app the app can ask for. */
export const hasDefaultPdfApp = (platform: NodeJS.Platform): boolean =>
  platform === 'darwin' || platform === 'win32'

const run = (file: string, args: string[], timeout = 10_000) =>
  new Promise<{ stdout: string; code: number }>((resolve) => {
    execFile(file, args, { timeout, windowsHide: true }, (error, stdout) => {
      const code = error ? (typeof error.code === 'number' ? error.code : -1) : 0
      resolve({ stdout: String(stdout), code })
    })
  })

/** The current default: whether it is this app, and its name. */
interface CurrentDefault {
  isDefault: boolean
  name: string | null
}

function macHelper(): string {
  return join(process.resourcesPath, 'default-app-helper', 'auxx-default-app')
}

/** This app's bundle (`…/Auxx Builder.app`), from its executable. */
const macBundle = () => dirname(dirname(dirname(app.getPath('exe'))))

async function macCurrent(): Promise<CurrentDefault> {
  const answer = parseMacDefaultApp((await run(macHelper(), ['get'])).stdout)
  if (!answer) return { isDefault: false, name: null }
  // By bundle id, so a copy of the app elsewhere counts as this app.
  const ours = answer.bundleId === 'ai.auxx.builder' || answer.path === macBundle()
  return { isDefault: ours, name: ours ? 'Auxx Builder' : answer.name.replace(/\.app$/, '') }
}

async function windowsCurrent(): Promise<CurrentDefault> {
  const key =
    'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\.pdf\\UserChoice'
  const progId = regQueryValue((await run('reg', ['query', key, '/v', 'ProgId'])).stdout, 'ProgId')
  if (!progId) return { isDefault: false, name: null }
  if (progId === WINDOWS_PDF_PROGID) return { isDefault: true, name: 'Auxx Builder' }
  const name = regQueryValue(
    (await run('reg', ['query', `HKCR\\${progId}\\Application`, '/v', 'ApplicationName'])).stdout,
    'ApplicationName',
  )
  // Store apps name themselves by a resource reference ("@{…}"), which is no name to show.
  return { isDefault: false, name: name && !name.startsWith('@') ? name : null }
}

const ANSWERS = new Set<unknown>([
  'shown',
  'not-now',
  'never',
  'ask',
] satisfies DefaultPdfAppAnswer[])

/** What the system answers: the real one, or the end-to-end tests' stand-in. */
interface DefaultAppSystem {
  canChange(): boolean
  current(): Promise<CurrentDefault>
  makeDefault(): Promise<MakeDefaultPdfAppResult>
}

function realSystem(platform: NodeJS.Platform): DefaultAppSystem {
  const canChange = (): boolean => {
    if (!app.isPackaged) return false
    if (platform === 'darwin') return app.isInApplicationsFolder() && existsSync(macHelper())
    return platform === 'win32'
  }
  return {
    canChange,
    async current() {
      if (platform === 'darwin' && existsSync(macHelper())) return macCurrent()
      if (platform === 'win32') return windowsCurrent()
      return { isDefault: false, name: null }
    },
    async makeDefault() {
      if (!canChange())
        return { outcome: 'failed', message: 'This copy of the app cannot do that.' }
      if (platform === 'win32') {
        const page = windowsSettingsPage(release())
        await shell.openExternal(windowsSettingsUrl(page))
        return { outcome: 'settings-opened', page }
      }
      // The system's confirmation waits for the person (the helper gives up after 10 minutes).
      const answer = await run(macHelper(), ['set', macBundle()], 11 * 60_000)
      if ((await macCurrent()).isDefault) return { outcome: 'default' }
      if (answer.stdout.startsWith('error')) return { outcome: 'kept' }
      return { outcome: 'failed', message: 'macOS did not answer. Try again from Preferences.' }
    },
  }
}

/**
 * `AUXX_DESKTOP_DEFAULT_APP_TEST=<name>` (tests/desktop/default-pdf-app.spec.ts): an unpackaged
 * app answers as if `<name>` opened PDFs, and Make default takes at once, as a confirmed macOS one.
 */
function testSystem(name: string): DefaultAppSystem {
  let isDefault = false
  return {
    canChange: () => true,
    current: async () => ({ isDefault, name: isDefault ? 'Auxx Builder' : name }),
    async makeDefault() {
      isDefault = true
      return { outcome: 'default' }
    },
  }
}

/** Registers the IPC handlers; call once, after `app` is ready. */
export function installDefaultPdfApp(): void {
  const platform = process.platform
  const file = join(app.getPath('userData'), 'default-app.json')
  const testName = app.isPackaged ? undefined : process.env.AUXX_DESKTOP_DEFAULT_APP_TEST
  const system = testName ? testSystem(testName) : realSystem(platform)
  let askedThisSession = false

  const readState = async (): Promise<DefaultAppState> =>
    parseDefaultAppState(await readFile(file, 'utf8').catch(() => null))
  const writeState = (state: DefaultAppState) =>
    writeFile(file, `${JSON.stringify(state, null, 2)}\n`).catch((error) =>
      console.warn('[default-app] could not save the card state', error),
    )

  const status = async (): Promise<DefaultPdfAppStatus> => {
    const [state, now] = [await readState(), await system.current()]
    const canChange = system.canChange()
    return {
      isDefault: now.isDefault,
      currentName: now.name,
      canChange,
      askEnabled: !state.never,
      shouldAsk: shouldAskDefaultApp({
        state,
        isDefault: now.isDefault,
        canChange,
        askedThisSession,
        now: Date.now(),
      }),
      settingsPage: platform === 'win32' ? windowsSettingsPage(release()) : 'none',
    }
  }

  ipcMain.handle(DEFAULT_APP_CHANNELS.status, () => status())
  ipcMain.handle(DEFAULT_APP_CHANNELS.makeDefault, () => system.makeDefault())
  ipcMain.handle(DEFAULT_APP_CHANNELS.answer, async (_event, answer: DefaultPdfAppAnswer) => {
    if (!ANSWERS.has(answer)) return status()
    if (answer === 'shown') askedThisSession = true
    else await writeState(applyDefaultAppAnswer(await readState(), answer, Date.now()))
    return status()
  })
}
