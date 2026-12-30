import { readStored, usePersistedPreference, writeStored } from '../preference-storage'

/**
 * How the rail's Items panel lists the project (project Home, H2): by kind (Drawings, Models,
 * Estimates, Boards, Files) or by folder (the members' tree). Kept per person in this browser, not
 * per project; a missing or unreadable value reads as by kind.
 */
const PROJECT_ITEMS_VIEW_KEY = 'auxx-project-items-view'
export type ProjectItemsView = 'kind' | 'folder'

const readProjectItemsView = (storage: Pick<Storage, 'getItem'>): ProjectItemsView =>
  readStored(
    storage,
    PROJECT_ITEMS_VIEW_KEY,
    (raw) => (raw === 'folder' ? 'folder' : 'kind'),
    () => 'kind',
  )

const writeProjectItemsView = (storage: Pick<Storage, 'setItem'>, view: ProjectItemsView): void =>
  writeStored(storage, PROJECT_ITEMS_VIEW_KEY, () => view)

/** The Items panel's view, kept per person. */
export const useProjectItemsView = () =>
  usePersistedPreference(readProjectItemsView, writeProjectItemsView)
