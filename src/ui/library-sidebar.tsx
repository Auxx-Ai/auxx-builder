/**
 * The library dialog's sidebar: the smart folders under Favorites, Documents and Resources, with
 * the cloud the Locations (this browser, then each organization), and Trash at the bottom, as one
 * radio group. Below 40rem (`sm`) it is hidden and `LibraryPlaceSelect` lists the same entries.
 * Each entry carries `data-library-place` (its place key), the hook for dropping rows on it;
 * `footer` is the slot under the entries (an organization's storage use and role). Drawn by the
 * generic `DialogSidebar`.
 */
import type { ReactNode } from 'react'
import { PDF_ONLY } from '../config/app-edition'
import type { ColourIconId } from './colour-icons/action-icon'
import { SIDEBAR_ICON_PX, SidebarIcon } from './icons/sidebar-icon'
import {
  DialogSidebar,
  type DialogSidebarGroup,
  type DialogSidebarItem,
  DialogSidebarSelect,
} from './dialog-sidebar'
import { cn } from './lib/utils'
import type { LibraryPlace, LibrarySidebarEntry, LibrarySmartView } from './library-places'

const LIBRARY_LABEL = PDF_ONLY ? 'Library' : 'Design library'

const GROUPS: readonly DialogSidebarGroup[] = [
  { id: 'favorites', label: 'Favorites' },
  { id: 'documents', label: 'Documents' },
  { id: 'resources', label: 'Resources' },
  { id: 'locations', label: 'Locations' },
  { id: 'trash', ariaLabel: 'Trash', pinBottom: true },
]

/**
 * The colour icon of each place (INVENTORY.md batch 14). Archived, Unfiled, This browser and an
 * organization have no drawing of their own: the closest folder and project icons stand in.
 */
const PLACE_ICON_IDS: Readonly<Record<LibrarySmartView | 'trash' | 'local', ColourIconId>> = {
  recents: 'recent',
  designs: 'doc-design',
  pdfs: 'doc-pdf',
  sets: 'doc-project',
  archived: 'doc-folder',
  unfiled: 'doc-folder-open',
  templates: 'view-templates',
  guides: 'guide-entry',
  estimates: 'doc-estimate',
  bids: 'bid-outcome',
  'design-families': 'family-editor',
  'design-templates': 'save-template',
  'cost-books': 'cost-book',
  trash: 'delete',
  local: 'doc-folder',
}

/** The sidebar icon of `place`, at `size` px (the sidebar's 16 unless larger, as an empty state's). */
export function placeIcon(place: LibraryPlace, size = SIDEBAR_ICON_PX): ReactNode {
  const id = place.startsWith('org:')
    ? 'projects'
    : PLACE_ICON_IDS[place as keyof typeof PLACE_ICON_IDS]
  return <SidebarIcon id={id} size={size} />
}

function sidebarItems(entries: readonly LibrarySidebarEntry[]): DialogSidebarItem<LibraryPlace>[] {
  return entries.map((entry) => ({
    value: entry.place,
    label: entry.label,
    icon: placeIcon(entry.place),
    group: entry.group,
    data: { 'data-library-place': entry.place },
  }))
}

export function LibrarySidebar({
  entries,
  value,
  onValueChange,
  className,
  footer,
}: {
  entries: readonly LibrarySidebarEntry[]
  value: LibraryPlace
  onValueChange: (place: LibraryPlace) => void
  className?: string
  footer?: ReactNode
}) {
  return (
    <DialogSidebar
      aria-label="Library places"
      listLabel={`${LIBRARY_LABEL} sections`}
      className={cn('library-sidebar', className)}
      items={sidebarItems(entries)}
      groups={GROUPS}
      value={value}
      onValueChange={onValueChange}
      footer={footer}
    />
  )
}

/** The sidebar's entries as a select, for narrow screens (inside the search field). */
export function LibraryPlaceSelect({
  entries,
  value,
  onValueChange,
}: {
  entries: readonly LibrarySidebarEntry[]
  value: LibraryPlace
  onValueChange: (place: LibraryPlace) => void
}) {
  return (
    <DialogSidebarSelect
      aria-label={`${LIBRARY_LABEL} section`}
      items={sidebarItems(entries)}
      value={value}
      onValueChange={onValueChange}
    />
  )
}
