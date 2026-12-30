/**
 * The PDF sidebar's sections as the edit list shows them (sidebar customize plan): per section its
 * label and icon as its header shows them, and its group (C8: a PDF tab lists the PDF's sections, a
 * board tab the board's). The search hits are never listed (C7).
 */
import type { ComponentType } from 'react'
import type { ColourIconId } from '../../ui/colour-icons/action-icon'
import { sidebarIconComponent } from '../../ui/icons/sidebar-icon'
import { capabilityRefusal, type SheetStoreCapabilities } from '../store/types'
import { CATEGORIES_LABEL } from '../takeoff/categories'
import {
  PDF_SIDEBAR_SECTION_IDS,
  type PdfSidebarSectionId,
  pdfSidebarSectionHideable,
} from '../app/preferences'

/** The sections of a PDF tab or of a board tab (C8). */
export type PdfSidebarGroup = 'pdf' | 'board'

export interface PdfSidebarSectionEntry {
  label: string
  /** The header's colour icon (CI12). */
  iconId: ColourIconId
  /** The same icon as a component, for the edit list. */
  icon: ComponentType<{ 'aria-hidden'?: boolean | 'true' }>
  group: PdfSidebarGroup
}

/** A section's group: the board's sections are those whose id starts with `board`. */
export const pdfSidebarSectionGroup = (id: PdfSidebarSectionId): PdfSidebarGroup =>
  id.startsWith('board') ? 'board' : 'pdf'

/**
 * The sections of the other group a tab draws too (C8): the Project's (on a board tab only the
 * Project section and its search) and Recent.
 */
const ALSO_ON_BOARD_TAB: ReadonlySet<PdfSidebarSectionId> = new Set(['set', 'setSearch', 'recent'])

/** Whether a `tab` tab draws section `id` (C8): its group's sections and the shared ones. */
export const pdfSidebarSectionOnTab = (id: PdfSidebarSectionId, tab: PdfSidebarGroup): boolean =>
  tab === 'board'
    ? pdfSidebarSectionGroup(id) === 'board' || ALSO_ON_BOARD_TAB.has(id)
    : pdfSidebarSectionGroup(id) === 'pdf'

const entry = (
  id: PdfSidebarSectionId,
  label: string,
  iconId: ColourIconId,
): PdfSidebarSectionEntry => ({
  label,
  iconId,
  icon: sidebarIconComponent(iconId),
  group: pdfSidebarSectionGroup(id),
})

/**
 * Every section's label and icon. The Set section's header shows the project's name; the list
 * says what it is.
 */
export const PDF_SIDEBAR_SECTION_REGISTRY: Readonly<
  Record<PdfSidebarSectionId, PdfSidebarSectionEntry>
> = Object.freeze({
  set: entry('set', 'Project', 'doc-project'),
  setNotes: entry('setNotes', 'Guide adjustments', 'guide-notes'),
  setEdges: entry('setEdges', 'Edge rules', 'edge-rule'),
  setSearch: entry('setSearch', 'Text in project', 'find'),
  text: entry('text', 'Text', 'find'),
  visualSearch: entry('visualSearch', 'Visual Search', 'visual-search'),
  compare: entry('compare', 'Compare results', 'compare'),
  pages: entry('pages', 'Pages', 'doc-sheet'),
  bookmarks: entry('bookmarks', 'Bookmarks', 'bookmark'),
  pdfLayers: entry('pdfLayers', 'PDF layers', 'pdf-layers'),
  markupLayers: entry('markupLayers', 'Markups', 'markups-pdf'),
  formFields: entry('formFields', 'Form fields', 'form-fields'),
  takeoff: entry('takeoff', 'Takeoff', 'takeoff'),
  categories: entry('categories', CATEGORIES_LABEL, 'condition-family'),
  zones: entry('zones', 'Zones', 'zones'),
  checklist: entry('checklist', 'Checklist', 'checklist'),
  toolChest: entry('toolChest', 'Tool Chest', 'panel-tool-chest'),
  recent: entry('recent', 'Recent', 'recent'),
  navigator: entry('navigator', 'Navigator', 'navigator-page'),
  boardReferences: entry('boardReferences', 'References', 'references'),
  boardSources: entry('boardSources', 'Sources', 'doc-pdf'),
  boardContents: entry('boardContents', 'Contents', 'board-clip'),
  boardRelated: entry('boardRelated', 'Related boards', 'doc-board'),
  boardNavigator: entry('boardNavigator', 'Navigator', 'navigator-page'),
})

/**
 * The rows of the edit list on a `group` tab: the hideable sections that tab draws, in `order`
 * (C7, C8); inside a project, not the Project section (P13).
 */
export function pdfSidebarListedIds(
  order: readonly PdfSidebarSectionId[],
  group: PdfSidebarGroup,
  inProject = false,
): PdfSidebarSectionId[] {
  return order.filter(
    (id) =>
      pdfSidebarSectionOnTab(id, group) &&
      pdfSidebarSectionHideable(id) &&
      !(inProject && PDF_SIDEBAR_SECTIONS_OUTSIDE_PROJECT.has(id)),
  )
}

/**
 * The sections a project workspace never shows (projects plan, P13): the rail's Files section
 * replaces the Project section (`src/shell/ui/project-shell.css`), so the edit list leaves it out
 * there; it keeps its place in the order for the PDF app outside a project.
 */
export const PDF_SIDEBAR_SECTIONS_OUTSIDE_PROJECT: ReadonlySet<PdfSidebarSectionId> = new Set([
  'set',
])

/** Whether `element` is inside a project workspace (`[data-project-workspace]`, P13). */
export const inPdfProjectWorkspace = (element: Element | null | undefined): boolean =>
  !!element?.closest('[data-project-workspace]')

/** What the app knows of the active tab, for the edit list's greyed rows (C8). */
export interface PdfSidebarAvailability {
  /** A PDF is open in the active tab. */
  document: boolean
  formFields: boolean
  compare: boolean
  /** The PDF has zones or takeoff markups (the Categories section shows then). */
  categories: boolean
  checklist: boolean
  toolChest: boolean
  /** Bookmarks of the file or the document's own outline; undefined: not known yet. */
  bookmarks?: boolean
  /** Optional content groups; undefined: not known yet. */
  pdfLayers?: boolean
  /**
   * What the active tab's store can do: form fields, bookmarks and PDF layers it does not have are
   * hinted with its refusal. Absent or null: as the facts say.
   */
  capabilities?: SheetStoreCapabilities | null
}

/** The sections a PDF tab shows only with a document. */
const DOCUMENT_SECTIONS: readonly PdfSidebarSectionId[] = PDF_SIDEBAR_SECTION_IDS.filter(
  (id) =>
    pdfSidebarSectionGroup(id) === 'pdf' &&
    !['set', 'setNotes', 'setEdges', 'setSearch', 'recent', 'navigator'].includes(id),
)

/**
 * The hint of each section that does not apply now (C8: listed greyed, still switched and moved);
 * a section absent from the result applies.
 */
export function pdfSidebarUnavailable(
  facts: PdfSidebarAvailability,
): Partial<Record<PdfSidebarSectionId, string>> {
  if (!facts.document) return Object.fromEntries(DOCUMENT_SECTIONS.map((id) => [id, 'No PDF open']))
  const hints: Partial<Record<PdfSidebarSectionId, string>> = {}
  if (!facts.formFields) hints.formFields = 'No form fields in this PDF'
  if (!facts.compare) hints.compare = 'No Compare results'
  if (!facts.categories) hints.categories = 'No zones or takeoff in this PDF'
  if (!facts.checklist) hints.checklist = 'No checklist for this PDF'
  if (!facts.toolChest) hints.toolChest = 'Closed: Tools › Tool Chest'
  if (facts.bookmarks === false) hints.bookmarks = 'No bookmarks in this PDF'
  if (facts.pdfLayers === false) hints.pdfLayers = 'No PDF layers in this PDF'
  const { capabilities } = facts
  const formFields = capabilityRefusal(capabilities, 'forms', 'Form fields')
  const bookmarks = capabilityRefusal(capabilities, 'outline', 'Reading bookmarks')
  const pdfLayers = capabilityRefusal(capabilities, 'optionalContent', 'Showing PDF layers')
  if (formFields) hints.formFields = formFields
  if (bookmarks) hints.bookmarks = bookmarks
  if (pdfLayers) hints.pdfLayers = pdfLayers
  return hints
}
