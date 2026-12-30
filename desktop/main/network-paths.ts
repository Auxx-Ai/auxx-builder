/**
 * Network names of bound folders. A mapped letter differs per person (`S:` here, missing when the
 * share is not connected); the stable name is the UNC path on Windows (`\\fs01\Jobs\…`) and the
 * share's `smb://` URL with the path inside it on macOS. This module reads both from the system and
 * translates them back on another computer (`PF-5`'s hints).
 *
 * - Windows: `reg query HKCU\Network /s /v RemotePath` (persistent mappings), and failing that
 *   `net use` (every mapping of the session). Both outputs are parsed by pure functions tested
 *   here without Windows (I1: not run on real Windows).
 * - macOS: the mount table (`mount`), its `smbfs` lines giving the device (`//user@fs01/Jobs`) and
 *   the mount point (`/Volumes/Jobs`).
 * - Long paths (PF3): `\\?\C:\…` and `\\?\UNC\server\share\…` past `LONG_PATH_FROM` characters.
 */
import { execFile } from 'node:child_process'
import { posix, win32 } from 'node:path'
import type { ProjectFolderNetwork } from '../../src/platform/project-folders.ts'

export type PathPlatform = NodeJS.Platform

/** One line of the mount table (`parseMountOutput`). */
export interface MountEntry {
  /** `//user@fs01/Jobs` for SMB. */
  readonly device: string
  readonly mountPoint: string
  /** `smbfs`, `apfs`, `nfs`, … */
  readonly type: string
}

/** `\\server\share\…` or `\\?\UNC\server\share\…`: the UNC form without the long-path prefix. */
export function uncOf(path: string): string | null {
  const unified = path.replace(/\//g, '\\')
  const long = /^\\\\\?\\UNC\\(.+)$/i.exec(unified)
  if (long) return `\\\\${long[1]}`
  if (/^\\\\\?\\/.test(unified) || /^\\\\\.\\/.test(unified)) return null
  return /^\\\\[^\\]+\\[^\\]+/.test(unified) ? unified : null
}

/** `//user;DOMAIN@fs01._smb._tcp.local/Jobs%20Share` → `smb://fs01/Jobs%20Share`. */
export function smbUrlOfDevice(device: string): string | null {
  const match = /^\/\/(?:[^@/]*@)?([^/]+)\/(.+)$/.exec(device)
  if (!match) return null
  const host = (match[1] as string).replace(/\._smb\._tcp\.local\.?$/i, '').replace(/:\d+$/, '')
  return `smb://${host.toLowerCase()}/${(match[2] as string).replace(/\/+$/, '')}`
}

/** A POSIX path folded as macOS compares names (case and Unicode form). */
const foldPosix = (path: string) =>
  posix.normalize(path).replace(/\/+$/, '').normalize('NFC').toLowerCase()

/** The path of `path` inside `root` (POSIX, case-folded match); null when it is not inside. */
function insideOf(root: string, path: string): string | null {
  const a = foldPosix(root)
  const b = foldPosix(path)
  if (a === b) return ''
  if (!b.startsWith(a === '/' ? '/' : `${a}/`)) return null
  return posix
    .normalize(path)
    .replace(/\/+$/, '')
    .slice(posix.normalize(root).replace(/\/+$/, '').length + 1)
}

/** The mount a path lies under, longest mount point first (the root `/` never counts). */
export function mountOf(path: string, mounts: readonly MountEntry[]): MountEntry | undefined {
  return [...mounts]
    .filter((mount) => mount.mountPoint !== '/' && insideOf(mount.mountPoint, path) !== null)
    .sort((a, b) => b.mountPoint.length - a.mountPoint.length)[0]
}

/** Windows paths this long or longer get the `\\?\` prefix (MAX_PATH less room for a name). */
export const LONG_PATH_FROM = 248

/** How long a system command may take before the answer counts as unknown. */
const COMMAND_TIMEOUT_MS = 5_000

// ---------------------------------------------------------------------------------------------
// Parsing (pure)
// ---------------------------------------------------------------------------------------------

/**
 * `reg query HKCU\Network /s /v RemotePath`: each mapped letter's key line followed by its
 * `RemotePath REG_SZ \\fs01\Jobs` value line. Letters upper case.
 */
export function parseRegNetwork(stdout: string): Map<string, string> {
  const drives = new Map<string, string>()
  let letter: string | undefined
  for (const line of stdout.split(/\r?\n/)) {
    const key = /^HKEY_CURRENT_USER\\Network\\([a-z])\s*$/i.exec(line.trim())
    if (key) {
      letter = (key[1] as string).toUpperCase()
      continue
    }
    const value = /^RemotePath\s+REG_(?:EXPAND_)?SZ\s+(.+)$/i.exec(line.trim())
    if (value && letter) {
      const unc = uncOf(value[1]?.trim() ?? '')
      if (unc) drives.set(letter, unc)
      letter = undefined
    }
  }
  return drives
}

/** `reg query HKCU\Network\S /v RemotePath`: the UNC root, or null. */
export function parseRegRemotePath(stdout: string): string | null {
  const value = /RemotePath\s+REG_(?:EXPAND_)?SZ\s+(.+)$/im.exec(stdout)
  return value ? uncOf(value[1]?.trim() ?? '') : null
}

/**
 * `net use`: the lines `OK S: \\fs01\Jobs Microsoft Windows Network`, the status blank or
 * `Disconnected`/`Unavailable`, the network column on the next line when the remote name is long.
 * Remote names may hold single spaces.
 */
export function parseNetUse(stdout: string): Map<string, string> {
  const drives = new Map<string, string>()
  for (const line of stdout.split(/\r?\n/)) {
    const match = /^\s*(?:[A-Za-z]+\s+)?([A-Za-z]):\s+(\\\\.+)$/.exec(line)
    if (!match) continue
    const remote = (match[2] as string).trim().split(/\s{2,}/)[0] ?? ''
    const unc = uncOf(remote)
    if (unc) drives.set((match[1] as string).toUpperCase(), unc)
  }
  return drives
}

/**
 * The mount table: macOS `mount` (`//user@fs01/Jobs on /Volumes/Jobs (smbfs, nodev, …)`) and the
 * Linux form (`//fs01/Jobs on /mnt/jobs type cifs (rw, …)`).
 */
export function parseMountOutput(stdout: string): MountEntry[] {
  const mounts: MountEntry[] = []
  for (const line of stdout.split(/\r?\n/)) {
    const linux = /^(.+?) on (.+?) type (\S+) \(/.exec(line)
    const mac = linux ? null : /^(.+?) on (.+) \(([^,)]+)[^)]*\)\s*$/.exec(line)
    const match = linux ?? mac
    if (!match) continue
    mounts.push({
      device: match[1] as string,
      mountPoint: match[2] as string,
      type: (match[3] as string).trim(),
    })
  }
  return mounts
}

// ---------------------------------------------------------------------------------------------
// Translating (pure)
// ---------------------------------------------------------------------------------------------

const decode = (value: string) => {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/** `\\fs01\Jobs\100 Main St` → `{ smbUrl: 'smb://fs01/Jobs', inside: '100 Main St' }`. */
export function smbOfUnc(unc: string): { smbUrl: string; inside: string } | null {
  const plain = uncOf(unc)
  const match = plain ? /^\\\\([^\\]+)\\([^\\]+)\\?(.*)$/.exec(plain) : null
  if (!match) return null
  const share = encodeURIComponent(match[2] as string)
  const inside = (match[3] as string).replace(/\\+$/, '').split('\\').filter(Boolean).join('/')
  return { smbUrl: `smb://${(match[1] as string).toLowerCase()}/${share}`, inside }
}

/** `smb://fs01/Jobs%20Share` and `A/B` → `\\fs01\Jobs Share\A\B`. */
export function uncOfSmb(smbUrl: string, inside = ''): string | null {
  const match = /^smb:\/\/(?:[^@/]*@)?([^/]+)\/([^/]+)\/?(.*)$/i.exec(smbUrl)
  if (!match) return null
  const parts = [
    decode(match[2] as string),
    ...(match[3] as string).split('/').map(decode),
    ...inside.split('/'),
  ].filter(Boolean)
  return `\\\\${match[1]}\\${parts.join('\\')}`
}

const sameSmbShare = (a: string, b: string) =>
  decode(a).replace(/\/+$/, '').toLowerCase() === decode(b).replace(/\/+$/, '').toLowerCase()

/**
 * PF3: the network name of a picked folder. Windows: the UNC path (a UNC path as it is, a mapped
 * letter through `drives`); macOS and Linux: the `smb://` URL of the mount it lies under and the
 * path inside. Undefined for folders on this computer.
 */
export function networkNameOf(
  path: string,
  platform: PathPlatform,
  system: { drives?: ReadonlyMap<string, string>; mounts?: readonly MountEntry[] },
): ProjectFolderNetwork | undefined {
  if (platform === 'win32') {
    const unc = uncOf(path)
    if (unc) return { unc: unc.replace(/\\+$/, '') }
    const plain = path.replace(/^\\\\\?\\/, '')
    const letter = /^([a-z]):/i.exec(plain)?.[1]?.toUpperCase()
    const root = letter ? system.drives?.get(letter) : undefined
    if (!root) return undefined
    const rest = plain
      .slice(2)
      .replace(/\//g, '\\')
      .replace(/^\\+|\\+$/g, '')
    return { unc: rest ? `${root.replace(/\\+$/, '')}\\${rest}` : root.replace(/\\+$/, '') }
  }
  const mount = system.mounts ? mountOf(path, system.mounts) : undefined
  const smbUrl = mount ? smbUrlOfDevice(mount.device) : null
  if (!mount || !smbUrl || !/^smb/i.test(mount.type)) return undefined
  return { smbUrl, inside: insideOf(mount.mountPoint, path) ?? '' }
}

/**
 * PF2, PF3: where a network name is on this computer. Windows: a mapped letter whose UNC root is the
 * name's prefix (`S:\Jobs\…`), else the UNC path itself (an `smb://` name turned into UNC). macOS:
 * the mounted share with that URL (a UNC name turned into one) and the path inside; null when the
 * share is not mounted (Connect, PF10).
 */
export function localPathOf(
  network: ProjectFolderNetwork,
  platform: PathPlatform,
  system: { drives?: ReadonlyMap<string, string>; mounts?: readonly MountEntry[] },
): string | null {
  if (platform === 'win32') {
    const unc = 'unc' in network ? uncOf(network.unc) : uncOfSmb(network.smbUrl, network.inside)
    if (!unc) return null
    const lower = unc.toLowerCase()
    for (const [letter, root] of system.drives ?? []) {
      const prefix = root.replace(/\\+$/, '').toLowerCase()
      if (lower === prefix || lower.startsWith(`${prefix}\\`))
        return win32.join(`${letter}:\\`, unc.slice(prefix.length))
    }
    return unc
  }
  const smb = 'unc' in network ? smbOfUnc(network.unc) : network
  if (!smb) return null
  for (const mount of system.mounts ?? []) {
    const url = smbUrlOfDevice(mount.device)
    if (url && /^smb/i.test(mount.type) && sameSmbShare(url, smb.smbUrl))
      return smb.inside ? posix.join(mount.mountPoint, smb.inside) : mount.mountPoint
  }
  return null
}

/**
 * PF3, PF10: what Connect opens for a network name: on Windows the UNC path (Explorer asks for
 * credentials when needed and the share is reachable afterwards), on macOS the share's `smb://` URL
 * (Finder mounts it under `/Volumes`). Null when the name has no such form.
 */
export function connectTarget(
  network: ProjectFolderNetwork,
  platform: PathPlatform,
): string | null {
  if (platform === 'win32')
    return 'unc' in network ? uncOf(network.unc) : uncOfSmb(network.smbUrl, network.inside)
  if ('smbUrl' in network) return network.smbUrl
  return smbOfUnc(network.unc)?.smbUrl ?? null
}

/**
 * PF3: a Windows path that may pass MAX_PATH, with the long-path prefix: `\\?\C:\…`, or
 * `\\?\UNC\server\share\…` for a UNC path. Shorter paths, paths already prefixed and other
 * platforms' paths are returned as they are.
 */
export function longPath(path: string, platform: PathPlatform, force = false): string {
  if (platform !== 'win32' || path.startsWith('\\\\?\\')) return path
  if (!force && path.length < LONG_PATH_FROM) return path
  const normal = win32.normalize(path)
  if (normal.startsWith('\\\\')) return `\\\\?\\UNC\\${normal.slice(2)}`
  return /^[a-z]:\\/i.test(normal) ? `\\\\?\\${normal}` : path
}

// ---------------------------------------------------------------------------------------------
// Reading from the system
// ---------------------------------------------------------------------------------------------

export type RunCommand = (file: string, args: readonly string[]) => Promise<string>

/** Runs a command and resolves its standard output; rejects on failure or after a timeout. */
export const runCommand: RunCommand = (file, args) =>
  new Promise((resolve, reject) => {
    execFile(
      file,
      [...args],
      { timeout: COMMAND_TIMEOUT_MS, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout) => (error ? reject(error) : resolve(String(stdout))),
    )
  })

/**
 * Windows: mapped letters to UNC roots, from the registry (persistent mappings), completed by
 * `net use` (mappings of this session). Empty elsewhere, or when both fail.
 */
export async function readMappedDrives(
  platform: PathPlatform = process.platform,
  run: RunCommand = runCommand,
): Promise<Map<string, string>> {
  if (platform !== 'win32') return new Map()
  const drives = await run('reg', ['query', 'HKCU\\Network', '/s', '/v', 'RemotePath'])
    .then(parseRegNetwork)
    .catch(() => new Map<string, string>())
  const session = await run('net', ['use'])
    .then(parseNetUse)
    .catch(() => new Map<string, string>())
  for (const [letter, unc] of session) if (!drives.has(letter)) drives.set(letter, unc)
  return drives
}

/** The UNC root of one mapped letter (PF3: the registry, failing that `net use`). */
export async function mappedDriveUnc(
  letter: string,
  run: RunCommand = runCommand,
): Promise<string | null> {
  const upper = letter.toUpperCase()
  const fromRegistry = await run('reg', ['query', `HKCU\\Network\\${upper}`, '/v', 'RemotePath'])
    .then(parseRegRemotePath)
    .catch(() => null)
  if (fromRegistry) return fromRegistry
  return run('net', ['use'])
    .then((stdout) => parseNetUse(stdout).get(upper) ?? null)
    .catch(() => null)
}

/** macOS and Linux: the mount table; empty on Windows or when `mount` fails. */
export async function readMounts(
  platform: PathPlatform = process.platform,
  run: RunCommand = runCommand,
): Promise<MountEntry[]> {
  if (platform === 'win32') return []
  return run(platform === 'darwin' ? '/sbin/mount' : 'mount', [])
    .then(parseMountOutput)
    .catch(() => [])
}
