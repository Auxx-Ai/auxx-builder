/**
 * The PDF app's side of the set-wide Markups List (PDF-5 plan; P5-m): the Scope switch's state,
 * every member's document for the list (an open member's live one, else its saved one read from the
 * library), and the edits run on each member's own history.
 *
 * A member that is not open is opened in the session without a tab before its command runs (the
 * session holds its history and autosaves it, so the edit is one undo step there; opening its tab
 * later shows that history). Such members stay open until the set is closed or another set is
 * shown; then each one no tab shows is saved and closed.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { pdfCommandRefusal } from '../inspector/run-command'
import type { PdfLinkPlace } from '../links/use-pdf-links'
import {
  type MarkupsListScope,
  type MarkupsListSetMember,
  type MarkupsListSetProps,
  runSetListCommands,
} from '../list'
import type { PdfDocument } from '../model/document'
import type { PdfSession } from '../session/pdf-session'
import { fileSheetQuery } from '../store/file-query'
import type { PdfSetSession, PdfSetState } from '../project/session'
import type { SheetStore } from '../store/types'

export interface PdfSetMarkupsListOptions {
  setSession: PdfSetSession
  state: PdfSetState
  session: PdfSession | null
  /** The session's change count (an open member's markups changed). */
  version: number
  /** The documents shown in tabs. */
  shownIds: readonly string[]
  /** Opens a document's tab at a page (`usePdfLinks`' `show`). */
  showPlace(place: PdfLinkPlace): void
  /**
   * The shown project's own view, when the active tab is it (its Sheets tab): the project's sheets
   * are listed through its store's query and edited through its store. Null: none.
   */
  ownView?: { documentId: string; name: string; store: SheetStore } | null
}

/** The own view's row of the set-wide list (`ownView`): its store's query and view. */
export const ownViewMember = (own: {
  documentId: string
  name: string
  store: Pick<SheetStore, 'query' | 'viewOf'>
}): MarkupsListSetMember => ({
  documentId: own.documentId,
  name: own.name,
  query: own.store.query,
  setup: own.store.viewOf(),
})

/** Whether two reads found the same documents (by identity: kept documents are shared). */
export const sameDocuments = (
  a: ReadonlyMap<string, PdfDocument>,
  b: ReadonlyMap<string, PdfDocument>,
): boolean => a.size === b.size && [...a].every(([id, document]) => b.get(id) === document)

export function usePdfSetMarkupsList(options: PdfSetMarkupsListOptions): {
  /** The Markups List's `set` prop, or undefined without an active set. */
  listSet: MarkupsListSetProps | undefined
} {
  const { setSession, state, session, version } = options
  const latest = useRef(options)
  latest.current = options
  const [scope, setScope] = useState<MarkupsListScope>('document')
  const setId = state.set?.documentId ?? null
  const wanted = !!setId && scope === 'set'

  // The saved documents of the members that are not open, asked again when the members are found
  // again (the library changed) or a tab closes (its edits are now saved). They are kept by
  // revision (`memberDocument`, `stored-documents.ts`), so only a member saved since is read; the
  // same documents keep the same map.
  const [saved, setSaved] = useState<ReadonlyMap<string, PdfDocument> | null>(null)
  const shownKey = options.shownIds.join('\u0000')
  useEffect(() => {
    if (!wanted) {
      setSaved(null)
      return
    }
    let live = true
    const ids = state.members.flatMap((view) => (view.documentId ? [view.documentId] : []))
    void Promise.all(
      ids.map(async (id) =>
        session?.get(id) ? null : ([id, await setSession.memberDocument(id)] as const),
      ),
    ).then((read) => {
      if (!live) return
      const next = new Map<string, PdfDocument>()
      for (const pair of read) if (pair?.[1]) next.set(pair[0], pair[1])
      setSaved((previous) => (previous && sameDocuments(previous, next) ? previous : next))
    })
    return () => {
      live = false
    }
  }, [wanted, state.members, shownKey, setSession, session])

  const own = options.ownView ?? null
  // The own view's query is a new object after each edit (`SheetStore.query`).
  const ownQuery = own?.store.query
  const members = useMemo((): MarkupsListSetMember[] | null => {
    if (!wanted || !saved) return null
    const listed = state.members.flatMap((view) => {
      const id = view.documentId
      const document = id ? (session?.get(id)?.document ?? saved.get(id)) : undefined
      return id && document
        ? [{ documentId: id, name: view.name, query: fileSheetQuery(document), setup: document }]
        : []
    })
    // The project's own sheets first; SG-10 says when the query covers some only.
    return own ? [ownViewMember(own), ...listed] : listed
  }, [wanted, saved, state.members, session, version, own?.documentId, own?.name, ownQuery])

  // Members opened without a tab for an edit: closed (saved first) with the set.
  const background = useRef(new Set<string>())
  const closeBackground = () => {
    const { session: pdf, shownIds } = latest.current
    for (const id of background.current) if (pdf && !shownIds.includes(id)) void pdf.close(id)
    background.current.clear()
  }
  useEffect(() => closeBackground, [setId])

  // Commands run one edit after another: a member is opened once.
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const run = (commands: Parameters<MarkupsListSetProps['run']>[0]) => {
    const next = queue.current.then(async () => {
      const pdf = latest.current.session
      if (!pdf) return 'Open a PDF first.'
      const refusals = await runSetListCommands(commands, {
        open: async (documentId) => {
          if (pdf.get(documentId) || documentId === latest.current.ownView?.documentId) return null
          const opened = await pdf.open(documentId)
          if (opened.status !== 'opened') return opened.message
          background.current.add(documentId)
          return null
        },
        run: (documentId, mutation) => {
          const own = latest.current.ownView
          return pdfCommandRefusal(
            own?.documentId === documentId
              ? own.store.run(mutation)
              : pdf.run(documentId, mutation),
          )
        },
      })
      return refusals.length ? refusals.join(' ') : null
    })
    queue.current = next.catch(() => {})
    return next
  }

  const listSet: MarkupsListSetProps | undefined = state.set
    ? {
        name: state.set.name,
        scope,
        onScopeChange: setScope,
        members,
        run,
        onGoTo: (documentId, markupId) => {
          const [row] =
            members
              ?.find((member) => member.documentId === documentId)
              ?.query.markups({ ids: [markupId] }) ?? []
          if (row) latest.current.showPlace({ documentId, pageId: row.pageId, view: null })
        },
      }
    : undefined
  return { listSet }
}
