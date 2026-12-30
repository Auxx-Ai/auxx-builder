/**
 * Project folders on disk (desktop D-6): the shapes shared by the desktop main process
 * (`desktop/main/project-folders.ts`, the scanner in `desktop/folder-scanner/`), the bridge
 * (`AuxxDesktopProjectFolders` in `src/platform/desktop/bridge-types.ts`) and the renderer
 * (`src/ui/project-folders/`). Types only: the web and Shopify bundles never carry run-time code
 * from here.
 *
 * Paths inside a folder are always relative to the bound folder, with `/` separators on every
 * platform (`Addendum 2/A2.1.pdf`), so a source record (PF7) written on Windows matches a scan on a
 * Mac.
 */

/** Where a bound folder lives, which decides how it is scanned (PF4). */
export type ProjectFolderKind = 'local' | 'network' | 'synced'

/** The synced cloud folders recognized (shared with D-7). */
export type ProjectFolderProvider = 'onedrive' | 'dropbox' | 'google-drive' | 'icloud'

/**
 * A network folder's stable name (PF3): the UNC path on Windows (`\\fs01\Jobs\100 Main St`), or
 * the share's `smb://` URL and the path inside the share on macOS.
 */
export type ProjectFolderNetwork =
  | { readonly unc: string }
  | { readonly smbUrl: string; readonly inside: string }

/** One folder bound to a project on this computer (PF1, PF2). */
export interface ProjectFolderBinding {
  readonly folderId: string
  readonly projectId: string
  /** The folder's display name, by default its last path part ("Received"). */
  readonly name: string
  /** The path as the person picked it and sees it (`S:\Jobs\…`, `/Volumes/Jobs/…`). */
  readonly path: string
  /** Set for network drives (PF3). */
  readonly network?: ProjectFolderNetwork
  readonly kind: ProjectFolderKind
  readonly provider?: ProjectFolderProvider
  /**
   * PF2: a synced folder's path inside its provider's folder, `/` separated (`Jobs/100 Main
   * St/Received`), so a teammate's computer finds it under its own provider folder.
   */
  readonly providerPath?: string
  /** PF1: subfolders included, on by default. */
  readonly includeSubfolders: boolean
  /** PF4: scanned while the project is not open in a window; off by default. */
  readonly background: boolean
  /** PF2: the project's folder hint this binding follows. */
  readonly hintId?: string
  readonly boundAt: number
}

/** What the scanner knows about a folder as a whole (PF10). */
export type ProjectFolderState = 'watching' | 'scanning' | 'not-reachable'

export interface ProjectFolderCounts {
  readonly arrived: number
  readonly changed: number
  readonly copying: number
  readonly ignored: number
  readonly removed: number
}

export interface ProjectFolderStatus {
  readonly binding: ProjectFolderBinding
  readonly state: ProjectFolderState
  /** The end of the last complete scan. */
  readonly lastScanAt?: number
  /** Why the folder is not reachable, in words for the person. */
  readonly reason?: string
  readonly counts: ProjectFolderCounts
}

/**
 * A PDF's state in a bound folder:
 * - `seen`: there before binding with "Only files added from now" (PF12), never offered;
 * - `copying`: not settled yet (PF5), shown as Still copying after 10 minutes;
 * - `arrived`: settled and offered in New in folder (PF6);
 * - `changed`: has a source record but a different size or time (PF8);
 * - `ignored`: Ignore chosen (PF6);
 * - `recorded`: matches a source record (PF7), nothing to do;
 * - `removed`: a source record whose file was missing from two complete scans (PF9).
 */
export type FolderFileState =
  | 'seen'
  | 'copying'
  | 'arrived'
  | 'changed'
  | 'ignored'
  | 'recorded'
  | 'removed'

export interface FolderFile {
  readonly folderId: string
  /** Relative to the bound folder, `/` separated. */
  readonly relativePath: string
  readonly size: number
  /** Modification time in whole milliseconds (truncated, as `atomic-write.ts` stamps). */
  readonly mtimeMs: number
  readonly state: FolderFileState
  /** Online-only in a synced folder: reading it downloads it (PF5). */
  readonly onlineOnly?: boolean
  readonly firstSeenAt: number
  /**
   * PF9: this file is a recorded file moved here from `movedFrom` (same size and time, the old path
   * gone in the same scan); state `recorded`. The renderer moves the source record to
   * `relativePath` and calls `setKnownSources`.
   */
  readonly movedFrom?: string
}

/**
 * What identifies a folder file already taken in (PF7): the renderer hands the project's source
 * records to the main process in this form, so a scan can mark files `recorded`, `changed` or
 * `removed` without reading them.
 */
export interface FolderSourceKey {
  readonly relativePath: string
  readonly size: number
  readonly mtimeMs: number
}

/** PF12: what to do with the PDFs already in a folder when it is bound. */
export type ExistingFilesChoice = 'offer' | 'from-now'

/** The result of binding: the new binding and what the first scan found. */
export interface ProjectFolderBound {
  readonly binding: ProjectFolderBinding
  /** PDFs already in the folder (PF12's question shows this count). */
  readonly existingPdfs: number
  /** Whether the first scan could list the folder at all. */
  readonly reachable: boolean
}

/** `hintId`: the project's folder hint the binding follows, set once it is written. */
export type ProjectFolderChange = Partial<
  Pick<ProjectFolderBinding, 'name' | 'includeSubfolders' | 'background' | 'hintId'>
>

/**
 * PF2: where a project's folder hint is, as `resolveHint` takes it: the network name, or the synced
 * provider and the path inside its folder. Neither: a folder on another computer only.
 */
export interface ProjectFolderHintPlace {
  readonly network?: ProjectFolderNetwork
  readonly provider?: ProjectFolderProvider
  readonly providerPath?: string
}

/**
 * `resolveHint`'s answer: the hint's folder on this computer and whether it can be listed now (a
 * UNC path on Windows is a path even while the share asks for credentials).
 */
export interface ProjectFolderHintResolved {
  readonly path: string
  readonly reachable: boolean
}
