/**
 * A document's kind icon with a tiny cloud badge on its bottom-right corner when it is a cloud
 * document: the library's organization rows, the Recent lists and the document pickers. The badge
 * is green when the working copy is saved to the cloud, amber while changes wait (offline, signed
 * out, saving) and red when saving to the cloud has stopped (a conflict, no access, a refusal); its
 * title and accessible name say "In <organization>" and the state.
 *
 * Whether a library document is a cloud document comes from `Platform.cloudDocuments.status(id)`
 * (its schema 8 `cloud` link): without a cloud (production web, the Shopify embed, a desktop
 * build without it) the platform has none, so nothing is read and no badge is drawn. Only types
 * of the cloud are imported here.
 */
import { type ReactNode, useCallback, useSyncExternalStore } from 'react'
import type { CloudDocumentStatus, CloudSyncState } from '../platform/platform'
import { useCloudDocumentsHost } from '../platform/platform-context'
import { cn } from './lib/utils'

/** The badge's colour: saved to the cloud, changes waiting, or saving stopped. */
export type CloudBadgeTone = 'synced' | 'pending' | 'error'

/** What the badge shows: its colour and its title ("In Smith Garages"). */
export interface CloudBadgeInfo {
  tone: CloudBadgeTone
  label: string
}

const TONE: Readonly<Record<CloudSyncState, CloudBadgeTone>> = {
  synced: 'synced',
  'read-only': 'synced',
  pending: 'pending',
  syncing: 'pending',
  offline: 'pending',
  'signed-out': 'pending',
  // Changes wait in this browser until space is freed (PP27).
  'storage-full': 'pending',
  conflict: 'error',
  removed: 'error',
  failed: 'error',
}

/** What the title adds to "In <organization>" for each state; nothing when saved. */
const STATE_WORDS: Readonly<Record<CloudSyncState, string>> = {
  synced: '',
  'read-only': 'view only',
  pending: 'changes waiting',
  syncing: 'saving',
  offline: 'offline',
  'signed-out': 'signed out',
  'storage-full': 'cloud storage full',
  conflict: 'cloud conflict',
  removed: 'no access',
  failed: 'not saved to cloud',
}

/** The badge for an organization name and sync state ("In Smith Garages · offline"). */
export function cloudBadge(
  organizationName: string,
  state: CloudSyncState = 'synced',
): CloudBadgeInfo {
  const where = organizationName ? `In ${organizationName}` : 'Cloud document'
  const words = STATE_WORDS[state]
  return { tone: TONE[state], label: words ? `${where} · ${words}` : where }
}

/** The badge of a library document's cloud status; null for a local document. */
export const cloudBadgeOf = (status: CloudDocumentStatus | null): CloudBadgeInfo | null =>
  status ? cloudBadge(status.organizationName, status.state) : null

const NONE = ''
const noSubscription = () => () => {}

/**
 * The cloud badge of library document `id`, following its status; null for a local document, no
 * id, or without a cloud (then nothing is subscribed to).
 */
export function useCloudBadge(id: string | null | undefined): CloudBadgeInfo | null {
  const cloud = useCloudDocumentsHost()
  const subscribe = useCallback(
    (listener: () => void) => (cloud ? cloud.subscribe(listener) : noSubscription()),
    [cloud],
  )
  // A string snapshot, so an unchanged status does not render again.
  const snapshot = () => {
    const badge = cloud && id ? cloudBadgeOf(cloud.status(id)) : null
    return badge ? `${badge.tone}\n${badge.label}` : NONE
  }
  const key = useSyncExternalStore(subscribe, snapshot, snapshot)
  if (key === NONE) return null
  const [tone, label] = key.split('\n') as [CloudBadgeTone, string]
  return { tone, label }
}

// Lucide's Cloud, drawn twice: a ring in the surface colour under a filled cloud.
const CLOUD_PATH = 'M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z'

/**
 * The badge alone: a filled cloud in the tone's colour with a ring in the background colour, so it
 * reads on any row, hovered or not. Sized by its parent (`DocumentIcon`); sizes are inline so the
 * parents' `svg` size rules (tree rows, the welcome screen) leave it alone.
 */
export function CloudBadge({ badge, className }: { badge: CloudBadgeInfo; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      role="img"
      aria-label={badge.label}
      data-cloud-badge={badge.tone}
      className={cn('document-icon-cloud pointer-events-none absolute', className)}
      style={{
        right: '-28%',
        bottom: '-22%',
        width: '68%',
        height: '68%',
        margin: 0,
        opacity: 1,
        color: `var(--cloud-badge-${badge.tone})`,
      }}
    >
      <title>{badge.label}</title>
      <path
        d={CLOUD_PATH}
        fill="var(--background)"
        stroke="var(--background)"
        strokeWidth={7}
        strokeLinejoin="round"
      />
      <path
        d={CLOUD_PATH}
        fill="currentColor"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinejoin="round"
      />
    </svg>
  )
}

/**
 * A document's icon (`children`, the kind's Lucide icon) with the cloud badge: `cloud` when the
 * caller knows it (null: none), otherwise read from library document `id`'s cloud status. The
 * box is the icon's own, so rows keep their size and nothing shifts when the badge appears.
 */
export function DocumentIcon({
  id,
  cloud,
  children,
  className,
}: {
  /** The library document, whose cloud status decides the badge (unless `cloud` is given). */
  id?: string | null
  /** The badge as the caller knows it; null: no badge. */
  cloud?: CloudBadgeInfo | null
  children: ReactNode
  className?: string
}) {
  const read = useCloudBadge(cloud === undefined ? id : null)
  const badge = cloud === undefined ? read : cloud
  if (!badge) return <>{children}</>
  return (
    <span
      className={cn('document-icon relative inline-flex shrink-0', className)}
      title={badge.label}
      data-cloud-document=""
    >
      {children}
      <CloudBadge badge={badge} />
    </span>
  )
}
