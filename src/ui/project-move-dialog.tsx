/**
 * The Move project dialog (the dialog side of `LOC-5`). One dialog for Move to workspace… (a
 * project on this device), Move to another workspace… (a workspace project) and Fix… (a mixed
 * workspace project). The target workspace (writable ones; a lapsed one refused, PP15); What moves,
 * listed with no checkboxes: the home documents by kind, each reference and each PDF the boards
 * show by name, the sheets, checked against the target's free storage before anything moves (PP27,
 * Manage storage); then a row per document (waiting, moving, done, failed) with Retry and the
 * sheets as the last step. The documents move first, then the project; the sheets go up by
 * themselves once it is linked, so the dialog can be closed while they do, and the chip and the
 * background work card go on showing them (PW18). The move waits for a running intake of the
 * project and holds its lock (PW11). Between workspaces it is one request to the cloud
 * (`CloudDocuments.moveProjectToWorkspace`) with its refusals shown, then what was only on this
 * device follows. Fix… also says which sheets could not go up, and offers Remove from project for a
 * reference in another workspace.
 *
 * API: `<ProjectMoveProvider>` (mounted once by the shell frame) supplies the location chip's
 * Move…, Move to another workspace… and Fix… (`ProjectLocationActionsContext`, merged over an
 * outer provider) and `useOpenProjectMove()` for other callers (the library's rows, Move to
 * workspace of an open project document); `openProjectMove({ projectId, mode? })`.
 */
import {
  AlertTriangle,
  Building2,
  Check,
  CircleDashed,
  HardDrive,
  Loader2,
  RotateCcw,
  User,
  X,
} from 'lucide-react'
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { formatBytes } from '../persistence/asset-store'
import { removeSetMembers } from '../persistence/set-members'
import type { CloudDocuments } from '../platform/platform'
import { usePlatform, usePlatformLibrary } from '../platform/platform-context'
import { openOrganizationSettings } from '../shell/account-settings'
import { useLibraryEntries } from '../shell/library-store'
import { removeBackgroundRow, setBackgroundRow } from './background-work/store'
import { useCloudDocuments } from './cloud-document'
import { Button } from './components/button'
import { DialogNav } from './components/dialog-nav'
import { RadioGroup, RadioGroupItemCard } from './components/radio-group'
import { Section } from './components/section'
import { toast } from './components/sonner'
import { TooltipProvider } from './components/tooltip'
import { DialogActions, DialogBody, EditorDialog } from './editor-dialog-frame'
import { useProjectLocation } from './project-location-chip'
import { ProjectLocationActionsContext } from './project-location-actions'
import { withIntakeLock } from './project-intake/intake-lock'
import { type ProjectLocation, projectLocationWorkspaces } from './project-location'
import {
  type ProjectMoveCandidates,
  type ProjectMoveProgress,
  type ProjectMoveStep,
  type ProjectMoveUsage,
  projectMoveByKind,
  projectMoveBytes,
  projectMoveCandidates,
  projectMoveErrorText,
  projectMoveStart,
  projectMoveSteps,
  projectMoveStorageShortfall,
  projectMoveUnfinished,
  runProjectMove,
} from './project-move-model'
import {
  moveDeviceDocumentsAfter,
  type ProjectMoveRead,
  projectMoveActions,
  readProjectMove,
} from './project-move-run'
import {
  createSheetUploadRows,
  type SheetUploadView,
  sheetUploadView,
} from './project-sheet-upload'

/** What opens the dialog: the project's library id; `fix` for Fix… (L9). */
export interface ProjectMoveRequest {
  projectId: string
  mode?: 'move' | 'fix'
  /** The workspace to preselect. */
  targetId?: string
}

const OpenContext = createContext<((request: ProjectMoveRequest) => void) | null>(null)

/** Opens the Move project dialog, or null without a `ProjectMoveProvider` (no cloud). */
export function useOpenProjectMove(): ((request: ProjectMoveRequest) => void) | null {
  return useContext(OpenContext)
}

/** Mounts the dialog and supplies its openers (the chip's actions and `useOpenProjectMove`). */
export function ProjectMoveProvider({ children }: { children: ReactNode }) {
  const host = useCloudDocuments()
  const parent = useContext(ProjectLocationActionsContext)
  const [request, setRequest] = useState<ProjectMoveRequest | null>(null)
  const open = useCallback((next: ProjectMoveRequest) => setRequest(next), [])
  const actions = useCallback(
    (projectId: string) => ({
      ...parent?.(projectId),
      onMove: () => open({ projectId }),
      onMoveToAnotherWorkspace: () => open({ projectId }),
      onFix: () => open({ projectId, mode: 'fix' }),
    }),
    [parent, open],
  )
  if (!host) return children
  return (
    <OpenContext.Provider value={open}>
      <ProjectLocationActionsContext.Provider value={actions}>
        {children}
        <SheetUploadRowsWatcher onFix={(projectId) => open({ projectId, mode: 'fix' })} />
        <ProjectMoveDialog request={request} onClose={() => setRequest(null)} />
      </ProjectLocationActionsContext.Provider>
    </OpenContext.Provider>
  )
}

/** Keeps the background work card's sheet upload rows (PW18) up with the cloud's projects. */
function SheetUploadRowsWatcher({ onFix }: { onFix: (projectId: string) => void }) {
  const host = useCloudDocuments()
  const library = usePlatformLibrary()
  const { entries } = useLibraryEntries(host ? library : null)
  const fix = useRef(onFix)
  fix.current = onFix
  const rows = useMemo(
    () =>
      createSheetUploadRows({
        setRow: setBackgroundRow,
        removeRow: removeBackgroundRow,
        fix: (projectId) => fix.current(projectId),
      }),
    [],
  )
  useEffect(() => {
    if (!host?.subscribeSheetSync) return
    const projects = entries.flatMap((entry) =>
      entry.kind === 'project' && entry.cloud && !entry.trashed
        ? [{ id: entry.id, name: entry.name }]
        : [],
    )
    const update = () => rows.update(projects, (id) => host.sheetSyncProgress?.(id) ?? null)
    update()
    return host.subscribeSheetSync(update)
  }, [host, entries, rows])
  return null
}

/** The sheet sync of project `projectId`, again whenever it changes (PW13). */
function useSheetUpload(
  host: CloudDocuments | undefined,
  projectId: string,
): SheetUploadView | null {
  const subscribe = useCallback(
    (listener: () => void) => host?.subscribeSheetSync?.(listener) ?? noSubscription(),
    [host],
  )
  const progress = useSyncExternalStore(
    subscribe,
    () => host?.sheetSyncProgress?.(projectId) ?? null,
  )
  return useMemo(() => sheetUploadView(progress), [progress])
}

/** The dialog for `request`; closed while null. */
export function ProjectMoveDialog({
  request,
  onClose,
}: {
  request: ProjectMoveRequest | null
  onClose: () => void
}) {
  const [busy, setBusy] = useState(false)
  const location = useProjectLocation(request?.projectId)
  const liveMode =
    request?.mode === 'fix'
      ? 'fix'
      : location?.place === 'workspace'
        ? 'between-workspaces'
        : 'to-workspace'
  // The mode the dialog opened in: the move itself makes the project a workspace project, which
  // must not swap the running form, with its steps and its sheets row, for a new picker.
  const opened = useRef<{ request: ProjectMoveRequest; mode: typeof liveMode } | null>(null)
  if (!request || !location) opened.current = null
  else if (opened.current?.request !== request) opened.current = { request, mode: liveMode }
  const mode = opened.current?.mode ?? liveMode
  const title =
    mode === 'fix'
      ? 'Move documents to the workspace'
      : mode === 'between-workspaces'
        ? 'Move to another workspace'
        : 'Move project to workspace'
  return (
    <TooltipProvider>
      <EditorDialog
        open={!!request}
        onOpenChange={(open) => {
          if (!open && !busy) onClose()
        }}
        size="md"
      >
        <DialogNav
          title={title}
          description={
            mode === 'fix'
              ? `What this project holds that is not yet in ${location?.label ?? 'its workspace'}.`
              : 'The project and the documents it is the home of are saved to the workspace, where its members can open them.'
          }
          crumbs={[{ label: title }]}
        />
        {request && location && mode === 'between-workspaces' && (
          <BetweenWorkspacesForm
            key={request.projectId}
            request={request}
            onBusy={setBusy}
            onDone={onClose}
          />
        )}
        {request && location && mode !== 'between-workspaces' && (
          <DeviceMoveForm
            key={`${request.projectId}-${mode}`}
            request={request}
            mode={mode}
            onBusy={setBusy}
            onDone={onClose}
          />
        )}
        {request && !location && (
          <DialogBody>
            <p className="text-sm text-muted-foreground">
              Sign in, and be a member of a workspace, to keep projects in the cloud.
            </p>
          </DialogBody>
        )}
      </EditorDialog>
    </TooltipProvider>
  )
}

const KIND_LABELS: Record<string, [string, string]> = {
  pdf: ['PDF', 'PDFs'],
  design: ['design', 'designs'],
  estimate: ['estimate', 'estimates'],
  board: ['board', 'boards'],
  project: ['project', 'projects'],
}
const kindText = (kind: string, count: number) => {
  const [one, many] = KIND_LABELS[kind] ?? ['document', 'documents']
  return `${count} ${count === 1 ? one : many}`
}

/**
 * The dialog's sections run edge to edge with a rule between them, as in Export PDF; the last one
 * has none above the footer's.
 */
const BODY = 'gap-0 p-0 [&>[data-slot=section-wrapper]:last-child>[data-slot=section]]:border-b-0'

const NO_LISTINGS: ReturnType<CloudDocuments['organizations']> = []
const noSubscription = () => () => {}

/** Every workspace the person writes projects in, lapsed ones too (shown refused, PP15). */
function useWorkspaceChoices(host: CloudDocuments | undefined) {
  const subscribe = useCallback(
    (listener: () => void) => (host ? host.subscribe(listener) : noSubscription()),
    [host],
  )
  const listings = useSyncExternalStore(subscribe, () => host?.organizations() ?? NO_LISTINGS)
  return useMemo(
    () =>
      projectLocationWorkspaces(listings).filter((workspace) =>
        host?.mayWrite
          ? host.mayWrite(workspace.role, 'project')
          : workspace.role !== 'viewer' && workspace.role !== ('guest' as string),
      ),
    [listings, host],
  )
}

function WorkspacePicker({
  choices,
  allowed,
  value,
  onChange,
  disabled,
}: {
  choices: ReturnType<typeof useWorkspaceChoices>
  allowed: ReadonlySet<string>
  value: string
  onChange: (id: string) => void
  disabled: boolean
}) {
  return (
    <Section title="Workspace" collapsible={false}>
      <RadioGroup aria-label="Workspace" value={value} onValueChange={onChange} disabled={disabled}>
        {choices.map((workspace) => (
          <RadioGroupItemCard
            key={workspace.id}
            id={`project-move-${workspace.id}`}
            value={workspace.id}
            label={workspace.name}
            size="sm"
            disabled={!allowed.has(workspace.id)}
            description={
              workspace.lapsed
                ? 'Read-only: its plan lapsed. Projects cannot move into it.'
                : !allowed.has(workspace.id)
                  ? 'Only admins and owners can move a project here.'
                  : undefined
            }
            icon={workspace.personal ? <User /> : <Building2 />}
          />
        ))}
      </RadioGroup>
    </Section>
  )
}

/** What the library holds for the move (read when opened and after a removal); a string: why not. */
function useProjectMoveRead(projectId: string, again = 0): ProjectMoveRead | string | null {
  const library = usePlatformLibrary()
  const platform = usePlatform()
  const [read, setRead] = useState<ProjectMoveRead | string | null>(null)
  // `again` asks for another read.
  useEffect(() => {
    if (!library) return
    let live = true
    readProjectMove(library, platform.assets, projectId, platform.projectSheets).then(
      (answer) => live && setRead(answer),
      (error: unknown) => live && setRead(error instanceof Error ? error.message : String(error)),
    )
    return () => {
      live = false
    }
  }, [library, platform, projectId, again])
  return read
}

/** Move to workspace… and Fix… (L11, PW5): one document at a time, the project, then the sheets. */
function DeviceMoveForm({
  request,
  mode,
  onBusy,
  onDone,
}: {
  request: ProjectMoveRequest
  mode: 'to-workspace' | 'fix'
  onBusy: (busy: boolean) => void
  onDone: () => void
}) {
  const host = useCloudDocuments()
  const library = usePlatformLibrary()
  const location = useProjectLocation(request.projectId)
  const choices = useWorkspaceChoices(host)
  const [readAgain, setReadAgain] = useState(0)
  const gathered = useProjectMoveRead(request.projectId, readAgain)
  const allowed = useMemo(
    () => new Set((location?.moveTargets ?? []).map((workspace) => workspace.id)),
    [location],
  )
  const fixedTarget = mode === 'fix' ? (location?.workspace?.id ?? '') : null
  const [picked, setPicked] = useState(() => request.targetId ?? location?.moveTargets[0]?.id ?? '')
  const orgId = fixedTarget ?? (allowed.has(picked) ? picked : '')
  const targetName =
    choices.find((workspace) => workspace.id === orgId)?.name ??
    location?.workspace?.name ??
    'the workspace'
  const candidates: ProjectMoveCandidates | null = useMemo(
    () =>
      gathered && typeof gathered !== 'string'
        ? projectMoveCandidates({
            mode,
            projectId: request.projectId,
            targetOrgId: orgId || null,
            entries: gathered.entries,
            members: gathered.project.members,
            assetBytes: gathered.assetBytes,
            homedElsewhere: gathered.homedElsewhere,
            usedIds: gathered.usedIds,
          })
        : null,
    [gathered, mode, request.projectId, orgId],
  )
  const steps = useMemo(() => (candidates ? projectMoveSteps(candidates) : []), [candidates])
  const [usage, setUsage] = useState<{ orgId: string; usage: ProjectMoveUsage | null } | null>(null)
  useEffect(() => {
    if (!host || !orgId) return
    let live = true
    host.usage(orgId).then(
      (answer) => live && setUsage({ orgId, usage: answer }),
      () => live && setUsage({ orgId, usage: null }),
    )
    return () => {
      live = false
    }
  }, [host, orgId])
  const needBytes = projectMoveBytes(steps, candidates?.sheets)
  const sheets = useSheetUpload(host, request.projectId)
  const shortfall =
    usage?.orgId === orgId ? projectMoveStorageShortfall(needBytes, usage.usage) : null
  const [run, setRun] = useState<{
    steps: ProjectMoveStep[]
    progress: ProjectMoveProgress
  } | null>(null)
  const [running, setRunning] = useState(false)
  const [waitingForIntake, setWaitingForIntake] = useState(false)
  /** Closed while waiting for an intake: when it ends, nothing moves. */
  const closed = useRef(false)
  useEffect(() => {
    closed.current = false
    return () => {
      closed.current = true
    }
  }, [])
  const projectName =
    gathered && typeof gathered !== 'string' ? gathered.project.name : 'The project'
  const execute = (runSteps: ProjectMoveStep[], from: ProjectMoveProgress): Promise<void> => {
    if (!host || !library || !orgId) return Promise.resolve()
    setWaitingForIntake(true)
    return withIntakeLock(request.projectId, 'exclusive', async () => {
      setWaitingForIntake(false)
      if (closed.current) return
      setRunning(true)
      onBusy(true)
      try {
        const done = await runProjectMove(
          runSteps,
          from,
          projectMoveActions({ host, library }, request.projectId, orgId, runSteps, (progress) =>
            setRun({ steps: runSteps, progress }),
          ),
        )
        // Fix… moves only documents; the cloud project's home list is sent at once, not on its
        // next save, so the team sees the moved documents as members straight away.
        if (mode === 'fix') await host.pushProjectHomes?.(request.projectId).catch(() => false)
        if (projectMoveUnfinished(runSteps, done)) return
        // PW13: the sheets go on by themselves, so a dialog with them to show stays until closed.
        const sheetsFollow = !!candidates?.sheets
        toast.success(
          mode === 'fix'
            ? `The documents were moved to ${targetName}.`
            : `“${projectName}” was moved to ${targetName}.${sheetsFollow ? ' Its sheets are going up.' : ''}`,
        )
        if (!sheetsFollow) onDone()
      } finally {
        setRunning(false)
        onBusy(false)
      }
    })
  }
  const start = () => {
    const progress = projectMoveStart(steps)
    setRun({ steps, progress })
    void execute(steps, progress)
  }
  const refusal = typeof gathered === 'string' ? gathered : (candidates?.refusal ?? null)
  const nothing = !!candidates && steps.length === 0
  const removeFromProject = async (documentId: string) => {
    if (!library) return
    try {
      const project = await library.readProject(request.projectId)
      await library.saveProject(removeSetMembers(project, [documentId]), project.revisionId)
      setReadAgain((n) => n + 1)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The project could not be saved.')
    }
  }
  return (
    <>
      <DialogBody className={BODY}>
        {run ? (
          <Section title="Moving" collapsible={false}>
            <ul className="flex flex-col gap-1" data-testid="project-move-progress">
              {run.steps.map((step) => (
                <ProgressRow
                  key={step.id}
                  step={step}
                  state={run.progress.states[step.id] ?? 'waiting'}
                  error={run.progress.errors[step.id]}
                />
              ))}
              {candidates?.sheets && (
                <SheetsStep
                  sheets={sheets}
                  files={candidates.sheets.files}
                  projectLinked={!projectMoveUnfinished(run.steps, run.progress)}
                />
              )}
            </ul>
            {waitingForIntake && (
              <p className="mt-2 text-sm text-muted-foreground" role="status">
                Sheets are being added to this project. The move starts when that has finished.
              </p>
            )}
            {candidates?.sheets && !projectMoveUnfinished(run.steps, run.progress) && (
              <p className="mt-2 text-xs text-muted-foreground">
                You can close this: the sheets keep going up, and the project’s location shows how
                far.
              </p>
            )}
          </Section>
        ) : (
          <>
            {mode === 'to-workspace' && (
              <WorkspacePicker
                choices={choices}
                allowed={allowed}
                value={orgId}
                onChange={setPicked}
                disabled={running}
              />
            )}
            {!candidates && !refusal && (
              <p className="p-3 text-sm text-muted-foreground">Reading the project…</p>
            )}
            {candidates && !(mode === 'fix' && nothing) && (
              <WhatMoves
                candidates={candidates}
                needBytes={needBytes}
                mode={mode}
                location={location}
              />
            )}
            {mode === 'fix' && location?.sheets?.stuck && (
              <FixSheets
                sheets={location.sheets}
                names={stuckSheetNames(host, request.projectId, gathered)}
                onRetry={() => host?.retrySheetSync?.(request.projectId)}
              />
            )}
            {candidates && candidates.otherWorkspace.length > 0 && (
              <Section
                title="In another workspace"
                collapsible={false}
                description={
                  mode === 'fix'
                    ? 'A document in another workspace cannot move here, and people in this one do not see it.'
                    : `These stay where they are, and people in ${targetName} do not see them unless they are in that workspace too.`
                }
              >
                <ul className="flex flex-col gap-1" data-testid="project-move-other-workspace">
                  {candidates.otherWorkspace.map((document) => (
                    <li key={document.id} className="flex items-center gap-2 text-sm">
                      <span className="min-w-0 flex-1 truncate">{document.name}</span>
                      {mode === 'fix' && (
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => void removeFromProject(document.id)}
                        >
                          Remove from project
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </Section>
            )}
            {mode === 'fix' &&
              nothing &&
              !location?.sheets?.stuck &&
              !candidates?.otherWorkspace.length && (
                <p className="p-3 text-sm text-muted-foreground">
                  Nothing is left to move from this device.
                </p>
              )}
            {(refusal || (shortfall && orgId)) && (
              <div className="flex flex-col gap-3 p-3">
                {refusal && <Refusal text={refusal} />}
                {shortfall && orgId && (
                  <Refusal
                    text={`${targetName} has ${formatBytes(shortfall.freeBytes)} free; this move needs ${formatBytes(shortfall.needBytes)}. Nothing was moved.`}
                    action={
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => openOrganizationSettings(orgId, 'storage')}
                      >
                        <HardDrive /> Manage storage…
                      </Button>
                    }
                  />
                )}
              </div>
            )}
          </>
        )}
      </DialogBody>
      <DialogActions>
        <Button variant="ghost" className="sm:ml-auto" disabled={running} onClick={onDone}>
          {run ? 'Close' : 'Cancel'}
        </Button>
        {run
          ? projectMoveUnfinished(run.steps, run.progress) && (
              <Button
                disabled={running || waitingForIntake}
                loading={running}
                onClick={() => void execute(run.steps, run.progress)}
              >
                <RotateCcw /> Retry
              </Button>
            )
          : !(mode === 'fix' && nothing) && (
              <Button
                disabled={!orgId || !candidates || !!refusal || !!shortfall || nothing || !host}
                onClick={start}
              >
                Move
              </Button>
            )}
      </DialogActions>
    </>
  )
}

/** The dialog's What moves: nothing to choose (PW9, PW10), everything named or counted. */
function WhatMoves({
  candidates,
  needBytes,
  mode,
  location,
}: {
  candidates: ProjectMoveCandidates
  needBytes: number
  mode: 'to-workspace' | 'fix'
  location: ProjectLocation | null
}) {
  // A size of 0 is one not known here (a desktop project's sheet files are outside the asset store).
  const row = (key: string, label: string, bytes: number) => (
    <li key={key} className="flex justify-between gap-2">
      <span className="min-w-0 truncate">{label}</span>
      {bytes > 0 && <span className="shrink-0 text-muted-foreground">{formatBytes(bytes)}</span>}
    </li>
  )
  const adopted = candidates.references.filter((reference) => !reference.keepsHome)
  const kept = candidates.references.filter((reference) => reference.keepsHome)
  return (
    <>
      <Section title="What moves" collapsible={false}>
        <ul className="flex flex-col gap-1 text-sm" data-testid="project-move-what">
          {candidates.project && row('project', 'The project', candidates.project.bytes)}
          {projectMoveByKind(candidates.homes).map((kind) =>
            row(kind.kind, kindText(kind.kind, kind.count), kind.bytes),
          )}
          {!candidates.homes.length && mode === 'to-workspace' && (
            <li className="text-muted-foreground">No documents at home in the project.</li>
          )}
          {candidates.sheets &&
            row(
              'sheets',
              `${candidates.sheets.files.toLocaleString('en-US')} sheet ${candidates.sheets.files === 1 ? 'file' : 'files'}, with their markups`,
              candidates.sheets.bytes,
            )}
          <li className="flex justify-between border-t pt-1 font-medium">
            <span>Total</span>
            <span>{formatBytes(needBytes)}</span>
          </li>
        </ul>
        {mode === 'fix' && location && location.notFound.length > 0 && (
          <p className="mt-2 text-xs text-muted-foreground">
            {location.notFound.length === 1
              ? 'One document is'
              : `${location.notFound.length} documents are`}{' '}
            not found on this device and cannot move from here.
          </p>
        )}
      </Section>
      {(candidates.references.length > 0 ||
        candidates.boardSources.length > 0 ||
        candidates.used.length > 0) && (
        <Section
          title="Also moving from this device"
          collapsible={false}
          description="Moved so the project’s people can open them. A document no other project holds becomes this project’s own; one with another project stays at home there."
        >
          <ul className="flex flex-col gap-1 text-sm" data-testid="project-move-along">
            {adopted.map((reference) => row(reference.id, reference.name, reference.bytes))}
            {kept.map((reference) =>
              row(reference.id, `${reference.name} (stays a reference)`, reference.bytes),
            )}
            {candidates.boardSources.map((pdf) =>
              row(pdf.id, `${pdf.name} (shown on a board)`, pdf.bytes),
            )}
            {candidates.used.map((document) =>
              row(
                document.id,
                `${document.name} (${document.kind === 'guide' ? 'takeoff guide' : 'cost book'} in use)`,
                document.bytes,
              ),
            )}
          </ul>
        </Section>
      )}
    </>
  )
}

/** The sheets as the run's last step (PW5, PW13). */
function SheetsStep({
  sheets,
  files,
  projectLinked,
}: {
  sheets: SheetUploadView | null
  files: number
  projectLinked: boolean
}) {
  const state: string = !projectLinked
    ? 'waiting'
    : !sheets || sheets.state === 'checking' || sheets.state === 'uploading'
      ? 'moving'
      : sheets.state === 'waiting'
        ? 'waiting'
        : sheets.stuck
          ? 'failed'
          : 'done'
  const label = `${files.toLocaleString('en-US')} sheet ${files === 1 ? 'file' : 'files'}`
  return (
    <li className="flex flex-col text-sm" data-state={state} data-testid="project-move-sheets">
      <span className="flex items-center gap-2">
        <StateIcon state={state} />
        <span className="flex-1 truncate">{label}</span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {state === 'done'
            ? 'Uploaded'
            : state === 'failed'
              ? 'Not all uploaded'
              : !projectLinked
                ? 'Waiting'
                : sheets?.state === 'uploading' || sheets?.state === 'waiting'
                  ? sheets.line
                  : 'Checking…'}
        </span>
      </span>
      {state === 'failed' && sheets?.line && (
        <span className="ml-6 text-xs text-destructive">{sheets.line}</span>
      )}
    </li>
  )
}

/** Fix…'s sheets (PW13): what could not go up, and a try now. */
function FixSheets({
  sheets,
  names,
  onRetry,
}: {
  sheets: SheetUploadView
  names: readonly string[]
  onRetry: () => void
}) {
  return (
    <Section title="Sheets" collapsible={false} description={sheets.line ?? undefined}>
      {names.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm" data-testid="project-move-too-large">
          {names.map((name) => (
            <li key={name} className="truncate">
              {name}
            </li>
          ))}
        </ul>
      )}
      {(sheets.failedFiles > 0 || !sheets.tooLarge) && (
        <Button size="xs" variant="outline" className="mt-2" onClick={onRetry}>
          <RotateCcw /> Try again now
        </Button>
      )}
    </Section>
  )
}

/** The sheets over the record limit by their numbers (PW6), as many as the register names. */
function stuckSheetNames(
  host: CloudDocuments | undefined,
  projectId: string,
  read: ProjectMoveRead | string | null,
): string[] {
  const tooLarge = host?.sheetSyncProgress?.(projectId)?.tooLarge ?? []
  if (!tooLarge.length || !read || typeof read === 'string') return []
  const sheets = new Map((read.project.sheets ?? []).map((sheet) => [sheet.id, sheet]))
  return tooLarge.flatMap(({ sheetId }) => {
    const sheet = sheets.get(sheetId)
    return sheet ? [`${sheet.number}${sheet.title ? ` ${sheet.title}` : ''}`] : []
  })
}

function StateIcon({ state }: { state: string }) {
  return state === 'done' ? (
    <Check className="size-4 text-[var(--severity-ok-fg,currentColor)]" />
  ) : state === 'moving' ? (
    <Loader2 className="size-4 animate-spin" />
  ) : state === 'failed' ? (
    <X className="size-4 text-destructive" />
  ) : (
    <CircleDashed className="size-4 text-muted-foreground" />
  )
}

function ProgressRow({
  step,
  state,
  error,
}: {
  step: ProjectMoveStep
  state: string
  error?: string
}) {
  const label =
    state === 'done'
      ? 'Moved'
      : state === 'moving'
        ? 'Moving…'
        : state === 'failed'
          ? 'Failed'
          : 'Waiting'
  return (
    <li className="flex flex-col text-sm" data-state={state}>
      <span className="flex items-center gap-2">
        <StateIcon state={state} />
        <span className="flex-1 truncate">
          {step.last ? `${step.name} (the project)` : step.name}
        </span>
        <span className="text-xs text-muted-foreground">{label}</span>
      </span>
      {error && <span className="ml-6 text-xs text-destructive">{error}</span>}
    </li>
  )
}

function Refusal({ text, action }: { text: string; action?: ReactNode }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-2 rounded-md border p-2 text-sm">
      <span className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-[var(--severity-warning-fg)]" />
        {text}
      </span>
      {action}
    </div>
  )
}

/** Move to another workspace… (L3, L12): one request to the cloud. */
function BetweenWorkspacesForm({
  request,
  onBusy,
  onDone,
}: {
  request: ProjectMoveRequest
  onBusy: (busy: boolean) => void
  onDone: () => void
}) {
  const host = useCloudDocuments()
  const library = usePlatformLibrary()
  const platform = usePlatform()
  const location = useProjectLocation(request.projectId)
  const choices = useWorkspaceChoices(host)
  const gathered = useProjectMoveRead(request.projectId)
  const allowed = useMemo(
    () => new Set((location?.moveTargets ?? []).map((workspace) => workspace.id)),
    [location],
  )
  const fromOrgId = location?.workspace?.id ?? ''
  const [picked, setPicked] = useState(() => request.targetId ?? location?.moveTargets[0]?.id ?? '')
  const toOrgId = allowed.has(picked) ? picked : ''
  const targetName = choices.find((workspace) => workspace.id === toOrgId)?.name ?? 'the workspace'
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState<{ copied: number; remaining: number } | null>(null)
  const [failure, setFailure] = useState<{ text: string; quota: boolean } | null>(null)
  const info = gathered && typeof gathered !== 'string' ? gathered : null
  const cloudProjectId = info?.entries.get(request.projectId)?.cloud?.documentId
  const homes = info
    ? info.project.members.filter((member) => member.role !== 'reference').length
    : 0
  const onDevice = location?.onDeviceOnly.length ?? 0
  const choicesShown = choices.filter((workspace) => workspace.id !== fromOrgId)
  const submit = async () => {
    if (!host?.moveProjectToWorkspace || !cloudProjectId || !toOrgId) return
    setRunning(true)
    onBusy(true)
    setFailure(null)
    try {
      const result = await host.moveProjectToWorkspace(cloudProjectId, fromOrgId, toOrgId, {
        onProgress: ({ copiedFiles, remainingFiles }) =>
          setProgress({ copied: copiedFiles, remaining: remainingFiles }),
      })
      const left = result.leftInTrash.length
      toast.success(
        `“${info?.project.name ?? 'The project'}” was moved to ${targetName}.${left ? ` ${left} ${left === 1 ? 'document' : 'documents'} in Trash stayed behind.` : ''}`,
      )
      // PW9: what was only on this device follows it; what does not stays under the chip's Fix….
      if (library && onDevice) {
        const stayed = await moveDeviceDocumentsAfter(
          { host, library, assets: platform.assets },
          request.projectId,
          toOrgId,
        )
        if (stayed.length)
          toast.warning(`${stayed.map((name) => `“${name}”`).join(', ')} did not move. Use Fix….`)
      }
      onDone()
    } catch (error) {
      setFailure({
        text: projectMoveErrorText(error, targetName),
        quota: (error as { code?: unknown } | null)?.code === 'quota_exceeded',
      })
    } finally {
      setRunning(false)
      onBusy(false)
      setProgress(null)
    }
  }
  return (
    <>
      <DialogBody className={BODY}>
        <WorkspacePicker
          choices={choicesShown}
          allowed={allowed}
          value={toOrgId}
          onChange={setPicked}
          disabled={running}
        />
        <Section title="What moves" collapsible={false}>
          <p className="text-sm">
            The project and{' '}
            {homes === 1
              ? 'the document it is the home of'
              : `the ${homes} documents it is the home of`}
            , with their files, sheets and history.
            {onDevice > 0
              ? ` ${onDevice === 1 ? 'One document' : `${onDevice} documents`} only on this device ${onDevice === 1 ? 'follows' : 'follow'} it.`
              : ''}{' '}
            References in other workspaces stay where they are.
          </p>
          <ul className="mt-2 list-disc pl-5 text-xs text-muted-foreground">
            <li>
              The project’s team is cleared: its people are {location?.label ?? 'this workspace'}
              ’s. Add people again in {targetName}.
            </li>
            <li>Its documents in {location?.label ?? 'this workspace'}’s Trash stay behind.</li>
            <li>People with a document open reconnect under the new workspace.</li>
          </ul>
        </Section>
        {(progress || !host?.moveProjectToWorkspace || failure) && (
          <div className="flex flex-col gap-3 p-3">
            {progress && (
              <p className="text-sm text-muted-foreground" role="status">
                Copying files: {progress.copied} of {progress.copied + progress.remaining}…
              </p>
            )}
            {!host?.moveProjectToWorkspace && (
              <Refusal text="This cloud cannot move projects between workspaces yet." />
            )}
            {failure && (
              <Refusal
                text={failure.text}
                action={
                  failure.quota && toOrgId ? (
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => openOrganizationSettings(toOrgId, 'storage')}
                    >
                      <HardDrive /> Manage storage…
                    </Button>
                  ) : undefined
                }
              />
            )}
          </div>
        )}
      </DialogBody>
      <DialogActions>
        <Button variant="ghost" className="sm:ml-auto" disabled={running} onClick={onDone}>
          Cancel
        </Button>
        <Button
          disabled={!toOrgId || !cloudProjectId || running || !host?.moveProjectToWorkspace}
          loading={running}
          onClick={() => void submit()}
        >
          Move
        </Button>
      </DialogActions>
    </>
  )
}
