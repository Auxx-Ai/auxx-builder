/**
 * The page operations a store that cannot change pages hides (a project's sheet files are never
 * written): inserting, deleting, rotating, reordering, copying and pasting pages, dropping images
 * as pages and editing a page's label are not shown there at all (not disabled with a reason).
 * Setting scales, versions, compare and notes stay. Chosen by the store's capabilities, not by the
 * mode. Pure.
 */
import type { SheetStoreCapabilities } from '../../store/types'

/** What the page operations read of the store (`SheetStore.capabilities`). */
export type PageCapabilities = Pick<
  SheetStoreCapabilities,
  'insertPages' | 'deletePages' | 'reorderPages'
>

/** Which page operations the Pages (or Sheets) section shows. */
export interface PageOperationsShown {
  /** Insert blank, from PDF, from images; paste, copy, cut, duplicate, delete. */
  edit: boolean
  rotate: boolean
  /** Dragging rows (and Alt-arrow keys) to rearrange the pages. */
  reorder: boolean
  /** Images dropped on the section become pages. */
  imageDrop: boolean
  /** Rename (the page label). */
  rename: boolean
}

/**
 * The operations shown under `capabilities` (absent: every one). A page's rotation and label are
 * written into the page list, as inserting, deleting and reordering are: they need all three.
 */
export function pageOperationsShown(
  capabilities: PageCapabilities | null | undefined,
): PageOperationsShown {
  if (!capabilities)
    return { edit: true, rotate: true, reorder: true, imageDrop: true, rename: true }
  const { insertPages, deletePages, reorderPages } = capabilities
  const pageList = insertPages && deletePages && reorderPages
  return {
    edit: insertPages && deletePages,
    rotate: pageList,
    reorder: reorderPages,
    imageDrop: insertPages,
    rename: pageList,
  }
}

/** The page context menu's entries (`contextPageEntries`) that need the page operations. */
const PAGE_ENTRY_OPERATION: Readonly<Record<string, keyof PageOperationsShown>> = {
  'insert-blank': 'edit',
  paste: 'edit',
  copy: 'edit',
  cut: 'edit',
  duplicate: 'edit',
  delete: 'edit',
  rename: 'rename',
}

/** The page menu's entries a store without page operations leaves out. */
export const SHEET_FILE_HIDDEN_PAGE_ENTRIES: ReadonlySet<string> = new Set(
  Object.keys(PAGE_ENTRY_OPERATION),
)

/** `entries` without the ones `capabilities` does not offer (absent: every one). */
export function pageEntriesShown<T extends { id: string }>(
  entries: readonly T[],
  capabilities: PageCapabilities | null | undefined,
): T[] {
  const shown = pageOperationsShown(capabilities)
  return entries.filter((entry) => {
    const operation = PAGE_ENTRY_OPERATION[entry.id]
    return !operation || shown[operation]
  })
}
