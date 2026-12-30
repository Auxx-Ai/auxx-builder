/**
 * Edit on a row of Settings › Takeoff guides: the guide editor on `/guide/$id`, through the
 * router's navigation (`registerGuideNavigator`), so the settings pages name no route. Without a
 * router (the Shopify embed, a test) there is no Edit.
 *
 * No React and no router here.
 */

let navigator: ((libraryId: string) => void) | null = null

/** The router's navigation to the guide editor of library guide `libraryId`; returns the unregister. */
export function registerGuideNavigator(next: (libraryId: string) => void): () => void {
  navigator = next
  return () => {
    if (navigator === next) navigator = null
  }
}

/** Opens the guide editor on library guide `libraryId`; false when no router listens. */
export function openGuideEditor(libraryId: string): boolean {
  if (!navigator) return false
  navigator(libraryId)
  return true
}
