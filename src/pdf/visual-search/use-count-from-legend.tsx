/**
 * Count from legend in the PDF app: the right-click menu's entry over a legend view and the dialog
 * (`./count-from-legend-dialog.tsx`). The legend views of the right-clicked page come from the
 * drawing index's stored views (`viewKindOf`: a title naming a legend or key), its table from the
 * stored tables, both read once per page when the menu opens on it; nothing is read from the page
 * until the dialog opens. `open` is the entry the Visual Search tool's action bar offers
 * (`legendViewsOf` lists a document's legends from its index).
 */
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import type { PdfPoint } from '../../integrations/pdf'
import { ListChecks } from 'lucide-react'
import { ActionBarButton } from '../../shell/ui/editor-action-status'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../ui/components/dropdown-menu'
import { toast } from '../../ui/components/sonner'
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfContextMenuPageEntry } from '../context-menu/pdf-context-menu'
import { drawingIndexStore, readIndexEntry, storeIndexKey } from '../drawing-index/cache'
import type { DocumentIndex } from '../drawing-index/index-view'
import { type TablesEntry, type ViewsEntry, viewKindOf } from '../drawing-index/passes'
import type { PdfDocument } from '../model/document'
import type { SheetStore } from '../store/types'
import { CountFromLegendDialog, type LegendViewRef } from './count-from-legend-dialog'
import { readLegend } from './legend'
import type { LegendSearchFn } from './count-from-legend'
import type { VisualMatchPage } from './matchers'
import { runVisualSearch, type VisualSearchMember, type VisualSearchSources } from './run'
import type { VisualSearchOptions } from './model'

/** Defaults of SSR-D6 and SSR-D7: the set, plans and RCPs counted. */
export const LEGEND_SEARCH_OPTIONS: VisualSearchOptions = Object.freeze({
  anySize: false,
  sameRotation: false,
  scope: { kind: 'set' },
  countedViewKinds: ['plan', 'rcp'],
}) as VisualSearchOptions

/** The legend views of an indexed document, sheet by sheet (the Visual Search section's list). */
export function legendViewsOf(index: DocumentIndex): LegendViewRef[] {
  return (index.sheets ?? []).flatMap((sheet) =>
    (sheet.views ?? [])
      .filter((view) => view.kind === 'legend')
      .map((view) => ({
        documentId: index.documentId,
        pageId: sheet.pageId,
        title: view.title,
        sheet: sheet.sheetNumber,
        boxMm: view.boxMm,
      })),
  )
}

const area = (b: LegendViewRef['boxMm']) => (b.maxX - b.minX) * (b.maxY - b.minY)

/**
 * The dialog's search over `SSR-2`'s set walk: the legend's rows searched together in one run, from
 * the legend's page, across the set (PJ-7's current revisions).
 */
export function legendSearch(input: {
  sources: () => VisualSearchSources | null
  origin: () => { documentId: string; pageId: string | null } | null
  members?: () => readonly VisualSearchMember[] | undefined
  keepPage?: (documentId: string, pageId: string) => boolean
}): LegendSearchFn {
  return async ({ templates, options, signal, onPage }) => {
    const sources = input.sources()
    const origin = input.origin()
    if (!sources || !origin) throw new Error('Visual Search is not ready yet: try again shortly.')
    const members = input.members?.()
    const outcome = await runVisualSearch(
      {
        templates,
        options,
        origin,
        ...(members?.length ? { members } : {}),
        ...(input.keepPage ? { keepPage: input.keepPage } : {}),
        signal: signal ?? new AbortController().signal,
        status: 'Count from legend',
        onPage: ({ templateIndex, result }) => onPage?.(templateIndex, result),
      },
      sources,
    )
    return outcome.runs
  }
}

/** What the legend reads of the document's sheet store (each page's index in its own file). */
export type CountFromLegendStore = Pick<SheetStore, 'indexKeyOf' | 'indexOf'>

export interface CountFromLegendDeps {
  document: PdfDocument | null
  /** The document's sheet store: the stored views and tables of a page are its own file's. */
  store: CountFromLegendStore | null
  /** The page the right-click menu is open on, or null. */
  contextPageId: string | null
  /** The open document's page linework (with paths) and text; null without a reader. */
  readPage(pageId: string): Promise<VisualMatchPage> | null
  /** `runVisualSearch` over the set, as the dialog calls it (`legendSearch`). */
  search: LegendSearchFn
  /** Runs the mutation as one undo step: the refusal, or null. */
  apply(mutation: HistoryMutation<PdfDocument>): string | null
  /** The markups' author (asked for when not known yet). */
  author(): string | Promise<string>
}

export interface CountFromLegend {
  /** The page menu's entry when `point` lies in a legend view of `pageId`. */
  pageEntries(pageId: string | null, point: PdfPoint | null): PdfContextMenuPageEntry[]
  open(legend: LegendViewRef): void
  dialog: ReactNode
}

export function useCountFromLegend(deps: CountFromLegendDeps): CountFromLegend {
  const { document, store, contextPageId } = deps
  const latest = useRef(deps)
  latest.current = deps
  const [legends, setLegends] = useState<{ pageId: string; views: LegendViewRef[] } | null>(null)
  const [opened, setOpened] = useState<LegendViewRef | null>(null)

  useEffect(() => {
    if (!document || !store || !contextPageId) return
    let live = true
    const page = document.pages.find((item) => item.id === contextPageId)
    const key = storeIndexKey(
      store,
      { documentId: document.documentId, pageId: contextPageId },
      'views',
    )
    void readIndexEntry<ViewsEntry>(key).then((entry) => {
      if (!live) return
      setLegends({
        pageId: contextPageId,
        views: (entry?.value.views ?? [])
          .filter((view) => viewKindOf(view.title) === 'legend')
          .map((view) => ({
            documentId: document.documentId,
            pageId: contextPageId,
            title: view.title,
            sheet: page?.label ?? null,
            boxMm: view.boxMm,
            titleBoxMm: view.titleBoxMm,
          })),
      })
    })
    return () => {
      live = false
    }
  }, [document, store, contextPageId])

  const read = useCallback(async (legend: LegendViewRef) => {
    const { document: now, store: sheets, readPage } = latest.current
    if (!now || !sheets) throw new Error('Open a PDF first.')
    const pending = readPage(legend.pageId)
    if (!pending) throw new Error('The PDF is not read yet.')
    const ref = { documentId: now.documentId, pageId: legend.pageId }
    const [page, tables] = await Promise.all([
      pending,
      readIndexEntry<TablesEntry>(storeIndexKey(sheets, ref, 'tables')),
    ])
    const b = legend.boxMm
    return readLegend({
      linework: page.linework,
      runs: page.text.runs,
      boxMm: b,
      table:
        tables?.value.tables.find(
          (table) =>
            table.boxMm.minX < b.maxX &&
            b.minX < table.boxMm.maxX &&
            table.boxMm.minY < b.maxY &&
            b.minY < table.boxMm.maxY,
        ) ?? null,
      ...(legend.titleBoxMm ? { excludeMm: [legend.titleBoxMm] } : {}),
      documentId: now.documentId,
      // The page's place in the page order, as the set walk names pages.
      pageIndex: Math.max(
        0,
        now.pages.findIndex((item) => item.id === legend.pageId),
      ),
    })
  }, [])

  const pageEntries = (pageId: string | null, point: PdfPoint | null) => {
    if (!pageId || !point || legends?.pageId !== pageId) return []
    const under = legends.views
      .filter(
        (view) =>
          point.x >= view.boxMm.minX &&
          point.x <= view.boxMm.maxX &&
          point.y >= view.boxMm.minY &&
          point.y <= view.boxMm.maxY,
      )
      .sort((a, b) => area(a.boxMm) - area(b.boxMm))[0]
    if (!under) return []
    return [
      {
        id: 'count-from-legend',
        label: 'Count from legend…',
        separator: true,
        run: () => setOpened(under),
      },
    ]
  }

  const dialog = document ? (
    <CountFromLegendDialog
      open={!!opened}
      onOpenChange={(open) => !open && setOpened(null)}
      document={document}
      legend={opened}
      read={read}
      search={deps.search}
      options={LEGEND_SEARCH_OPTIONS}
      apply={(mutation) => latest.current.apply(mutation)}
      author={() => latest.current.author()}
      onCounted={(message) => toast(message)}
    />
  ) : null

  return { pageEntries, open: setOpened, dialog }
}

/**
 * Count from legend in the Visual Search tool's action bar: the legend views of the PDF in front
 * from its stored drawing index (read again when another PDF comes to the front or its pages
 * change: through its sheet store, each page's own file, named by the view's document). One legend
 * opens its dialog; several are listed in the button's menu. None: no button.
 */
export function CountFromLegendBarButton({
  document,
  store,
  onOpen,
}: {
  document: PdfDocument | null
  store: CountFromLegendStore | null
  onOpen(legend: LegendViewRef): void
}) {
  const [legends, setLegends] = useState<LegendViewRef[]>([])
  const latest = useRef({ document, store })
  latest.current = { document, store }
  const key = document ? `${document.documentId}:${document.pages.length}` : ''
  useEffect(() => {
    const { document: now, store: sheets } = latest.current
    if (!now || !sheets) return setLegends([])
    let live = true
    const refs = now.pages.map((page) => ({ documentId: now.documentId, pageId: page.id }))
    void sheets.indexOf(refs, { store: drawingIndexStore() }).then(
      (indexes) =>
        live &&
        setLegends(
          indexes.flatMap((index) =>
            legendViewsOf(index).map((legend) => ({ ...legend, documentId: now.documentId })),
          ),
        ),
      () => live && setLegends([]),
    )
    return () => {
      live = false
    }
  }, [key, store])
  if (!legends.length) return null
  const button = (
    <ActionBarButton
      label="Count from legend…"
      icon={<ListChecks aria-hidden="true" />}
      data-testid="count-from-legend-bar"
      {...(legends.length === 1 && { onClick: () => onOpen(legends[0]!) })}
    />
  )
  if (legends.length === 1) return button
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {legends.map((legend) => (
          <DropdownMenuItem
            key={`${legend.documentId}:${legend.pageId}:${legend.boxMm.minX}:${legend.boxMm.minY}`}
            onSelect={() => onOpen(legend)}
          >
            {[legend.sheet, legend.title].filter(Boolean).join(' · ') || 'Legend'}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
