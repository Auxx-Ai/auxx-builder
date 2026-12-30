/**
 * The two-point pick of a view's fit: the Align pages dialog (`../compare/align-pages-dialog.tsx`)
 * with the view's page on the left and a page with a view fitted to the project grid on the right
 * (`pickReference`, any other open page may be chosen). Two points picked on each are mapped into
 * the grid through the right page's fit (`fitFromPagePicks`) and saved as the view's fit, confirmed
 * (`withSavedFit`), one step of the project. `SG-6`: a fit names its page's own document (a project
 * tab's sheet file); a page an open tab shows counts as open, and is drawn from its own file
 * (`contentOf`).
 */
import { useEffect, useMemo } from 'react'
import { PdfAlignPagesDialog, type PdfAlignPick } from '../compare/align-pages-dialog'
import type { PdfDocument } from '../model/document'
import type { PageContent } from '../store/types'
import type { DrawingIndexControls, DrawingIndexData } from './use-drawing-index'
import {
  fitFromPagePicks,
  pickReference,
  readViewFits,
  type ViewFit,
  type ViewFitIndex,
  type ViewRef,
  withSavedFit,
} from './view-fits'

/** Points picked on each page. */
const PICK_POINTS = 2

export interface ViewFitPickDialogProps {
  data: DrawingIndexData
  controls: DrawingIndexControls
  /** The view to fit; null closes the dialog. */
  view: ViewRef | null
  /** The PDFs whose pages can be chosen (the open ones, a project tab's view among them). */
  documents: readonly PdfDocument[]
  /** A page's content (the file it is drawn from), or null while it opens. */
  contentOf: (documentId: string, pageId: string) => PageContent | null
  /**
   * The open document showing page `ref` and its page there, else null (a fit names its page's own
   * document, a project tab's sheet file, which the tab shows; the app resolves it through the open
   * stores, `store.resolve`). Absent: `ref` itself when its document is open.
   */
  openPage?(ref: { documentId: string; pageId: string }): {
    documentId: string
    pageId: string
  } | null
  /** The own document of a page of an open document (`pageDocumentOf`); absent: that document. */
  documentOfPage?(documentId: string, pageId: string): string
  onClose(): void
  onNotice(message: string): void
  /** Why the pick cannot open (the dialog then closes at once). */
  onMessage(message: string): void
}

type PageAt = { documentId: string; pageId: string }

/**
 * What Pick fit opens on: the view's fit and the reference fit it is picked against, each as the
 * open page showing it (`openPage`: a project tab's page for a sheet file's fit; absent: a page of
 * an open document as it is), or why it cannot open.
 */
export function fitPickPages(
  fits: ViewFitIndex,
  view: ViewRef | null,
  documents: readonly PdfDocument[],
  openPage?: (ref: PageAt) => PageAt | null,
): {
  fit: ViewFit | undefined
  reference: ViewFit | null
  older: PageAt | null
  newer: PageAt | null
  missing: string | null
} {
  const fit = view ? fits.fit(view.documentId, view.viewId) : undefined
  const open = new Set(documents.map((document) => document.documentId))
  const shown = (ref: PageAt) =>
    openPage
      ? openPage(ref)
      : open.has(ref.documentId)
        ? { documentId: ref.documentId, pageId: ref.pageId }
        : null
  // The documents of the fits whose pages are open (shown on a tab, or a PDF open).
  const openFits = new Set(fits.fits.flatMap((each) => (shown(each) ? [each.documentId] : [])))
  const reference = fit ? pickReference(fits, fit, openFits) : null
  const older = fit ? shown(fit) : null
  const newer = reference ? shown(reference) : null
  const missing = !fit
    ? 'The view is not in the drawing index now.'
    : !older
      ? 'Open the PDF of the view first.'
      : !reference
        ? 'No other open page has a plan fitted to the project grid: open one to pick against.'
        : null
  return { fit, reference, older, newer, missing }
}

export function ViewFitPickDialog(props: ViewFitPickDialogProps) {
  const { data, view, documents } = props
  const fits = useMemo(
    () =>
      readViewFits(data.documents, {
        findings: data.findings,
        grid: data.set?.grid,
        register: data.set?.sheets,
      }),
    [data.documents, data.findings, data.set?.grid, data.set?.sheets],
  )
  const { fit, reference, older, newer, missing } = fitPickPages(
    fits,
    view,
    documents,
    props.openPage,
  )
  useEffect(() => {
    if (!missing) return
    props.onMessage(missing)
    props.onClose()
  }, [missing])
  if (!fit || !reference || !older || !newer || missing) return null
  // The right page as the fits name it: its own document (a project tab's sheet file).
  const ownPage = (ref: { documentId: string; pageId: string }) => ({
    documentId: props.documentOfPage?.(ref.documentId, ref.pageId) ?? ref.documentId,
    pageId: ref.pageId,
  })
  const name = fit.sheetNumber ? `${fit.sheetNumber} ${fit.title ?? ''}`.trim() : (fit.title ?? '')
  const pick: PdfAlignPick = {
    title: 'Pick fit',
    description: `Pick two points on ${name || 'the view'} and the same two on a plan fitted to the project grid.`,
    olderTitle: 'This view',
    newerTitle: 'Fitted plan',
    submitLabel: 'Save fit',
    count: PICK_POINTS,
    result: (pairs, pair) => {
      const picked = fitFromPagePicks(fits, pairs, ownPage(pair.newer))
      if ('refusal' in picked) return { text: picked.refusal, error: true }
      return {
        text: `Fitted at 1:${Math.round(picked.scale)}, turned ${picked.rotationDeg.toFixed(1)}°`,
      }
    },
    save: async (pairs, pair) => {
      const picked = fitFromPagePicks(fits, pairs, ownPage(pair.newer))
      if ('refusal' in picked) return picked.refusal
      const outcome = await props.controls.editFits('Pick fit', (project) =>
        withSavedFit(project, fit, picked.save, fits.grid),
      )
      if (!outcome.ok)
        return 'reason' in outcome
          ? outcome.reason
          : 'Fits are kept in a project: add the PDF to a project first.'
      props.onNotice(`${name || 'The view'} is fitted to the project grid.`)
      return null
    },
  }
  return (
    <PdfAlignPagesDialog
      open
      onOpenChange={(next) => {
        if (!next) props.onClose()
      }}
      request={{ older, newer }}
      documents={documents}
      contentOf={props.contentOf}
      run={() => null}
      pick={pick}
    />
  )
}
