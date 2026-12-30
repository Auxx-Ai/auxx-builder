/**
 * What the desktop platform needs of the building model: the design files' reader and writer and
 * the design library. Both are closed code, so the open platform holds this registration point and
 * the full app fills it before it makes the platform (`src/app/closed-parts/desktop.ts`). Without
 * it (Auxx PDF as its own app) a file holding a design is refused in plain words and nothing else
 * changes.
 */
import type { AssetStore } from '../../persistence/asset-store'
import {
  type LibraryRepository,
  type LibraryStorage,
  PersistenceError,
  type StorageLike,
  type WriterLocks,
} from '../../persistence/library-store'
import type { PdfBodyStore } from '../../persistence/pdf-body-store'
import type { DesignLibraryStore } from '../platform'

/** A stored document as a file reads into the library. */
export interface ReadDesignFile {
  id: string
  revisionId: string
  /** Files the document names that the file lacked. */
  missing: number
}

/** The designs' `.auxx` files (`DesignFiles` in `document-codecs.ts`). */
export interface DesktopDesignFiles {
  /** The stored design `id` as an `.auxx` file, with its revision and name. */
  pack(id: string): Promise<{ bytes: Uint8Array; revisionId: string; name: string }>
  /** Reads a design's file into the library; `replace` overwrites that working copy instead. */
  read(bytes: Uint8Array, replace?: { id: string; baseRevisionId: string }): Promise<ReadDesignFile>
}

type RepositoryArguments = ConstructorParameters<typeof LibraryRepository>

export interface DesktopDesignParts {
  files(
    storage: LibraryStorage | StorageLike,
    locks: WriterLocks | null,
    pdfBodies: PdfBodyStore,
    assets: AssetStore,
  ): Promise<DesktopDesignFiles>
  library(
    storage: LibraryStorage | StorageLike,
    locks: WriterLocks | null,
    pdfBodies: PdfBodyStore,
    changes: RepositoryArguments[4],
    ownWrites: RepositoryArguments[5],
    lastOpen: RepositoryArguments[6],
  ): Promise<DesignLibraryStore>
}

let registered: DesktopDesignParts | null = null

/** Fills the registration point; null empties it (tests). */
export function registerDesktopDesignParts(parts: DesktopDesignParts | null): void {
  registered = parts
}

export const desktopDesignParts = (): DesktopDesignParts | null => registered

/** The refusal of a file whose document this app has no part for. */
export const unsupportedDocument = (kind: 'design' | 'other'): PersistenceError =>
  new PersistenceError(
    'invalid',
    kind === 'design'
      ? 'This file holds a building design. Auxx PDF opens PDFs and projects.'
      : 'This file holds a document that Auxx PDF does not open. It opens PDFs and projects.',
  )
