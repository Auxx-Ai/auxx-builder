/**
 * The cloud source of "Changed by an agent while closed" (the band is
 * `src/shell/ui/agent-changes-banner.tsx`): what agents changed in the shown working copy's cloud
 * document since the revision this browser had before opening it (`agentChangesWhileClosed`), and
 * Restore to before (`restoreBeforeAgent`: a new revision with the body before the first of those
 * bursts, the working copy reloaded). Any kind: designs, PDFs, estimates and cost books. Viewers
 * see the band without Restore. A local document's band reads the in-app runner's record instead
 * (`useAgentChangesSource`).
 */
import { useMemo, useRef } from 'react'
import {
  type AgentChangesSource,
  cloudAgentChangesView,
  type LocalAgentChangesLike,
  localAgentChangesSource,
} from '../shell/agent-changes'
import type { CloudDocuments, LibraryStore } from '../platform/platform'
import type { CloudDocumentView } from './cloud-document'

/** The source for working copy `libraryId` of `host`, or null without one. */
export function cloudAgentChangesSource(
  host: CloudDocuments,
  libraryId: string,
  canRestore: boolean,
): AgentChangesSource | null {
  const read = host.agentChangesWhileClosed
  if (!read) return null
  let restoreTo: number | null = null
  return {
    id: `cloud:${libraryId}`,
    async read() {
      const changes = await read.call(host, libraryId)
      restoreTo = changes?.restoreTo ?? null
      const documentId = host.status(libraryId)?.documentId ?? libraryId
      return changes ? cloudAgentChangesView(documentId, changes) : null
    },
    ...(canRestore &&
      host.restoreBeforeAgent && {
        async restore() {
          if (restoreTo === null) throw new Error('There is nothing to restore.')
          await host.restoreBeforeAgent!(libraryId, restoreTo)
        },
      }),
  }
}

/** The shown cloud document's source (stable while the document and role are), or null. */
export function useCloudAgentChangesSource(
  cloud: CloudDocumentView | null | undefined,
  libraryId: string | null | undefined,
): AgentChangesSource | null {
  const host = cloud?.host ?? null
  // PA13: an Estimator restores the kinds it writes, not a design (`kindReadOnly`).
  const canRestore = !!cloud && cloud.status.role !== 'viewer' && !cloud.status.kindReadOnly
  return useMemo(
    () => (host && libraryId ? cloudAgentChangesSource(host, libraryId, canRestore) : null),
    [host, libraryId, canRestore],
  )
}

/**
 * What a window lends the band of a local document: Restore to before saves the copy kept before
 * the agent's burst through the kind's own save path, after the window's pending edits are saved,
 * then the window reads the document again (`onRestored`).
 */
export interface LocalAgentChangesRestore {
  library: Pick<LibraryStore, 'readAgentChanges' | 'clearAgentChanges'>
  /** Saves `before.body` as the next revision of the shown document. */
  restoreBody(before: LocalAgentChangesLike['before']): Promise<void>
}

/**
 * The shown document's source: the cloud's for a cloud working copy, else the local record of the
 * in-app runner's edits (`LibraryStore.readAgentChanges`), for every kind.
 */
export function useAgentChangesSource(
  cloud: CloudDocumentView | null | undefined,
  libraryId: string | null | undefined,
  local: LocalAgentChangesRestore | null,
): AgentChangesSource | null {
  const cloudSource = useCloudAgentChangesSource(cloud, libraryId)
  const restoreRef = useRef(local)
  restoreRef.current = local
  const library = local?.library ?? null
  const localSource = useMemo(
    () =>
      library && libraryId
        ? localAgentChangesSource({
            documentId: libraryId,
            read: () => library.readAgentChanges(libraryId),
            restoreBody: (before) => {
              const restore = restoreRef.current
              if (!restore) throw new Error('This document cannot be restored here.')
              return restore.restoreBody(before)
            },
            clear: () => library.clearAgentChanges(libraryId),
          })
        : null,
    [library, libraryId],
  )
  return cloud ? cloudSource : localSource
}
