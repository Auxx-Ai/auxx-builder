/**
 * The project's folder hints: which folders the project is watched from, saved with the project so
 * a teammate's computer can watch the same folder.
 *
 * - **Written** (`ensureFolderHints`): every binding without a hint gets one, as one step of the
 *   project ("Save folder hints"), then its `hintId` (`update`). A network folder's hint is its
 *   network name (the UNC path, or the `smb://` URL and the path inside), a synced folder's its
 *   provider and the path inside the provider's folder, both with the folder's display name. The
 *   hint at the same place is reused (`folderHintFor`), so the same share bound again, or by a
 *   teammate, follows one hint and its source records. A folder on this computer only (not a
 *   network or synced one) gets a hint with just its name: another computer cannot find it by
 *   itself, but Watch here… there can still choose the folder (a copy, a sync app the app does
 *   not know), and its records are then recognized by hint. The binding's records without a hint
 *   take the hint's id (`adoptFolderHint`).
 * - **Shown** (`folderHintRows`): hints no binding on this computer follows, as "Received —
 *   \\fs01\Jobs\…\Received, watched on another computer" with Watch here… on desktop, read-only
 *   with "Open in Auxx Builder to watch this folder" on the web (PF13).
 * - **Watch here…** (`watchHint`): main translates the hint to a folder here (`resolveHint`) and it
 *   is bound with the hint; a share that is not connected offers Connect, a hint that cannot be
 *   found offers Choose folder… (a folder dialog, bound with the hint).
 */
import type { ProjectDocument } from '../../persistence/project-document'
import { reviseProjectDocument } from '../../persistence/project-document'
import {
  adoptFolderHint,
  type FolderHintPlace,
  folderHintFor,
  type ProjectFolderHint,
} from '../../persistence/project-sources'
import type { ProjectFolderHost } from '../../platform/project-folder-host'
import type {
  ProjectFolderBinding,
  ProjectFolderBound,
  ProjectFolderStatus,
} from '../../platform/project-folders'
import { providerLabel } from './model'

/** The project's editor as the hints need it (`sharedSetEditor(library).edit` for a project). */
export type ProjectEdit = (
  label: string,
  change: (current: ProjectDocument) => ProjectDocument,
) => Promise<{ ok: boolean }>

/** A binding's place as a hint saves it: its network name, else its provider and path inside. */
export function hintPlaceOf(
  binding: Pick<ProjectFolderBinding, 'network' | 'provider' | 'providerPath'>,
): FolderHintPlace {
  if (binding.network)
    return {
      network:
        'unc' in binding.network
          ? { unc: binding.network.unc }
          : { smbUrl: binding.network.smbUrl, inside: binding.network.inside },
    }
  if (binding.provider && binding.providerPath)
    return { provider: binding.provider, providerPath: binding.providerPath }
  return {}
}

/** The hint a binding gets: the project's at the same place, else a new one. */
export function hintForBinding(
  project: Pick<ProjectDocument, 'folderHints' | 'sourceFiles'>,
  binding: ProjectFolderBinding,
  newId: () => string = () => `hint-${crypto.randomUUID()}`,
): ProjectFolderHint {
  const place = hintPlaceOf(binding)
  return (
    folderHintFor(project, binding.folderId, place) ?? {
      id: newId(),
      name: binding.name,
      ...place,
    }
  )
}

/**
 * Bindings given a hint in this tab (or being given one now), per host and by folder id: a pass
 * that listed the binding before its `hintId` was set does not write a second hint.
 */
const givenBy = new WeakMap<object, Map<string, string | null>>()

/**
 * Gives every binding of `statuses` without a hint one (see the file comment): one project step
 * for all (`edit`, on the project as it is then), then each binding's `hintId`. Resolves to the number of bindings given a hint.
 */
export async function ensureFolderHints(
  host: Pick<ProjectFolderHost, 'update'>,
  statuses: readonly Pick<ProjectFolderStatus, 'binding'>[],
  edit: ProjectEdit,
  newId?: () => string,
): Promise<number> {
  let given = givenBy.get(host)
  if (!given) givenBy.set(host, (given = new Map()))
  const bindings = statuses
    .map((status) => status.binding)
    .filter((binding) => !binding.hintId && !given.has(binding.folderId))
  if (!bindings.length) return 0
  for (const binding of bindings) given.set(binding.folderId, null)
  const hints = new Map<string, ProjectFolderHint>()
  try {
    const done = await edit('Save folder hints', (current) => {
      hints.clear()
      let changed = false
      const next = reviseProjectDocument(current, (draft) => {
        for (const binding of bindings) {
          const hint = hintForBinding(draft, binding, newId)
          if (adoptFolderHint(draft, binding.folderId, hint)) changed = true
          hints.set(binding.folderId, hint)
        }
      })
      return changed ? next : current
    })
    if (!done.ok) return 0
    for (const [folderId, hint] of hints) {
      await host.update(folderId, { hintId: hint.id })
      given.set(folderId, hint.id)
    }
    return hints.size
  } finally {
    // Not given (refused, failed): tried again on the next pass.
    for (const binding of bindings) if (!given.get(binding.folderId)) given.delete(binding.folderId)
  }
}

/** Where a hint is, in words: the UNC path or `smb://` URL, or "OneDrive › Jobs/Received". */
export function hintPlaceText(hint: FolderHintPlace): string | null {
  const network = hint.network
  if (network)
    return 'unc' in network
      ? network.unc
      : `${network.smbUrl.replace(/\/+$/, '')}${network.inside ? `/${network.inside.replace(/^\/+/, '')}` : ''}`
  if (hint.provider && hint.providerPath)
    return `${providerLabel(hint.provider)} › ${hint.providerPath}`
  return null
}

/** What a hint's row offers: Watch here… (desktop) or the words to open the desktop app (web). */
export type FolderHintAction = 'watch' | 'open-in-app'

export interface FolderHintRow {
  hint: ProjectFolderHint
  /** "\\fs01\Jobs\100 Main St\Received, watched on another computer". */
  detail: string
  action: FolderHintAction
}

/**
 * The hints to show (PF2, PF13): on desktop (`statuses` given) the hints no binding here follows,
 * with Watch here…; on the web (`statuses` null) every hint, read-only.
 */
export function folderHintRows(
  project: Pick<ProjectDocument, 'folderHints'>,
  statuses: readonly ProjectFolderStatus[] | null,
): FolderHintRow[] {
  const followed = new Set(
    (statuses ?? []).map((status) => status.binding.hintId).filter((id): id is string => !!id),
  )
  return (project.folderHints ?? [])
    .filter((hint) => !followed.has(hint.id))
    .map((hint) => {
      const place = hintPlaceText(hint)
      return {
        hint,
        detail: place
          ? `${place}, watched on another computer`
          : 'A folder watched on another computer',
        action: statuses ? 'watch' : 'open-in-app',
      }
    })
}

/**
 * Watch here…'s answer:
 * - `bound`: the folder is bound with the hint (PF12's question follows as after Add folder…);
 * - `connect`: the hint's share is not connected here: Connect or Choose folder…;
 * - `choose`: the hint's folder is not found here: Choose folder…, with `reason` after a Connect
 *   that did not help;
 * - `cancelled`: the folder dialog was cancelled.
 */
export type WatchHintOutcome =
  | { kind: 'bound'; bound: ProjectFolderBound }
  | { kind: 'connect' }
  | { kind: 'choose'; reason?: string }
  | { kind: 'cancelled' }

/**
 * Watch here… for `hint` of project `projectId`: `find` asks main where it is here, `connect` opens
 * its share first, `choose` asks with a folder dialog. Found and reachable, it is bound.
 */
export async function watchHint(
  host: Pick<ProjectFolderHost, 'bind' | 'resolveHint'>,
  projectId: string,
  hint: ProjectFolderHint,
  how: 'find' | 'connect' | 'choose',
): Promise<WatchHintOutcome> {
  const place = hintPlaceOf(hint)
  const bindAt = async (path?: string): Promise<WatchHintOutcome> => {
    const bound = await host.bind(projectId, { ...(path ? { path } : {}), hintId: hint.id })
    return bound ? { kind: 'bound', bound } : { kind: 'cancelled' }
  }
  if (how === 'choose' || (!place.network && !place.provider)) return bindAt()
  const found = await host.resolveHint(place, how === 'connect' ? { connect: true } : undefined)
  if (found?.reachable) return bindAt(found.path)
  if (how === 'connect')
    return { kind: 'choose', reason: `${hint.name} could not be reached on this computer.` }
  return place.network ? { kind: 'connect' } : { kind: 'choose' }
}
