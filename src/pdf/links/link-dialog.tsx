/**
 * The link dialog (PDF-5 plan; P5-d), opened after a hotspot is drawn with the Link tool and by
 * Edit link: Page (the document's pages with labels, or Use current view), Document (a PDF of the
 * library, then its page) or URL. OK writes the action (the app runs it as one undo step); Cancel
 * adds nothing.
 *
 * The hotspot comes from the caller (`usePdfLinks().createLink`): the Link tool's drawn shape, or
 * the proposed Select text tool's box over selected text.
 *
 * Page and Document targets open at the whole page, a view of the target page from the drawing
 * index (Pick view, the default when the page has views), or a drawn region (Draw region: the
 * dialog steps aside while the region is drawn on the target page with the Link tool).
 *
 * Also the Locate file… picker of the web (L2): the library's PDFs, searchable; a pick rewrites the
 * link's document target. Desktop asks the system's file picker instead (`files.locate`).
 */
import { SquareDashed } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '../../ui/components/button'
import { Checkbox } from '../../ui/components/checkbox'
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from '../../ui/components/command'
import { RadioTab, RadioTabItem } from '../../ui/components/radio-tab'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import { FieldPanel, FieldPanelRow } from '../../ui/field-panel'
import type { PdfDocument } from '../model/document'
import type { PdfLinkAction, PdfLinkActionKind } from '../model/link'
import { PdfDialog, PdfDialogActions, PdfDialogBody } from '../settings/dialog-parts'
import {
  draftRegion,
  draftRegionPageId,
  draftTargetPageId,
  draftWithView,
  initialLinkDraft,
  LINK_REGION_INITIAL_PAGE,
  linkActionOfDraft,
  type PdfLinkCurrentView,
  type PdfLinkDraft,
  type PdfLinkLibraryEntry,
  type PdfLinkPageViews,
  type PdfLinkTargetPage,
} from './dialog-model'
import { linkViewName, viewOfRegionSource } from './link-regions'

/** Where the dialog reads the library: its PDFs and a PDF's pages. */
export interface PdfLinkLibraryPort {
  list(): Promise<PdfLinkLibraryEntry[]>
  pages(documentId: string): Promise<PdfLinkTargetPage[]>
  /** The views the drawing index found on a page (Pick view, LK9); null when not indexed. */
  views?(documentId: string, pageId: string): Promise<PdfLinkPageViews | null>
}

const KIND_LABELS: Record<PdfLinkActionKind, string> = {
  page: 'Page',
  document: 'Document',
  url: 'URL',
}

const pageOption = (page: PdfLinkTargetPage, index: number) =>
  page.label === String(index + 1) ? page.label : `${page.label} (${index + 1})`

/** The library's PDFs, read once while `open`; null while reading. */
function useLibraryEntries(library: PdfLinkLibraryPort, open: boolean) {
  const [entries, setEntries] = useState<PdfLinkLibraryEntry[] | null>(null)
  useEffect(() => {
    if (!open) return
    let current = true
    setEntries(null)
    library.list().then(
      (list) => current && setEntries(list),
      () => current && setEntries([]),
    )
    return () => {
      current = false
    }
  }, [library, open])
  return entries
}

export interface PdfLinkDialogProps {
  /** `create`: after drawing (OK adds the link); `edit`: Edit link. */
  mode: 'create' | 'edit'
  /** The document the link is on. */
  document: PdfDocument
  /** The action being edited; null for a new link. */
  initial: PdfLinkAction | null
  /** The page and view the active tab shows now (Use current view); null with none. */
  currentView: PdfLinkCurrentView | null
  library: PdfLinkLibraryPort
  /** Writes the action; returns a refusal, or null when done (the app closes the dialog). */
  onSubmit: (action: PdfLinkAction) => string | null
  onCancel: () => void
  /** The draft to open with (back from Draw region); absent: from `initial`. */
  draft?: PdfLinkDraft
  /**
   * Draw region (LK9): the dialog closes while the region is drawn on the target page, then opens
   * again with `draft`; absent: not offered.
   */
  onDrawRegion?: (draft: PdfLinkDraft) => void
}

export function PdfLinkDialog(props: PdfLinkDialogProps) {
  const { document, currentView, library } = props
  const [draft, setDraft] = useState<PdfLinkDraft>(
    () => props.draft ?? initialLinkDraft(document, props.initial, currentView),
  )
  /** The regions were chosen by hand (or kept): Pick view is not made the default (Q5). */
  const regionTouched = useRef(!!props.draft || !!props.initial)
  const [error, setError] = useState<string | null>(null)
  const entries = useLibraryEntries(library, true)
  const [targetPages, setTargetPages] = useState<PdfLinkTargetPage[] | null>(null)
  const change = (patch: Partial<PdfLinkDraft>) => {
    setError(null)
    setDraft((current) => ({ ...current, ...patch }))
  }
  // The chosen document's pages, read when it changes.
  const targetId = draft.kind === 'document' ? draft.documentId : null
  useEffect(() => {
    setTargetPages(null)
    if (!targetId) return
    let current = true
    library.pages(targetId).then(
      (pages) => {
        if (!current) return
        setTargetPages(pages)
        setDraft((d) => {
          const targetPageId = draftTargetPageId(d, pages)
          // A kept region is on the page the target named.
          const regionPageId =
            d.regionPageId === LINK_REGION_INITIAL_PAGE ? targetPageId : d.regionPageId
          return { ...d, targetPageId, regionPageId }
        })
      },
      () => current && setTargetPages([]),
    )
    return () => {
      current = false
    }
  }, [library, targetId])

  // The views of the page the link opens (Pick view), read when it changes.
  const viewsDocumentId =
    draft.kind === 'page'
      ? document.documentId
      : draft.kind === 'document'
        ? draft.documentId
        : null
  const viewsPageId = draftRegionPageId(draft)
  const [pageViews, setPageViews] = useState<PdfLinkPageViews | null>(null)
  useEffect(() => {
    setPageViews(null)
    if (!viewsDocumentId || !viewsPageId || !library.views) return
    let current = true
    library.views(viewsDocumentId, viewsPageId).then(
      (read) => {
        if (!current) return
        setPageViews(read)
        // Pick view is the default when the page has views (Q5).
        if (!regionTouched.current)
          setDraft((d) => ({ ...d, pickView: !!read?.views.length && !d.useCurrentView }))
      },
      () => current && setPageViews(null),
    )
    return () => {
      current = false
    }
  }, [library, viewsDocumentId, viewsPageId])

  const region = draftRegion(draft)
  const views = pageViews?.views ?? []
  const pickedView = region?.from ? viewOfRegionSource(views, region.from) : null
  const opensAt = region
    ? pickedView
      ? `view:${pickedView.id}`
      : region.from
        ? 'kept'
        : 'drawn'
    : draft.pickView
      ? ''
      : 'page'
  const chooseOpensAt = (value: string) => {
    regionTouched.current = true
    if (value === 'page') return change({ region: null, regionPageId: null, pickView: false })
    const view = value.startsWith('view:') ? views.find((v) => `view:${v.id}` === value) : null
    if (view && viewsPageId) {
      setError(null)
      const label =
        draft.kind === 'page'
          ? document.pages.find((page) => page.id === viewsPageId)?.label
          : targetPages?.find((page) => page.id === viewsPageId)?.label
      setDraft((d) => draftWithView(d, viewsPageId, view, pageViews?.sheet ?? label ?? ''))
    }
  }
  const regionRows = (draft.kind === 'page' || draft.kind === 'document') && (
    <FieldPanelRow
      title="Opens at"
      description="The whole page, a view the drawing index found on it, or a region drawn on it."
    >
      <div className="flex min-w-0 items-center gap-2">
        <FieldInputAdapter
          kind="select"
          aria-label="Opens at"
          data-testid="pdf-link-opens-at"
          value={opensAt}
          disabled={draft.useCurrentView}
          onValueChange={chooseOpensAt}
        >
          {opensAt === '' && (
            <option value="" disabled>
              Choose a view…
            </option>
          )}
          <option value="page">Whole page</option>
          {views.map((view) => (
            <option key={view.id} value={`view:${view.id}`}>
              {`View ${linkViewName(view)}`}
            </option>
          ))}
          {opensAt === 'kept' && region?.from && (
            <option value="kept">{`View ${linkViewName({ number: region.from.detail, title: region.from.title ?? null })}`}</option>
          )}
          {opensAt === 'drawn' && <option value="drawn">Drawn region</option>}
        </FieldInputAdapter>
        {props.onDrawRegion && (
          <Button
            variant="ghost"
            size="xs"
            data-testid="pdf-link-draw-region"
            disabled={draft.useCurrentView || !viewsPageId}
            onClick={() => {
              regionTouched.current = true
              props.onDrawRegion?.(draft)
            }}
          >
            <SquareDashed /> Draw region
          </Button>
        )}
      </div>
    </FieldPanelRow>
  )

  const others = (entries ?? []).filter((entry) => entry.id !== document.documentId)
  const submit = () => {
    const made = linkActionOfDraft(draft, { document, currentView, targetPages })
    if ('error' in made) return setError(made.error)
    setError(props.onSubmit(made.action))
  }
  const title = props.mode === 'create' ? 'Hyperlink' : 'Edit link'
  return (
    <PdfDialog
      open
      onOpenChange={(open) => {
        if (!open) props.onCancel()
      }}
      title={title}
      description="Choose what a click on the link opens: a page of this PDF, another PDF of the library or a web address."
      size="sm"
    >
      <PdfDialogBody>
        <RadioTab
          size="sm"
          aria-label="Link action"
          value={draft.kind}
          onValueChange={(value) => change({ kind: value as PdfLinkActionKind })}
        >
          {(Object.keys(KIND_LABELS) as PdfLinkActionKind[]).map((kind) => (
            <RadioTabItem key={kind} value={kind} data-testid={`pdf-link-kind-${kind}`}>
              {KIND_LABELS[kind]}
            </RadioTabItem>
          ))}
        </RadioTab>
        <FieldPanel orientation="horizontal" defaultLabelWidth={110} className="min-w-0">
          {draft.kind === 'page' && (
            <>
              <FieldPanelRow title="Page">
                <FieldInputAdapter
                  kind="select"
                  aria-label="Page"
                  data-testid="pdf-link-page"
                  value={(draft.useCurrentView ? currentView?.pageId : draft.pageId) ?? ''}
                  disabled={draft.useCurrentView}
                  onValueChange={(pageId) => change({ pageId })}
                >
                  {document.pages.map((page, index) => (
                    <option key={page.id} value={page.id}>
                      {pageOption(page, index)}
                    </option>
                  ))}
                </FieldInputAdapter>
              </FieldPanelRow>
              <FieldPanelRow
                title="Use current view"
                description="Open the page at the zoom and place shown now, not fitted."
              >
                <div className="flex h-7 items-center px-2">
                  <Checkbox
                    aria-label="Use current view"
                    data-testid="pdf-link-current-view"
                    disabled={!currentView}
                    checked={draft.useCurrentView}
                    onCheckedChange={(checked) => change({ useCurrentView: checked === true })}
                  />
                </div>
              </FieldPanelRow>
              {regionRows}
            </>
          )}
          {draft.kind === 'document' && (
            <>
              <FieldPanelRow title="PDF">
                <FieldInputAdapter
                  kind="select"
                  aria-label="PDF"
                  data-testid="pdf-link-document"
                  value={draft.documentId ?? ''}
                  disabled={!entries}
                  onValueChange={(id) => {
                    const entry = others.find((candidate) => candidate.id === id)
                    if (entry)
                      change({
                        documentId: entry.id,
                        fileName: entry.name,
                        targetPageId: null,
                        pageLabel: undefined,
                        pageIndex: undefined,
                      })
                  }}
                >
                  {draft.documentId && !others.some((entry) => entry.id === draft.documentId) && (
                    <option value={draft.documentId} disabled>
                      {draft.fileName || 'Not in the library'}
                    </option>
                  )}
                  {others.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.name}
                    </option>
                  ))}
                </FieldInputAdapter>
              </FieldPanelRow>
              <FieldPanelRow title="Page">
                <FieldInputAdapter
                  kind="select"
                  aria-label="Page of the PDF"
                  data-testid="pdf-link-document-page"
                  value={draft.targetPageId ?? ''}
                  disabled={!targetPages?.length}
                  onValueChange={(targetPageId) => change({ targetPageId })}
                >
                  {(targetPages ?? []).map((page, index) => (
                    <option key={page.id} value={page.id}>
                      {pageOption(page, index)}
                    </option>
                  ))}
                </FieldInputAdapter>
              </FieldPanelRow>
              {regionRows}
            </>
          )}
          {draft.kind === 'url' && (
            <FieldPanelRow title="Address">
              <FieldInputAdapter
                aria-label="Address"
                data-testid="pdf-link-url"
                autoFocus
                placeholder="https://example.com"
                value={draft.url}
                onChange={(event) => change({ url: event.target.value })}
              />
            </FieldPanelRow>
          )}
        </FieldPanel>
        {draft.kind === 'document' && entries && !others.length && (
          <p className="muted text-xs">The library has no other PDF to link to.</p>
        )}
      </PdfDialogBody>
      <PdfDialogActions
        error={error}
        onCancel={props.onCancel}
        submitLabel="OK"
        onSubmit={submit}
      />
    </PdfDialog>
  )
}

/** Locate file…: the library's PDFs (this one left out); a pick rewrites the link's target. */
export function PdfLocateFileDialog({
  library,
  excludeId,
  fileName,
  onPick,
  onCancel,
}: {
  library: PdfLinkLibraryPort
  /** The document the link is on. */
  excludeId: string
  /** The file the link names, said in the description. */
  fileName: string
  onPick: (entry: PdfLinkLibraryEntry) => void
  onCancel: () => void
}) {
  const entries = useLibraryEntries(library, true)
  const others = (entries ?? []).filter((entry) => entry.id !== excludeId)
  return (
    <PdfDialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel()
      }}
      title="Locate file"
      description={`Choose the PDF of the library that ${fileName || 'the link'} is now.`}
      size="sm"
    >
      <PdfDialogBody className="p-0">
        <p className="muted px-4 pt-3 text-xs">
          {`Choose the PDF of the library that ${fileName || 'the link'} is now. The link opens it from then on.`}
        </p>
        <Command loop>
          <CommandInput placeholder="Search the library…" aria-label="Search the library" />
          <CommandList>
            <CommandEmpty>{entries ? 'No PDF found' : 'Reading the library…'}</CommandEmpty>
            {others.map((entry) => (
              <CommandItem
                key={entry.id}
                value={`${entry.name} ${entry.id}`}
                data-testid="pdf-locate-file-entry"
                onSelect={() => onPick(entry)}
              >
                <span className="min-w-0 flex-1 truncate">{entry.name}</span>
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PdfDialogBody>
      <PdfDialogActions onCancel={onCancel} />
    </PdfDialog>
  )
}
