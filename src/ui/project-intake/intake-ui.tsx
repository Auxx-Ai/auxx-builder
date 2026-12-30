/**
 * Intake in the UI (PS-6's open items): every drop or pick of PDFs on a project first asks, in a
 * small dialog, whether each PDF is drawings or a spec book (the default from detection:
 * `ProjectIntakeRunner.detect`, else the name), which issue it came with ("Bulletin 3" when the
 * files name it, else the project's next "Issue N", also when cleared: issue order IO4) and, when
 * the project has issues, where it goes in their order ("Issue after", D9: after the latest by
 * default; an issue the project has, locked to its own place, IO1, IO15); then each PDF runs
 * through intake in turn while the background work card (`../background-work/`) shows every PDF's
 * files split and stored, sheets indexed and how it ended, with Cancel. `runProjectIntake` is the
 * one entry: Home's drop and Add, Items' Import PDFs…, the settings dialog's drop, the Sheets
 * section's drop and Add PDFs…, the Projects dialog's drop and its From disk… all come here
 * (`project-files.ts`, `sets-dialog.tsx`, `src/pdf/panel/pages-browser/use-pages-browser.tsx`).
 *
 * The dialog is drawn by `IntakeDialogHost`, which the shell draws once (`shell-frame.tsx`), and
 * reads the project through the platform's library; where no host is drawn the defaults are taken
 * without asking (the name the files give, else "Issue N" at the register, after the latest).
 *
 * A drop cut off by a refresh, a crash or a quit continues when its project next opens
 * (`resumeProjectIntakes`): a row with Cancel (FLT23), and the card with the drop's rows again.
 */
import { FileText, Loader2 } from 'lucide-react'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { issuePlaceChoice, issuePlaceOptions, issuePlaceValue } from '../../persistence/issue-place'
import type { ProjectDocument } from '../../persistence/project-document'
import { defaultIssueName } from '../../persistence/project-register'
import { usePlatformLibrary } from '../../platform/platform-context'
import {
  type ProjectIntakeOrigin,
  type ProjectIntakeRequest,
  type ProjectIntakeRunner,
  type ProjectIntakeSummary,
  type ProjectIntakeUnfinished,
  intakeIssueRemover,
  intakeLinkCheck,
  projectIntake,
  subscribeIntakeIssueRemovers,
  subscribeIntakeLinkChecks,
} from '../../platform/project-intake'
import { Button } from '../components/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../components/dialog'
import { Input } from '../components/input'
import { FieldInputAdapter } from '../field-input-adapter'
import { Kbd, KbdSubmit } from '../components/kbd'
import { Label } from '../components/label'
import { PressedButtons } from '../components/pressed-buttons'
import { toast } from '../components/sonner'
import type { BackgroundRow } from '../background-work/rows'
import { removeBackgroundRow, setBackgroundRow } from '../background-work/store'
import { cn } from '../lib/utils'
import {
  type IntakeChoices,
  type IntakeKind,
  intakeDefaults,
  intakeRequestsOf,
  withDetected,
  withKind,
} from './intake-options'
import { withIntakeLock } from './intake-lock'
import {
  INTAKE_STAGE_LABELS,
  type IntakeJob,
  intakeJobs,
  intakeBackgroundText,
  intakeCompareText,
  intakeLinksProgressText,
  intakeScalesProgressText,
  intakeLinkCheckText,
  intakeSettled,
  intakeShare,
  intakeTimeLeft,
} from './intake-progress'

/** A received PDF: its name and its bytes, read when needed. */
export interface IntakePdf {
  name: string
  bytes: () => Promise<Uint8Array>
  /** Its size in bytes, when known without reading it (the drop's room check). */
  size?: number
  /** The file itself, stored as the source without reading it into the page first. */
  file?: () => Promise<Blob>
  /**
   * The bound folder file it is (New in folder's Add to project…): accepted, the register writes
   * its source record.
   */
  origin?: ProjectIntakeOrigin
  /** An online-only file (PF5): not read before the dialog is answered (no detection). */
  onlineOnly?: boolean
}

/** Intake's loader when PDFs added to a project go to intake (a runner lent); else null. */
export const projectSheetsIntake = (): (() => Promise<ProjectIntakeRunner>) | null =>
  projectIntake()

/** Files from the computer as received PDFs. */
export const intakePdfsOf = (files: readonly File[]): IntakePdf[] =>
  files.map((file) => ({
    name: file.name || 'Untitled.pdf',
    bytes: async () => new Uint8Array(await file.arrayBuffer()),
    size: file.size,
    file: async () => file,
  }))

/** Asks for PDFs from the computer (a file input); resolves to none when the picker is dismissed. */
export function pickPdfFiles(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    input.accept = '.pdf,application/pdf'
    input.addEventListener('change', () => resolve([...(input.files ?? [])]), { once: true })
    input.addEventListener('cancel', () => resolve([]), { once: true })
    input.click()
  })
}

// ── The dialog's request ──────────────────────────────────────────────────────────────────────

interface DialogRequest {
  serial: number
  pdfs: readonly IntakePdf[]
  detect: ProjectIntakeRunner['detect']
  /** The project the PDFs go to: its issues name the default and the places. */
  projectId: string | null
  /** The issue name proposed (New in folder: the files' subfolder, PF6); absent: the defaults'. */
  issueName?: string
  resolve: (choices: IntakeChoices | null) => void
}

let request: DialogRequest | null = null
let serial = 0
let hosts = 0
const listeners = new Set<() => void>()
const emit = () => {
  for (const listener of listeners) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
const snapshot = () => request

/**
 * Asks how to take `pdfs` in; resolves to the choices, or null when cancelled. Without a dialog
 * host, the defaults. A second ask while one is open waits for it.
 */
export function askIntakeChoices(
  pdfs: readonly IntakePdf[],
  detect?: ProjectIntakeRunner['detect'],
  projectId: string | null = null,
  issueName?: string,
): Promise<IntakeChoices | null> {
  if (!hosts)
    return Promise.resolve(withIssueName(intakeDefaults(pdfs.map((pdf) => pdf.name)), issueName))
  const ask = (): Promise<IntakeChoices | null> =>
    new Promise((resolve) => {
      request = {
        serial: ++serial,
        pdfs,
        detect,
        projectId,
        ...(issueName?.trim() ? { issueName: issueName.trim() } : {}),
        resolve: (choices) => {
          request = null
          emit()
          resolve(choices)
        },
      }
      emit()
    })
  if (!request) return ask()
  // One dialog at a time: the next drop asks once this one is answered.
  return new Promise((resolve) => {
    const unsubscribe = subscribe(() => {
      if (request) return
      unsubscribe()
      void ask().then(resolve)
    })
  })
}

/** `choices` with the issue name proposed, when one is (PF6). */
const withIssueName = (choices: IntakeChoices, issueName?: string): IntakeChoices =>
  issueName?.trim() ? { ...choices, issueName: issueName.trim() } : choices

export function IntakeDialogHost() {
  useEffect(() => {
    hosts++
    return () => {
      hosts--
    }
  }, [])
  const shown = useSyncExternalStore(subscribe, snapshot, snapshot)
  if (!shown) return null
  return <IntakeDialog key={shown.serial} request={shown} />
}

const KIND_OPTIONS: readonly { value: IntakeKind; label: string }[] = [
  { value: 'drawings', label: 'Drawings' },
  { value: 'specs', label: 'Specs' },
]

function IntakeDialog({ request: asked }: { request: DialogRequest }) {
  const [choices, setChoices] = useState(() =>
    withIssueName(intakeDefaults(asked.pdfs.map((pdf) => pdf.name)), asked.issueName),
  )
  const [detecting, setDetecting] = useState(() => (asked.detect ? asked.pdfs.length : 0))
  // The project's issues (IO4, D9): the default name and the places, once read.
  const library = usePlatformLibrary()
  const [project, setProject] = useState<Pick<ProjectDocument, 'issues'> | null>(null)
  // The person typed a name: the project's default no longer replaces it.
  const named = useRef(false)
  useEffect(() => {
    const { projectId } = asked
    if (!library || !projectId) return
    let live = true
    void library
      .readProject(projectId)
      .then((read) => {
        if (!live) return
        const fresh = withIssueName(
          intakeDefaults(
            asked.pdfs.map((pdf) => pdf.name),
            read,
          ),
          asked.issueName,
        )
        setProject(read)
        setChoices((now) => ({
          ...now,
          issueName: named.current ? now.issueName : fresh.issueName,
          place: fresh.place,
        }))
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [asked, library])
  useEffect(() => {
    const detect = asked.detect
    if (!detect) return
    const controller = new AbortController()
    // One after the other: each reads its PDF's page sizes (and a few pages' text).
    void (async () => {
      for (const [index, pdf] of asked.pdfs.entries()) {
        if (controller.signal.aborted) return
        // An online-only file is first read when the drop is accepted (PF5).
        if (pdf.onlineOnly) {
          setDetecting((count) => count - 1)
          continue
        }
        try {
          const kind = await detect(await pdf.bytes(), controller.signal)
          if (!controller.signal.aborted) setChoices((now) => withDetected(now, index, kind))
        } catch {
          // Not read: the name's default stays.
        }
        if (!controller.signal.aborted) setDetecting((count) => count - 1)
      }
    })()
    return () => controller.abort()
  }, [asked])
  const count = asked.pdfs.length
  const placeOptions = project?.issues?.length ? issuePlaceOptions(project) : []
  const shownPlace = project
    ? issuePlaceChoice(project, choices.issueName, choices.place)
    : { place: choices.place, locked: false }
  return (
    <Dialog open onOpenChange={(open) => !open && asked.resolve(null)}>
      <DialogContent size="sm" position="tc" data-testid="project-intake-dialog">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault()
            asked.resolve({ ...choices, place: shownPlace.place })
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {count === 1 ? 'Add PDF as sheets' : `Add ${count} PDFs as sheets`}
            </DialogTitle>
            <DialogDescription>
              Each PDF is split into sheets (drawings) or sections (spec books) and added to the
              drawing register.
            </DialogDescription>
          </DialogHeader>
          <div className="flex max-h-64 flex-col gap-1 overflow-y-auto py-1">
            {choices.files.map((file, index) => (
              <div
                key={`${index}:${file.name}`}
                className="flex min-w-0 items-center gap-2 text-xs"
                data-intake-file={file.name}
              >
                <FileText className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate" title={file.name}>
                  {file.name}
                </span>
                {asked.detect && file.detected === null && detecting > 0 && (
                  <Loader2
                    aria-label="Reading the PDF"
                    className="size-3 shrink-0 animate-spin text-muted-foreground"
                  />
                )}
                <PressedButtons
                  label={`What ${file.name} is`}
                  options={KIND_OPTIONS}
                  value={file.kind}
                  onValueChange={(kind) => setChoices((now) => withKind(now, index, kind))}
                />
              </div>
            ))}
          </div>
          <div className="flex flex-col gap-1 pt-1">
            <Label htmlFor="project-intake-issue" className="text-xs">
              Issue
            </Label>
            <Input
              id="project-intake-issue"
              data-testid="project-intake-issue"
              placeholder={project ? defaultIssueName(project) : 'e.g. Bulletin 3'}
              value={choices.issueName}
              onChange={(event) => {
                const issueName = event.target.value
                named.current = true
                setChoices((now) => ({ ...now, issueName }))
              }}
            />
          </div>
          {placeOptions.length > 0 && shownPlace.place && (
            <div className="flex flex-col gap-1 pt-1" data-testid="project-intake-place">
              <Label id="project-intake-place-label" className="text-xs">
                Issue after
              </Label>
              <FieldInputAdapter
                kind="select"
                aria-labelledby="project-intake-place-label"
                value={issuePlaceValue(shownPlace.place)}
                disabled={shownPlace.locked}
                onValueChange={(value) => {
                  const option = placeOptions.find((each) => each.value === value)
                  if (option) setChoices((now) => ({ ...now, place: option.place }))
                }}
              >
                {placeOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </FieldInputAdapter>
            </div>
          )}
          <DialogFooter className="gap-2 pt-3 sm:gap-0">
            <Button size="sm" variant="ghost" type="button" onClick={() => asked.resolve(null)}>
              Cancel <Kbd shortcut="esc" variant="ghost" size="sm" />
            </Button>
            <Button
              data-dialog-submit
              size="sm"
              variant="default"
              type="submit"
              data-testid="project-intake-add"
            >
              Add <KbdSubmit variant="default" size="sm" />
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ── A job's row in the background work card ───────────────────────────────────────────────────

const controllers = new Map<string, AbortController>()

const countText = (count: { done: number; total: number }) =>
  count.total ? `${count.done}/${count.total}` : '–'

/**
 * "Check 3 sheets…": once what the job left running is over and the issue's pair shows problems,
 * opening Check revision links… on it. Counted again whenever the PDF app lends a new check (the
 * project changed), so it goes once the sheets are fixed.
 */
function IntakeLinkCheckLine({ job }: { job: IntakeJob }) {
  const check = useSyncExternalStore(
    subscribeIntakeLinkChecks,
    () => intakeLinkCheck(job.projectId),
    () => null,
  )
  const issueId = job.createdIssueId
  const settled = intakeSettled(job)
  const [problems, setProblems] = useState(0)
  useEffect(() => {
    if (!check || !issueId || !settled) return setProblems(0)
    const abort = new AbortController()
    check.problems(issueId, abort.signal).then(
      (count) => {
        if (!abort.signal.aborted) setProblems(count)
      },
      () => {
        if (!abort.signal.aborted) setProblems(0)
      },
    )
    return () => abort.abort()
  }, [check, issueId, settled])
  if (!check || !issueId || !problems) return null
  return (
    <button
      type="button"
      className="self-start text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
      data-intake-check-links
      onClick={() => check.open(issueId)}
    >
      {intakeLinkCheckText(problems)}
    </button>
  )
}

/** Stops every PDF not in yet, those waiting their turn too (the card's Cancel). */
export function cancelRunningIntakes(): void {
  for (const controller of [...controllers.values()]) controller.abort()
}

/** An intake job's row in the card. */
export function IntakeJobRow({ job }: { job: IntakeJob }) {
  const ended = job.status === 'done' || job.status === 'failed' || job.status === 'cancelled'
  const timeLeft = intakeTimeLeft(job)
  // The PDF app with the project open lends it (its register's Delete issue confirmation).
  const remove = useSyncExternalStore(
    subscribeIntakeIssueRemovers,
    () => intakeIssueRemover(job.projectId),
    () => null,
  )
  return (
    <li
      className="flex flex-col gap-0.5 px-3 py-2"
      data-background-row="intake"
      data-intake-job={job.fileName}
      data-intake-status={job.status}
      {...(job.resumed ? { 'data-intake-resumed': '' } : {})}
    >
      <div className="flex min-h-6 min-w-0 items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-medium" title={job.fileName}>
          {job.fileName}
        </span>
        {job.resumed && !ended && <span className="text-muted-foreground">Resumed</span>}
        {!ended && (
          <Button
            variant="ghost"
            size="xs"
            className="text-muted-foreground"
            onClick={() => controllers.get(job.id)?.abort()}
          >
            Cancel
          </Button>
        )}
      </div>
      {ended ? (
        <>
          <span
            className={cn('text-muted-foreground', job.status === 'failed' && 'text-destructive')}
            data-intake-message
          >
            {job.message}
          </span>
          {remove && job.createdIssueId && (
            // Cancel after the sheets are in keeps them (IR9); this takes them out.
            <button
              type="button"
              className="self-start text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
              data-intake-remove
              onClick={() => remove(job.createdIssueId!)}
            >
              Remove added sheets…
            </button>
          )}
          <IntakeLinkCheckLine job={job} />
          {job.background && (
            // The sheets are in; their linework passes run in the background.
            <span
              className="flex items-center gap-1 text-muted-foreground tabular-nums"
              data-intake-background
            >
              <Loader2 aria-hidden className="size-3 shrink-0 animate-spin" />
              {intakeBackgroundText(job)}
            </span>
          )}
          {job.scales && (
            // In WO1's order (WO10): scales, links, then the revised sheets' Compare.
            <span
              className="flex items-center gap-1 text-muted-foreground tabular-nums"
              data-intake-scales={job.scales.status}
            >
              {job.scales.status === 'setting' ? (
                <>
                  <Loader2 aria-hidden className="size-3 shrink-0 animate-spin" />
                  {intakeScalesProgressText(job.after) ??
                    (job.background ? 'Setting scales as sheets are indexed…' : 'Setting scales…')}
                </>
              ) : (
                job.scales.message
              )}
            </span>
          )}
          {job.links && (
            <span
              className="flex items-center gap-1 text-muted-foreground tabular-nums"
              data-intake-links={job.links.status}
            >
              {job.links.status === 'linking' ? (
                <>
                  <Loader2 aria-hidden className="size-3 shrink-0 animate-spin" />
                  {intakeLinksProgressText(job.after) ??
                    (job.background ? 'Linking callouts after indexing…' : 'Linking callouts…')}
                </>
              ) : (
                job.links.message
              )}
            </span>
          )}
          {intakeCompareText(job.after) && (
            <span
              className="flex items-center gap-1 text-muted-foreground tabular-nums"
              data-intake-compare
            >
              <Loader2 aria-hidden className="size-3 shrink-0 animate-spin" />
              {intakeCompareText(job.after)}
            </span>
          )}
        </>
      ) : (
        <>
          <div className="h-1 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full bg-info transition-[width]"
              style={{ width: `${Math.round(intakeShare(job) * 100)}%` }}
            />
          </div>
          <span className="flex gap-3 text-muted-foreground tabular-nums">
            {/* Room for the time left from the start: the row's height does not jump (FLT). */}
            <span className="min-h-8 flex-1">
              {job.status === 'waiting'
                ? 'Waiting'
                : job.stage
                  ? INTAKE_STAGE_LABELS[job.stage]
                  : ''}
              {timeLeft && (
                <span className="block" data-intake-time-left>
                  {timeLeft}
                </span>
              )}
            </span>
            <span title="Sheet files split and stored">Stored {countText(job.stored)}</span>
            <span title="Sheet numbers read">Indexed {countText(job.indexed)}</span>
          </span>
        </>
      )}
    </li>
  )
}

// ── The flow ──────────────────────────────────────────────────────────────────────────────────

const messageOf = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback
const isAbort = (error: unknown) => error instanceof DOMException && error.name === 'AbortError'

/**
 * Takes `pdfs` into project `projectId`'s sheets (see the file comment): asks first, then runs each
 * in turn with its row in the progress panel. Resolves to the received volumes' ids (kept as hidden
 * sources), or null when cancelled at the dialog or when one failed.
 *
 * `options.issue`: the issue Bring in issue named: the dialog is not asked, each file's kind is
 * classified by intake, and every file is that one issue.
 *
 * Once the dialog is answered, the runner's `accept` stores every PDF of the drop as its source
 * before the first intake starts, with the choices in the drop's intake journal entry, which each
 * run keeps its checkpoints in. When the storage has no room for the batch, or a PDF cannot be
 * stored, every row fails with the reason and nothing is taken in. The drop holds its project's
 * intake lock, shared, until its PDFs and their after-work ended (scales, links, the source's
 * import, the index passes and alignments it handed on, `./intake-lock.ts`), so a resume in another
 * tab waits for it instead of running them again.
 */
export async function runProjectIntake(
  projectId: string,
  pdfs: readonly IntakePdf[],
  load: () => Promise<ProjectIntakeRunner>,
  options: {
    issue?: NonNullable<ProjectIntakeRequest['issue']>
    /** The issue name the dialog proposes (New in folder: the files' subfolder, PF6). */
    issueName?: string
  } = {},
): Promise<string[] | null> {
  if (!pdfs.length) return []
  const run = await load()
  const given = options.issue
  const choices = given
    ? null
    : await askIntakeChoices(pdfs, run.detect?.bind(run), projectId, options.issueName)
  if (!given && !choices) return null
  // One issue per drop (IO3, IO4): every volume names the drop's issue id, so a drop without a
  // name is one "Issue N" too.
  const issueId = `issue-${globalThis.crypto.randomUUID()}`
  const requests: { kind?: IntakeKind; issue: NonNullable<ProjectIntakeRequest['issue']> }[] = (
    given ? pdfs.map(() => ({ issue: given })) : intakeRequestsOf(choices!)
  ).map((request) => ({ ...request, issue: { ...request.issue, id: issueId } }))
  const ids = pdfs.map((pdf) => intakeJobs.add(projectId, pdf.name))
  // The project's intake lock, shared: held from before the journal entry is written until the PDFs
  // and their after-work ended, so a resume in another tab waits for it.
  let resolve!: (volumes: string[] | null) => void
  let reject!: (error: unknown) => void
  const ended = new Promise<string[] | null>((yes, no) => {
    resolve = yes
    reject = no
  })
  void withIntakeLock(projectId, 'shared', async () => {
    const accepted = run.accept
      ? await run
          .accept(
            projectId,
            pdfs.map((pdf, index) => ({
              fileName: pdf.name,
              ...(pdf.size !== undefined ? { size: pdf.size } : {}),
              ...requests[index],
              ...(pdf.origin ? { origin: pdf.origin } : {}),
              file:
                pdf.file ??
                (async () =>
                  new Blob([(await pdf.bytes()) as BlobPart], { type: 'application/pdf' })),
            })),
          )
          .catch((error: unknown) => ({
            ok: false as const,
            reason: messageOf(error, 'The PDFs could not be stored.'),
          }))
      : null
    if (accepted && !accepted.ok) {
      for (const id of ids) intakeJobs.fail(id, accepted.reason)
      resolve(null)
      return
    }
    // This page runs the drop: a project tab opened meanwhile does not resume it.
    if (accepted?.journal) pageJournals.add(accepted.journal)
    const done = await runRows(
      pdfs.map((pdf, index) => ({
        id: ids[index]!,
        fileName: pdf.name,
        run: async (signal, onProgress) =>
          run({
            projectId,
            fileName: pdf.name,
            bytes: await pdf.bytes(),
            ...requests[index],
            ...(pdf.origin ? { origin: pdf.origin } : {}),
            ...(accepted
              ? {
                  source: {
                    sha256: accepted.sources[index]!.sha256,
                    ...(accepted.journal ? { journal: { id: accepted.journal, pdf: index } } : {}),
                  },
                }
              : {}),
            signal,
            onProgress,
          }),
      })),
    )
    resolve(done.failed ? null : done.volumes)
    await done.afterWork
  }).catch(reject)
  return ended
}

/** One row of the panel run through intake: `run` takes the row's cancel and its progress. */
interface IntakeRow {
  id: string
  fileName: string
  /**
   * A resumed PDF added before the cut that still owes after-work: its row stays done, and a
   * failure of the rerun neither shows nor stops the rest.
   */
  afterWorkOnly?: boolean
  run(
    signal: AbortSignal,
    onProgress: NonNullable<ProjectIntakeRequest['onProgress']>,
  ): Promise<ProjectIntakeSummary>
}

/**
 * Runs `rows` in turn, each with its row in the panel and its Cancel; a failure stops the rest
 * (IR11, "Not added: an earlier PDF failed.", also on resume). `stop` (the resume row's Cancel)
 * cancels the running row and the rest, and the scales and links of those that ended. Resolves
 * once the last row ended, with the volumes added, whether one failed, and `afterWork`: the
 * after-work still running after them.
 */
async function runRows(
  rows: readonly IntakeRow[],
  options: { failed?: boolean; stop?: AbortSignal } = {},
): Promise<{ volumes: string[]; failed: boolean; afterWork: Promise<unknown> }> {
  const volumes: string[] = []
  const after: Promise<unknown>[] = []
  let failed = !!options.failed
  const { stop } = options
  // Every row's, before its turn: Cancel stops a row that still waits too.
  const rowControllers = new Map(rows.map((row) => [row.id, new AbortController()]))
  for (const [id, controller] of rowControllers) controllers.set(id, controller)
  for (const row of rows) {
    const { id } = row
    const controller = rowControllers.get(id)!
    const cancel = () => controller.abort()
    stop?.addEventListener('abort', cancel)
    const rowAfter: Promise<unknown>[] = []
    try {
      if (row.afterWorkOnly && (stop?.aborted || failed)) continue
      if (stop?.aborted) controller.abort()
      if (failed) throw new DOMException('Not added: an earlier PDF failed.', 'AbortError')
      controller.signal.throwIfAborted()
      const done = await row.run(controller.signal, (progress) => intakeJobs.progress(id, progress))
      volumes.push(done.volumeDocumentId)
      intakeJobs.finish(id, done)
      if (done.afterWork) rowAfter.push(done.afterWork)
      // Its sheets are in; their background index has a line until it settled.
      const index = done.index
      if (index) {
        const count = () => intakeJobs.backgroundIndex(id, index.done(), index.total)
        count()
        const unwatch = index.watch(count)
        rowAfter.push(
          index.settled.then(() => {
            unwatch()
            intakeJobs.backgroundIndexed(id)
          }),
        )
      }
      // What its scales, links and Compare have done and wait for, as they go (WO10).
      const progress = done.after
      if (progress) {
        const note = () => intakeJobs.afterWork(id, progress.snapshot())
        note()
        const unwatch = progress.watch(note)
        rowAfter.push(
          progress.settled.then(() => {
            note()
            unwatch()
          }),
        )
      }
      // Its callouts linked by themselves as its sheets are ready. Its scales, a line of their own.
      const scales = done.scales
      if (scales) {
        intakeJobs.settingScales(id)
        rowAfter.push(
          scales
            .catch(() => null)
            .then((scaled) => {
              intakeJobs.scalesSet(id, scaled)
            }),
        )
      }
      const links = done.links
      if (links) {
        intakeJobs.linking(id)
        rowAfter.push(
          links
            .catch(() => null)
            .then((made) => {
              intakeJobs.linked(id, made)
            }),
        )
      }
    } catch (error) {
      if (row.afterWorkOnly) continue
      if (isAbort(error))
        intakeJobs.fail(id, failed ? messageOf(error, 'Not added.') : 'Canceled.', true)
      else {
        failed = true
        intakeJobs.fail(id, messageOf(error, `${row.fileName} could not be added as sheets.`))
      }
    } finally {
      controllers.delete(id)
      after.push(...rowAfter)
      // The stop reaches the row's scales and links until they ended (their signal).
      void Promise.allSettled(rowAfter).then(() => stop?.removeEventListener('abort', cancel))
    }
  }
  return { volumes, failed, afterWork: Promise.all(after) }
}

// ── Resume on open ─────────────────────────────────────────────────────────────────────────────

const RESUME_ROW_ID = 'project-intake-resume'

/**
 * The drops this page accepted or resumed: their runs and after-work are this page's, so a project
 * tab opened again in it never resumes them a second time.
 */
const pageJournals = new Set<string>()

/** The PDFs of `drop` still to be taken in. */
const leftToRun = (drop: ProjectIntakeUnfinished) =>
  drop.pdfs.filter(
    (pdf) => pdf.state !== 'done' && pdf.state !== 'failed' && pdf.state !== 'cancelled',
  )

const shownName = (fileName: string) => fileName.replace(/\.pdf$/i, '')

const nameList = (names: readonly string[]) =>
  names.length < 3
    ? names.join(' and ')
    : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`

/**
 * The resume row's text (D7, FLT23): "Resuming the intake of 100 Main - BINDING 1B (sheet 84 of
 * 170)…", or with several PDFs left "Resuming 3 PDFs…".
 */
export function intakeResumeText(drop: ProjectIntakeUnfinished): string {
  const left = leftToRun(drop)
  if (left.length !== 1) return `Resuming ${left.length} PDFs…`
  const [pdf] = left
  const noun = pdf!.kind === 'specs' ? 'section' : 'sheet'
  const where = pdf!.split?.total ? ` (${noun} ${pdf!.split.done} of ${pdf!.split.total})` : ''
  return `Resuming the intake of ${shownName(pdf!.fileName)}${where}…`
}

/** The toast of drops too old to resume (IR10), naming their PDFs; null when none was left. */
export function intakeExpiredText(drops: readonly ProjectIntakeUnfinished[]): string | null {
  const names = drops.flatMap((drop) => leftToRun(drop).map((pdf) => shownName(pdf.fileName)))
  if (!names.length) return null
  return `Not resumed: the intake of ${nameList(names)} was cut off more than a week ago. Add ${names.length === 1 ? 'it' : 'them'} again to take ${names.length === 1 ? 'it' : 'them'} in.`
}

/**
 * One cut-off drop run on (see `resumeProjectIntakes`); resolves once its PDFs ended, to the
 * after-work (scales, links) still running after them.
 */
async function resumeDrop(
  projectId: string,
  run: ProjectIntakeRunner,
  drop: ProjectIntakeUnfinished,
): Promise<{ afterWork: Promise<unknown> }> {
  const resume = run.resume!
  const left = leftToRun(drop)
  if (!left.length) {
    // Only after-work owed (scales, links, the source's import): run quietly, no rows.
    const after: Promise<unknown>[] = []
    for (const [at, pdf] of drop.pdfs.entries()) {
      if (pdf.state !== 'done' || !pdf.owes) continue
      const done = await resume(projectId, drop.journal, at).catch(() => null)
      if (done)
        after.push(
          done.scales ?? Promise.resolve(),
          done.links ?? Promise.resolve(),
          done.afterWork ?? Promise.resolve(),
        )
    }
    return { afterWork: Promise.allSettled(after) }
  }
  const stop = new AbortController()
  const resumeRow: BackgroundRow = {
    id: RESUME_ROW_ID,
    kind: 'resume',
    state: 'running',
    label: 'Resuming',
    line: intakeResumeText(drop),
    share: null,
    timeLeft: null,
    quiet: true,
  }
  setBackgroundRow({
    ...resumeRow,
    actions: [
      {
        label: 'Cancel',
        cancels: true,
        // Discards the drop (IR9), once: what is not in the register yet goes; what is stays.
        run: () => {
          if (stop.signal.aborted) return
          stop.abort()
          setBackgroundRow(resumeRow)
          void run.discard?.(projectId, drop.journal).catch(() => undefined)
        },
      },
    ],
  })
  const rows: IntakeRow[] = []
  for (const [at, pdf] of drop.pdfs.entries()) {
    const resumed = pdf.state === 'running' || pdf.state === 'registered'
    const ended =
      pdf.state === 'failed'
        ? { status: 'failed' as const, message: pdf.failure ?? 'Not added.' }
        : pdf.state === 'cancelled'
          ? { status: 'cancelled' as const, message: 'Not added.' }
          : null
    const id = intakeJobs.add(projectId, pdf.fileName, {
      resumed,
      quiet: true,
      ...(ended && { ended }),
    })
    if (ended) continue
    if (pdf.state === 'done') {
      intakeJobs.doneBefore(id, 'Added before the intake was cut off.')
      // Its scales, links or source import still owed, run again on its done row.
      if (pdf.owes)
        rows.push({
          id,
          fileName: pdf.fileName,
          afterWorkOnly: true,
          run: (signal) => resume(projectId, drop.journal, at, { signal }),
        })
    } else
      rows.push({
        id,
        fileName: pdf.fileName,
        run: (signal, onProgress) => resume(projectId, drop.journal, at, { signal, onProgress }),
      })
  }
  const done = await runRows(rows, {
    failed: drop.pdfs.some((pdf) => pdf.state === 'failed'),
    stop: stop.signal,
  })
  removeBackgroundRow(RESUME_ROW_ID)
  return { afterWork: done.afterWork }
}

/**
 * Continues project `projectId`'s drops whose intake was cut off, when the project opens (its tab
 * in the PDF app, web and desktop):
 *
 * - Under the project's intake lock, exclusive while the PDFs run (`./intake-lock.ts`): a drop
 *   another tab runs is waited for, then found ended. Their after-work then holds it shared, as a
 *   drop's does, so a new drop is not kept waiting for it. The look taken before the lock is read
 *   only, so a drop another tab runs is not discarded for its age (IR10) under it.
 * - Each drop in turn: a row "Resuming the intake of … (sheet 84 of 170)…" with **Cancel** (FLT23),
 *   which discards it (IR9), and the card with its rows: those added before the cut done, the
 *   running one marked resumed, the rest waiting. A failure stops the rest, as in a drop (IR11);
 *   a PDF that failed before is not run again.
 * - A drop with only after-work owed (scales, links, the source's import) runs it quietly.
 * - A drop older than a week (IR10) is discarded by the runner, with a toast naming its PDFs.
 *
 * Never rejects; nothing happens where the runner keeps no journal.
 */
export async function resumeProjectIntakes(
  projectId: string,
  load: () => Promise<ProjectIntakeRunner>,
): Promise<void> {
  try {
    const run = await load()
    if (!run.unfinished || !run.resume) return
    const look = async () => {
      const found = await run.unfinished!(projectId)
      const expired = intakeExpiredText(found.expired)
      if (expired) toast.warning(expired, { duration: 10_000 })
      return found.unfinished.filter((drop) => !pageJournals.has(drop.journal))
    }
    // Looked at first without the lock, so an open with nothing cut off waits for nobody. Read
    // only: a drop another tab runs now is neither discarded for its age nor removed.
    const first = await run.unfinished(projectId, { readOnly: true })
    if (!first.expired.length && !first.unfinished.some((drop) => !pageJournals.has(drop.journal)))
      return
    const afterWork: Promise<unknown>[] = []
    await withIntakeLock(projectId, 'exclusive', async () => {
      for (const drop of await look()) {
        if (pageJournals.has(drop.journal)) continue
        pageJournals.add(drop.journal)
        afterWork.push((await resumeDrop(projectId, run, drop)).afterWork)
      }
    })
    if (afterWork.length)
      void withIntakeLock(projectId, 'shared', () => Promise.allSettled(afterWork))
  } catch {
    // Not resumed now: the journal stays for the next open.
  }
}
