/**
 * Signed out, the tabs of cloud PDFs close (Recent lists), moved from `pdf-app.tsx`; their working
 * copies stay in the library, hidden until the next sign-in.
 */
import { useEffect } from 'react'
import type { CloudDocuments } from '../../../cloud/types'
import { toast } from '../../../ui/components/sonner'
import { useCloudSignedOut } from '../../../ui/cloud-document'

export interface CloudSignedOutInput {
  /** The documents the workspace shows, and their key (`shownKey`). */
  shownIds: readonly string[]
  shownKey: string
  /** The workspace's operations (`closeDocument`). */
  operations: { closeDocument(documentId: string): void }
}

/**
 * Closes the shown cloud documents not closed yet (`closed`), with one toast; a tab's cloud status
 * may be known only after it shows, so this runs again on every change of the cloud.
 */
export function closeCloudTabs(
  cloudSignedOut: Pick<CloudDocuments, 'status'>,
  closed: Set<string>,
  { shownIds, operations }: Omit<CloudSignedOutInput, 'shownKey'>,
  tell: (text: string) => void,
): void {
  const cloudIds = shownIds.filter((id) => !closed.has(id) && cloudSignedOut.status(id))
  if (!cloudIds.length) return
  for (const id of cloudIds) {
    closed.add(id)
    operations.closeDocument(id)
  }
  tell(
    cloudIds.length === 1
      ? 'Signed out: the cloud PDF was closed.'
      : `Signed out: ${cloudIds.length} cloud PDFs were closed.`,
  )
}

/** `useCloudSignedOut()` and the effect that closes the cloud tabs while signed out. */
export function useCloudSignedOutTabs({
  shownIds,
  shownKey,
  operations,
}: CloudSignedOutInput): void {
  const cloudSignedOut = useCloudSignedOut()
  useEffect(() => {
    if (!cloudSignedOut) return
    const closed = new Set<string>()
    const close = () =>
      closeCloudTabs(cloudSignedOut, closed, { shownIds, operations }, (text) => toast.info(text))
    close()
    return cloudSignedOut.subscribe(close)
    // Deps kept as in pdf-app.tsx
  }, [cloudSignedOut, shownKey])
}
