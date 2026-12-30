/**
 * The PDF app's templates: the library's templates read, validated in full and kept for React and
 * for the synchronous readers (the default for new PDFs at session start), with the edits the
 * dialogs make (create, update sections, rename, duplicate, Trash, default for new PDFs) and
 * `.auxx` import and export. Every write goes to the library (one per edit) and reloads the list;
 * another tab's write reloads it through `library.subscribe`.
 *
 * The first `load` moves the Tool Chest's condition templates into the library (`move.ts`).
 */
import { useEffect, useSyncExternalStore } from 'react'
import { type AuxxAsset, readTemplateAuxx, writeTemplateAuxx } from '../../persistence/auxx-format'
import { PersistenceError } from '../../persistence/library-store'
import type { LibraryStore } from '../../platform/platform'
import {
  createPdfTemplate,
  type PdfTemplateDocument,
  type PdfTemplateSections,
  readTemplateDocument,
  templateDocumentErrors,
  updateTemplateSections,
} from './model'
import { type LegacyTemplateStorage, moveLegacyConditionTemplates } from './move'
import { isStarterTemplateId, STARTER_TEMPLATES } from './starters'

/** What the template store needs of the library. */
export type PdfTemplateLibrary = Pick<
  LibraryStore,
  | 'ready'
  | 'writable'
  | 'subscribe'
  | 'saveTemplate'
  | 'addTemplates'
  | 'readTemplate'
  | 'readTemplates'
  | 'duplicateTemplate'
  | 'setDefaultTemplate'
  | 'renameDocument'
  | 'trash'
>

/** The templates as last read. */
export interface PdfTemplateList {
  /** False until the first read finished. */
  loaded: boolean
  /** Valid templates outside Trash, in library order. */
  templates: readonly PdfTemplateDocument[]
  /** The built-in starter templates (`starters.ts`): read-only, never in the library. */
  starters: readonly PdfTemplateDocument[]
  /** Stored templates this build refuses (a newer version, invalid sections): not offered. */
  unreadable: number
  /** The default for new PDFs, when it is one of `templates`. */
  defaultId: string | null
  /** Why the last read failed, or null. */
  error: string | null
}

const EMPTY: PdfTemplateList = {
  loaded: false,
  templates: [],
  starters: STARTER_TEMPLATES,
  unreadable: 0,
  defaultId: null,
  error: null,
}

/** The asset store as templates use it (the session's `putAsset`, `assetBytes`). */
export interface PdfTemplateAssets {
  put(bytes: Uint8Array, mime: string): Promise<unknown>
  bytes(assetId: string): Promise<{ bytes: Uint8Array; mime: string } | null>
}

const message = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback

/** A template validated in full, or the `PersistenceError` that refuses it. */
function checked(document: PdfTemplateDocument): PdfTemplateDocument {
  const errors = templateDocumentErrors(document)
  if (errors.length) throw new PersistenceError('invalid', errors[0])
  return document
}

export class PdfTemplateStore {
  private list: PdfTemplateList = EMPTY
  private readonly listeners = new Set<() => void>()
  private loading: Promise<PdfTemplateList> | null = null
  private moved = false
  private unsubscribe: (() => void) | null = null

  /** Stops following other tabs' writes (tests). */
  dispose(): void {
    this.unsubscribe?.()
    this.unsubscribe = null
  }

  constructor(
    private readonly library: PdfTemplateLibrary,
    private readonly options: {
      /** `localStorage` with the Tool Chest and takeoff preference (the move); null: no move. */
      legacy?: LegacyTemplateStorage | null
      locks?: { request<T>(name: string, callback: () => Promise<T>): Promise<T> } | null
    } = {},
  ) {}

  get = (): PdfTemplateList => this.list

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private set(next: PdfTemplateList) {
    this.list = next
    for (const listener of this.listeners) listener()
  }

  /** Reads the templates (the first time after the move); concurrent calls share one read. */
  load(): Promise<PdfTemplateList> {
    this.loading ??= this.read().finally(() => {
      this.loading = null
    })
    return this.loading
  }

  /** Reads again (another tab's write). */
  reload(): Promise<PdfTemplateList> {
    return this.loading ? this.loading.then(() => this.load()) : this.load()
  }

  private async read(): Promise<PdfTemplateList> {
    try {
      await this.library.ready
      if (!this.moved) {
        this.moved = true
        // From the first read on, another tab's write reads the templates again.
        this.unsubscribe = this.library.subscribe(() => void this.reload())
        if (this.options.legacy !== undefined)
          await moveLegacyConditionTemplates({
            library: this.library,
            storage: this.options.legacy,
            locks: this.options.locks ?? null,
          })
      }
      const stored = await this.library.readTemplates()
      const templates: PdfTemplateDocument[] = []
      for (const document of stored.templates) {
        const read = readTemplateDocument(document)
        if (read.status === 'read') templates.push(read.document)
      }
      const defaultId = templates.some((t) => t.documentId === stored.defaultId)
        ? stored.defaultId
        : null
      this.set({
        loaded: true,
        templates,
        starters: this.list.starters,
        unreadable: stored.templates.length - templates.length,
        defaultId,
        error: null,
      })
    } catch (error) {
      this.set({ ...this.list, loaded: true, error: message(error, 'Templates are unavailable.') })
    }
    return this.list
  }

  /** The template `id` as last read, or the starter `id`, or null. */
  template(id: string): PdfTemplateDocument | null {
    return (
      this.list.templates.find((template) => template.documentId === id) ??
      this.list.starters.find((template) => template.documentId === id) ??
      null
    )
  }

  /** The default for new PDFs as last read, or null. */
  defaultTemplate(): PdfTemplateDocument | null {
    return this.list.defaultId ? this.template(this.list.defaultId) : null
  }

  /** A new template of `sections` (validated in full), saved; returns it. */
  async create(options: {
    name: string
    description?: string
    sections: PdfTemplateSections
  }): Promise<PdfTemplateDocument> {
    const document = checked(createPdfTemplate(options))
    await this.library.saveTemplate(document, null)
    await this.load()
    return document
  }

  /**
   * Update template…: the sections given replace the template's own, the others stay (one new
   * revision). Read from the library first, so another tab's newer revision is updated, not lost.
   */
  async updateSections(
    id: string,
    sections: PdfTemplateSections,
    options: { description?: string } = {},
  ): Promise<PdfTemplateDocument> {
    const read = readTemplateDocument(await this.library.readTemplate(id))
    if (read.status === 'refused') throw new PersistenceError(read.code, read.errors[0])
    const next = checked(updateTemplateSections(read.document, sections, options))
    await this.library.saveTemplate(next, read.document.revisionId)
    await this.load()
    return next
  }

  async rename(id: string, name: string): Promise<void> {
    const current = await this.library.readTemplate(id)
    await this.library.renameDocument(id, name, current.revisionId)
    await this.load()
  }

  /** A copy (“<name> copy” unless `name`); returns it. */
  async duplicate(id: string, name?: string): Promise<PdfTemplateDocument> {
    const copy = await this.library.duplicateTemplate(id, name)
    await this.load()
    return copy as PdfTemplateDocument
  }

  /** Moves the template to Trash (it stops being the default). */
  async trash(id: string): Promise<void> {
    const current = await this.library.readTemplate(id)
    await this.library.trash(id, current.revisionId)
    await this.load()
  }

  /**
   * Marks `id` the default for new PDFs, or none (null). A starter is copied into the library
   * first (the library's default is one of its own templates) and the copy becomes the default.
   */
  async setDefault(id: string | null): Promise<void> {
    const target =
      id !== null && isStarterTemplateId(id) ? (await this.copyStarter(id)).documentId : id
    await this.library.setDefaultTemplate(target)
    await this.load()
  }

  /** Copy to my templates: the starter `id` saved in the library as an ordinary template. */
  async copyStarter(id: string): Promise<PdfTemplateDocument> {
    const starter = this.list.starters.find((template) => template.documentId === id)
    if (!starter) throw new PersistenceError('missing', 'This starter template does not exist.')
    return this.create({
      name: starter.name,
      ...(starter.description ? { description: starter.description } : {}),
      sections: structuredClone(starter.sections),
    })
  }

  /**
   * Imports a template's `.auxx` (format 4): the sections validated in full, its files put in the
   * asset store, then saved (under a new id when the library has one of its id). Returns it and how
   * many of its files were missing.
   */
  async importAuxx(
    bytes: Uint8Array,
    assets: Pick<PdfTemplateAssets, 'put'>,
  ): Promise<{ template: PdfTemplateDocument; missing: number }> {
    const content = await readTemplateAuxx(bytes)
    const read = readTemplateDocument(content.document)
    if (read.status === 'refused') throw new PersistenceError(read.code, read.errors[0])
    let document = read.document
    for (const asset of content.assets) await assets.put(asset.bytes, asset.mime).catch(() => {})
    try {
      await this.library.saveTemplate(document, null)
    } catch (error) {
      // Its id is taken (this template imported before, or another document): a new id.
      if (!(error instanceof PersistenceError) || !['conflict', 'invalid'].includes(error.code))
        throw error
      document = {
        ...document,
        documentId: globalThis.crypto.randomUUID(),
        revisionId: globalThis.crypto.randomUUID(),
        parentRevisionId: null,
      }
      await this.library.saveTemplate(document, null)
    }
    await this.load()
    return { template: document, missing: content.missing.length }
  }

  /** The `.auxx` of template `id` with the files it names that the asset store has. */
  async exportAuxx(id: string, assets: Pick<PdfTemplateAssets, 'bytes'>): Promise<Uint8Array> {
    const read = readTemplateDocument(await this.library.readTemplate(id))
    if (read.status === 'refused') throw new PersistenceError(read.code, read.errors[0])
    const files: AuxxAsset[] = []
    for (const assetId of read.document.assetIds ?? []) {
      const file = await assets.bytes(assetId).catch(() => null)
      if (file) files.push({ id: assetId, mime: file.mime, bytes: file.bytes })
    }
    return writeTemplateAuxx(read.document, files)
  }
}

const stores = new WeakMap<object, PdfTemplateStore>()

/** The app's template store over `library`, with the move from this browser's storage. */
export function pdfTemplateStore(library: PdfTemplateLibrary): PdfTemplateStore {
  let store = stores.get(library)
  if (!store) {
    let legacy: LegacyTemplateStorage | null = null
    try {
      legacy = typeof localStorage === 'undefined' ? null : localStorage
    } catch {
      legacy = null
    }
    const locks =
      typeof navigator !== 'undefined' && navigator.locks
        ? (navigator.locks as { request<T>(n: string, c: () => Promise<T>): Promise<T> })
        : null
    store = new PdfTemplateStore(library, { legacy, locks })
    stores.set(library, store)
  }
  return store
}

/** The templates for React (re-renders on every change; the first render starts the read). */
export function usePdfTemplates(store: PdfTemplateStore): PdfTemplateList {
  const list = useSyncExternalStore(store.subscribe, store.get, store.get)
  useEffect(() => {
    if (!store.get().loaded) void store.load()
  }, [store])
  return list
}
