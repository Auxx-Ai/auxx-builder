/**
 * Export of push buttons and signature fields (`FA-k`): the hooks the owned form's export
 * (`owned-form.ts`, `FA-c`) asks for.
 *
 * - `buttonAction`: a push button widget's `/A`: Reset form `/ResetForm` (every field), Print the
 *   named action `/Print`, Open link `/URI`, Go to page `/GoTo` with the written page and `/Fit`
 *   (null when that page is not exported). No Submit, no scripts (FA28).
 * - `sigFlags`: `/SigFlags` 1 (SignaturesExist) when the form has a signature field, else 0; the
 *   fields are empty `/Sig` fields Acrobat offers for signing (FA29).
 * - `embedFormButtonImages`: buttons' images (PNG or JPEG from the asset store) embedded once each,
 *   as the appearance writer's `images` (`FormImageProvider`, `appearance-pdf.ts`).
 */
import {
  type PDFDocument,
  type PDFImage,
  PDFName,
  type PDFObject,
  type PDFPage,
  type PDFRef,
  PDFString,
} from 'pdf-lib'
import type { FormImageProvider } from '../forms/appearance-pdf'
import type {
  PdfFormButtonAction,
  PdfFormFieldRecord,
  PdfFormWidgetRecord,
  PdfOwnedForm,
} from '../model/owned-form'

/** What the export gives a hook writing PDF objects (`OwnedFormWriteContext` of `FA-c`). */
export interface FormButtonWriteContext {
  doc: PDFDocument
  /** The written page of a document page id, or null when it is not exported. */
  pageOf(pageId: string): PDFPage | null
  /** The written field object of a field id, or null when it is not written. */
  fieldRefOf(fieldId: string): PDFRef | null
}

/** The `/A` dictionary of `action`, or null when it cannot be written (a page not exported). */
export function formButtonActionObject(
  action: PdfFormButtonAction,
  context: FormButtonWriteContext,
): PDFObject | null {
  const { doc } = context
  switch (action.kind) {
    case 'reset':
      return doc.context.obj({ Type: 'Action', S: 'ResetForm' })
    case 'print':
      return doc.context.obj({ Type: 'Action', S: 'Named', N: 'Print' })
    case 'uri': {
      const dict = doc.context.obj({ Type: 'Action', S: 'URI' })
      dict.set(PDFName.of('URI'), PDFString.of(action.uri))
      return dict
    }
    case 'goto': {
      const page = context.pageOf(action.pageId)
      if (!page) return null
      return doc.context.obj({
        Type: 'Action',
        S: 'GoTo',
        D: [page.ref, PDFName.of('Fit')],
      })
    }
  }
}

/** `FA-c`'s `buttonAction` hook: the push button's `/A` (FA28), or null. */
export function buttonAction(
  field: PdfFormFieldRecord,
  _widget: PdfFormWidgetRecord,
  context: FormButtonWriteContext,
): PDFObject | null {
  if (field.kind !== 'button' || !field.button) return null
  return formButtonActionObject(field.button.action, context)
}

/** `FA-c`'s `sigFlags` hook: 1 (SignaturesExist) with a signature field (FA29), else 0. */
export function sigFlags(form: PdfOwnedForm): number {
  return form.fields.some((field) => field.kind === 'signature') ? 1 : 0
}

/** The image kind of `bytes` from its signature, or null for neither PNG nor JPEG. */
export function formImageKind(bytes: Uint8Array): 'png' | 'jpeg' | null {
  if (
    bytes.length > 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  )
    return 'png'
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg'
  return null
}

/**
 * Embeds the images of `form`'s buttons in `doc` (each file once), read by `bytes`; a missing or
 * unreadable file is left out (its buttons are written with their label only).
 */
export async function embedFormButtonImages(
  doc: PDFDocument,
  form: PdfOwnedForm,
  bytes: (assetId: string) => Promise<Uint8Array | null>,
): Promise<FormImageProvider> {
  const embedded = new Map<string, PDFImage>()
  const ids = new Set<string>()
  for (const field of form.fields)
    if (field.kind === 'button' && field.button?.imageAssetId) ids.add(field.button.imageAssetId)
  for (const id of ids) {
    try {
      const data = await bytes(id)
      const kind = data ? formImageKind(data) : null
      if (!data || !kind) continue
      embedded.set(id, kind === 'png' ? await doc.embedPng(data) : await doc.embedJpg(data))
    } catch {
      /* an unreadable image is left out */
    }
  }
  return (assetId) => {
    const image = embedded.get(assetId)
    return image ? { ref: image.ref, width: image.width, height: image.height } : null
  }
}
