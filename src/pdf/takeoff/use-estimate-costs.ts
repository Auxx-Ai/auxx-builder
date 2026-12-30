/**
 * The estimates of a PDF's Sets as the PDF app shows them (`ES-3`): read through the shell's link
 * to the Estimator (`estimateLinkSource().costs`) for the Cost tile and the Pricing table, again
 * when the document's revision changes (after autosave) and when another tab changes the library.
 *
 * The Conditions panel calls this with no use for the result: it keeps auto-binding running while
 * the Cost tile and the Pricing table are closed.
 *
 * Auto-binding: before each reading the scope asks the link (`autoBind`): the project's Live
 * estimates no tab has open take its work items' lines and Live changes, and a project with no
 * estimate gets one on its first work item with a quantity (TK9, said in a toast). A PDF outside a
 * project has no Set, so none (WE18). The link decides whether anything is made.
 */
import { useEffect, useRef, useState } from 'react'
import { usePlatform } from '../../platform/platform-context'
import {
  type EstimateCostView,
  estimateLinkSource,
  hasEstimateLinkSource,
} from '../../shell/estimate-link'
import { toast } from '../../ui/components/sonner'
import type { PdfDocument } from '../model/document'
import { conditionsOf } from '../model/takeoff-tree'
import { takeoffScopeOf } from '../agent/open-pdfs'

/** How long after a revision the costs are read again (autosave writes first). */
export const COST_REFRESH_DELAY_MS = 1500

export type EstimateCostsLoad =
  | { state: 'loading' }
  | { state: 'ready'; views: EstimateCostView[] }
  | { state: 'failed'; message: string }

/** Whether `document` has a takeoff object: a markup of any condition (what auto-binding binds). */
export function hasTakeoffObjects(document: Pick<PdfDocument, 'records'>): boolean {
  const conditions = new Set(conditionsOf(document.records).map((type) => type.id))
  return (
    conditions.size > 0 &&
    document.records.markups.some(
      (markup) => 'typeId' in markup && conditions.has(markup.typeId as string),
    )
  )
}

/** The PDF's estimates with their lines that read it; `lent` false where no Estimator is lent. */
export function useEstimateCosts(document: PdfDocument): {
  lent: boolean
  load: EstimateCostsLoad
  views: EstimateCostView[]
} {
  const { library } = usePlatform()
  const [load, setLoad] = useState<EstimateCostsLoad>({ state: 'loading' })
  const [generation, setGeneration] = useState(0)
  const documentId = document.documentId
  const revisionId = document.revisionId
  // A project's Sheets tab binds and prices its project's takeoff; its kind keeps a PDF's scope
  // from reading a project by its id, and a change of scope reads again.
  const scope = takeoffScopeOf(documentId)
  const lent = hasEstimateLinkSource()
  // The first read of a document is at once; later ones wait for autosave.
  const first = useRef<string | null>(null)

  useEffect(() => library.subscribe(() => setGeneration((n) => n + 1)), [library])
  useEffect(() => {
    const link = estimateLinkSource()
    if (!link) return
    let current = true
    const timer = setTimeout(
      () => {
        link
          .then(async (source) => {
            const scopeId = scope.id
            const outcome = await source.autoBind(scopeId, scope.kind).catch(() => null)
            for (const made of outcome?.created ?? [])
              toast.success(
                `Made the estimate “${made.name}” for the project: its work items go there.`,
              )
            return source.costs(scopeId, scope.kind)
          })
          .then(
            (views) => current && setLoad({ state: 'ready', views }),
            (error: unknown) =>
              current &&
              setLoad({
                state: 'failed',
                message: error instanceof Error ? error.message : String(error),
              }),
          )
      },
      first.current === documentId ? COST_REFRESH_DELAY_MS : 0,
    )
    first.current = documentId
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [documentId, revisionId, generation, scope.id, scope.kind])

  return { lent, load, views: load.state === 'ready' ? load.views : [] }
}
