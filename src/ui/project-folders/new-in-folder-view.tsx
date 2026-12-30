/**
 * New in folder in the app: the files a project's bound folders offer, in the look of the Items
 * panel and Home's cards.
 *
 * - `NewInFolderSection`: the Items panel's section (`project-files-panel.tsx`), under the header,
 *   while the project has bound folders on this computer: groups by folder and subfolder, each file
 *   with Online only, Changed and Still copying tags. A file is chosen with its checkbox; Add to
 *   project… takes the chosen files, a group's ⋯ the whole group. Ignore (Show ignored, then
 *   Unignore), Show in folder, Scan now.
 * - `NewInFolderRow`: the overview's row (`ProjectOverviewPage`), shown while anything is new: how
 *   many, where, with Add to project… (everything that can be added) and Scan now.
 * - `NewInFolderBadge`: the count on a project's row in Home and the Projects dialog.
 *
 * Each reads `useNewInFolder(projectId)`: the folders through `useProjectFolders` and their files
 * read again on every `onChanged` of the project. Nothing on the web or without folders.
 */
import {
  ChevronRight,
  Eye,
  EyeOff,
  FilePlus2,
  FileText,
  FolderInput,
  FolderOpen,
  RefreshCw,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { sharedSetEditor } from '../../persistence/set-editor'
import { usePlatformLibrary } from '../../platform/platform-context'
import type { FolderFile, ProjectFolderStatus } from '../../platform/project-folders'
import type { ProjectFolderHost } from '../../platform/project-folder-host'
import { Button } from '../components/button'
import { Checkbox } from '../components/checkbox'
import { Count } from '../components/count'
import { toast } from '../components/sonner'
import { cn } from '../lib/utils'
import { projectSheetsIntake, runProjectIntake } from '../project-intake/intake-ui'
import { Empty } from '../project-home/parts'
import { RowContextMenu, RowMenu, RowMenuItem, RowMenuSeparator } from '../row-menu'
import {
  addFolderFiles,
  fileNameOf,
  isAddable,
  NEW_IN_FOLDER_STATES,
  newInFolderCount,
  newInFolderGroups,
  newInFolderText,
} from './new-in-folder'
import { useProjectFolders } from './use-project-folders'

const messageOf = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback

const fileKey = (file: Pick<FolderFile, 'folderId' | 'relativePath'>) =>
  `${file.folderId}\n${file.relativePath}`

/** What New in folder shows and does for one project; null without folders to bind. */
export interface NewInFolder {
  host: ProjectFolderHost
  statuses: readonly ProjectFolderStatus[]
  /** Arrived, changed and still copying files. */
  files: readonly FolderFile[]
  /** Ignored files, read only while `showIgnored`. */
  ignored: readonly FolderFile[]
  showIgnored: boolean
  setShowIgnored(shown: boolean): void
  add(files: readonly FolderFile[]): void
  ignore(files: readonly FolderFile[], ignored: boolean): void
  reveal(file: FolderFile): void
  scanNow(): void
}

/** New in folder of `projectId` (see the file comment). */
export function useNewInFolder(projectId: string | null): NewInFolder | null {
  const folders = useProjectFolders(projectId)
  const library = usePlatformLibrary()
  const [showIgnored, setShowIgnored] = useState(false)
  const [read, setRead] = useState<{
    of: string
    files: FolderFile[]
    ignored: FolderFile[]
  } | null>(null)
  const host = folders?.host ?? null
  const statuses = folders?.statuses ?? null
  useEffect(() => {
    if (!host || !projectId || !statuses?.length) return
    let live = true
    void Promise.all([
      host.files(projectId, NEW_IN_FOLDER_STATES),
      showIgnored ? host.files(projectId, ['ignored']) : Promise.resolve([]),
    ]).then(
      ([files, ignored]) => live && setRead({ of: projectId, files, ignored }),
      () => {
        /* read again on the next change */
      },
    )
    return () => {
      live = false
    }
    // `statuses` is a new list on every change the main process announces.
  }, [host, projectId, statuses, showIgnored])
  if (!folders || !host || !projectId) return null
  const mine = read?.of === projectId ? read : null
  const addTo = (files: readonly FolderFile[]) => {
    if (!library) return
    const editor = sharedSetEditor(library)
    void addFolderFiles(
      {
        host,
        read: (id) => editor.read(id),
        edit: (id, label, change) => editor.edit(id, label, change),
        intake: async (pdfs, options) => {
          const load = projectSheetsIntake()
          if (!load) {
            toast.error('Files cannot be added as sheets here.')
            return null
          }
          return runProjectIntake(projectId, pdfs, load, options)
        },
      },
      projectId,
      files,
      folders.statuses,
    ).then(
      ({ restamped }) => {
        if (restamped.length)
          toast(
            restamped.length === 1
              ? `${fileNameOf(restamped[0]!)} is unchanged: its source record was updated.`
              : `${restamped.length} files are unchanged: their source records were updated.`,
          )
      },
      (error: unknown) => toast.error(messageOf(error, 'The files could not be added.')),
    )
  }
  return {
    host,
    statuses: folders.statuses,
    files: mine?.files ?? [],
    ignored: showIgnored ? (mine?.ignored ?? []) : [],
    showIgnored,
    setShowIgnored,
    add: addTo,
    ignore: (files, ignored) => {
      const byFolder = new Map<string, string[]>()
      for (const file of files)
        byFolder.set(file.folderId, [...(byFolder.get(file.folderId) ?? []), file.relativePath])
      void Promise.all(
        [...byFolder].map(([folderId, paths]) => host.ignore(folderId, paths, ignored)),
      ).catch((error: unknown) => toast.error(messageOf(error, 'The files could not be changed.')))
    },
    reveal: (file) =>
      void host
        .reveal(file.folderId, file.relativePath)
        .catch((error: unknown) => toast.error(messageOf(error, 'The file could not be shown.'))),
    scanNow: () =>
      void Promise.all(
        folders.statuses.map((status) => host.scanNow(status.binding.folderId)),
      ).catch((error: unknown) =>
        toast.error(messageOf(error, 'The folders could not be scanned.')),
      ),
  }
}

/** A file's tags: Changed, Online only, Still copying (the register's chip look). */
function FileTags({ file }: { file: FolderFile }) {
  const tag = 'shrink-0 rounded-sm border px-1 text-[10px] leading-4 text-muted-foreground'
  return (
    <>
      {file.state === 'changed' && (
        <span className={tag} title="Taken in before; the file has changed since">
          Changed
        </span>
      )}
      {file.state === 'copying' && (
        <span className={tag} title="The file is still being written or cannot be opened yet">
          Still copying
        </span>
      )}
      {file.onlineOnly && (
        <span className={tag} title="Downloaded when it is added to the project">
          Online only
        </span>
      )}
    </>
  )
}

/** The Items panel's New in folder (see the file comment). */
export function NewInFolderSection({ projectId }: { projectId: string }) {
  const view = useNewInFolder(projectId)
  const [shut, setShut] = useState(false)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  if (!view || !view.statuses.length) return null
  const groups = newInFolderGroups(view.files, view.statuses)
  const addable = view.files.filter(isAddable)
  const picked = view.files.filter((file) => chosen.has(fileKey(file)) && isAddable(file))
  const toggle = (file: FolderFile) =>
    setChosen((before) => {
      const next = new Set(before)
      if (!next.delete(fileKey(file))) next.add(fileKey(file))
      return next
    })
  const clear = () => setChosen(new Set())
  const fileItems = (file: FolderFile) => (
    <>
      <RowMenuItem disabled={!isAddable(file)} onSelect={() => view.add([file])}>
        <FilePlus2 />
        Add to project…
      </RowMenuItem>
      <RowMenuItem onSelect={() => view.reveal(file)}>
        <FolderOpen />
        Show in folder
      </RowMenuItem>
      <RowMenuSeparator />
      <RowMenuItem onSelect={() => view.ignore([file], true)}>
        <EyeOff />
        Ignore
      </RowMenuItem>
    </>
  )
  return (
    <section
      aria-label="New in folder"
      data-testid="project-new-in-folder"
      className="flex flex-col gap-1 p-1 text-xs"
    >
      <div className="group/tree-row flex items-center rounded-md hover:bg-accent">
        <button
          type="button"
          aria-expanded={!shut}
          className="flex min-w-0 flex-1 items-center gap-1 px-1 py-1 text-left font-medium [&_svg]:size-3.5"
          onClick={() => setShut((before) => !before)}
        >
          <ChevronRight className={cn('transition-transform', !shut && 'rotate-90')} />
          <span className="flex-1">New in folder</span>
          <span className="font-normal text-muted-foreground tabular-nums">
            <Count
              value={view.files.length}
              title={`${view.files.length} new in the project’s folders`}
              testId="project-new-in-folder-count"
            />
          </span>
        </button>
        <RowMenu label="New in folder actions">
          <RowMenuItem disabled={!addable.length} onSelect={() => view.add(addable)}>
            <FilePlus2 />
            Add all to project…
          </RowMenuItem>
          <RowMenuItem onSelect={view.scanNow} data-testid="project-new-in-folder-scan">
            <RefreshCw />
            Scan now
          </RowMenuItem>
          <RowMenuItem onSelect={() => view.setShowIgnored(!view.showIgnored)}>
            {view.showIgnored ? <EyeOff /> : <Eye />}
            {view.showIgnored ? 'Hide ignored' : 'Show ignored'}
          </RowMenuItem>
        </RowMenu>
      </div>
      {!shut && (
        <div className="flex flex-col gap-0.5 pl-3">
          {!view.files.length && <Empty>Nothing new</Empty>}
          {picked.length > 0 && (
            <div
              className="flex items-center gap-1 px-1 py-0.5"
              data-testid="project-new-in-folder-chosen"
            >
              <span className="flex-1 text-muted-foreground">{picked.length} chosen</span>
              <Button
                variant="outline"
                size="xs"
                onClick={() => {
                  view.add(picked)
                  clear()
                }}
              >
                <FilePlus2 />
                Add to project…
              </Button>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => {
                  view.ignore(picked, true)
                  clear()
                }}
              >
                Ignore
              </Button>
            </div>
          )}
          {groups.map((group) => (
            <div key={group.key} className="flex flex-col gap-0.5" data-new-in-folder-group>
              <div className="group/tree-row flex items-center rounded-md hover:bg-accent">
                <h3 className="min-w-0 flex-1 truncate px-2 pt-1 text-[11px] text-muted-foreground">
                  {group.label} ({group.files.length})
                </h3>
                <RowMenu label={`${group.label} actions`}>
                  <RowMenuItem
                    disabled={!group.files.some(isAddable)}
                    onSelect={() => view.add(group.files)}
                  >
                    <FilePlus2 />
                    Add to project…
                  </RowMenuItem>
                  <RowMenuItem onSelect={() => view.reveal(group.files[0]!)}>
                    <FolderOpen />
                    Show in folder
                  </RowMenuItem>
                  <RowMenuSeparator />
                  <RowMenuItem onSelect={() => view.ignore(group.files, true)}>
                    <EyeOff />
                    Ignore all
                  </RowMenuItem>
                </RowMenu>
              </div>
              {group.files.map((file) => (
                <RowContextMenu key={fileKey(file)} items={fileItems(file)}>
                  <div
                    className="group/tree-row flex items-center gap-1 rounded-md px-2 py-1 hover:bg-accent [&_svg]:size-3.5 [&_svg]:shrink-0"
                    data-new-in-folder-file={file.relativePath}
                  >
                    <Checkbox
                      aria-label={`Choose ${fileNameOf(file.relativePath)}`}
                      disabled={!isAddable(file)}
                      checked={chosen.has(fileKey(file)) && isAddable(file)}
                      onCheckedChange={() => toggle(file)}
                    />
                    <FileText className="text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate" title={file.relativePath}>
                      {fileNameOf(file.relativePath)}
                    </span>
                    <FileTags file={file} />
                    <RowMenu label={`File actions ${fileNameOf(file.relativePath)}`}>
                      {fileItems(file)}
                    </RowMenu>
                  </div>
                </RowContextMenu>
              ))}
            </div>
          ))}
          {view.showIgnored && (
            <div className="flex flex-col gap-0.5" data-new-in-folder-ignored>
              <h3 className="px-2 pt-1 text-[11px] text-muted-foreground">
                Ignored ({view.ignored.length})
              </h3>
              {!view.ignored.length && <Empty>No ignored files</Empty>}
              {view.ignored.map((file) => (
                <div
                  key={fileKey(file)}
                  className="group/tree-row flex items-center gap-1 rounded-md px-2 py-1 text-muted-foreground hover:bg-accent [&_svg]:size-3.5 [&_svg]:shrink-0"
                >
                  <FileText />
                  <span className="min-w-0 flex-1 truncate" title={file.relativePath}>
                    {file.relativePath}
                  </span>
                  <RowMenu label={`Ignored file actions ${fileNameOf(file.relativePath)}`}>
                    <RowMenuItem onSelect={() => view.ignore([file], false)}>
                      <Eye />
                      Unignore
                    </RowMenuItem>
                    <RowMenuItem onSelect={() => view.reveal(file)}>
                      <FolderOpen />
                      Show in folder
                    </RowMenuItem>
                  </RowMenu>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  )
}

/** The overview's New in folder row (see the file comment); nothing while nothing is new. */
export function NewInFolderRow({ projectId }: { projectId: string }) {
  const view = useNewInFolder(projectId)
  if (!view || !view.files.length) return null
  const addable = view.files.filter(isAddable)
  const text = newInFolderText(view.files, view.statuses)
  return (
    <section
      aria-label="New in folder"
      data-testid="project-overview-new-in-folder"
      className="mx-auto mt-0! mb-3 flex max-w-6xl min-w-0 items-center gap-2 rounded-xl border border-border bg-background px-3 py-2 text-xs shadow-xs [&_svg]:size-3.5 [&_svg]:shrink-0"
    >
      <FolderInput className="text-muted-foreground" />
      <span className="min-w-0 truncate font-medium">{text.main}</span>
      {text.detail && <span className="truncate text-muted-foreground">{text.detail}</span>}
      <div className="ml-auto flex items-center gap-0.5">
        <Button variant="ghost" size="xs" onClick={view.scanNow}>
          <RefreshCw />
          Scan now
        </Button>
        <Button
          variant="outline"
          size="xs"
          disabled={!addable.length}
          data-testid="project-overview-new-in-folder-add"
          onClick={() => view.add(addable)}
        >
          <FilePlus2 />
          Add to project…
        </Button>
      </div>
    </section>
  )
}

/**
 * The count of a project's New in folder on its row (Home, the Projects dialog): the app's small
 * count badge, nothing at 0 or where folders cannot be bound.
 */
export function NewInFolderBadge({ projectId }: { projectId: string }) {
  const folders = useProjectFolders(projectId)
  const count = folders ? newInFolderCount(folders.statuses) : 0
  if (!count) return null
  return (
    <span
      className="min-w-3.5 shrink-0 rounded-full bg-primary px-1 text-center text-[10px] leading-3.5 text-primary-foreground tabular-nums"
      title={`${count} new in the project’s folders`}
      data-testid={`project-new-in-folder-badge-${projectId}`}
    >
      {count}
    </span>
  )
}
