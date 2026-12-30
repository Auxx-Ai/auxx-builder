/**
 * Visual Search in the PDF app: one hook that holds the run's store and gives the app what it
 * mounts, so `pdf-app.tsx` only passes its tab's sources in and places the parts: the tool (`VS`)
 * and Find similar for the actions, the sidebar section, the pane's overlay and Review bar, and the
 * Count as dialog.
 *
 * Box → template (read as the set walk reads pages, with their paths; in gray on a dense or
 * scanned page) → its preview in the section and on the page → Search through `SSR-2`'s
 * `runVisualSearch` (the `pdf.visual-search` job, the set walk and the scope from the drawing
 * index, the raster fallback after the vector pages), streamed into the store → Review, toggles →
 * Count as, one undo step on the active PDF (`./count-as.ts`, shared with `place_symbol_counts`).
 * While the tool runs the box stays on its page with grips (move, resize; a release boxes the
 * template again, the results before gone) and Delete removes it; it is the tool's, so none of it
 * is on the document's history, and it leaves the page when the tool ends (the hits stay).
 * Nothing is written before Count as. The results stay when another member of the set becomes the
 * active tab, so its hits can be counted there.
 */
import { isElement } from '../../app-windows/dom-guards'
import { listenAppWindows } from '../../app-windows/listen'
import { PDF_VISUAL_SEARCH } from '../../config/pdf-policy'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { PDF_CONTENT_SNAP } from '../../config/pdf-policy'
import { toast } from '../../ui/components/sonner'
import type { PdfRunCommand } from '../inspector/run-command'
import { detectFootprint } from '../measure/detect-footprint'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { type PdfHostedTool, type PdfMarkupAuthorPort, resolveMarkupAuthor } from '../tools/common'
import type { PdfSnapshotRegion } from '../tools/snapshot'
import {
  type CountAsCondition,
  type CountAsMarks,
  type CountAsReport,
  countAsMessage,
  countAsMutation,
} from './count-as'
import type { VisualHit, VisualSearchOptions } from './model'
import { hitBox, hitIncluded, markTotals, sheetRows } from './results-model'
import { VisualSearchStore } from './results-store'
import type { LineworkIndex, LineworkVisibility } from '../view/linework-cache'
import { hitPageId } from './count-as'
import { runVisualSearch, type VisualSearchMember, type VisualSearchSources } from './run'
import { variantBoxOf } from './variants'
import { Button } from '../../ui/components/button'
import { VisualSearchChangesList } from './changes-control'
import type { VisualSearchChanges } from './revisions'
import { visualTemplateOf } from './saved'
import { deleteVisualSearchMutation } from './saved-commands'
import { SavedVisualSearchList } from './saved-list'
import type { VisualSearchRevisionsLive } from './use-visual-search-revisions'
import { findSimilarBox, findSimilarReason, templateFromBox } from './template-request'
import { PDF_VISUAL_SEARCH_TOOL_ID, pdfVisualSearchTool } from './tool'
import type { PdfBox } from '../../integrations/pdf'
import { CountAsDialog, type CountAsRequest } from './ui/count-as-dialog'
import { useVisualSearchReviewKeys } from './ui/review-bar'
import { VisualSearchSection } from './ui/visual-search-section'

/** The active tab's linework, for the sized-count footprint at the template. */
export interface VisualSearchTabSources {
  /**
   * Page `pageId`'s linework cache and its page in that cache's file (a project's pages are drawn
   * from their sheet files: `contentLinework`); null for a page without content yet.
   */
  linework(pageId: string): {
    cache: {
      load(
        pageIndex: number,
        visibility?: LineworkVisibility,
        options?: { hatch?: boolean },
      ): Promise<LineworkIndex | null>
    }
    pageIndex: number
  } | null
  /** The tab's layer visibility now. */
  visibility?(): LineworkVisibility | undefined
}

export interface UseVisualSearchInput {
  /** The active tab's document; null without one. */
  document: PdfDocument | null
  /** The active tab's caches; null while its reader opens. */
  sources: VisualSearchTabSources | null
  /**
   * Where the search reads pages (`appVisualSearchSources`: the drawing index's service); null
   * while it is not registered.
   */
  searchSources(): VisualSearchSources | null
  /**
   * The active set's PDF members in set order (scope Set, P7), and whether a page is searched
   * (earlier revisions left out); without a set the document alone.
   */
  members?: readonly VisualSearchMember[]
  keepPage?(documentId: string, pageId: string): boolean
  currentPageId: string | null
  /** Current page at search time, when the page has changed since the last host render. */
  currentPage?(): string | null
  /** The running tool's id: the box is drawn and edited while it is Visual Search's. */
  toolId?: string | null
  /** Runs a hosted tool in the active tab (`startOwnTool`). */
  startTool(tool: PdfHostedTool<unknown>): void
  /** One undo step on the active document; a refusal or null. */
  run: PdfRunCommand
  /** Who writes the counts (`resolveMarkupAuthor`). */
  author: PdfMarkupAuthorPort
  /** Fits a box of a page to the active pane (Review and the list's rows). */
  fitBox(pageId: string, box: { minX: number; minY: number; maxX: number; maxY: number }): void
  /** Opens the sidebar on the Visual Search section. */
  showSection(): void
  /**
   * Saved searches: the background re-runs (`useVisualSearchRevisions`), Apply of their changes
   * (one undo step) and going to a sheet; absent: the list is not shown.
   */
  saved?: {
    live: VisualSearchRevisionsLive
    apply(changes: readonly VisualSearchChanges[]): string | null
    goToPage(pageId: string): void
  }
}

/** What a pane mounts for Visual Search (`PdfPane`'s `visualSearch`). */
export interface VisualSearchPaneProps {
  store: VisualSearchStore
  onShowHit(hit: VisualHit): void
  /**
   * While the Visual Search tool runs in this pane's document: the template's box is drawn with
   * its grips, and a grip released boxes the template again here. Absent: no box on the page.
   */
  editBox?(pageId: string, box: PdfBox): Promise<void>
}

export interface VisualSearchWiring {
  store: VisualSearchStore
  /** `VS`: the tool, boxing a new template. */
  startTool(): void
  /** Find similar on the selection (one count, near `near`, or one rectangle). */
  findSimilar(selected: readonly PdfMarkup[], near: { x: number; y: number } | null): void
  findSimilarReason(selected: readonly PdfMarkup[]): string | null
  /** The section (beside Search). */
  section: ReactNode
  /** The Count as dialog. */
  dialog: ReactNode
  /** The pane's props for the active document; null for any other. */
  paneFor(documentId: string): VisualSearchPaneProps | null
}

let symbolNumber = 0

export function useVisualSearch(input: UseVisualSearchInput): VisualSearchWiring {
  const [store] = useState(() => new VisualSearchStore())
  const latest = useRef(input)
  latest.current = input
  const abort = useRef<AbortController | null>(null)
  const [countAs, setCountAs] = useState<CountAsRequest | null>(null)
  /** The saved search whose changes are reviewed in the section, or null. */
  const [reviewing, setReviewing] = useState<string | null>(null)

  /** A first corner of a new box is placed (the tool's own step back takes Delete then). */
  const boxing = useRef(false)
  const editing = input.toolId === PDF_VISUAL_SEARCH_TOOL_ID

  useEffect(() => () => abort.current?.abort(), [])

  /** No box: the template and its results gone, the run cancelled. */
  const clearBox = () => {
    abort.current?.abort()
    abort.current = null
    store.clear()
  }

  // Delete or Backspace removes the box while the tool runs (the box is the tool's only object,
  // so it counts as selected); with a first corner placed they stay the tool's step back.
  useEffect(() => {
    if (!editing) return
    const keyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Delete' && event.key !== 'Backspace') return
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return
      if (boxing.current || !store.getState().template) return
      const target = event.target
      if (
        isElement(target) &&
        target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')
      )
        return
      event.preventDefault()
      event.stopImmediatePropagation()
      clearBox()
    }
    return listenAppWindows('window', 'keydown', keyDown, { capture: true })
  }, [editing, store])

  const showHit = (hit: VisualHit) => {
    const { document, fitBox } = latest.current
    if (!document) return
    const pageId = hitPageId(document, hit)
    if (!pageId) {
      const name = memberName(hit.documentId)
      return void toast(`This hit is on ${name}: open it to see the hit and count it there.`)
    }
    const box = hitBox(hit)
    const look = PDF_VISUAL_SEARCH.ui
    const half = Math.max(
      look.reviewMinBoxMm / 2,
      (Math.max(box.maxX - box.minX, box.maxY - box.minY) * look.reviewZoomFactor) / 2,
    )
    const cx = (box.minX + box.maxX) / 2
    const cy = (box.minY + box.maxY) / 2
    fitBox(pageId, { minX: cx - half, minY: cy - half, maxX: cx + half, maxY: cy + half })
  }

  /** The member's name for messages and the results tree. */
  const memberName = (documentId: string) => {
    const { document, members } = latest.current
    if (document?.documentId === documentId) return document.name
    return members?.find((member) => member.documentId === documentId)?.name ?? 'another PDF'
  }

  const search = (options: VisualSearchOptions = store.getState().options) => {
    const { document, currentPageId, currentPage, searchSources, members, keepPage } =
      latest.current
    const state = store.getState()
    const template = state.template
    const sources = searchSources()
    if (!document || !template) return
    if (!sources) return void toast.error('Visual Search is not ready yet: try again shortly.')
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    const runId = store.begin(0)
    // The page the template was boxed on when it is in the active PDF, else the page in view.
    const origin =
      template.source.documentId === document.documentId && state.templatePageId
        ? state.templatePageId
        : currentPage
          ? currentPage()
          : currentPageId
    // The Only switch is applied by the store to what the run finds, so turning it or its value
    // needs no new search: the run keeps every tag.
    const { tagLiteral: _only, ...runOptions } = options
    runVisualSearch(
      {
        templates: [template],
        options: runOptions,
        origin: { documentId: document.documentId, pageId: origin },
        ...(members?.length ? { members } : {}),
        ...(keepPage ? { keepPage } : {}),
        signal: controller.signal,
        thumbnails: PDF_VISUAL_SEARCH.ui.thumbnailMaxSegments,
        onPage: ({ result, thumbnails }) => store.addPage(runId, result, thumbnails),
        onProgress: (done, total) => store.setProgress(runId, done, total),
      },
      sources,
    ).then(
      (outcome) => {
        store.finish(runId)
        if (outcome.failed.length)
          toast.error(
            `Not searched: ${outcome.failed.map((member) => `${member.name} (${member.reason})`).join(', ')}`,
          )
      },
      (error: unknown) => {
        store.finish(runId)
        if ((error as { name?: string } | null)?.name !== 'AbortError')
          toast.error(error instanceof Error ? error.message : String(error))
      },
    )
  }

  /** A template from a box: its preview, the section opened; then searched at once (`run`). */
  const fromBox = async (
    pageId: string,
    box: PdfSnapshotRegion | { minX: number; minY: number; maxX: number; maxY: number },
    run: boolean,
  ) => {
    const { document, searchSources, showSection } = latest.current
    const sources = searchSources()
    if (!document || !sources) return void toast.error('The page is still loading.')
    const boxMm =
      'widthMm' in box
        ? { minX: box.x, minY: box.y, maxX: box.x + box.widthMm, maxY: box.y + box.heightMm }
        : box
    const template = await templateFromBox({ document, pageId, box: boxMm, sources })
    if (typeof template === 'string') return void toast.error(template)
    abort.current?.abort()
    store.setTemplate(template, pageId)
    showSection()
    if (run) search()
  }
  const fromBoxRef = useRef(fromBox)
  fromBoxRef.current = fromBox

  const tool = useMemo(
    () =>
      pdfVisualSearchTool(
        (region) => void fromBoxRef.current(region.pageId, region, false),
        (busy) => {
          boxing.current = busy
        },
      ),
    [],
  )

  const openCountAs = async () => {
    const { document, sources } = latest.current
    const state = store.getState()
    const template = state.template
    if (!document || !template) return
    const rows = sheetRows(state.pages, state.decisions)
    const hits = rows.flatMap((row) => row.hits).filter((hit) => hitIncluded(hit, state.decisions))
    const included = [
      ...hits,
      // Excluded hits the user included (Not counted › Include).
      ...state.pages.flatMap((page) =>
        page.hits.filter((hit) => hit.excluded && hitIncluded(hit, state.decisions)),
      ),
    ]
    if (!included.length) return
    const here = included.filter((hit) => hitPageId(document, hit))
    if (!here.length)
      return void toast.error(
        `The hits are on other PDFs of the set: open one and Count as there (counts are written to the open PDF).`,
      )
    const marks = markTotals(here, new Map(here.map((hit) => [hit.id, 'in' as const])))
    let footprint: CountAsRequest['footprint'] = null
    const pageId = state.templatePageId
    if (sources && pageId && template.originMm) {
      const page = sources.linework(pageId)
      const index = page
        ? await page.cache
            .load(page.pageIndex, sources.visibility?.(), { hatch: false })
            .catch(() => null)
        : null
      if (index)
        footprint =
          detectFootprint({
            document,
            pageId,
            index,
            point: template.originMm,
            joinToleranceMm: Math.max(PDF_CONTENT_SNAP.arcFitMm, 0.2),
          })?.footprint ?? null
    }
    const tag = template.tag?.literal
    setCountAs({
      templateSegments: template.segments,
      conditions: document.records.measurementTypes
        .filter((type) => type.kind === 'measure-count')
        .map((type) => ({ id: type.id, name: type.name })),
      hitCount: here.length,
      sheetCount: new Set(here.map((hit) => `${hit.documentId}:${hit.pageIndex}`)).size,
      marks,
      defaultName: tag || `Symbol ${++symbolNumber}`,
      footprint,
    })
  }

  const applyCountAs = async (choice: { condition: CountAsCondition; marks: CountAsMarks }) => {
    const author = await resolveMarkupAuthor(latest.current.author)
    const { document, run } = latest.current
    if (!document) return 'Open a PDF first.'
    const state = store.getState()
    const hits = state.pages
      .flatMap((page) => page.hits)
      .filter((hit) => hitIncluded(hit, state.decisions) && !state.counted.has(hit.id))
    let report: CountAsReport | null = null
    const refusal = run(
      countAsMutation(
        {
          hits,
          condition: choice.condition,
          marks: choice.marks,
          author,
          // Saved with its counts in the same step: they carry its id and it re-runs on new sheets
          // and revisions; a search opened from a saved one adds to it.
          ...(state.template && {
            save: {
              template: state.template,
              options: state.options,
              rejected: state.pages
                .flatMap((page) => page.hits)
                .filter((hit) => state.decisions.get(hit.id) === 'out'),
              searchedPages: state.pages.flatMap((page) => {
                const pageId =
                  page.pageId ??
                  (page.documentId === document.documentId
                    ? document.pages[page.pageIndex]?.id
                    : undefined)
                return pageId ? [{ documentId: page.documentId, pageId }] : []
              }),
              ...(state.savedSearchId &&
              document.records.visualSearches?.some((item) => item.id === state.savedSearchId)
                ? { id: state.savedSearchId, extend: true }
                : {}),
            },
          }),
        },
        (written) => {
          report = written
        },
      ),
    )
    if (refusal) return refusal
    setCountAs(null)
    const written = report as CountAsReport | null
    if (written) {
      store.markCounted([...written.countedHitIds, ...written.alreadyHitIds])
      if (written.searchId) store.setSavedSearchId(written.searchId)
      const elsewhere = written.missingPage
        ? `; ${written.missingPage} on other PDFs of the set: open each and Count as there`
        : ''
      toast(`${countAsMessage(written)}${elsewhere}`)
    }
    return null
  }

  useVisualSearchReviewKeys(store, showHit)

  const startTool = () => latest.current.startTool(tool as unknown as PdfHostedTool<unknown>)

  const openSaved = (searchId: string) => {
    const { document } = latest.current
    const saved = document?.records.visualSearches?.find((item) => item.id === searchId)
    if (!document || !saved) return
    const template = visualTemplateOf(saved.template)
    const page = document.pages[template.source.pageIndex]
    abort.current?.abort()
    store.setTemplate(
      template,
      template.source.documentId === document.documentId ? (page?.id ?? null) : null,
      { searchId, options: saved.options },
    )
    search(saved.options)
  }

  const saved = input.saved
  const savedSearches = saved ? (
    <div className="flex flex-col gap-1 border-t px-1 py-1" data-testid="pdf-visual-search-saved">
      <p className="px-2 pt-1 font-medium text-muted-foreground text-xs">Saved searches</p>
      <SavedVisualSearchList
        document={input.document}
        changes={saved.live.changes}
        running={saved.live.running}
        error={saved.live.error}
        onOpen={openSaved}
        onReviewChanges={(searchId) => {
          saved.live.markSeen()
          setReviewing(searchId)
        }}
        onDelete={(searchId) => {
          const refusal = latest.current.run(deleteVisualSearchMutation(searchId))
          if (refusal) toast.error(refusal)
        }}
      />
      {reviewing &&
        (() => {
          const changes = saved.live.changes.filter((item) => item.searchId === reviewing)
          if (!changes.length) return null
          return (
            <div className="flex flex-col gap-1">
              <VisualSearchChangesList
                document={input.document}
                changes={changes}
                onGoToPage={saved.goToPage}
              />
              <div className="flex justify-end gap-1 px-2">
                <Button variant="ghost" size="xs" onClick={() => setReviewing(null)}>
                  Close
                </Button>
                <Button
                  size="xs"
                  onClick={() => {
                    const refusal = saved.apply(changes)
                    if (refusal) toast.error(refusal)
                    else setReviewing(null)
                  }}
                >
                  Apply
                </Button>
              </div>
            </div>
          )
        })()}
    </div>
  ) : null

  const section = (
    <VisualSearchSection
      store={store}
      sheetLabel={(docId, pageIndex) => {
        const document = latest.current.document
        const page = document?.documentId === docId ? document.pages[pageIndex] : null
        if (page) return `Page ${page.label}`
        const sheet = store
          .getState()
          .pages.find((item) => item.documentId === docId && item.pageIndex === pageIndex)
        const name = memberName(docId)
        return `${name} · ${sheet?.sheetNumber ?? `Page ${pageIndex + 1}`}`
      }}
      onNewSearch={startTool}
      onClear={clearBox}
      onRun={() => search()}
      onCancel={() => {
        abort.current?.abort()
        abort.current = null
      }}
      onShowHit={showHit}
      onReview={() => {
        const hit = store.startReview()
        if (hit) showHit(hit)
      }}
      onCountAs={() => void openCountAs()}
      onSearchThese={(hit) => {
        // Search these too (P9): the variant boxed as `SSR-3`'s `variantBoxOf` boxes it.
        const document = latest.current.document
        const pageId = document ? hitPageId(document, hit) : null
        if (pageId) void fromBox(pageId, variantBoxOf(hit), true)
        else
          toast(
            `This group's example is on ${memberName(hit.documentId)}: open it to search from it.`,
          )
      }}
    >
      {savedSearches}
    </VisualSearchSection>
  )

  const dialog = (
    <CountAsDialog request={countAs} onCancel={() => setCountAs(null)} onApply={applyCountAs} />
  )

  return {
    store,
    startTool,
    findSimilar: (selected, near) => {
      const reason = findSimilarReason(selected)
      if (reason) return void toast.error(reason)
      const request = findSimilarBox(selected[0], near)
      if (request) void fromBox(request.pageId, request.box, true)
    },
    findSimilarReason,
    section,
    dialog,
    // Every pane draws the hits of its own document (the overlay filters by document); the box
    // only the active document's pane, while the tool runs.
    paneFor: (documentId) => ({
      store,
      onShowHit: showHit,
      ...(editing && documentId === input.document?.documentId
        ? { editBox: (pageId: string, box: PdfBox) => fromBox(pageId, box, false) }
        : {}),
    }),
  }
}
