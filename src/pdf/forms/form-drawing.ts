/**
 * The form values a reader draws, and which page images they make stale (`FORM-c`). One store per
 * open reader (`formDrawingOf`), shared by every view of it:
 *
 * - **Values:** `setFormValues` hands the open document's `records.formValues` to the reader
 *   (`PdfReader.setFormValues`), which draws them with pdf.js; `setEditingField` (FORM-e) leaves
 *   the field being edited out of the drawing while its editor covers it.
 * - **Revisions:** every change bumps the form revision of the pages that have a widget of a
 *   changed field (`setFields`: the source's field index, `field-cache.ts`), and only those; the
 *   page view's tile keys and the thumbnails carry the page's revision, so other pages keep their
 *   images. Before the fields are read, a change bumps every page.
 * - **Formats** (FA27): a text field with a format (its file's `/AA` calls) is drawn formatted
 *   (`displayFormValues`): the reader gets the text the field shows, the document keeps the value.
 * - **Subscribers** (`subscribe`, `usePdfFormRevisions`) hear each bump after the reader has the
 *   new values, so a redraw asks for images drawn with them.
 * - **Owned forms** (form authoring, FA18, `FA-b`): with `setOwnedForm`, the reader draws no
 *   widgets (it is opened on the drawing copy without them) and Auxx paints the fields over its
 *   images (`ownedPageDraws`, painted by the page view's tiles). Revisions are then per document
 *   page (`pageKey` names the page: two pages of one source page may hold different fields), and a
 *   change bumps the pages whose widgets, values or editing state changed.
 */
import { useCallback, useMemo, useSyncExternalStore } from 'react'
import type { PdfReader } from '../../integrations/pdf'
import { type PdfFormValue, type PdfFormValues, sameFormValue } from '../model/form'
import type { PdfOwnedForm } from '../model/owned-form'
import type { FormValueFormatter } from './appearance'
import type { FormPaintImage, PlacedFormDraw } from './appearance-paint'
import type { PdfFormFieldIndex } from './field-cache'
import { fieldFormat, formatFieldText } from './formats'
import { ownedFormPageDraws, ownedFormPageWidgets } from './owned-drawing'

/** A reader's form drawing. */
export interface PdfFormDrawing {
  /** The source's fields, which say the pages a field has widgets on; null while unknown. */
  setFields(fields: PdfFormFieldIndex | null): void
  /** The document's values (`records.formValues`); `undefined` for none. */
  setFormValues(values: PdfFormValues | undefined): void
  /** The field whose editor is open (its widgets are not drawn), or null. */
  setEditingField(name: string | null): void
  /** The document's owned form (`records.form`), or undefined while the form is the file's. */
  setOwnedForm(form: PdfOwnedForm | undefined): void
  /** FA27 (`FA-f`): how owned text fields show their values. */
  setFormatValue(formatValue: FormValueFormatter | undefined): void
  /**
   * FA35 (`FA-j`): per widget id, an owned widget's own value (page-dependent links,
   * `linkedWidgetValues`); null for none.
   */
  setWidgetValues(widgetValues: ReadonlyMap<string, PdfFormValue | null> | null): void
  /** The owned fields of page `pageId` to paint over its image; null while the form is the file's. */
  ownedPageDraws(pageId: string): PlacedFormDraw[] | null
  /**
   * Where buttons' images come from (FA28, `FA-k`: the session's asset bytes); null: none drawn.
   * A file decoded later bumps the pages of the buttons that show it.
   */
  setImageSource(source: PdfFormImageSource | null): void
  /** A button image decoded for painting (`paintFormDraws`' `images`); null while it loads. */
  buttonImage(assetId: string): FormPaintImage | null
  /** The form revision of page `sourceIndex`: 0 until a value of a field on it changes. */
  pageRevision(sourceIndex: number): number
  /**
   * The form part of a page image's key: '' while the file's values are drawn unchanged, else this
   * drawing's id and a revision; with an owned form, the id and a revision of the document page
   * `pageId` (none without it). The id keeps two readers of one file (same `fileKey`, other
   * values) apart in the shared tile cache.
   */
  pageKey(sourceIndex: number, pageId?: string): string
  /** Bumped by every change of any page's revision. */
  version(): number
  subscribe(listener: () => void): () => void
}

/** The bytes of an asset store file, or null when it is missing. */
export interface PdfFormImageSource {
  bytes(assetId: string): Promise<Uint8Array | null>
}

/** Decodes an image file for the canvas (injected in tests). */
export type FormImageDecoder = (bytes: Uint8Array) => Promise<FormPaintImage | null>

const decodeImage: FormImageDecoder = async (bytes) => {
  if (typeof createImageBitmap !== 'function') return null
  try {
    const bitmap = await createImageBitmap(new Blob([bytes.slice()]))
    return { source: bitmap, width: bitmap.width, height: bitmap.height }
  } catch {
    return null
  }
}

const NO_VALUES: PdfFormValues = Object.freeze({}) as PdfFormValues

/** The names whose value differs between `a` and `b` (set, changed or removed). */
export function changedFormFields(
  a: PdfFormValues | undefined,
  b: PdfFormValues | undefined,
): string[] {
  const before = a ?? NO_VALUES
  const after = b ?? NO_VALUES
  if (before === after) return []
  const out: string[] = []
  const differs = (x: PdfFormValue | undefined, y: PdfFormValue | undefined) =>
    x === undefined || y === undefined ? x !== y : !sameFormValue(x, y)
  for (const name of Object.keys(before))
    if (differs(before[name], Object.hasOwn(after, name) ? after[name] : undefined)) out.push(name)
  for (const name of Object.keys(after)) if (!Object.hasOwn(before, name)) out.push(name)
  return out
}

/**
 * The pages (`sourceIndex`) with a widget of any of `names`, or `'all'` without the fields. A name
 * the source does not have touches no page.
 */
export function formFieldPages(
  names: Iterable<string>,
  fields: PdfFormFieldIndex | null,
): Set<number> | 'all' {
  if (!fields) return 'all'
  const pages = new Set<number>()
  for (const name of names)
    for (const widget of fields.byName.get(name)?.widgets ?? []) pages.add(widget.sourceIndex)
  return pages
}

/**
 * `values` as drawn: a text field with a format shows its formatted text (FA27); the same object
 * when nothing changes.
 */
export function displayFormValues(
  values: PdfFormValues | undefined,
  fields: PdfFormFieldIndex | null,
): PdfFormValues | undefined {
  if (!values || !fields) return values
  let out: PdfFormValues | undefined
  for (const [name, value] of Object.entries(values)) {
    if (typeof value !== 'string') continue
    const field = fields.byName.get(name)
    const format = field?.kind === 'text' ? fieldFormat(field) : undefined
    if (!format) continue
    const shown = formatFieldText(format, value)
    if (shown === value) continue
    out ??= { ...values }
    out[name] = shown
  }
  return out ?? values
}

/** The id of the next form drawing: unique per drawing, so page keys never collide across readers. */
let nextDrawingId = 0

/** The form drawing over `target` (a reader, or a fake in tests). */
export function createFormDrawing(
  target: Pick<PdfReader, 'setFormValues' | 'setEditingField'>,
  decode: FormImageDecoder = decodeImage,
): PdfFormDrawing {
  const id = ++nextDrawingId
  let imageSource: PdfFormImageSource | null = null
  /** Decoded images by asset id; null: missing or unreadable; absent: not asked yet. */
  const images = new Map<string, FormPaintImage | null | 'loading'>()
  let fields: PdfFormFieldIndex | null = null
  let values: PdfFormValues | undefined
  let editing: string | null = null
  let owned: PdfOwnedForm | undefined
  let formatValue: FormValueFormatter | undefined
  let widgetValues: ReadonlyMap<string, PdfFormValue | null> | null = null
  /** The owned revision of every page, and per page. */
  let ownedAll = 0
  const ownedPages = new Map<string, number>()
  /** A counter shared by every bump, so revisions never repeat. */
  let counter = 0
  /** The revision of every page (a change before the fields were known). */
  let allPages = 0
  const pages = new Map<number, number>()
  const listeners = new Set<() => void>()

  const notify = () => {
    for (const listener of [...listeners]) listener()
  }
  /** Bumps owned pages: `'all'` or the given page ids. */
  const bumpOwned = (pageIds: Iterable<string> | 'all') => {
    const list = pageIds === 'all' ? null : [...pageIds]
    if (list && !list.length) return
    counter += 1
    if (!list) ownedAll = counter
    else for (const pageId of list) ownedPages.set(pageId, counter)
    notify()
  }
  /** The owned pages with a widget of any of `names`. */
  const ownedNamePages = (form: PdfOwnedForm, names: readonly string[]) => {
    const wanted = new Set(names)
    const pages = new Set<string>()
    for (const field of form.fields)
      if (wanted.has(field.name)) for (const widget of field.widgets) pages.add(widget.pageId)
    return pages
  }

  const bump = (names: readonly string[]) => {
    if (!names.length) return
    if (owned) {
      bumpOwned(ownedNamePages(owned, names))
      return
    }
    const touched = formFieldPages(names, fields)
    if (touched !== 'all' && touched.size === 0) return
    counter += 1
    if (touched === 'all') allPages = counter
    else for (const page of touched) pages.set(page, counter)
    notify()
  }

  return {
    setFields(next) {
      if (next === fields) return
      const before = displayFormValues(values, fields)
      fields = next
      const after = displayFormValues(values, fields)
      if (before === after) return
      // The fields' formats arrived after the values: draw them formatted.
      target.setFormValues(after)
      bump(changedFormFields(before, after))
    },
    setFormValues(next) {
      if (next === values) return
      const changed = changedFormFields(values, next)
      values = next
      target.setFormValues(displayFormValues(next, fields))
      bump(changed)
    },
    setEditingField(name) {
      if (name === editing) return
      const changed = [editing, name].filter((n): n is string => n !== null)
      editing = name
      target.setEditingField(name)
      bump(changed)
    },
    setOwnedForm(next) {
      if (next === owned) return
      const before = owned
      owned = next
      if (!before || !next) {
        bumpOwned('all')
        return
      }
      // The pages whose widgets (or their fields) are not the same objects in the same order.
      const a = ownedFormPageWidgets(before)
      const b = ownedFormPageWidgets(next)
      const changed = new Set<string>()
      for (const pageId of new Set([...a.keys(), ...b.keys()])) {
        const x = a.get(pageId) ?? []
        const y = b.get(pageId) ?? []
        if (
          x.length !== y.length ||
          x.some((entry, i) => entry.field !== y[i].field || entry.widget !== y[i].widget)
        )
          changed.add(pageId)
      }
      bumpOwned(changed)
    },
    setFormatValue(next) {
      if (next === formatValue) return
      formatValue = next
      if (owned) bumpOwned('all')
    },
    setWidgetValues(next) {
      if (next === widgetValues) return
      const before = widgetValues
      widgetValues = next
      if (!owned) return
      // The pages of the widgets whose own value changed.
      const changed = new Set<string>()
      for (const id of new Set([...(before?.keys() ?? []), ...(next?.keys() ?? [])])) {
        const x = before?.get(id)
        const y = next?.get(id)
        if (
          before?.has(id) !== next?.has(id) ||
          (x !== y && (x == null || y == null || !sameFormValue(x, y)))
        )
          changed.add(id)
      }
      if (!changed.size) return
      const pages = new Set<string>()
      for (const field of owned.fields)
        for (const widget of field.widgets) if (changed.has(widget.id)) pages.add(widget.pageId)
      bumpOwned(pages)
    },
    setImageSource(source) {
      if (source === imageSource) return
      imageSource = source
      images.clear()
      if (owned) bumpOwned(buttonImagePages(owned, null))
    },
    buttonImage(assetId) {
      const known = images.get(assetId)
      if (known !== undefined) return known === 'loading' ? null : known
      const source = imageSource
      if (!source) return null
      images.set(assetId, 'loading')
      void source
        .bytes(assetId)
        .then((bytes) => (bytes ? decode(bytes) : null))
        .catch(() => null)
        .then((image) => {
          if (source !== imageSource) return
          images.set(assetId, image)
          if (image && owned) bumpOwned(buttonImagePages(owned, assetId))
        })
      return null
    },
    ownedPageDraws(pageId) {
      if (!owned) return null
      return ownedFormPageDraws(owned, pageId, values, {
        editing,
        ...(formatValue ? { formatValue } : {}),
        ...(widgetValues ? { widgetValues } : {}),
      })
    },
    pageRevision: (sourceIndex) => (owned ? 0 : Math.max(allPages, pages.get(sourceIndex) ?? 0)),
    pageKey(sourceIndex, pageId) {
      if (owned)
        return pageId === undefined
          ? ''
          : `o${id}.${pageId}.${Math.max(ownedAll, ownedPages.get(pageId) ?? 0)}`
      const revision = Math.max(allPages, pages.get(sourceIndex) ?? 0)
      return revision > 0 ? `f${id}.${revision}` : ''
    },
    version: () => counter,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

/** The pages of buttons showing the image `assetId` (null: any image). */
function buttonImagePages(form: PdfOwnedForm, assetId: string | null): Set<string> {
  const pages = new Set<string>()
  for (const field of form.fields) {
    const id = field.button?.imageAssetId
    if (field.kind !== 'button' || !id || (assetId !== null && id !== assetId)) continue
    for (const widget of field.widgets) pages.add(widget.pageId)
  }
  return pages
}

const drawings = new WeakMap<PdfReader, PdfFormDrawing>()

/** The form drawing of `reader`, made on first use and shared by every view of it. */
export function formDrawingOf(reader: PdfReader): PdfFormDrawing {
  let drawing = drawings.get(reader)
  if (!drawing) {
    drawing = createFormDrawing(reader)
    drawings.set(reader, drawing)
  }
  return drawing
}

const noSubscribe = () => () => {}
const noVersion = () => 0
const noRevision = () => ''

/** A page image's form key part (`PdfFormDrawing.pageKey`). */
export type PdfFormPageKey = (sourceIndex: number, pageId?: string) => string

/**
 * The page form keys of `reader` (`PdfFormDrawing.pageKey`; '' without a reader), re-rendering when
 * they change. The function changes identity with every bump.
 */
export function usePdfFormRevisions(reader: PdfReader | null): PdfFormPageKey {
  const drawing = reader ? formDrawingOf(reader) : null
  const version = useSyncExternalStore(
    drawing ? drawing.subscribe : noSubscribe,
    drawing ? drawing.version : noVersion,
  )
  return revisionAt(drawing, version)
}

/** A page image's form key part by the page's content (`PageContent`: its reader and page there). */
export type PdfContentFormKey = (
  content: { reader: PdfReader; sourceIndex: number },
  pageId?: string,
) => string

/**
 * The page form keys of pages drawn from any of `readers` (Seam 2: each page's own reader,
 * `PdfFormDrawing.pageKey`), re-rendering when one of them changes. The function changes identity
 * with every bump; `readers` should keep its identity while its readers do.
 */
export function usePdfContentFormRevisions(readers: readonly PdfReader[]): PdfContentFormKey {
  const subscribe = useCallback(
    (listener: () => void) => {
      const stops = readers.map((reader) => formDrawingOf(reader).subscribe(listener))
      return () => {
        for (const stop of stops) stop()
      }
    },
    [readers],
  )
  const snapshot = useCallback(
    () => readers.map((reader) => formDrawingOf(reader).version()).join(':'),
    [readers],
  )
  const versions = useSyncExternalStore(subscribe, snapshot)
  return useMemo<PdfContentFormKey>(() => {
    // A new function per bump of any reader's values.
    void versions
    return (content, pageId) => formDrawingOf(content.reader).pageKey(content.sourceIndex, pageId)
  }, [versions])
}

/** A function per version, so memos keyed on it recompute after a bump. */
const revisionFns = new WeakMap<PdfFormDrawing, { version: number; fn: PdfFormPageKey }>()
function revisionAt(drawing: PdfFormDrawing | null, version: number): PdfFormPageKey {
  if (!drawing) return noRevision
  const cached = revisionFns.get(drawing)
  if (cached && cached.version === version) return cached.fn
  const fn: PdfFormPageKey = (sourceIndex, pageId) => drawing.pageKey(sourceIndex, pageId)
  revisionFns.set(drawing, { version, fn })
  return fn
}
