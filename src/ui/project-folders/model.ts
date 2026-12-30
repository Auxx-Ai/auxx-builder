/**
 * The words of Project settings › Folders, without React: a folder's state (PF10's quiet Not
 * reachable), its kind, its network name (PF3), its counts and last scan, and PF12's default
 * answer.
 */
import type {
  ExistingFilesChoice,
  ProjectFolderBinding,
  ProjectFolderCounts,
  ProjectFolderProvider,
  ProjectFolderState,
  ProjectFolderStatus,
} from '../../platform/project-folders'
import type { ProjectDocument } from '../../persistence/project-document'

/** A folder's state as its row says it; `muted` draws it grey (PF10: quiet, no popup). */
export interface FolderStateView {
  label: string
  muted: boolean
}

export function folderStateView(state: ProjectFolderState): FolderStateView {
  switch (state) {
    case 'watching':
      return { label: 'Watching', muted: false }
    case 'scanning':
      return { label: 'Scanning…', muted: false }
    case 'not-reachable':
      return { label: 'Not reachable', muted: true }
  }
}

/** PF3, PF10: Connect is offered for a network folder that is not reachable. */
export const canConnect = (status: ProjectFolderStatus) =>
  status.state === 'not-reachable' && status.binding.kind === 'network'

const PROVIDERS: Record<ProjectFolderProvider, string> = {
  onedrive: 'OneDrive',
  dropbox: 'Dropbox',
  'google-drive': 'Google Drive',
  icloud: 'iCloud Drive',
}

/** A synced cloud provider's name ("OneDrive"). */
export const providerLabel = (provider: ProjectFolderProvider): string => PROVIDERS[provider]

/** Where the folder lives (PF4's kinds), with the cloud provider of a synced folder. */
export function folderKindLabel(binding: Pick<ProjectFolderBinding, 'kind' | 'provider'>) {
  switch (binding.kind) {
    case 'local':
      return 'On this computer'
    case 'network':
      return 'Network drive'
    case 'synced':
      return binding.provider ? `Synced with ${PROVIDERS[binding.provider]}` : 'Synced folder'
  }
}

/**
 * The folder's network name (PF3): the UNC path, or the share's `smb://` URL with the path inside
 * it; null for a folder that is not on a network drive, or when it is the path as picked.
 */
export function folderNetworkName(
  binding: Pick<ProjectFolderBinding, 'network' | 'path'>,
): string | null {
  const network = binding.network
  if (!network) return null
  const name =
    'unc' in network
      ? network.unc
      : `${network.smbUrl.replace(/\/+$/, '')}${network.inside ? `/${network.inside.replace(/^\/+/, '')}` : ''}`
  return name === binding.path ? null : name
}

/** "3 new · 1 changed · 2 still copying", or "No new files". */
export function folderCountsText(counts: ProjectFolderCounts): string {
  const parts = [
    counts.arrived && `${counts.arrived} new`,
    counts.changed && `${counts.changed} changed`,
    counts.copying && `${counts.copying} still copying`,
    counts.removed && `${counts.removed} no longer in folder`,
    counts.ignored && `${counts.ignored} ignored`,
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : 'No new files'
}

/** When the last complete scan ended: "Just now", "5 min ago", "Today at 2:32 PM", a date. */
export function lastScanText(at: number | undefined, now: number, locale?: string): string {
  if (at === undefined) return 'Not scanned yet'
  const minutes = Math.floor((now - at) / 60_000)
  if (minutes < 1) return 'Just now'
  if (minutes < 60) return `${minutes} min ago`
  const date = new Date(at)
  const time = date.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })
  if (date.toDateString() === new Date(now).toDateString()) return `Today at ${time}`
  return `${date.toLocaleDateString(locale, { month: 'short', day: 'numeric' })} at ${time}`
}

/** The register's sheets PF12's default looks at (none: offer the PDFs already there). */
export const projectSheetCount = (project: Pick<ProjectDocument, 'sheets'>) =>
  project.sheets?.length ?? 0

/**
 * PF12's preselected answer: offer the PDFs already there to a project without sheets (they are
 * likely its drawings), only files added from now to a project that has sheets (they are likely
 * taken in already).
 */
export const existingFilesDefault = (sheetCount: number): ExistingFilesChoice =>
  sheetCount > 0 ? 'from-now' : 'offer'

/** PF12's two answers, in the dialog's words. */
export function existingFilesChoices(
  count: number,
): readonly { value: ExistingFilesChoice; label: string; description: string }[] {
  const pdfs = count === 1 ? 'the PDF' : `the ${count} PDFs`
  return [
    {
      value: 'offer',
      label: `Offer ${pdfs} already there`,
      description: 'They are listed as new, to add to the project.',
    },
    {
      value: 'from-now',
      label: 'Only files added from now',
      description: 'The files there now are noted as seen and not offered.',
    },
  ]
}

/** Show in Finder on macOS, Show in Explorer elsewhere (as the project location chip). */
export function showInFolderLabel(
  platform = typeof navigator === 'undefined' ? '' : navigator.platform,
): string {
  return /mac/i.test(platform) ? 'Show in Finder' : 'Show in Explorer'
}
