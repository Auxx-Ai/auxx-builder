/**
 * Project settings › Folders: the folders on this computer, a shared drive or a synced cloud folder
 * bound to the project (PF1, PF2), each with its name, the path as picked and its network name
 * (PF3), its kind, its state (PF10: Not reachable quietly in grey with the reason and Connect,
 * never a popup), the last scan and its counts, the switches Include subfolders and Watch while the
 * app is in the background (PF4), and Scan now (I3), Show in Finder / Explorer and Remove. Add
 * folder… binds one and asks PF12's question.
 *
 * Bindings are this computer's, not the project's: the page acts at once, outside the settings
 * dialog's draft. Where folders cannot be bound (the web, the embed, an older desktop preload) it
 * renders only the project's folder hints, read-only (`ProjectFolderHints` below); on desktop the
 * hints no binding here follows come with Watch here… (PF2).
 */
import { Eye, FolderOpen, FolderPlus, FolderSearch, PlugZap, RefreshCw, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { APP_NAME } from '../../config/app-edition'
import type { ProjectDocument } from '../../persistence/project-document'
import { sharedSetEditor } from '../../persistence/set-editor'
import { usePlatformLibrary } from '../../platform/platform-context'
import type {
  ExistingFilesChoice,
  ProjectFolderBound,
  ProjectFolderStatus,
} from '../../platform/project-folders'
import type { ProjectFolderHost } from '../../platform/project-folder-host'
import { Button } from '../components/button'
import { DialogNav } from '../components/dialog-nav'
import { KbdSubmit } from '../components/kbd'
import { RadioGroup, RadioGroupItemCard } from '../components/radio-group'
import { EmptySection, Section, SECTION_FLAT } from '../components/section'
import { Switch } from '../components/switch'
import { DialogActions, EditorDialog } from '../editor-dialog-frame'
import { FieldInputAdapter } from '../field-input-adapter'
import { FieldPanel, FieldPanelRow } from '../field-panel'
import { settingsDialogFieldPanel } from '../field-panel-presets'
import { useConfirm } from '../hooks/use-confirm'
import { cn } from '../lib/utils'
import {
  canConnect,
  existingFilesChoices,
  existingFilesDefault,
  folderCountsText,
  folderKindLabel,
  folderNetworkName,
  folderStateView,
  lastScanText,
  projectSheetCount,
  showInFolderLabel,
} from './model'
import { ensureFolderHints, type FolderHintRow, folderHintRows, watchHint } from './folder-hints'
import { type ProjectFolders, useProjectFolders } from './use-project-folders'

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** The page; nothing where folders cannot be bound. */
export function ProjectFoldersPage({ project }: { project: ProjectDocument }) {
  const folders = useProjectFolders(project.documentId)
  const library = usePlatformLibrary()
  const [question, setQuestion] = useState<ProjectFolderBound | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  // Last scan "5 min ago" moves on while the page is open.
  const now = useMinuteClock()
  // PF13: without project folders (the web), the hints read-only, or nothing.
  if (!folders) return <ProjectFolderHints project={project} folders={null} />
  const { host, statuses, loaded } = folders
  const sheetCount = projectSheetCount(project)
  /** After a folder is bound (Add folder…, Watch here…): its hint (PF2) and PF12's question. */
  const afterBind = async (bound: ProjectFolderBound) => {
    if (library)
      void ensureFolderHints(host, [bound], (label, change) =>
        sharedSetEditor(library).edit(project.documentId, label, change, { quiet: true }),
      ).catch(() => {
        /* written again by the known sources feed */
      })
    // PF12: asked only when the first scan listed PDFs; otherwise the default needs no question.
    if (bound.reachable && bound.existingPdfs > 0) setQuestion(bound)
    else await host.setExisting(bound.binding.folderId, existingFilesDefault(sheetCount))
  }
  const add = async () => {
    setError(null)
    setAdding(true)
    try {
      const bound = await host.bind(project.documentId)
      if (!bound) return
      await afterBind(bound)
    } catch (failure) {
      setError(message(failure))
    } finally {
      setAdding(false)
    }
  }
  return (
    <>
      <p className="text-xs text-muted-foreground">
        Folders on this computer, a shared drive or a synced cloud folder that the project watches
        for new PDFs. Nothing in them is changed. Which folders are watched is a setting of this
        computer.
      </p>
      <div className="flex flex-col gap-3" data-testid="project-settings-folders">
        {loaded && statuses.length === 0 && (
          <EmptySection orientation="horizontal" title="No folder is watched for this project." />
        )}
        {statuses.map((status) => (
          <FolderCard key={status.binding.folderId} status={status} host={host} now={now} />
        ))}
        {folders.error && <FolderError error={folders.error} />}
        {error && <FolderError error={error} />}
        <ProjectFolderHints
          project={project}
          folders={folders}
          onBound={(bound) => afterBind(bound)}
        />
        <div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void add()}
            disabled={adding}
            data-testid="project-folder-add"
          >
            <FolderPlus /> Add folder…
          </Button>
        </div>
      </div>
      <ExistingFilesDialog
        bound={question}
        preselected={existingFilesDefault(sheetCount)}
        onAnswer={async (choice) => {
          const bound = question
          setQuestion(null)
          if (!bound) return
          try {
            await host.setExisting(bound.binding.folderId, choice)
          } catch (failure) {
            setError(message(failure))
          }
        }}
      />
    </>
  )
}

/**
 * The project's folder hints that no binding here follows (`folder-hints.ts`): "Received —
 * \\fs01\Jobs\…\Received, watched on another computer". On desktop each has Watch here… (then
 * Connect or Choose folder… when it is not found here); on the web (`folders` null) they are
 * read-only, with "Open in Auxx Builder to watch this folder". Nothing without hints.
 */
export function ProjectFolderHints({
  project,
  folders,
  onBound,
}: {
  project: ProjectDocument
  folders: Pick<ProjectFolders, 'host' | 'statuses' | 'loaded'> | null
  onBound?: (bound: ProjectFolderBound) => Promise<void>
}) {
  // On desktop, wait for the list: a hint followed here must not flash as unwatched.
  if (folders && !folders.loaded) return null
  const rows = folderHintRows(project, folders ? folders.statuses : null)
  if (!rows.length) return null
  return (
    <div className="flex flex-col gap-2" data-testid="project-folder-hints">
      <p className="text-xs text-muted-foreground">
        {folders
          ? 'Watched on other computers. Watch here… watches the same folder on this computer.'
          : `Watched on other computers. Open in ${APP_NAME} to watch this folder.`}
      </p>
      <FieldPanel {...settingsDialogFieldPanel}>
        {rows.map((row) => (
          <FolderHintRowView
            key={row.hint.id}
            row={row}
            projectId={project.documentId}
            host={folders?.host ?? null}
            onBound={onBound}
          />
        ))}
      </FieldPanel>
    </div>
  )
}

/** One hint: where it is and, on desktop, Watch here… with its follow-ups. */
function FolderHintRowView({
  row,
  projectId,
  host,
  onBound,
}: {
  row: FolderHintRow
  projectId: string
  host: ProjectFolderHost | null
  onBound?: (bound: ProjectFolderBound) => Promise<void>
}) {
  const [offer, setOffer] = useState<'watch' | 'connect' | 'choose'>('watch')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const watch = async (how: 'find' | 'connect' | 'choose') => {
    if (!host) return
    setError(null)
    setBusy(true)
    try {
      const outcome = await watchHint(host, projectId, row.hint, how)
      if (outcome.kind === 'bound') await onBound?.(outcome.bound)
      else if (outcome.kind === 'connect') setOffer('connect')
      else if (outcome.kind === 'choose') {
        setOffer('choose')
        if (outcome.reason) setError(outcome.reason)
      }
    } catch (failure) {
      setError(message(failure))
    } finally {
      setBusy(false)
    }
  }
  return (
    <FieldPanelRow title={row.hint.name}>
      <div
        className="flex min-h-8 w-full min-w-0 flex-col justify-center gap-1 py-1 text-xs"
        data-project-folder-hint={row.hint.id}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-muted-foreground" title={row.detail}>
            {row.detail}
          </span>
          {host && offer === 'watch' && (
            <Button
              variant="ghost"
              size="xs"
              className="shrink-0"
              disabled={busy}
              onClick={() => void watch('find')}
            >
              <Eye /> Watch here…
            </Button>
          )}
          {host && offer === 'connect' && (
            <Button
              variant="ghost"
              size="xs"
              className="shrink-0"
              disabled={busy}
              onClick={() => void watch('connect')}
            >
              <PlugZap /> Connect
            </Button>
          )}
          {host && offer !== 'watch' && (
            <Button
              variant="ghost"
              size="xs"
              className="shrink-0"
              disabled={busy}
              onClick={() => void watch('choose')}
            >
              <FolderSearch /> Choose folder…
            </Button>
          )}
        </div>
        {host && offer === 'connect' && !error && (
          <span className="text-muted-foreground">Not connected on this computer.</span>
        )}
        {host && offer === 'choose' && !error && (
          <span className="text-muted-foreground">Not found on this computer.</span>
        )}
        {error && <FolderError error={error} />}
      </div>
    </FieldPanelRow>
  )
}

function FolderError({ error }: { error: string }) {
  return (
    <p role="alert" className="text-xs text-destructive">
      {error}
    </p>
  )
}

/** Now, to the minute, while mounted. */
function useMinuteClock() {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  return now
}

/** One bound folder: its rows and its actions. */
function FolderCard({
  status,
  host,
  now,
}: {
  status: ProjectFolderStatus
  host: ProjectFolderHost
  now: number
}) {
  const { binding } = status
  const id = binding.folderId
  const state = folderStateView(status.state)
  const network = folderNetworkName(binding)
  const [busy, setBusy] = useState<'scan' | 'connect' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirm, ConfirmDialog] = useConfirm()
  const run = async (what: 'scan' | 'connect' | null, action: () => Promise<unknown>) => {
    setError(null)
    if (what) setBusy(what)
    try {
      await action()
    } catch (failure) {
      setError(message(failure))
    } finally {
      if (what) setBusy(null)
    }
  }
  const remove = async () => {
    const answer = await confirm({
      title: `Stop watching ${binding.name}?`,
      description:
        'The folder and its files stay as they are, and sheets already added stay in the project. New files there are no longer offered on this computer.',
      confirmText: 'Remove',
      destructive: true,
    })
    if (answer === true) await run(null, () => host.unbind(id))
  }
  return (
    <Section
      title={binding.name}
      secondary={state.label}
      collapsible={false}
      plainTitle
      className={SECTION_FLAT}
    >
      <div className="flex flex-col gap-2" data-project-folder={id}>
        <FieldPanel {...settingsDialogFieldPanel}>
          <NameRow
            id={`project-folder-name-${id}`}
            value={binding.name}
            onCommit={(name) => void run(null, () => host.update(id, { name }))}
          />
          <FieldPanelRow title="Folder">
            <div className="flex min-h-8 min-w-0 flex-col justify-center text-xs">
              <span className="truncate" title={binding.path}>
                {binding.path}
              </span>
              {network && (
                <span className="truncate text-muted-foreground" title={network}>
                  {network}
                </span>
              )}
            </div>
          </FieldPanelRow>
          <FieldPanelRow title="Kind">
            <span className="flex min-h-8 items-center text-xs">{folderKindLabel(binding)}</span>
          </FieldPanelRow>
          <FieldPanelRow title="State">
            <div className="flex min-h-8 w-full min-w-0 items-center gap-2 text-xs">
              <span
                className={cn('min-w-0 flex-1 truncate', state.muted && 'text-muted-foreground')}
                title={status.reason}
                data-project-folder-state={status.state}
              >
                {state.label}
                {status.state === 'not-reachable' && status.reason ? ` · ${status.reason}` : ''}
              </span>
              {canConnect(status) && (
                <Button
                  variant="ghost"
                  size="xs"
                  className="shrink-0"
                  disabled={busy !== null}
                  onClick={() => void run('connect', () => host.connect(id))}
                >
                  <PlugZap /> Connect
                </Button>
              )}
            </div>
          </FieldPanelRow>
          <FieldPanelRow title="Last scan">
            <span className="flex min-h-8 items-center text-xs">
              {lastScanText(status.lastScanAt, now)}
            </span>
          </FieldPanelRow>
          <FieldPanelRow title="Files">
            <span className="flex min-h-8 items-center text-xs">
              {folderCountsText(status.counts)}
            </span>
          </FieldPanelRow>
          <SwitchRow
            id={`project-folder-subfolders-${id}`}
            label="Include subfolders"
            checked={binding.includeSubfolders}
            onChange={(on) => void run(null, () => host.update(id, { includeSubfolders: on }))}
          />
          <SwitchRow
            id={`project-folder-background-${id}`}
            label="Watch while the app is in the background"
            checked={binding.background}
            onChange={(on) => void run(null, () => host.update(id, { background: on }))}
          />
        </FieldPanel>
        <div className="flex flex-wrap items-center gap-1">
          <Button
            variant="ghost"
            size="xs"
            disabled={busy !== null || status.state === 'scanning'}
            onClick={() => void run('scan', () => host.scanNow(id))}
          >
            <RefreshCw className={cn(busy === 'scan' && 'animate-spin')} /> Scan now
          </Button>
          <Button variant="ghost" size="xs" onClick={() => void run(null, () => host.reveal(id))}>
            <FolderOpen /> {showInFolderLabel()}
          </Button>
          <Button variant="ghost" size="xs" onClick={() => void remove()}>
            <Trash2 /> Remove
          </Button>
        </div>
        {error && <FolderError error={error} />}
      </div>
      <ConfirmDialog />
    </Section>
  )
}

/** The folder's name: commits on blur and Enter; a blank name is not taken. */
function NameRow({
  id,
  value,
  onCommit,
}: {
  id: string
  value: string
  onCommit: (value: string) => void
}) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const commit = () => {
    const name = draft.trim()
    if (name && name !== value) onCommit(name)
    else setDraft(value)
  }
  return (
    <FieldPanelRow title="Name">
      <FieldInputAdapter
        id={id}
        aria-label="Name"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit()
        }}
      />
    </FieldPanelRow>
  )
}

function SwitchRow({
  id,
  label,
  checked,
  onChange,
}: {
  id: string
  label: string
  checked: boolean
  onChange: (on: boolean) => void
}) {
  return (
    <FieldPanelRow title={label}>
      <div className="flex min-h-8 items-center">
        <Switch
          size="sm"
          id={id}
          aria-label={label}
          checked={checked}
          onCheckedChange={(on) => {
            if (on !== checked) onChange(on)
          }}
        />
      </div>
    </FieldPanelRow>
  )
}

/**
 * PF12's question after Add folder…: offer the PDFs already in the folder, or only files added from
 * now; `preselected` by the project's sheets (`existingFilesDefault`). Closing it answers the
 * preselected choice, so the folder never stays unanswered.
 */
export function ExistingFilesDialog({
  bound,
  preselected,
  onAnswer,
}: {
  bound: ProjectFolderBound | null
  preselected: ExistingFilesChoice
  onAnswer: (choice: ExistingFilesChoice) => void
}) {
  const [choice, setChoice] = useState<ExistingFilesChoice>(preselected)
  const folderId = bound?.binding.folderId
  useEffect(() => setChoice(preselected), [folderId, preselected])
  const title = bound ? `Files already in ${bound.binding.name}` : 'Files already in the folder'
  return (
    <EditorDialog
      open={!!bound}
      onOpenChange={(open) => {
        if (!open) onAnswer(preselected)
      }}
      size="sm"
      data-testid="project-folder-existing"
    >
      <DialogNav
        title={title}
        description="Whether the PDFs already in the folder are offered to the project."
        crumbs={[{ label: title }]}
      />
      <div className="flex flex-col gap-3 p-4">
        <RadioGroup
          aria-label="PDFs already in the folder"
          value={choice}
          onValueChange={(value) => setChoice(value as ExistingFilesChoice)}
        >
          {existingFilesChoices(bound?.existingPdfs ?? 0).map((item) => (
            <RadioGroupItemCard
              key={item.value}
              id={`project-folder-existing-${item.value}`}
              value={item.value}
              label={item.label}
              description={item.description}
              size="sm"
            />
          ))}
        </RadioGroup>
      </div>
      <DialogActions>
        <Button data-dialog-submit variant="outline" size="sm" onClick={() => onAnswer(choice)}>
          Continue <KbdSubmit variant="outline" size="sm" />
        </Button>
      </DialogActions>
    </EditorDialog>
  )
}
