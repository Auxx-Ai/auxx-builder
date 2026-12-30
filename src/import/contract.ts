/**
 * The import source contract, shared by every app (first written for cost data): what each
 * program's reader implements. A source detects the files it reads (cheaply, from their headers),
 * may ask the user questions (a sheet's column mapping, a bid), and reads the files into packages
 * of the product it names (`produces`): cost data packages for the Estimator, takeoff packages for
 * the PDF app. The package types belong to the apps; this folder names neither and imports only
 * itself, units and config (`pnpm boundaries`, `import-shared`).
 */

/** What a source's packages are: cost data (the Estimator) or a takeoff (the PDF app). */
export type ImportProduct = 'cost-data' | 'takeoff'

export interface ImportFile {
  name: string
  /** Folder path relative to the dropped folder, when a folder was dropped. */
  path?: string
  bytes: Uint8Array
  /**
   * The file's modification time (ms since 1970), from the drop or the picker. The registry's
   * `readSources` hands it to the app's package hook; sources need not read it.
   */
  lastModified?: number
}

/** What a source shows before it loads its reader: the registry's entry and the source agree. */
export interface ImportSourceInfo {
  /** `winest-est`, `table`; later `ost`, `winest-export`, `sage-estimating`, … */
  id: string
  /** `WinEst`, `Generic`. */
  vendor: string
  /** Shown in the dialog: "WinEst estimate (.est)". */
  label: string
  /** For the file picker's accept list, with the dot. */
  extensions: readonly string[]
  /** The package kind `read` writes. */
  produces: ImportProduct
}

export interface Detection {
  /** The files this source reads, by name, and how sure it is. */
  claims: { file: string; confidence: 'content' | 'extension' }[]
  /** Files this source recognizes and cannot read, with the reason (a legacy `.xls`). */
  refusals?: { file: string; reason: string }[]
  /** Shown in the dialog: "WinEst 15.6.121, 14 estimates". */
  summary?: string
}

/**
 * A choice the user makes before the packages are final; `default` is the source's guess. `M` is
 * the app's column mapping (the cost data `ImportMapping`); a product without one leaves it `never`.
 */
export type ImportQuestion<M = never> =
  /** The column mapping of one file's sheet (the table source). */
  | { id: string; kind: 'mapping'; file: string; label: string; default: M }
  | {
      id: string
      kind: 'choice'
      file?: string
      label: string
      options: readonly { value: string; label: string }[]
      default: string
    }
  | { id: string; kind: 'flag'; file?: string; label: string; default: boolean }

export type ImportAnswer<M = never> = M | string | boolean
/** Answers by question id; an unanswered question takes its default. */
export type ImportAnswers<M = never> = Readonly<Record<string, ImportAnswer<M>>>

/** A source writing packages `P`, asking mapping questions of `M` if any. */
export interface ImportSource<P, M = never> extends ImportSourceInfo {
  /** Which of the files this source reads, and how sure it is. Pure and fast: headers only. */
  detect(files: readonly ImportFile[]): Detection
  /** Choices the user makes before the package is final. */
  questions?(files: readonly ImportFile[]): ImportQuestion<M>[]
  /** One package per logical source document (one per `.est`; one per sheet file). Pure. */
  read(files: readonly ImportFile[], answers: ImportAnswers<M>): P[]
}

/** The file name's extension, lower case with the dot (`.est`), or empty. */
export const extensionOf = (name: string): string =>
  /\.[^./\\]+$/.exec(name)?.[0].toLowerCase() ?? ''
