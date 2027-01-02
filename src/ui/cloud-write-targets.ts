/**
 * The signed-in person's organizations and where they may create documents, apart from the dialogs
 * that move documents there, so a page that only asks loads neither.
 */
import { useCallback, useMemo, useSyncExternalStore } from 'react'
import type { CloudDocuments, CloudOrganizationListing } from '../platform/platform'
import { useCloudDocuments } from './cloud-document'

type Role = CloudOrganizationListing['organization']['role']

/**
 * Members and above write (C3); viewers open and download. An Estimator (PA13) writes the kinds
 * the cloud's `mayWrite` gives it: with `kind` (and `cloud`) the rule for that kind, without it
 * (folders, a choice of documents) members and above only.
 */
export const canWriteCloud = (
  role: Role,
  kind?: string,
  cloud?: Pick<CloudDocuments, 'mayWrite'> | null,
): boolean =>
  kind !== undefined && cloud?.mayWrite
    ? cloud.mayWrite(role, kind)
    : role === 'member' || role === 'admin' || role === 'owner'

const NONE: readonly CloudOrganizationListing[] = []
const noSubscription = () => () => {}

/**
 * The organizations where the open document `id` can go: the signed-in person's where they can
 * create documents, while `id` is a local document. Empty without the cloud, signed out, for a
 * cloud document and without `id`.
 */
export function useCloudMoveTargets(
  id: string | null | undefined,
  kind?: string,
): readonly CloudOrganizationListing[] {
  const host = useCloudDocuments()
  const targets = useCloudWriteTargets(kind)
  const subscribe = useCallback(
    (listener: () => void) => (host ? host.subscribe(listener) : noSubscription()),
    [host],
  )
  const local = useSyncExternalStore(subscribe, () => !!host && !!id && host.status(id) === null)
  return local ? targets : NONE
}

/**
 * The signed-in person's organizations where they can create documents (of `kind`, when given:
 * an Estimator's for a PDF, not a design, PA13) (Move to organization, the Location row of New
 * Design and New PDF). Empty without the cloud and signed out.
 */
export function useCloudWriteTargets(kind?: string): readonly CloudOrganizationListing[] {
  const host = useCloudDocuments()
  const organizations = useCloudOrganizations()
  return useMemo(
    () => organizations.filter((listing) => canWriteCloud(listing.organization.role, kind, host)),
    [organizations, kind, host],
  )
}

/** The signed-in person's organizations (every role); empty without the cloud and signed out. */
export function useCloudOrganizations(): readonly CloudOrganizationListing[] {
  const host = useCloudDocuments()
  const subscribe = useCallback(
    (listener: () => void) => (host ? host.subscribe(listener) : noSubscription()),
    [host],
  )
  // `organizations()` keeps its array until the listing changes, so it is a stable snapshot.
  return useSyncExternalStore(subscribe, () => host?.organizations() ?? NONE)
}
