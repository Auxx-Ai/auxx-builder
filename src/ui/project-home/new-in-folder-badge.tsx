import { useProjectFolderHost } from '../../platform/platform-context'
import { deferredComponent } from '../../shell/ui/deferred-component'

const Badge = deferredComponent(() =>
  import('../project-folders/new-in-folder-view').then((module) => module.NewInFolderBadge),
)

/**
 * `NewInFolderBadge` for Home: folders are bound on desktop only, so elsewhere its code is never
 * loaded for it.
 */
export function NewInFolderBadge({ projectId }: { projectId: string }) {
  return useProjectFolderHost() ? <Badge projectId={projectId} /> : null
}
