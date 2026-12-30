import { useSyncExternalStore, type ReactNode } from 'react'
import type { SheetStores } from './use-sheet-stores'

/** Readiness belongs to the surface which draws/reads the sheet, including a background tile. */
export function SheetStoreSurface({
  stores,
  documentId,
  children,
}: {
  stores: SheetStores
  documentId: string | null
  children(): ReactNode
}) {
  const read = () => stores.projectTab(documentId)?.store()?.version ?? -1
  useSyncExternalStore(stores.changes.subscribe, read, read)
  return children()
}
