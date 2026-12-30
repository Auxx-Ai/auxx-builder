/**
 * The messages between the main process and the folder scanner. The scanner is an Electron utility
 * process (`scanner.ts`); the main process talks to it through `client.ts` over the process's own
 * port (`process.parentPort` there, `UtilityProcess` here). Plain objects only: they cross a
 * process boundary by structured clone.
 */
import type { ScanResult } from '../main/project-folders-policy.ts'

/** What to list. */
export interface ScanRequest {
  /** The folder's path on this computer (a long path on Windows, `\\?\…`). */
  readonly root: string
  /** PF1: go into subfolders. */
  readonly includeSubfolders: boolean
  /**
   * Paths (relative, `/` separated) whose scan may settle them: opened for reading, never read,
   * to tell a file another program still writes (PF5; a sharing violation on Windows).
   */
  readonly probe?: readonly string[]
  /** PF5: look for online-only files (synced folders; on macOS always, it is cheap). */
  readonly onlineOnly?: boolean
}

export type ScannerRequest =
  | { readonly type: 'scan'; readonly id: number; readonly request: ScanRequest }
  | { readonly type: 'ping'; readonly id: number }

export type ScannerMessage =
  | { readonly type: 'result'; readonly id: number; readonly result: ScanResult }
  /** A scan goes on: how many entries it has seen. The main process restarts a scanner gone quiet. */
  | { readonly type: 'progress'; readonly id: number; readonly entries: number }
  | { readonly type: 'pong'; readonly id: number }
