/**
 * Renames a board a tab holds as one of its edits. The PDF app's board store lends it when it
 * loads (src/pdf/board/board-store.ts), so a list outside the PDF app (src/ui/document-rename.ts)
 * renames an open board without importing the PDF app (design-app-not-pdf).
 */

/** Renames open board `id` to `name`, or null when no tab holds it; rejects with the refusal. */
export type OpenBoardRename = (id: string, name: string) => Promise<void> | null

let lent: OpenBoardRename | null = null

/** Lends the rename of open boards (the board store, once). */
export function lendOpenBoardRename(rename: OpenBoardRename): void {
  lent = rename
}

/** Renames open board `id`, or null when no tab holds it (or the PDF app never loaded). */
export function renameOpenBoard(id: string, name: string): Promise<void> | null {
  return lent?.(id, name) ?? null
}
