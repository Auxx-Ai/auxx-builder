/**
 * The rules of the window's file drop layer: what a file is, which target takes which dropped file,
 * what the overlay says while dragging, and the enter/leave count that tells when a drag left the
 * window. Pure: the layer (`src/shell/ui/file-drop/`) and the tests read them.
 *
 * While dragging, browsers expose the files' MIME types only (`dataTransfer.items[i].type`), not
 * their names: the overlay guesses from those, and the drop decides from the names.
 */
import { featureFlag } from '../../config/feature-flags'

/**
 * What a dropped file is to the apps: a document file, a PDF, an image, or a takeoff program's
 * project (an On-Screen Takeoff `.mdb`), which the PDF app imports, or a delimited text file of
 * points (`.csv`, `.tsv`, `.xyz`, `.pnezd`, `.pts`), which the design canvas offers as a toposolid,
 * or a Revit project (`.rvt`), which the design canvas opens in Import Revit file, or a Revit
 * family (`.rfa`), which it opens in Import Revit family, or an AutoCAD drawing (`.dwg`), which the
 * design canvas opens in Import CAD.
 */
export type FileDropKind =
  | 'auxx'
  | 'pdf'
  | 'image'
  | 'takeoff'
  | 'csv'
  | 'rvt'
  | 'rfa'
  | 'dwg'
  /** An IFC building (`.ifc`, `.ifczip`), only while `ifcImport` is on. */
  | 'ifc'
  /** A plain text file: only a Revit type catalog beside its `.rfa` is taken (DFE2). */
  | 'txt'

/**
 * The extensions of takeoff projects, by name only: the shell reads no import source
 * (`shell-only-shared`), so this list follows the takeoff sources' (`TAKEOFF_SOURCES` in
 * `src/import/takeoff-sources.ts`; a test keeps them equal). The PDF app's import detects the
 * content.
 */
export const TAKEOFF_PROJECT_EXTENSIONS: readonly string[] = ['.mdb']

/** MIME types systems give an Access database. */
const TAKEOFF_TYPES = new Set([
  'application/x-msaccess',
  'application/msaccess',
  'application/vnd.ms-access',
  'application/mdb',
  'application/x-mdb',
])

/** A file as far as the rules read it. */
export interface DroppedFileInfo {
  name: string
  type: string
  /**
   * Where a file of a dropped folder lies in the drop, `/`-separated with its own name last
   * (`Site/xrefs/base.dwg`, or `/Site/xrefs/base.dwg` as `FileSystemEntry.fullPath` gives it), as
   * `ImportFile.path` in `src/import/contract.ts`. Absent for a file dropped on its own. A folder picker's files carry it as `webkitRelativePath` instead.
   */
  path?: string
  webkitRelativePath?: string
}

/** A path on a disk rather than in the drop: a drive (`C:\x`) or a network share (`\\host`). */
const DISK_PATH = /^(?:[a-z]:|\\\\)/i

/**
 * The path of `file` within its drop or picked folder (`DroppedFileInfo.path`, a leading `/` being
 * the drop's root as in `FileSystemEntry.fullPath`, else the folder picker's `webkitRelativePath`),
 * `/`-separated; the file's name alone when it came by itself or the path names a disk.
 */
export function droppedFilePath(file: DroppedFileInfo): string {
  for (const path of [file.path, file.webkitRelativePath]) {
    if (!path || DISK_PATH.test(path)) continue
    const parts = path.split(/[\\/]+/).filter((part) => part && part !== '.')
    if (parts.length) return parts.join('/')
  }
  return file.name
}

/** Delimited text of survey points, by name or type. */
const POINTS_NAME = /\.(csv|tsv|xyz|pnezd|pts)$/i
const POINTS_TYPES = new Set(['text/csv', 'text/tab-separated-values'])

/**
 * MIME types systems give a `.dwg` (most give none). By name only otherwise: the shell reads no
 * import source, so this follows `CAD_FILE_TYPES` in `src/ui/cad-import/cad-underlay-import.ts`.
 */
const DWG_TYPES = new Set([
  'image/vnd.dwg',
  'image/x-dwg',
  'application/acad',
  'application/x-acad',
  'application/autocad_dwg',
  'application/dwg',
  'application/x-dwg',
  'application/x-autocad',
])

const IMAGE_NAME = /\.(png|jpe?g|webp|gif|bmp|avif|heic|heif|svg|tiff?)$/i

/** What `file` is by its name (then its type), or null for a file no app takes. */
export function fileDropKind(file: DroppedFileInfo): FileDropKind | null {
  const name = file.name.toLowerCase()
  const type = file.type.trim().toLowerCase()
  if (name.endsWith('.auxx')) return 'auxx'
  if (name.endsWith('.pdf') || type === 'application/pdf') return 'pdf'
  // Before images: some systems type a drawing `image/vnd.dwg`.
  if (name.endsWith('.dwg') || DWG_TYPES.has(type)) return 'dwg'
  if (type.startsWith('image/') || IMAGE_NAME.test(name)) return 'image'
  if (TAKEOFF_PROJECT_EXTENSIONS.some((extension) => name.endsWith(extension))) return 'takeoff'
  if (POINTS_NAME.test(name) || POINTS_TYPES.has(type)) return 'csv'
  if (name.endsWith('.rvt') || name.endsWith('.rte')) return 'rvt'
  if (name.endsWith('.rfa')) return 'rfa'
  if (/\.ifc(zip)?$/.test(name) && featureFlag('ifcImport')) return 'ifc'
  if (name.endsWith('.txt')) return 'txt'
  return null
}

/** Whether a drag carries files from the system (internal drags carry other types only). */
export const carriesFiles = (types: readonly string[] | DOMStringList | null | undefined) =>
  !!types && Array.from(types as ArrayLike<string>).includes('Files')

/**
 * What one dragged item probably is, from its MIME type: an `.auxx`, a PDF, a drawing (`.dwg`'s
 * types), an image, a takeoff project (an Access database's types), `unknown` (no type, a zip or plain bytes: an `.auxx` reads so on most
 * systems, an `.mdb` on some) or `other` (a type no app takes).
 */
export type DragItemGuess = FileDropKind | 'unknown' | 'other'

/**
 * MIME types an `.auxx` reads as: the type the desktop app declares for the extension (macOS maps
 * its `ai.auxx.document` UTI to it, so a browser on a Mac with the app installed reports it while
 * dragging; `desktop/electron-builder.config.ts`) and the type the app writes on its own files.
 */
const AUXX_TYPES = new Set(['application/x-auxx', 'application/vnd.auxx.design+zip'])

const UNKNOWN_TYPES = new Set([
  '',
  'application/zip',
  'application/x-zip-compressed',
  'application/octet-stream',
])

export function guessDragItem(type: string): DragItemGuess {
  const normalized = type.trim().toLowerCase()
  if (normalized === 'application/pdf') return 'pdf'
  if (AUXX_TYPES.has(normalized)) return 'auxx'
  if (DWG_TYPES.has(normalized)) return 'dwg'
  if (normalized.startsWith('image/')) return 'image'
  if (TAKEOFF_TYPES.has(normalized)) return 'takeoff'
  if (POINTS_TYPES.has(normalized)) return 'csv'
  if (UNKNOWN_TYPES.has(normalized)) return 'unknown'
  return 'other'
}

/** The guesses of a drag's file items, one per file (empty when the browser lists none). */
export type DragGuess = readonly DragItemGuess[]

export const guessDrag = (types: readonly string[]): DragGuess => types.map(guessDragItem)

/**
 * Whether a target taking `accepts` may take something of the drag: an item of a kind it takes,
 * an unknown item where it takes a kind browsers list without a type (`.auxx`, takeoff files,
 * Revit projects and families, AutoCAD drawings), or any drag the browser lists no items for.
 */
/** Kinds a browser lists with no or an unknown type while dragging. */
const UNTYPED_KINDS: ReadonlySet<FileDropKind> = new Set([
  'auxx',
  'takeoff',
  'rvt',
  'rfa',
  'dwg',
  'ifc',
])

export function dragMayFit(accepts: readonly FileDropKind[], guess: DragGuess): boolean {
  if (!guess.length) return true
  return guess.some(
    (item) =>
      (item !== 'unknown' && item !== 'other' && accepts.includes(item)) ||
      (item === 'unknown' && accepts.some((kind) => UNTYPED_KINDS.has(kind))),
  )
}

/** A target as the rules see it: the kinds it takes. */
export interface DropTargetRule {
  accepts: readonly FileDropKind[]
}

/** Which files go where: `byTarget[i]` to `chain[i]`, `fallback` to the app, `refused` to no one. */
export interface DropAssignment<F extends DroppedFileInfo> {
  byTarget: F[][]
  fallback: F[]
  refused: F[]
}

/**
 * Splits a drop: the targets under the pointer, innermost first, each take the files left of the
 * kinds they accept; the app's default takes what is left of its kinds; the rest is refused.
 */
export function assignDrop<F extends DroppedFileInfo>(
  files: readonly F[],
  chain: readonly DropTargetRule[],
  fallback: DropTargetRule | null,
): DropAssignment<F> {
  const byTarget: F[][] = chain.map(() => [])
  const left: F[] = []
  for (const file of files) {
    const kind = fileDropKind(file)
    const at = kind ? chain.findIndex((target) => target.accepts.includes(kind)) : -1
    if (at >= 0) byTarget[at].push(file)
    else left.push(file)
  }
  const fallbackFiles: F[] = []
  const refused: F[] = []
  for (const file of left) {
    const kind = fileDropKind(file)
    if (kind && fallback?.accepts.includes(kind)) fallbackFiles.push(file)
    else refused.push(file)
  }
  return { byTarget, fallback: fallbackFiles, refused }
}

/** "a", "a and b", "a, b and c". */
export function listNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/**
 * The one toast of refused files: "Can't open report.docx and notes.txt", with the reason of the
 * target that refused them when it gives one ("…: Drop PDFs to add them as drawings").
 */
export const refusedMessage = (files: readonly DroppedFileInfo[], reason?: string | null) =>
  `Can't open ${listNames(files.map((file) => file.name))}${reason ? `: ${reason}` : ''}`

/** Dropped files read as a drag's guess (by name), for a target's refusal reason at drop time. */
export const guessOfFiles = (files: readonly DroppedFileInfo[]): DragGuess =>
  files.map((file) => fileDropKind(file) ?? 'other')

/** The overlay's text over no target that takes the drag. */
export const REFUSED_LABEL = "Can't open this file here"

/**
 * The action a drag outside every target would take, from the drag's guess: "Open PDF", "Open 3
 * PDFs", "Open file", "Open 2 files"; `images` names what images do in the app.
 */
export function openLabel(guess: DragGuess, images = 'Open as new PDF'): string {
  const count = guess.length
  if (count && guess.every((item) => item === 'pdf'))
    return count === 1 ? 'Open PDF' : `Open ${count} PDFs`
  if (count && guess.every((item) => item === 'image')) return images
  if (count && guess.every((item) => item === 'takeoff')) return 'Import takeoff project'
  if (count === 1 && guess[0] === 'dwg') return 'Import CAD file'
  return count > 1 ? `Open ${count} files` : 'Open file'
}

/** The card's text for an action label: "Open PDF" reads "Drop to open PDF". */
export function dropCardText(label: string): string {
  if (/^(drop|can't|cannot)\b/i.test(label)) return label
  return `Drop to ${label.charAt(0).toLowerCase()}${label.slice(1)}`
}

/**
 * The enter/leave count of a drag over the window: browsers fire `dragenter` and `dragleave` per
 * element, so the drag is over the window while more were entered than left. A `dragleave` out of
 * the window (no element entered next, the point outside) ends it at once, for browsers that miss a
 * leave.
 */
export class DragDepth {
  private depth = 0

  /** True when this enter starts the drag over the window. */
  enter(): boolean {
    this.depth += 1
    return this.depth === 1
  }
  /** True when this leave ends it. */
  leave(leftWindow = false): boolean {
    if (this.depth === 0) return false
    this.depth = leftWindow ? 0 : this.depth - 1
    return this.depth === 0
  }
  reset(): void {
    this.depth = 0
  }
  get active(): boolean {
    return this.depth > 0
  }
}

/** Whether a `dragleave` at this point with no element entered next leaves the window. */
export const leavesWindow = (
  event: { clientX: number; clientY: number; relatedTarget: unknown },
  width: number,
  height: number,
) =>
  event.relatedTarget == null &&
  (event.clientX <= 0 || event.clientY <= 0 || event.clientX >= width || event.clientY >= height)
