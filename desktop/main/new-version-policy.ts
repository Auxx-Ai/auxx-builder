/**
 * The rules of the new version notice, apart from Electron so they can be tested with `node
 * --test`. Auxx PDF never updates itself: once a day it asks GitHub for the newest release's
 * version number, and says so when that is newer than the running one. The request names nothing
 * about the person, the computer or the version in use.
 */

/** The argument the main process passes to the preload when the app looks for new versions. */
export const NEW_VERSION_ARGUMENT = '--auxx-new-version=1'

/** IPC channels between the preload and `new-version.ts`. */
export const NEW_VERSION_CHANNELS = Object.freeze({
  /** invoke → the newer version, or null */
  found: 'auxx:new-version:found',
  /** main → renderer, with the newer version or null */
  changed: 'auxx:new-version:changed',
  /** invoke → boolean */
  enabled: 'auxx:new-version:enabled',
  /** invoke, with a boolean */
  setEnabled: 'auxx:new-version:set-enabled',
  /** invoke: opens `DOWNLOAD_PAGE` in the browser. */
  openDownload: 'auxx:new-version:open-download',
})

const LATEST_RELEASE = 'https://api.github.com/repos/Auxx-Ai/auxx-builder/releases/latest'
export const DOWNLOAD_PAGE = 'https://github.com/Auxx-Ai/auxx-builder/releases/latest'
export const DAILY_MS = 24 * 60 * 60 * 1000
const TIMEOUT_MS = 20_000

type Version = readonly [number, number, number]

/** `v1.2.3` or `1.2.3`; anything else, a pre-release too, is not a version to offer. */
function parseVersion(text: unknown): Version | null {
  const match = typeof text === 'string' && /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/.exec(text)
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null
}

/** The version of release `tag` when it is newer than `current`, else null. */
export function newerVersion(tag: unknown, current: string): string | null {
  const next = parseVersion(tag)
  const now = parseVersion(current)
  if (!next || !now) return null
  const at = next.findIndex((part, index) => part !== now[index])
  return at >= 0 && next[at]! > now[at]! ? next.join('.') : null
}

/**
 * The newest release's version when it is newer than `current`. Null when there is none yet;
 * throws when GitHub cannot be reached.
 */
export async function findNewVersion(
  current: string,
  request: typeof fetch = fetch,
): Promise<string | null> {
  const response = await request(LATEST_RELEASE, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'Auxx-PDF' },
    credentials: 'omit',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`GitHub answered ${response.status}.`)
  const release = (await response.json()) as { tag_name?: unknown } | null
  return newerVersion(release?.tag_name, current)
}

/** The kept choice: on unless it was turned off. */
export function enabledIn(settings: string | null): boolean {
  try {
    return (JSON.parse(settings ?? '{}') as { enabled?: unknown } | null)?.enabled !== false
  } catch {
    return true
  }
}
