import { AppWindow, FolderOpen, Library, X } from 'lucide-react'
import { SidebarIcon } from './icons/sidebar-icon'
import type { ReactNode } from 'react'
import { Count, countText } from './components/count'
import { DropdownMenuItem } from './components/dropdown-menu'
import { SectionRow } from './components/section-row'
import { Spinner } from './components/spinner'
import { TreeRow } from './components/tree-row'
import { TreeRowList } from './components/tree-row-list'
import { prefetchDocumentApp } from '../shell/app-prefetch'
import { newWindowOffered, openInNewWindow, windowTargetOf } from '../shell/document-windows'
import { DocumentIcon } from './document-icon'
import type { RecentDocument } from './recent-documents'
import { RecentKindIcon } from './recent-kind-icon'
import { FAMILY_DOCUMENT_LABEL } from './family-document-icon'
import { RowContextMenu, RowMenu, RowMenuItem } from './row-menu'

/**
 * A sidebar's Recent section, as Bluebeam's Recent Files: the documents opened last, newest first,
 * the shown one included and marked (`useRecentDocuments` with `includeShown`), so the list stays
 * the same when the active document changes; each opens on a click; its ⋯ menu (or a right-click)
 * opens it or takes it off the list. Its folder (desktop) is the row's tooltip. `onShowAll` adds
 * Show all in Library to its menu. Hidden while there is nothing recent. Shared by the PDF sidebar,
 * the builder's (builder sidebar plan) and the Estimator's.
 */
export function RecentSection({
  documents,
  open,
  onOpenChange,
  onShowAll,
  countTestId,
  actions,
}: {
  documents: readonly RecentDocument[]
  open: boolean
  onOpenChange: (open: boolean) => void
  onShowAll?: () => void
  /** The count's `data-testid`; absent: the shared one. */
  countTestId?: string
  /** The header's icon buttons (`SectionRow`'s `actions`), as the PDF sidebar's Keep shown mark. */
  actions?: ReactNode
}) {
  if (documents.length === 0) return null
  return (
    <SectionRow
      sectionId="recent"
      label="Recent"
      icon={<SidebarIcon id="recent" />}
      open={open}
      onToggle={() => onOpenChange(!open)}
      actions={actions}
      secondary={
        <Count
          value={documents.length}
          title={countText(documents.length, 'recent document', 'recent documents')}
          testId={countTestId}
        />
      }
      description="The documents opened last; a click opens one."
      menu={
        onShowAll && (
          <DropdownMenuItem onSelect={onShowAll}>
            <Library />
            Show all in Library
          </DropdownMenuItem>
        )
      }
    >
      <TreeRowList
        items={[...documents]}
        getKey={(document) => document.key}
        renderRow={(document) => {
          const menu = (
            <>
              <RowMenuItem onSelect={() => document.open()}>
                <FolderOpen />
                Open
              </RowMenuItem>
              {newWindowOffered() && document.libraryId && (
                // document-windows.md, DW13: its window, or a browser tab on the web.
                <RowMenuItem
                  onSelect={() => {
                    const target = windowTargetOf(document.kind, document.libraryId!)
                    if (target) void openInNewWindow(target)
                  }}
                >
                  <AppWindow />
                  Open in new window
                </RowMenuItem>
              )}
              <RowMenuItem onSelect={() => document.remove()}>
                <X />
                Remove from Recent
              </RowMenuItem>
            </>
          )
          return (
            <RowContextMenu items={menu}>
              <TreeRow
                compact
                depth={1}
                icon={
                  document.opening ? (
                    <Spinner aria-label="Opening" />
                  ) : (
                    <DocumentIcon id={document.libraryId}>
                      <RecentKindIcon kind={document.kind} role={document.role} />
                    </DocumentIcon>
                  )
                }
                label={document.name}
                description={
                  document.detail ??
                  (document.role === 'family' ? FAMILY_DOCUMENT_LABEL : undefined)
                }
                active={document.current}
                // Pointed at: the app that opens it is loaded ahead.
                onPreviewChange={(on) =>
                  on && !document.current && prefetchDocumentApp(document.kind)
                }
                onClick={() => document.open()}
                trailing={<RowMenu label={`Recent actions ${document.name}`}>{menu}</RowMenu>}
              />
            </RowContextMenu>
          )
        }}
      />
    </SectionRow>
  )
}
