/**
 * The main process's side of the folder scanner, free of Electron so `client.test.ts` drives it
 * with a fake process. `project-folders.ts` gives it a `spawn` that forks the utility process
 * (`utilityProcess.fork`).
 *
 * - The process is started on the first scan and again after it ended or was stopped.
 * - Every scan in flight reports progress; when one has been silent for `stallMs` the process is
 *   taken to hang (an SMB call that never returns holds Node's threads) and is killed. The silent
 *   scan answers `unreachable` with code `STALLED`; the other scans in flight answer `partial`
 *   and are thrown away (PF10). The next scan starts a fresh process.
 * - A process that ends by itself answers every scan in flight `partial`.
 */
import type { ScanResult } from '../main/project-folders-policy.ts'
import type { ScannerMessage, ScannerRequest, ScanRequest } from './protocol.ts'

/** A scan silent this long means the scanner hangs. */
export const STALL_MS = 60_000
/** How often scans in flight are checked for silence. */
const CHECK_EVERY_MS = 5_000

/** What the client needs of a scanner process (Electron's `UtilityProcess` has it). */
export interface ScannerProcess {
  postMessage(message: ScannerRequest): void
  on(event: 'message', listener: (message: ScannerMessage) => void): unknown
  on(event: 'exit', listener: (code: number) => void): unknown
  kill(): boolean
}

export interface ScannerClientOptions {
  spawn(): ScannerProcess
  stallMs?: number
  checkEveryMs?: number
  now?(): number
  setInterval?(callback: () => void, ms: number): unknown
  clearInterval?(handle: unknown): void
}

export interface ScannerClient {
  scan(request: ScanRequest): Promise<ScanResult>
  /** Kills the process; scans in flight answer `partial`. */
  dispose(): void
  /** How many times the process was killed for hanging (tests, logs). */
  readonly restarts: number
}

interface InFlight {
  resolve(result: ScanResult): void
  lastActivity: number
}

export function createScannerClient(options: ScannerClientOptions): ScannerClient {
  const stallMs = options.stallMs ?? STALL_MS
  const now = options.now ?? Date.now
  const every = options.setInterval ?? ((callback, ms) => setInterval(callback, ms).unref())
  const stopEvery =
    options.clearInterval ?? ((handle) => clearInterval(handle as ReturnType<typeof setInterval>))
  let child: ScannerProcess | null = null
  let nextId = 1
  let restarts = 0
  let watchdog: unknown = null
  const inFlight = new Map<number, InFlight>()

  const settleAll = (result: (id: number) => ScanResult) => {
    const entries = [...inFlight.entries()]
    inFlight.clear()
    for (const [id, scan] of entries) scan.resolve(result(id))
    stopWatchdog()
  }
  const stopWatchdog = () => {
    if (watchdog !== null && inFlight.size === 0) {
      stopEvery(watchdog)
      watchdog = null
    }
  }

  const start = (): ScannerProcess => {
    const started = options.spawn()
    started.on('message', (message) => {
      if (child !== started) return
      const scan = inFlight.get(message?.id)
      if (!scan) return
      if (message.type === 'progress') scan.lastActivity = now()
      else if (message.type === 'result') {
        inFlight.delete(message.id)
        scan.resolve(message.result)
        stopWatchdog()
      }
    })
    started.on('exit', () => {
      if (child !== started) return
      child = null
      settleAll(() => ({ status: 'partial', code: 'SCANNER_EXIT', at: now() }))
    })
    return started
  }

  const check = () => {
    const at = now()
    const stalled = [...inFlight.entries()].filter(([, scan]) => at - scan.lastActivity >= stallMs)
    if (!stalled.length || !child) return
    const hung = new Set(stalled.map(([id]) => id))
    const killed = child
    child = null
    restarts++
    settleAll((id) =>
      hung.has(id)
        ? { status: 'unreachable', code: 'STALLED', at }
        : { status: 'partial', code: 'SCANNER_RESTART', at },
    )
    killed.kill()
  }

  return {
    scan(request) {
      if (!child) child = start()
      const id = nextId++
      const process = child
      return new Promise<ScanResult>((resolve) => {
        inFlight.set(id, { resolve, lastActivity: now() })
        if (watchdog === null) watchdog = every(check, options.checkEveryMs ?? CHECK_EVERY_MS)
        try {
          process.postMessage({ type: 'scan', id, request })
        } catch {
          inFlight.delete(id)
          stopWatchdog()
          resolve({ status: 'partial', code: 'SCANNER_EXIT', at: now() })
        }
      })
    },
    dispose() {
      const killed = child
      child = null
      settleAll(() => ({ status: 'partial', code: 'SCANNER_EXIT', at: now() }))
      killed?.kill()
    },
    get restarts() {
      return restarts
    },
  }
}
