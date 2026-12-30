/**
 * The folder scanner process: an Electron utility process the main process forks
 * (`project-folders.ts` through `client.ts`), so a listing that hangs on a network share never
 * blocks menus, windows or the agent endpoint. It answers `scan` requests with `scanFolder`
 * (several at once; the main process limits them, PF4) and reports progress at most once a second,
 * which is how the main process tells a slow scan from a hung one.
 *
 * Built by `scripts/desktop-build.mjs` into `dist-desktop/folder-scanner/scanner.cjs`. It reads
 * names and stats only and writes nothing anywhere (PF11). It is the first utility process; D-10's
 * native imports can share `client.ts`'s plumbing.
 */
import type { ScannerMessage, ScannerRequest } from './protocol.ts'
import { scanFolder } from './scan.ts'

/** How often a running scan reports progress, at most. */
const PROGRESS_EVERY_MS = 1_000

interface ParentPortLike {
  on(event: 'message', listener: (event: { data: unknown }) => void): unknown
  postMessage(message: ScannerMessage): void
}

const port = (process as unknown as { parentPort?: ParentPortLike }).parentPort
if (!port) throw new Error('The folder scanner runs as an Electron utility process.')

port.on('message', ({ data }) => {
  const message = data as ScannerRequest
  if (message?.type === 'ping') {
    port.postMessage({ type: 'pong', id: message.id })
    return
  }
  if (message?.type !== 'scan') return
  const { id, request } = message
  let reportedAt = 0
  void scanFolder(request, {
    onProgress(entries) {
      const now = Date.now()
      if (now - reportedAt < PROGRESS_EVERY_MS) return
      reportedAt = now
      port.postMessage({ type: 'progress', id, entries })
    },
  })
    .catch((error: unknown) => ({
      status: 'partial' as const,
      code: (error as NodeJS.ErrnoException | null)?.code ?? 'EUNKNOWN',
      at: Date.now(),
    }))
    .then((result) => port.postMessage({ type: 'result', id, result }))
})
