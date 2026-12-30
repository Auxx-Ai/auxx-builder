/**
 * Sheet history: a project sheet's revisions in register order, each "A-201 Rev 2 · Bulletin 3 ·
 * 2026-11-04", the current one marked, an earlier one opened read-only (**Open revision**: the
 * Versions view over the sheet's revision stack, `revision-stack.ts`). One list for the three
 * places that show it: the Inspector's Page section (`SheetHistoryRows`), a row's menu in the
 * Sheets section (`SheetHistoryMenuItems`) and the page's right-click menu
 * (`sheetHistoryPageEntries`). Passive (SR4): nothing here asks for a review.
 *
 * `useVersionViewSource` is what the Versions view shows: on a project tab the revision stack of
 * the sheet (any earlier revision, its snapshot markups, its own sheet file), else a PDF's earlier
 * version (`versionViewDocument`).
 */
import { History } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { ProjectSheetStorage } from '../../persistence/project-sheet-storage'
import { Button } from '../../ui/components/button'
import { FieldPanelRow } from '../../ui/field-panel'
import { RowMenuItem, RowMenuSeparator } from '../../ui/row-menu'
import type { PdfContextMenuPageEntry } from '../context-menu/pdf-context-menu'
import type { PdfDocument } from '../model/document'
import {
  type RevisionStack,
  revisionBanner,
  revisionEntryLabel,
  revisionStackOf,
} from '../revisions/revision-stack'
import { readRevisionSnapshot } from '../revisions/snapshot'
import type { PageContentOf, PageRef, PageRevision, SheetStore } from '../store/types'
import type { PdfSession } from '../session/pdf-session'
import { versionViewDocument } from './document-source'
import type { SheetStores } from './use-sheet-stores'

/** One revision of a sheet as the history lists it. */
export interface SheetHistoryEntry {
  /** The revision's page (what Open revision opens). */
  pageId: string
  /** "A-201 Rev 2 · Bulletin 3 · 2026-11-04". */
  label: string
  current: boolean
}

/**
 * The history of the sheet `ref` names, oldest first, current last; empty when the store has no
 * register sheets or the sheet has one revision (nothing to show).
 */
export function sheetHistoryOf(
  store: Pick<SheetStore, 'sheetRevisions'> | null | undefined,
  ref: PageRef,
): SheetHistoryEntry[] {
  return revisionHistory(store?.sheetRevisions?.(ref) ?? [])
}

/**
 * A sheet's history from its revisions, oldest first (a store's `revisionsOf` or `sheetRevisions`);
 * empty for a sheet with one revision.
 */
export function revisionHistory(
  revisions: readonly Pick<PageRevision, 'pageId' | 'label' | 'issue' | 'current'>[],
): SheetHistoryEntry[] {
  if (revisions.length < 2) return []
  return revisions.map((revision) => ({
    pageId: revision.pageId,
    label: revisionEntryLabel(revision),
    current: revision.current,
  }))
}

/** The history of page `pageId` of the open tab `documentId` (a project tab's; else empty). */
export function tabSheetHistory(
  sheetStores: Pick<SheetStores, 'projectTab'>,
  documentId: string | null | undefined,
  pageId: string | null | undefined,
): SheetHistoryEntry[] {
  if (!documentId || !pageId) return []
  return sheetHistoryOf(sheetStores.projectTab(documentId)?.store(), { documentId, pageId })
}

const currentText = (entry: SheetHistoryEntry) => `${entry.label} (current)`

/** The Inspector's Page section: the sheet's revisions, earlier ones to open read-only. */
export function SheetHistoryRows({
  entries,
  onOpen,
  onCompare,
}: {
  entries: readonly SheetHistoryEntry[]
  onOpen?: (pageId: string) => void
  /** Compare with previous version on the current revision. */
  onCompare?: () => void
}) {
  if (entries.length < 2) return null
  return (
    <FieldPanelRow
      title="Revisions"
      description="The sheet's revisions in the register; earlier ones open read-only."
    >
      <div className="flex w-full flex-col" data-testid="pdf-sheet-history">
        {entries.map((entry) =>
          entry.current ? (
            <span
              key={entry.pageId}
              className="px-3 py-1 text-sm"
              data-sheet-history-current={entry.pageId}
            >
              {currentText(entry)}
            </span>
          ) : (
            <Button
              key={entry.pageId}
              variant="ghost"
              size="xs"
              className="w-full justify-start"
              disabled={!onOpen}
              aria-label={`Open revision ${entry.label}`}
              data-sheet-history-entry={entry.pageId}
              onClick={() => onOpen?.(entry.pageId)}
            >
              {entry.label}
            </Button>
          ),
        )}
        {onCompare && (
          <Button
            variant="ghost"
            size="xs"
            className="w-full justify-start"
            data-testid="pdf-page-compare-previous"
            onClick={onCompare}
          >
            Compare with previous version
          </Button>
        )}
      </div>
    </FieldPanelRow>
  )
}

/** A Sheets section row's menu: the sheet's revisions, newest first, earlier ones to open. */
export function SheetHistoryMenuItems({
  entries,
  onOpen,
}: {
  entries: readonly SheetHistoryEntry[]
  onOpen: (pageId: string) => void
}) {
  if (entries.length < 2) return null
  return (
    <>
      <RowMenuSeparator />
      {[...entries].reverse().map((entry) => (
        <RowMenuItem
          key={entry.pageId}
          disabled={entry.current}
          data-testid={`sheet-history-${entry.pageId}`}
          onSelect={() => onOpen(entry.pageId)}
        >
          <History />
          {entry.current ? currentText(entry) : `Open revision ${entry.label}`}
        </RowMenuItem>
      ))}
    </>
  )
}

/** The page's right-click menu (Page submenu): the sheet's revisions, newest first. */
export function sheetHistoryPageEntries(
  entries: readonly SheetHistoryEntry[],
  onOpen: (pageId: string) => void,
): PdfContextMenuPageEntry[] {
  if (entries.length < 2) return []
  return [...entries].reverse().map((entry, index) => ({
    id: `sheet-revision-${entry.pageId}`,
    label: entry.current ? currentText(entry) : `Open revision ${entry.label}`,
    ...(index === 0 ? { separator: true } : {}),
    ...(entry.current ? { disabled: true } : {}),
    run: () => {
      if (!entry.current) onOpen(entry.pageId)
    },
  }))
}

/** What the Versions view shows (`PdfVersionViewer`'s props but `pageId`, `dark`, `onClose`). */
export interface VersionViewSource {
  document: PdfDocument
  contentOf: PageContentOf
  openContent?: (pageId: string) => unknown
  banner?: string
  title?: string
}

export interface VersionViewSourceInput {
  session: Pick<PdfSession, 'get'> | null
  sheetStores: Pick<
    SheetStores,
    'viewOf' | 'projectTab' | 'projectTabs' | 'pageContentOf' | 'storeFor'
  >
  storage: Pick<ProjectSheetStorage, 'getRecords'>
  /** The version asked for (`versionView`), or null. */
  view: { documentId: string; pageId: string } | null
}

/**
 * The Versions view's source for `view`: on a project tab the sheet's revision stack (made once per
 * version opened; null while its snapshots are read), else the PDF's earlier version; null when
 * neither shows it.
 */
export function useVersionViewSource(input: VersionViewSourceInput): VersionViewSource | null {
  const { view, sheetStores } = input
  const tab = view ? sheetStores.projectTab(view.documentId) : null
  const store = tab?.store() ?? null
  const key = view && tab && store ? `${view.documentId}\n${view.pageId}` : null
  const [made, setMade] = useState<{ key: string; stack: RevisionStack | null } | null>(null)
  const latest = useRef({ store, tab, storage: input.storage })
  latest.current = { store, tab, storage: input.storage }
  useEffect(() => {
    const { store: from, tab: on, storage } = latest.current
    if (!key || !from || !on) return
    const [documentId, pageId] = key.split('\n')
    let live = true
    void revisionStackOf(
      from,
      { documentId, pageId },
      {
        readSnapshot: (sheetId, revisionPageId) =>
          readRevisionSnapshot(storage, on.projectId, sheetId, revisionPageId),
      },
    )
      .catch(() => null)
      .then((stack) => {
        if (live) setMade({ key, stack })
      })
    return () => {
      live = false
    }
  }, [key])
  if (!view) return null
  if (key) {
    if (made?.key !== key) return null
    const stack = made.stack
    if (stack?.revisions.some((revision) => revision.pageId === view.pageId))
      return {
        document: stack.document,
        contentOf: stack.contentOf,
        openContent: (pageId) => stack.open(pageId),
        banner: revisionBanner(stack.revisions, view.pageId),
        title: 'Earlier revision',
      }
  }
  const document = versionViewDocument(input.session, sheetStores, view)
  if (!document) return null
  return {
    document,
    contentOf: sheetStores.pageContentOf(view.documentId),
    openContent: (pageId) =>
      sheetStores.storeFor(view.documentId)?.openContent?.({ documentId: view.documentId, pageId }),
  }
}
