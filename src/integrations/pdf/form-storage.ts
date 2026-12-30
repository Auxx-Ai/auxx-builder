/**
 * Form values drawn by pdf.js (`FORM-c`): a document's values, keyed by full field name, put into
 * the open pdf.js document's `annotationStorage` for every widget of each field, so pages rendered
 * with `annotationMode: ENABLE_STORAGE` (`PDF_ANNOTATION_MODE_ENABLE_STORAGE`) show them. pdf.js
 * then builds the appearance of a text, dropdown or list box value itself (with the field's `/DA`
 * font, or a system font for text that font cannot encode) and picks the on or off appearance of a
 * checkbox or radio button.
 *
 * - **Mapping** (`formStorageEntries`): a page's widgets come from pdf.js (`page.getAnnotations()`,
 *   ids like `12R`, `fieldName` the full name). Text and dropdown take a string; a checkbox a
 *   boolean; a list box the chosen export values (a string is one choice); a radio group's
 *   `{ radio: x }` turns each of its buttons on iff its export value (`buttonValue`) is `x`. A value
 *   of the wrong shape for its field, a name the file does not have, signatures and push buttons
 *   are ignored. A field without a value gets no entry: the file's own appearance draws.
 * - **The field being edited** (`setEditingField`, FORM-e) gets `noView` on every widget, so pdf.js
 *   leaves it out and the editor over it shows the value.
 * - **Lazily per page** (`prepare`): a page's widgets are read the first time it is drawn while
 *   there is anything to put in the storage, so a document without values reads nothing. Entries
 *   already in the storage are replaced as the values change; ones no longer wanted are removed.
 *   A page drawn before a change has pdf.js free its stale drawing data (`cleanup`).
 *
 * Nothing here knows the document model; `PdfFormDrawValue` has the shape of its `PdfFormValue`.
 */

/** pdf.js `AnnotationMode.ENABLE_STORAGE` (checked against the library by a test). */
export const PDF_ANNOTATION_MODE_ENABLE_STORAGE = 3

/** A field's value as the document keeps it (`PdfFormValue`, structurally). */
export type PdfFormDrawValue = string | boolean | readonly string[] | { readonly radio: string }

/** Values by full field name (`records.formValues`); absent or empty for none. */
export type PdfFormDrawValues = Readonly<Record<string, PdfFormDrawValue>>

/** What a renderer takes for the values it draws. */
export interface PdfFormValueTarget {
  /** The document's values (replacing those set before); `undefined` for none. */
  setFormValues(values: PdfFormDrawValues | undefined): void
  /** Leaves the widgets of field `name` out of the drawing while it is edited; null for none. */
  setEditingField(name: string | null): void
}

/** The part of a pdf.js annotation (`page.getAnnotations()`) the mapping reads. */
export interface PdfjsWidgetLike {
  id: string
  subtype?: string
  fieldName?: string
  /** `Tx`, `Btn`, `Ch` or `Sig`. */
  fieldType?: string
  checkBox?: boolean
  radioButton?: boolean
  pushButton?: boolean
  /** A radio button's export value when on. */
  buttonValue?: string | null
  /** A checkbox's export value when on. */
  exportValue?: string | null
  /** A choice field is a dropdown (combo box). */
  combo?: boolean
}

/** One `annotationStorage` entry. */
export type PdfFormStorageEntry =
  | { value: string }
  | { value: boolean }
  | { value: string[] }
  | { noView: true }

/** The storage entry of one widget for its field's value; null to draw the file's own. */
function widgetEntry(
  widget: PdfjsWidgetLike,
  value: PdfFormDrawValue | undefined,
): PdfFormStorageEntry | null {
  if (value === undefined) return null
  switch (widget.fieldType) {
    case 'Tx':
      return typeof value === 'string' ? { value } : null
    case 'Btn':
      if (widget.pushButton) return null
      if (widget.radioButton)
        return typeof value === 'object' && !Array.isArray(value) && 'radio' in value
          ? {
              value: widget.buttonValue != null && widget.buttonValue === value.radio,
            }
          : null
      if (typeof value === 'boolean') return { value }
      // Checkboxes of one field with different on states are chosen like radio buttons.
      return typeof value === 'object' && !Array.isArray(value) && 'radio' in value
        ? { value: widget.exportValue != null && widget.exportValue === value.radio }
        : null
    case 'Ch':
      if (widget.combo) return typeof value === 'string' ? { value } : null
      if (typeof value === 'string') return { value: [value] }
      return Array.isArray(value) ? { value: [...(value as readonly string[])] } : null
    default:
      return null
  }
}

/**
 * The storage entries of `widgets` (pdf.js annotations of any pages) for `values`, by annotation
 * id: every widget of a field with a value, and `noView` for the widgets of `editingField`.
 */
export function formStorageEntries(
  widgets: Iterable<PdfjsWidgetLike>,
  values: PdfFormDrawValues | undefined,
  editingField: string | null = null,
): Map<string, PdfFormStorageEntry> {
  const out = new Map<string, PdfFormStorageEntry>()
  for (const widget of widgets) {
    const name = widget.fieldName
    if (!name || (widget.subtype !== undefined && widget.subtype !== 'Widget')) continue
    if (name === editingField) {
      out.set(widget.id, { noView: true })
      continue
    }
    const value = values && Object.hasOwn(values, name) ? values[name] : undefined
    const entry = widgetEntry(widget, value)
    if (entry) out.set(widget.id, entry)
  }
  return out
}

/** The parts of a pdf.js document the storage writes and reads. */
export interface PdfjsFormDocumentLike {
  numPages: number
  getPage(
    pageNumber: number,
  ): Promise<{ getAnnotations(): Promise<unknown[]>; cleanup?(): boolean | undefined }>
  annotationStorage: { setValue(key: string, value: object): void; remove(key: string): void }
}

/** A document's form values kept in its pdf.js storage, page by page. */
export interface PdfFormStorage extends PdfFormValueTarget {
  /** Puts the entries for page `pageIndex` (from 0) in the storage; call before drawing it. */
  prepare(pageIndex: number): Promise<void>
}

const entryKey = (entry: PdfFormStorageEntry) => JSON.stringify(entry)

/** The form storage of an open pdf.js document. */
export function createFormStorage(document: PdfjsFormDocumentLike): PdfFormStorage {
  let values: PdfFormDrawValues | undefined
  let editingField: string | null = null
  /** The widgets of each page read so far. */
  const pageWidgets = new Map<number, PdfjsWidgetLike[]>()
  const reading = new Map<number, Promise<void>>()
  /** What this module put in the storage, by annotation id (as `entryKey`). */
  const applied = new Map<string, string>()
  /** Bumped whenever the storage changes (pdf.js then keys every page's drawing data anew). */
  let generation = 0
  /** The generation each page was last drawn with. */
  const drawnAt = new Map<number, number>()

  const wantsAnything = () =>
    editingField !== null || (values !== undefined && Object.keys(values).length > 0)

  /** Writes the entries of every page read so far, replacing what changed. */
  const sync = () => {
    const wanted = formStorageEntries([...pageWidgets.values()].flat(), values, editingField)
    const storage = document.annotationStorage
    for (const id of [...applied.keys()])
      if (!wanted.has(id)) {
        storage.remove(id)
        applied.delete(id)
        generation += 1
      }
    for (const [id, entry] of wanted) {
      const key = entryKey(entry)
      if (applied.get(id) === key) continue
      // `setValue` merges into an entry; removing first replaces it (a `noView` is dropped).
      if (applied.has(id)) storage.remove(id)
      storage.setValue(id, { ...entry })
      applied.set(id, key)
      generation += 1
    }
  }

  const readPage = (pageIndex: number): Promise<void> => {
    let promise = reading.get(pageIndex)
    if (!promise) {
      promise = document
        .getPage(pageIndex + 1)
        .then((page) => page.getAnnotations())
        .then(
          (annotations) => {
            pageWidgets.set(
              pageIndex,
              (annotations as PdfjsWidgetLike[]).filter(
                (a) => a && typeof a.id === 'string' && typeof a.fieldName === 'string',
              ),
            )
          },
          // A page whose annotations cannot be read draws the file's appearances.
          () => {
            pageWidgets.set(pageIndex, [])
          },
        )
      reading.set(pageIndex, promise)
    }
    return promise
  }

  return {
    setFormValues(next) {
      values = next
      sync()
    },
    setEditingField(name) {
      editingField = name
      sync()
    },
    async prepare(pageIndex) {
      if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= document.numPages) return
      if (!pageWidgets.has(pageIndex) && wantsAnything()) await readPage(pageIndex)
      if (pageWidgets.has(pageIndex)) sync()
      // pdf.js keeps a page's drawing data (its operator list) per storage state and frees it only
      // on `cleanup`: a page drawn before the storage changed lets the stale data go now, or every
      // value change would keep another copy of each page shown. A no-op while it draws.
      const last = drawnAt.get(pageIndex)
      drawnAt.set(pageIndex, generation)
      if (last !== undefined && last !== generation) {
        try {
          ;(await document.getPage(pageIndex + 1)).cleanup?.()
        } catch {
          // Nothing to free.
        }
      }
    },
  }
}
