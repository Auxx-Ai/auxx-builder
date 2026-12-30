/**
 * File › Open, the same submenu in both apps: the documents opened last, then Open PDF and, on
 * desktop, Open file. Library is File's first item, outside the submenu. Each app defines the actions (`recentActionId` for the recent rows) and lists
 * them in its submenu table.
 */

/** The rows of recent documents, newest first; a row without a document is not shown. */
export const RECENT_SLOTS = [0, 1, 2, 3] as const

export const recentActionId = (slot: number) => `open-recent-${slot + 1}`

/** The submenu over the app's Open PDF and Open file actions (`ids`) and the recent rows. */
export const openSubmenu = (...ids: string[]) => {
  const held = [...RECENT_SLOTS.map(recentActionId), ...ids]
  return {
    menu: 'File' as const,
    title: 'Open',
    has: (action: { id: string }) => held.includes(action.id),
    inline: true,
  }
}
