/**
 * The resolved data links of the shown document in React (`FA-j`): `useFormLinks` gathers the link
 * context (today, the signed-in person or the PDF author, the active Set when the document is one
 * of its members, the drawing index's sheets when a field reads them) and resolves the document's
 * links with `resolveFormLinks`. The result is new with every document revision, so linked values
 * follow takeoff edits live. The field layer, the appearance builder and the Inspector read values
 * through it (`fieldValue`, `widgetValue`, `fillable`).
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { CloudSessionState } from '../../cloud/types'
import { usePlatformCloud } from '../../platform/platform-context'
import { drawingIndexStore } from '../drawing-index/cache'
import { readDocumentIndex } from '../drawing-index/index-view'
import type { PdfDocument } from '../model/document'
import { usePdfActiveSet } from '../project/use-pdf-set'
import { usePdfAuthor } from '../settings/use-pdf-author'
import type { PdfDocumentForm } from './document-form'
import {
  type FormLinkContext,
  type FormLinkResolution,
  type FormLinkSheet,
  resolveFormLinks,
} from './links'
import { formLinkSetFor } from './set-values'

const SIGNED_OUT_STATE: CloudSessionState = { status: 'signed-out' }
// One snapshot object: `useSyncExternalStore` re-renders for ever on a new object per read.
const SIGNED_OUT: { getState(): CloudSessionState; subscribe(l: () => void): () => void } = {
  getState: () => SIGNED_OUT_STATE,
  subscribe: () => () => {},
}

/** The signed-in person's name (their email when they set none), else null. */
export function cloudUserName(state: CloudSessionState): string | null {
  if (state.status !== 'signed-in') return null
  return state.me.user.name.trim() || state.me.user.email || null
}

/** Today, renewed at the next local midnight while mounted. */
function useToday(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const midnight = new Date(now)
    midnight.setHours(24, 0, 1, 0)
    const timer = setTimeout(() => setNow(new Date()), midnight.getTime() - now.getTime())
    return () => clearTimeout(timer)
  }, [now])
  return now
}

const readsSheets = (form: PdfDocumentForm | null) =>
  !!form?.fields.some(
    (field) =>
      field.link?.source === 'document' &&
      (field.link.item === 'sheet-number' || field.link.item === 'sheet-name'),
  )

/** The drawing index's sheets of `document` by page id, read when `wanted`; null until read. */
function useIndexedSheets(
  document: PdfDocument | null,
  wanted: boolean,
): ReadonlyMap<string, FormLinkSheet> | null {
  const [sheets, setSheets] = useState<{
    key: string
    sheets: ReadonlyMap<string, FormLinkSheet>
  } | null>(null)
  const pagesKey = document
    ? `${document.documentId}:${document.pages.map((p) => p.id).join(',')}`
    : ''
  useEffect(() => {
    if (!wanted || !document) return
    const store = drawingIndexStore()
    if (!store) return
    let live = true
    void readDocumentIndex(document, store)
      .then((index) => {
        if (!live) return
        const map = new Map<string, FormLinkSheet>()
        for (const sheet of index.sheets ?? [])
          map.set(sheet.pageId, { number: sheet.sheetNumber, title: sheet.title })
        setSheets({ key: pagesKey, sheets: map })
      })
      .catch(() => {
        /* no index: Sheet number reads the page label */
      })
    return () => {
      live = false
    }
    // The pages' ids name what is read; the document object changes with every edit.
  }, [wanted, pagesKey])
  return sheets && sheets.key === pagesKey ? sheets.sheets : null
}

/**
 * What the links of `form` read outside `document` (`FormLinkContext`): today, the person, the
 * active Set when the document is one of its members, the drawing index's sheets when a field
 * reads them. Also what export resolves them with (`PdfMarkupExportOptions.formLinkContext`).
 */
export function useFormLinkContext(
  document: PdfDocument | null,
  form: PdfDocumentForm | null,
): FormLinkContext {
  const cloud = usePlatformCloud()
  const session = cloud?.session ?? SIGNED_OUT
  const cloudState = useSyncExternalStore(
    session.subscribe,
    session.getState,
    () => SIGNED_OUT_STATE,
  )
  const author = usePdfAuthor().name
  const { state: setState } = usePdfActiveSet()
  const now = useToday()
  const sheets = useIndexedSheets(document, readsSheets(form))
  const user = cloudUserName(cloudState) ?? author
  const inSet = document ? formLinkSetFor(setState?.set, document.documentId) : null
  const setValues = inSet?.set.formValues
  const project = inSet?.project ?? null
  const inSetFlag = !!inSet
  return useMemo(
    () => ({
      now,
      user,
      project,
      ...(sheets && { sheets }),
      set: inSetFlag ? (setValues ? { formValues: setValues } : {}) : null,
    }),
    [now, user, project, sheets, inSetFlag, setValues],
  )
}

/** The links of `form` (the document's `documentForm`) resolved; null without a document. */
export function useFormLinks(
  document: PdfDocument | null,
  form: PdfDocumentForm | null,
): FormLinkResolution | null {
  const context = useFormLinkContext(document, form)
  return useMemo(() => {
    if (!document || !form) return null
    if (!form.fields.some((field) => field.link)) return null
    return resolveFormLinks(document, form, context)
  }, [document, form, context])
}
