/**
 * What the PDF agent tools need beyond the open document's history: the session's asynchronous work
 * (adding pages to the source file, the asset store), the library (other PDFs, templates) and the
 * export. The app lends them (`./app-services.ts`) through `PdfAgentHost.services()`; tests lend
 * fakes. Every edit still goes through the document's history as one undo step.
 */
import type { PdfExportMode } from '../export/options'
import type { PdfFormFieldIndex } from '../forms/field-cache'
import type { PdfDocument } from '../model/document'
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfImageCodec } from '../tools/image/import-image'
import type { PdfPageAddition } from '../session/page-files'
import type { PdfTemplateDocument, PdfTemplateSections } from '../template/model'

/** What adding pages came to: the new pages' ids in order, or the app's refusal. */
export type PdfAgentAddPagesOutcome =
  | { ok: true; pageIds: string[] }
  | { ok: false; reason: string }

/** A stored PDF of the library (not trashed). */
export interface PdfAgentLibraryEntry {
  id: string
  name: string
}

/** What an export wrote: where (desktop) or the downloaded name (web). */
export interface PdfAgentExportOutcome {
  fileName: string
  /** The file's path on desktop; absent on the web (a download). */
  path?: string
  pages: number
  byteLength: number
}

export interface PdfAgentServices {
  /**
   * Appends `additions` to a copy of the open PDF's source and inserts the new pages at `index`
   * of the page order in one undo step named `label` (the session's `addPages`).
   */
  addPages(request: {
    additions: readonly PdfPageAddition[]
    labels: readonly (string | null)[]
    index: number
    label: string
    /**
     * More of the same undo step after the pages are in (`import_images`: the images and their
     * captions on the new pages), given the new pages' ids in order.
     */
    andThen?: (pageIds: readonly string[]) => HistoryMutation<PdfDocument>
  }): Promise<PdfAgentAddPagesOutcome>
  /** The library's PDF documents (not trashed). */
  libraryPdfs(): Promise<PdfAgentLibraryEntry[]>
  /** A library PDF's document and the bytes of its source file, or why not. */
  libraryPdf(
    id: string,
  ): Promise<{ document: PdfDocument; bytes: Uint8Array } | { refusal: string }>
  /** Stores a file in the asset store; its id (SHA-256 hex). */
  putAsset(bytes: Uint8Array, mime: string): Promise<string>
  /** The templates offered by Apply template…: the library's and the built-in starters. */
  templates(): Promise<{ templates: PdfTemplateDocument[]; starterIds: ReadonlySet<string> }>
  /**
   * Saves a new template of `sections` in the library, as Save as template… does (validated in
   * full; names may repeat). Rejects with the reason to show.
   */
  saveTemplate(request: {
    name: string
    description?: string
    sections: PdfTemplateSections
  }): Promise<PdfTemplateDocument>
  /**
   * Exports the open PDF as File › Export PDF does and saves it: a download on the web; on
   * desktop beside the open document's file (or in the Save in folder) under a free numbered
   * name, without a dialog (decision 3). Rejects with the reason to show.
   */
  exportPdf(options: {
    mode: Exclude<PdfExportMode, 'none'>
    pageIds?: readonly string[]
    includeAuxxData?: boolean
  }): Promise<PdfAgentExportOutcome>
  /**
   * The open PDF's file fields (the form field cache's index of its source; null: the file has no
   * form), for the form tools on a form not yet adopted. Absent: those tools refuse rather than
   * adopt a form they cannot read.
   */
  formFields?(): Promise<PdfFormFieldIndex | null>
  /**
   * Decoding and encoding for `importImageFile` (HEIC, WebP and the like converted, a turned photo
   * set upright, a large one reduced). Absent: PNG and upright JPEG only, others refused by name.
   */
  imageCodec?(): PdfImageCodec
  /**
   * An image an agent names by absolute path, read on this device only inside a folder the user
   * granted (the desktop app's main process). Absent: paths are refused (the web, the cloud).
   * Rejects with the reason, naming the setting.
   */
  readImagePath?(path: string): Promise<{ fileName: string; bytes: Uint8Array; modifiedAt: string }>
  /** The image files directly in a granted folder, by name. Absent with `readImagePath`. */
  listImageFolder?(
    folder: string,
  ): Promise<{ path: string; fileName: string; modifiedAt: string; size: number }[]>
  /** A stored file's bytes by asset id (`place_image { assetId }`, `find_assets`). */
  assetBytes?(assetId: string): Promise<Uint8Array | null>
  /**
   * An image the Auxx cloud fetched by URL for this call and stored in workspace `orgId`'s blobs
   * (`blob` in `place_image` and `import_images`' files; `server/agent/image-urls.ts`), downloaded
   * through this host's own session (null: not stored there). Absent: such calls are refused (no
   * cloud session). The tool checks the size and the SHA-256.
   */
  cloudImage?(ref: { orgId: string; sha256: string }): Promise<Uint8Array | null>
}
