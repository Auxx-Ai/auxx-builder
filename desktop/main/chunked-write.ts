/**
 * A user's file written in pieces: a converted Revit file can be gigabytes, kept on disk by the
 * renderer, so Save sends it in slices instead of one buffer. The pieces are appended to a
 * temporary file beside the target (as `writeFileAtomic` does), flushed and renamed over the target
 * at the end; an abort, a failed piece or the asking window going away removes the temporary file
 * and leaves the target as it was.
 */
import { randomUUID } from 'node:crypto'
import { type FileHandle, open, rename, rm } from 'node:fs/promises'
import { temporaryPathFor } from './atomic-write.ts'

interface OpenWrite {
  target: string
  temporary: string
  handle: FileHandle
  /** The window (renderer `WebContents` id) that began it: only it may continue it. */
  owner: number
  position: number
  /** The piece being written or the finish, so calls on one write never overlap. */
  busy: Promise<unknown>
}

export class ChunkedWrites {
  private readonly writes = new Map<string, OpenWrite>()

  /** Starts a write of `target` for window `owner`; the token names it in the other calls. */
  async begin(target: string, owner: number): Promise<string> {
    const temporary = temporaryPathFor(target)
    const handle = await open(temporary, 'wx')
    const token = randomUUID()
    this.writes.set(token, {
      target,
      temporary,
      handle,
      owner,
      position: 0,
      busy: Promise.resolve(),
    })
    return token
  }

  /** Appends `bytes`; a failure removes the temporary file and ends the write. */
  async write(token: string, bytes: Uint8Array, owner: number): Promise<void> {
    const write = this.take(token, owner, false)
    return this.queue(write, token, async () => {
      let done = 0
      while (done < bytes.byteLength) {
        const { bytesWritten } = await write.handle.write(
          bytes,
          done,
          bytes.byteLength - done,
          write.position,
        )
        done += bytesWritten
        write.position += bytesWritten
      }
    })
  }

  /** Flushes the temporary file and renames it over the target. */
  async end(token: string, owner: number): Promise<void> {
    const write = this.take(token, owner, true)
    return this.queue(write, token, async () => {
      await write.handle.sync()
      await write.handle.close()
      await rename(write.temporary, write.target)
    })
  }

  /** Drops the write and its temporary file; an unknown token (already ended) is ignored. */
  async abort(token: string, owner: number): Promise<void> {
    const write = this.writes.get(token)
    if (!write || write.owner !== owner) return
    this.writes.delete(token)
    await write.busy.catch(() => {})
    await this.discard(write)
  }

  /** Drops every write window `owner` left unfinished (it closed or crashed). */
  async abortOwner(owner: number): Promise<void> {
    const tokens = [...this.writes].filter(([, write]) => write.owner === owner)
    await Promise.all(tokens.map(([token]) => this.abort(token, owner)))
  }

  /** The number of writes in progress (tests). */
  get size(): number {
    return this.writes.size
  }

  private take(token: string, owner: number, remove: boolean): OpenWrite {
    const write = this.writes.get(token)
    if (!write || write.owner !== owner) throw new Error('This file write is no longer open.')
    if (remove) this.writes.delete(token)
    return write
  }

  private queue(write: OpenWrite, token: string, step: () => Promise<void>): Promise<void> {
    const run = write.busy.then(step).catch(async (error: unknown) => {
      this.writes.delete(token)
      await this.discard(write)
      throw error
    })
    write.busy = run.catch(() => {})
    return run
  }

  private async discard(write: OpenWrite): Promise<void> {
    await write.handle.close().catch(() => {})
    await rm(write.temporary, { force: true }).catch(() => {})
  }
}
