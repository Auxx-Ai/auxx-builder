/**
 * Writing a user's file safely (desktop app plan, D5, "Writing the file" and "Changed on disk"):
 * the bytes go to a temporary file beside the target, are flushed to disk and then renamed over
 * the target, so a crash or a full disk never leaves half a file; and a file's size and
 * modification time tell whether another program changed it since this app wrote it.
 */
import { randomUUID } from 'node:crypto'
import { open, rename, rm, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

/** What the app remembers of a file it wrote or read: enough to notice another writer. */
export interface FileStamp {
  size: number
  mtimeMs: number
}

/** The temporary file a write of `target` goes through: hidden, beside it, unique per write. */
export const temporaryPathFor = (target: string): string =>
  join(dirname(target), `.${basename(target)}.${randomUUID().slice(0, 8)}.tmp`)

/**
 * Writes `bytes` to `target` atomically: a temporary file in the same folder (so the rename stays
 * on one volume), flushed with `fsync`, then renamed over the target. On any failure the
 * temporary file is removed and the target is left as it was. `mode`: the permissions the file gets
 * (an AI app's configuration keeps its own, such as `0o600`); without it the process's default.
 */
export async function writeFileAtomic(
  target: string,
  bytes: Uint8Array,
  mode?: number,
): Promise<void> {
  const temporary = temporaryPathFor(target)
  try {
    const handle = await open(temporary, 'wx', mode)
    try {
      if (mode !== undefined) await handle.chmod(mode)
      await handle.writeFile(bytes)
      await handle.sync()
    } finally {
      await handle.close()
    }
    await rename(temporary, target)
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {})
    throw error
  }
}

/** The stamp of the file at `path`, or null when there is none. */
export async function fileStamp(path: string): Promise<FileStamp | null> {
  const info = await stat(path).catch(() => null)
  return info?.isFile() ? { size: info.size, mtimeMs: info.mtimeMs } : null
}

/**
 * Whether the file changed on disk since the app last wrote or read it (`known`). A file that is
 * gone is not "changed": writing it again recreates it. Nothing known (a file never written by
 * this app) is not changed either. Modification times are compared to the millisecond, as file
 * systems round them differently.
 */
export function changedOnDisk(known: FileStamp | null, current: FileStamp | null): boolean {
  if (!known || !current) return false
  return known.size !== current.size || Math.trunc(known.mtimeMs) !== Math.trunc(current.mtimeMs)
}
