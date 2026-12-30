/**
 * Settings › This device › AI agents › **Folders agents may read**: the folders on this computer an
 * AI agent may read images in (`place_image { path }`, `import_images { folder }`), each with
 * Remove, and Add folder…, which opens the main process's folder dialog. Shown only where the host
 * reads paths (the desktop app's `DocumentFileHost`); grants are per device and nothing outside
 * them is read.
 */
import { FolderOpen, FolderPlus, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { usePlatform } from '../platform/platform-context'
import { Button } from './components/button'
import { IconButton } from './components/icon-button'
import { Section, SECTION_FLAT } from './components/section'
import { TreeRow } from './components/tree-row'
import { TreeRowList } from './components/tree-row-list'

export const AGENT_IMAGE_FOLDERS_TITLE = 'Folders agents may read'

/** The section, or null where the host reads no paths. */
export function AgentImageFolders() {
  const files = usePlatform().documentFiles
  const [folders, setFolders] = useState<readonly string[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!files?.agentImageFolders) return
    let live = true
    files.agentImageFolders().then(
      (list) => live && setFolders(list),
      (reason) => live && setError(String(reason?.message ?? reason)),
    )
    return () => {
      live = false
    }
  }, [files])
  if (!files?.agentImageFolders || !files.addAgentImageFolder || !files.removeAgentImageFolder)
    return null
  const run = (change: () => Promise<string[]>) =>
    void change().then(
      (list) => {
        setFolders(list)
        setError(null)
      },
      (reason) => setError(String(reason?.message ?? reason)),
    )
  const list = folders ?? []
  return (
    <Section
      title={AGENT_IMAGE_FOLDERS_TITLE}
      secondary={String(list.length)}
      description="An AI agent may place images from these folders on this computer (and nothing outside them)."
      actions={
        <Button
          variant="default"
          size="xs"
          data-testid="agent-image-folder-add"
          onClick={() => run(() => files.addAgentImageFolder!())}
        >
          <FolderPlus /> Add folder…
        </Button>
      }
      collapsible={false}
      plainTitle
      className={SECTION_FLAT}
    >
      {error && <p className="text-sm text-destructive">{error}</p>}
      {list.length ? (
        <div role="list" aria-label={AGENT_IMAGE_FOLDERS_TITLE} className="-mx-1">
          <TreeRowList
            items={[...list]}
            getKey={(folder) => folder}
            renderRow={(folder) => (
              <div role="listitem">
                <TreeRow
                  compact
                  icon={<FolderOpen />}
                  title={folder.split(/[\\/]/).filter(Boolean).pop() ?? folder}
                  secondary={folder}
                  endActions={
                    <IconButton
                      label={`Remove ${folder}`}
                      tooltip="Remove"
                      size="icon-xs"
                      onClick={() => run(() => files.removeAgentImageFolder!(folder))}
                    >
                      <X />
                    </IconButton>
                  }
                />
              </div>
            )}
          />
        </div>
      ) : (
        <p className="text-sm text-muted-foreground" data-testid="agent-image-folders-empty">
          No folders. Agents can still place images sent as data or a web address.
        </p>
      )}
    </Section>
  )
}
