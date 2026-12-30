/**
 * Folders the user grants to AI agents for images, in the main process: `place_image { path }` and
 * `import_images { folder | paths }` read image files only inside a folder the user added in
 * Settings › AI agents on this computer, never anywhere else.
 *
 * - A grant is added only through the main process's own folder dialog (`addAgentFolder` in
 *   `documents.ts`), never from a path the renderer names, and is kept as its real path (links
 *   followed) in `agent-folders.json` beside the settings. The list is shown in Settings and each
 *   can be removed.
 * - A path is read only when it is absolute, its real path (every link followed, `realpath`) lies
 *   inside the real path of a granted folder (each grant resolved again on every check, so a grant
 *   whose folder was replaced by a link does not widen), it is a regular file with an image file
 *   extension, and it is at most `AGENT_LIMITS.maxImageFileBytes`. The resolved file is what is
 *   read, once, and its size checked again after.
 * - A folder listing names only the image files directly in it whose real paths stay inside the
 *   grant (a link out of it is left out).
 *
 * No Electron here, so Node's test runner drives it (`agent-folders.test.ts`).
 */
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { AGENT_LIMITS } from '../../src/config/agent-policy.ts'
import { readJson, writeJson } from './recent-files.ts'

/** Where the grants are managed, as refusals name it. */
export const AGENT_FOLDERS_SETTING = 'Settings › AI agents › Folders agents may read'

/** The image file extensions a granted folder lends (what the image import reads, and TIFF). */
export const AGENT_IMAGE_EXTENSIONS: ReadonlySet<string> = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.jpe',
  '.webp',
  '.gif',
  '.bmp',
  '.avif',
  '.heic',
  '.heif',
  '.svg',
  '.tif',
  '.tiff',
])

/** An image file a granted folder lends. */
export interface AgentImageFile {
  /** Its real path. */
  path: string
  fileName: string
  /** ISO 8601, the file's modification time. */
  modifiedAt: string
  size: number
}

/** Whether `child` (a real path) is `folder` itself or lies inside it. */
export function isInsideFolder(
  child: string,
  folder: string,
  platform = process.platform,
): boolean {
  const fold = (path: string) =>
    platform === 'darwin' || platform === 'win32' ? path.toLowerCase() : path
  const rel = relative(fold(folder), fold(child))
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel))
}

const megabytes = (bytes: number) => `${Math.round(bytes / (1024 * 1024))} MB`

/** The refusal of a path outside every grant: it names the setting. */
export function outsideGrantsText(path: string): string {
  return `“${path}” is not in a folder AI agents may read on this computer. The user adds folders in ${AGENT_FOLDERS_SETTING} (Add folder…); until then pass the image as data or a url.`
}

/** The real paths of the grants that still exist (each resolved again now). */
async function liveGrants(grants: readonly string[]): Promise<string[]> {
  const out: string[] = []
  for (const grant of grants) {
    const real = await realpath(grant).catch(() => null)
    const found = real ? await stat(real).catch(() => null) : null
    if (real && found?.isDirectory()) out.push(real)
  }
  return out
}

/** `path` resolved, checked absolute and inside a grant; rejects with the reason otherwise. */
async function resolvedInGrants(path: unknown, grants: readonly string[]): Promise<string> {
  const given = String(path ?? '')
  if (!given || given.includes('\0') || !isAbsolute(given))
    throw new Error(`“${given}” is not an absolute path.`)
  const real = await realpath(given).catch(() => null)
  const allowed = await liveGrants(grants)
  if (real && allowed.some((grant) => isInsideFolder(real, grant))) return real
  // A missing file is named missing only where a grant reaches, so a refusal tells nothing about
  // which files exist outside the grants.
  if (!real && allowed.some((grant) => isInsideFolder(resolve(given), grant)))
    throw new Error(`There is no file “${given}”.`)
  throw new Error(outsideGrantsText(given))
}

/**
 * The image file at `path` an agent asked for, read only inside `grants` (see the file comment):
 * its name, bytes and modification time. Rejects with the reason to show.
 */
export async function readGrantedImage(
  path: unknown,
  grants: readonly string[],
  maxBytes: number = AGENT_LIMITS.maxImageFileBytes,
): Promise<{ fileName: string; bytes: Uint8Array; modifiedAt: string }> {
  const file = await resolvedInGrants(path, grants)
  const found = await stat(file).catch(() => null)
  if (!found?.isFile()) throw new Error(`“${String(path)}” is not a file.`)
  if (!AGENT_IMAGE_EXTENSIONS.has(extname(file).toLowerCase()))
    throw new Error(`“${basename(file)}” is not an image file (PNG, JPEG, HEIC, WebP and so on).`)
  const tooLarge = (size: number) =>
    new Error(
      `“${basename(file)}” is ${megabytes(size)}; images larger than ${megabytes(maxBytes)} are not read.`,
    )
  if (found.size > maxBytes) throw tooLarge(found.size)
  const bytes = new Uint8Array(await readFile(file))
  // It may have grown since the check.
  if (bytes.byteLength > maxBytes) throw tooLarge(bytes.byteLength)
  return { fileName: basename(file), bytes, modifiedAt: found.mtime.toISOString() }
}

/** The image files directly in `folder` (inside `grants`), by name. Rejects with the reason. */
export async function listGrantedImages(
  folder: unknown,
  grants: readonly string[],
): Promise<AgentImageFile[]> {
  const dir = await resolvedInGrants(folder, grants)
  const found = await stat(dir).catch(() => null)
  if (!found?.isDirectory()) throw new Error(`“${String(folder)}” is not a folder.`)
  const allowed = await liveGrants(grants)
  const out: AgentImageFile[] = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!AGENT_IMAGE_EXTENSIONS.has(extname(entry.name).toLowerCase())) continue
    if (!entry.isFile() && !entry.isSymbolicLink()) continue
    const real = await realpath(join(dir, entry.name)).catch(() => null)
    if (!real || !allowed.some((grant) => isInsideFolder(real, grant))) continue
    const info = await stat(real).catch(() => null)
    if (!info?.isFile()) continue
    out.push({
      path: real,
      fileName: entry.name,
      modifiedAt: info.mtime.toISOString(),
      size: info.size,
    })
  }
  return out.sort((a, b) => a.fileName.localeCompare(b.fileName, 'en', { numeric: true }))
}

/** The granted folders, kept as real paths in `file` (`agent-folders.json`). */
export class AgentFolderGrants {
  private value: string[] | null = null
  private readonly file: string
  constructor(file: string) {
    this.file = file
  }

  async list(): Promise<string[]> {
    if (!this.value) {
      const stored = await readJson(this.file)
      const folders = (stored as { folders?: unknown } | null)?.folders
      this.value = Array.isArray(folders)
        ? [...new Set(folders.filter((f): f is string => typeof f === 'string' && isAbsolute(f)))]
        : []
    }
    return [...this.value]
  }

  /** Grants `folder` (a folder the user chose in the main process's dialog), as its real path. */
  async add(folder: string): Promise<string[]> {
    const real = await realpath(folder)
    if (!(await stat(real)).isDirectory()) throw new Error(`“${folder}” is not a folder.`)
    const list = await this.list()
    if (!list.includes(real)) list.push(real)
    return this.write(list)
  }

  async remove(folder: string): Promise<string[]> {
    return this.write((await this.list()).filter((granted) => granted !== String(folder)))
  }

  private async write(list: string[]): Promise<string[]> {
    this.value = list
    await writeJson(this.file, { folders: list })
    return [...list]
  }
}
