/**
 * The form field cache of the PDF app (`FORM-a`): each source file's AcroForm fields read once
 * (`readPdfFormFieldsInWorker`, in the annotations worker) when first asked for, and kept per
 * `source.assetId`, so every document and tab on one source shares them. Fields are derived from
 * the file and never saved; a document stores only its values (F3).
 *
 * - **Index:** the fields by name, and per page of the source (`sourceIndex`) the fields with a
 *   widget there and the widgets in the page's `/Annots` order (picking and Tab, F8).
 * - **Eviction:** more than `maxSources` sources drops the one used longest ago that is not
 *   pinned (`pin`: the open documents' sources) and aborts its reading (asked again, it is read
 *   again); `release` and `clear` do the same on request. A failed read stays `error` until it
 *   is released.
 * - **Hooks:** `usePdfFormFields` (a source's index, or null while loading or without a form) and
 *   `usePdfPageFormFields` (one page's widgets) re-render when the reading lands.
 *
 * Reading is injected (`read`), so the cache is tested without a worker; the app's cache over a
 * session's asset bytes is `sessionFormFieldCache`.
 */
import { useSyncExternalStore } from 'react'
import type { PdfFormField, PdfFormFields, PdfFormWidget } from '../../integrations/pdf'
import { fileFormCalculations } from './calculations'

export type { PdfFormField, PdfFormFields, PdfFormWidget } from '../../integrations/pdf'

/** One widget of a page with its field. */
export interface PdfPageFormWidget {
  field: PdfFormField
  widget: PdfFormWidget
}

/** A source's fields, indexed. */
export interface PdfFormFieldIndex {
  /** What the reader returned (`hasScripts`, `isXfa`, `encrypted` for F11). */
  form: PdfFormFields
  /** Whether the source has any field. */
  hasFields: boolean
  /** Fields by full name. */
  byName: ReadonlyMap<string, PdfFormField>
  /**
   * The file's calculations Auxx runs (form authoring FA26, `fileFormCalculations`): field name →
   * formula; those fields are read-only in fill and show computed values.
   */
  calculations?: ReadonlyMap<string, string>
  /**
   * Fields with a widget on the page (`sourceIndex`), in field order; empty for none. An owned
   * form's index (`owned-fill-index.ts`) reads the document page `pageId` instead.
   */
  pageFields(sourceIndex: number, pageId?: string): readonly PdfFormField[]
  /** The page's widgets with their fields, in the page's `/Annots` (Tab) order; empty for none. */
  pageWidgets(sourceIndex: number, pageId?: string): readonly PdfPageFormWidget[]
}

export type PdfFormFieldState =
  | { status: 'loading' }
  | { status: 'ready'; index: PdfFormFieldIndex }
  | { status: 'error'; message: string }

export interface PdfFormFieldCacheOptions {
  /** Reads a source's fields; rejects when `signal` aborts. */
  read(assetId: string, signal: AbortSignal): Promise<PdfFormFields>
  /** Sources kept at most; default 8. */
  maxSources?: number
}

export interface PdfFormFieldCache {
  /** The source's state now (the same object until it changes); starts the reading. */
  state(assetId: string): PdfFormFieldState
  /** The source's index; rejects on a failed read or abort. */
  load(assetId: string): Promise<PdfFormFieldIndex>
  /** Forgets a source and aborts its reading. */
  release(assetId: string): void
  /**
   * The sources in use (the open documents'): never evicted, however many, so asking for each of
   * them in turn cannot evict and re-read the others forever. Replaces the set given before.
   */
  pin(assetIds: Iterable<string>): void
  /** Called whenever a source's state changes. */
  subscribe(listener: () => void): () => void
  /** Aborts everything and forgets every source. */
  clear(): void
}

/** Refusal shown when a source's fields could not be read. */
export const PDF_FORM_FIELDS_ERROR = 'The form fields of this PDF could not be read.'

const EMPTY: readonly never[] = Object.freeze([])
const LOADING: PdfFormFieldState = Object.freeze({ status: 'loading' })

/** The index over a reader's result. */
export function indexFormFields(form: PdfFormFields): PdfFormFieldIndex {
  const byName = new Map<string, PdfFormField>()
  const fieldsByPage = new Map<number, PdfFormField[]>()
  const widgetsByPage = new Map<number, PdfPageFormWidget[]>()
  for (const field of form.fields) {
    byName.set(field.name, field)
    for (const widget of field.widgets) {
      const fields = fieldsByPage.get(widget.sourceIndex) ?? []
      if (fields.at(-1) !== field) fields.push(field)
      fieldsByPage.set(widget.sourceIndex, fields)
      const widgets = widgetsByPage.get(widget.sourceIndex) ?? []
      widgets.push({ field, widget })
      widgetsByPage.set(widget.sourceIndex, widgets)
    }
  }
  for (const widgets of widgetsByPage.values())
    widgets.sort((a, b) => a.widget.annotIndex - b.widget.annotIndex)
  return {
    form,
    hasFields: form.fields.length > 0,
    byName,
    calculations: fileFormCalculations(form),
    pageFields: (sourceIndex) => fieldsByPage.get(sourceIndex) ?? EMPTY,
    pageWidgets: (sourceIndex) => widgetsByPage.get(sourceIndex) ?? EMPTY,
  }
}

function abortError(): Error {
  return new DOMException('The source left the form field cache.', 'AbortError')
}

interface SourceEntry {
  controller: AbortController
  promise: Promise<PdfFormFieldIndex>
  state: PdfFormFieldState
}

export function createFormFieldCache(options: PdfFormFieldCacheOptions): PdfFormFieldCache {
  const maxSources = Math.max(1, options.maxSources ?? 8)
  const sources = new Map<string, SourceEntry>()
  let pinned = new Set<string>()
  const listeners = new Set<() => void>()

  const notify = () => {
    for (const listener of [...listeners]) listener()
  }

  /** Forgets a source; `quiet` while a state is being read (eviction may run in a render). */
  const drop = (assetId: string, quiet = false) => {
    const entry = sources.get(assetId)
    if (!entry) return
    sources.delete(assetId)
    entry.controller.abort()
    if (!quiet) notify()
  }

  /** Drops the least recently used unpinned sources beyond `maxSources` (never `asked`). */
  const evict = (asked?: string) => {
    let over = sources.size - maxSources
    for (const assetId of [...sources.keys()]) {
      if (over <= 0) return
      if (pinned.has(assetId) || assetId === asked) continue
      drop(assetId, true)
      over -= 1
    }
  }

  const entryFor = (assetId: string): SourceEntry => {
    let entry = sources.get(assetId)
    if (entry) {
      // Most recently used last.
      sources.delete(assetId)
      sources.set(assetId, entry)
      return entry
    }
    const controller = new AbortController()
    const created: SourceEntry = {
      controller,
      state: LOADING,
      promise: options.read(assetId, controller.signal).then(
        (form) => {
          if (controller.signal.aborted) throw abortError()
          const index = indexFormFields(form)
          created.state = { status: 'ready', index }
          if (sources.get(assetId) === created) notify()
          return index
        },
        (error: unknown) => {
          if (controller.signal.aborted) throw abortError()
          created.state = {
            status: 'error',
            message:
              error instanceof Error && error.message ? error.message : PDF_FORM_FIELDS_ERROR,
          }
          if (sources.get(assetId) === created) notify()
          throw error
        },
      ),
    }
    // A rejection is reported through `state`; `load` callers see it themselves.
    created.promise.catch(() => {})
    entry = created
    sources.set(assetId, entry)
    evict(assetId)
    return entry
  }

  return {
    state: (assetId) => entryFor(assetId).state,
    load: (assetId) => entryFor(assetId).promise,
    release: (assetId) => drop(assetId),
    pin(assetIds) {
      pinned = new Set(assetIds)
      evict()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    clear() {
      for (const assetId of [...sources.keys()]) drop(assetId)
    },
  }
}

/** What the app's cache needs of a session: a source's bytes by asset id. */
export interface PdfFormFieldBytes {
  assetBytes(assetId: string): Promise<Uint8Array | null>
}

/**
 * The cache over a session's asset bytes, read in the annotations worker (a copy of the bytes is
 * transferred; the session keeps its own).
 */
export function createSessionFormFieldCache(
  session: PdfFormFieldBytes,
  options: Omit<PdfFormFieldCacheOptions, 'read'> = {},
): PdfFormFieldCache {
  return createFormFieldCache({
    ...options,
    read: async (assetId, signal) => {
      const bytes = await session.assetBytes(assetId)
      if (signal.aborted) throw abortError()
      if (!bytes) throw new Error(PDF_FORM_FIELDS_ERROR)
      const { readPdfFormFieldsInWorker } = await import(
        '../../integrations/pdf/annotations-worker'
      )
      return readPdfFormFieldsInWorker(bytes.slice(), { signal })
    },
  })
}

const sessionCaches = new WeakMap<object, PdfFormFieldCache>()

/** The form field cache of a session, made on first use (one per session). */
export function sessionFormFieldCache(session: PdfFormFieldBytes): PdfFormFieldCache {
  let cache = sessionCaches.get(session)
  if (!cache) {
    cache = createSessionFormFieldCache(session)
    sessionCaches.set(session, cache)
  }
  return cache
}

/** Aborts a session's readings and forgets its sources (the session closed). */
export function releaseSessionFormFields(session: object): void {
  sessionCaches.get(session)?.clear()
  sessionCaches.delete(session)
}

const noSubscribe = () => () => {}
const noState = (): PdfFormFieldState | null => null

/** The source's state (null without a cache or asset), re-rendering when it changes. */
export function usePdfFormFieldState(
  cache: PdfFormFieldCache | null | undefined,
  assetId: string | null | undefined,
): PdfFormFieldState | null {
  // Reading the state starts the reading (again after an eviction or a release).
  return useSyncExternalStore(
    cache ? cache.subscribe : noSubscribe,
    cache && assetId ? () => cache.state(assetId) : noState,
  )
}

/** The source's fields, or null while loading, on an error, or without a cache or asset. */
export function usePdfFormFields(
  cache: PdfFormFieldCache | null | undefined,
  assetId: string | null | undefined,
): PdfFormFieldIndex | null {
  const state = usePdfFormFieldState(cache, assetId)
  return state?.status === 'ready' ? state.index : null
}

/** One page's widgets with their fields (`sourceIndex` of the source), in `/Annots` order. */
export function usePdfPageFormFields(
  cache: PdfFormFieldCache | null | undefined,
  assetId: string | null | undefined,
  sourceIndex: number,
): readonly PdfPageFormWidget[] {
  return usePdfFormFields(cache, assetId)?.pageWidgets(sourceIndex) ?? EMPTY
}
