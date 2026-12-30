/**
 * Which workspace the library's documents belong to, for React: the personal organizations from the
 * cloud's listings, read again on every cloud change. Without a cloud or signed out every document
 * is Personal's (WS2, WS7). See `src/shell/active-workspace.ts`.
 */
import { useCallback, useMemo, useSyncExternalStore } from 'react'
import type { CloudDocuments } from '../platform/platform'
import {
  PERSONAL_WORKSPACE,
  type WorkspaceId,
  entryInWorkspace,
  personalOrganizationIds,
  useActiveWorkspace,
} from '../shell/active-workspace'
import type { CloudLink } from '../persistence/library-entry'
import { useCloudDocuments } from './cloud-document'

const noSubscription = () => () => {}

/** The cloud's organizations as `{ id, personal }`, newline-keyed so the snapshot is stable. */
const organizationsKey = (host: CloudDocuments | undefined): string =>
  host && !host.signedOut()
    ? host
        .organizations()
        .map((listing) => `${listing.organization.id}\t${listing.organization.personal ? 1 : 0}`)
        .join('\n')
    : ''

/**
 * The ids of the personal organizations, or null while none are known (no cloud, signed out, not
 * listed yet): then a cloud document's workspace is not decided (`workspaceOfLink`).
 */
export function usePersonalOrganizationIds(): ReadonlySet<string> | null {
  const host = useCloudDocuments()
  const subscribe = useCallback(
    (listener: () => void) => (host ? host.subscribe(listener) : noSubscription()),
    [host],
  )
  const key = useSyncExternalStore(subscribe, () => organizationsKey(host))
  return useMemo(
    () =>
      personalOrganizationIds(
        key
          ? key.split('\n').map((row) => {
              const [id, personal] = row.split('\t')
              return { id: id!, personal: personal === '1' }
            })
          : [],
      ),
    [key],
  )
}

/** The personal organization ids now, outside React (the same rule as the hook). */
export function personalOrganizationIdsOf(
  host: CloudDocuments | undefined,
): ReadonlySet<string> | null {
  if (!host || host.signedOut()) return null
  return personalOrganizationIds(host.organizations().map((listing) => listing.organization))
}

/**
 * A filter keeping the library entries of the active workspace (`workspace` when given); an entry
 * whose workspace is not known yet is kept.
 */
export function useInActiveWorkspace(
  workspace?: WorkspaceId,
): (entry: { cloud?: Pick<CloudLink, 'orgId'> }) => boolean {
  const active = useActiveWorkspace()
  const personalIds = usePersonalOrganizationIds()
  const id = workspace ?? active
  return useCallback(
    (entry: { cloud?: Pick<CloudLink, 'orgId'> }) => entryInWorkspace(entry, id, personalIds),
    [id, personalIds],
  )
}

export { PERSONAL_WORKSPACE }
