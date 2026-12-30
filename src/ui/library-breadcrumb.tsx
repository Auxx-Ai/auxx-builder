/**
 * The library dialog's breadcrumb bar: Back and Forward through the places visited, and the crumbs
 * of the shown place (Location › Smart folder, or Location › Folder), each but the last a link. The
 * navigation state is `LibraryNav` (`library-places.ts`); keyboard shortcuts (⌘[ ⌘] ⌘↑) are LF-2's,
 * on the same functions.
 */
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Fragment } from 'react'
import { IconButton } from './components/icon-button'
import type { LibraryCrumb, LibraryLocation } from './library-places'

export function LibraryBreadcrumb({
  crumbs,
  canBack,
  canForward,
  onBack,
  onForward,
  onGo,
}: {
  crumbs: readonly LibraryCrumb[]
  canBack: boolean
  canForward: boolean
  onBack: () => void
  onForward: () => void
  onGo: (location: LibraryLocation) => void
}) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-0.5">
      <IconButton label="Back" size="icon-xs" disabled={!canBack} onClick={onBack}>
        <ChevronLeft />
      </IconButton>
      <IconButton label="Forward" size="icon-xs" disabled={!canForward} onClick={onForward}>
        <ChevronRight />
      </IconButton>
      <nav aria-label="Library path" className="ml-1 min-w-0 flex-1">
        <ol className="flex min-w-0 items-center gap-1 text-xs">
          {crumbs.map((crumb, i) => {
            const last = i === crumbs.length - 1
            return (
              <Fragment
                key={`${crumb.location.place}/${crumb.location.smart ?? ''}/${crumb.location.folderId ?? ''}`}
              >
                {i > 0 && (
                  <li aria-hidden className="shrink-0 text-muted-foreground">
                    ›
                  </li>
                )}
                <li className="min-w-0 truncate">
                  {last ? (
                    <span aria-current="location" className="font-medium">
                      {crumb.label}
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="truncate rounded text-muted-foreground hover:text-foreground hover:underline focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-ring"
                      onClick={() => onGo(crumb.location)}
                    >
                      {crumb.label}
                    </button>
                  )}
                </li>
              </Fragment>
            )
          })}
        </ol>
      </nav>
    </div>
  )
}
