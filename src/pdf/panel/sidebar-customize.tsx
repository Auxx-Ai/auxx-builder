/**
 * The PDF sidebar's edit mode (sidebar customize plan): in place of the sections, the shared edit
 * list (`SidebarCustomizeList`, also the Estimator's) of the current tab's group: a grab handle
 * where the icon was, the label, a hint for a section that does not apply now, and a switch (on:
 * shown). Rows move by a drag or Alt+↑ / Alt+↓ on the handle; Space toggles a switch, Escape leaves
 * edit mode. Changes apply at once; Reset puts back the default order with every section shown.
 */
import { useLayoutEffect, useRef, useState } from 'react'
import { useTileWindow } from '../../app-windows/tile-window-context'
import type { PdfReader } from '../../integrations/pdf'
import { SidebarCustomizeList, SidebarCustomizeToggle } from '../../ui/components/sidebar-customize'
import type { PdfSidebarSectionId } from '../app/preferences'
import { useReaderOutline } from './reader-data'
import {
  PDF_SIDEBAR_SECTION_REGISTRY,
  type PdfSidebarAvailability,
  type PdfSidebarGroup,
  inPdfProjectWorkspace,
  pdfSidebarListedIds,
  pdfSidebarUnavailable,
} from './sidebar-section-registry'
import {
  type PdfSidebarSections,
  usePdfSidebarEditing,
  usePdfSidebarHidden,
  usePdfSidebarOrder,
} from './sidebar-sections'

export { customizeDropOrder, customizeMovedOrder } from '../../ui/components/sidebar-customize'

export interface PdfSidebarCustomizeProps {
  sections: PdfSidebarSections
  /** The active tab's group (C8): a board tab lists the board's sections. */
  group: PdfSidebarGroup
  /** Per section that does not apply now, its hint (C8); the row is greyed, still switched and moved. */
  unavailable?: Partial<Record<PdfSidebarSectionId, string>>
  /** Leaves edit mode (Escape). */
  onDone: () => void
}

export function PdfSidebarCustomize({
  sections,
  group,
  unavailable = {},
  onDone,
}: PdfSidebarCustomizeProps) {
  const order = usePdfSidebarOrder(sections)
  const hidden = usePdfSidebarHidden(sections)
  const scroller = useRef<HTMLDivElement>(null)
  // Inside a project the Project section is never drawn (P13), so it is not listed either.
  const [inProject, setInProject] = useState(false)
  useLayoutEffect(() => setInProject(inPdfProjectWorkspace(scroller.current)), [])
  const ids = pdfSidebarListedIds(order, group, inProject)
  return (
    <SidebarCustomizeList
      scrollerRef={scroller}
      entries={ids.map((id) => ({
        id,
        label: PDF_SIDEBAR_SECTION_REGISTRY[id].label,
        icon: PDF_SIDEBAR_SECTION_REGISTRY[id].icon,
      }))}
      isShown={(id) => !hidden.includes(id)}
      onShownChange={(id, shown) => sections.setHidden(id, !shown)}
      onOrderChange={(next) => sections.setOrder(next)}
      hints={unavailable}
      onReset={() => sections.resetLayout()}
      onDone={onDone}
    />
  )
}

/**
 * The cog right of the sidebar's search field (C2, C3): edit mode; while editing a check, Done.
 * Escape on it leaves edit mode as in the list.
 */
export function PdfSidebarCustomizeToggle({
  sections,
  className,
}: {
  sections: PdfSidebarSections
  /** The button's size where it sits beside smaller buttons (the sidebar's search field's). */
  className?: string
}) {
  const editing = usePdfSidebarEditing(sections)
  return (
    <SidebarCustomizeToggle
      editing={editing}
      onEditingChange={(next) => sections.setEditing(next)}
      className={className}
    />
  )
}

/**
 * What the app knows of the active PDF tab for the greyed rows (C8); Bookmarks and PDF layers are
 * read from `reader` while the list is open.
 */
export interface PdfSidebarCustomizeFacts
  extends Omit<PdfSidebarAvailability, 'bookmarks' | 'pdfLayers'> {
  reader: PdfReader | null
  /** The document has its own outline (shown under Bookmarks). */
  outline: boolean
}

/**
 * The sidebar body in edit mode: the list, with the hints of the PDF sections that do not apply
 * (`pdfSidebarUnavailable`). Mounted only while editing, so the outline is read only then.
 */
export function PdfSidebarCustomizeBody({
  sections,
  group,
  facts,
}: {
  sections: PdfSidebarSections
  group: PdfSidebarGroup
  facts?: PdfSidebarCustomizeFacts
}) {
  const tile = useTileWindow()
  const { bookmarks, layers } = useReaderOutline(facts?.reader ?? null)
  const unavailable =
    facts && group === 'pdf'
      ? pdfSidebarUnavailable({
          ...facts,
          bookmarks: facts.reader ? bookmarks.length > 0 || facts.outline : undefined,
          pdfLayers: facts.reader ? layers.length > 0 : undefined,
        })
      : undefined
  return (
    <PdfSidebarCustomize
      sections={sections}
      group={group}
      unavailable={unavailable}
      onDone={() => {
        sections.setEditing(false)
        tile.document.querySelector<HTMLElement>('[data-sidebar-customize-toggle]')?.focus()
      }}
    />
  )
}
