import { EyeOff } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'
import { IconButton } from '../../ui/components/icon-button'
import { SectionRow as SharedSectionRow } from '../../ui/components/section-row'
import { useSectionStore } from '../../ui/section-state'
import type { PdfSidebarSectionId } from '../app/preferences'
import {
  PDF_SIDEBAR_SECTION_DEFAULT_ROWS,
  pdfSectionShown,
  pdfSectionShownForNow,
  usePdfSidebarSections,
} from './sidebar-sections'

export { type SectionSelection, sectionChecked } from '../../ui/components/section-row'

/**
 * The sections search mode keeps: the tab's search and the set's, Bookmarks (shown only with
 * matches then), and a board tab's own sections, which its own search filters. Every other section
 * is not drawn while the search field holds a query.
 */
const SEARCH_MODE_SECTIONS: ReadonlySet<PdfSidebarSectionId> = new Set([
  'text',
  'setSearch',
  'bookmarks',
  'boardReferences',
  'boardSources',
  'boardContents',
  'boardRelated',
  'boardNavigator',
])

/**
 * How section `id` is drawn (sidebar customize plan, C9 to C11): not at all while the user hid
 * it or while searching hides it (FN21), with the Keep shown mark while a command shows it for
 * now; always shown without an id or outside the app (unit tests).
 */
export function usePdfSectionVisibility(
  id: PdfSidebarSectionId | undefined,
): 'shown' | 'hidden' | 'shownForNow' {
  const sections = usePdfSidebarSections()
  const searchHides = !!id && sections?.searchKey != null && !SEARCH_MODE_SECTIONS.has(id)
  return useSectionStore(sections?.store, (value) => {
    if (!value || !id) return 'shown'
    if (searchHides) return 'hidden'
    if (!pdfSectionShown(value, id)) return 'hidden'
    return pdfSectionShownForNow(value, id) ? 'shownForNow' : 'shown'
  })
}

/**
 * The header button of a hidden section a command shows for now (C11): a click keeps it shown
 * (the setting becomes shown).
 */
export function PdfSectionKeepShown({ id }: { id: PdfSidebarSectionId }) {
  const sections = usePdfSidebarSections()
  return (
    <IconButton
      label="Hidden section, shown for now. Keep shown"
      size="icon-xs"
      data-pdf-section-keep-shown={id}
      onClick={() => sections?.setHidden(id, false)}
    >
      <EyeOff />
    </IconButton>
  )
}

/** `actions` with the Keep shown mark first while section `id` is shown for now. */
export function withKeepShownAction(
  id: PdfSidebarSectionId | undefined,
  visibility: ReturnType<typeof usePdfSectionVisibility>,
  actions: ReactNode,
): ReactNode {
  if (!id || visibility !== 'shownForNow') return actions
  return (
    <>
      <PdfSectionKeepShown id={id} />
      {actions}
    </>
  )
}

/**
 * A PDF sidebar section's heading (`src/ui/components/section-row.tsx`, shared with the builder
 * since `BS-1`), with the PDF sections' default row counts (unless given). A section the user hid
 * renders nothing, header, rows and split alike; one shown for now has the Keep shown mark (sidebar
 * customize plan).
 */
export function SectionRow(props: ComponentProps<typeof SharedSectionRow>) {
  const id = props.sectionId as PdfSidebarSectionId | undefined
  const visibility = usePdfSectionVisibility(id)
  if (visibility === 'hidden') return null
  return (
    <SharedSectionRow
      {...props}
      actions={withKeepShownAction(id, visibility, props.actions)}
      defaultRows={props.defaultRows ?? (id ? PDF_SIDEBAR_SECTION_DEFAULT_ROWS[id] : undefined)}
    />
  )
}
