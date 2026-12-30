/**
 * The plan banners under the app bar: the cloud's `CloudDocuments.PlanBanners` for the workspaces
 * whose cloud documents the shown app has open (`useShownCloudWorkspaces`), in every app; the shell
 * frame draws it. Nothing without a cloud (never the Shopify embed) or while no cloud document is
 * shown.
 */
import type { ComponentType } from 'react'
import { useCloudDocumentsHost } from '../platform/platform-context'
import { useShownCloudWorkspaces } from './cloud-document'

export function CloudPlanNotices() {
  const host = useCloudDocumentsHost()
  const orgIds = useShownCloudWorkspaces()
  const PlanBanners = host?.PlanBanners as ComponentType<{ orgIds: readonly string[] }> | undefined
  if (!PlanBanners || !orgIds.length) return null
  return <PlanBanners orgIds={orgIds} />
}
